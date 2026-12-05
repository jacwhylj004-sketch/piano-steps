'use strict';
// Turns what is played into a stream of notes: from the microphone, a USB keyboard, or the on-screen keys.

// YIN pitch estimate. Returns {freq, clarity, d}; freq is null when no pitch is clear.
function yinPitch(buf, rate, lowest = 55) {
  const maxTau = Math.min(Math.floor(rate / lowest), buf.length >> 1), minTau = Math.floor(rate / 2200);
  const W = buf.length - maxTau;
  const d = new Float32Array(maxTau + 1);
  let sum = 0;
  d[0] = 1;
  for (let tau = 1; tau <= maxTau; tau++) {
    let s = 0;
    for (let i = 0; i < W; i++) { const x = buf[i] - buf[i + tau]; s += x * x; }
    sum += s;
    d[tau] = sum ? s * tau / sum : 1;
  }
  let best = -1;
  for (let tau = Math.max(2, minTau); tau < maxTau; tau++) {
    if (d[tau] < .18) {
      while (tau + 1 < maxTau && d[tau + 1] < d[tau]) tau++;
      best = tau; break;
    }
  }
  if (best < 0) return { freq: null, clarity: 0, d };
  const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c;
  const shift = den ? (a - c) / (2 * den) : 0;
  return { freq: rate / (best + shift), clarity: 1 - b, d };
}

// How far (in cents) the piano sits from standard pitch. Pianos are often tuned a little flat or sharp, and a few cents
// more than half a semitone would turn every note into its neighbour. So the app follows the piano's pitch as it is
// played: each clear note gives a measurement, and the measurements wrap round every 100 cents (a note a quarter of a
// tone sharp is as far from the one above as the one below), so they are averaged as angles.
const wrapCents = c => c - 100 * Math.round(c / 100);
// { cents, agree } for measurements that wrap round every 100 cents. agree is 1 when all say the same, near 0 when scattered.
function circularMean(list) {
  let x = 0, y = 0;
  for (const c of list) { const a = c * Math.PI / 50; x += Math.cos(a); y += Math.sin(a); }
  return { cents: Math.atan2(y, x) * 50 / Math.PI, agree: list.length ? Math.hypot(x, y) / list.length : 0 };
}
// Each measurement is how far the sound is from the note the music wanted (or, with nothing wanted, from the nearest
// note), so it keeps its sign even for a piano half a semitone out, where "a quarter tone flat" and "a quarter tone sharp
// of the note below" are the same pitch. The estimate is the middle value of the recent measurements.
const Tuner = {
  list: [], at: -9,
  reset() { this.list = []; this.at = -9; },
  add(c, t) {
    if (!isFinite(c) || Math.abs(c) > 62 || t - this.at < .1) return; // one measurement per tenth of a second, so one long note does not decide it alone
    this.at = t;
    this.list.push(c);
    if (this.list.length > 40) this.list.shift();
  },
  // { cents, agree }: agree is the share of measurements within 15 cents of the middle value. The first estimate is
  // made from fewer measurements than later changes to it.
  read(min = 8) {
    if (this.list.length < min) return null;
    const s = this.list.slice().sort((a, b) => a - b), mid = s[s.length >> 1];
    return { cents: mid, agree: s.filter(c => Math.abs(c - mid) <= 15).length / s.length };
  },
};
// "38 cents flat" and so on, for showing a tuning.
const tuningWords = v => v === 0 ? 'in tune' : `${Math.abs(v)} cents ${v > 0 ? 'sharp' : 'flat'}`;
// The tuning in use: what the player's piano was found to be, or the setting if following is switched off.
const effectiveTuning = c => Math.round(typeof c.auto === 'number' && c.follow !== false ? c.auto : (c.tuning || 0));

// Takes a steady tone of frequency f out of the sound: the part of the sound that is a sine wave of that frequency, found by
// least squares over the whole slice, is subtracted. Unlike a filter this leaves no start-up ripple at the front of the slice.
const toneScratch = { n: 0, S: null, C: null };
function removeTone(buf, f, rate) {
  const n = buf.length, w = 2 * Math.PI * f / rate, c2 = 2 * Math.cos(w);
  if (toneScratch.n !== n) { toneScratch.n = n; toneScratch.S = new Float64Array(n); toneScratch.C = new Float64Array(n); }
  const S = toneScratch.S, C = toneScratch.C;
  let s1 = -Math.sin(w), s0 = 0, k1 = Math.cos(w), k0 = 1, sa = 0, sb = 0;
  for (let i = 0; i < n; i++) {
    S[i] = s0; C[i] = k0; sa += buf[i] * s0; sb += buf[i] * k0;
    const sn = c2 * s0 - s1; s1 = s0; s0 = sn;
    const kn = c2 * k0 - k1; k1 = k0; k0 = kn;
  }
  const a = 2 * sa / n, b = 2 * sb / n;
  for (let i = 0; i < n; i++) buf[i] -= a * S[i] + b * C[i];
}

// Names the note in the newest part of the sound. A short slice answers quickly; low or unclear notes use a longer one.
// "tuning" is how many cents the piano sits above standard. "expect" lists the notes the music wants next: if the
// sound is unclear but plainly repeats at the rate of one of them, that note is given the benefit of the doubt, and a
// sound that is plainly closer to a wanted note than a little over half a semitone counts as that note even where the
// nearest note name is the next one.
// "stay" is the note already sounding: its pitch is not taken for the note next to it unless it clearly moves there, so
// that a piano sitting half way between two notes does not flicker from one to the other.
function framePitch(buf, rate, tuning = 0, expect = [], stay = null) {
  const exact = f => 69 + 12 * Math.log2(f / 440) - tuning / 100;
  const found = (f, clear) => {
    const x = exact(f);
    let midi = Math.round(x);
    if (stay !== null && midi !== stay && Math.abs(x - stay) < .58) midi = stay;
    else if (expect.length && !expect.includes(midi)) {
      let best = null;
      for (const e of expect) if (Math.abs(x - e) < .62 && (best === null || Math.abs(x - e) < Math.abs(x - best))) best = e;
      if (best !== null) midi = best;
    }
    // cents: how far the sound is from the note that was named, whatever tuning is in use
    return { midi, cents: Math.round((x - midi) * 100 + tuning), clear };
  };
  const short = yinPitch(buf.subarray(buf.length - 2048), rate, 100);
  if (short.freq >= 130 && short.clarity >= .85) return found(short.freq, short.clarity >= .93);
  const long = yinPitch(buf, rate, 55);
  if (long.freq && long.clarity > .8) return found(long.freq, long.clarity >= .93);
  for (const m of expect) {
    if (long.freq && long.clarity > .6 && (Math.round(exact(long.freq)) - m) % 12 === 0) return { midi: m, cents: null };
    const tau = rate / (440 * Math.pow(2, (m - 69 + tuning / 100) / 12));
    for (let t = Math.floor(tau * .96); t <= Math.ceil(tau * 1.04) && t < long.d.length; t++) {
      if (long.d[t] < .3) return { midi: m, cents: null };
    }
  }
  return { midi: null, cents: null };
}

// Groups pitch frames into separate notes. Feed it one frame about every 16 ms.
class NoteTracker {
  constructor(onNote, config = {}, onRelease = null) { this.onNote = onNote; this.config = config; this.onRelease = onRelease; this.reset(); }
  reset() { this.current = null; this.cand = null; this.count = 0; this.candAt = 0; this.recent = []; this.onsetAt = -1; this.floor = .004; this.quiet = 0; this.lastAt = -9; this.gate = .006; this.sounding = null; this.tail = []; this.gone = 0; this.seen = 0; }
  // The note being held has ended. "cut" means a new key press ended it.
  release(t, cut, sure = true) {
    const m = this.sounding;
    this.sounding = null;
    if (m !== null && !cut) { this.lastRelMidi = m; this.lastRelAt = this.now; }
    if (m !== null && this.onRelease) this.onRelease(m, t, cut, sure);
  }
  frame(rms, midi, t, eased = false) {
    this.now = t;
    const sens = this.config.sens || 6;
    this.floor = rms < this.floor ? rms * .3 + this.floor * .7 : this.floor * 1.001;
    // Higher sensitivity lets quieter playing through, and takes a smaller jump in loudness to mean a new key.
    // However high the sensitivity, a sound far quieter than the player's usual notes is not a note.
    const gate = this.gate = Math.max(.024 * Math.pow(.74, sens - 1), Math.min(.05, this.floor * (3.8 - sens * .15)), (this.typ || 0) * .07);
    const g = eased ? gate * .45 : gate; // the level a new note must reach
    if (this.sounding !== null) {
      // A held piano note fades slowly. Lifting the key makes the loudness fall away sharply.
      // The two strings of a key beat against each other, so the loudness swells and dips while the key is held.
      // A key is only taken as let go when the sound stays low for about a quarter of a second, well under a reference
      // level that fades slowly, so that a dip does not count. The release is dated from when the fall began.
      this.ref = Math.max(rms, (this.ref || 0) * .97);
      const still = midi === this.sounding && rms > gate * .5;
      const fell = rms < Math.max(.0011, Math.min(this.floor * 1.25, gate * .3)) || (t - this.lastAt > .14 && rms < this.ref * (still ? .12 : .25));
      const sharp = t - this.lastAt > .14 && rms < this.ref * (still ? .12 : .25);
      if (fell) { if (!this.goneSince) { this.goneSince = t; this.sure = sharp; } this.gone++; } else { this.gone = 0; this.goneSince = 0; }
      // "sure" is false when the note only faded into the room noise, which could be a long note simply dying away.
      if (this.gone >= 14) this.release(this.goneSince - .02, false, this.sure);
    }
    const low = this.recent.length ? Math.min(...this.recent) : 0;
    // Two notes ringing together make the loudness wobble. A real key press also rises above the recent peak.
    const peak = this.recent.length ? Math.max(...this.recent) : 0;
    this.recent.push(rms); if (this.recent.length > 10) this.recent.shift();
    // The first moments of listening have nothing to compare with: a tone already there is not a key struck.
    this.seen = (this.seen || 0) + 1;
    if (rms > g && rms > low * (1.65 - sens * .04) + .0015 && rms > peak * 1.07 && t - this.lastAt > .09 && (this.onsetAt < 0 || t - this.onsetAt > .12)
      && (this.seen > 10 || !NoteTracker.ignoreSteady)) {
      // A key was struck. Forget the pitch heard so far, which belongs to the note before.
      this.onsetAt = t; this.cand = null; this.count = 0; this.onsetRms = rms; this.onsetPeak = peak;
    }
    if (rms < g) {
      if (++this.quiet >= 6) { this.current = null; this.cand = null; this.count = 0; }
      return;
    }
    this.quiet = 0;
    if (midi === null) return;
    if (midi === this.cand) this.count++; else { this.cand = midi; this.count = 1; this.candAt = t; }
    const struck = this.onsetAt >= 0 && t - this.onsetAt < .35;
    // A tone that does not change in loudness (a hum, a fan, a charger's whine) is not a piano note, which always dies away.
    // With no key strike to show it began, such a sound is not taken for a note.
    // Nor is one that only shows because the note before it faded away, leaving the steady tone underneath.
    const last = this.recent.slice(-8), flat = NoteTracker.ignoreSteady && last.length >= 8
      && (Math.max(...last) < Math.min(...last) * 1.3 || rms < last[0] * .85);
    // Just after a key strike the pitch may still be put right (the strike's noise can fool the first reading).
    const fixing = t - this.lastAt < .4;
    let accept = false;
    if (struck) {
      // Wait just long enough for the new note to fill the listening window.
      accept = this.count >= 3 && t - this.onsetAt >= (this.config.quick === false ? .1 : .055);
    } else if (this.current !== null && midi !== this.current && this.count >= 8 && (!flat || fixing)) {
      // A change with no new hammer strike: ignore jumps to a harmonic of the note still ringing.
      accept = ![12, 19, 24, 28, 31, 34, 36].includes(Math.abs(midi - this.current));
    } else if (this.current === null && this.count >= 8 && t - this.lastAt > .2 && rms > g * 1.8 && !flat
      && midi !== this.sounding && !(midi === this.lastRelMidi && t - this.lastRelAt < 1.5)) accept = true; // not the swell of a note just heard
    // The same key "struck again" while it is still ringing, with hardly any rise in loudness, is the swell of a held note.
    if (accept && struck && midi === this.sounding && this.onsetRms < this.onsetPeak * 1.25) {
      this.onsetAt = -1; this.cand = null; this.count = 0;
      return;
    }
    if (accept) {
      const at = struck ? this.onsetAt : this.candAt;
      this.release(at, true);
      this.typ = this.typ ? this.typ * .85 + rms * .15 : rms;
      this.current = midi; this.lastAt = t; this.onsetAt = -1; this.recent = [rms];
      this.sounding = midi; this.tail = [rms]; this.gone = 0; this.goneSince = 0; this.ref = rms;
      this.onNote(midi, at);
    }
  }
}

NoteTracker.ignoreSteady = true; // a steady tone that began with no key strike is not a note (tests switch it off to compare)

const NO_SOUND = new Float32Array(0);
const Listen = {
  removeTones: true, // steady tones found in the room are taken out of the sound (the single-note listener; tests switch it off)
  onNote: null,   // (midi, seconds, source)
  onRelease: null, // (midi, seconds, cutByNewNote, source)
  onLevel: null,  // (rms, midi|null, gate, cents|null)
  // set from the settings page. "auto" is the tuning found by listening to the piano, "gain0" the volume lift it last needed.
  config: { sens: 6, quick: true, tuning: 0, auto: null, follow: true, gain0: 0 },
  onTuning: null,  // (cents): the tuning in use has changed
  onGain: null,    // (gain): the volume lift to start from next time
  expect: [],     // the notes the current screen is waiting for
  poly: false,    // true when the music has chords or two hands
  ringing: [],    // notes played earlier that may still be sounding
  first: [],      // of the expected notes, those due next
  stream: null, timer: null, recorder: null, chunks: [], midiNames: [],
  now: () => performance.now() / 1000,
  emit(midi, t, source) { if (this.onNote) this.onNote(midi, t, source); },
  usingMidi() { return this.midiNames.length > 0; },
  lift(midi, t, cut, source, sure) { if (this.onRelease) this.onRelease(midi, t, cut, source, sure); },

  async startMic() {
    this.wanted = true;
    if (this.stream) return true;
    // A second request made while the first is still opening shares it.
    if (!this.opening) this.opening = this.openStream().finally(() => { this.opening = null; });
    await this.opening;
    // It was switched off again while it was still opening (the screen was left, say): it must not stay on.
    if (!this.wanted) this.stopMic();
    return true;
  },
  // The tablet app can read the microphone directly (RawMic.java): no automatic volume, noise removal or echo control,
  // which would otherwise blur soft notes and chords. Returns { rate, read(buf) } or null to use the browser's microphone.
  async openNative() {
    try {
      const A = window.AndroidAudio;
      if (!A) return null;
      if (!A.permitted()) { // the first time, the browser asks for the permission
        const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
        probe.getTracks().forEach(t => t.stop());
      }
      const kind = A.start();
      if (!kind) return null;
      const ring = new Float32Array(4096);
      let lastData = performance.now();
      this.native = { kind, chunks: null };
      this.sourceText = `Raw microphone (${kind})`;
      return {
        rate: A.rate(),
        read: buf => {
          const text = A.read();
          this.fresh = NO_SOUND; // the sound that arrived since the last read, for the AI note model (it needs all of it, in order)
          if (text) {
            const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0)), pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
            const all = new Float32Array(pcm.length);
            for (let i = 0; i < pcm.length; i++) all[i] = pcm[i] / 32768;
            this.fresh = all;
            const n = Math.min(pcm.length, ring.length);
            ring.copyWithin(0, n);
            for (let i = 0; i < n; i++) ring[ring.length - n + i] = pcm[pcm.length - n + i] / 32768;
            if (this.native && this.native.chunks) this.native.chunks.push(Float32Array.from(ring.subarray(ring.length - n)));
            lastData = performance.now();
          } else if (performance.now() - lastData > 700) { A.start(); lastData = performance.now(); } // it was stopped, e.g. by the screen turning off
          buf.set(ring);
        },
      };
    } catch (e) {
      this.native = null;
      return null;
    }
  },
  async openStream() {
    const raw = !window.AndroidAudio || store.data.opts.rawMic === false ? null : await this.openNative();
    let rate, read;
    if (raw) {
      this.stream = { getTracks: () => [] };
      ({ rate, read } = raw);
    } else {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      this.stream = stream;
      const ctx = Sound.get();
      this.source = ctx.createMediaStreamSource(stream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      this.source.connect(this.analyser);
      this.sourceText = 'Browser microphone';
      rate = ctx.sampleRate;
      read = buf => this.analyser.getFloatTimeDomainData(buf);
    }
    this.rate = rate;
    if (typeof Learn !== 'undefined') Learn.apply(rate); // the notes the player recorded with "Learn my piano" (a top-level const is not on window)
    const buf = new Float32Array(4096);
    // The AI note model (ai.js) hears far better than the standard listening below. While smart note recognition is switched
    // on, only the model reports notes, even while it is starting: the standard listening takes a key's click and room noise
    // for notes. The standard listening still sets the volume and the loudness limits, and reports the notes when the switch
    // is off.
    const ai = typeof Ai !== 'undefined' ? Ai.session(this, rate, (m, t) => { if (!this.usingMidi()) this.emit(m, t, 'mic'); },
      (m, t, cut, sure) => { if (!this.usingMidi()) this.lift(m, t, cut, 'mic', sure); }) : null;
    this.ai = ai;
    if (ai && Ai.enabled()) Ai.load();
    const basic = () => !this.usingMidi() && !(ai && Ai.enabled());
    const pipe = this.makePipe(rate, (m, t) => { if (basic()) this.emit(m, t, 'mic'); },
      (m, t, cut, sure) => { if (basic()) this.lift(m, t, cut, 'mic', sure); });
    this.pipe = pipe;
    this.timer = setInterval(() => {
      this.fresh = null; read(buf); const t = this.now();
      pipe.step(buf, t);
      if (ai && !this.onFrame) ai.step(buf, t, pipe.rms, (this.poly ? pipe.chords : pipe.tracker).gate, effectiveTuning(this.config), this.native ? this.fresh : null);
    }, 16);
  },
  // Everything that happens to one new slice of sound. "buf" holds the newest 4096 samples and "t" is the time in seconds.
  // The timer above calls it, and so do the tests, which feed it synthesised piano sound.
  makePipe(rate, emit, lift) {
    // The raw microphone of a tablet can be very quiet, and the thresholds below assume a usual level. So the sound is lifted
    // until the player's own notes come out at a usual loudness: listening starts with a generous lift (or the one these
    // notes needed last time) and settles to what the playing shows.
    const start = this.config.gain0 || 6;
    const pipe = { gain: start, want: start, raw: 0, rms: 0, tuneAt: -9 };
    const noted = (m, t) => {
      noteAt = t;
      const level = pipe.rms / pipe.gain; // how loud the note is at the microphone itself
      pipe.raw = pipe.raw ? pipe.raw * .75 + level * .25 : level;
      pipe.want = Math.min(16, Math.max(1, .06 / pipe.raw));
      emit(m, t);
    };
    // Steady tones in the room (a hum, a charger's whine), found while no key is being played. A tone on the pitch of a quiet
    // note can drown it, so for the single-note listener each one is taken out of the sound.
    const tones = pipe.tones = []; // { f, a, miss }: being taken out
    let maybe = [], toneAt = -9, noteAt = -9;
    const learnTones = (buf, gate) => {
      const found = peaksOf(spectrum(buf.subarray(buf.length - FFT_SIZE)), rate, .1).list, least = gate * .25, next = [];
      for (const p of found) {
        if (p.a < least || p.f < 100 || p.f > 2500) continue;
        const known = tones.find(k => Math.abs(cents(p.f, k.f)) < 40);
        if (known) { known.miss = 0; known.f += (p.f - known.f) * .3; known.a = p.a; continue; }
        const c = maybe.find(k => Math.abs(cents(p.f, k.f)) < 40);
        // it has to stay about as loud for a second or so: a note, even a long one, fades
        if (c && p.a > c.a * .75 && p.a < c.a * 1.33) next.push({ f: p.f, a: c.a, n: c.n + 1 }); else next.push({ f: p.f, a: p.a, n: 1 });
      }
      for (const k of tones) if (!found.some(p => p.a > k.a * .5 && Math.abs(cents(p.f, k.f)) < 40)) k.miss++;
      for (let i = tones.length - 1; i >= 0; i--) if (tones[i].miss >= 4) tones.splice(i, 1);
      maybe = next.filter(c => {
        if (c.n < 5) return true;
        if (tones.length < 4) tones.push({ f: c.f, a: c.a, miss: 0 });
        return false;
      });
    };
    const tracker = pipe.tracker = new NoteTracker(noted, this.config, lift);
    // Music with several notes at once is checked against the spectrum instead (poly.js).
    const chords = pipe.chords = new ChordTracker(noted, this.config, lift);
    // What the listener has worked out about the room and the playing, for the microphone check.
    pipe.level = () => {
      const w = this.poly ? chords : tracker, loud = tones.slice().sort((a, b) => b.a - a.a)[0];
      return { floor: w.floor, gate: w.gate, typ: w.typ || 0, gain: pipe.gain,
        tone: loud ? Math.round(69 + 12 * Math.log2(loud.f / 440)) : pipe.tone && pipe.tone.steady ? pipe.tone.midi : null };
    };
    pipe.step = (buf, t) => {
      // More lift is added at once. Less is taken away only between notes: lowering it during a note would make that note
      // seem to fade. Raising it during a note is gentle enough not to look like a new key.
      const idle = tracker.sounding === null && chords.held.size === 0;
      if (pipe.want > pipe.gain) pipe.gain = Math.min(pipe.want, pipe.gain * (idle ? 1.03 : 1.012));
      else if (idle) pipe.gain += (pipe.want - pipe.gain) * .03;
      if (pipe.gain > 1.02) for (let i = 0; i < buf.length; i++) buf[i] *= pipe.gain;
      // Steady tones are looked for four times a second (not just after a key strike) and taken out of the sound. One counts
      // only when it stays about as loud for over a second, which a piano note never does.
      if (Listen.removeTones && !this.onFrame && !this.poly) {
        if (t - noteAt > .3 && t - toneAt > .25) { toneAt = t; learnTones(buf, tracker.gate); }
        for (const k of tones) removeTone(buf, k.f, rate);
      }
      // Loudness from only the newest samples, so that a new key strike shows up at once.
      let s = 0;
      for (let i = buf.length - 768; i < buf.length; i++) s += buf[i] * buf[i];
      const rms = pipe.rms = Math.sqrt(s / 768);
      // "Learn my piano" takes the raw sound for itself.
      if (this.onFrame) { this.onFrame(rms, buf, rate, t); return rms; }
      if (this.poly) {
        chords.frame(rms, buf, rate, t, this.expect, this.ringing, this.first.length ? this.first : this.expect);
        if (t - pipe.tuneAt > .5) { pipe.tuneAt = t; this.followTuning(); }
        if (this.onLevel) this.onLevel(rms, null, chords.gate, null);
        return rms;
      }
      // When the music is waiting for certain notes, a quieter sound that is one of them is let through.
      const p = rms >= tracker.gate * (this.expect.length ? .3 : .8) ? framePitch(buf, rate, effectiveTuning(this.config), this.expect, tracker.sounding) : { midi: null, cents: null };
      // A tone that stays the same for a couple of seconds is a hum or a whine, not a piano note (a note always dies away).
      // It is only reported, for the microphone check: the listening already ignores a steady tone that nobody struck.
      const tn = pipe.tone || (pipe.tone = { midi: null, level: 0, since: 0, last: 0, steady: false }), raw = rms / pipe.gain;
      if (p.midi !== null && p.clear && rms > tracker.gate) {
        if (p.midi === tn.midi && raw > tn.level * .7 && raw < tn.level * 1.4) tn.last = t;
        else { tn.midi = p.midi; tn.level = raw; tn.since = t; tn.last = t; }
      } else if (t - tn.last > .6) tn.midi = null;
      tn.steady = tn.midi !== null && t - tn.since >= 2.5;
      if (p.clear && p.cents !== null && rms > tracker.gate * 2) Tuner.add(p.cents, t);
      if (t - pipe.tuneAt > .5) { pipe.tuneAt = t; this.followTuning(); }
      tracker.frame(rms, p.midi, t, p.midi !== null && this.expect.includes(p.midi));
      if (this.onLevel) this.onLevel(rms, p.midi, tracker.gate, p.cents);
      return rms;
    };
    return pipe;
  },
  // Moves the tuning in use towards what the playing shows, once the measurements agree.
  followTuning() {
    // With nothing known yet, three agreeing measurements are enough to start from; changes after that are made slowly.
    const first = typeof this.config.auto !== 'number', e = Tuner.read(first ? 3 : 8);
    if (!e || e.agree < .7 || this.config.follow === false) return;
    const cur = first ? (this.config.tuning || 0) : this.config.auto, d = e.cents - cur;
    if (Math.abs(d) < 3) return;
    this.config.auto = Math.max(-60, Math.min(60, cur + d * (first ? 1 : .6)));
    if (this.onTuning) this.onTuning(this.config.auto);
  },
  stopMic() {
    this.wanted = false;
    clearInterval(this.timer); this.timer = null;
    // The volume lift this microphone needed is kept, so that the next time starts there.
    if (this.pipe && this.pipe.raw) { this.config.gain0 = +this.pipe.want.toFixed(2); if (this.onGain) this.onGain(this.config.gain0); }
    this.pipe = null;
    if (this.ai) { this.ai.stop(); this.ai = null; }
    if (this.native) { try { window.AndroidAudio.stop(); } catch (e) { /* already stopped */ } this.native = null; }
    if (this.source) this.source.disconnect();
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = this.source = this.analyser = null;
  },
  // Keeps the sound of the take so that it can be played back.
  startRecording() {
    this.recorder = null; this.chunks = [];
    if (this.native) { this.native.chunks = []; return; } // the raw microphone is kept as a WAV file
    if (!this.stream || !window.MediaRecorder) return;
    this.recorder = new MediaRecorder(this.stream);
    this.recorder.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    this.recorder.start();
  },
  stopRecording() {
    if (this.native && this.native.chunks) {
      const parts = this.native.chunks; this.native.chunks = null;
      const total = parts.reduce((n, c) => n + c.length, 0);
      if (!total) return Promise.resolve(null);
      const wav = new DataView(new ArrayBuffer(44 + total * 2)), rate = this.rate;
      const text = (at, s) => [...s].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)));
      text(0, 'RIFF'); wav.setUint32(4, 36 + total * 2, true); text(8, 'WAVEfmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true);
      wav.setUint16(22, 1, true); wav.setUint32(24, rate, true); wav.setUint32(28, rate * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
      text(36, 'data'); wav.setUint32(40, total * 2, true);
      let at = 44;
      for (const c of parts) for (let i = 0; i < c.length; i++, at += 2) wav.setInt16(at, Math.max(-1, Math.min(1, c[i])) * 32767, true);
      return Promise.resolve(URL.createObjectURL(new Blob([wav], { type: 'audio/wav' })));
    }
    const r = this.recorder;
    this.recorder = null;
    if (!r || r.state === 'inactive') return Promise.resolve(null);
    return new Promise(done => {
      r.onstop = () => done(this.chunks.length ? URL.createObjectURL(new Blob(this.chunks, { type: r.mimeType })) : null);
      r.stop();
    });
  },

  midiMessage(status, note, velocity) {
    const kind = status & 0xf0;
    if (kind === 0x90 && velocity > 0) this.emit(note, this.now(), 'midi');
    else if (kind === 0x80 || kind === 0x90) this.lift(note, this.now(), false, 'midi');
  },
  initMidi() {
    if (window.AndroidMidi) { window.AndroidMidi.ready(); return; }
    if (!navigator.requestMIDIAccess || window.location.hostname === 'piano.local') return;
    navigator.requestMIDIAccess().then(access => {
      const hook = () => {
        this.midiNames = [];
        access.inputs.forEach(i => {
          this.midiNames.push(i.name);
          i.onmidimessage = e => this.midiMessage(e.data[0], e.data[1], e.data[2]);
        });
        if (this.onDevices) this.onDevices();
      };
      access.onstatechange = hook; hook();
    }).catch(() => {});
  },
};
// Called by the Android app.
window.midiIn = (s, n, v) => Listen.midiMessage(s, n, v);
window.midiDevices = names => { Listen.midiNames = names; if (Listen.onDevices) Listen.onDevices(); };
