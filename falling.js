'use strict';
// The falling-notes screen, with the sheet music along the top.
// Watch plays it. Wait for me follows the player and only stops if they do. Play along keeps going and marks the take.
const WAIT_GRACE = .3; // seconds the music in Wait for me runs on past a note before stopping for it
function falling(piece, startHands, startBar) {
  const opts = store.data.opts;
  let hands = startHands || (piece.parts.R ? ['R'] : ['L']);
  let mode = store.data.fallMode || 'wait';
  let speed = store.data.speed || .75;
  let running = false, paused = false, now = -4, frame = 0, previous = 0, pausedAt = 0, pausedFor = 0;
  // The coach: what the player is stuck on, and the bar being repeated.
  let stuckBeat = null, stuckSince = 0, wrongHere = 0, helpLevel = 0, lastWrong = null, loop = null, trouble = {};
  let notes = [], take = [], kb = null, slips = 0, unheard = 0, combo = 0, pending = null, deafUntil = 0, token = 0;
  let reached = -99, lastHit = { midi: null, at: 0 };
  // The longest waits between frames lately (for the frame rate readout), and how full each moving bar is.
  let fpsWorst = 0, fpsWorsts = [], barAt = new Map();
  // The note being held, and a moment during which a rejected key press is not counted twice.
  let holding = null, ignoreUntil = 0;
  // Long notes that must keep sounding while others are played, and a chord that is only partly heard.
  let sustains = [], partialAt = 0;
  let sheet = null, points = [], painted = '';
  // Drawing at the screen's own speed (90 Hz on the Tab S10 FE): the strip of music moves by a transform, and the things that did
  // not need to change every frame are only updated when they change.
  let stripX = 0, stripMax = 0, stripView = 0, litSig = '', endBeat = 0, mineList = null, pedalOn = false, fpsFrames = 0, fpsAt = 0, tickCount = 0;
  let drawnAt = 0, lineAt = 0;

  const modeBtns = [['watch', '1 Watch'], ['wait', '2 Wait for me'], ['play', '3 Play along']].map(([id, label]) => {
    const b = h('button', { onclick: () => { mode = id; store.data.fallMode = id; store.save(); reset(); } }, label);
    b.dataset.id = id;
    return b;
  });
  const speedBtns = [.5, .75, 1].map(v => {
    const b = h('button', { onclick: () => { speed = v; store.data.speed = v; store.save(); reset(); } }, Math.round(piece.bpm * v) + ' bpm');
    b.dataset.v = v;
    return b;
  });
  const handBtns = piece.parts.R && piece.parts.L
    ? [['Right', ['R']], ['Left', ['L']], ['Both', ['R', 'L']]].map(([label, list]) => {
      const b = h('button', { onclick: () => { hands = list; reset(); } }, label);
      b.dataset.h = list.join();
      return b;
    }) : [];
  show(piece.title, home,
    h('button', { onclick: () => practice(piece, hands) }, 'Record & mark'),
    h('button', { onclick: () => settings(() => falling(piece, hands)) }, '⚙ Settings'));

  const startBtn = h('button', { class: 'primary', onclick: startPause }, '▶ Start');
  const message = h('div', { class: 'fallmsg' });
  const praise = h('div', { class: 'praise' });
  const big = h('div', { class: 'count' });
  const canvas = h('canvas');
  const progress = h('i');
  const track = h('div', { class: 'track' });
  const strip = h('div', { class: 'strip', hidden: !opts.strip }, track);
  const pedalTag = h('div', { class: 'pedaltag', hidden: true }, 'Pedal');
  const fpsTag = h('div', { class: 'fpstag', hidden: !opts.fps });
  const kbHost = h('div', { class: 'kbwrap tall' });
  const holdFill = h('i');
  const holdText = h('span');
  const holdBox = h('div', { class: 'hold', hidden: true }, holdText, h('div', { class: 'level' }, holdFill));
  const coach = h('div', { class: 'coach', hidden: true });
  const meter = h('i');
  const hearing = h('span', {}, 'Mic off');
  const listener = h('small', { class: 'listener' });
  const aiBox = h('div', { class: 'coach aibox', hidden: true });
  const ear = h('div', { class: 'ear' }, hearing, h('div', { class: 'level' }, meter), listener);
  main.append(
    h('div', { class: 'fallbar' }, startBtn, h('button', { onclick: () => reset(), title: 'Restart' }, '↺'),
      h('span', { class: 'group' }, ...modeBtns), h('span', { class: 'group' }, ...speedBtns),
      handBtns.length ? h('span', { class: 'group' }, ...handBtns) : null, ear),
    h('div', { class: 'level thin' }, progress),
    strip,
    h('div', { class: 'fallwrap' }, canvas, message, praise, big, holdBox, coach, aiBox, pedalTag, fpsTag), kbHost);
  const water = new Waterfall(canvas);
  water.ahead = opts.ahead;
  water.bar = piece.pickup ? 0 : piece.time[0]; // a stronger line at the start of each bar
  const spb = () => 60 / (piece.bpm * speed);
  // The notes of the chosen hands; kept until the notes or the hands change (reset), since it is asked for many times a frame.
  const mine = () => mineList || (mineList = notes.filter(n => hands.includes(n.hand)));
  const waiting = n => n.state !== 'good' && n.state !== 'held';
  const nextNote = () => mine().find(waiting) || null;
  const dueAt = beat => mine().filter(n => n.beat === beat && waiting(n));

  function drawStrip() {
    if (!opts.strip) return;
    sheet = drawSheet(piece, hands, { names: opts.names, fingers: opts.fingers, oneLine: true });
    const [, , w, ht] = sheet.svg.getAttribute('viewBox').split(' ').map(Number);
    const tall = hands.length > 1 ? 190 : 138, scale = tall / ht;
    sheet.svg.style.width = w * scale + 'px';
    sheet.svg.style.height = tall + 'px';
    strip.style.height = tall + 'px';
    stripView = strip.clientWidth || window.innerWidth;
    // After the music there is room to scroll its last bar up to the left of the strip (the "tail").
    track.replaceChildren(sheet.svg, h('div', { class: 'tail', style: `flex:0 0 ${Math.round(stripView * .7)}px` }));
    stripMax = Math.max(0, w * scale + stripView * .7 - stripView);
    // Where each beat sits along the line of music, for smooth scrolling.
    const at = new Map();
    mine().forEach(n => { const g = sheet.notes.get(n.id); if (g) at.set(n.beat, Number(g.dataset.x) * scale); });
    points = [...at].sort((a, b) => a[0] - b[0]);
    stripX = 0; track.style.transform = 'translate3d(0,0,0)'; painted = '';
  }
  // dt: seconds since the last frame, so the strip glides the same way at 60, 90 or 120 frames a second.
  function moveStrip(dt) {
    if (!sheet || !points.length) return;
    let i = 0;
    while (i + 1 < points.length && points[i + 1][0] <= now) i++;
    const a = points[i], b = points[i + 1] || a;
    const part = b === a ? 0 : Math.max(0, Math.min(1, (now - a[0]) / (b[0] - a[0])));
    const target = Math.max(0, Math.min(stripMax, a[1] + (b[1] - a[1]) * part - stripView * .3));
    const next = stripX + (target - stripX) * (1 - Math.pow(.75, Math.min(dt, .1) * 60));
    if (Math.abs(next - stripX) > .02) { stripX = next; track.style.transform = `translate3d(${-stripX.toFixed(2)}px,0,0)`; }
    const current = mode === 'wait' ? (pending ? pending.beat : null) : Math.max(...mine().filter(n => n.beat <= now).map(n => n.beat), -99);
    const key = current + ':' + notes.map(n => n.state[0] || '-').join('') + ':' + running;
    if (key === painted) return;
    painted = key;
    mine().forEach(n => {
      const colour = n.state === 'good' ? '#1f9d6b' : n.state === 'held' ? '#d98a00' : running && n.beat === current ? '#2f62e8' : '';
      paintNote(sheet.notes.get(n.id), colour);
    });
  }

  // Fills a moving bar to a share from 0 to 1, only when it has visibly changed.
  function fill(bar, share) {
    const to = Math.max(0, Math.min(1, share)).toFixed(3), was = barAt.get(bar);
    if (was === to || (was !== undefined && Math.abs(to - was) < .002)) return;
    barAt.set(bar, to);
    bar.style.transform = `scaleX(${to})`;
  }

  function reset() {
    token++; running = false; paused = false; Sound.stop(); Listen.stopRecording(); Listen.stopMic();
    modeBtns.forEach(b => b.classList.toggle('on', b.dataset.id === mode));
    speedBtns.forEach(b => b.classList.toggle('on', Number(b.dataset.v) === speed));
    handBtns.forEach(b => b.classList.toggle('on', b.dataset.h === hands.join()));
    // Only the chosen hand falls, so that every lit key is one to play.
    notes = expectedNotes(piece, hands).map(n => ({ ...n, state: '', sounded: false }));
    mineList = null; litSig = ''; endBeat = Math.max(...notes.map(n => n.beat + n.dur));
    pedalOn = false; pedalTag.classList.remove('down'); pedalTag.hidden = !(mode === 'watch' && piece.pedal);
    const range = keyRange(expectedNotes(piece, ['R', 'L']).map(n => n.midi));
    kb = new Keyboard(kbHost, range[0], range[1], m => { Sound.note(m, .6); heard(m, Listen.now(), 'screen'); }, m => lifted(m, Listen.now(), false, 'screen'));
    holding = null; ignoreUntil = 0; sustains = []; partialAt = 0; holdBox.hidden = true;
    Listen.poly = needsChords(piece, hands);
    now = -piece.time[0]; take = []; slips = 0; unheard = 0; combo = 0; pending = null; reached = -99;
    loop = null; trouble = {}; deafUntil = 0; Listen.expect = []; calm(null);
    hearing.textContent = 'Mic off'; fill(meter, 0); fill(progress, 0); praise.textContent = '';
    aiBox.hidden = true; startBtn.disabled = false; listener.textContent = mode === 'watch' ? '' : listenerLine();
    // While listening the tablet is also working out the notes, so the picture is drawn a little less finely.
    water.maxDpr = mode === 'watch' ? 2.5 : 1.5;
    startBtn.textContent = '▶ Start';
    big.textContent = '';
    message.textContent = {
      watch: 'Watch the notes land and listen. Lit keys show what to press.',
      wait: rules().hold ? `${rules().label}: play each note and hold it for its length. The music waits for you.` : 'Play in your own time. The music follows you and waits only when you stop.',
      play: 'Keep up with the music. You get a score and a list of mistakes at the end.',
    }[mode];
    drawStrip();
  }

  async function startPause() {
    if (running) { setPaused(!paused); return; }
    if (now > -piece.time[0]) reset();
    const mineToken = ++token;
    if (mode !== 'watch' && !Listen.usingMidi()) {
      await openMic();
      // Started again, restarted or left while the microphone was opening. Whatever did that decides about the microphone.
      if (mineToken !== token) return;
      if (mode === 'play') Listen.startRecording();
    }
    if (mode !== 'watch') {
      if (!Listen.usingMidi() && Listen.stream && Ai.enabled() && Ai.state !== 'ready') {
        // Nothing is counted until the model is ready, so the music does not start before it is.
        startBtn.disabled = true; message.textContent = 'Getting the note recognition ready…';
        const ready = await smartReady();
        if (mineToken !== token) return;
        startBtn.disabled = false; message.textContent = '';
        if (!ready) { Listen.stopMic(); smartTrouble(); return; }
      }
      hearing.textContent = Listen.usingMidi() ? 'USB keyboard' : Listen.stream ? 'Listening…' : 'No microphone';
    }
    running = true; paused = false; previous = performance.now(); pausedFor = 0;
    startBtn.textContent = '❚❚ Pause';
    message.textContent = '';
  }

  // The note model cannot run: say why, and offer the ways on.
  function smartTrouble() {
    coach.hidden = true;
    aiBox.replaceChildren(h('b', {}, 'Smart note recognition is not running'), h('p', {}, Ai.note),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => { Ai.retry(); reset(); } }, 'Try again'),
        h('button', { onclick: () => { opts.ai = false; store.save(); reset(); } }, 'Use basic listening')));
    aiBox.hidden = false;
  }

  function setPaused(on) {
    if (on === paused) return;
    paused = on;
    if (on) {
      pausedAt = Listen.now(); Sound.stop();
      // A note being held is asked for again: the app does not watch the keys while paused.
      if (mode === 'wait' && holding) {
        const group = holding.notes;
        holding = null;
        group.forEach(n => { n.state = ''; n.sounded = false; });
        now = group[0].beat; reached = -99; calm(null);
      }
      sustains = [];
    } else {
      pausedFor += Listen.now() - pausedAt;
      stuckSince = Listen.now(); // the time spent paused is not time spent stuck
    }
    startBtn.textContent = on ? '▶ Continue' : '❚❚ Pause';
  }
  // The run is over: the microphone is switched off and the corner says so.
  function micOff() {
    Listen.stopMic();
    hearing.textContent = Listen.usingMidi() ? 'USB keyboard' : 'Mic off';
    fill(meter, 0);
    lineAt = 0;
  }

  function tick(time) {
    frame = requestAnimationFrame(tick);
    const dt = Math.max(0, Math.min(1, (time - previous) / 1000));
    // Say what is listening, about twice a second, and stop the music if the model has stopped.
    if (mode !== 'watch' && time - lineAt > 500) {
      lineAt = time;
      const line = listenerLine();
      if (listener.textContent !== line) listener.textContent = line;
      if (running && !paused && Listen.stream && !Listen.usingMidi() && Ai.enabled() && Ai.state === 'failed') { setPaused(true); smartTrouble(); }
    }
    if (opts.fps && time - previous < 3000) fpsWorst = Math.max(fpsWorst, time - previous);
    previous = time;
    // If the strip's width has changed (the tablet was turned), draw it again.
    if (++tickCount % 60 === 0 && opts.strip && strip.clientWidth && Math.abs(strip.clientWidth - stripView) > 2) drawStrip();
    if (opts.fps) {
      if (time - fpsAt >= 500) {
        fpsWorsts.push(fpsWorst); if (fpsWorsts.length > 6) fpsWorsts.shift();
        const model = mode === 'watch' || !Listen.ai ? '' : Listen.ai.live() ? ` · AI ${Ai.speed()} ms (${Ai.backend === 'processor' ? 'processor' : 'graphics ' + Ai.graphics()})` : ' · AI not in use';
        fpsTag.textContent = `${Math.round(fpsFrames * 1000 / (time - fpsAt))} frames a second · longest gap ${Math.round(Math.max(...fpsWorsts))} ms${model}`;
        fpsFrames = 0; fpsAt = time; fpsWorst = 0;
      }
    }
    if (running && !paused) advance(dt);
    if (running && !paused && mode === 'wait') watchForTrouble();
    // Tell the listener which notes to look out for.
    Listen.expect = !running || mode === 'watch' ? []
      : mode === 'wait' ? (pending ? dueAt(pending.beat).map(n => n.midi) : [])
      : mine().filter(n => Math.abs(n.beat - now) < .7).map(n => n.midi);
    // Of those, the ones due next.
    const close = mine().filter(n => waiting(n) && Listen.expect.includes(n.midi) && n.beat >= now - .7);
    Listen.first = close.length ? close.filter(n => n.beat === close[0].beat).map(n => n.midi) : [];
    Listen.ringing = mine().filter(n => n.beat <= now + .1 && n.beat + n.dur > now - 1.5 && n.state !== '').map(n => n.midi);
    // A chord needs all its notes together.
    if (partialAt && Listen.now() - partialAt > 1.2) {
      partialAt = 0;
      mine().filter(n => n.state === 'held' && !(holding && holding.notes.includes(n))).forEach(n => { n.state = ''; });
      message.textContent = 'Not every note was heard. Press all the keys together.';
    }
    // Light the keys that are due.
    const lit = new Map();
    const helping = helpLevel && pending ? dueAt(pending.beat).map(n => n.midi) : [];
    notes.forEach(n => { if (waiting(n) && n.beat <= now + .02 && n.beat + n.dur * .92 > now && running && !helping.includes(n.midi)) lit.set(n.midi, n.hand); });
    // Only touch the keys when something about them has changed.
    const sig = [...lit].join() + '|' + helping.join() + '|' + (helpLevel > 0 ? lastWrong : '');
    if (sig !== litSig) {
      litSig = sig;
      kb.keys.forEach((k, m) => {
        k.classList.toggle('litR', lit.get(m) === 'R'); k.classList.toggle('litL', lit.get(m) === 'L');
        k.classList.toggle('help', helping.includes(m)); k.classList.toggle('oops', helpLevel > 0 && m === lastWrong);
      });
    }
    // While listening, a 90 Hz screen is drawn every other frame: still smooth to read, and half the work, which leaves more
    // of the tablet for hearing the notes.
    if (mode === 'watch' || time - drawnAt >= 15) {
      paintHold();
      water.playing = running && !paused;
      water.draw(kb, notes, now, time);
      moveStrip(Math.min(.1, (time - drawnAt) / 1000));
      drawnAt = time; fpsFrames++;
    }
    if (pedalTag.hidden === false) {
      const down = running && !paused && pedalDownAt(now);
      if (down !== pedalOn) { pedalOn = down; pedalTag.classList.toggle('down', down); }
    }
    fill(progress, now / endBeat);
  }
  // Whether the demonstration's sustain pedal is down at this beat.
  function pedalDownAt(beat) {
    let down = false;
    for (const e of piece.pedal) { if (e.beat > beat) break; down = e.down; }
    return down;
  }

  function advance(dt) {
    let step = dt / spb();
    if (mode === 'wait') {
      pending = nextNote();
      // A player who is a little ahead of the music pulls it along with them, by speeding it up rather than jumping.
      if (reached > now) step += (reached - now) * Math.min(1, dt * 4);
    }
    now += step;
    big.textContent = now < 0 && reached < -50 ? Math.floor(now + piece.time[0]) + 1 : '';
    if (mode === 'wait') {
      if (holding && Listen.now() - holding.start >= holding.need) held();
      if (pending && now >= pending.beat) {
        // The app hears of a note a moment after it is struck. So the music runs on a little past the keys before it
        // stops, and a note played on time does not make the falling notes stand still.
        now = Math.min(now, pending.beat + graceBeats());
        if (stuckBeat !== pending.beat) calm(pending.beat);
        if (holding) stuckSince = Listen.now();
        // Only prompt once the player has actually paused here.
        if (!helpLevel && !holding && Listen.now() - stuckSince > 1.2 && !message.textContent) {
          message.textContent = 'Play ' + dueAt(pending.beat).map(n => sayName(n.midi) + (n.finger ? ` (finger ${n.finger})` : '')).join(' and ');
        }
      } else stuckSince = Listen.now();
    }
    for (const n of notes) {
      if (n.sounded || n.beat > now) continue;
      n.sounded = true;
      // The app plays the notes only when watching, so that the microphone hears just you.
      if (mode !== 'watch') continue;
      const held = Math.max(.15, n.dur * spb() * .9);
      Sound.note(n.midi, held, 0, Sound.ringFor(piece.pedal, n.beat + held / spb(), spb()));
      water.flash(n.midi, n.hand === 'R' ? '#ff9a3c' : '#2fb8ff');
    }
    const last = mine().reduce((a, n) => (n.beat >= a.beat ? n : a));
    const done = mode === 'wait' ? mine().every(n => n.state === 'good') && now >= last.beat + Math.min(1, last.dur) && !holding
      : now >= last.beat + last.dur + (mode === 'play' ? 1 : 0);
    if (done) finish();
  }

  // How far past the wanted note the music may run: WAIT_GRACE seconds, but never so far that a short note has gone.
  function graceBeats() {
    const due = dueAt(pending.beat);
    return due.length ? Math.min(WAIT_GRACE / spb(), .6 * Math.min(...due.map(n => n.dur))) : 0;
  }

  // Forgets the trouble with the last note, ready for the next one.
  function calm(beat) { stuckBeat = beat; stuckSince = Listen.now(); wrongHere = 0; helpLevel = 0; lastWrong = null; coach.hidden = true; coach.replaceChildren(); }
  function watchForTrouble() {
    if (!opts.helpAfter || !pending || holding || now < pending.beat) return;
    const waited = Listen.now() - stuckSince;
    const level = waited > opts.helpAfter * 2.2 || wrongHere >= 5 ? 2 : waited > opts.helpAfter || wrongHere >= 3 ? 1 : 0;
    if (level > helpLevel) {
      helpLevel = level; trouble[pending.bar] = (trouble[pending.bar] || 0) + 1;
      message.textContent = ''; showCoach();
      if (opts.helpSound) hearNote();
    }
  }
  // Plays the wanted note, without letting the microphone count it as the player.
  function hearNote() {
    if (!pending || !dueAt(pending.beat).length) return;
    deafUntil = Listen.now() + 1.2;
    dueAt(pending.beat).forEach(n => Sound.note(n.midi, .7));
  }
  const nearest = (list, m) => list.reduce((a, n) => (Math.abs(n.midi - m) < Math.abs(a.midi - m) ? n : a));
  function showCoach() {
    const n = pending && dueAt(pending.beat)[0];
    if (!n) return;
    const parts = [
      h('b', {}, helpLevel > 1 ? 'Let’s take it step by step' : 'Need a hand?'),
      dueAt(pending.beat).length > 1 ? h('p', {}, `Press these together: ${dueAt(pending.beat).map(x => sayName(x.midi)).join(', ')}.`) : null,
      ...dueAt(pending.beat).slice(0, 3).map(x => h('p', {}, `${sayName(x.midi)}: ${whereIs(x.midi)}` + (x.finger ? ` Use finger ${x.finger} (the thumb is 1).` : ''))),
      lastWrong !== null ? h('p', { class: 'warn' }, `You played ${sayName(lastWrong)}. ${howToFix(nearest(dueAt(pending.beat), lastWrong).midi, lastWrong)}`) : null,
      helpLevel > 1 ? h('p', { class: 'hint' }, 'The flashing key on screen is the one. Find it on your piano, then press it once, firmly. If it still is not heard, raise the microphone sensitivity in Settings.') : null,
      h('div', { class: 'row' },
        h('button', { onclick: hearNote }, '▶ Hear it'),
        !loop ? h('button', { class: trouble[n.bar] > 1 || helpLevel > 1 ? 'primary' : '', onclick: () => startLoop(n.bar) }, 'Practise this bar') : null,
        rules().skip ? h('button', { onclick: skip }, 'Skip note') : null),
    ];
    coach.replaceChildren(...parts.filter(Boolean));
    // The box goes on the other side of the screen from the wanted keys, so that it never covers the note to be played.
    const middle = dueAt(pending.beat).reduce((sum, x) => { const k = kb.keys.get(x.midi); return sum + (k ? parseFloat(k.style.left) + parseFloat(k.style.width) / 2 : 50); }, 0) / dueAt(pending.beat).length;
    coach.classList.toggle('onleft', middle > 50);
    coach.hidden = false;
  }
  function skip() {
    if (!pending) return;
    dueAt(pending.beat).forEach(n => { n.state = 'good'; });
    reached = pending.beat;
    calm(null); message.textContent = ''; checkLoop();
  }
  // Repeats one bar, more slowly, until it has been played cleanly twice.
  function startLoop(bar) {
    loop = { bar, clean: 0, slips: 0 };
    if (speed > .5) { speed = .5; speedBtns.forEach(b => b.classList.toggle('on', Number(b.dataset.v) === speed)); }
    rewind();
    message.textContent = `Repeating ${barLabel(piece, bar)} slowly. After two clean runs we carry on.`;
  }
  function rewind() {
    const inBar = notes.filter(n => n.bar === loop.bar);
    const from = Math.min(...inBar.map(n => n.beat));
    // The notes before the bar count as done. Otherwise, coming straight from the results, the music would go back to the
    // first note of the piece and wait there.
    notes.forEach(n => { if (n.beat < from) { n.state = 'good'; n.sounded = true; } });
    inBar.forEach(n => { n.state = ''; n.sounded = false; });
    now = from - 1.5; pending = null; reached = -99; painted = ''; holding = null; sustains = []; partialAt = 0; calm(null);
  }
  function checkLoop() {
    if (!loop || mine().some(n => n.bar === loop.bar && n.state !== 'good')) return;
    loop.clean = loop.slips ? 0 : loop.clean + 1;
    loop.slips = 0;
    if (loop.clean >= 2) { loop = null; message.textContent = 'Well done, you have that bar. Carrying on.'; return; }
    const done = loop.clean;
    rewind();
    message.textContent = done ? 'Clean! Once more.' : 'Once more, nice and slow.';
  }

  // ---- holding notes for their length
  function paintHold() {
    holdBox.hidden = !holding || !running;
    if (holdBox.hidden) return;
    fill(holdFill, (Listen.now() - holding.start) / holding.need);
  }
  function held() {
    const done = holding;
    holding = null;
    done.notes.forEach(n => { n.state = 'good'; });
    // Notes written longer than the shortest in the group must go on sounding.
    const shortest = Math.min(...done.notes.map(n => n.dur));
    done.notes.filter(n => n.dur > shortest).forEach(n => sustains.push({ n, start: done.start, need: rules().hold * n.dur * spb() }));
    water.burst(kb, done.notes[0].midi, '#4fffa8', 16);
    if (done.need >= .6) cheer('Full note ✓' + (combo > 2 ? `  ×${combo}` : ''), '#4fffa8');
    checkLoop();
  }
  // The note was not held long enough, or the next one came too soon: play it again.
  function again(word, text) {
    const bad = holding;
    holding = null; sustains = []; combo = 0; slips++; if (loop) loop.slips++;
    bad.notes.forEach(n => { n.state = ''; n.sounded = false; });
    ignoreUntil = Listen.now() + .35;
    cheer(word, '#ffd166');
    if (rules().restartBar && !loop) restartBar(bad.notes[0].bar);
    else { now = bad.notes[0].beat; reached = -99; calm(null); }
    message.textContent = text;
  }
  function restartBar(bar) {
    const inBar = notes.filter(n => n.bar === bar);
    notes.filter(n => n.beat >= Math.min(...inBar.map(x => x.beat))).forEach(n => { n.state = ''; n.sounded = false; });
    now = Math.min(...inBar.map(n => n.beat)) - 1; pending = null; reached = -99; painted = ''; holding = null; sustains = []; partialAt = 0; calm(null);
  }
  function lifted(m, t, cut, source, sure) {
    // A note that only faded into the room noise may still be held: the microphone cannot tell, so it is not held against the player.
    if (source === 'mic' && sure === false && !cut) return;
    if (mode === 'play') {
      const n = [...take].reverse().find(x => x.end === undefined && (x.midi - m) % 12 === 0);
      if (n) n.end = t - pausedFor;
      return;
    }
    if (!running || paused) return;
    const long = sustains.findIndex(s => s.n.midi === m);
    if (long >= 0) {
      const s = sustains.splice(long, 1)[0];
      if (t - s.start < s.need - .2) {
        slips++; combo = 0; if (loop) loop.slips++;
        cheer('Hold the long note!', '#ffd166');
        message.textContent = `Keep ${sayName(m)} down for ${beatsText(s.n.dur)}.`;
        if (rules().restartBar && !loop) restartBar(s.n.bar);
      }
    }
    if (!holding) return;
    if (!holding.notes.some(n => n.midi === m || (source === 'mic' && (n.midi - m) % 12 === 0))) return;
    if (t - holding.start >= holding.need - .15) { held(); return; }
    const n = holding.notes[0];
    again(cut ? 'Too quick!' : 'Too short!', `Hold ${sayName(n.midi)} for ${beatsText(n.dur)}${cut ? ' before the next note' : ''}. Play it again.`);
  }

  async function finish() {
    running = false; startBtn.textContent = '▶ Again';
    if (mode === 'watch') { message.textContent = 'Your turn: tap “2 Wait for me” and play it.'; return; }
    if (mode === 'wait') {
      micOff();
      logPractice();
      const notes_ = unheard ? ` ${unheard} note${unheard === 1 ? ' was' : 's were'} passed over.` : '';
      message.textContent = (slips ? `Finished with ${slips} mistake${slips === 1 ? '' : 's'}.` : 'Finished with no mistakes.') + notes_ + (slips || unheard ? ' Go again, then try “3 Play along”.' : ' Now try “3 Play along”.');
      return;
    }
    const mineToken = token;
    const url = await Listen.stopRecording();
    if (mineToken !== token) return;
    micOff();
    if (!take.length) { message.textContent = 'No notes were heard. Raise the microphone sensitivity in Settings.'; return; }
    practice(piece, hands, { take, audioUrl: url, speed });
  }

  let praiseTimer = 0;
  function cheer(text, colour) {
    praise.textContent = text; praise.style.color = colour;
    praise.classList.remove('pop'); void praise.offsetWidth; praise.classList.add('pop');
    clearTimeout(praiseTimer); praiseTimer = setTimeout(() => { praise.textContent = ''; }, 900);
  }
  function hit(n, word) {
    n.state = 'good'; combo++;
    water.burst(kb, n.midi, '#4fffa8', 30); water.flash(n.midi, '#4fffa8');
    cheer(word + (combo > 2 ? `  ×${combo}` : ''), '#4fffa8');
  }

  function heard(m, t, source) {
    // Ignore the app's own demonstration notes coming back through the microphone.
    if (source === 'mic' && Math.min(t, Listen.now()) < deafUntil) return; // t is when the key was struck, which may be earlier than now
    // The microphone sometimes picks the octave above or below, so the right note name can count.
    const same = n => n.midi === m || (source === 'mic' && opts.octave && (n.midi - m) % 12 === 0);
    hearing.textContent = 'Heard ' + sayName(m);
    const key = kb.keys.get(m);
    if (key) { key.classList.add('down'); setTimeout(() => key.classList.remove('down'), 200); }
    if (!running || paused) return;
    if (mode === 'wait') {
      pending = nextNote();
      if (!pending || Listen.now() < ignoreUntil) return;
      const rule = rules();
      if (holding) {
        // Still holding the note before.
        if (Listen.now() - holding.start >= holding.need - .15) held();
        else if (!holding.notes.some(same)) { again('Too quick!', `Let ${sayName(holding.notes[0].midi)} last ${beatsText(holding.notes[0].dur)} first.`); return; }
        else return;
        pending = nextNote();
        if (!pending) return;
      }
      if (stuckBeat !== pending.beat) calm(pending.beat);
      const due = dueAt(pending.beat);
      let match = due.find(same);
      if (match && rule.hold) {
        // How far ahead of the music a note may be played.
        const before = mine().filter(n => n.beat < pending.beat).pop();
        const early = before ? (1 - rule.hold) * before.dur + .35 : 1.5;
        if (pending.beat - now > early) { combo = 0; cheer('Too quick!', '#ffd166'); message.textContent = 'Wait for the note to reach the keys.'; return; }
        match.state = 'held'; combo++;
        lastHit = { midi: m, at: t };
        reached = Math.max(reached, match.beat);
        water.flash(m, '#4fffa8');
        partialAt = dueAt(match.beat).length ? partialAt || Listen.now() : 0;
        if (!dueAt(match.beat).length) {
          const group = mine().filter(n => n.beat === match.beat);
          holding = { notes: group, start: t, need: rule.hold * Math.min(...group.map(n => n.dur)) * spb() };
          holdText.textContent = `Hold for ${beatsText(Math.min(...group.map(n => n.dur)))}`;
          calm(null); message.textContent = '';
          if (holding.need < .18) held(); else cheer('Great, hold it', '#4fffa8');
        }
        return;
      }
      if (!match && rule.skip && !loop) {
        // Playing the note after the wanted one means the wanted one was played but not caught: carry on.
        const after = mine().find(n => n.state !== 'good' && n.beat > pending.beat);
        const repeat = m === lastHit.midi && t - lastHit.at < .6;
        if (after && !repeat && same(after)) {
          due.forEach(n => { n.state = 'good'; unheard++; });
          combo = 0; match = after;
        }
      }
      if (match) {
        hit(match, 'Great');
        lastHit = { midi: m, at: t };
        reached = Math.max(reached, match.beat);
        if (!dueAt(match.beat).length) { calm(null); message.textContent = ''; }
        checkLoop();
      } else if (!(m === lastHit.midi && t - lastHit.at < .6) && !mine().some(n => n.beat === pending.beat && same(n))) {
        slips++; wrongHere++; combo = 0; lastWrong = m; if (loop) loop.slips++;
        water.flash(m, '#ff3b3b'); cheer('Not that one', '#ff7b7b');
        if (rule.restartBar && !loop) restartBar(due[0].bar);
        else if (helpLevel) showCoach();
        message.textContent = `${sayName(m)} heard. ${howToFix(nearest(due, m).midi, m)}`;
      }
    } else if (mode === 'play') {
      const at = now - Math.max(0, Listen.now() - t) / spb();
      const match = mine().find(n => same(n) && n.state !== 'good' && Math.abs(n.beat - at) < .8);
      // Time spent paused is left out, so that a pause is not reported as a late note.
      take.push({ midi: match ? match.midi : m, t: t - pausedFor, source });
      if (match) {
        const off = at - match.beat;
        hit(match, Math.abs(off) < .25 ? 'Perfect' : off < 0 ? 'Good, a bit early' : 'Good, a bit late');
      } else { combo = 0; water.flash(m, '#ff3b3b'); }
    }
  }

  Listen.onNote = heard;
  Listen.onRelease = lifted;
  // The loudness bar is read by eye, so about 15 changes a second are plenty (the sound is read about 60 times a second).
  let meterAt = 0;
  Listen.onLevel = rms => { const t = performance.now(); if (t - meterAt > 66) { meterAt = t; fill(meter, Math.sqrt(rms) * 2.2); } };
  reset();
  // Arriving from a marked take: go straight to repeating the bar with the mistake.
  if (startBar !== undefined) { mode = 'wait'; reset(); startPause().then(() => { if (running) startLoop(startBar); }); }
  frame = requestAnimationFrame(tick);
  screen = {
    leave() { token++; running = false; cancelAnimationFrame(frame); Listen.expect = []; Sound.stop(); Listen.stopRecording(); Listen.stopMic(); },
    pause() { if (running) setPaused(true); Sound.stop(); },
    back: home,
  };
  window.fallDebug = () => ({ holding: !!holding, helpLevel, speed, loop: loop && loop.clean, now, running, paused, mode, slips, unheard, take: take.length, good: notes.filter(n => n.state === 'good').length, total: mine().length });
}
