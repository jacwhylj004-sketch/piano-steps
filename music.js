'use strict';
// Note names, the pieces, and the piano sound used for demonstrations.
const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const isBlack = m => [1, 3, 6, 8, 10].includes(m % 12);
const noteName = m => NAMES[((m % 12) + 12) % 12];
const fullName = m => noteName(m) + (Math.floor(m / 12) - 1);
const sayName = m => m === 60 ? 'middle C' : fullName(m);
function parsePitch(s) {
  const p = /^([A-G])(#|b)?(-?\d)$/.exec(s);
  if (!p) throw new Error('Bad note ' + s);
  const alter = p[2] === '#' ? 1 : p[2] === 'b' ? -1 : 0, oct = Number(p[3]);
  return { midi: 12 * (oct + 1) + SEMI[p[1]] + alter, alter, step: oct * 7 + 'CDEFGAB'.indexOf(p[1]) };
}

// Notation: "Note:beats:finger", chords joined with +, "r" is a rest, "|" is a bar line.
const HANDPOS = {
  R: { C4: 1, D4: 2, E4: 3, F4: 4, G4: 5 },
  L: { C3: 5, D3: 4, E3: 3, F3: 2, G3: 1 },
};
function parsePart(text, hand, usePos) {
  const bars = [];
  let beat = 0;
  for (const barText of text.split('|')) {
    const bar = { start: beat, events: [] };
    for (const tok of barText.trim().split(/\s+/)) {
      if (!tok) continue;
      const [pitch, len, finger] = tok.split(':');
      // "E5:.5&2" is a note tied over the bar line: it lasts 2.5 beats but the bar only counts the first .5
      const lens = len ? len.split('&').map(Number) : [1];
      const dur = lens.reduce((a, b) => a + b, 0), advance = lens[0];
      const notes = pitch === 'r' ? [] : pitch.split('+').map(p => {
        const n = parsePitch(p);
        n.finger = finger ? Number(finger) : (usePos ? HANDPOS[hand][p] : undefined);
        n.hand = hand;
        return n;
      });
      bar.events.push({ beat, dur, notes });
      beat += advance;
    }
    bar.length = beat - bar.start;
    bars.push(bar);
  }
  return bars;
}

const PIECES = [
  { id: 'five', level: 1, title: 'First Five Notes', by: 'Exercise', bpm: 80, time: [4, 4], pos: true,
    tip: 'Right thumb on middle C, one finger on each of the next four white keys.',
    R: 'C4 D4 E4 F4 | G4:2 G4:2 | G4 F4 E4 D4 | C4:4' },
  { id: 'buns', level: 1, title: 'Hot Cross Buns', by: 'Traditional', bpm: 90, time: [4, 4], pos: true,
    R: 'E4 D4 C4:2 | E4 D4 C4:2 | C4:.5 C4:.5 C4:.5 C4:.5 D4:.5 D4:.5 D4:.5 D4:.5 | E4 D4 C4:2',
    L: 'C3:4 | C3:4 | C3:2 G3:2 | C3:4' },
  { id: 'mary', level: 1, title: 'Mary Had a Little Lamb', by: 'Traditional', bpm: 100, time: [4, 4], pos: true,
    R: 'E4 D4 C4 D4 | E4 E4 E4:2 | D4 D4 D4:2 | E4 G4 G4:2 | E4 D4 C4 D4 | E4 E4 E4 E4 | D4 D4 E4 D4 | C4:4',
    L: 'C3:4 | C3:4 | G3:4 | C3:4 | C3:4 | C3:4 | G3:4 | C3:4' },
  { id: 'lune', level: 1, title: 'Au Clair de la Lune', by: 'French traditional', bpm: 90, time: [4, 4], pos: true,
    R: 'C4 C4 C4 D4 | E4:2 D4:2 | C4 E4 D4 D4 | C4:4',
    L: 'C3:4 | C3:2 G3:2 | C3:2 G3:2 | C3:4' },
  { id: 'ode', level: 1, title: 'Ode to Joy', by: 'Beethoven', bpm: 96, time: [4, 4], pos: true,
    R: 'E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:.5 D4:2 | E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:.5 C4:2',
    L: 'C3:4 | G3:4 | C3:4 | G3:4 | C3:4 | G3:4 | C3:4 | G3:2 C3:2' },
  { id: 'lefty', level: 1, title: 'Left Hand Warm-up', by: 'Exercise', bpm: 80, time: [4, 4], pos: true,
    tip: 'Left little finger on the C below middle C, thumb on G.',
    L: 'C3 D3 E3 F3 | G3:2 G3:2 | G3 F3 E3 D3 | C3:4' },
  { id: 'twinkle', level: 2, title: 'Twinkle Twinkle Little Star', by: 'Traditional', bpm: 96, time: [4, 4],
    tip: 'Start with the right thumb on middle C and stretch the little finger up to reach A.',
    R: 'C4:1:1 C4:1:1 G4:1:4 G4:1:4 | A4:1:5 A4:1:5 G4:2:4 | F4:1:4 F4:1:4 E4:1:3 E4:1:3 | D4:1:2 D4:1:2 C4:2:1 | G4:1:5 G4:1:5 F4:1:4 F4:1:4 | E4:1:3 E4:1:3 D4:2:2 | G4:1:5 G4:1:5 F4:1:4 F4:1:4 | E4:1:3 E4:1:3 D4:2:2 | C4:1:1 C4:1:1 G4:1:4 G4:1:4 | A4:1:5 A4:1:5 G4:2:4 | F4:1:4 F4:1:4 E4:1:3 E4:1:3 | D4:1:2 D4:1:2 C4:2:1',
    L: 'C3:4 | F3:2 C3:2 | F3:2 C3:2 | G3:2 C3:2 | C3:2 F3:2 | C3:2 G3:2 | C3:2 F3:2 | C3:2 G3:2 | C3:4 | F3:2 C3:2 | F3:2 C3:2 | G3:2 C3:2' },
  { id: 'jacques', level: 2, title: 'Frère Jacques', by: 'French traditional', bpm: 100, time: [4, 4],
    R: 'C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4 F4 G4:2 | G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 | G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 | C4 G3 C4:2 | C4 G3 C4:2' },
  { id: 'london', level: 2, title: 'London Bridge', by: 'Traditional', bpm: 104, time: [4, 4],
    R: 'G4:1.5 A4:.5 G4 F4 | E4 F4 G4:2 | D4 E4 F4:2 | E4 F4 G4:2 | G4:1.5 A4:.5 G4 F4 | E4 F4 G4:2 | D4:2 G4:2 | E4 C4:3' },
  { id: 'jingle', level: 2, title: 'Jingle Bells (chorus)', by: 'J. Pierpont', bpm: 108, time: [4, 4], pos: true,
    R: 'E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:.5 | E4:4 | F4 F4 F4:1.5 F4:.5 | F4 E4 E4 E4:.5 E4:.5 | E4 D4 D4 E4 | D4:2 G4:2',
    L: 'C3:4 | C3:4 | C3:4 | C3:4 | F3:4 | C3:4 | G3:4 | G3:4' },
  { id: 'macdonald', level: 2, title: 'Old MacDonald', by: 'Traditional', bpm: 100, time: [4, 4],
    R: 'C4 C4 C4 G3 | A3 A3 G3:2 | E4 E4 D4 D4 | C4:3 G3 | C4 C4 C4 G3 | A3 A3 G3:2 | E4 E4 D4 D4 | C4:4' },
  { id: 'scale', level: 2, title: 'C Major Scale', by: 'Exercise', bpm: 80, time: [4, 4],
    tip: 'Going up, tuck the thumb under after E. Coming down, cross finger 3 over the thumb after F.',
    R: 'C4:1:1 D4:1:2 E4:1:3 F4:1:1 | G4:1:2 A4:1:3 B4:1:4 C5:1:5 | C5:1:5 B4:1:4 A4:1:3 G4:1:2 | F4:1:1 E4:1:3 D4:1:2 C4:1:1' },
  { id: 'saints', level: 3, title: 'When the Saints (simplified)', by: 'Traditional', bpm: 108, time: [4, 4], pickup: true,
    R: 'C4 E4 F4 | G4:4 | r C4 E4 F4 | G4:4 | r C4 E4 F4 | G4:2 E4:2 | C4:2 E4:2 | D4:4 | r E4 E4 D4 | C4:3 C4 | E4:2 G4:2 | G4 F4:3 | r E4 F4 G4 | E4:2 C4:2 | D4:2 D4:2 | C4:4' },
  { id: 'birthday', level: 3, title: 'Happy Birthday', by: 'M. and P. Hill', bpm: 90, time: [3, 4], pickup: true,
    R: 'G4:.5 G4:.5 | A4 G4 C5 | B4:2 G4:.5 G4:.5 | A4 G4 D5 | C5:2 G4:.5 G4:.5 | G5 E5 C5 | B4 A4 F5:.5 F5:.5 | E5 C5 D5 | C5:3' },
  { id: 'minuet', level: 3, title: 'Minuet in G (opening)', by: 'C. Petzold', bpm: 90, time: [3, 4],
    tip: 'Every F in this piece is F sharp, the black key just above F.',
    R: 'D5 G4:.5 A4:.5 B4:.5 C5:.5 | D5 G4 G4 | E5 C5:.5 D5:.5 E5:.5 F#5:.5 | G5 G4 G4 | C5 D5:.5 C5:.5 B4:.5 A4:.5 | B4 C5:.5 B4:.5 A4:.5 G4:.5 | F#4 G4:.5 A4:.5 B4:.5 G4:.5 | A4:3' },
  { id: 'cscaleL', level: 2, title: 'C Major Scale, left hand', by: 'Exercise', bpm: 80, time: [4, 4],
    tip: 'Going up, cross finger 3 over the thumb after G. Coming down, tuck the thumb under after A.',
    L: 'C3:1:5 D3:1:4 E3:1:3 F3:1:2 | G3:1:1 A3:1:3 B3:1:2 C4:1:1 | C4:1:1 B3:1:2 A3:1:3 G3:1:1 | F3:1:2 E3:1:3 D3:1:4 C3:1:5' },
  { id: 'gscale', level: 3, title: 'G Major Scale', by: 'Exercise', bpm: 84, time: [4, 4],
    tip: 'G major has one black key: F sharp.',
    R: 'G4:1:1 A4:1:2 B4:1:3 C5:1:1 | D5:1:2 E5:1:3 F#5:1:4 G5:1:5 | G5:1:5 F#5:1:4 E5:1:3 D5:1:2 | C5:1:1 B4:1:3 A4:1:2 G4:1:1' },
  { id: 'fscale', level: 3, title: 'F Major Scale', by: 'Exercise', bpm: 84, time: [4, 4],
    tip: 'F major has one black key: B flat. The thumb tucks under after finger 4.',
    R: 'F4:1:1 G4:1:2 A4:1:3 Bb4:1:4 | C5:1:1 D5:1:2 E5:1:3 F5:1:4 | F5:1:4 E5:1:3 D5:1:2 C5:1:1 | Bb4:1:4 A4:1:3 G4:1:2 F4:1:1' },
  { id: 'ascale', level: 3, title: 'A Minor Scale', by: 'Exercise', bpm: 84, time: [4, 4],
    tip: 'The natural minor scale uses only white keys, starting on A.',
    R: 'A4:1:1 B4:1:2 C5:1:3 D5:1:1 | E5:1:2 F5:1:3 G5:1:4 A5:1:5 | A5:1:5 G5:1:4 F5:1:3 E5:1:2 | D5:1:1 C5:1:3 B4:1:2 A4:1:1' },
  { id: 'arpeggio', level: 3, title: 'C Major Arpeggio', by: 'Exercise', bpm: 80, time: [4, 4],
    tip: 'An arpeggio is a chord played one note at a time. Keep the wrist loose and let the arm follow.',
    R: 'C4:1:1 E4:1:2 G4:1:3 C5:1:5 | C5:1:5 G4:1:3 E4:1:2 C4:1:1 | C4:1:1 E4:1:2 G4:1:3 C5:1:5 | G4:1:3 E4:1:2 C4:2:1' },
  { id: 'prelude', level: 4, title: 'Prelude in C (pattern, one line)', by: 'J. S. Bach, adapted', bpm: 112, time: [4, 4],
    tip: 'Both hands’ notes are written as a single line here so the microphone can follow. Play it evenly.',
    R: 'C4:.5 E4:.5 G4:.5 C5:.5 E5:.5 G4:.5 C5:.5 E5:.5 | C4:.5 D4:.5 A4:.5 D5:.5 F5:.5 A4:.5 D5:.5 F5:.5 | B3:.5 D4:.5 G4:.5 D5:.5 F5:.5 G4:.5 D5:.5 F5:.5 | C4:.5 E4:.5 G4:.5 C5:.5 E5:.5 G4:.5 C5:.5 E5:.5' },
  { id: 'furelise', level: 4, title: 'Für Elise (opening, adapted)', by: 'Beethoven, adapted', bpm: 100, time: [3, 4], pickup: true,
    tip: 'Written in longer note values than the original. The D is sharp at the start of each phrase and natural just before the C.',
    R: 'E5:.5 D#5:.5 | E5:.5 D#5:.5 E5:.5 B4:.5 D5:.5 C5:.5 | A4 r:.5 C4:.5 E4:.5 A4:.5 | B4 r:.5 E4:.5 G#4:.5 B4:.5 | C5 r:.5 E4:.5 E5:.5 D#5:.5 | E5:.5 D#5:.5 E5:.5 B4:.5 D5:.5 C5:.5 | A4 r:.5 C4:.5 E4:.5 A4:.5 | B4 r:.5 E4:.5 C5:.5 B4:.5 | A4:2 r:1' },
  { id: 'pairs', level: 2, title: 'Two Notes Together', by: 'Exercise', bpm: 72, time: [4, 4],
    tip: 'Press both keys at exactly the same moment, with relaxed fingers.',
    R: 'C4+E4 C4+E4 D4+F4 D4+F4 | E4+G4:2 E4+G4:2 | D4+F4 D4+F4 C4+E4 C4+E4 | C4+G4:4' },
  { id: 'triads', level: 3, title: 'First Chords, right hand', by: 'Exercise', bpm: 66, time: [4, 4],
    tip: 'Fingers 1, 3 and 5. Move the whole hand as one shape and press all three keys together.',
    R: 'C4+E4+G4:2 F4+A4+C5:2 | G4+B4+D5:2 C4+E4+G4:2 | A4+C5+E5:2 F4+A4+C5:2 | G4+B4+D5:2 C4+E4+G4:2' },
  { id: 'lhchords', level: 3, title: 'Left Hand Chords', by: 'Exercise', bpm: 66, time: [4, 4],
    tip: 'C, F, G and C chords, arranged so the hand barely moves.',
    L: 'C3+E3+G3:4 | C3+F3+A3:4 | B2+D3+G3:4 | C3+E3+G3:4' },
  { id: 'odechords', level: 4, title: 'Ode to Joy with Chords', by: 'Beethoven, arranged', bpm: 80, time: [4, 4],
    tip: 'Learn each hand on its own first, then put them together slowly.',
    R: 'E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:.5 D4:2 | E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:.5 C4:2',
    L: 'C3+E3+G3:4 | B2+D3+G3:4 | C3+E3+G3:4 | B2+D3+G3:4 | C3+E3+G3:4 | B2+D3+G3:4 | C3+E3+G3:4 | B2+D3+G3:2 C3+E3+G3:2' },
].map(p => ({ ...p, parts: Object.fromEntries(['R', 'L'].filter(h => p[h]).map(h => [h, parsePart(p[h], h, p.pos)])) }));

// The notes a player has to produce for the chosen hand(s), in order.
function expectedNotes(piece, hands, firstBar = 0, lastBar = Infinity) {
  const list = [];
  for (const h of hands) {
    (piece.parts[h] || []).forEach((bar, b) => {
      if (b < firstBar || b > lastBar) return;
      bar.events.forEach((ev, i) => ev.notes.forEach(n =>
        list.push({ ...n, beat: ev.beat, dur: ev.dur, bar: b, id: `${h}-${b}-${i}-${n.midi}` })));
    });
  }
  return list.sort((a, b) => a.beat - b.beat || a.midi - b.midi);
}
const needsChords = (piece, hands) => {
  const beats = expectedNotes(piece, hands).map(n => n.beat);
  return hands.length > 1 || new Set(beats).size < beats.length;
};
// Bar numbers as printed: a pickup bar is "bar 0".
const barLabel = (piece, b) => piece.pickup ? (b === 0 ? 'the opening notes' : 'bar ' + b) : 'bar ' + (b + 1);

const Sound = {
  ctx: null, out: null, live: new Set(), timers: [],
  get() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      const comp = this.ctx.createDynamicsCompressor();
      comp.connect(this.ctx.destination);
      this.out = this.ctx.createGain(); this.out.gain.value = .55; this.out.connect(comp);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  },
  // dur: seconds the key is held. ring: seconds more that the note keeps sounding because the sustain pedal holds the damper up
  // (0 = no pedal). Like a piano string, the note fades by itself, fast at first and then slowly (faster for high notes); the damper
  // stops it when the key, or the pedal, is let go.
  note(midi, dur = .6, when = 0, ring = 0) {
    const c = this.get(), t = c.currentTime + when, f = 440 * Math.pow(2, (midi - 69) / 12);
    const off = dur + Math.min(ring, 14);
    const slow = Math.min(14, Math.max(2.2, 11 * Math.pow(2, -(midi - 48) / 14))); // seconds for the slow fade to lose 48 dB
    const fade = c.createGain();
    fade.gain.setValueAtTime(0, t);
    fade.gain.linearRampToValueAtTime(.5, t + .008);
    fade.gain.exponentialRampToValueAtTime(.17, t + .35);
    fade.gain.exponentialRampToValueAtTime(.17 / 250, t + .35 + slow);
    const damper = c.createGain();
    damper.gain.setValueAtTime(1, t);
    damper.gain.setTargetAtTime(0, t + off, ring > 0 ? .14 : .09);
    fade.connect(damper); damper.connect(this.out);
    [[1, 1], [2, .35], [3, .16], [4, .07], [5, .03]].forEach(([k, a]) => {
      const o = c.createOscillator(), g = c.createGain();
      o.frequency.value = f * k; g.gain.value = a;
      o.connect(g); g.connect(fade); o.start(t); o.stop(t + off + 1);
      this.live.add(o); o.onended = () => this.live.delete(o);
    });
  },
  // How many seconds a note whose key is let go at `beat` keeps sounding because the pedal is down: until the pedal is next lifted.
  // pedal: a list of {beat, down} in order; spb: seconds in a beat.
  ringFor(pedal, beat, spb) {
    if (!pedal || !pedal.length) return 0;
    let down = false, i = 0;
    for (; i < pedal.length && pedal[i].beat <= beat + 1e-6; i++) down = pedal[i].down;
    if (!down) return 0;
    for (; i < pedal.length; i++) if (!pedal[i].down) return (pedal[i].beat - beat) * spb;
    return 14;
  },
  // Plays a list of {midi, beat, dur}; onStep is called as each note starts. pedal: the piece's sustain pedal, if it has one.
  sequence(notes, bpm, onStep, onEnd, pedal) {
    this.stop();
    if (!notes.length) return;
    const spb = 60 / bpm, first = notes[0].beat;
    let end = 0;
    for (const n of notes) {
      const at = (n.beat - first) * spb + .1, held = Math.max(.15, n.dur * spb * .92);
      this.note(n.midi, held, at, this.ringFor(pedal, n.beat + held / spb, spb));
      if (onStep) this.timers.push(setTimeout(() => onStep(n), at * 1000));
      end = Math.max(end, at + n.dur * spb);
    }
    if (onEnd) this.timers.push(setTimeout(onEnd, end * 1000 + 100));
  },
  stop() {
    this.timers.forEach(clearTimeout); this.timers = [];
    this.live.forEach(o => { try { o.stop(); } catch (e) { /* already stopped */ } });
    this.live.clear();
  },
};
