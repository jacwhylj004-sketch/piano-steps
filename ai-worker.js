'use strict';
// Runs a note model for the page, on a thread of its own: Spotify's Basic Pitch (Apache 2.0, see vendor\basic-pitch-LICENSE.txt),
// run with TensorFlow.js. It must not share the page's thread (as it did until version 1.7, in a hidden frame): the falling notes
// cannot be drawn while that thread is busy.
// The work is shared between the tablet's two kinds of processor (see cqt.js): the fixed first stage of the model runs on the
// ordinary processor, and only the neural network runs on the graphics chip, on the newest second or so of sound. Run whole,
// as until version 1.7.3, the model was too heavy for a mid-range tablet.
// The page sends 43844 samples (2 s at 22050 Hz); the reply holds, for 172 frames of about 11.6 ms and the 88 piano keys
// (A0 up), how likely a key was just struck (on) and how likely it is sounding (fr). Only the frames from "first" on are
// worked out; the ones before are left at zero.
const SAMPLES = 43844, FRAMES = 172, KEYS = 88;
// The network is given this many of the newest frames (1.1 s). The first few of them are less certain, having nothing before
// them, and are not used.
const LOOK = 96, EDGE = 4;
let net = null, features = null;

// Runs the network on the output of the first stage; resolves [sounding, struck] as arrays of LOOK x 88.
async function network(f) {
  const x = tf.tensor(f, [1, LOOK, CQT_BINS]);
  const out = net.execute({ [CQT_FEED]: x }, ['Identity_1', 'Identity_2']);
  const data = await Promise.all(out.map(o => o.data()));
  tf.dispose([x, ...out]);
  return data;
}

(async () => {
  try {
    const t0 = performance.now();
    importScripts('vendor/tf.min.js', 'cqt.js');
    try { await tf.setBackend('webgl'); await tf.ready(); } catch (e) { await tf.setBackend('cpu'); await tf.ready(); }
    // The screen is drawn by the same graphics chip. Handing the work over a step at a time, not all at once, lets frames
    // be drawn in between.
    if (tf.getBackend() === 'webgl') tf.env().set('WEBGL_FLUSH_THRESHOLD', 1);
    const json = await (await fetch('vendor/pitch-model.json')).json();
    const bin = await (await fetch('vendor/pitch-weights.bin')).arrayBuffer();
    net = await tf.loadGraphModel(tf.io.fromMemory(netArtifacts(json, bin, LOOK)));
    features = makeCqt(json, bin);
    // The first run builds the graphics programs, which takes a while: do it now, with silence.
    if (tf.getBackend() === 'webgl') await network(features(new Float32Array(SAMPLES), LOOK));
    postMessage({ type: 'ready', backend: tf.getBackend(), ms: Math.round(performance.now() - t0) });
  } catch (e) {
    postMessage({ type: 'error', message: String(e && e.message || e) });
  }
})();

onmessage = async e => {
  const d = e.data;
  if (!d || d.type !== 'run' || !net) return;
  const t0 = performance.now();
  try {
    const f = features(new Float32Array(d.buf), LOOK);
    const t1 = performance.now();
    const [sounding, struck] = await network(f);
    const t2 = performance.now();
    const fr = new Float32Array(FRAMES * KEYS), on = new Float32Array(FRAMES * KEYS);
    fr.set(sounding, (FRAMES - LOOK) * KEYS); on.set(struck, (FRAMES - LOOK) * KEYS);
    postMessage({ type: 'done', id: d.id, ms: Math.round(t2 - t0), cpu: Math.round(t1 - t0), gpu: Math.round(t2 - t1), first: FRAMES - LOOK + EDGE, fr, on }, [fr.buffer, on.buffer]);
  } catch (err) {
    postMessage({ type: 'error', id: d.id, message: String(err && err.message || err) });
  }
};
