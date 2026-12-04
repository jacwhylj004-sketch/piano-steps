'use strict';
// The neural network of the note model, run on the tablet's ordinary processor, so that the graphics chip is left to draw the
// screen. (Until version 1.7.4 it ran on the graphics chip through TensorFlow.js, and the picture stuttered: 19 to 33 frames a
// second on the Tab S10 FE.) The network is small and fixed: six convolutions, listed in run() below with the model's own names.
// Their numbers are read from the model's weight file. The only heavy arithmetic is one function, written here as WebAssembly
// that works on four numbers at once (SIMD), which every recent Android has. The results match TensorFlow.js to within rounding.

// ---- the one WebAssembly function ----
// conv(out, rows, blocks, outStride, inStride, terms, termsEnd, bias) fills rows x (blocks x 16) numbers at "out" with
// bias + the sum over all terms of weight x input. A term is 8 bytes: where its input starts (4) and its weight (4).
// All places and strides are in bytes.
function netCode() {
  const leb = n => { const out = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; out.push(b); } while (n); return out; };
  const list = items => [...leb(items.length), ...items.flat()];
  const section = (id, body) => [id, ...leb(body.length), ...body];
  const name = s => [s.length, ...[...s].map(c => c.charCodeAt(0))];
  const I32 = 0x7f, F32 = 0x7d, V128 = 0x7b;
  const get = i => [0x20, i], set = i => [0x21, i], int = n => [0x41, ...(n < 64 ? [n] : [(n & 127) | 128, n >> 7])];
  const add = [0x6a], below = [0x49], loop = [0x03, 0x40], again = [0x0d, 0], end = [0x0b];
  const simd = (op, ...rest) => [0xfd, ...leb(op), ...rest];
  const load = at => simd(0x00, 2, at), splat32 = at => simd(0x09, 2, at), store = at => simd(0x0b, 2, at);
  const splat = simd(0x13), plus = simd(0xe4), times = simd(0xe6);
  // the parameters, then the other values the function keeps
  const [OUT, ROWS, BLOCKS, OUTSTRIDE, INSTRIDE, TERMS, TERMSEND, BIAS, ROW, COL, COLEND, TERM, FROM, ROWIN, A0, A1, A2, A3, W] =
    [...Array(19).keys()];
  const sums = [A0, A1, A2, A3];
  const body = [
    get(BLOCKS), int(6), [0x74], set(COLEND), // a block is 64 bytes
    loop, // each row
    int(0), set(COL),
    loop, // each block of 16 along the row
    ...sums.map(a => [get(BIAS), splat, set(a)]),
    get(TERMS), set(TERM),
    loop, // each term
    get(TERM), [0x28, 2, 0], get(ROWIN), add, get(COL), add, set(FROM),
    get(TERM), splat32(4), set(W),
    ...sums.map((a, i) => [get(a), get(W), get(FROM), load(i * 16), times, plus, set(a)]),
    get(TERM), int(8), add, [0x22, TERM], get(TERMSEND), below, again,
    end,
    ...sums.map((a, i) => [get(OUT), get(COL), add, get(a), store(i * 16)]),
    get(COL), int(64), add, [0x22, COL], get(COLEND), below, again,
    end,
    get(OUT), get(OUTSTRIDE), add, set(OUT),
    get(ROWIN), get(INSTRIDE), add, set(ROWIN),
    get(ROW), int(1), add, [0x22, ROW], get(ROWS), below, again,
    end,
    end,
  ].flat(Infinity);
  const locals = list([[6, I32], [4 + 1, V128]]);
  const code = [...locals, ...body];
  return new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, list([[0x60, ...list([I32, I32, I32, I32, I32, I32, I32, F32].map(t => [t])), 0]])),
    ...section(2, list([[...name('e'), ...name('m'), 2, 0, 1]])), // the memory is given by the page
    ...section(3, list([[0]])),
    ...section(7, list([[...name('conv'), 0, 0]])),
    ...section(10, list([[...leb(code.length), ...code]])),
  ]);
}
// Whether this browser can run it.
const netSupported = () => typeof WebAssembly === 'object' && WebAssembly.validate(netCode());

// json: pitch-model.json as read; bin: pitch-weights.bin as an ArrayBuffer; frames: how many frames are looked at.
// Returns run(features) -> [sounding, struck], each frames x 88, from the first stage's frames x 309 numbers (cqt.js).
function makeNet(json, bin, frames) {
  const P = 'StatefulPartitionedCall/model_1/';
  const where = new Map();
  let offset = 0;
  for (const group of json.weightsManifest) for (const w of group.weights) {
    const count = w.shape.reduce((a, b) => a * b, 1);
    where.set(w.name, { offset, count, shape: w.shape });
    offset += count * 4; // every weight of this model is a 32-bit number
  }
  const read = name => {
    const w = where.get(P + name);
    if (!w) throw new Error('The note model is not the expected one.');
    return { data: new Float32Array(bin.slice(w.offset, w.offset + w.count * 4)), shape: w.shape };
  };

  // ---- the layout of the memory
  // A picture is channels x rows (time) x columns (pitch), with a margin of zeros round each channel so that the filters never
  // need to ask whether they are over the edge.
  const up16 = n => Math.ceil(n / 16) * 16;
  let used = 0;
  const places = [];
  const picture = (channels, cols, padT, padF) => {
    const stride = up16(padF + up16(cols) + padF + 16), height = frames + 2 * padT, p = { channels, cols, stride, height, at: [] };
    for (let c = 0; c < channels; c++) { p.at.push(used + (padT * stride + padF) * 4); used += height * stride * 4; }
    places.push(p);
    return p;
  };
  const HARMONICS = [-36, 0, 36, 57, 72, 84, 93, 101]; // in thirds of a key: half the pitch, the pitch, and its overtones
  const stacked = picture(8, 264, 1, 20);          // the sound's pitches, each with its overtones beside it
  const thirds = picture(8 * 3, 88, 2, 4);         // the same, taken every third column (for a filter that moves 3 at a time)
  const found = picture(8, 264, 2, 4);             // after the first filter
  const contour = picture(1, 264, 0, 0);
  const contourThirds = picture(3, 88, 3, 4);
  const notes = picture(32, 88, 3, 4);
  const sounding = picture(1, 88, 0, 0);
  const joined = picture(33, 88, 1, 4);            // channel 0: sounding; 1 to 32: the filters for new strikes
  const struck = picture(1, 88, 0, 0);
  const termsAt = used;
  used += 64 * 1024; // room for the terms of one output channel (at most 1056 of 8 bytes)

  const memory = new WebAssembly.Memory({ initial: Math.ceil((used + 4096) / 65536) });
  const conv = new WebAssembly.Instance(new WebAssembly.Module(netCode()), { e: { m: memory } }).exports.conv;
  const F = new Float32Array(memory.buffer), I = new Int32Array(memory.buffer);

  // A convolution. kernel [rows, columns, in, out]; the outputs go to channels first... of "to". With a step of 3 along the
  // pitches, "from" holds each input channel as three (every third column), see split().
  function layer(from, to, first, kernel, bias, step) {
    const { data, shape: [kt, kf, cin, cout] } = kernel;
    const outCols = to.cols, padT = (kt - 1) >> 1;
    // as TensorFlow's "same" padding
    const padF = Math.max((outCols - 1) * step + kf - outCols * step, 0) >> 1;
    const terms = [];
    for (let o = 0; o < cout; o++) {
      const list = [];
      for (let i = 0; i < cin; i++) for (let t = 0; t < kt; t++) for (let f = 0; f < kf; f++) {
        const k = f - padF;
        const channel = step === 1 ? i : i * 3 + ((k % 3) + 3) % 3, along = step === 1 ? k : Math.floor(k / 3);
        list.push([from.at[channel] + ((t - padT) * from.stride + along) * 4, data[((t * kf + f) * cin + i) * cout + o]]);
      }
      terms.push(list);
    }
    return () => {
      for (let o = 0; o < cout; o++) {
        const list = terms[o];
        for (let n = 0, a = termsAt >> 2; n < list.length; n++) { I[a++] = list[n][0]; F[a++] = list[n][1]; }
        conv(to.at[first + o], frames, up16(outCols) / 16, to.stride * 4, from.stride * 4, termsAt, termsAt + list.length * 8, bias.data[o]);
      }
    };
  }
  // Applies f to every number of some channels, and clears what the filter wrote past the last column.
  function each(p, first, count, f) {
    for (let c = first; c < first + count; c++) for (let r = 0; r < frames; r++) {
      const a = (p.at[c] >> 2) + r * p.stride;
      for (let x = a; x < a + p.cols; x++) F[x] = f(F[x]);
      F.fill(0, a + p.cols, a + up16(p.cols));
    }
  }
  const relu = x => (x > 0 ? x : 0), sigmoid = x => 1 / (1 + Math.exp(-x));
  // Splits every channel into three, taking every third column.
  function split(from, to) {
    for (let c = 0; c < from.channels; c++) for (let r = 0; r < frames; r++) {
      const a = (from.at[c] >> 2) + r * from.stride;
      for (let part = 0; part < 3; part++) {
        const b = (to.at[c * 3 + part] >> 2) + r * to.stride;
        for (let x = 0; x < to.cols; x++) F[b + x] = F[a + 3 * x + part];
      }
    }
  }
  const out = p => {
    const data = new Float32Array(frames * p.cols);
    for (let r = 0; r < frames; r++) data.set(F.subarray((p.at[0] >> 2) + r * p.stride, (p.at[0] >> 2) + r * p.stride + p.cols), r * p.cols);
    return data;
  };

  const scale = read('batch_normalization/FusedBatchNormV3/Scaled').data[0], shift = read('batch_normalization/FusedBatchNormV3/Offset').data[0];
  const contourA = layer(stacked, found, 0, read('conv2d_1/Conv2D_weights'), read('conv2d_1/Conv2D_bn_offset'), 1);
  const contourB = layer(found, contour, 0, read('contours-reduced/Conv2D/ReadVariableOp'), read('contours-reduced/BiasAdd/ReadVariableOp'), 1);
  const noteA = layer(contourThirds, notes, 0, read('conv2d_2/Conv2D/ReadVariableOp'), read('conv2d_2/BiasAdd/ReadVariableOp'), 3);
  const noteB = layer(notes, sounding, 0, read('conv2d_3/Conv2D/ReadVariableOp'), read('conv2d_3/BiasAdd/ReadVariableOp'), 1);
  const strikeA = layer(thirds, joined, 1, read('conv2d_4/Conv2D_weights'), read('conv2d_4/Conv2D_bn_offset'), 3);
  const strikeB = layer(joined, struck, 0, read('conv2d_5/Conv2D/ReadVariableOp'), read('conv2d_5/BiasAdd/ReadVariableOp'), 1);

  // features: frames x 309, from cqt.js.
  return function run(features) {
    // scaled, then stacked: each channel is the same picture moved along by one of the HARMONICS
    for (let c = 0; c < 8; c++) {
      const move = HARMONICS[c], from = Math.max(0, -move), to = Math.min(264, 309 - move);
      for (let r = 0; r < frames; r++) {
        const a = (stacked.at[c] >> 2) + r * stacked.stride, b = r * 309 + move;
        F.fill(0, a, a + 264);
        for (let x = from; x < to; x++) F[a + x] = features[b + x] * scale + shift;
      }
    }
    split(stacked, thirds);
    contourA(); each(found, 0, 8, relu);
    contourB(); each(contour, 0, 1, sigmoid);
    split(contour, contourThirds);
    noteA(); each(notes, 0, 32, relu);
    noteB(); each(sounding, 0, 1, sigmoid);
    // the onset filters look at their own findings together with which notes are sounding
    for (let r = 0; r < frames; r++) {
      const a = (sounding.at[0] >> 2) + r * sounding.stride;
      F.copyWithin((joined.at[0] >> 2) + r * joined.stride, a, a + 88);
    }
    strikeA(); each(joined, 1, 32, relu);
    strikeB(); each(struck, 0, 1, sigmoid);
    return [out(sounding), out(struck)];
  };
}
