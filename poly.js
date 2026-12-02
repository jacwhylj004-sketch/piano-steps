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

// ---- Template matching, for clusters of neighbouring notes.
// Notes a tone or a semitone apart are too close for the peaks of their lowest partials to be told apart, but their higher
// partials are not. So the sound is explained as a sum of the known notes ("supervised" non-negative matrix factorisation,
// as in score-informed piano transcription): each note has a template, the spectrum of its partials, and only how loud
// each note is has to be found. Templates come from the notes the player recorded with "Learn my piano", else from a
// general piano model with slightly stretched partials.
const TEMPLATE_LOW = 55, TEMPLATE_HIGH = 4500;
const templateCache = new Map();
const learnedTemplates = { rate: 0, from: 0, notes: {} }; // set from the saved "Learn my piano" recordings
function templateBand(rate) { return { from: Math.ceil(TEMPLATE_LOW * FFT_SIZE / rate), to: Math.floor(TEMPLATE_HIGH * FFT_SIZE / rate) }; }
// Size of a Hann-window peak, d bins away from its centre.
function lobe(d) {
  d = Math.abs(d);
  if (d >= 3) return 0;
  if (d < 1e-6) return 1;
  if (Math.abs(d - 1) < 1e-6) return .5;
  return Math.abs(Math.sin(Math.PI * d) / (Math.PI * d * (1 - d * d)));
}
function normalised(t) {
  let s = 0;
  for (let i = 0; i < t.length; i++) s += t[i] * t[i];
  s = Math.sqrt(s) || 1;
  for (let i = 0; i < t.length; i++) t[i] /= s;
  return t;
}
function noteTemplate(m, rate, tuning = 0) {
  const key = `${m}|${rate}|${tuning}|${learnedTemplates.rate}`;
  if (templateCache.has(key)) return templateCache.get(key);
  const { from, to } = templateBand(rate);
  let t;
  const learned = learnedTemplates.rate === rate && learnedTemplates.from === from && learnedTemplates.notes[m];
  if (learned && learned.length === to - from + 1) t = Float32Array.from(learned);
  else {
    t = new Float32Array(to - from + 1);
    const f0 = noteFreq(m, tuning), B = m < 36 ? .0006 : m > 84 ? .002 : .0003;
    const amps = [1, .75, .55, .4, .3, .22, .16, .12, .09, .07, .05, .04];
    for (let h = 1; h <= amps.length; h++) {
      const f = h * f0 * Math.sqrt(1 + B * h * h);
      if (f > TEMPLATE_HIGH) break;
      const c = f * FFT_SIZE / rate;
      for (let i = Math.max(from, Math.floor(c) - 3); i <= Math.min(to, Math.ceil(c) + 3); i++) t[i - from] += amps[h - 1] * lobe(i - c);
    }
  }
  normalised(t);
  templateCache.set(key, t);
  return t;
}
// The spectrum of a note as played, from FFT_SIZE samples (for "Learn my piano"). Returns the template to save.
function recordTemplate(samples, rate) {
  const { from, to } = templateBand(rate), mag = spectrum(samples), t = new Float32Array(to - from + 1);
  for (let i = from; i <= to; i++) t[i - from] = mag[i];
  return normalised(t);
}
function useLearnedTemplates(rate, from, notes) { learnedTemplates.rate = rate; learnedTemplates.from = from; learnedTemplates.notes = notes || {}; templateCache.clear(); }
const hasLearned = (m, rate) => learnedTemplates.rate === rate && !!learnedTemplates.notes[m];

// How loud each template is in the spectrum: v is about sum(h[k] * templates[k]), with h not below zero.
function templateLoudness(v, templates, iterations = 40) {
  const K = templates.length, G = new Float32Array(K * K), b = new Float32Array(K), h = new Float32Array(K).fill(.2);
  for (let i = 0; i < K; i++) {
    for (let j = i; j < K; j++) {
      let s = 0;
      for (let x = 0; x < v.length; x++) s += templates[i][x] * templates[j][x];
      G[i * K + j] = G[j * K + i] = s;
    }
    let s = 0;
    for (let x = 0; x < v.length; x++) s += templates[i][x] * v[x];
    b[i] = s;
  }
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < K; i++) {
      let den = 1e-9;
      for (let j = 0; j < K; j++) den += G[i * K + j] * h[j];
      h[i] *= b[i] / den;
    }
  }
  return h;
}
// Which of the wanted notes are in the sound, and which neighbouring notes (that nothing explains) are there instead.
function judgeTemplates(mag, rate, tuning, want, ringing) {
  const { from, to } = templateBand(rate), v = mag.subarray(from, to + 1);
  const known = [...new Set([...want, ...ringing])], others = [];
  for (const m of want) for (const d of [-2, -1, 1, 2]) if (!known.includes(m + d) && !others.includes(m + d)) others.push(m + d);
  const notes = [...known, ...others], flat = normalised(new Float32Array(v.length).fill(1));
  const loud = templateLoudness(v, [...notes.map(m => noteTemplate(m, rate, tuning)), flat]);
  const level = new Map(notes.map((m, i) => [m, loud[i]]));
  const wanted = want.map(m => level.get(m)).sort((a, b) => b - a), ref = wanted[Math.min(2, wanted.length - 1)] || 0;
  let norm = 0;
  for (let x = 0; x < v.length; x++) norm += v[x] * v[x];
  norm = Math.sqrt(norm);
  // In tests a note that is played measures 0.75 to 1.4 of the typical note, one that is left out 0.15 or less, and a
  // neighbour that was played instead of it about 0.9.
  const floor = Math.max(.38 * ref, .025 * norm), isLoud = m => level.get(m) >= floor;
  return {
    // A note an octave above another wanted note shares all its partials with it, so it cannot be told apart: it is
    // taken as played when the lower one is.
    present: want.filter(m => isLoud(m) || (want.includes(m - 12) && isLoud(m - 12))),
    extra: others.filter(m => level.get(m) >= Math.max(.7 * ref, .05 * norm)),
    level,
  };
}

// Follows key strikes and reports the notes of a chord. Feed it a frame about every 16 ms, like NoteTracker.
class ChordTracker {
  constructor(onNote, config = {}, onRelease = null) { this.onNote = onNote; this.config = config; this.onRelease = onRelease; this.reset(); }
  reset() { this.recent = []; this.history = []; this.floor = .004; this.gate = .006; this.strike = null; this.lastAt = -9; this.held = new Map(); this.lastNotes = new Set(); this.p1 = this.p2 = 0; }
  // buf: the newest audio, at least FFT_SIZE samples. want/ringing: from the screen.
  // first: the notes due next. "want" may also hold the ones after them.
  frame(rms, buf, rate, t, want, ringing, first = want) {
    const sens = this.config.sens || 6, tuning = this.config.tuning || 0;
    this.floor = rms < this.floor ? rms * .3 + this.floor * .7 : this.floor * 1.001;
    const gate = this.gate = Math.max(.024 * Math.pow(.74, sens - 1), Math.min(.05, this.floor * (3.8 - sens * .15)));
    const low = this.recent.length ? Math.min(...this.recent) : 0, peak = this.recent.length ? Math.max(...this.recent) : 0;
    this.recent.push(rms); if (this.recent.length > 10) this.recent.shift();
    // A key struck again while it is still held (two strings beating make a held note swell and dip) must rise within a
    // frame or two, which a swell never does.
    const near = Math.max(this.p1 || 0, this.p2 || 0);
    this.p2 = this.p1; this.p1 = rms;
    const again = ChordTracker.guardSwell && first.length > 0 && first.every(m => this.held.has(m) && this.lastNotes.has(m));
    const struck = rms > gate && rms > low * (1.6 - sens * .04) + .0015 && rms > peak * 1.06 && t - this.lastAt > .1
      && (!again || rms > near * 1.2);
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
        // Clusters of neighbouring notes: match the sound against each note's template to find the ones the peaks hid.
        // Only chords with neighbouring notes need it: for the others the peaks are clear and catch wrong notes better.
        const cluster = ChordTracker.templates && k.first.length >= 3 && k.first.some((a, i) => k.first.some((b, j) => j > i && Math.abs(a - b) <= 2));
        let hidden = [], clusterExtra = [];
        if (cluster) {
          // The peaks alone cannot tell neighbouring notes apart (a left-out note looks present, a hidden one missing), so
          // the templates decide. Notes that may still be ringing from before keep the usual check.
          if (age >= .06) {
            const found = judgeTemplates(bins(), rate, tuning, k.first, k.ringing);
            const usual = present;
            present = k.first.filter(m => k.ringing.includes(m) ? usual.includes(m) : found.present.includes(m));
            hidden = present.filter(m => !usual.includes(m));
            clusterExtra = found.extra;
          } else present = [];
        }
        // Report each note as soon as it is clear.
        if (cluster && !k.group) k.group = k.first.filter(m => k.first.some(n => n !== m && Math.abs(n - m) <= 2));
        for (const m of [...present, ...hidden]) {
          if (k.told.has(m)) continue;
          k.told.add(m);
          const group = k.group && k.group.includes(m) ? k.group : undefined;
          // A cluster note's own peaks are lost among its neighbours, so its loudness is measured by its template instead.
          this.held.set(m, { at: k.t, level: group ? 0 : strength(look(), m, tuning), gone: 0, group });
          this.onNote(m, k.t);
        }
        if (k.told.size) this.lastNotes = new Set(k.told); // the notes of the latest key press
        if (k.first.every(m => k.told.has(m))) this.strike = null;
        else if (age > .22) {
          // The notes due are not all there: report what was played instead.
          if (!k.first.some(m => k.told.has(m))) for (const m of due.extra.slice(0, 2)) this.onNote(m, k.t);
          // A neighbouring note was played where one of the cluster should be.
          else if (clusterExtra.length && k.first.some(m => !k.told.has(m))) for (const m of clusterExtra.slice(0, 2)) this.onNote(m, k.t);
          this.strike = null;
        }
      }
    }
    // A reported note has ended when it has mostly vanished from the sound.
    let groupLevel = null;
    const levelsOfGroups = () => {
      if (groupLevel) return groupLevel;
      groupLevel = new Map();
      const members = [...this.held].filter(([, h]) => h.group).map(([m]) => m);
      if (members.length) {
        const { from, to } = templateBand(rate), v = bins().subarray(from, to + 1);
        const loud = templateLoudness(v, [...members.map(m => noteTemplate(m, rate, tuning)), normalised(new Float32Array(v.length).fill(1))], 25);
        members.forEach((m, i) => groupLevel.set(m, loud[i]));
      }
      return groupLevel;
    };
    for (const [m, h] of this.held) {
      if (t - h.at < .15) continue;
      const quiet = rms < Math.max(.0006, Math.min(this.floor * 1.25, gate * .3));
      const s = quiet ? 0 : h.group ? levelsOfGroups().get(m) || 0 : strength(lookFaint(), m, tuning);
      // The reference level follows a fading note closely, so a long note that is simply dying away is not taken as released.
      h.level = Math.max(h.level * .955, s);
      h.gone = s < h.level * .22 ? h.gone + 1 : 0;
      if (h.gone === 1) { h.goneAt = t; h.sure = !quiet; } // not sure when it only faded into the room noise
      // The sound must stay low for about a quarter of a second, so that the dips of a beating note do not count.
      if (h.gone >= 14) {
        if (h.group) {
          // Notes of a cluster are pressed and let go together, so they end when about half of them have faded.
          const alive = h.group.filter(n => this.held.has(n));
          if (alive.filter(n => this.held.get(n).gone >= 14).length * 2 < alive.length) continue;
          for (const n of h.group) if (this.held.has(n)) { this.held.delete(n); if (this.onRelease) this.onRelease(n, h.goneAt - .02, false, h.sure); }
        } else { this.held.delete(m); if (this.onRelease) this.onRelease(m, h.goneAt - .02, false, h.sure); }
      }
    }
    // Keep one snapshot from about 100 ms ago.
    if (!this.history.length || t - this.history[this.history.length - 1].t > .045) {
      this.history.push({ t, found: rms > gate * .6 ? look() : null });
      while (this.history.length > 1 && t - this.history[0].t > .11) this.history.shift();
    }
  }
}
ChordTracker.guardSwell = true; // a note struck again while held must rise fast (tests switch it off to compare)
ChordTracker.templates = true; // template matching for clusters of neighbouring notes (tests switch it off to compare)
