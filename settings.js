'use strict';
// The settings page, including app updates.
const DEFAULTS = {
  sens: 6, quick: true, octave: true, tuning: 0, strict: 'normal',
  helpAfter: 8, helpSound: false,
  strip: true, kbSize: 'small', kbKeys: '4', labels: true, ahead: 4.5,
  names: true, fingers: true, rhythm: true, goal: 3, rawMic: true,
};
const KB_HEIGHT = { small: 92, medium: 122, large: 160 };

// Puts the saved settings into effect.
function applyOpts() {
  const o = store.data.opts;
  Object.assign(Listen.config, { sens: o.sens, quick: o.quick, tuning: o.tuning });
  document.documentElement.style.setProperty('--kbh', KB_HEIGHT[o.kbSize] + 'px');
  document.body.classList.toggle('nolabels', !o.labels);
}
// The keys to show for a piece: a fixed number of octaves (more octaves, narrower keys) or only what the piece needs.
function keyRange(midis) {
  const lo = Math.min(...midis), hi = Math.max(...midis);
  if (store.data.opts.kbKeys === '5') return [Math.min(36, lo), Math.max(95, hi)];
  if (store.data.opts.kbKeys === '4') return [Math.min(36, lo), Math.max(83, hi)];
  return [lo, hi];
}

// Updates are handled by the Android part of the app.
const Updates = {
  info: null, listener: null,
  inApp: () => !!window.AndroidApp,
  current() { return this.inApp() ? JSON.parse(window.AndroidApp.info()) : null; },
  check() { if (this.inApp()) window.AndroidApp.check(); },
};
window.updateResult = result => {
  Updates.info = result;
  if (Updates.listener) Updates.listener();
  const dot = document.querySelector('.dotted');
  if (dot) dot.classList.toggle('dot', result.state === 'newer');
};
window.updateProgress = (done, total) => { if (Updates.listener) Updates.listener(`Downloading ${done} of ${total}…`); };

function settings(back = home) {
  const o = store.data.opts;
  show('Settings', () => back());
  const save = () => { store.save(); applyOpts(); };
  const row = (label, help, control) => h('div', { class: 'opt' }, h('div', {}, h('b', {}, label), help ? h('small', {}, help) : null), control);
  const toggle = (key, label, help) => {
    const b = h('button', { class: 'switch' }, '');
    const paint = () => { b.textContent = o[key] ? 'On' : 'Off'; b.classList.toggle('on', !!o[key]); };
    b.onclick = () => { o[key] = !o[key]; paint(); save(); };
    paint();
    return row(label, help, b);
  };
  const choose = (key, label, help, list) => {
    const buttons = list.map(([value, text]) => h('button', { onclick: () => { o[key] = value; paint(); save(); } }, text));
    const paint = () => buttons.forEach((b, i) => b.classList.toggle('on', o[key] === list[i][0]));
    paint();
    return row(label, help, h('span', { class: 'group' }, ...buttons));
  };
  const slider = (key, label, help, min, max, step, say, after) => {
    const out = h('output', {}, say(o[key]));
    const input = h('input', { type: 'range', min, max, step, value: o[key], oninput: e => { o[key] = Number(e.target.value); out.textContent = say(o[key]); save(); } });
    if (after) after(input, out);
    return row(label, help, h('span', { class: 'slide' }, input, out));
  };
  const panel = (title, ...rows) => h('section', { class: 'panel' }, h('h2', {}, title), ...rows);

  // Live microphone test, so the sensitivity can be set by ear and eye.
  const level = h('i'), mark = h('u');
  const heardText = h('div', { class: 'heard' }, '–');
  const testBtn = h('button', { onclick: () => test(!Listen.stream) }, 'Test the microphone');
  let tuningBox = null, samples = null, tuneTimer = 0, alive = true;
  async function test(on) {
    if (!on) { Listen.stopMic(); testBtn.textContent = 'Test the microphone'; level.style.width = '0'; heardText.textContent = '–'; return false; }
    const ok = await openMic();
    if (!alive) { Listen.stopMic(); return false; }
    if (ok) testBtn.textContent = 'Stop the test';
    return ok;
  }
  Listen.onNote = m => { heardText.textContent = sayName(m); };
  Listen.onLevel = (rms, midi, gate, cents) => {
    const pos = v => Math.min(100, Math.sqrt(v) * 220) + '%';
    level.style.width = pos(rms); mark.style.left = pos(gate);
    if (samples && midi !== null && cents !== null && rms > gate) samples.push(cents);
  };
  const tuneStatus = h('small', {}, '');
  async function matchTuning() {
    if (samples) return;
    if (!await test(true)) return;
    const before = o.tuning;
    o.tuning = 0; applyOpts(); samples = [];
    tuneStatus.textContent = 'Play several different white keys slowly, one at a time…';
    tuneTimer = setTimeout(() => {
      const got = samples.slice().sort((a, b) => a - b);
      samples = null;
      if (got.length < 40) { o.tuning = before; tuneStatus.textContent = 'Not enough notes were heard. Try again, closer to the piano.'; }
      else {
        o.tuning = Math.max(-50, Math.min(50, got[got.length >> 1]));
        tuneStatus.textContent = 'Done. Your piano’s tuning has been matched.';
      }
      tuningBox.value = o.tuning; tuningBox.nextSibling.textContent = cents(o.tuning);
      save(); test(false);
    }, 10000);
  }
  const cents = v => v === 0 ? 'standard' : `${Math.abs(v)} cents ${v > 0 ? 'sharp' : 'flat'}`;

  // Updates
  const updateText = h('p', {}, '');
  const checkBtn = h('button', { onclick: () => { Updates.info = null; updateText.textContent = 'Checking…'; Updates.check(); } }, 'Check for updates');
  const updateBtn = h('button', { class: 'primary', hidden: true, onclick: () => { updateBtn.disabled = checkBtn.disabled = true; updateText.textContent = 'Starting the download…'; window.AndroidApp.install(); } }, 'Update');
  const revertBtn = h('button', { hidden: true, onclick: () => window.AndroidApp.revert() }, 'Go back to the version before');
  const here = Updates.current();
  function paintUpdates(progress) {
    if (progress) { updateText.textContent = progress; return; }
    const r = Updates.info;
    updateBtn.disabled = checkBtn.disabled = false;
    updateBtn.hidden = !(r && r.state === 'newer');
    if (r) updateText.textContent = r.state === 'newer' ? `Version ${r.name} is ready: ${r.notes}` : r.state === 'current' ? 'You have the newest version.' : r.message;
  }
  if (here) { revertBtn.hidden = !here.canRevert; Updates.listener = paintUpdates; paintUpdates(); }
  else { checkBtn.disabled = true; updateText.textContent = 'Updates work in the tablet app.'; }
  const version = h('small', {}, here ? `Installed: version ${here.name}` : '');
  if (!here) fetch('version.json').then(r => r.json()).then(v => { version.textContent = `Version ${v.name}`; }).catch(() => {});

  let resetArmed = false;
  const resetBtn = h('button', { onclick: () => {
    if (!resetArmed) { resetArmed = true; resetBtn.textContent = 'Tap again to erase scores and streak'; return; }
    store.data.best = {}; store.data.days = {}; store.data.passed = {}; store.save(); resetArmed = false; resetBtn.textContent = 'Erased';
  } }, 'Reset progress');

  const about = h('small', { class: 'about' }, rules().about);
  const strictRow = choose('strict', 'How strict', 'Applies to note lengths, rushing, skipping and pass marks.', Object.entries(RULES).map(([k, r]) => [k, r.label]));
  strictRow.addEventListener('click', () => { about.textContent = rules().about; });
  main.append(h('div', { class: 'scroll' },
    panel('Strictness', strictRow, about),
    panel('Microphone',
      slider('sens', 'Microphone sensitivity', 'Raise it if soft notes are missed. Lower it if room noise counts as notes.', 1, 10, 1, v => `${v} of 10`),
      h('div', { class: 'tester' }, testBtn, h('div', { class: 'level gauge' }, level, mark), heardText),
      h('small', {}, 'The white line is the quietest sound that counts. Your playing should pass it; a quiet room should not.'),
      window.AndroidAudio ? toggle('rawMic', 'Raw microphone', 'Reads the tablet microphone without automatic volume or noise removal, which blurs soft notes and chords. Turn off if listening stops working.') : null,
      choose('quick', 'Response', 'Fast names notes sooner. Careful waits a little longer to be surer.', [[true, 'Fast'], [false, 'Careful']]),
      toggle('octave', 'Accept the right note in any octave', 'The microphone can hear a note an octave out. Turn off to be strict.'),
      slider('tuning', 'Piano tuning', 'For a piano that is a little flat or sharp.', -50, 50, 1, cents, input => { tuningBox = input; }),
      row('Match my piano', 'Listens for 10 seconds and sets the tuning for you.', h('button', { onclick: matchTuning }, 'Start matching')),
      tuneStatus,
      row('Learn my piano', Learn.count() ? `${Learn.count()} notes learned. The app uses them to tell chords and close notes apart.` : 'Play each key once so the app knows the sound of your piano. Best for chords.', h('button', { onclick: () => learnPiano(() => settings(back)) }, Learn.count() ? 'Learn more' : 'Start'))),
    panel('Practising',
      choose('helpAfter', 'Help when stuck', 'How long to wait before the coach appears.', [[5, '5 s'], [8, '8 s'], [15, '15 s'], [0, 'Off']]),
      toggle('helpSound', 'Play the note when helping', 'The microphone pauses for a moment while it plays.'),
      toggle('rhythm', 'Mark rhythm', 'Report notes that come too early or too late.'),
      choose('goal', 'Daily goal', 'Practice runs a day.', [[1, '1'], [3, '3'], [5, '5'], [10, '10']])),
    panel('Screen',
      toggle('strip', 'Sheet music above falling notes'),
      choose('kbSize', 'Keyboard height', null, [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]),
      choose('kbKeys', 'Keys shown', 'More octaves make narrower keys.', [['fit', 'Fit the piece'], ['4', '4 octaves'], ['5', '5 octaves']]),
      toggle('labels', 'Note names on the keys'),
      toggle('names', 'Note names under the sheet music'),
      toggle('fingers', 'Finger numbers'),
      choose('ahead', 'Falling notes', 'How fast they appear to fall.', [[6, 'Slow'], [4.5, 'Normal'], [3, 'Fast']])),
    panel('App updates', version, updateText, h('div', { class: 'row' }, checkBtn, updateBtn, revertBtn)),
    panel('Progress', row('Scores and streak', 'This cannot be undone.', resetBtn))));
  if (here && !Updates.info) Updates.check();

  screen = {
    leave() { alive = false; clearTimeout(tuneTimer); if (samples) { samples = null; applyOpts(); } Updates.listener = null; Listen.stopMic(); },
    pause() { test(false); },
    back,
  };
}
