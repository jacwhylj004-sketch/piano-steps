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

// Names the note in the newest part of the sound. A short slice answers quickly; low or unclear notes use a longer one.
// "tuning" is how many cents the piano sits above standard. "expect" lists the notes the music wants next: if the
// sound is unclear but plainly repeats at the rate of one of them, that note is given the benefit of the doubt.
function framePitch(buf, rate, tuning = 0, expect = []) {
  const exact = f => 69 + 12 * Math.log2(f / 440) - tuning / 100;
  const found = f => {
    const x = exact(f);
    return { midi: Math.round(x), cents: Math.round((x - Math.round(x)) * 100 + tuning) };
  };
  const short = yinPitch(buf.subarray(buf.length - 2048), rate, 100);
  if (short.freq >= 130 && short.clarity >= .85) return found(short.freq);
  const long = yinPitch(buf, rate, 55);
  if (long.freq && long.clarity > .8) return found(long.freq);
  for (const m of expect) {
    if (long.freq && long.clarity > .6 && (Math.round(exact(long.freq)) - m) % 12 === 0) return { midi: m, cents: null };
    const tau = rate / (440 * Math.pow(2, (m - 69 + tuning / 100) / 12));
    for (let t = Math.floor(tau * .975); t <= Math.ceil(tau * 1.025) && t < long.d.length; t++) {
      if (long.d[t] < .3) return { midi: m, cents: null };
    }
  }
  return { midi: null, cents: null };
}

// Groups pitch frames into separate notes. Feed it one frame about every 16 ms.
class NoteTracker {
  constructor(onNote, config = {}, onRelease = null) { this.onNote = onNote; this.config = config; this.onRelease = onRelease; this.reset(); }
  reset() { this.current = null; this.cand = null; this.count = 0; this.candAt = 0; this.recent = []; this.onsetAt = -1; this.floor = .004; this.quiet = 0; this.lastAt = -9; this.gate = .006; this.sounding = null; this.tail = []; this.gone = 0; }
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
    const gate = this.gate = Math.max(.024 * Math.pow(.74, sens - 1), Math.min(.05, this.floor * (3.8 - sens * .15)));
    const g = eased ? gate * .6 : gate; // the level a new note must reach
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
    if (rms > g && rms > low * (1.65 - sens * .04) + .0015 && rms > peak * 1.07 && t - this.lastAt > .09 && (this.onsetAt < 0 || t - this.onsetAt > .12)) {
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
    let accept = false;
    if (struck) {
      // Wait just long enough for the new note to fill the listening window.
      accept = this.count >= 3 && t - this.onsetAt >= (this.config.quick === false ? .1 : .055);
    } else if (this.current !== null && midi !== this.current && this.count >= 8) {
      // A change with no new hammer strike: ignore jumps to a harmonic of the note still ringing.
      accept = ![12, 19, 24, 28, 31, 34, 36].includes(Math.abs(midi - this.current));
    } else if (this.current === null && this.count >= 8 && t - this.lastAt > .2 && rms > g * 1.8
      && midi !== this.sounding && !(midi === this.lastRelMidi && t - this.lastRelAt < 1.5)) accept = true; // not the swell of a note just heard
    // The same key "struck again" while it is still ringing, with hardly any rise in loudness, is the swell of a held note.
    if (accept && struck && midi === this.sounding && this.onsetRms < this.onsetPeak * 1.25) {
      this.onsetAt = -1; this.cand = null; this.count = 0;
      return;
    }
    if (accept) {
      const at = struck ? this.onsetAt : this.candAt;
      this.release(at, true);
      this.current = midi; this.lastAt = t; this.onsetAt = -1; this.recent = [rms];
      this.sounding = midi; this.tail = [rms]; this.gone = 0; this.goneSince = 0; this.ref = rms;
      this.onNote(midi, at);
    }
  }
}

const Listen = {
  onNote: null,   // (midi, seconds, source)
  onRelease: null, // (midi, seconds, cutByNewNote, source)
  onLevel: null,  // (rms, midi|null, gate, cents|null)
  config: { sens: 6, quick: true, tuning: 0 }, // set from the settings page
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
    if (this.stream) return true;
    // A second request made while the first is still opening shares it.
    if (!this.opening) this.opening = this.openStream().finally(() => { this.opening = null; });
    await this.opening;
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
          if (text) {
            const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0)), pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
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
    this.rate = rate; this.gain = 1; this.peak = 0;
    if (window.Learn) Learn.apply(rate); // the notes the player recorded with "Learn my piano"
    const buf = new Float32Array(4096);
    const tracker = new NoteTracker((m, t) => { if (!this.usingMidi()) this.emit(m, t, 'mic'); }, this.config,
      (m, t, cut, sure) => { if (!this.usingMidi()) this.lift(m, t, cut, 'mic', sure); });
    // Music with several notes at once is checked against the spectrum instead (poly.js).
    const chords = new ChordTracker((m, t) => { if (!this.usingMidi()) this.emit(m, t, 'mic'); }, this.config,
      (m, t, cut, sure) => { if (!this.usingMidi()) this.lift(m, t, cut, 'mic', sure); });
    this.timer = setInterval(() => {
      read(buf);
      // Soft playing, or a raw microphone with no automatic volume, is lifted slowly towards a usual level.
      let pk = 0;
      for (let i = buf.length - 768; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > pk) pk = a; }
      this.peak = Math.max(pk, (this.peak || 0) * .9994);
      const target = Math.min(8, Math.max(1, .15 / Math.max(this.peak, .02)));
      this.gain = this.gain || 1;
      this.gain += (target - this.gain) * (target > this.gain ? .002 : .05);
      if (this.gain > 1.02) for (let i = 0; i < buf.length; i++) buf[i] *= this.gain;
      // Loudness from only the newest samples, so that a new key strike shows up at once.
      let s = 0;
      for (let i = buf.length - 768; i < buf.length; i++) s += buf[i] * buf[i];
      const rms = Math.sqrt(s / 768);
      // "Learn my piano" takes the raw sound for itself.
      if (this.onFrame) { this.onFrame(rms, buf, rate, this.now()); return; }
      if (this.poly) {
        chords.frame(rms, buf, rate, this.now(), this.expect, this.ringing, this.first.length ? this.first : this.expect);
        if (this.onLevel) this.onLevel(rms, null, chords.gate, null);
        return;
      }
      // When the music is waiting for certain notes, a quieter sound that is one of them is let through.
      const p = rms >= tracker.gate * (this.expect.length ? .4 : .8) ? framePitch(buf, rate, this.config.tuning, this.expect) : { midi: null, cents: null };
      tracker.frame(rms, p.midi, this.now(), p.midi !== null && this.expect.includes(p.midi));
      if (this.onLevel) this.onLevel(rms, p.midi, tracker.gate, p.cents);
    }, 16);
  },
  stopMic() {
    clearInterval(this.timer); this.timer = null;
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
