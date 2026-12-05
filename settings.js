'use strict';
// The settings page, including app updates.
const DEFAULTS = {
  sens: 6, quick: true, octave: true, tuning: 0, strict: 'normal',
  helpAfter: 8, helpSound: false,
  strip: true, kbSize: 'small', kbKeys: '4', labels: true, ahead: 4.5,
  names: true, fingers: true, rhythm: true, goal: 3, rawMic: true, ai: true, fps: false,
  autoTune: true, autoTuning: null, micGain: 0, // what the app has learned about the piano and the microphone
};
const KB_HEIGHT = { small: 92, medium: 122, large: 160 };

// Puts the saved settings into effect.
function applyOpts() {
  const o = store.data.opts;
  Object.assign(Listen.config, {
    sens: o.sens, quick: o.quick, tuning: o.tuning, follow: o.autoTune !== false,
    auto: o.autoTune !== false && typeof o.autoTuning === 'number' ? o.autoTuning : null, gain0: o.micGain || 0,
  });
  // What the app finds out while listening is kept for next time.
  Listen.onTuning = c => { o.autoTuning = c; store.save(); if (Listen.tuningListener) Listen.tuningListener(c); };
  Listen.onGain = g => { o.micGain = g; store.save(); };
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

// A plain-words summary of what the listener has found out, with a hint when something looks wrong.
function listeningSummary() {
  const s = Listen.pipe && Listen.pipe.level();
  if (!s) return '';
  const pct = v => Math.round(Math.min(100, Math.sqrt(v) * 220));
  let tip;
  if (s.tone !== null && s.tone !== undefined) tip = `A steady tone (${fullName(s.tone)}) is sounding that is not a key being played. A charger, fan or speaker can cause it. Unplug the charger or move away from it.`;
  else if (!s.typ) tip = 'Play a few single keys so that your notes can be measured.';
  else if (s.typ < s.gate * 4) tip = 'Your notes are quiet next to the white line. Move the tablet closer to the piano.';
  else if (s.floor > .006) tip = 'The room is noisy. Turn off the TV or radio, or move away from a fan.';
  else if ((Listen.config.sens || 6) >= 9) tip = 'The level looks good. Sensitivity is very high: the app now lifts quiet sound by itself, so about 6 is usually enough, and a high setting lets noise in.';
  else tip = 'The level looks good.';
  return `Your notes about ${pct(s.typ)}%, the room ${pct(s.floor)}%, the white line ${pct(s.gate)}%. Piano: ${tuningWords(effectiveTuning(Listen.config))}. ${tip}`;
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
  // Counts the frames the screen really shows, once a second, so the screen's speed can be checked.
  const fpsOut = h('output', {}, 'measuring…');
  let fpsFrames = 0, fpsStart = 0;
  const fpsLoop = t => {
    if (!alive) return;
    if (!fpsStart) fpsStart = t;
    fpsFrames++;
    if (t - fpsStart >= 1000) { fpsOut.textContent = Math.round(fpsFrames * 1000 / (t - fpsStart)) + ' frames a second'; fpsFrames = 0; fpsStart = t; }
    requestAnimationFrame(fpsLoop);
  };
  requestAnimationFrame(fpsLoop);
  async function test(on) {
    if (!on) { Listen.stopMic(); testBtn.textContent = 'Test the microphone'; level.style.width = '0'; heardText.textContent = '–'; return false; }
    const ok = await openMic();
    if (!alive) { Listen.stopMic(); return false; }
    if (ok) testBtn.textContent = 'Stop the test';
    return ok;
  }
  let lastCents = null;
  Listen.onNote = m => { heardText.textContent = sayName(m) + (lastCents === null ? '' : ` · ${tuningWords(lastCents)}`); };
  Listen.onLevel = (rms, midi, gate, cents) => {
    const pos = v => Math.min(100, Math.sqrt(v) * 220) + '%';
    level.style.width = pos(rms); mark.style.left = pos(gate);
    if (midi !== null && cents !== null && rms > gate) lastCents = cents;
    if (samples && midi !== null && cents !== null && rms > gate) samples.push(cents);
  };
  const tuneStatus = h('small', {}, '');
  // What the listener has found, kept up to date while the microphone test or the playing goes on.
  const found = h('output', {}, typeof o.autoTuning === 'number' ? tuningWords(o.autoTuning) : '–');
  const info = h('small', { class: 'info' }, '');
  Listen.tuningListener = c => { found.textContent = tuningWords(c); };
  const infoTimer = setInterval(() => { info.textContent = Listen.stream ? listeningSummary() : ''; }, 700);
  async function matchTuning() {
    if (samples) return;
    if (!await test(true)) return;
    const before = o.tuning;
    o.tuning = 0; o.autoTuning = null; Tuner.reset(); applyOpts(); samples = [];
    Listen.config.follow = false; // the measuring is not to move the tuning while it goes on (applyOpts puts it back)
    tuneStatus.textContent = 'Play several different white keys slowly, one at a time…';
    tuneTimer = setTimeout(() => {
      const got = samples.slice();
      samples = null;
      // The measurements wrap round every 100 cents, so they are averaged as angles (a plain middle value is wrong for a
      // piano close to half a semitone out, where some notes read +49 and others -49).
      const mean = circularMean(got);
      if (got.length < 40) { o.tuning = before; tuneStatus.textContent = 'Not enough notes were heard. Try again, closer to the piano.'; }
      else if (mean.agree < .5) { o.tuning = before; tuneStatus.textContent = 'The notes did not agree. Play single white keys, one at a time, and try again.'; }
      else {
        o.tuning = Math.max(-50, Math.min(50, Math.round(mean.cents)));
        o.autoTuning = null; Tuner.reset();
        tuneStatus.textContent = `Done. Your piano is ${tuningWords(o.tuning)}.`;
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

  // Smart note recognition (ai.js). It is started here as well as when listening begins, so that its state can be shown.
  const aiStatus = h('small', { class: 'aistatus' }, '');
  let aiShown = false;
  const aiPaint = () => {
    aiStatus.textContent = Ai.statusText();
    if (aiStatus.isConnected) aiShown = true;
    // Keeps the words up to date while the model starts, until the page is left.
    if (Ai.enabled() && Ai.state === 'loading' && (aiStatus.isConnected || !aiShown)) setTimeout(aiPaint, 700);
  };
  const aiRow = toggle('ai', 'Smart note recognition', 'An AI model hears the notes, and only it counts them. It is far better than the basic listening at telling notes from key clicks and room noise, but each note shows up a fraction of a second later. Turn off to use the basic listening.');
  aiRow.lastChild.addEventListener('click', () => { if (Ai.enabled()) Ai.retry(); aiPaint(); });
  if (Ai.enabled()) Ai.load();
  aiPaint();

  const about = h('small', { class: 'about' }, rules().about);
  const strictRow = choose('strict', 'How strict', 'Applies to note lengths, rushing, skipping and pass marks.', Object.entries(RULES).map(([k, r]) => [k, r.label]));
  strictRow.addEventListener('click', () => { about.textContent = rules().about; });
  main.append(h('div', { class: 'scroll' },
    panel('Strictness', strictRow, about),
    panel('Microphone',
      slider('sens', 'Microphone sensitivity', 'Raise it if soft notes are missed. Lower it if room noise counts as notes.', 1, 10, 1, v => `${v} of 10`),
      h('div', { class: 'tester' }, testBtn, h('div', { class: 'level gauge' }, level, mark), heardText),
      h('small', {}, 'The white line is the quietest sound that counts. Your playing should pass it; a quiet room should not.'),
      info,
      window.AndroidAudio ? toggle('rawMic', 'Raw microphone', 'Reads the tablet microphone without automatic volume or noise removal, which blurs soft notes and chords. Turn off if listening stops working.') : null,
      aiRow, aiStatus,
      choose('quick', 'Response', 'For the basic listening only. Fast names notes sooner. Careful waits a little longer to be surer.', [[true, 'Fast'], [false, 'Careful']]),
      toggle('octave', 'Accept the right note in any octave', 'The microphone can hear a note an octave out. Turn off to be strict.'),
      toggle('autoTune', 'Follow my piano’s tuning', 'Many pianos sit a little flat or sharp, which makes notes sound like their neighbours. With this on, the app finds out by itself and adjusts as you play.'),
      slider('tuning', 'Piano tuning', 'Used until the app has heard enough, or if following is off.', -50, 50, 1, cents, input => { tuningBox = input; }),
      row('Match my piano', 'Listens for 10 seconds and sets the tuning for you.', h('button', { onclick: matchTuning }, 'Start matching')),
      tuneStatus,
      row('Tuning found by listening', o.autoTuning === null || o.autoTuning === undefined ? 'Nothing yet. It is found while you play.' : 'Kept from your last practice.', h('span', { class: 'group' }, found, h('button', { onclick: () => { o.autoTuning = null; Tuner.reset(); save(); found.textContent = '–'; } }, 'Forget'))),
      row('Learn my piano', 'For the basic listening only. ' + (Learn.count() ? `${Learn.count()} notes learned. It uses them to tell chords and close notes apart.` : 'Play each key once so that it knows the sound of your piano. Best for chords.'), h('button', { onclick: () => learnPiano(() => settings(back)) }, Learn.count() ? 'Learn more' : 'Start'))),
    panel('Practising',
      choose('helpAfter', 'Help when stuck', 'How long to wait before the coach appears.', [[5, '5 s'], [8, '8 s'], [15, '15 s'], [0, 'Off']]),
      toggle('helpSound', 'Play the note when helping', 'The microphone pauses for a moment while it plays.'),
      toggle('rhythm', 'Mark rhythm', 'Report notes that come too early or too late.'),
      choose('goal', 'Daily goal', 'Practice runs a day.', [[1, '1'], [3, '3'], [5, '5'], [10, '10']])),
    panel('Screen',
      row('Screen speed', 'How many frames a second the screen is showing right now. The Tab S10 FE can show 90.', fpsOut),
      toggle('fps', 'Show the frame rate', 'A small readout on the falling-notes screen: frames a second, the longest gap between two frames, and how long the note model takes.'),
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
    leave() { alive = false; clearTimeout(tuneTimer); clearInterval(infoTimer); Listen.tuningListener = null; if (samples) { samples = null; applyOpts(); } Updates.listener = null; Listen.stopMic(); },
    pause() { test(false); },
    back,
  };
}
