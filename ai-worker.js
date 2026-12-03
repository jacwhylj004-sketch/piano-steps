'use strict';
// Runs a note model for the page, on a thread of its own: Spotify's Basic Pitch (Apache 2.0, see vendor\basic-pitch-LICENSE.txt),
// run with TensorFlow.js. It must not share the page's thread (as it did until version 1.7, in a hidden frame): the falling notes
// cannot be drawn while that thread is busy, and one look at the sound can take a good part of a second on a tablet.
// The page sends 43844 samples (2 s at 22050 Hz); the reply holds, for 172 frames of about 11.6 ms and the 88 piano keys
// (A0 up), how likely a key was just struck (on) and how likely it is sounding (fr).
const SAMPLES = 43844;
let model = null;

(async () => {
  try {
    const t0 = performance.now();
    importScripts('vendor/tf.min.js');
    try { await tf.setBackend('webgl'); await tf.ready(); } catch (e) { await tf.setBackend('cpu'); await tf.ready(); }
    // The screen is drawn by the same graphics chip. Handing the work over a step at a time, not all at once, lets frames
    // be drawn in between.
    if (tf.getBackend() === 'webgl') tf.env().set('WEBGL_FLUSH_THRESHOLD', 1);
    model = await tf.loadGraphModel('vendor/pitch-model.json');
    // The first run builds the graphics programs, which takes a while: do it now, with silence.
    const x = tf.zeros([1, SAMPLES, 1]), out = model.execute(x, ['Identity_1', 'Identity_2']);
    await Promise.all(out.map(o => o.data()));
    tf.dispose([x, ...out]);
    postMessage({ type: 'ready', backend: tf.getBackend(), ms: Math.round(performance.now() - t0) });
  } catch (e) {
    postMessage({ type: 'error', message: String(e && e.message || e) });
  }
})();

onmessage = async e => {
  const d = e.data;
  if (!d || d.type !== 'run' || !model) return;
  const t0 = performance.now();
  try {
    const x = tf.tensor(new Float32Array(d.buf), [1, SAMPLES, 1]);
    const [fr, on] = model.execute(x, ['Identity_1', 'Identity_2']);
    const [f, o] = await Promise.all([fr.data(), on.data()]);
    tf.dispose([x, fr, on]);
    postMessage({ type: 'done', id: d.id, ms: Math.round(performance.now() - t0), fr: f, on: o });
  } catch (err) {
    postMessage({ type: 'error', id: d.id, message: String(err && err.message || err) });
  }
};
