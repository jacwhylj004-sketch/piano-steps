'use strict';
// The falling-notes view: glowing notes drop onto the keyboard and spark when they land.
// Made for a fast screen (90 Hz on the Tab S10 FE): nothing is blurred with shadowBlur (it is slow), the background, the colours
// and the soft lights are made once and reused, and everything that moves is moved by the time since the last frame, so the speed
// looks the same at 60, 90 or 120 frames a second.
const FALL_COLOURS = { R: ['#c04cff', '#ff4f8b', '#ffd24a'], L: ['#3a5bff', '#2fb8ff', '#6fffe0'], ok: ['#1f9d6b', '#4fffa8', '#eafff3'] };

// A soft round light of one colour, drawn small and stretched; made once per colour.
const LIGHTS = {};
function softLight(colour) {
  if (LIGHTS[colour]) return LIGHTS[colour];
  const size = 64, c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d'), r = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  r.addColorStop(0, colour + 'ff'); r.addColorStop(.3, colour + '90'); r.addColorStop(.65, colour + '25'); r.addColorStop(1, colour + '00');
  g.fillStyle = r; g.fillRect(0, 0, size, size);
  return LIGHTS[colour] = c;
}

class Waterfall {
  constructor(canvas) {
    this.c = canvas; this.g = canvas.getContext('2d');
    this.sparks = []; this.flashes = []; this.last = 0;
    this.playing = true; this.bar = 0; this.ahead = 4.5;
    this.w = 0; this.h = 0; this.d = 1; this.kb = null; this.cols = new Map(); this.guides = [];
    this.back = null; this.fills = null; this.hit = null; this.beams = {}; this.seen = [];
    // The canvas's size on the page is noted when it changes. Asking for it every frame can make the page lay itself out again.
    this.box = null;
    if (window.ResizeObserver) new ResizeObserver(() => { this.box = null; }).observe(canvas);
    this.watched = !!window.ResizeObserver;
  }
  // Fits the canvas to the screen's own pixels and, when its size changes, makes the parts that are drawn again and again.
  size() {
    let r = this.watched && this.box;
    if (!r) { r = this.c.getBoundingClientRect(); if (r.width && r.height) this.box = { width: r.width, height: r.height }; }
    const d = Math.min(window.devicePixelRatio || 1, this.maxDpr || 2.5);
    const w = Math.round(r.width * d), h = Math.round(r.height * d);
    if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; this.w = 0; }
    this.g.setTransform(d, 0, 0, d, 0, 0);
    this.d = d;
    return [r.width, r.height];
  }
  // Left edge and width of every key's column, taken from the on-screen keyboard so the two always line up (made once).
  layout(kb, w, h) {
    if (this.kb === kb && this.w === w && this.h === h && this.back) return;
    this.kb = kb; this.w = w; this.h = h;
    this.cols = new Map(); this.guides = [];
    kb.keys.forEach((k, m) => {
      const left = parseFloat(k.style.left) / 100 * w, width = parseFloat(k.style.width) / 100 * w;
      this.cols.set(m, [left, width]);
      if (m % 12 === 0 || m % 12 === 5) this.guides.push(left);
    });
    const g = this.g;
    // Colours run down the screen, so a note changes colour as it falls.
    const grad = cs => { const v = g.createLinearGradient(0, 0, 0, h); cs.forEach((c, i) => v.addColorStop(i / 2, c)); return v; };
    this.fills = { R: grad(FALL_COLOURS.R), L: grad(FALL_COLOURS.L), ok: grad(FALL_COLOURS.ok) };
    const line = g.createLinearGradient(0, h - 30, 0, h);
    line.addColorStop(0, '#ff9a3c00'); line.addColorStop(1, '#ff9a3c66');
    this.hit = line;
    this.beams = {};
    // The background never changes while the size is the same, so it is drawn once into its own canvas.
    const back = document.createElement('canvas');
    back.width = Math.max(1, Math.round(w * this.d)); back.height = Math.max(1, Math.round(h * this.d));
    const b = back.getContext('2d');
    b.setTransform(this.d, 0, 0, this.d, 0, 0);
    const sky = b.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#04050a'); sky.addColorStop(1, '#0b0f1c');
    b.fillStyle = sky; b.fillRect(0, 0, w, h);
    b.fillStyle = '#ffffff16';
    this.guides.forEach(x => b.fillRect(Math.round(x), 0, 1, h));
    this.back = back;
  }
  column(kb, midi, width) {
    const k = kb.keys.get(midi);
    return k ? [parseFloat(k.style.left) / 100 * width, parseFloat(k.style.width) / 100 * width] : null;
  }
  // amount: about how many sparks; a fraction means "sometimes".
  burst(kb, midi, colour, amount = 5) {
    const col = this.cols.get(midi);
    if (!col) return;
    for (let k = amount; k > 0 && this.sparks.length < 300; k--) {
      if (k < 1 && Math.random() > k) break;
      this.sparks.push({ x: col[0] + Math.random() * col[1], y: this.h - 2, vx: (Math.random() - .5) * 110, vy: -(50 + Math.random() * 210), life: 1, colour, size: 5 + Math.random() * 5 });
    }
  }
  flash(midi, colour) { this.flashes.push({ midi, colour, life: 1 }); }
  // notes: [{midi, beat, dur, hand, state}] in the order of their beats, now: position in beats, time: the frame's time in ms.
  draw(kb, notes, now, time) {
    const [w, h] = this.size(), g = this.g;
    this.layout(kb, w, h);
    const dt = Math.min(.05, (time - this.last) / 1000 || 0);
    this.last = time;
    const ahead = this.ahead || 4.5, perBeat = h / ahead;
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.back, 0, 0); g.setTransform(this.d, 0, 0, this.d, 0, 0);
    // a line for each beat, and a stronger one at the start of each bar
    for (let b = Math.ceil(now); b < now + ahead; b++) {
      const y = Math.round(h - (b - now) * perBeat);
      g.fillStyle = this.bar && b % this.bar === 0 ? '#ffffff26' : '#ffffff0d';
      g.fillRect(0, y, w, this.bar && b % this.bar === 0 ? 2 : 1);
    }

    // Which notes are on screen.
    const seen = this.seen; seen.length = 0;
    for (const n of notes) {
      if (n.beat > now + ahead) break;
      const bottom = h - (n.beat - now) * perBeat, len = Math.max(14, n.dur * perBeat - 5), top = bottom - len;
      if (bottom < 0 || top > h) continue;
      const col = this.cols.get(n.midi);
      if (!col) continue;
      seen.push({ n, top, bottom, len, x: col[0] + 2, bw: col[1] - 4, playing: n.beat <= now && n.beat + n.dur > now });
    }
    // Glow round each note: layers of light with no blur.
    g.globalCompositeOperation = 'lighter';
    for (const s of seen) {
      const c = s.n.state === 'good' || s.n.state === 'held' ? FALL_COLOURS.ok : FALL_COLOURS[s.n.hand], r = Math.min(7, s.bw / 2);
      g.fillStyle = c[1];
      g.globalAlpha = s.playing ? .16 : .07;
      g.beginPath(); g.roundRect(s.x - 8, s.top - 8, s.bw + 16, s.len + 16, r + 8); g.fill();
      g.globalAlpha = s.playing ? .26 : .12;
      g.beginPath(); g.roundRect(s.x - 4, s.top - 4, s.bw + 8, s.len + 8, r + 4); g.fill();
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.font = '700 12px system-ui'; g.textAlign = 'center';
    for (const s of seen) {
      const n = s.n, ok = n.state === 'good' || n.state === 'held', r = Math.min(7, s.bw / 2);
      g.fillStyle = this.fills[ok ? 'ok' : n.hand];
      g.beginPath(); g.roundRect(s.x, s.top, s.bw, s.len, r); g.fill();
      g.strokeStyle = '#ffffff40'; g.lineWidth = 1; g.stroke();
      // a lighter band down the middle and a bright cap, so a note looks like a lit bar
      g.fillStyle = '#ffffff22';
      g.beginPath(); g.roundRect(s.x + s.bw * .3, s.top + 5, s.bw * .4, Math.max(0, s.len - 10), 3); g.fill();
      g.fillStyle = '#ffffff66';
      g.beginPath(); g.roundRect(s.x + 3, s.top + 3, s.bw - 6, 4, 2); g.fill();
      g.fillStyle = '#0b0b10';
      // the name stays on screen while the note is landing in the keys
      const foot = Math.min(s.bottom, h);
      if (s.len > 22 && foot - s.top > 14) g.fillText(noteName(n.midi), s.x + s.bw / 2, foot - 7);
      if (n.finger && s.len > 40 && foot - s.top > 30) g.fillText(n.finger, s.x + s.bw / 2, foot - 23);
      if (s.playing && this.playing) this.burst(kb, n.midi, (ok ? FALL_COLOURS.ok : FALL_COLOURS[n.hand])[2], 60 * dt);
    }

    g.globalCompositeOperation = 'lighter';
    // hit line, and a soft light on every key that is sounding
    g.fillStyle = this.hit; g.fillRect(0, h - 30, w, 30);
    for (const s of seen) {
      if (!s.playing) continue;
      const c = s.n.state === 'good' || s.n.state === 'held' ? FALL_COLOURS.ok : FALL_COLOURS[s.n.hand];
      g.globalAlpha = .85;
      g.drawImage(softLight(c[1]), s.x - s.bw * .8, h - s.bw * 1.5, s.bw * 2.6, s.bw * 2.2);
    }
    this.flashes = this.flashes.filter(f => {
      const col = this.cols.get(f.midi);
      if (col) {
        const beam = this.beams[f.colour] || (this.beams[f.colour] = (() => {
          const v = g.createLinearGradient(0, h, 0, h * .55); v.addColorStop(0, f.colour + 'c8'); v.addColorStop(1, f.colour + '00'); return v;
        })());
        g.globalAlpha = Math.max(0, f.life);
        g.fillStyle = beam; g.fillRect(col[0], h * .55, col[1], h * .45);
      }
      f.life -= dt * 2.2;
      return f.life > 0;
    });
    this.sparks = this.sparks.filter(s => {
      s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 190 * dt; s.life -= dt * 1.3;
      if (s.life <= 0) return false;
      g.globalAlpha = s.life;
      g.drawImage(softLight(s.colour), s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
      return true;
    });
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    // The name of a note that is landing is written again on a dark label, on top of the light that would wash it out.
    for (const s of seen) {
      if (!s.playing) continue;
      const x = s.x + s.bw / 2, foot = Math.min(s.bottom, h), name = noteName(s.n.midi);
      if (foot - s.top < 14) continue;
      const wide = Math.max(18, g.measureText(name).width + 10);
      g.fillStyle = '#000c';
      g.beginPath(); g.roundRect(x - wide / 2, foot - 20, wide, 17, 5); g.fill();
      g.fillStyle = '#fff';
      g.fillText(name, x, foot - 7);
    }
  }
}
