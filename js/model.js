// The one shape every piece is turned into, whether it comes from the built-in
// library, a MIDI file or a MusicXML file. All times are integer ticks.
//
// score = { title, composer, tempo, measures: [{start,len,num,den,fifths}], notes, end }
// note  = { midi, start, dur, hand: 'R'|'L', voice, step, alter, oct, finger }
// Tied notes are stored as one long note; the sheet view splits them again.

export const TPQ = 48; // ticks per quarter note

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];

export const toMidi = (step, alter, oct) => PC[step] + alter + (oct + 1) * 12;
export const stepIndex = (n) => n.oct * 7 + STEPS.indexOf(n.step); // diatonic height

export function keyAlter(step, fifths) {
  const i = SHARP_ORDER.indexOf(step);
  if (fifths > 0) return i < fifths ? 1 : 0;
  if (fifths < 0) return 6 - i < -fifths ? -1 : 0;
  return 0;
}

/** Choose a sensible written name for a key on the piano, given the key signature. */
export function spell(midi, fifths) {
  const pc = ((midi % 12) + 12) % 12;
  const make = (step, alter) => ({ step, alter, oct: (midi - alter - PC[step]) / 12 - 1 });
  for (const s of STEPS) {
    const a = keyAlter(s, fifths);
    if ((PC[s] + a + 12) % 12 === pc) return make(s, a);
  }
  for (const s of STEPS) if (PC[s] === pc) return make(s, 0);
  const alter = fifths >= 0 ? 1 : -1;
  for (const s of STEPS) if ((PC[s] + alter + 12) % 12 === pc) return make(s, alter);
}

const ACC = { '-2': '𝄫', '-1': '♭', 0: '', 1: '♯', 2: '𝄪' };
export const noteName = (n) => n.step + (ACC[n.alter] ?? '');
export const midiName = (midi, fifths = 0) => {
  const n = spell(midi, fifths);
  return noteName(n) + n.oct;
};

const DUR = { w: 192, h: 96, q: 48, e: 24, s: 12, t: 6 };

/**
 * Parse one voice of the library's shorthand, e.g. "C4q D E | F4+A4h. | r".
 * Octave and length carry over from the previous note. Lengths: w h q e s t,
 * "." dots, "3" after the letter makes a triplet (e3). "~" ties to the next
 * note, "^2" is a finger number.
 */
export function parseVoice(src, measures, hand, voice, label = '') {
  const notes = [];
  const bars = src.trim().replace(/\|\s*$/, '').split('|');
  if (bars.length !== measures.length) {
    throw new Error(`${label} ${hand}${voice}: ${bars.length} bars, expected ${measures.length}`);
  }
  let oct = 4, dur = 48, open = [];
  bars.forEach((bar, i) => {
    let t = measures[i].start;
    for (const tok of bar.trim().split(/\s+/)) {
      if (!tok) continue;
      const m = /^((?:[A-G](?:##|bb|#|b)?\d?\+?)+|r)([whqest]3?\.*)?(~)?(?:\^([\d+]+))?$/.exec(tok);
      if (!m) throw new Error(`${label} ${hand}${voice} bar ${i + 1}: cannot read "${tok}"`);
      if (m[2]) {
        dur = DUR[m[2][0]];
        if (m[2].includes('3')) dur = (dur * 2) / 3;
        const dots = (m[2].match(/\./g) || []).length;
        if (dots) dur = dur * (2 - 1 / 2 ** dots);
      }
      const stillOpen = [];
      if (m[1] !== 'r') {
        const fingers = m[4] ? m[4].split('+') : [];
        m[1].split('+').forEach((p, j) => {
          const q = /^([A-G])(##|bb|#|b)?(\d)?$/.exec(p);
          if (q[3]) oct = +q[3];
          const alter = { '#': 1, b: -1, '##': 2, bb: -2 }[q[2]] || 0;
          const midi = toMidi(q[1], alter, oct);
          const held = open.find((n) => n.midi === midi);
          if (held) {
            held.dur += dur;
            if (m[3]) stillOpen.push(held);
            return;
          }
          const n = { midi, start: t, dur, hand, voice, step: q[1], alter, oct };
          if (fingers[j]) n.finger = +fingers[j];
          notes.push(n);
          if (m[3]) stillOpen.push(n);
        });
      }
      open = stillOpen;
      t += dur;
    }
    const got = t - measures[i].start;
    if (got !== measures[i].len) {
      throw new Error(`${label} ${hand}${voice} bar ${i + 1}: ${got / 48} beats, expected ${measures[i].len / 48}`);
    }
  });
  return notes;
}

/** Build a score from a library entry: { title, time, key, tempo, pickup, R, L }. */
export function buildScore(def) {
  const [num, den] = def.time;
  const full = (num * 4 * TPQ) / den;
  const firstVoice = [].concat(def.R ?? def.L)[0];
  const count = firstVoice.trim().replace(/\|\s*$/, '').split('|').length;
  const measures = [];
  let t = 0;
  for (let i = 0; i < count; i++) {
    let len = full;
    if (def.pickup && i === 0) len = def.pickup * TPQ;
    if (def.lastBeats && i === count - 1) len = def.lastBeats * TPQ;
    measures.push({ start: t, len, num, den, fifths: def.key });
    t += len;
  }
  const notes = [];
  for (const hand of ['R', 'L']) {
    if (!def[hand]) continue;
    [].concat(def[hand]).forEach((v, i) => notes.push(...parseVoice(v, measures, hand, i + 1, def.title)));
  }
  return finish({ title: def.title, composer: def.composer, tempo: def.tempo, measures, notes });
}

/** Sort notes and work out the end of the piece. Every importer ends here. */
export function finish(score) {
  score.notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  const last = score.measures[score.measures.length - 1];
  score.end = last.start + last.len;
  return score;
}

export const measureAt = (score, tick) => {
  let lo = 0, hi = score.measures.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (score.measures[mid].start <= tick) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

/**
 * The notes the player has chosen to practise. part is 'all', 'chords' (only where
 * one hand plays two or more keys at once) or 'single' (one note at a time in each
 * hand: the top note in the right hand, which is usually the tune, and the bass in the left).
 */
export function chosenNotes(score, hands, part = 'all') {
  const own = score.notes.filter((n) => hands.includes(n.hand));
  if (part === 'all') return own;
  const struck = new Map();
  for (const n of own) {
    const k = n.hand + n.start;
    if (!struck.has(k)) struck.set(k, []);
    struck.get(k).push(n);
  }
  return own.filter((n) => {
    const g = struck.get(n.hand + n.start); // lowest first
    return part === 'chords' ? g[0].midi !== g.at(-1).midi : n === (n.hand === 'R' ? g.at(-1) : g[0]);
  });
}

/** Group notes that start together into the steps the player has to get right. */
export function stepsFor(score, hands, fromBar = 0, toBar = score.measures.length - 1, part = 'all') {
  const a = score.measures[fromBar].start;
  const b = score.measures[toBar].start + score.measures[toBar].len;
  const steps = [];
  for (const n of chosenNotes(score, hands, part)) {
    if (n.start < a || n.start >= b) continue;
    let s = steps[steps.length - 1];
    if (!s || s.tick !== n.start) steps.push((s = { tick: n.start, notes: [], midis: [] }));
    s.notes.push(n);
    if (!s.midis.includes(n.midi)) s.midis.push(n.midi);
  }
  return steps;
}
