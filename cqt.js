'use strict';
// The first stage of the note model (Spotify's Basic Pitch), done on the tablet's processor instead of its graphics chip.
// The model begins by turning the sound into a "constant-Q transform": how strong each of 309 pitches (three to a piano key)
// is in each frame of 256 samples. That stage is fixed arithmetic, not learned, yet it was about two thirds of the model's
// work on the graphics chip. Doing it here (with the neural network after it in net.js) leaves the graphics chip to the
// screen, and it can be asked for just the newest frames.
// The numbers are the model's own (read from its weight file), and the result matches the model's to within rounding.
const CQT_P = 'StatefulPartitionedCall/model_1/';
const CQT_SAMPLES = 43844, CQT_HOP = 256, CQT_FRAMES = 172, CQT_BINS = 309, CQT_PER = 36, CQT_LEVELS = 9, CQT_TAPS = 256;

// json: pitch-model.json as read; bin: pitch-weights.bin as an ArrayBuffer.
function makeCqt(json, bin) {
  const where = new Map();
  let offset = 0;
  for (const group of json.weightsManifest) for (const w of group.weights) {
    const count = w.shape.reduce((a, b) => a * b, 1);
    where.set(w.name, { offset, count });
    offset += count * 4; // every weight of this model is a 32-bit number
  }
  const nodes = new Map(json.modelTopology.node.map(n => [n.name, n]));
  const weights = name => { const w = where.get(name); return new Float32Array(bin.slice(w.offset, w.offset + w.count * 4)); };
  // the weights a convolution uses
  const kernel = n => weights(nodes.get(CQT_P + 'cq_t2010v2_1/' + n).input[1]);
  // Each level halves the sound's rate (an octave lower) with a low-pass filter, and has its own 36 pitch filters.
  const lows = [], levels = [];
  for (let k = 0; k < CQT_LEVELS; k++) {
    if (k) lows.push(kernel(`conv1d_${3 * k - 1}`));
    const real = kernel(k ? `conv1d_${3 * k}` : 'conv1d'), imag = kernel(k ? `conv1d_${3 * k + 1}` : 'conv1d_1');
    const bins = [];
    for (let b = 0; b < CQT_PER; b++) {
      const re = new Float32Array(CQT_TAPS), im = new Float32Array(CQT_TAPS);
      let from = CQT_TAPS, to = 0;
      for (let t = 0; t < CQT_TAPS; t++) {
        re[t] = real[t * CQT_PER + b]; im[t] = imag[t * CQT_PER + b];
        if (re[t] || im[t]) { from = Math.min(from, t); to = t + 1; }
      }
      bins.push({ re, im, from, to }); // the high pitches' filters are short: the zeros around them are skipped
    }
    levels.push(bins);
  }
  const scale = weights(nodes.get(CQT_P + 'cq_t2010v2_1/mul_1').input[1]);
  const half = [new Float32Array(0)];
  for (let k = 1, n = CQT_SAMPLES; k < CQT_LEVELS; k++) { n >>= 1; half.push(new Float32Array(n)); }
  const padded = [];
  for (let k = 0, n = CQT_SAMPLES; k < CQT_LEVELS; k++, n >>= 1) padded.push(new Float32Array(n + CQT_TAPS));

  // x: 43844 samples (2 s at 22050 Hz). Returns the newest "frames" frames, 309 numbers each, as the model's own first stage
  // would: loudness in decibels, then stretched so that the quietest is 0 and the loudest 1.
  return function features(x, frames = CQT_FRAMES) {
    const out = new Float32Array(frames * CQT_BINS), first = CQT_FRAMES - frames;
    let source = x;
    for (let k = 0; k < CQT_LEVELS; k++) {
      if (k) {
        const lp = lows[k - 1], to = half[k], n = source.length;
        for (let i = 0; i < to.length; i++) {
          const start = 2 * i - 127;
          const a = start < 0 ? -start : 0, b = start + CQT_TAPS > n ? n - start : CQT_TAPS;
          let s = 0, j = a;
          for (; j + 3 < b; j += 4) s += lp[j] * source[start + j] + lp[j + 1] * source[start + j + 1] + lp[j + 2] * source[start + j + 2] + lp[j + 3] * source[start + j + 3];
          for (; j < b; j++) s += lp[j] * source[start + j];
          to[i] = s;
        }
        source = to;
      }
      // the sound mirrored by 128 samples at each end
      const y = padded[k], n = source.length;
      y.set(source, 128);
      for (let i = 1; i <= 128; i++) { y[128 - i] = source[i]; y[128 + n - 1 + i] = source[n - 1 - i]; }
      const hop = CQT_HOP >> k;
      // the lowest level holds the lowest pitches; of its 36 the first 15 are below the piano and are left out
      const base = (CQT_LEVELS - 1 - k) * CQT_PER - (CQT_LEVELS * CQT_PER - CQT_BINS);
      for (let b = Math.max(0, -base); b < CQT_PER; b++) {
        const { re, im, from, to } = levels[k][b], gain = scale[base + b] * scale[base + b];
        for (let f = 0; f < frames; f++) {
          const start = (first + f) * hop;
          let r = 0, q = 0, t = from;
          for (; t + 3 < to; t += 4) {
            const a = y[start + t], c = y[start + t + 1], d = y[start + t + 2], e = y[start + t + 3];
            r += re[t] * a + re[t + 1] * c + re[t + 2] * d + re[t + 3] * e;
            q += im[t] * a + im[t + 1] * c + im[t + 2] * d + im[t + 3] * e;
          }
          for (; t < to; t++) { r += re[t] * y[start + t]; q += im[t] * y[start + t]; }
          out[f * CQT_BINS + base + b] = 10 * Math.log10((r * r + q * q) * gain + 1e-10);
        }
      }
    }
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < out.length; i++) { if (out[i] < low) low = out[i]; if (out[i] > high) high = out[i]; }
    const span = high - low;
    for (let i = 0; i < out.length; i++) out[i] = span ? (out[i] - low) / span : 0;
    return out;
  };
}

// The neural network alone, for "frames" frames: the model's length is written inside it in three places, which are changed
// before it is loaded. It is fed in place of the model's own first stage (CQT_P + 'normalized_log_1/div_no_nan').
const CQT_FEED = CQT_P + 'normalized_log_1/div_no_nan';
function netArtifacts(json, bin, frames) {
  const data = bin.slice(0);
  let offset = 0, changed = 0;
  const specs = json.weightsManifest.flatMap(g => g.weights);
  for (const w of specs) {
    if (/(contour\/reshape_1|note\/reshape_3|onset\/reshape_2)\/Reshape\/shape\/1$/.test(w.name)) {
      new DataView(data).setInt32(offset, frames, true); changed++;
    }
    offset += w.shape.reduce((a, b) => a * b, 1) * 4;
  }
  if (changed !== 3) throw new Error('The note model is not the expected one.');
  return { modelTopology: json.modelTopology, weightSpecs: specs, weightData: data, signature: json.signature };
}
