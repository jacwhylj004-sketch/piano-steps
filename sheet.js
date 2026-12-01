'use strict';
// Draws sheet music as SVG, and the keyboard used to show where a note is.
const SVG = 'http://www.w3.org/2000/svg';
function el(parent, tag, attrs, text) {
  const e = document.createElementNS(SVG, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text !== undefined) e.textContent = text;
  parent.appendChild(e);
  return e;
}
const CLEFS = {
  R: { bottom: 30 }, // E4 sits on the bottom line
  L: { bottom: 18 }, // G2 sits on the bottom line
};
function drawClef(g, hand, x, y) {
  const c = el(g, 'g', { transform: `translate(${x},${y})`, fill: 'none', stroke: '#222', 'stroke-width': 2.4, 'stroke-linecap': 'round' });
  if (hand === 'R') {
    el(c, 'path', { d: 'M9 50C9 58 21 58 20 48L12 4C10-8 20-17 22-8C24 3 3 13 3 28C3 40 13 44 20 41C29 37 27 24 18 24C10 24 8 33 14 37' });
    el(c, 'circle', { cx: 12, cy: 50, r: 3, fill: '#222', stroke: 'none' });
  } else {
    el(c, 'path', { d: 'M7 11C7-2 26-2 25 13C24 25 15 33 4 38', 'stroke-width': 3 });
    el(c, 'circle', { cx: 8, cy: 11, r: 4, fill: '#222', stroke: 'none' });
    [5, 15].forEach(cy => el(c, 'circle', { cx: 31, cy, r: 2, fill: '#222', stroke: 'none' }));
  }
}

// Returns {svg, notes: Map(id -> <g>)}. Width is in drawing units; the SVG scales to fit.
function drawSheet(piece, hands, opts) {
  let width = Math.max(520, opts.width || 800);
  const shown = ['R', 'L'].filter(h => hands.includes(h) && piece.parts[h]);
  const bars = piece.parts[shown[0]];
  // How wide each bar needs to be.
  const need = bars.map((_, b) => {
    const beats = new Map();
    shown.forEach(h => piece.parts[h][b].events.forEach(e => beats.set(e.beat, e)));
    return 18 + [...beats.values()].reduce((w, e) => w + 24 + 14 * Math.min(e.dur, 4), 0);
  });
  const lead = 70, rows = [];
  // A strip is the whole piece on one long line.
  if (opts.oneLine) width = lead + need.reduce((s, w) => s + w, 0) + 20;
  let row = [], used = lead;
  need.forEach((w, b) => {
    if (!opts.oneLine && row.length && (used + w > width - 20 || row.length >= 4)) { rows.push(row); row = []; used = lead; }
    row.push(b); used += w;
  });
  rows.push(row);
  const staffGap = 100, rowH = shown.length * staffGap + (opts.names ? 34 : 18);
  const height = rows.length * rowH + 20;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const notes = new Map();
  rows.forEach((r, ri) => {
    const top = ri * rowH + 40;
    const total = r.reduce((s, b) => s + need[b], 0);
    // Stretch to the full width, except a short last line.
    const scale = ri === rows.length - 1 ? Math.min((width - 20 - lead) / total, 1.35) : (width - 20 - lead) / total;
    const right = lead + total * scale;
    shown.forEach((h, si) => {
      const y = top + si * staffGap;
      for (let i = 0; i < 5; i++) el(svg, 'line', { x1: 10, x2: right, y1: y + i * 10, y2: y + i * 10, stroke: '#777', 'stroke-width': 1 });
      drawClef(svg, h, 14, y);
      if (ri === 0) piece.time.forEach((n, i) => el(svg, 'text', { x: 56, y: y + 18 + i * 20, 'font-size': 24, 'font-weight': 700, 'text-anchor': 'middle', fill: '#222' }, n));
    });
    const bottom = top + (shown.length - 1) * staffGap + 40;
    el(svg, 'line', { x1: 10, x2: 10, y1: top, y2: bottom, stroke: '#555' });
    let x = lead;
    r.forEach(b => {
      const w = need[b] * scale;
      const label = piece.pickup ? b : b + 1;
      if (label) el(svg, 'text', { x: x + 2, y: top - 22, 'font-size': 11, fill: '#8a8578' }, label);
      // Both staves share the same horizontal position for the same beat.
      const times = new Map();
      shown.forEach(h => piece.parts[h][b].events.forEach(e => times.set(e.beat, Math.max(times.get(e.beat) || 0, e.dur))));
      const order = [...times.keys()].sort((a, c) => a - c);
      const end = bars[b].start + bars[b].length;
      const weights = order.map((t, i) => 24 + 14 * Math.min((i + 1 < order.length ? order[i + 1] : end) - t, 4));
      const sum = weights.reduce((s, v) => s + v, 0);
      const xs = new Map();
      let cx = x + 16;
      order.forEach((t, i) => { xs.set(t, cx); cx += weights[i] / sum * (w - 20); });
      shown.forEach((h, si) => {
        const y = top + si * staffGap, accidentals = {};
        piece.parts[h][b].events.forEach((ev, i) => {
          const ex = xs.get(ev.beat);
          if (!ev.notes.length) { drawRest(svg, ex, y, ev.dur); return; }
          const pos = ev.notes.map(n => y + 40 - (n.step - CLEFS[h].bottom) * 5);
          const avg = pos.reduce((s, v) => s + v, 0) / pos.length;
          const up = avg > y + 20;
          ev.notes.forEach((n, k) => {
            const ny = pos[k], g = el(svg, 'g', { class: 'note', fill: '#161616', stroke: '#161616' });
            g.dataset.id = `${h}-${b}-${i}-${n.midi}`;
            notes.set(g.dataset.id, g);
            g.dataset.x = ex; g.dataset.y = ny;
            el(g, 'rect', { x: ex - 14, y: y - 14, width: 28, height: 68, fill: 'transparent', stroke: 'none' });
            for (let ly = y - 10; ly >= ny - 1; ly -= 10) el(g, 'line', { x1: ex - 11, x2: ex + 11, y1: ly, y2: ly, 'stroke-width': 1.2 });
            for (let ly = y + 50; ly <= ny + 1; ly += 10) el(g, 'line', { x1: ex - 11, x2: ex + 11, y1: ly, y2: ly, 'stroke-width': 1.2 });
            const prev = accidentals[n.step] || 0;
            if (n.alter !== prev) el(g, 'text', { x: ex - 17, y: ny + 6, 'font-size': 19, 'text-anchor': 'middle', stroke: 'none' }, n.alter === 1 ? '♯' : n.alter === -1 ? '♭' : '♮');
            accidentals[n.step] = n.alter;
            const hollow = ev.dur >= 2;
            el(g, 'ellipse', { cx: ex, cy: ny, rx: 6.4, ry: 4.7, transform: `rotate(-20 ${ex} ${ny})`, fill: hollow ? 'none' : 'currentcolor', 'stroke-width': hollow ? 2.2 : 0, class: hollow ? 'open' : 'solid' });
            if (!hollow) g.lastChild.removeAttribute('fill');
            if ([.75, 1.5, 3].includes(ev.dur)) el(g, 'circle', { cx: ex + 11, cy: ny - ((ny - y) % 10 === 0 ? 5 : 0), r: 2.2, stroke: 'none' });
            if (ev.dur < 4 && k === 0) {
              const sx = up ? ex + 5.6 : ex - 5.6;
              const from = up ? Math.max(...pos) : Math.min(...pos), to = up ? Math.min(...pos) - 30 : Math.max(...pos) + 30;
              el(g, 'line', { x1: sx, x2: sx, y1: from, y2: to, 'stroke-width': 1.6 });
              if (ev.dur < 1) el(g, 'path', { d: up ? `M${sx} ${to}q2 9 9 13q3 5 0 10` : `M${sx} ${to}q2-9 9-13q3-5 0-10`, fill: 'none', 'stroke-width': 2 });
            }
            if (opts.names) el(g, 'text', { x: ex, y: y + 70 + (ev.notes.length - 1 - k) * 13, 'font-size': 12, 'text-anchor': 'middle', stroke: 'none', class: 'name' }, 'CDEFGAB'[n.step % 7] + (n.alter === 1 ? '♯' : n.alter === -1 ? '♭' : ''));
            if (n.finger && opts.fingers) el(g, 'text', { x: ex, y: h === 'R' ? Math.min(y - 8, ny - (up ? 36 : 12)) : Math.max(y + 55, ny + 20), 'font-size': 11, 'font-weight': 700, 'text-anchor': 'middle', stroke: 'none' }, n.finger);
            if (opts.onTap) g.addEventListener('click', () => opts.onTap(g.dataset.id));
          });
        });
      });
      x += w;
      const last = b === bars.length - 1;
      el(svg, 'line', { x1: x, x2: x, y1: top, y2: bottom, stroke: '#555', 'stroke-width': 1 });
      if (last) el(svg, 'line', { x1: x + 5, x2: x + 5, y1: top, y2: bottom, stroke: '#333', 'stroke-width': 3.5 });
    });
  });
  return { svg, notes };
}
function drawRest(svg, x, y, dur) {
  if (dur >= 4) el(svg, 'rect', { x: x - 7, y: y + 10, width: 14, height: 5, fill: '#222' });
  else if (dur >= 2) el(svg, 'rect', { x: x - 7, y: y + 15, width: 14, height: 5, fill: '#222' });
  else if (dur >= 1) el(svg, 'path', { d: `M${x - 3} ${y + 7}l8 10l-5 6l6 8q-9-3-5 5q-9-6-3-9l-6-7l6-6z`, fill: '#222' });
  else el(svg, 'path', { d: `M${x - 4} ${y + 16}q6 4 10-2l-6 18`, fill: 'none', stroke: '#222', 'stroke-width': 2 });
}
// Colours a note on the sheet; empty colour restores it.
function paintNote(g, colour) {
  if (!g) return;
  g.setAttribute('fill', colour || '#161616');
  g.setAttribute('stroke', colour || '#161616');
  g.style.color = colour || '#161616';
}

class Keyboard {
  constructor(host, lo, hi, onPress, onLift) {
    // Whole octaves from a C, at least two of them.
    lo = Math.floor(lo / 12) * 12; hi = Math.max(lo + 24, Math.ceil((hi + 1) / 12) * 12);
    this.keys = new Map();
    host.textContent = '';
    const box = document.createElement('div'); box.className = 'kbd'; host.appendChild(box);
    const whites = [];
    for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
    const w = 100 / whites.length;
    let i = 0;
    for (let m = lo; m <= hi; m++) {
      const k = document.createElement('div');
      const black = isBlack(m);
      k.className = 'key ' + (black ? 'b' : 'w') + (m === 60 ? ' mid' : '');
      k.style.left = (black ? i * w - w * .32 : i * w) + '%';
      k.style.width = (black ? w * .64 : w) + '%';
      k.dataset.m = m;
      k.innerHTML = '<span></span>';
      k.firstChild.textContent = m === 60 ? 'Middle C' : noteName(m);
      box.appendChild(k); this.keys.set(m, k);
      if (!black) i++;
    }
    box.addEventListener('pointerdown', e => {
      const k = e.target.closest('.key');
      if (!k) return;
      e.preventDefault();
      const m = Number(k.dataset.m);
      k.classList.add('down'); setTimeout(() => k.classList.remove('down'), 180);
      onPress(m);
      if (!onLift) return;
      const id = e.pointerId;
      const up = ev => {
        if (ev.pointerId !== id) return;
        window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
        onLift(m);
      };
      window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
  }
  clear() { this.keys.forEach(k => { k.classList.remove('want', 'got'); const e = k.querySelector('em'); if (e) e.remove(); }); }
  mark(midi, cls, finger) {
    const k = this.keys.get(midi);
    if (!k) return;
    k.classList.add(cls);
    if (finger && !k.querySelector('em')) { const e = document.createElement('em'); e.textContent = finger; k.prepend(e); }
  }
}
