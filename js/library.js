// Built-in pieces (all public domain), exercises and reading drills.
// Pieces use the shorthand described in model.js > parseVoice.
import { buildScore, keyAlter } from './model.js';

const rep = (s, n) => Array(n).fill(s).join(' | ');

// Left-hand building blocks used by the easy arrangements
const block = { C: 'C3+E3+G3w', F: 'C3+F3+A3w', G: 'B2+F3+G3w', D: 'D3+F#3+A3w' };
const broken = { C: 'C3q E3 G3', F: 'C3q F3 A3', G: 'B2q D3 G3' };
const waltzC = { C: 'C3q E3+G3 E3+G3', F: 'C3q F3+A3 F3+A3', G: 'B2q F3+G3 F3+G3' };
const waltzG = { G: 'G2q D3+B3 D3+B3', C: 'C3q E3+G3 E3+G3', D: 'D3q F#3+A3 F#3+A3' };
const chart = (map, names) => names.split(' ').map((n) => map[n]).join(' | ');

const PIECES = [
  {
    id: 'ode-to-joy', title: 'Ode to Joy', composer: 'Beethoven, easy arrangement', level: 1,
    time: [4, 4], key: 0, tempo: 100,
    R: `E4q^3 E F^4 G^5 | G F E D^2 | C^1 C D E | E4q. D4e D4h | E4q E F G | G F E D | C C D E | D4q. C4e C4h |
        D4q D E C | D E4e F E4q C | D E4e F E4q D | C D G3h | E4q E F G | G F E D | C C D E | D4q. C4e C4h`,
    L: `C3+G3w | B2+G3 | C3+G3 | B2+G3 | C3+G3 | B2+G3 | C3+G3 | B2+G3h C3+G3 |
        B2+G3h C3+G3 | B2+G3 C3+G3 | B2+G3 C3+G3 | A2q D3 G2h | C3+G3w | B2+G3 | C3+G3 | B2+G3h C3+G3`,
  },
  {
    id: 'saints', title: 'When the Saints Go Marching In', composer: 'Traditional', level: 1,
    time: [4, 4], key: 0, tempo: 120, pickup: 3, lastBeats: 1,
    R: `C4q^1 E^3 F^4 | G4w~^5 | G4q C E F | G4w~ | G4q C E F | G4h E | C E | D4w~ | D4q E E D |
        C4h. C4q | E4h G4q G | F4w~ | F4q r E F | G4h E | C D | C4q`,
    L: `rh. | ${chart(block, 'C C C C C C G G C C F F C')} | C3+E3+G3h B2+F3+G3 | C3+E3+G3q`,
  },
  {
    id: 'jingle-bells', title: 'Jingle Bells (chorus)', composer: 'J. Pierpont', level: 1,
    time: [4, 4], key: 0, tempo: 120,
    R: `E4q E E4h | E4q E E4h | E4q G C4q. D4e | E4w | F4q F F4q. F4e | F4q E E E4e E | E4q D D E | D4h G |
        E4q E E4h | E4q E E4h | E4q G C4q. D4e | E4w | F4q F F4q. F4e | F4q E E E4e E | G4q G F D | C4w`,
    L: chart(block, 'C C C C F C D G C C C C F C G C'),
  },
  {
    id: 'silent-night', title: 'Silent Night', composer: 'F. X. Gruber', level: 2,
    time: [3, 4], key: 0, tempo: 84,
    R: `G4q. A4e G4q | E4h. | G4q. A4e G4q | E4h. | D5h D5q | B4h. | C5h C5q | G4h. |
        A4h A4q | C5q. B4e A4q | G4q. A4e G4q | E4h. | A4h A4q | C5q. B4e A4q | G4q. A4e G4q | E4h. |
        D5h D5q | F5q. D5e B4q | C5h. | E5h. | C5q G4 E4 | G4q. F4e D4q | C4h.~ | C4h.`,
    L: `${chart(broken, 'C C C C G G C C F F C C F F C C G G C C C G C')} | C3h.`,
  },
  {
    id: 'twinkle', title: 'Twinkle, Twinkle, Little Star', composer: 'Traditional, after Mozart', level: 2,
    time: [4, 4], key: 0, tempo: 104,
    R: `C5q C G5 G | A5 A G5h | F5q F E E | D D C5h | G5q G F F | E E D5h | G5q G F F | E E D5h |
        C5q C G5 G | A5 A G5h | F5q F E E | D D C5h`,
    L: `C3q C4 E4 C4 | F4 C4 E4 C4 | D4 B3 C4 A3 | F3 G3 C3h | E4q C4 B3 G3 | C4 C4 G3h | E4q C4 B3 G3 | C4 C4 G3h |
        C3q C4 E4 C4 | F4 C4 E4 C4 | D4 B3 C4 A3 | F3 G3 C3h`,
  },
  {
    id: 'brahms-lullaby', title: 'Lullaby', composer: 'Brahms, easy arrangement', level: 2,
    time: [3, 4], key: 0, tempo: 80, pickup: 1, lastBeats: 2,
    R: `E4e E | G4q. E4e E4q | G4h E4e G | C5q B4q. A4e | A4q G D4e E | F4q D D4e E | F4h D4e F | B4e A G4q B | C5h C4e C |
        C5h A4e F | G4h E4e C | F4q G A | G4h C4e C | C5h A4e F | G4h E4e C | F4q E D | C4h`,
    L: `rq | ${chart(waltzC, 'C C C G G G G C F C F C F C G')} | C3+E3+G3h`,
  },
  {
    id: 'amazing-grace', title: 'Amazing Grace', composer: 'Traditional', level: 2,
    time: [3, 4], key: 1, tempo: 84, pickup: 1, lastBeats: 2,
    R: `D4q | G4h B4e G | B4h A4q | G4h E4q | D4h D4q | G4h B4e G | B4h A4q | D5h.~ | D5h B4q |
        D5h B4e G | B4h A4q | G4h E4q | D4h D4q | G4h B4e G | B4h A4q | G4h.~ | G4h`,
    L: `rq | ${chart(waltzG, 'G G C G G G D D G G C G G D G')} | G2+D3h`,
  },
  {
    id: 'scarborough-fair', title: 'Scarborough Fair', composer: 'Traditional', level: 2,
    time: [3, 4], key: 0, tempo: 108,
    R: `D4h D4q | A4h A4q | E4q. F4e E4q | D4h.~ | D4q A4 C5 | D5h C5q | A4q B G | A4h.~ | A4h D5q | D5h D5q |
        C5h A4q | A4q G F | E4h C4q~ | C4h. | D4h A4q | G4h. | F4q E D | C4h. | D4h.`,
    L: `D3+A3h. | D3+A3 | C3+G3 | D3+A3 | D3+A3 | D3+A3 | G2+D3 | D3+A3 | D3+A3 | D3+A3 |
        F2+C3 | F2+C3 | C3+G3 | C3+G3 | D3+A3 | C3+G3 | D3+A3 | C3+G3 | D3+A3`,
  },
  {
    id: 'greensleeves', title: 'Greensleeves', composer: 'Traditional', level: 3,
    time: [6, 8], key: 0, tempo: 76, pickup: 0.5, lastBeats: 2.5,
    R: `A4e | C5q D5e E5e. F5s E5e | D5q B4e G4e. A4s B4e | C5q A4e A4e. G#4s A4e | B4q G#4e E4q A4e |
        C5q D5e E5e. F5s E5e | D5q B4e G4e. A4s B4e | C5e. B4s A4e G#4e. F#4s G#4e | A4q. A4q. |
        G5q. G5e. F#5s E5e | D5q B4e G4e. A4s B4e | C5q A4e A4e. G#4s A4e | B4q G#4e E4q. |
        G5q. G5e. F#5s E5e | D5q B4e G4e. A4s B4e | C5e. B4s A4e G#4e. F#4s G#4e | A4q.~ A4q`,
    L: `re | A2q. E3 | G2 D3 | A2 E3 | E3 B2 | A2 E3 | G2 D3 | A2 E3 | A2 E3 |
        C3 G3 | G2 D3 | A2 E3 | E3 B2 | C3 G3 | G2 D3 | A2 E3 | A2+E3q.~ A2+E3q`,
  },
  {
    id: 'canon', title: 'Canon in D', composer: 'Pachelbel, easy arrangement', level: 3,
    time: [4, 4], key: 2, tempo: 88,
    R: `F#5h E5 | D5 C#5 | B4 A4 | B4 C#5 | D5+F#5h C#5+E5 | B4+D5 A4+C#5 | G4+B4 F#4+A4 | G4+B4 E4+C#5 |
        D4q F# A G | F# D F# E | D B3 D4 A | G B A G | F# D E C#5 | D5 F# A A4 | B4 G A F# | D4 D5 D5q. C#5e | D5w`,
    L: `${rep('D3h A2 | B2 F#2 | G2 D2 | G2 A2', 2)} |
        ${rep('D3q A3 A2 E3 | B2 F#3 F#2 C#3 | G2 D3 D2 A2 | G2 D3 A2 E3', 2)} | D3+A3w`,
  },
  {
    id: 'minuet-in-g', title: 'Minuet in G', composer: 'Petzold (from Bach’s notebook)', level: 3,
    time: [3, 4], key: 1, tempo: 112,
    R: `D5q G4e A B C5 | D5q G4 G | E5q C5e D E F# | G5q G4 G | C5q D5e C B4 A | B4q C5e B4 A G | F#4q G4e A B G | A4h. |
        D5q G4e A B C5 | D5q G4 G | E5q C5e D E F# | G5q G4 G | C5q D5e C B4 A | B4q C5e B4 A G | A4q B4e A G F# | G4h. |
        B5q G5e A B G | A5q D5e E F# D | G5q E5e F# G D | C#5q B4e C#5 A4q | A4e B C#5 D E F# | G5q F# E | F# A4 C#5 | D5h. |
        D5q G4e F# G4q | E5q G4e F# G4q | D5q C5 B4 | A4e G F# G A4q | D4e E F# G A B | C5q B4 A | B4e D5 G4q F# | G4h.`,
    L: `G3+B3+D4h A3q | B3h. | C4h. | B3h. | A3h. | G3h. | D4q B3 G3 | D4q D3e C4 B3 A3 |
        B3h A3q | G3q B3 G3 | C4h. | B3q C4e B3 A3 G3 | A3h F#3q | G3h B3q | C4q D4 D3 | G3h G2q |
        G3h. | F#3h. | E3q G3 E3 | A3h. | A3h. | B3q D4 C#4 | D4 F#3 A3 | D4 D3 C4 |
        B3h B3q | C4h C4q | B3q A3 G3 | D4h rq | D3h F#3q | E3q G3 F#3 | G3 B2 D3 | G3 D3 G2`,
  },
  {
    id: 'fur-elise', title: 'Für Elise (main theme)', composer: 'Beethoven, shortened', level: 3,
    time: [3, 8], key: 0, tempo: 66, pickup: 0.5, lastBeats: 1,
    R: `E5s D#5 | E D# E B4 D5 C5 | A4e rs C4 E4 A4 | B4e rs E4 G#4 B4 | C5e rs E4 E5 D#5 |
        E D# E B4 D5 C5 | A4e rs C4 E4 A4 | B4e rs E4 C5 B4 | A4e rs B4 C5 D5 |
        E5e. G4s F5 E5 | D5e. F4s E5 D5 | C5e. E4s D5 C5 | B4e rs E4 E5 D#5 |
        E D# E B4 D5 C5 | A4e rs C4 E4 A4 | B4e rs E4 G#4 B4 | C5e rs E4 E5 D#5 |
        E D# E B4 D5 C5 | A4e rs C4 E4 A4 | B4e rs E4 C5 B4 | A4q`,
    L: `re | rq. | A2s E3 A3 r re | E2s E3 G#3 r re | A2s E3 A3 r re | rq. | A2s E3 A3 r re | E2s E3 G#3 r re | A2s E3 A3 r re |
        C3s G3 C4 r re | G2s G3 B3 r re | A2s E3 A3 r re | E2s E3 G#3 r re |
        rq. | A2s E3 A3 r re | E2s E3 G#3 r re | A2s E3 A3 r re | rq. | A2s E3 A3 r re | E2s E3 G#3 r re | A2q`,
  },
  {
    id: 'gymnopedie', title: 'Gymnopédie No. 1 (opening)', composer: 'Satie', level: 3,
    time: [3, 4], key: 2, tempo: 72,
    R: `rh. | rh. | rh. | rh. | rq F#5 A5 | G5 F#5 C#5 | B4 C#5 D5 | A4h. | F#4h.~ | F#4h.~ | F#4h.~ | F#4h.`,
    L: [rep('rq B3+D4+F#4h | rq A3+C#4+F#4h', 6), rep('G2h. | D2h.', 6)],
  },
  bachPrelude(),
];

function bachPrelude() {
  const bars = `C4 E4 G4 C5 E5|C4 D4 A4 D5 F5|B3 D4 G4 D5 F5|C4 E4 G4 C5 E5|C4 E4 A4 E5 A5|C4 D4 F#4 A4 D5|B3 D4 G4 D5 G5
    |B3 C4 E4 G4 C5|A3 C4 E4 G4 C5|D3 A3 D4 F#4 C5|G3 B3 D4 G4 B4|G3 Bb3 E4 G4 C#5|F3 A3 D4 A4 D5|F3 Ab3 D4 F4 B4
    |E3 G3 C4 G4 C5|E3 F3 A3 C4 F4|D3 F3 A3 C4 F4|G2 D3 G3 B3 F4|C3 E3 G3 C4 E4|C3 G3 Bb3 C4 E4|F2 F3 A3 C4 E4
    |F#2 C3 A3 C4 Eb4|Ab2 F3 B3 C4 D4|G2 F3 G3 B3 D4|G2 E3 G3 C4 E4|G2 D3 G3 C4 F4|G2 D3 G3 B3 F4|G2 Eb3 A3 C4 F#4
    |G2 E3 G3 C4 G4|G2 D3 G3 C4 F4|G2 D3 G3 B3 F4|C2 C3 G3 Bb3 E4`.split('|').map((b) => b.trim().split(/\s+/));
  const R = bars.map(([, , a, b, c]) => Array(2).fill(`re ${a}s ${b} ${c} ${a} ${b} ${c}`).join(' '));
  const L1 = bars.map(([, n]) => Array(2).fill(`rs ${n}e.~ ${n}q`).join(' '));
  const L2 = bars.map(([n]) => `${n}h ${n}h`);
  R.push('re F3s A3 C4 F4 C4 A3 C4 A3 F3 A3 F3 D3 F3 D3', 're G4s B4 D5 F5 D5 B4 D5 B4 G4 B4 D4 F4 E4 D4', 'E4+G4+C5w');
  L1.push('rs C3e.~ C3q~ C3h', 'rs B2e.~ B2q~ B2h', 'C3w');
  L2.push('C2w', 'C2w', 'C2w');
  return {
    id: 'bach-prelude', title: 'Prelude in C', composer: 'J. S. Bach, BWV 846', level: 4,
    time: [4, 4], key: 0, tempo: 66, R: R.join(' | '), L: [L1.join(' | '), L2.join(' | ')],
  };
}

// ---------- Exercises ----------

const LETTERS = 'CDEFGAB';
const accText = (a) => (a > 0 ? '#'.repeat(a) : 'b'.repeat(-a));

/** Note text for a scale degree: d=0 is the tonic in the given octave. */
function degree(tonic, oct, fifths, d, raise7 = false) {
  const i = LETTERS.indexOf(tonic[0]) + d;
  const step = LETTERS[((i % 7) + 7) % 7];
  let alter = keyAlter(step, fifths);
  if (raise7 && ((d % 7) + 7) % 7 === 6) alter += 1;
  return step + accText(alter) + (oct + Math.floor(i / 7));
}

/** Lay equal notes out in bars; `tail` is added to the last, partly filled bar. */
function inBars(tokens, perBar, tail) {
  const out = [];
  for (let i = 0; i < tokens.length; i += perBar) out.push(tokens.slice(i, i + perBar).join(' '));
  if (tokens.length % perBar) out[out.length - 1] += ' ' + tail;
  else out.push(tail);
  return out.join(' | ');
}

const RH_STD = [1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 5];
const LH_STD = [5, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1];
const FINGERS = {
  F: { R: [1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 4], L: LH_STD },
  Bb: { R: [2, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4], L: [3, 2, 1, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3] },
};

function scale(tonic, fifths, minor) {
  const f = FINGERS[tonic] || { R: RH_STD, L: LH_STD };
  const run = (oct, fing) => {
    const seq = [...Array(15).keys(), ...[...Array(13).keys()].map((i) => 13 - i)];
    const toks = seq.map((d) => `${degree(tonic, oct, fifths, d, minor)}e^${fing[d]}`);
    return inBars(toks, 8, `${degree(tonic, oct, fifths, 0)}h^${fing[0]}`);
  };
  const high = 'AB'.includes(tonic[0]) ? 3 : 4;
  const name = tonic.replace('b', '♭');
  return {
    id: `scale-${tonic}${minor ? 'm' : ''}`, title: `${name} ${minor ? 'harmonic minor' : 'major'} scale`,
    composer: 'Two octaves, up and down', group: 'Scales', level: Math.abs(fifths) < 2 ? 2 : 3,
    time: [4, 4], key: fifths, tempo: 72, R: run(high, f.R), L: run(high - 1, f.L),
  };
}

function arpeggio(tonic, fifths, minor) {
  const run = (oct, fing) => {
    const up = [0, 2, 4, 7, 9, 11, 14];
    const toks = [...up, ...up.slice(1, -1).reverse()].map((d) => `${degree(tonic, oct, fifths, d)}e^${fing[up.indexOf(d)]}`);
    return inBars(toks, 6, `${degree(tonic, oct, fifths, 0)}h.^${fing[0]}`);
  };
  const high = 'AB'.includes(tonic[0]) ? 3 : 4;
  return {
    id: `arp-${tonic}${minor ? 'm' : ''}`, title: `${tonic} ${minor ? 'minor' : 'major'} arpeggio`,
    composer: 'Two octaves, up and down', group: 'Arpeggios', level: 3,
    time: [3, 4], key: fifths, tempo: 72,
    R: run(high, [1, 2, 3, 1, 2, 3, 5]), L: run(high - 1, [5, 4, 2, 1, 4, 2, 1]),
  };
}

function cadence(tonic, fifths) {
  const chord = (oct, ds) => ds.map((d) => degree(tonic, oct, fifths, d)).join('+');
  // I, IV (2nd inversion), V7 (1st inversion, no 5th), I
  const hand = (oct) => {
    const [i, iv, v] = [[0, 2, 4], [0, 3, 5], [-1, 3, 4]].map((c) => chord(oct, c));
    return `${i}h ${iv} | ${i} ${v} | ${i}q ${iv} ${v} ${i} | ${i}w`;
  };
  const oct = tonic === 'G' ? 3 : 4;
  return {
    id: `cadence-${tonic}`, title: `Chords in ${tonic}: I – IV – V7`, composer: 'The three chords behind most songs',
    group: 'Chords', level: 2, time: [4, 4], key: fifths, tempo: 72, R: hand(oct), L: hand(oct - 1),
  };
}

function hanonStyle(n, up) {
  const down = up.map((d) => -d);
  const run = (oct) => {
    const bars = [];
    for (let i = 0; i < 7; i++) bars.push(up.map((d) => `${degree('C', oct, 0, i + d)}s`).join(' '));
    for (let i = 7; i > 0; i--) bars.push(down.map((d) => `${degree('C', oct, 0, i + 4 + d)}s`).join(' '));
    return bars.join(' | ') + ` | ${degree('C', oct, 0, 0)}h`;
  };
  return {
    id: `finger-${n}`, title: `Finger strength ${n}`, composer: 'In the style of Hanon', group: 'Finger technique',
    level: 2, time: [2, 4], key: 0, tempo: 60, R: run(4), L: run(3),
  };
}

const EXERCISES = [
  {
    id: 'five-finger', title: 'Five-finger warm-up', composer: 'C position, hands together', group: 'Finger technique', level: 1,
    time: [4, 4], key: 0, tempo: 80,
    R: 'C4q^1 D^2 E^3 F^4 | G^5 F E D | C E D F | E G F D | C E G E | C4w',
    L: 'C3q^5 D^4 E^3 F^2 | G^1 F E D | C E D F | E G F D | C E G E | C3w',
  },
  hanonStyle(1, [0, 2, 3, 4, 5, 4, 3, 2]),
  hanonStyle(2, [0, 2, 5, 4, 3, 4, 3, 2]),
  hanonStyle(3, [0, 2, 5, 4, 3, 2, 3, 4]),
  scale('C', 0), scale('G', 1), scale('D', 2), scale('A', 3), scale('F', -1), scale('Bb', -2),
  scale('A', 0, true), scale('E', 1, true), scale('D', -1, true),
  arpeggio('C', 0), arpeggio('G', 1), arpeggio('F', -1), arpeggio('A', 0, true),
  cadence('C', 0), cadence('G', 1), cadence('F', -1),
  {
    id: 'chords-major', title: 'Major chords', composer: 'C, F, G, D, E and A', group: 'Chords', level: 2,
    time: [4, 4], key: 0, tempo: 66,
    R: 'C4+E+Gh F4+A+C5 | G4+B+D5 C4+E+G | D4+F#+A E4+G#+B | A3+C#4+E G3+B+D4 | C4+E+Gw',
    L: 'C3+E+Gh F3+A+C4 | G3+B+D4 C3+E+G | D3+F#+A E3+G#+B | A2+C#3+E G2+B+D3 | C3+E+Gw',
  },
  {
    id: 'chords-minor', title: 'Minor chords', composer: 'Am, Dm, Em, Cm, Fm and Gm', group: 'Chords', level: 2,
    time: [4, 4], key: 0, tempo: 66,
    R: 'A3+C4+Eh D4+F+A | E4+G+B A3+C4+E | C4+Eb+G F4+Ab+C5 | G4+Bb+D5 C4+Eb+G | A3+C4+Ew',
    L: 'A2+C3+Eh D3+F+A | E3+G+B A2+C3+E | C3+Eb+G F3+Ab+C4 | G3+Bb+D4 C3+Eb+G | A2+C3+Ew',
  },
  {
    id: 'four-chords', title: 'Four-chord loop: C – G – Am – F', composer: 'Found in countless pop songs', group: 'Chords', level: 2,
    time: [4, 4], key: 0, tempo: 84,
    R: 'C4+E+Gw | B3+D4+G | C4+E+A | C4+F+A | C4+E+Gh C4+E+G | B3+D4+G B3+D4+G | C4+E+A C4+E+A | C4+F+A C4+F+A | C4+E+Gw',
    L: 'C3w | G2 | A2 | F2 | C3h C3 | G2 G2 | A2 A2 | F2 F2 | C3w',
  },
  {
    id: 'chords-seventh', title: 'Seventh chords: Dm7 – G7 – Cmaj7', composer: 'The basic jazz progression', group: 'Chords', level: 3,
    time: [4, 4], key: 0, tempo: 66,
    R: 'D4+F+A+C5w | D4+F+G+B | C4+E+G+B | C4+E+G+B | D4+F+A+C5h D4+F+G+B | C4+E+G+Bw',
    L: 'D3w | G2 | C3 | C3 | D3h G2 | C3w',
  },
  {
    id: 'inversions', title: 'C major inversions', composer: 'Same chord, three shapes', group: 'Chords', level: 2,
    time: [4, 4], key: 0, tempo: 72,
    R: 'C4+E+Gh^1+3+5 E4+G+C5^1+2+5 | G4+C5+E5^1+3+5 C5+E+G | G4+C5+E E4+G+C5 | C4+E+Gw',
    L: 'C3+E+Gh^5+3+1 E3+G+C4^5+3+1 | G3+C4+E4^5+2+1 C4+E+G | G3+C4+E E3+G+C4 | C3+E+Gw',
  },
  {
    id: 'alberti', title: 'Alberti bass', composer: 'Broken chords under a melody', group: 'Chords', level: 2,
    time: [4, 4], key: 0, tempo: 84,
    R: 'E5h G5 | F5 A5 | G5q F E D | E5w | E5h G5 | A5 F5 | E5 D5 | C5w',
    L: [
      'C3e G3 E3 G3 C3 G3 E3 G3', 'C3e A3 F3 A3 C3 A3 F3 A3', 'B2e G3 F3 G3 B2 G3 F3 G3', 'C3e G3 E3 G3 C3 G3 E3 G3',
      'C3e G3 E3 G3 C3 G3 E3 G3', 'C3e A3 F3 A3 C3 A3 F3 A3', 'C3e G3 E3 G3 B2 G3 F3 G3', 'C3+E3+G3w',
    ].join(' | '),
  },
];

// ---------- Reading drills: new random notes every time ----------

function drill(id, title, composer, level, opts) {
  return {
    id, title, composer, level, group: 'Note reading', random: true,
    get def() {
      const pick = (lo, hi, n) => {
        const out = [];
        let last = null;
        while (out.length < n) {
          const d = lo + Math.floor(Math.random() * (hi - lo + 1));
          if (d === last) continue;
          last = d;
          const step = LETTERS[((d % 7) + 7) % 7];
          let alter = 0;
          if (opts.accidentals && Math.random() < 0.35) alter = 'CDFGA'.includes(step) && Math.random() < 0.5 ? 1 : 'DEGAB'.includes(step) ? -1 : 0;
          out.push(step + accText(alter) + Math.floor(d / 7) + 'q');
        }
        return out;
      };
      const bars = 8, d = { title, composer, time: [4, 4], key: 0, tempo: 60 };
      const split = (t) => [...Array(bars).keys()].map((i) => t.slice(i * 4, i * 4 + 4).join(' '));
      const R = opts.R && split(pick(...opts.R, bars * 4));
      const L = opts.L && split(pick(...opts.L, bars * 4));
      if (R && L) {
        // Alternate staves so only one note at a time has to be read
        d.R = R.map((b, i) => (i % 2 ? 'rw' : b)).join(' | ');
        d.L = L.map((b, i) => (i % 2 ? b : 'rw')).join(' | ');
      } else if (R) d.R = R.join(' | ');
      else d.L = L.join(' | ');
      return d;
    },
  };
}

const dia = (s) => +s[1] * 7 + LETTERS.indexOf(s[0]);
const DRILLS = [
  drill('read-treble', 'Treble clef notes', 'C4 to G5, new every time', 1, { R: [dia('C4'), dia('G5')] }),
  drill('read-bass', 'Bass clef notes', 'F2 to C4, new every time', 1, { L: [dia('F2'), dia('C4')] }),
  drill('read-both', 'Both clefs', 'Switching staves, new every time', 2, { R: [dia('C4'), dia('A5')], L: [dia('E2'), dia('C4')] }),
  drill('read-accidentals', 'Sharps and flats', 'Both clefs, new every time', 3, {
    R: [dia('C4'), dia('G5')], L: [dia('F2'), dia('B3')], accidentals: true,
  }),
];

export const LEVELS = ['', 'First steps', 'Easy', 'Getting there', 'Challenge'];

export const library = [
  ...PIECES.map((p) => ({ ...p, kind: 'piece', load: () => buildScore(p) })),
  ...[...DRILLS, ...EXERCISES].map((p) => ({
    id: p.id, title: p.title, composer: p.composer, level: p.level, group: p.group,
    random: p.random, kind: 'exercise', load: () => buildScore(p.def ?? p),
  })),
];
