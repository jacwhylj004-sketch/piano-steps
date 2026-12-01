'use strict';
// Lines up what was played with the sheet music and describes each difference.

// Notes struck together (a chord, or both hands) are put in low-to-high order, matching the sheet.
function orderPlayed(played) {
  const out = [];
  let group = [];
  const flush = () => { out.push(...group.sort((a, b) => a.midi - b.midi)); group = []; };
  for (const p of [...played].sort((a, b) => a.t - b.t)) {
    if (group.length && p.t - group[0].t > .07) flush();
    group.push(p);
  }
  flush();
  return out;
}

// Cheapest set of edits that turns the sheet into what was played.
function align(expected, played, anyOctave) {
  const matches = (e, p) => e === p || (!!anyOctave && (e - p) % 12 === 0);
  const n = expected.length, m = played.length;
  const MISS = 1, EXTRA = .9, UNREACHED = .55;
  const cost = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const move = Array.from({ length: n + 1 }, () => new Array(m + 1));
  const subCost = (e, p) => matches(e, p) ? 0 : 1.1 + Math.min(Math.abs(e - p), 24) / 100;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    if (!i && !j) continue;
    let best = Infinity, how;
    if (i && j) { const c = cost[i - 1][j - 1] + subCost(expected[i - 1].midi, played[j - 1].midi); if (c < best) { best = c; how = 'pair'; } }
    // Sheet notes after the last played note were simply not reached.
    if (i) { const c = cost[i - 1][j] + (j === m ? UNREACHED : MISS); if (c < best) { best = c; how = 'miss'; } }
    if (j) { const c = cost[i][j - 1] + EXTRA; if (c < best) { best = c; how = 'extra'; } }
    cost[i][j] = best; move[i][j] = how;
  }
  const steps = [];
  for (let i = n, j = m; i || j;) {
    const how = move[i][j];
    if (how === 'pair') { i--; j--; steps.push({ type: matches(expected[i].midi, played[j].midi) ? 'ok' : 'wrong', e: i, p: j }); }
    else if (how === 'miss') { i--; steps.push({ type: 'missed', e: i }); }
    else { j--; steps.push({ type: 'extra', p: j, e: i }); }
  }
  return steps.reverse();
}

// What to listen for next while recording: notes not yet heard, from the latest beat reached onwards. A chord is often
// reported one note at a time, so the rest of the latest chord stays wanted.
function listenFor(expected, steps) {
  const ok = new Set(steps.filter(s => s.type === 'ok').map(s => s.e));
  const last = ok.size ? Math.max(...ok) : -1;
  const open = expected.map((n, i) => ({ n, i })).filter(x => !ok.has(x.i) && (last < 0 || x.n.beat >= expected[last].beat));
  const beats = [...new Set(open.map(x => x.n.beat))].slice(0, 2);
  return {
    want: open.filter(x => beats.includes(x.n.beat)).map(x => x.n.midi),
    first: open.filter(x => x.n.beat === beats[0]).map(x => x.n.midi),
    ringing: expected.filter((n, i) => ok.has(i) && (i > last - 6 || n.beat + n.dur > expected[last].beat)).map(n => n.midi),
  };
}

const median = a => { const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

// Compares the gaps between correct notes with the written rhythm, at the player's own speed.
function checkRhythm(expected, played, steps, slack = .4) {
  const ok = steps.filter(s => s.type === 'ok');
  const gaps = [];
  for (let k = 1; k < ok.length; k++) {
    const a = ok[k - 1], b = ok[k];
    const beats = expected[b.e].beat - expected[a.e].beat;
    const between = expected.slice(a.e + 1, b.e).some(x => x.beat > expected[a.e].beat && x.beat < expected[b.e].beat);
    if (beats <= 0 || between) continue;
    gaps.push({ e: b.e, beats, secs: played[b.p].t - played[a.p].t });
  }
  if (gaps.length < 3) return { issues: [], bpm: null };
  const spb = median(gaps.map(g => g.secs / g.beats));
  const issues = [];
  for (const g of gaps) {
    const took = g.secs / spb, off = took - g.beats;
    if (Math.abs(off) > Math.max(slack, g.beats * slack * .875)) issues.push({ e: g.e, late: off > 0, beats: g.beats, took });
  }
  return { issues, bpm: Math.round(60 / spb) };
}

const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const count = (n, word) => `${NUM[n] || n} ${word}${n === 1 ? '' : 's'}`;

// How to get from the key that was pressed to the right one.
function howToFix(want, got) {
  const d = want - got, dir = d > 0 ? 'right (higher)' : 'left (lower)', a = Math.abs(d);
  if (a % 12 === 0) return `Right note name, wrong octave. Play the ${noteName(want)} ${count(a / 12, 'octave')} to the ${dir}.`;
  if (a === 1) return isBlack(want)
    ? `You need the black key just to the ${dir} of the one you played.`
    : `The right key is the very next key to the ${dir}.`;
  let whites = 0;
  for (let m = Math.min(want, got) + 1; m <= Math.max(want, got); m++) if (!isBlack(m)) whites++;
  if (!isBlack(want) && !isBlack(got)) return `Move ${count(whites, 'white key')} to the ${dir}.`;
  return `Move ${count(a, 'key')} to the ${dir}, counting black and white keys.`;
}
// How to find a key on a real piano, using the groups of black keys.
const LANDMARK = [
  'the white key just left of a group of two black keys', 'the left black key in a group of two',
  'the white key between the two black keys', 'the right black key in a group of two',
  'the white key just right of a group of two black keys', 'the white key just left of a group of three black keys',
  'the first black key in a group of three', 'the white key between the first and second of three black keys',
  'the middle black key in a group of three', 'the white key between the second and third of three black keys',
  'the last black key in a group of three', 'the white key just right of a group of three black keys',
];
function whereIs(midi) {
  if (midi === 60) return 'Middle C is the white key just left of the two black keys nearest the middle of the piano.';
  const from = Math.floor(midi / 12) - 5;
  const area = from === 0 ? 'between middle C and the next C up'
    : from === -1 ? 'between middle C and the C below it'
    : from > 0 ? `${count(from, 'octave')} higher than the keys just above middle C`
    : `${count(-from - 1, 'octave')} lower than the keys just below middle C`;
  const text = `${area}, find ${LANDMARK[((midi % 12) + 12) % 12]}.`;
  return text[0].toUpperCase() + text.slice(1);
}
// Where a note sits on the staff, in words.
function onStaff(n) {
  const rel = n.step - CLEFS[n.hand].bottom, staff = n.hand === 'R' ? 'treble' : 'bass';
  const nth = ['bottom', 'second', 'middle', 'fourth', 'top'];
  if (rel >= 0 && rel <= 8) return rel % 2 === 0
    ? `on the ${nth[rel / 2]} line of the ${staff} staff`
    : `in the ${['first', 'second', 'third', 'top'][(rel - 1) / 2]} space of the ${staff} staff`;
  if (rel === -1) return `just under the ${staff} staff`;
  if (rel === 9) return `just above the ${staff} staff`;
  const lines = rel < 0 ? Math.floor(-rel / 2) : Math.floor((rel - 8) / 2);
  const where = rel < 0 ? 'below' : 'above';
  return rel % 2 === 0 ? `on ledger line ${lines} ${where} the ${staff} staff` : `just ${where} ledger line ${lines} ${where} the ${staff} staff`;
}

function analyse(piece, expected, playedRaw, opts = {}) {
  const played = orderPlayed(playedRaw);
  // The microphone can mistake the octave; the caller decides whether that counts.
  const steps = align(expected, played, opts.anyOctave);
  let lastReached = -1;
  steps.forEach(s => { if (s.type === 'ok' || s.type === 'wrong') lastReached = Math.max(lastReached, s.e); });
  const reached = expected.slice(0, lastReached + 1).length;
  const issues = [];
  const tally = { ok: 0, wrong: 0, missed: 0, extra: 0 };
  const place = n => barLabel(piece, n.bar).replace(/^./, c => c.toUpperCase());
  for (const s of steps) {
    if (s.type === 'missed' && s.e > lastReached) continue;
    tally[s.type]++;
    const n = expected[Math.min(s.e, expected.length - 1)];
    if (s.type === 'wrong') {
      const got = played[s.p].midi;
      issues.push({ type: 'wrong', e: s.e, bar: n.bar, got, want: n.midi,
        title: `${place(n)}: you played ${sayName(got)}, it should be ${sayName(n.midi)}`,
        fix: howToFix(n.midi, got) + (n.finger ? ` Use finger ${n.finger}.` : '') });
    } else if (s.type === 'missed') {
      issues.push({ type: 'missed', e: s.e, bar: n.bar, want: n.midi,
        title: `${place(n)}: ${sayName(n.midi)} was not heard`,
        fix: `It is ${onStaff(n)}.` + (n.finger ? ` Press it with finger ${n.finger}.` : ' Press the key firmly so it sounds clearly.') });
    } else if (s.type === 'extra') {
      const got = played[s.p].midi, near = expected[Math.max(0, Math.min(s.e, expected.length - 1))];
      issues.push({ type: 'extra', e: Math.min(s.e, expected.length - 1), bar: near.bar, got,
        title: `${place(near)}: extra ${sayName(got)}`,
        fix: 'This note is not written here. Lift each finger cleanly and read one note ahead.' });
    }
  }
  const rhythm = opts.rhythm === false ? { issues: [], bpm: null } : checkRhythm(expected, played, steps, opts.slack);
  for (const r of rhythm.issues) {
    const n = expected[r.e];
    issues.push({ type: 'timing', e: r.e, bar: n.bar, want: n.midi,
      title: `${place(n)}: ${sayName(n.midi)} came too ${r.late ? 'late' : 'early'}`,
      fix: `The note before it should last ${+r.beats.toFixed(2)} beat${r.beats === 1 ? '' : 's'}; you gave it about ${r.took.toFixed(1)}. Count aloud and tap an even beat.` });
  }
  // Notes let go before their time. Speed is the target one if given, otherwise the player's own.
  let short = 0;
  const spb = opts.spb || (rhythm.bpm ? 60 / rhythm.bpm : null);
  if (opts.hold && spb) for (const s of steps) {
    if (s.type !== 'ok') continue;
    const n = expected[s.e], p = played[s.p], need = opts.hold * n.dur * spb;
    if (p.end === undefined || need < .25 || p.end - p.t >= need - .12) continue;
    short++;
    issues.push({ type: 'short', e: s.e, bar: n.bar, want: n.midi,
      title: `${place(n)}: ${sayName(n.midi)} was cut short`,
      fix: `Hold it for ${beatsText(n.dur)}. You held it for about ${beatsText(Math.max(.1, Math.round((p.end - p.t) / spb * 10) / 10))}.` });
  }
  issues.sort((a, b) => a.e - b.e);
  const judged = reached + tally.extra;
  return {
    steps, played, issues, tally, reached, total: expected.length, bpm: rhythm.bpm,
    accuracy: judged ? Math.round(100 * (tally.ok - short) / judged) : 0, short,
    timing: rhythm.issues.length, complete: reached === expected.length && reached > 0,
  };
}
