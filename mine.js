'use strict';
// "My songs": the user's own sheet of "Je te laisserai des mots" (Patrick Watson), 3/4, B minor, read from their screenshots.
// Bars are numbered as on the sheet. Notation as in music.js; "E5:.5&2" is a note tied over the bar line.
// The two repeats (bars 25-28 and 81-84) are played out. The held clusters (bars 33-40 and 85-88) are five or six neighbouring
// notes each; bars 33-36 were read on a sharp close-up, bars 37-40 and 85-88 from the full-page screenshot (the same pattern).
(function () {
  // Left hand, one shape per bar.
  const G = 'G2:1 D3+B3:1 D3+B3:1', GD = 'D3:1 G3+B3:1 G3+B3:1', Bm = 'B2:1 F#3+D4:1 F#3+D4:1', A = 'A2:1 E3+C#4:1 E3+C#4:1',
    GA = 'G2:1 D3+B3:1 A2:1', D21 = 'D2:1 A2+F#3:1 A2+F#3:1', DA = 'A2:1 F#3+A3:1 F#3+A3:1', Fs = 'F#2:1 C#3+A#3:1 C#3+A#3:1',
    Bm2 = 'B2:1 D3+F#3:1 D3+F#3:1', A2f = 'A2:1 C#3+F#3:1 C#3+F#3:1', G27 = 'G2:1 D3+F#3:1 D3+F#3:1',
    D29 = 'D2:1 A2+D3+F#3:1 A2+D3+F#3:1', Fs31 = 'F#2:1 A#2+C#3+F#3:1 A#2+C#3+F#3:1', G32 = 'G2:1 B2+D3+G3:1 B2+D3+G3:1',
    HOLD_D = 'D2+D3+E3+F#3+G3+A3:3&3', HOLD_F = 'F#2+F#3+G#3+A#3+B3+C#4:3&3', REST = 'r:3';
  const LH = [null,
    G, GD, G, GD, G, GD, G, GD, Bm, A,                        // 1-10
    G, GA, Bm, A, G, GA, Bm, A, G, G,                         // 11-20
    D21, DA, Fs, G, Bm2, A2f, G27, G27, D29, D29,             // 21-30
    Fs31, G32, 'B2:3', 'A2:3', 'G2:3', 'G2:2 A2:1', HOLD_D, REST, HOLD_F, REST, // 31-40
    G, GD, G, GD, G, GD, G, GD, Bm, A,                        // 41-50
    G, GA, Bm, A, G, GA, Bm, A, G, G,                         // 51-60
    Bm, A, G, REST, D29, DA, Fs, G, D21, DA,                  // 61-70
    Fs, G, D21, DA, Fs, G, D21, DA, Fs, G,                    // 71-80
    Bm2, A2f, G27, G27, HOLD_D, REST, HOLD_F, REST];          // 81-88

  // Right hand.
  const f = (low, a, b) => `${low}:.5 ${a}:.5 `.repeat(3).trim();
  const fig1 = f('B3+A4', 'D4+F#4'), fig3 = f('A3+A4', 'D4+F#4'), fig4 = f('A#3+A#4', 'D4+F#4'), fig5 = f('A3+B4', 'D4+G4');
  const fig2 = 'A3+A4:.5 C#4+F#4:.5 A3+A4:.5 D4+F#4:.5 A3+A4:.5 D4+F#4:.5';
  const b1 = 'B4:2 r:.5 A4:.5', b2 = 'G4:2 r:.5 E4:.5', b3 = 'D4:3', b4 = 'B4:1 E5:1 D5:.5 C#5:.5', b5 = 'D5:3',
    b9 = 'D5:2 C#5:.5 D5:.5', b10 = 'C#5:2 r:.5 B4:.5', b11 = 'C#5:.5 B4:2.5', b16 = 'B4:1 D5:1 E5:1',
    b57 = 'F#5:2 r:.5 E5:.5&.5', b58 = 'r:.5 E5:1 E5:1 D5:.5', b59 = 'E5:2 r:1', b69 = 'r:.5 D5:.5 E5:.5 D5:1.5',
    b71 = 'E5:1.5 E5:1.5', b72 = 'E5:1 E5:.5 F#5:.5 E5:1&.5';
  const RH = [null,
    b1, b2, b3, b4, b5, REST, REST, 'B4:1 E5:1 C#5:1', b9, b10,                       // 1-10
    b11, 'B4:1 E5:1.5 B4:.5', b9, b10, b11, b16, 'F#5:1 r:1 E5:.5 D5:.5', 'E5:.5 F#5:.5 E5:1 D5:.5 r:.5', 'E5:.5 D5:.5 r:2', 'r:1 D5:1.5 E5:.5', // 11-20
    'D5:2 r:1', REST, REST, REST, fig1, fig2, fig1, fig2, fig3, fig3,                  // 21-30
    fig4, fig5, 'r:1 B3+C#4+D4+E4+F#4:2', 'r:1 A3+B3+C#4+D4+E4:2', 'r:1 G3+A3+B3+C#4+D4:2', 'r:1 G3+A3+B3+C#4+D4:2', REST, REST, REST, 'r:2 G4:.5 A4:.5', // 31-40
    b1, b2, b3, b4, b5, REST, REST, b4, b9, b10,                                       // 41-50
    b11, 'B4:1 E5:1.5 E5:.5', 'E5:2 E5:.5 D5:.5', 'E5:2 r:.5 E5:.5&2', REST, b16, b57, b58, b59, 'B4:.5 D5:1 E5:1 D5:.5', // 51-60
    b57, b58, b59, 'B4:.5 E5:.5 F#5:.5 E5:1 D5:.5&2', REST, 'r:1 D5:1 D5:.5 C#5:.5&1', 'r:1 r:1 D5:1', 'r:1 E5:.5 F#5:.5 E5:1&.5', b69, 'r:1 D5:1 D5:.5 E5:.5', // 61-70
    b71, b72, b69, 'r:1 D5:1 D5:.5 C#5:.5', b71, b72, b69, 'r:1 D5:1 D5:.5 C#5:.5&3', REST, 'D5:3', // 71-80
    fig1, fig2, fig1, fig2, REST, REST, REST, REST];                                   // 81-88

  const rangeOf = (from, to, hand) => { const out = []; for (let n = from; n <= to; n++) out.push((hand === 'R' ? RH : LH)[n]); return out; };

  // The sustain pedal, which the sheet does not show (the sheet this song was entered from has no pedal marks). It is the usual way to
  // pedal a slow waltz like this one: pressed just after the new bass note of a bar is struck and lifted as the next bass note is
  // struck, so the notes of a bar ring together but never run into the next bar's. The pedal stays down through the long held chords
  // (bars 37-38 and 39-40, and 85-86 and 87-88, six beats each) and through bar 36, whose chord is the same as bar 35's. The
  // playback uses it; it is a list of {beat, down} in the piece's own beats.
  const KEEP_DOWN = new Set([36, 38, 40, 86, 88]), PEDAL_LAG = .1;
  const pedalFor = (bars, leftBars) => {
    const nums = bars.flatMap(([a, b]) => { const out = []; for (let n = a; n <= b; n++) out.push(n); return out; });
    const events = [];
    let down = false;
    nums.forEach((num, i) => {
      if (i > 0 && KEEP_DOWN.has(num)) return;
      if (down) events.push({ beat: leftBars[i].start, down: false });
      events.push({ beat: leftBars[i].start + PEDAL_LAG, down: true });
      down = true;
    });
    // At the end of the song the last chord is left to die away; anywhere else the pedal comes up with the last bar.
    if (nums[nums.length - 1] !== 88) { const last = leftBars[leftBars.length - 1]; events.push({ beat: last.start + last.length, down: false }); }
    return events;
  };
  const make = (id, title, by, bars, extra) => {
    const R = bars.flatMap(([a, b]) => rangeOf(a, b, 'R')).join(' | '), L = bars.flatMap(([a, b]) => rangeOf(a, b, 'L')).join(' | ');
    const parts = { R: parsePart(R, 'R'), L: parsePart(L, 'L') };
    return { id, mine: true, level: 3, title, by, bpm: 120, time: [3, 4], R, L, ...extra, parts, pedal: pedalFor(bars, parts.L) };
  };

  const SONG = 'Je te laisserai des mots';
  PIECES.push(make('jtldm', SONG, 'Patrick Watson · my sheet',
    [[1, 24], [25, 28], [25, 28], [29, 80], [81, 84], [81, 84], [85, 88]],
    { tip: 'Waltz time: count 1-2-3. The left hand plays a low note, then the chord twice, every bar. The repeats (bars 25-28 and 81-84) are written out.' }));

  // The same song cut into short parts, so it can be learned a piece at a time.
  const PARTS = [
    [1, 10, 'The opening', 'The tune starts with a held note and a quick one. Left hand: a low note, then the chord twice. Learn bars 1-5 first, then 6-10.'],
    [11, 20, 'The second phrase', 'The tune climbs: B, D, E and then F sharp. Watch the tied note in bars 11 and 15: the second B is not played again.'],
    [21, 28, 'The bridge and broken chords', 'The right hand rests while the left hand moves through D, D, F sharp and G. Then the right hand plays two-note figures, three to a bar (bars 25 to 28 are played twice).'],
    [29, 36, 'Moving chords', 'Same figure, but the chords change each bar. Bars 31 has sharps: A sharp in both hands. Bars 33 to 36 are held chords.'],
    [37, 46, 'Slow chords, then the tune returns', 'Long chords held for two whole bars. Count six beats and keep the notes down. The tune from bar 1 comes back in bar 41.'],
    [47, 56, 'The tune again, new ending', 'Bars 47 to 51 repeat the opening. Bars 52 to 56 end differently: keep an eye on the tie in bar 54.'],
    [57, 65, 'Held notes across the bar', 'Several tied notes: a note is played at the end of one bar and held into the next. Bar 64 holds D into bar 65.'],
    [66, 74, 'The new tune', 'A flowing tune in eighth notes. The left hand now alternates A, F sharp, G and D.'],
    [75, 80, 'The new tune, again', 'The same tune again, ending on a held C sharp and then D.'],
    [81, 88, 'The ending', 'The broken-chord figure returns and is played twice, then the final long chords fade away.'],
  ];
  window.MY_LESSONS = [];
  PARTS.forEach(([a, b, name, tip], i) => {
    const id = 'jt' + (i + 1);
    PIECES.push(make(id, `Part ${i + 1}: ${name}`, `${SONG} · bars ${a}–${b}`, [[a, b]], { lesson: true, tip }));
    MY_LESSONS.push({ id, name: `Part ${i + 1}: ${name}`, bars: `bars ${a}–${b}`, steps: [[id, 'R'], [id, 'L'], [id, 'B']] });
  });
})();
