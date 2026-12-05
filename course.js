'use strict';
// How strict the app is, and the step-by-step course.

// hold: the share of a note's written length it must last. rhythm: how far out, in beats, still counts as on time.
// fast: how far above the target speed counts as too fast.
const RULES = {
  relaxed: { label: 'Relaxed', hold: 0, rhythm: .6, fast: Infinity, pass: 70, restartBar: false, skip: true,
    about: 'Only the right notes matter. The music follows you, and a note that is not caught can be passed over.' },
  normal: { label: 'Normal', hold: .65, rhythm: .4, fast: 1.2, pass: 80, restartBar: false, skip: false,
    about: 'Each note must last most of its length. No skipping and no rushing. Pass mark 80%.' },
  strict: { label: 'Strict', hold: .85, rhythm: .25, fast: 1.1, pass: 90, restartBar: true, skip: false,
    about: 'Nearly the full length of every note. A mistake sends you back to the start of the bar. Pass mark 90%.' },
};
const rules = () => RULES[store.data.opts.strict] || RULES.normal;
const beatsText = n => n === 1 ? '1 beat' : n === .5 ? 'half a beat' : `${+n.toFixed(2)} beats`;

const COURSE = [
  { title: 'First notes', teach: 'Sit tall with relaxed, curved fingers. Fingers are numbered 1 (thumb) to 5. Middle C is just left of the pair of black keys in the middle. Count 1, 2, 3, 4 aloud: a plain note lasts one beat, a hollow note two.',
    steps: [['five', 'R'], ['buns', 'R'], ['mary', 'R']] },
  { title: 'Meet the left hand', teach: 'The left little finger is 5 and goes on the C below middle C. A whole note, hollow with no stem, lasts all four beats of the bar.',
    steps: [['lefty', 'L'], ['buns', 'L'], ['mary', 'L']] },
  { title: 'Reading and rhythm', teach: 'A dot after a note makes it half as long again. Keep your eyes on the music and let your fingers find the keys by feel.',
    steps: [['lune', 'R'], ['lune', 'L'], ['ode', 'R'], ['ode', 'L']] },
  { title: 'Moving the hand', teach: 'These tunes reach beyond five keys. Stretch or shift smoothly, a little before you need to. Two quick notes share one beat.',
    steps: [['twinkle', 'R'], ['twinkle', 'L'], ['jacques', 'R'], ['london', 'R'], ['jingle', 'R'], ['macdonald', 'R']] },
  { title: 'Scales and technique', teach: 'Scales train even fingers. Pass the thumb under without twisting the wrist, and make every note the same length and loudness. Play slowly until it is perfectly even.',
    steps: [['scale', 'R'], ['cscaleL', 'L'], ['gscale', 'R'], ['fscale', 'R'], ['ascale', 'R'], ['arpeggio', 'R']] },
  { title: 'Chords', teach: 'A chord is several keys pressed together. Shape your hand first, then drop it onto the keys so every note sounds at the same moment. Keep the pedal up while the app listens.',
    steps: [['pairs', 'R'], ['triads', 'R'], ['lhchords', 'L']] },
  { title: 'Hands together', teach: 'Learn each hand alone, then join them at half speed. Notice which notes are struck together, and keep holding the long note while the other hand moves.',
    steps: [['buns', 'B'], ['mary', 'B'], ['lune', 'B'], ['ode', 'B'], ['odechords', 'B']] },
  { title: 'Longer pieces', teach: 'Learn a piece in small parts. Fix the hardest bar first, slowly, then join it to the bars around it.',
    steps: [['saints', 'R'], ['birthday', 'R'], ['minuet', 'R']] },
  { title: 'Classical repertoire', teach: 'Listen for the shape of each phrase. Black keys are sharps (one key up) and flats (one key down). Lift cleanly: do not use the pedal while the app is listening.',
    steps: [['prelude', 'R'], ['furelise', 'R']] },
];

const stepKey = (id, hand) => `${id}:${hand}`;
// A lesson's hand is R, L or B for both.
const handList = hand => hand === 'B' ? ['R', 'L'] : [hand];
const HAND_NAME = { R: 'right hand', L: 'left hand', B: 'both hands' };
const stepPassed = ([id, hand]) => (store.data.passed[stepKey(id, hand)] || 0) >= rules().pass;
const unitDone = u => u.steps.every(stepPassed);
// The first lesson not yet passed, or null when the course is finished.
function nextStep() {
  for (const unit of COURSE) for (const step of unit.steps) if (!stepPassed(step)) return { unit, step };
  return null;
}

function course() {
  show('Piano course', home);
  const next = nextStep();
  const wrap = h('div', { class: 'scroll' });
  wrap.append(h('div', { class: 'intro wide' }, h('p', {}, `Each lesson goes: 1 Watch, 2 Wait for me, 3 Play along. Score ${rules().pass}% in Play along (or Record) to pass it and move on.`)));
  let open = true;
  COURSE.forEach((unit, i) => {
    const done = unit.steps.filter(stepPassed).length;
    wrap.append(h('h2', {}, `Stage ${i + 1}: ${unit.title}  (${done} of ${unit.steps.length})`));
    if (open) wrap.append(h('div', { class: 'intro wide teach' }, unit.teach));
    const grid = h('div', { class: 'grid' });
    unit.steps.forEach(step => {
      const [id, hand] = step, p = PIECES.find(x => x.id === id), score = store.data.passed[stepKey(id, hand)];
      const isNext = next && next.step === step;
      grid.append(h('button', { class: 'card' + (isNext ? ' next' : ''), disabled: !open, onclick: () => falling(p, handList(hand)) },
        h('b', {}, p.title), h('small', {}, HAND_NAME[hand]),
        h('span', { class: 'stars' }, stepPassed(step) ? `✓ passed ${score}%` : !open ? 'Locked: finish the stage before' : score ? `best ${score}%` : isNext ? 'Next lesson' : 'Not passed yet')));
    });
    wrap.append(grid);
    // A stage opens when the one before it is complete.
    open = open && unitDone(unit);
  });
  main.append(wrap);
  const card = wrap.querySelector('.card.next');
  if (card) card.scrollIntoView({ block: 'center' });
}
