'use strict';
// "Learn my piano": the player plays each note once and the sound of it (its spectrum) is kept. The chord check in poly.js
// then explains what it hears as a sum of these recorded notes, which is far more exact than a general piano model,
// especially for notes close together. The recordings stay on the tablet (store.data.piano).
const Learn = {
  // Puts the saved notes into effect for the sample rate the microphone is running at.
  apply(rate) {
    const p = store.data.piano;
    if (p && p.rate === rate) useLearnedTemplates(rate, p.from, p.notes);
    else useLearnedTemplates(0, 0, {});
  },
  count: () => (store.data.piano ? Object.keys(store.data.piano.notes).length : 0),
  forget() { delete store.data.piano; store.save(); useLearnedTemplates(0, 0, {}); },
  // The notes of the user's own songs, lowest first.
  songNotes() {
    const set = new Set();
    for (const p of PIECES) if (p.mine && !p.lesson) for (const hand of ['R', 'L']) (p.parts[hand] || []).forEach(bar => bar.events.forEach(e => e.notes.forEach(n => set.add(n.midi))));
    return [...set].sort((a, b) => a - b);
  },
  // notes: { midi: Float32Array template }. Kept with the notes learned before, if the sample rate is the same.
  save(rate, notes) {
    const old = store.data.piano && store.data.piano.rate === rate ? store.data.piano.notes : {};
    const next = { ...old };
    for (const [m, t] of Object.entries(notes)) next[m] = Array.from(t, v => +v.toFixed(4));
    store.data.piano = { rate, from: templateBand(rate).from, notes: next };
    store.save();
    this.apply(rate);
  },
  // The average of several looks at the same held note, as one template.
  average(samples, rate) {
    const t = recordTemplate(samples[0], rate);
    for (let k = 1; k < samples.length; k++) { const u = recordTemplate(samples[k], rate); for (let i = 0; i < t.length; i++) t[i] += u[i]; }
    return normalised(t);
  },
  // Does what was heard look like this note? Its lowest strong partials should be there.
  looksLike(samples, rate, midi) {
    const found = peaksOf(spectrum(samples), rate);
    return strength(found, midi, 0) >= (found.top || 1) * .12;
  },
};

function learnPiano(back = settings) {
  show('Learn my piano', () => back());
  const sets = { songs: Learn.songNotes(), keys: Array.from({ length: 61 }, (_, i) => 36 + i) };
  const say = h('p', { class: 'status' }, '');
  const big = h('div', { class: 'heard' }, '–');
  const bar = h('i');
  const count = h('small', {}, '');
  const kbHost = h('div', { class: 'kbwrap' });
  let list = [], at = 0, rate = 0, kb = null, alive = true;
  const got = {};
  // Listening state: waiting for a key strike, then collecting four looks at the held note.
  let onset = -1, prev = 0, floor = .01, grabs = [], lastGrab = 0, quietUntil = 0;

  main.append(h('div', { class: 'scroll' }, h('div', { class: 'intro' },
    h('p', {}, 'The basic listening hears the notes of a piece much more exactly when it knows what each key of your own piano sounds like.'),
    Ai.enabled() ? h('p', { class: 'warn' }, 'Smart note recognition is on. It does not use these recordings, so there is no need to make them.') : null,
    h('p', {}, 'It shows a key. Play that key once, firmly, and let it ring for a second. Nothing is sent anywhere. The notes in your songs take about a minute.'),
    h('p', {}, Learn.count() ? `Already learned: ${Learn.count()} notes.` : 'Nothing learned yet.'),
    h('div', { class: 'row' },
      h('button', { class: 'primary', onclick: () => begin(sets.songs) }, `Learn the notes in My songs (${sets.songs.length})`),
      h('button', { onclick: () => begin(sets.keys) }, 'Learn C2 to C7 (61 notes)'),
      Learn.count() ? h('button', { onclick: () => { Learn.forget(); learnPiano(back); } }, 'Forget what was learned') : null))));

  async function begin(notes) {
    list = notes; at = 0;
    main.replaceChildren(h('div', { class: 'scroll' }, h('div', { class: 'intro' }, big, h('div', { class: 'level' }, bar), say, count,
      h('div', { class: 'row' }, h('button', { onclick: () => next() }, 'Skip this key'), h('button', { onclick: finish }, 'Finish now')))), kbHost);
    const ok = await openMic();
    if (!ok || !alive) { if (alive) learnPiano(back); return; }
    kb = new Keyboard(kbHost, ...keyRange(list), () => {});
    paint();
    Listen.onFrame = frame;
  }
  function paint() {
    kb.clear();
    if (at >= list.length) return finish();
    kb.mark(list[at], 'want');
    big.textContent = sayName(list[at]);
    count.textContent = `Key ${at + 1} of ${list.length}`;
    say.textContent = 'Play this key once, firmly, and let it ring.';
  }
  function next() { onset = -1; grabs = []; at++; paint(); }
  function finish() {
    Listen.onFrame = null; Listen.stopMic();
    const n = Object.keys(got).length;
    if (n) Learn.save(rate, got);
    main.replaceChildren(h('div', { class: 'scroll' }, h('div', { class: 'intro' },
      h('p', {}, n ? `Done. ${n} notes learned. The app will use them whenever it listens.` : 'No notes were learned.'),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => back() }, 'Back to settings')))));
    kb = null;
  }
  function frame(rms, buf, sampleRate, t) {
    rate = sampleRate;
    bar.style.width = Math.min(100, Math.sqrt(rms) * 220) + '%';
    if (!kb || at >= list.length) return;
    if (t < quietUntil) { prev = rms; return; }
    if (onset < 0) {
      floor = Math.min(floor * 1.002 + 1e-7, Math.max(rms, .0005));
      if (rms > Math.max(.012, floor * 5) && rms > prev * 1.25) { onset = t; grabs = []; say.textContent = 'Heard it. Keep the key down…'; }
    } else if (t - onset > 1.6) {
      onset = -1; say.textContent = 'That faded too soon. Play it again and let it ring.';
    } else if (t - onset >= .3 && t - lastGrab >= .07) {
      grabs.push(Float32Array.from(buf)); lastGrab = t;
      if (grabs.length === 4) {
        const midi = list[at];
        if (Learn.looksLike(grabs[0], rate, midi)) { got[midi] = Learn.average(grabs, rate); quietUntil = t + .8; next(); }
        else { onset = -1; grabs = []; quietUntil = t + .8; say.textContent = `That did not sound like ${sayName(midi)}. Play it again.`; }
      }
    }
    prev = rms;
  }
  screen = { leave() { alive = false; Listen.onFrame = null; Listen.stopMic(); if (Object.keys(got).length) Learn.save(rate, got); }, back };
}
