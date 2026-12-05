'use strict';
// The screens: choosing a piece, recording a take, reading the results, and fixing mistakes.
const $ = s => document.querySelector(s);
const main = $('#main');
const store = {
  data: (() => { try { return JSON.parse(localStorage.getItem('pianosteps')) || {}; } catch (e) { return {}; } })(),
  save() { localStorage.setItem('pianosteps', JSON.stringify(this.data)); },
};
store.data.best ||= {};
store.data.days ||= {};
store.data.passed ||= {};
store.data.open ||= {};

const dayKey = (d = new Date()) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
// Counts finished practice runs for the daily goal and the streak.
function logPractice() { store.data.days[dayKey()] = (store.data.days[dayKey()] || 0) + 1; store.save(); }
function streak() {
  const d = new Date();
  if (!store.data.days[dayKey(d)]) d.setDate(d.getDate() - 1);
  let n = 0;
  while (store.data.days[dayKey(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e[k] = v;
  }
  e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return e;
}
let toastTimer;
function toast(text) {
  const t = $('#toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}
const stars = acc => '★★★'.slice(0, acc >= 95 ? 3 : acc >= 80 ? 2 : acc >= 60 ? 1 : 0).padEnd(3, '☆');

let screen = null; // {leave()}
function show(title, back, ...tools) {
  if (screen && screen.leave) screen.leave();
  screen = null;
  Sound.stop(); Listen.onNote = Listen.onRelease = Listen.onLevel = Listen.onDevices = Listen.onFrame = null;
  Listen.poly = false; Listen.expect = []; Listen.ringing = []; Listen.first = [];
  $('#title').textContent = title;
  $('#back').hidden = !back;
  $('#back').onclick = back;
  $('#tools').replaceChildren(...tools);
  main.replaceChildren();
}

let homeTop = 0; // how far down the first page was, so that coming back to it keeps the place
function home() {
  show('Piano Steps', null,
    h('button', { onclick: micCheck }, 'Check the microphone'),
    h('button', { class: 'dotted' + (Updates.info && Updates.info.state === 'newer' ? ' dot' : ''), onclick: () => settings() }, '⚙ Settings'));
  const wrap = h('div', { class: 'scroll', onscroll: () => { homeTop = wrap.scrollTop; } });
  wrap.append(h('div', { class: 'intro wide' },
    h('b', {}, 'How it works'),
    h('ol', {},
      h('li', {}, 'Pick a piece and stand the tablet on or near your piano.'),
      h('li', {}, '“Wait for me” listens and follows you as you play. It waits only when you stop, and helps if you get stuck.'),
      h('li', {}, 'To be marked, use “Play along”, or tap “Record & mark”.'),
      h('li', {}, 'Read what went wrong, tap a mistake to see the right key, and practise that bar.'))));
  const today = store.data.days[dayKey()] || 0, run = streak();
  const goal = store.data.opts.goal;
  const next = nextStep(), nextPiece = next && PIECES.find(p => p.id === next.step[0]);
  const done = COURSE.reduce((n, u) => n + u.steps.filter(stepPassed).length, 0), all = COURSE.reduce((n, u) => n + u.steps.length, 0);
  wrap.append(h('div', { class: 'stats' },
    h('div', { class: 'card' }, h('strong', {}, `${run} day${run === 1 ? '' : 's'}`), h('small', {}, 'practice streak')),
    h('div', { class: 'card' }, h('strong', {}, `${Math.min(today, goal)} / ${goal}`), h('small', {}, today >= goal ? 'daily goal reached' : 'practice runs today')),
    h('button', { class: 'card next', onclick: course }, h('strong', {}, 'Piano course ▸'),
      h('small', {}, next ? `${done} of ${all} lessons passed. Next: ${nextPiece.title}, ${HAND_NAME[next.step[1]]}` : 'Every lesson passed'))));
  const card = p => {
    const best = store.data.best[p.id];
    return h('button', { class: 'card', onclick: () => falling(p) },
      h('b', {}, p.title),
      h('small', {}, `${p.by} · ${p.parts.R && p.parts.L ? 'either hand' : p.parts.R ? 'right hand' : 'left hand'}`),
      h('span', { class: 'stars' }, best === undefined ? 'No score yet' : `${stars(best)}  best ${best}%`));
  };
  const mine = PIECES.filter(p => p.mine && !p.lesson), claudes = PIECES.filter(p => !p.mine);
  // A lesson card: one part of one of my songs, for one hand or both.
  const lessonCard = (lesson, [id, hand]) => {
    const key = stepKey(id, hand), score = store.data.passed[key], p = PIECES.find(x => x.id === id);
    return h('button', { class: 'card', onclick: () => falling(p, handList(hand)) },
      h('b', {}, HAND_NAME[hand][0].toUpperCase() + HAND_NAME[hand].slice(1)), h('small', {}, `${lesson.name} · ${lesson.bars}`),
      h('span', { class: 'stars' }, score === undefined ? 'No score yet' : `${score >= rules().pass ? '✓ passed' : 'best'} ${score}%`));
  };
  const songBlock = p => [
    h('div', { class: 'grid' }, h('button', { class: 'card', onclick: () => falling(p, ['R', 'L']) },
      h('b', {}, p.title), h('small', {}, `${p.by} · both hands`),
      h('span', { class: 'stars' }, store.data.best[p.id] === undefined ? 'No score yet' : `${stars(store.data.best[p.id])}  best ${store.data.best[p.id]}%`))),
    ...(window.MY_LESSONS && p.id === 'jtldm' ? [
      h('h3', {}, 'Learn it a part at a time'),
      h('p', { class: 'hint' }, 'Do the parts in order: right hand, left hand, then both. Each part goes from Watch to Wait for me to Play along.'),
      ...MY_LESSONS.flatMap(l => [h('h3', { class: 'part' }, `${l.name} (${l.bars})`), h('div', { class: 'grid' }, ...l.steps.map(s => lessonCard(l, s)))])] : [])];
  // Each section is a drop-down; whether it is open is remembered.
  const dropdown = (key, title, count, ...content) => {
    const d = h('details', { class: 'drop' }, h('summary', {}, h('span', {}, title), h('small', {}, `${count} ${count === 1 ? 'song' : 'songs'}`)), ...content);
    d.open = !!store.data.open[key];
    d.addEventListener('toggle', () => { store.data.open[key] = d.open; store.save(); });
    return d;
  };
  wrap.append(dropdown('mine', 'My songs', mine.length,
    ...(mine.length ? mine.flatMap(songBlock) : [h('p', { class: 'hint' }, 'The songs you pick will appear here. Tell Claude which ones to add.')])));
  const levels = { 1: 'Beginner', 2: 'Getting going', 3: 'Next challenge', 4: 'Classical' };
  const groups = [];
  for (const lv of [1, 2, 3, 4]) groups.push(h('h3', {}, levels[lv]), h('div', { class: 'grid' }, ...claudes.filter(p => p.level === lv).map(card)));
  wrap.append(dropdown('claude', 'Claude’s songs', claudes.length, ...groups));
  main.append(wrap);
  wrap.scrollTop = homeTop;
}

async function openMic() {
  try { await Listen.startMic(); return true; }
  catch (e) {
    toast(e.name === 'NotAllowedError' ? 'Microphone access is off. Allow it for Piano Steps in the tablet settings.' : 'The microphone could not be started.');
    return false;
  }
}

// Smart note recognition: whether it is wanted and ready (starting it if needed). Resolves at once for a USB keyboard or
// with the switch off.
async function smartReady() {
  if (Listen.usingMidi() || !Ai.enabled()) return true;
  await Ai.load();
  // It may be starting afresh after a failure.
  if (Ai.state === 'loading') await Ai.load();
  return Ai.state === 'ready';
}
// What is doing the listening, in a few words.
function listenerLine() {
  if (Listen.usingMidi()) return 'USB keyboard';
  if (!Ai.enabled()) return 'Basic listening';
  if (Ai.state === 'ready') return (Listen.stream ? 'AI listening' : 'AI ready') + (Ai.speed() ? ` · ${Ai.speed()} ms` : '');
  return Ai.state === 'failed' ? 'AI not running' : 'AI starting…';
}

function micCheck() {
  show('Check the microphone', home);
  const big = h('div', { class: 'heard' }, '–');
  const bar = h('i');
  const status = h('p', { class: 'status' }, 'Starting the microphone…');
  main.append(h('div', { class: 'scroll' }, h('div', { class: 'intro' },
    h('p', {}, 'Play single keys on your piano. The note name should match the key you press. Try middle C first.'),
    big, h('div', { class: 'level' }, bar), status,
    h('p', { class: 'hint' }, 'If notes are missed: move the tablet closer, turn off the radio or TV, and play one key at a time. A digital piano connected by USB cable is read directly and does not need the microphone.'))));
  const kbHost = h('div', { class: 'kbwrap' });
  main.append(kbHost);
  const kb = new Keyboard(kbHost, ...keyRange([48, 83]), m => Sound.note(m, .7));
  const device = () => status.textContent = Listen.usingMidi() ? 'USB keyboard connected: ' + Listen.midiNames.join(', ')
    : `Listening: ${Listen.sourceText || 'microphone'}. ${Ai.state === 'failed' && Ai.enabled() ? Ai.note : listenerLine()}`;
  const advice = h('p', { class: 'hint' }, '');
  const adviceTimer = setInterval(() => { advice.textContent = Listen.stream && !Listen.usingMidi() ? listeningSummary() : ''; if (Listen.stream) device(); }, 700);
  main.querySelector('.intro').append(advice);
  let lastCents = null;
  Listen.onDevices = device;
  Listen.onNote = m => { big.textContent = sayName(m) + (lastCents === null ? '' : ` · ${tuningWords(lastCents)}`); kb.clear(); kb.mark(m, 'want'); };
  Listen.onLevel = (rms, midi, gate, cents) => {
    bar.style.width = Math.min(100, Math.sqrt(rms) * 220) + '%';
    if (midi !== null && cents !== null && rms > gate) lastCents = cents;
  };
  openMic().then(ok => { if (ok || Listen.usingMidi()) device(); else status.textContent = 'No microphone.'; });
  screen = { leave: () => { clearInterval(adviceTimer); Listen.stopMic(); } };
}

// Sheet music practice. "arrived" carries a take recorded in the falling-notes screen.
function practice(piece, startHands, arrived) {
  let hands = startHands || (piece.parts.R ? ['R'] : ['L']);
  let mode = 'idle'; // idle | record | review | play
  let take = [], result = null, audioUrl = null, sheet = null, kb = null, selected = -1, drawnWidth = 0, speedUsed = null;
  let player = null, expected = [];

  const namesBtn = h('button', { onclick: () => toggle('names') }, 'Note names');
  const fingerBtn = h('button', { onclick: () => toggle('fingers') }, 'Fingers');
  const handBtns = piece.parts.R && piece.parts.L
    ? [['Right hand', ['R']], ['Left hand', ['L']], ['Both', ['R', 'L']]].map(([label, list]) =>
      h('button', { onclick: () => setHands(list) }, label))
    : [];
  show(piece.title, home, h('button', { onclick: () => falling(piece, hands) }, 'Falling notes'), ...handBtns, namesBtn, fingerBtn);

  const box = h('div', { class: 'sheetbox' });
  const side = h('div', { class: 'side' });
  const kbHost = h('div', { class: 'kbwrap' });
  main.append(h('div', { class: 'practice' }, box, side), kbHost);

  function toggle(k) { store.data.opts[k] = !store.data.opts[k]; store.save(); render(); repaint(); }
  function setHands(list) {
    if (mode === 'record') return;
    hands = list; result = null; idle();
  }
  function render() {
    namesBtn.classList.toggle('on', !!store.data.opts.names);
    fingerBtn.classList.toggle('on', !!store.data.opts.fingers);
    handBtns.forEach((b, i) => b.classList.toggle('on', [['R'], ['L'], ['R', 'L']][i].join() === hands.join()));
    const scroll = box.scrollTop;
    drawnWidth = box.clientWidth;
    sheet = drawSheet(piece, hands, { ...store.data.opts, width: Math.min(900, box.clientWidth * .76), onTap: tapNote });
    Listen.expect = [];
    box.replaceChildren(sheet.svg);
    box.scrollTop = scroll;
  }
  // Replaces the side panel, leaving out any parts that do not apply.
  function setSide(...kids) { side.replaceChildren(...kids.filter(Boolean)); }
  function buildKeyboard() {
    const all = expectedNotes(piece, hands).map(n => n.midi);
    kb = new Keyboard(kbHost, ...keyRange(all), m => {
      Sound.note(m, .6);
      // On-screen keys count as playing, so the app can be tried without a piano.
      heard(m, Listen.now(), 'screen');
    }, m => lifted(m, Listen.now()));
  }
  const scrollTo = g => {
    if (!g) return;
    const gr = g.getBoundingClientRect(), br = box.getBoundingClientRect();
    if (gr.top < br.top + 10 || gr.bottom > br.bottom - 10) box.scrollTop += gr.top - br.top - br.height / 3;
  };
  function repaint() {
    if (!sheet) return;
    sheet.notes.forEach(g => paintNote(g, ''));
    if ((mode === 'review' || mode === 'play') && result) {
      result.steps.forEach(s => {
        if (s.type === 'extra') return;
        if (s.type === 'missed' && s.e >= result.reached) return;
        paintNote(sheet.notes.get(expected[s.e].id), s.type === 'ok' ? '#1f9d6b' : s.type === 'wrong' ? '#d63c3c' : '#d98a00');
      });
      result.issues.filter(i => i.type === 'timing' || i.type === 'short').forEach(i => paintNote(sheet.notes.get(expected[i.e].id), '#8a4fd6'));
    }
  }
  function tapNote(id) {
    if (mode === 'record') return;
    const n = expectedNotes(piece, hands).find(x => x.id === id);
    if (!n) return;
    Sound.note(n.midi, .8); kb.clear(); kb.mark(n.midi, 'want', n.finger);
    toast(`${sayName(n.midi)}, ${onStaff(n)}`);
  }

  function hear(list, speed = 1, after) {
    Sound.sequence(list, piece.bpm * speed, n => {
      kb.clear(); kb.mark(n.midi, 'want', n.finger);
      const g = sheet.notes.get(n.id); paintNote(g, '#3566e8'); scrollTo(g);
      setTimeout(() => { if (g && g.isConnected && g.getAttribute('fill') === '#3566e8') repaint(); }, n.dur * 60000 / (piece.bpm * speed) * .9);
    }, () => { kb.clear(); repaint(); if (after) after(); }, piece.pedal);
  }
  function stopSound() { Sound.stop(); if (player) { player.pause(); player = null; } }

  function idle() {
    stopSound(); mode = 'idle'; render(); buildKeyboard(); box.scrollTop = 0;
    setSide(
      h('h3', {}, 'Ready'),
      piece.tip ? h('p', {}, piece.tip) : null,
      h('p', { class: 'hint' }, 'Listen first, then record yourself. Tap any note on the sheet to see its key. Play at a steady speed; any speed is fine.'),
      h('button', { class: 'rec', onclick: record }, '● Record me'),
      h('div', { class: 'row' },
        h('button', { onclick: () => { stopSound(); hear(expectedNotes(piece, hands)); } }, '▶ Hear it'),
        h('button', { onclick: () => { stopSound(); hear(expectedNotes(piece, hands), .6); } }, 'Slowly')),
      h('button', { onclick: () => { stopSound(); repaint(); kb.clear(); } }, 'Stop sound'));
  }

  const big = h('div', { class: 'heard' });
  const level = h('i');
  const status = h('p', { class: 'status' });
  async function record() {
    if (mode === 'starting') return; // tapped twice
    stopSound();
    const usb = Listen.usingMidi();
    mode = 'starting';
    const micOk = usb ? true : await openMic();
    if (mode !== 'starting') { Listen.stopMic(); return; }
    if (micOk && Ai.enabled() && !usb) {
      setSide(h('h3', {}, 'Getting ready'), h('p', {}, 'Starting the note recognition…'));
      const ready = await smartReady();
      if (mode !== 'starting') { Listen.stopMic(); return; }
      if (!ready) { Listen.stopMic(); idle(); toast(Ai.note); return; }
    }
    mode = 'record'; take = []; result = null; selected = -1; audioUrl = null; speedUsed = null;
    expected = expectedNotes(piece, hands);
    repaint(); kb.clear();
    Listen.poly = needsChords(piece, hands); expectNext([]);
    if (micOk && !usb) Listen.startRecording();
    big.textContent = '…';
    status.textContent = usb ? 'Reading your USB keyboard. Play now.' : micOk ? 'Listening. Play now.' : 'No microphone: you can only use the on-screen keys.';
    setSide(h('h3', {}, 'Recording'), big, h('div', { class: 'level' }, level), status,
      h('button', { class: 'rec', onclick: stopTake }, '■ Stop and check'),
      h('button', { onclick: () => { Listen.stopRecording(); Listen.stopMic(); idle(); } }, 'Cancel'),
      h('p', { class: 'hint' }, 'Green notes on the sheet are ones heard correctly so far. The check also finishes by itself a few seconds after the last note.'));
  }
  let endTimer;
  // Tells the listener which notes to look out for.
  function expectNext(steps) {
    const next = listenFor(expected, steps);
    Listen.expect = next.want; Listen.first = next.first; Listen.ringing = next.ringing;
  }
  const anyOctave = () => store.data.opts.octave && take.every(n => n.source === 'mic');
  function live() {
    result = analyse(piece, expected, take, { rhythm: false, anyOctave: anyOctave() });
    sheet.notes.forEach(g => paintNote(g, ''));
    let last = null;
    result.steps.forEach(s => {
      if (s.type !== 'ok') return;
      last = sheet.notes.get(expected[s.e].id); paintNote(last, '#1f9d6b');
    });
    scrollTo(last);
    // Listen out for the next few notes on the sheet.
    expectNext(result.steps);
    clearTimeout(endTimer);
    if (result.complete) endTimer = setTimeout(stopTake, 1800);
    else endTimer = setTimeout(stopTake, 9000);
  }
  async function stopTake() {
    if (mode !== 'record') return;
    mode = 'checking'; clearTimeout(endTimer); Listen.expect = [];
    audioUrl = await Listen.stopRecording();
    Listen.stopMic();
    if (mode !== 'checking') return;
    if (!take.length) { toast('No notes were heard. Move the tablet closer and try the microphone check.'); idle(); return; }
    score();
    review();
  }
  function score() {
    const r = rules();
    result = analyse(piece, expected, take, { rhythm: store.data.opts.rhythm, anyOctave: anyOctave(), slack: r.rhythm, hold: r.hold,
      spb: speedUsed ? 60 / (piece.bpm * speedUsed) : null });
    // Rushing: faster than the piece is meant to go.
    result.tooFast = !speedUsed && result.bpm !== null && result.bpm > piece.bpm * r.fast;
    logPractice();
    // Only a take that reaches the end counts towards the best score.
    if (result.complete && !result.tooFast && !take.some(n => n.source === 'screen')) {
      store.data.best[piece.id] = Math.max(store.data.best[piece.id] || 0, result.accuracy);
      const key = stepKey(piece.id, hands.length === 2 ? 'B' : hands[0]);
      store.data.passed[key] = Math.max(store.data.passed[key] || 0, result.accuracy);
      store.save();
    }
  }

  function review() {
    stopSound(); mode = 'review'; repaint(); kb.clear();
    const t = result.tally;
    const verdict = result.tooFast ? `Too fast: about ${result.bpm} beats a minute. Aim for ${piece.bpm} or slower. This take does not count.`
      : !result.issues.length && result.complete ? 'Perfect. Every note was right.'
      : !result.complete ? `You reached ${result.reached} of ${result.total} notes.`
      : t.wrong + t.missed + t.extra === 0 ? 'All the right notes. Now tidy up the rhythm and note lengths.'
      : result.accuracy >= 80 ? 'Nearly there. Fix the marked spots.' : 'Take it a bar at a time: tap the first mistake, or use “Wait for me” in Falling notes.';
    setSide(
      h('div', { class: 'score ' + (result.accuracy >= 80 ? 'good' : 'warn') }, result.accuracy + '%'),
      h('p', { class: 'status' }, verdict),
      h('p', { class: 'hint' }, `${t.ok} right · ${t.wrong} wrong · ${t.missed} missed · ${t.extra} extra · ${result.timing} timing · ${result.short} cut short` + (result.bpm ? ` · your speed about ${result.bpm} beats a minute` : '')),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: record }, 'Try again'),
        h('button', { onclick: idle }, 'Done')),
      h('div', { class: 'row' },
        audioUrl ? h('button', { onclick: playMine }, '▶ My recording') : h('button', { onclick: playNotes }, '▶ What I played'),
        h('button', { onclick: () => { stopSound(); hear(expected); } }, '▶ Correct')),
      result.issues.length ? h('h3', {}, 'Tap a mistake') : null,
      ...result.issues.map((issue, i) => h('button', { class: 'issue ' + issue.type, onclick: () => explain(i) }, h('b', {}, issue.title))),
      h('p', { class: 'hint' }, 'Sheet colours: green right, red wrong, orange missed, purple timing or length.'));
    side.scrollTop = 0;
    const first = result.issues[0];
    if (first) scrollTo(sheet.notes.get(expected[first.e].id));
  }
  function playMine() { stopSound(); player = new Audio(audioUrl); player.play().catch(() => toast('The recording could not be played.')); }
  function playNotes() {
    stopSound();
    const t0 = result.played[0].t;
    Sound.sequence(result.played.map(p => ({ midi: p.midi, beat: p.t - t0, dur: .5 })), 60, n => { kb.clear(); kb.mark(n.midi, 'got'); }, () => kb.clear());
  }

  function explain(i) {
    stopSound(); selected = i; repaint(); kb.clear();
    const issue = result.issues[i], n = expected[issue.e];
    const g = sheet.notes.get(n.id);
    paintNote(g, '#3566e8'); scrollTo(g);
    if (issue.got !== undefined) kb.mark(issue.got, 'got');
    if (issue.want !== undefined) kb.mark(issue.want, 'want', n.finger);
    const compare = () => {
      Sound.stop();
      if (issue.got !== undefined) Sound.note(issue.got, .8);
      if (issue.want !== undefined) Sound.note(issue.want, 1, issue.got !== undefined ? 1.1 : 0);
    };
    const inBar = expected.filter(x => x.bar === issue.bar);
    setSide(
      h('h3', {}, issue.title),
      h('p', {}, issue.fix),
      issue.want !== undefined ? h('p', {}, 'On your piano: ' + whereIs(issue.want)) : null,
      issue.want !== undefined ? h('p', { class: 'hint' }, `On the sheet it is ${onStaff(n)}. On the keyboard below, green is correct` + (issue.got !== undefined ? ' and red is what you played.' : '.')) : null,
      issue.type !== 'timing' && issue.type !== 'short' ? h('button', { onclick: compare }, issue.got !== undefined && issue.want !== undefined ? '▶ Hear yours, then the right one' : '▶ Hear the note') : null,
      h('button', { onclick: () => { stopSound(); hear(inBar, .6); } }, '▶ Hear this bar slowly'),
      h('button', { class: 'primary', onclick: () => falling(piece, hands, issue.bar) }, 'Practise this bar'),
      h('div', { class: 'row' },
        h('button', { disabled: i === 0, onclick: () => explain(i - 1) }, 'Previous'),
        h('button', { disabled: i === result.issues.length - 1, onclick: () => explain(i + 1) }, 'Next')),
      h('button', { onclick: review }, 'Back to results'));
  }

  function heard(m, t, source) {
    if (mode !== 'record') return;
    take.push({ midi: m, t, source });
    big.textContent = sayName(m);
    live();
  }
  function lifted(m, t, cut, source, sure) {
    if (mode !== 'record') return;
    if (source === 'mic' && sure === false && !cut) return; // may only have faded into the room noise
    const n = [...take].reverse().find(x => x.end === undefined && (x.midi - m) % 12 === 0);
    if (n) n.end = t;
  }
  Listen.onNote = heard;
  Listen.onRelease = lifted;
  Listen.onLevel = rms => level.style.width = Math.min(100, Math.sqrt(rms) * 220) + '%';
  Listen.onDevices = () => toast(Listen.usingMidi() ? 'USB keyboard connected' : 'USB keyboard disconnected');

  const resize = () => { if (Math.abs(box.clientWidth - drawnWidth) > 20) { render(); repaint(); } };
  window.addEventListener('resize', resize);
  idle();
  if (arrived) {
    take = arrived.take; audioUrl = arrived.audioUrl; speedUsed = arrived.speed; expected = expectedNotes(piece, hands);
    score(); review();
  }
  screen = {
    leave() { mode = 'gone'; Listen.expect = []; clearTimeout(endTimer); stopSound(); Listen.stopRecording(); Listen.stopMic(); window.removeEventListener('resize', resize); },
    pause() { if (mode === 'record') stopTake(); stopSound(); },
    back() { if (mode === 'review' || mode === 'record') { Listen.stopRecording(); Listen.stopMic(); clearTimeout(endTimer); idle(); } else home(); },
  };
}

// The Android back button. Returns false when the app should close.
window.appBack = () => {
  if ($('#back').hidden) return false;
  if (screen && screen.back) screen.back(); else home();
  return true;
};
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  Sound.stop();
  if (screen && screen.pause) screen.pause();
});
store.data.opts = { ...DEFAULTS, ...store.data.opts };
applyOpts();
Listen.initMidi();
home();
// The note model is started in the background, so that it is ready by the time it is wanted.
setTimeout(() => { if (Ai.enabled()) Ai.load(); }, 600);
// Tell the app that this version started properly, then look for a newer one.
if (window.AndroidApp) { window.AndroidApp.started(); Updates.check(); }
