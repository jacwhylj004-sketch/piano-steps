'use strict';
// Note recognition by an AI model: Spotify's Basic Pitch (Apache 2.0), run on its own thread (ai-worker.js). It was
// trained on recordings of real instruments and hears chords, fast notes and the sustain pedal far better than the hand-made
// listening in listen.js and poly.js. The music still helps: notes the screen is waiting for need less proof than others,
// and a sound that is only an overtone of a note being played is ignored.
//
// The model looks at the last 2 seconds at once and needs a moment of sound after a key is struck to be sure of it (tests: 0.07 s
// is enough, 0.04 s is not), so a note is reported about 0.1 s late plus the time the model takes. The time given with each
// note is when the key was struck.
const AI_RATE = 22050, AI_SAMPLES = 43844, AI_HOP = 256, AI_FRAMES = 172, AI_KEYS = 88, AI_LOW = 21;
// How sure the model must be (its chance of a new note, 0 to 1) before a note is reported. All chosen from tests in which the
// notes really played were known (tools\song-test.js, section 6 of the build document), not from theory.
//   margin: seconds of sound after a strike that are looked at before it is judged (the delay of every note)
//   exp: for a note the screen is waiting for; other: for any other note (at microphone sensitivity 6)
//   again: for a key that still sounds being struck again (a note ringing in the pedal is easily taken for a new strike)
//   sus: how strongly the key must keep sounding after its strike (a smear onto a neighbour of a played note does not)
//   flatExtra: more sound is looked at when the piano is more than 15 cents from standard pitch, whose notes are less certain
const AI_TUNE = { margin: .09, flatExtra: .05, exp: .35, other: .55, again: .7, sus: .3 };
// A look runs on the ordinary processor (ai-worker.js), so the graphics chip is left to draw the screen. Looks are never run
// back to back: a quarter as long again as a look took is left free (AI_REST_PROCESSOR), so that the processor is not flat out
// for the whole of a piece. Where the network has to use the graphics chip after all, half as long again as its graphics part
// took is left free (AI_REST). Looks never start closer than AI_APART seconds.
// The model is never given up for being slow (versions 1.7.1 to 1.7.3 did that, and quietly fell back to the standard
// listening, which takes clicks and noise for notes): a slow tablet just hears of notes a little later.
const AI_REST = .5, AI_REST_PROCESSOR = .25, AI_APART = .08;
// One look covers about the last second (ai-worker.js), so the free time is never allowed to stretch the looks further apart
// than AI_MOST_APART seconds: sound between them would never be looked at.
const AI_MOST_APART = .85;
const AI_SLOW = 400;                          // above this (ms a look) the settings page says notes will show late
const AI_FAILS = 3, AI_RESTARTS = 3;          // looks failing in a row before the model is started again, and how often
// The moment the model gives for a strike can shift by a few hundredths of a second from one look to the next, so a strike
// could be just too new in one look and just too old in the following one. Each look therefore goes back AI_OVERLAP seconds
// into what the last one covered; a note already reported is not reported twice (see lastOn).
const AI_OVERLAP = .035;
// Only strikes the model is sure of are picked up from that stretch, so that going back does not let more room noise through.
const AI_SURE = .7;
// The model turns up the volume of whatever it is given, so in a room's hiss it "hears" notes, readily the ones the screen is
// waiting for. So a note only counts if the sound is as loud as a note must be (as for the standard listening) and either
// something was struck there (the sound is AI_RISE times louder than just before, or AI_ABOVE times the quietest of the last
// second and a half) or it is plainly loud (AI_PLAIN times the level a note must reach). Chosen from tests: hiss stays at one
// level, while every real note tried passed one of these.
const AI_RISE = 1.25, AI_ABOVE = 2, AI_PLAIN = 6;
// A key can click as it starts to go down, before its hammer reaches the string. A click is over within a few hundredths of a
// second but a string goes on sounding, so nothing was played if the sound 45 to 85 ms after the moment has fallen below
// AI_DIED of the loudest it was at the moment. Tests: of about 840 notes really played none fell below 0.45; most clicks were under 0.1.
const AI_DIED = .4;
// Whether a key is still held is judged from the sound, not from the model: the model stops finding a fading note "sounding"
// while its key is still down (in tests with piano recordings, often within a second). The loudness at the key's own pitch
// and its first overtones is measured every AI_LIFT_STEP seconds. A lifted key's damper stops the string fast: the key is
// taken as let go when that loudness falls below AI_LIFT_RATIO of what it was AI_LIFT_SPAN steps before and stays there for
// AI_LIFT_HOLD steps. A string dying away by itself, even a quick high one, does not fall that fast. Chosen with
// tools\release-probe.js; checked with tools\hold-test.js.
const AI_LIFT_STEP = .02, AI_LIFT_SPAN = 6, AI_LIFT_HOLD = 8, AI_LIFT_RATIO = .22;
const AI_LIFT_FAINT = .01;                   // below this share of its loudest, a note has faded: nothing more can be told
const AI_LIFT_SHARE = .4;                    // how much of a key's loudness must be in frequencies no other note shares
const AI_LIFT_SIZE = 4096;                   // samples measured each time (under a tenth of a second)
const AI_LIFT_PARTS = [1, 2, 3, 4];          // the key's own pitch and overtones that are listened to
const aiPitch = (m, cents) => 440 * Math.pow(2, (m - 69 + (cents || 0) / 100) / 12);
const AI_RUMBLE = 36;                        // notes below this (C2) need more proof unless the screen expects them
const AI_OVERTONE = [12, 19, 24, 28, 31, 34, 36]; // semitones above a note where its overtones are (octave, twelfth, ...)
const aiClamp = (x, a, b) => Math.max(a, Math.min(b, x));

const Ai = {
  state: 'idle',  // idle, loading, ready, failed
  note: '',       // why it is not ready, in plain words
  backend: '', loadMs: 0, times: [], gpu: [], fails: 0, restarts: 0,
  worker: null, loading: null, waiting: new Map(), nextId: 1,
  enabled: () => store.data.opts.ai !== false,
  // Starts the model (once). Resolves true when it is ready.
  load() {
    if (this.loading) return this.loading;
    this.state = 'loading'; this.note = 'The note model is loading.';
    this.loading = new Promise(resolve => {
      const fail = msg => { clearTimeout(timer); this.giveUp(msg); resolve(false); };
      const timer = setTimeout(() => { if (this.state === 'loading') fail('The note model took too long to start.'); }, 90000);
      let w;
      try { w = new Worker('ai-worker.js'); } catch (e) { fail('The note model could not start: ' + e.message); return; }
      w.onerror = e => { if (this.state === 'loading') fail('The note model could not start' + (e.message ? ': ' + e.message : '.')); };
      w.onmessage = e => {
        const d = e.data || {};
        if (d.type === 'ready') {
          clearTimeout(timer); this.backend = d.backend; this.loadMs = d.ms;
          // Run by TensorFlow.js without the graphics chip it is far too slow to follow playing.
          if (d.backend !== 'processor' && d.backend !== 'webgl') fail('The note model cannot run fast enough on this device.');
          else { this.state = 'ready'; this.note = ''; resolve(true); }
        } else if (d.type === 'error' && !d.id) fail('The note model could not start: ' + d.message);
        else if (d.id && this.waiting.has(d.id)) {
          const q = this.waiting.get(d.id); this.waiting.delete(d.id);
          if (d.type === 'done') {
            this.fails = 0;
            this.times.push(d.ms); if (this.times.length > 30) this.times.shift();
            this.gpu.push(d.gpu === undefined ? d.ms : d.gpu); if (this.gpu.length > 30) this.gpu.shift();
            q.res(d);
          } else { q.rej(new Error(d.message)); this.failedLook(d.message); }
        }
      };
      this.worker = w;
    });
    return this.loading;
  },
  // Stops the model for as long as the app stays open, and says why.
  giveUp(why) {
    this.state = 'failed'; this.note = why;
    this.stopWorker(why);
  },
  stopWorker(why) {
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    for (const q of this.waiting.values()) q.rej(new Error(why));
    this.waiting.clear();
  },
  // Several looks failing in a row usually means the tablet took the graphics chip away (after the app was put aside, say):
  // the model is then started afresh.
  failedLook(why) {
    if (this.state !== 'ready' || ++this.fails < AI_FAILS) return;
    this.fails = 0;
    if (++this.restarts > AI_RESTARTS) { this.giveUp('The note model keeps failing: ' + why); return; }
    this.stopWorker(why); this.loading = null; this.times.length = 0; this.gpu.length = 0;
    this.load();
  },
  // The state in plain words, for the settings page.
  statusText() {
    if (!this.enabled()) return 'Off. The standard listening is used.';
    if (this.state === 'ready') { const s = this.speed(); return !s ? 'On and ready.' : `On. Each look at the sound takes about ${s} ms${s > AI_SLOW ? ', so notes show a little late on this tablet' : ''}.`; }
    if (this.state === 'loading') return 'Starting up…';
    if (this.state === 'failed') return this.note;
    return 'It starts when you begin listening.';
  },
  // Median time of the last runs, in milliseconds.
  speed() { return this.middle(this.times); },
  // Of that, the part done by the graphics chip (0 when the processor does it all).
  graphics() { return this.middle(this.gpu); },
  // How long from the start of one look to the start of the next at the soonest, in seconds (see AI_REST).
  spacing() { return (this.speed() + (this.backend === 'processor' ? AI_REST_PROCESSOR * this.speed() : AI_REST * this.graphics())) / 1000; },
  middle(list) { const s = list.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; },
  // Starts again after a failure (the retry button).
  retry() { if (this.state !== 'failed') return this.load(); this.loading = null; this.restarts = 0; this.fails = 0; return this.load(); },
  run(buf) {
    return new Promise((res, rej) => {
      const id = this.nextId++, timer = setTimeout(() => { this.waiting.delete(id); const why = 'The note model did not answer.'; rej(new Error(why)); this.failedLook(why); }, 8000);
      this.waiting.set(id, { res: d => { clearTimeout(timer); res(d); }, rej: e => { clearTimeout(timer); rej(e); } });
      if (!this.worker) { this.waiting.delete(id); clearTimeout(timer); rej(new Error('The note model is not running.')); return; }
      this.worker.postMessage({ type: 'run', id, buf }, [buf.buffer]);
    });
  },
  // listen: the Listen object (the notes the screen waits for come from it). emit(midi, seconds) and lift(midi, seconds, cut, sure)
  // are called as notes begin and end. opt.runner replaces the model (tests); opt.ready says when it can be used.
  session(listen, rate, emit, lift, opt = {}) { return new AiSession(listen, rate, emit, lift, opt); },
};

class AiSession {
  constructor(listen, rate, emit, lift, opt = {}) {
    Object.assign(this, { listen, rate, emit, lift });
    this.runner = opt.runner || (b => Ai.run(b));
    this.isReady = opt.ready || (() => Ai.state === 'ready' && Ai.enabled());
    this.ring = new Float32Array(Math.ceil(rate * 4)); this.w = 0; this.lastT = null;
    this.busy = false; this.stopped = false; this.margin = AI_TUNE.margin; this.startedAt = -9;
    this.apart = opt.apart === undefined ? AI_APART : opt.apart;
    this.activeAt = -9; this.doneTo = -9;
    this.sounding = new Map(); this.lastOn = new Map(); this.recent = []; this.sets = []; this.setKey = '';
    // sounding: notes the model still hears (used to judge new notes). down: keys taken to be held (what the screen is told).
    this.down = new Map(); this.tuning = 0;
    this.runs = 0;
    this.levels = []; // how loud it has been lately, as a multiple of the level a note must reach: [{ t, r }]
  }
  // Whether a key can have been struck at time t, going by how loud the sound was then (see AI_RISE).
  struck(t) {
    // the loudest it was just after t, as a multiple of the level a note must reach
    let level = -1;
    for (const l of this.levels) if (l.t >= t - .03 && l.t <= t + .09) level = Math.max(level, l.r);
    if (level < 0) return true; // not measured
    if (level < 1) return false;
    if (level >= AI_PLAIN) return true;
    const s = this.shape(t);
    return (s.dip > 0 && s.peak >= s.dip * AI_RISE) || (s.quiet > 0 && s.peak >= s.quiet * AI_ABOVE);
  }
  // From the sound itself: the loudest just after a time (peak), the quietest just before it (dip) and the quietest in the
  // second and a half before it (quiet). 0 where nothing was recorded.
  shape(t) {
    const r = this.ring, L = r.length, size = Math.round(this.rate * .02), step = size >> 1;
    const newest = Math.round((this.lastT - t) * this.rate); // how many samples back the time t is
    let peak = 0, dip = Infinity, quiet = Infinity;
    for (let back = Math.min(L - size, newest + Math.round(this.rate * 1.5)); back >= Math.max(0, newest - Math.round(this.rate * .09)); back -= step) {
      let i = (this.w - back - size + 2 * L) % L, e = 0;
      for (let k = 0; k < size; k++) { e += r[i] * r[i]; if (++i === L) i = 0; }
      if (!e) continue; // nothing was recorded here
      const v = Math.sqrt(e / size), at = (newest - back) / this.rate; // when this stretch of 20 ms is, from t
      if (at >= -.03) peak = Math.max(peak, v);
      else { quiet = Math.min(quiet, v); if (at >= -.15) dip = Math.min(dip, v); }
    }
    return { peak, dip: dip === Infinity ? 0 : dip, quiet: quiet === Infinity ? 0 : quiet };
  }
  // True when the sound at a time was over almost at once, as a click is (see AI_DIED).
  diedAway(t) {
    let loud = 0;
    for (let a = -.02; a < .035; a += .005) loud = Math.max(loud, this.loudness(t + a, t + a + .01));
    const after = this.loudness(t + .045, t + .085);
    return loud > 0 && after >= 0 && after < loud * AI_DIED;
  }
  // How loud the recorded sound was between two times (root mean square); -1 if none of it is held.
  loudness(from, to) {
    const r = this.ring, L = r.length;
    const first = Math.max(0, Math.round((this.lastT - to) * this.rate)), last = Math.min(L, Math.round((this.lastT - from) * this.rate));
    if (last <= first) return -1;
    let i = (this.w - last + 2 * L) % L, e = 0;
    for (let k = first; k < last; k++) { e += r[i] * r[i]; if (++i === L) i = 0; }
    return Math.sqrt(e / (last - first));
  }
  // True when notes are coming from the model, so that the standard listening can keep quiet.
  live() { return !this.stopped && this.isReady(); }
  put(src, from, to) {
    const r = this.ring, L = r.length;
    for (let i = from; i < to; i++) { r[this.w] = src ? src[i] : 0; if (++this.w === L) this.w = 0; }
  }
  latest(count) {
    const out = new Float32Array(count), r = this.ring, L = r.length;
    let i = (this.w - Math.min(count, L) + L) % L;
    for (let k = count - Math.min(count, L); k < count; k++) { out[k] = r[i]; if (++i === L) i = 0; }
    return out;
  }
  // The expected and ringing notes, over the time from a little before `t` until now (the screen moves on as notes are heard).
  setsFor(t) {
    const exp = new Set(), first = new Set(), ring = new Set();
    for (let i = 0; i < this.sets.length; i++) {
      const end = i + 1 < this.sets.length ? this.sets[i + 1].t : Infinity;
      if (end < t - .3) continue;
      this.sets[i].exp.forEach(m => exp.add(m)); this.sets[i].first.forEach(m => first.add(m)); this.sets[i].ring.forEach(m => ring.add(m));
    }
    return { exp, first, ring };
  }
  // buf: the newest samples (about 4096) at time t; rms and gate come from the standard listening; tuning is how far the piano
  // sits from standard pitch, in cents. Returns a promise while the model is running, else null.
  // fresh: when the reader hands over exactly the sound that arrived since the last call (the tablet's own microphone reader does),
  // those samples are used as they are and counted to give their times; otherwise the newest samples in buf are taken
  // for the time that has passed.
  step(buf, t, rms, gate, tuning = 0, fresh = null) {
    if (this.stopped) return null;
    if (fresh) {
      this.put(fresh, 0, fresh.length); this.total = (this.total || 0) + fresh.length;
      let off = t - this.total / this.rate; // when the first sample was heard, if this one has just arrived
      if (this.anchor === undefined) this.anchor = off;
      else if (off - this.anchor > .3) { // sound was lost (the page fell behind): leave a gap of silence
        const lost = Math.round((off - this.anchor) * this.rate);
        this.put(null, 0, Math.min(lost, this.ring.length)); this.total += lost; this.anchor = t - this.total / this.rate;
        this.broke(t);
      } else this.anchor = Math.min(this.anchor + 2e-5, off); // sound is delivered in bursts: the earliest arrival shows the true time
      t = this.anchor + this.total / this.rate; this.lastT = t;
    } else {
      if (this.lastT === null) this.lastT = t - buf.length / this.rate;
      const gap = Math.round((t - this.lastT) * this.rate), n = Math.min(buf.length, Math.max(0, gap));
      if (gap > n) { this.put(null, 0, Math.min(gap - n, this.ring.length)); this.broke(t); }
      this.put(buf, buf.length - n, buf.length);
      this.lastT = t;
    }
    this.tuning = tuning;
    this.watchKeys();
    if (rms > gate * .5) this.activeAt = t;
    this.levels.push({ t, r: rms / gate });
    while (t - this.levels[0].t > 4) this.levels.shift();
    const L = this.listen, key = L.expect.join() + '|' + L.first.join() + '|' + L.ringing.join();
    if (key !== this.setKey) {
      this.setKey = key;
      this.sets.push({ t, exp: new Set([...L.expect, ...L.first]), first: new Set(L.first), ring: new Set(L.ringing) });
      while (this.sets.length > 1 && t - this.sets[1].t > 2.5) this.sets.shift();
    }
    // Quiet for a while: whatever was still sounding has ended. A key let go sharply has been noticed by now, so a key still
    // taken as held has only faded: that is passed on as "not sure", which is never held against the player.
    if (t - this.activeAt > 1.2) {
      this.sounding.clear();
      for (const m of [...this.down.keys()]) this.keyUp(m, this.activeAt, false, false);
    }
    if (this.busy || this.hold || !this.live()) return null;
    if (t - this.startedAt < Math.max(this.apart, Math.min(AI_MOST_APART, Ai.spacing()))) return null;
    this.margin = AI_TUNE.margin + (Math.abs(tuning) > 15 ? AI_TUNE.flatExtra : 0);
    // Look again while there is sound that has not been looked at, and a little after it (for notes ending).
    if (t - this.margin > this.doneTo + .016 && this.doneTo < this.activeAt + .35) return this.start(t, tuning);
    return null;
  }
  async start(t, tuning) {
    this.busy = true; this.startedAt = t;
    try {
      // A piano that is flat or sharp is played to the model sped up or slowed down by the same amount, so that its notes fall
      // where the model expects them.
      const comp = Math.pow(2, -aiClamp(tuning, -60, 60) / 1200), step = this.rate / AI_RATE * comp, span = Math.ceil(AI_SAMPLES * step);
      const src = this.latest(span), cum = new Float64Array(span + 1);
      for (let i = 0; i < span; i++) cum[i + 1] = cum[i] + src[i];
      const at = x => { const k = Math.floor(x); return k >= span ? cum[span] : cum[k] + (x - k) * src[k]; };
      const out = new Float32Array(AI_SAMPLES);
      for (let i = 0; i < AI_SAMPLES; i++) out[i] = (at((i + 1) * step) - at(i * step)) / step; // the average over each output sample
      const res = await this.runner(out);
      this.runs++;
      if (!this.stopped) this.process(res, { startT: t - span / this.rate, dt: AI_HOP * step / this.rate, t, first: res.first || 0 });
    } catch (e) {
      this.failed = (this.failed || 0) + 1;
    } finally { this.busy = false; }
  }
  keyUp(m, t, cut, sure) {
    if (!this.down.delete(m)) return;
    this.lift(m, t, cut, sure);
  }
  // Sound was lost: the silence left in its place must not look like a key let go.
  broke(t) { for (const d of this.down.values()) { d.hist.length = 0; d.next = t + .1; } }
  // How strong one frequency is in the AI_LIFT_SIZE samples that ended "back" samples ago.
  strength(f, back) {
    const r = this.ring, L = r.length, c = 2 * Math.cos(2 * Math.PI * f / this.rate), turn = 2 * Math.PI / AI_LIFT_SIZE;
    const wc = 2 * Math.cos(turn);
    let i = (this.w - back - AI_LIFT_SIZE + 2 * L) % L, s1 = 0, s2 = 0, w1 = Math.cos(turn), w0 = 1;
    for (let k = 0; k < AI_LIFT_SIZE; k++) {
      const s = r[i] * (.5 - .5 * w0) + c * s1 - s2; s2 = s1; s1 = s; // a Hann window, then Goertzel's sum
      const next = wc * w0 - w1; w1 = w0; w0 = next;
      if (++i === L) i = 0;
    }
    return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) * 4 / AI_LIFT_SIZE;
  }
  // Measures the keys taken as held, up to the newest sound, and reports those that were let go.
  watchKeys() {
    for (const [m, d] of [...this.down]) {
      const f = aiPitch(m, this.tuning);
      while (d.next <= this.lastT && this.down.get(m) === d) {
        const at = d.next, back = Math.round((this.lastT - at) * this.rate);
        d.next += AI_LIFT_STEP;
        if (back + AI_LIFT_SIZE > this.ring.length) continue; // too long ago to be held still
        const v = AI_LIFT_PARTS.map(h => this.strength(f * h, back));
        v.forEach((x, i) => { d.top[i] = Math.max(d.top[i], x); });
        d.hist.push({ t: at, v });
        if (d.hist.length > AI_LIFT_SPAN + 2 + AI_LIFT_HOLD) d.hist.shift();
        this.judgeKey(m, d);
      }
    }
  }
  judgeKey(m, d) {
    // An overtone shared with another note that may be sounding says nothing about this key.
    const others = new Set([...this.down.keys(), ...this.sounding.keys(), ...this.recent.map(r => r.m)]);
    others.delete(m);
    const f = aiPitch(m), use = AI_LIFT_PARTS.map((h, i) => i).filter(i => ![...others].some(o =>
      [1, 2, 3, 4, 5, 6].some(n => Math.abs(1200 * Math.log2(f * AI_LIFT_PARTS[i] / (aiPitch(o) * n))) < 60)));
    const level = v => Math.sqrt(use.reduce((sum, i) => sum + v[i] * v[i], 0));
    // What is left must say enough about the key: its own pitch or the octave above, and a fair part of its loudness. The
    // higher overtones alone are weak and swell and dip as the strings of a key beat against each other.
    const all = Math.sqrt(d.top.reduce((sum, x) => sum + x * x, 0));
    if (!use.some(i => i < 2) || level(d.top) < all * AI_LIFT_SHARE) return;
    const h = d.hist, newest = h[h.length - 1], faint = level(d.top) * AI_LIFT_FAINT;
    d.faint = level(newest.v) < faint ? d.faint + 1 : 0;
    const k = h.length - AI_LIFT_HOLD; // the first of the steps that must stay low
    if (k >= AI_LIFT_SPAN + 2) {
      const pre = Math.max(level(h[k - AI_LIFT_SPAN].v), level(h[k - AI_LIFT_SPAN - 1].v), level(h[k - AI_LIFT_SPAN - 2].v));
      if (pre >= faint) {
        let low = true;
        for (let j = k; j < h.length && low; j++) low = level(h[j].v) <= pre * AI_LIFT_RATIO;
        if (low) { this.keyUp(m, h[k - AI_LIFT_SPAN].t, false, true); return; }
      }
    }
    if (d.faint >= 50) this.keyUp(m, newest.t, false, false); // faded away: held or not cannot be told
  }
  // What the model found in the frames that are far enough behind the newest sound to be sure of.
  process(res, w) {
    const on = res.on, fr = res.fr, sens = this.listen.config.sens || 6, limit = w.t - this.margin;
    const tExp = aiClamp(AI_TUNE.exp - (sens - 6) * .02, .15, .45), tOther = aiClamp(AI_TUNE.other - (sens - 6) * .03, .35, .75);
    const found = [];
    for (let j = Math.max(1, w.first || 0); j < AI_FRAMES - 1; j++) {
      const tj = w.startT + j * w.dt;
      if (tj <= this.doneTo - AI_OVERLAP || tj > limit) continue;
      const base = j * AI_KEYS;
      for (let k = 0; k < AI_KEYS; k++) {
        const o = on[base + k];
        if (o < .15 || o < on[base - AI_KEYS + k] || o <= on[base + AI_KEYS + k]) continue;
        if (tj <= this.doneTo && o < AI_SURE) continue;
        // How strongly the key keeps sounding in the next few frames: a real strike goes on sounding, a smear from its neighbours does not.
        let sus = 0, cnt = 0;
        for (let q = j + 1; q <= j + 4 && q < AI_FRAMES; q++) { sus += fr[q * AI_KEYS + k]; cnt++; }
        found.push({ m: k + AI_LOW, o, t: tj, sus: cnt ? sus / cnt : 0 });
      }
    }
    found.sort((a, b) => a.t - b.t);
    for (const c of found) {
      const { m, o, t } = c, s = this.setsFor(t);
      this.recent = this.recent.filter(r => t - r.t < 3);
      // A key that does not go on sounding was not struck: the model smears a little onto the neighbours of a note that is
      // being played, and the next note the screen waits for would otherwise be marked as played too early.
      if (c.sus < AI_TUNE.sus) continue;
      let accept;
      if (s.exp.has(m)) accept = o >= tExp;
      else {
        // An overtone of a note that is expected, ringing or just played is not a new note.
        const own = [...s.exp, ...s.ring, ...this.recent.map(r => r.m), ...this.sounding.keys()];
        if (own.some(p => AI_OVERTONE.includes(m - p))) accept = o >= .9;
        // Far from everything being played (a hum, a knock) needs more proof than a note near the music.
        else if (s.exp.size && !own.some(p => Math.abs(m - p) <= 14)) accept = o >= .85;
        else if (m < AI_RUMBLE) accept = o >= .85; // the lowest keys are rarely played, and are where mains hum and rumble show up
        else accept = o >= tOther;
      }
      if (!accept) continue;
      // Nothing was struck if the sound did not get louder here.
      if (!this.noRise && !this.struck(t)) continue;
      // Nor if what was heard was over at once: the click of a key, not its string.
      if (!this.noDie && this.diedAway(t)) continue;
      const prev = this.lastOn.get(m);
      if (prev !== undefined && t - prev < .09) continue;
      // The same key again while it still sounds, or soon after it seemed to end (a note's strength dips and returns), needs a
      // clear new strike. A note that rings on in the pedal is easily taken for a new strike: in tests the model was right about
      // such a strike far less than half the time below this, even for the note the screen was waiting for.
      const again = this.sounding.has(m);
      if (again) {
        if (o < AI_TUNE.again || (prev !== undefined && t - prev < .12)) continue;
        this.sounding.delete(m);
      }
      // A clear new strike of a key still taken as held ends the note before it. Not when a lower key whose overtone this is
      // was struck at the same moment: the model can take that for this key being struck again.
      if (this.down.has(m) && o >= AI_TUNE.again && !(prev !== undefined && t - prev < .12)
        && !found.some(x => AI_OVERTONE.includes(m - x.m) && Math.abs(x.t - t) < .1 && x.o >= AI_TUNE.other)) this.keyUp(m, t, true, true);
      this.lastOn.set(m, t); this.recent.push({ m, t });
      this.sounding.set(m, { at: t, low: 0 });
      if (!this.down.has(m)) this.down.set(m, { next: t + .1, hist: [], top: AI_LIFT_PARTS.map(() => 0), faint: 0 });
      if (this.debug) this.debug.push( // tests only: what was reported, and on what evidence
{ m, t: +t.toFixed(3), o: +o.toFixed(2), sus: +c.sus.toFixed(2), exp: s.exp.has(m), first: s.first.has(m), again });
      this.emit(m, t);
    }
    // The model no longer hears a note once it has not found it sounding for about 35 ms. That does not mean the key was
    // let go (watchKeys decides that): it only counts for judging the notes that follow.
    for (const [m, s] of [...this.sounding]) {
      const k = m - AI_LOW;
      let low = s.low;
      for (let j = w.first || 0; j < AI_FRAMES; j++) {
        const tj = w.startT + j * w.dt;
        if (tj <= this.doneTo || tj > limit || tj < s.at + .06) continue;
        if (fr[j * AI_KEYS + k] < .3) low++; else low = 0;
        if (low >= 3) { this.sounding.delete(m); break; }
      }
      s.low = low;
    }
    this.doneTo = Math.max(this.doneTo, limit);
  }
  stop() {
    for (const m of [...this.down.keys()]) this.keyUp(m, this.lastT === null ? 0 : this.lastT, false, true);
    this.sounding.clear();
    this.stopped = true;
  }
}
