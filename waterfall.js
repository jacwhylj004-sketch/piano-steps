'use strict';
// The falling-notes view: glowing notes drop onto the keyboard and spark when they land.
const FALL_COLOURS = { R: ['#c04cff', '#ff4f8b', '#ffd24a'], L: ['#3a5bff', '#2fb8ff', '#6fffe0'] };

class Waterfall {
  constructor(canvas) { this.c = canvas; this.g = canvas.getContext('2d'); this.sparks = []; this.flashes = []; this.last = 0; }
  size() {
    const r = this.c.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    const w = Math.round(r.width * d), h = Math.round(r.height * d);
    if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; }
    this.g.setTransform(d, 0, 0, d, 0, 0);
    return [r.width, r.height];
  }
  // Left edge and width of a key's column, taken from the on-screen keyboard so the two always line up.
  column(kb, midi, width) {
    const k = kb.keys.get(midi);
    return k ? [parseFloat(k.style.left) / 100 * width, parseFloat(k.style.width) / 100 * width] : null;
  }
  burst(kb, midi, colour, amount = 5) {
    const width = this.c.getBoundingClientRect().width, height = this.c.getBoundingClientRect().height;
    const col = this.column(kb, midi, width);
    if (!col) return;
    for (let i = 0; i < amount && this.sparks.length < 500; i++) {
      this.sparks.push({ x: col[0] + Math.random() * col[1], y: height - 2, vx: (Math.random() - .5) * 90, vy: -(40 + Math.random() * 190), life: 1, colour });
    }
  }
  flash(midi, colour) { this.flashes.push({ midi, colour, life: 1 }); }
  // notes: [{midi, beat, dur, hand, state}], now: position in beats. Returns nothing.
  draw(kb, notes, now, time) {
    const [w, h] = this.size(), g = this.g, dt = Math.min(.05, (time - this.last) / 1000 || 0);
    this.last = time;
    const ahead = this.ahead || 4.5, perBeat = h / ahead;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#05060a'; g.fillRect(0, 0, w, h);
    // faint guides at every C and F, and a line for each beat
    g.fillStyle = '#ffffff14';
    kb.keys.forEach((k, m) => { if (m % 12 === 0 || m % 12 === 5) g.fillRect(parseFloat(k.style.left) / 100 * w, 0, 1, h); });
    g.fillStyle = '#ffffff0c';
    for (let b = Math.ceil(now); b < now + ahead; b++) g.fillRect(0, h - (b - now) * perBeat, w, 1);

    for (const n of notes) {
      const bottom = h - (n.beat - now) * perBeat, len = Math.max(14, n.dur * perBeat - 5), top = bottom - len;
      if (bottom < 0 || top > h) continue;
      const col = this.column(kb, n.midi, w);
      if (!col) continue;
      const colours = n.state === 'good' || n.state === 'held' ? ['#1f9d6b', '#4fffa8', '#eafff3'] : FALL_COLOURS[n.hand];
      const x = col[0] + 2, bw = col[1] - 4;
      const grad = g.createLinearGradient(0, 0, 0, h);
      colours.forEach((c, i) => grad.addColorStop(i / 2, c));
      const playing = n.beat <= now && n.beat + n.dur > now;
      g.shadowColor = colours[1]; g.shadowBlur = playing ? 30 : 14;
      g.fillStyle = grad;
      g.beginPath(); g.roundRect(x, top, bw, len, Math.min(7, bw / 2)); g.fill();
      g.shadowBlur = 0;
      g.fillStyle = '#ffffff55';
      g.beginPath(); g.roundRect(x + 3, top + 3, bw - 6, 4, 2); g.fill();
      g.fillStyle = '#0b0b10'; g.font = '700 12px system-ui'; g.textAlign = 'center';
      if (len > 22) g.fillText(noteName(n.midi), x + bw / 2, bottom - 7);
      if (n.finger && len > 40) g.fillText(n.finger, x + bw / 2, bottom - 23);
      if (playing) this.burst(kb, n.midi, colours[2], 1);
    }

    g.globalCompositeOperation = 'lighter';
    // hit line
    const line = g.createLinearGradient(0, h - 26, 0, h);
    line.addColorStop(0, '#ff9a3c00'); line.addColorStop(1, '#ff9a3c55');
    g.fillStyle = line; g.fillRect(0, h - 26, w, 26);
    this.flashes = this.flashes.filter(f => {
      const col = this.column(kb, f.midi, w);
      if (col) {
        const beam = g.createLinearGradient(0, h, 0, h * .55);
        const a = Math.round(f.life * 190).toString(16).padStart(2, '0');
        beam.addColorStop(0, f.colour + a); beam.addColorStop(1, f.colour + '00');
        g.fillStyle = beam; g.fillRect(col[0], h * .55, col[1], h * .45);
      }
      f.life -= dt * 2.2;
      return f.life > 0;
    });
    this.sparks = this.sparks.filter(s => {
      s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 160 * dt; s.life -= dt * 1.3;
      if (s.life <= 0) return false;
      g.globalAlpha = s.life; g.fillStyle = s.colour; g.fillRect(s.x, s.y, 2.4, 2.4);
      return true;
    });
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
}
