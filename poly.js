'use strict';
// Checks for several notes at once. The music says which notes should come next, so instead of naming every sound
// from nothing, this looks for each expected note in the spectrum, and for strong sounds that none of them explain.

const FFT_SIZE = 4096;
const hann = Float32Array.from({ length: FFT_SIZE }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / FFT_SIZE));

// Magnitude spectrum of FFT_SIZE samples (radix-2 FFT).
function spectrum(samples) {
  const n = FFT_SIZE, re = new Float32Array(n), im = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    re[j] = samples[i] * hann[i];
    let bit = n >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j |= bit;
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len >> 1; k++) {
        const p = i + k, q = p + (len >> 1);
        const tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  const mag = new Float32Array(n >> 1);
  for (let i = 0; i < mag.length; i++) mag[i] = Math.hypot(re[i], im[i]) * 4 / n;
  return mag;
}

// The clear peaks of a spectrum, with their exact frequencies.
function peaksOf(mag, rate, floor = .03) {
  let top = 0;
  const from = Math.floor(55 * FFT_SIZE / rate), to = Math.min(mag.length - 2, Math.ceil(4500 * FFT_SIZE / rate));
  for (let i = from; i <= to; i++) if (mag[i] > top) top = mag[i];
  const out = [];
  for (let i = Math.max(2, from); i <= to; i++) {
    const b = mag[i];
    if (b < top * floor || b <= mag[i - 1] || b < mag[i + 1]) continue;
    const a = Math.log(mag[i - 1] + 1e-12), c = Math.log(mag[i + 1] + 1e-12), m = Math.log(b + 1e-12), den = a - 2 * m + c;
    const shift = den ? (a - c) / (2 * den) : 0;
    out.push({ f: (i + shift) * rate / FFT_SIZE, a: b });
  }
  return { list: out, top };
}

const noteFreq = (m, tuning = 0) => 440 * Math.pow(2, (m - 69 + tuning / 100) / 12);
const cents = (a, b) => 1200 * Math.log2(a / b);

// The strongest peak close to a frequency. Low notes are given more room, as the bins are wide compared with them.
function near(peaks, f) {
  const room = Math.max(40, cents(f + 5, f));
  let best = null;
  for (const p of peaks) if (Math.abs(cents(p.f, f)) < room && (!best || p.a > best.a)) best = p;
  return best;
}

// How strongly a note shows: its first partial, or for low notes (weak first partial) the second and third together.
function strength(found, m, tuning) {
  const f = noteFreq(m, tuning);
  const one = near(found.list, f), two = near(found.list, 2 * f), three = near(found.list, 3 * f);
  let s = one ? one.a : 0;
  if (m < 55 && two && three) s = Math.max(s, Math.min(two.a, three.a) * 1.2);
  return s;
}

// want: notes that should be starting now. ringing: notes that may still be sounding. before: spectra from the
// moments before the key strike. Returns which wanted notes are there, and any notes that should not be.
function judgeChord(found, before, want, ringing, tuning = 0, settled = false) {
  const heard = want.filter(m => strength(found, m, tuning) >= found.top * .09);
  // A note that may be left over from before has to have grown louder than it was at its quietest just now.
  const grown = heard.filter(m => !ringing.includes(m) || !before.length
    || strength(found, m, tuning) > Math.min(...before.map(b => strength(b, m, tuning))) * 1.08);
  const earlier = before[0];
  const explained = [...want, ...ringing].flatMap(m => Array.from({ length: 8 }, (_, k) => noteFreq(m, tuning) * (k + 1)));
  const extra = [];
  for (const p of found.list) {
    if (p.a < found.top * .3 || p.f > 1100) continue;
    if (explained.some(f => Math.abs(cents(p.f, f)) < Math.max(45, cents(f + 6, f)))) continue;
    // Skip overtones of another unexplained sound, and sounds that were already there.
    if (extra.some(e => [2, 3, 4].some(k => Math.abs(cents(p.f, e.f * k)) < 50))) continue;
    const old = earlier && near(earlier.list, p.f);
    if (old && p.a < old.a * 1.3) continue;
    extra.push(p);
  }
  // A quickly repeated note may not seem to grow. If a key was certainly struck and nothing else new can be found,
  // it was that note again.
  const present = settled && !grown.length && !extra.length ? heard : grown;
  return { present, extra: extra.map(p => Math.round(69 + 12 * Math.log2(p.f / 440) - tuning / 100)) };
}

// Follows key strikes and reports the notes of a chord. Feed it a frame about every 16 ms, like NoteTracker.
class ChordTracker {
  constructor(onNote, config = {}, onRelease = null) { this.onNote = onNote; this.config = config; this.onRelease = onRelease; this.reset(); }
  reset() { this.recent = []; this.history = []; this.floor = .004; this.gate = .006; this.strike = null; this.lastAt = -9; this.held = new Map(); }
  // buf: the newest audio, at least FFT_SIZE samples. want/ringing: from the screen.
  // first: the notes due next. "want" may also hold the ones after them.
  frame(rms, buf, rate, t, want, ringing, first = want) {
    const sens = this.config.sens || 6, tuning = this.config.tuning || 0;
    this.floor = rms < this.floor ? rms * .3 + this.floor * .7 : this.floor * 1.001;
    const gate = this.gate = Math.max(.024 * Math.pow(.74, sens - 1), Math.min(.05, this.floor * (3.8 - sens * .15)));
    const low = this.recent.length ? Math.min(...this.recent) : 0, peak = this.recent.length ? Math.max(...this.recent) : 0;
    this.recent.push(rms); if (this.recent.length > 10) this.recent.shift();
    const struck = rms > gate && rms > low * (1.6 - sens * .04) + .0015 && rms > peak * 1.06 && t - this.lastAt > .1;
    let mag = null, now = null, faint = null;
    const bins = () => mag || (mag = spectrum(buf.subarray(buf.length - FFT_SIZE)));
    const look = () => now || (now = peaksOf(bins(), rate));
    // A fading note may be far quieter than one just struck, so following held notes looks for fainter peaks.
    const lookFaint = () => faint || (faint = peaksOf(bins(), rate, .004));
    if (struck && want.length && (!this.strike || t - this.strike.t > .12)) {
      // What this key press can be is fixed now: the screen moves on as soon as the first note of it is reported.
      // The spectra from a moment ago show what was ringing before it.
      this.strike = { t, want: [...want], first: [...first], ringing: [...ringing], told: new Set(),
        before: this.history.map(x => x.found).filter(Boolean), clear: rms > peak * 1.18 };
    }
    const k = this.strike;
    if (k) {
      const age = t - k.t;
      if (age >= (this.config.quick === false ? .09 : .05)) {
        const due = judgeChord(look(), k.before, k.first, k.ringing, tuning);
        let present = due.present;
        // If nothing that was due is there, the player may have gone on to the notes after.
        if (!present.length && !k.told.size && age >= .1) present = judgeChord(look(), k.before, k.want, k.ringing, tuning).present;
        // A quickly repeated note may not seem to grow. If a key was certainly struck and nothing else new can be
        // found, it was that note again.
        if (!present.length && !k.told.size && age >= .09 && k.clear && !due.extra.length) present = judgeChord(look(), k.before, k.first, k.ringing, tuning, true).present;
        // Report each note as soon as it is clear.
        for (const m of present) {
          if (k.told.has(m)) continue;
          k.told.add(m);
          this.held.set(m, { at: k.t, level: strength(look(), m, tuning), gone: 0 });
          this.onNote(m, k.t);
        }
        if (k.first.every(m => k.told.has(m))) this.strike = null;
        else if (age > .22) {
          // The notes due are not all there: report what was played instead.
          if (!k.first.some(m => k.told.has(m))) for (const m of due.extra.slice(0, 2)) this.onNote(m, k.t);
          this.strike = null;
        }
      }
    }
    // A reported note has ended when it has mostly vanished from the sound.
    for (const [m, h] of this.held) {
      if (t - h.at < .15) continue;
      const s = rms < Math.max(.0006, Math.min(this.floor * 1.5, gate * .6)) ? 0 : strength(lookFaint(), m, tuning);
      h.level = Math.max(h.level * .975, s);
      h.gone = s < h.level * .22 ? h.gone + 1 : 0;
      if (h.gone >= 3) { this.held.delete(m); if (this.onRelease) this.onRelease(m, t - .07, false); }
    }
    // Keep one snapshot from about 100 ms ago.
    if (!this.history.length || t - this.history[this.history.length - 1].t > .045) {
      this.history.push({ t, found: rms > gate * .6 ? look() : null });
      while (this.history.length > 1 && t - this.history[0].t > .11) this.history.shift();
    }
  }
}
