// How often the listening gets it right, for different instruments, before and after learning them.
import { Detector } from '../js/detector.js';
import { LESSON, Teacher } from '../js/lesson.js';
import { INSTRUMENTS, studio } from './sounds.js';

/** shift: play every note this many keys away from the right one */
export function teach(room, sr, { shift = 0, lesson = LESSON } = {}) {
  const t = new Teacher(sr, { lesson });
  const buf = room.record(lesson.map(({ midis, soft }, i) => ({
    t: 2.4 + i * 1.9, midis: midis.map((m) => m + shift), dur: 1, loud: soft ? 0.012 : 0.05 + room.rnd() * 0.03,
  })), 3 + lesson.length * 1.9);
  for (let p = 0; p + 1024 <= buf.length; p += 1024) t.process(buf.subarray(p, p + 1024));
  return { result: t.result(), state: t.state, learned: t.notes.length, index: t.index };
}

const pick = (rnd, lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const CHORDS = [[0, 4, 7], [0, 3, 7], [0, 5, 9], [0, 3, 8], [0, 4, 7, 10], [0, 7], [0, 4]];

/** wrong: null, or a function that changes what is played, so that it should not be accepted */
function trial(profile, room, sr, steps, wrong) {
  const gap = 0.7;
  const events = steps.map((s, i) => ({ t: 0.4 + i * gap, midis: wrong ? wrong(s, i) : s, dur: 0.45 + room.rnd() * 0.3, loud: 0.03 + room.rnd() * 0.06 }));
  const buf = room.record(events, 0.6 + steps.length * gap);
  const d = new Detector(sr, profile);
  let ok = 0, fuss = 0, step = -1, heard;
  const close = () => { if (step >= 0 && steps[step].every((m) => heard.has(m))) ok++; };
  for (let p = 0; p + 1024 <= buf.length; p += 1024) {
    const now = Math.floor((p / sr - 0.4 + 0.15) / gap); // the next step is asked for a moment before it is played
    if (now !== step && now < steps.length && now >= 0) {
      close();
      step = now;
      heard = new Set();
      d.expected = new Set(steps[step]);
      d.absorb();
    }
    for (const n of d.process(buf.subarray(p, p + 1024))) if (heard) { if (d.expected.has(n.midi)) heard.add(n.midi); else fuss++; }
  }
  close();
  return [ok / steps.length, fuss / steps.length];
}

export function bench({ names = Object.keys(INSTRUMENTS), rooms = 3, steps = 40, sr = 48000, a4 = 440 } = {}) {
  const rows = [];
  for (const name of names) {
    const sums = {};
    for (let r = 0; r < rooms; r++) {
      const room = studio(name, sr, 100 + r, { a4 });
      const lesson = teach(room, sr);
      const rnd = room.rnd;
      const single = Array.from({ length: steps }, () => [pick(rnd, 40, 88)]);
      const both = Array.from({ length: steps }, () => {
        const bass = pick(rnd, 40, 55), c = CHORDS[pick(rnd, 0, CHORDS.length - 1)];
        const left = rnd() < 0.5 ? [bass] : c.map((x) => bass + x);
        return [...new Set([...left, pick(rnd, 64, 84)])];
      });
      const tests = {
        single: [single], both: [both],
        'wrong ±1–2': [single, ([m]) => [m + [-2, -1, 1, 2][pick(rnd, 0, 3)]]],
        'octave low': [single, ([m]) => [m - 12]], 'octave high': [single, ([m]) => [m + 12]],
        'chord, one missing': [both.map((s) => (s.length > 1 ? s : [...s, s[0] + 7])), (s, i) => s.filter((_, j) => j !== i % s.length)],
      };
      for (const [test, [st, wrong]] of Object.entries(tests)) {
        // The same recording conditions for both, so only the learning differs
        for (const [who, profile] of [['before', {}], ['after', lesson.result ?? {}]]) {
          const [ok, fuss] = trial(profile, studio(name, sr, 100 + r, { a4 }), sr, st, wrong);
          const k = `${test} ${who}`;
          sums[k] = (sums[k] ?? 0) + ok / rooms;
          if (!wrong) sums[`${k} fuss`] = (sums[`${k} fuss`] ?? 0) + fuss / rooms;
        }
      }
      sums.learned = `${sums.learned ?? ''} ${lesson.learned}/9 ${lesson.state} s${lesson.result?.sensitivity} e${lesson.result?.ease}`;
    }
    rows.push({ name, ...Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 1000) / 10 : v])) });
  }
  return rows;
}
