// The test pieces of Musia Lab. Each is a list of timed notes, the same every time, so recordings
// from different phones, rooms and keyboard sounds can be compared.
//
// An event is { t, midis, dur, vel, kind, spread? } (seconds; spread = gap between the notes of a rolled
// chord) or { t, pedal: true | false }. Every piece starts with 2 s of silence, for the room's noise.
import { LESSON } from '../js/lesson.js';

const START = 2;
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

class Writer {
  constructor(seed = 1) { this.t = START; this.events = []; this.rnd = random(seed); }
  note(midis, { dur = 0.5, vel = 80, gap = dur + 0.25, kind = 'single', spread = 0 } = {}) {
    this.events.push({ t: +this.t.toFixed(3), midis, dur, vel, kind, ...(spread ? { spread } : {}) });
    this.t += gap;
  }
  pedal(down) { this.events.push({ t: +this.t.toFixed(3), pedal: down }); }
  rest(s) { this.t += s; }
  pick(list) { return list[Math.floor(this.rnd() * list.length)]; }
  int(lo, hi) { return lo + Math.floor(this.rnd() * (hi - lo + 1)); }
  done() { return { events: this.events, seconds: Math.ceil(this.t + 1.5) }; }
}

const TRIADS = [[0, 4, 7], [0, 3, 7], [4, 7, 12], [3, 7, 12], [7, 12, 16], [7, 12, 15], [0, 4, 7, 10], [0, 3, 7, 10], [0, 4, 7, 11], [0, 3, 6]];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];

function singles(w, n, lo, hi, opts) { for (let i = 0; i < n; i++) w.note([w.int(lo, hi)], { vel: w.pick([45, 70, 95]), ...opts }); }
function chords(w, n, opts) {
  for (let i = 0; i < n; i++) {
    const root = w.int(48, 64), shape = w.pick(TRIADS), right = shape.map((x) => root + x);
    const both = w.rnd() < 0.4;
    const midis = both ? [root - 12 - w.pick([0, 0, 12 - 7]), ...right] : right;
    w.note([...new Set(midis)].sort((a, b) => a - b), { dur: 0.9, gap: 1.4, vel: w.pick([60, 80, 100]), kind: both ? 'two hands' : 'chord', ...opts });
  }
}
function repeats(w, midi, gap, n) { for (let i = 0; i < n; i++) w.note([midi], { dur: gap * 0.6, gap, kind: `repeat ${gap}s` }); w.rest(0.6); }
function scale(w, from, perSecond) {
  const keys = [];
  for (let o = 0; o < 2; o++) for (const s of MAJOR) keys.push(from + o * 12 + s);
  keys.push(from + 24);
  for (const m of [...keys, ...keys.slice(0, -1).reverse()]) w.note([m], { dur: 0.8 / perSecond, gap: 1 / perSecond, kind: `scale ${perSecond}/s` });
  w.rest(0.8);
}

export const SCRIPTS = {
  quick: {
    name: 'Quick check', about: 'Single notes, chords, repeats and a scale. About a minute.',
    make() {
      const w = new Writer(11);
      singles(w, 20, 36, 96, { gap: 0.7 });
      chords(w, 14);
      repeats(w, 60, 0.3, 8);
      scale(w, 60, 4);
      return w.done();
    },
  },
  singles: {
    name: 'Every key', about: 'Every white key from the bottom to the top, then 30 notes in random order. About a minute.',
    make() {
      const w = new Writer(12);
      for (let m = 21; m <= 108; m++) if (![1, 3, 6, 8, 10].includes(m % 12)) w.note([m], { dur: 0.45, gap: 0.65, vel: 75 });
      singles(w, 30, 28, 103, { gap: 0.7 });
      return w.done();
    },
  },
  chords: {
    name: 'Chords', about: 'Chords in one hand and two hands, some rolled, some with an octave inside. About two minutes.',
    make() {
      const w = new Writer(13);
      chords(w, 50);
      for (let i = 0; i < 10; i++) {
        const root = w.int(48, 62);
        w.note(w.pick(TRIADS).map((x) => root + x), { dur: 1, gap: 1.5, kind: 'rolled', spread: 0.04 });
      }
      for (let i = 0; i < 10; i++) {
        const root = w.int(48, 60);
        w.note([root, root + 4, root + 7, root + 12], { dur: 1, gap: 1.5, kind: 'with octave' });
      }
      return w.done();
    },
  },
  speed: {
    name: 'Repeats and speed', about: 'The same key struck again faster and faster, and scales at three speeds. About a minute.',
    make() {
      const w = new Writer(14);
      for (const gap of [0.5, 0.35, 0.25, 0.18]) for (const m of [43, 60, 76]) repeats(w, m, gap, 8);
      for (const speed of [3, 5, 8]) scale(w, 48, speed);
      return w.done();
    },
  },
  dynamics: {
    name: 'Soft and loud', about: 'Notes and chords from very soft to very loud. About 30 seconds.',
    make() {
      const w = new Writer(15);
      for (const vel of [12, 25, 45, 70, 100, 127]) {
        for (const m of [36, 55, 67, 84]) w.note([m], { vel, kind: `velocity ${vel}` });
        w.note([48, 60, 64, 67], { vel, dur: 0.8, gap: 1.3, kind: `velocity ${vel}` });
      }
      return w.done();
    },
  },
  pedal: {
    name: 'Sustain pedal', about: 'A legato scale, arpeggios and chord changes with the pedal down. About 30 seconds.',
    make() {
      const w = new Writer(16);
      w.pedal(true);
      for (const m of [60, 62, 64, 65, 67, 69, 71, 72, 71, 69, 67, 65, 64, 62, 60]) w.note([m], { dur: 0.35, gap: 0.4, kind: 'pedal scale' });
      w.pedal(false);
      w.rest(0.5);
      for (const root of [48, 53, 55, 48]) {
        w.pedal(true);
        for (const x of [0, 7, 12, 16, 19, 16, 12, 7]) w.note([root + x], { dur: 0.2, gap: 0.25, kind: 'pedal arpeggio' });
        w.pedal(false);
        w.rest(0.1);
      }
      w.rest(0.5);
      for (const c of [[48, 60, 64, 67], [53, 60, 65, 69], [55, 59, 62, 67], [48, 60, 64, 67]]) {
        w.pedal(true);
        w.note(c, { dur: 1.1, gap: 1.2, kind: 'pedal chord' });
        w.pedal(false);
        w.rest(0.05);
      }
      return w.done();
    },
  },
  tuning: {
    name: 'Tuning notes', about: 'The notes of Musia’s tuning, spaced the way the tuning expects. Lets a profile be learned from the recording. About 40 seconds.',
    make() {
      const w = new Writer(17);
      w.t = 2.4;
      for (const { midis, soft } of LESSON) w.note(midis, { dur: 1, gap: 1.9, vel: soft ? 20 : 80, kind: soft ? 'tuning soft' : midis.length > 1 ? 'tuning chord' : 'tuning note' });
      return w.done();
    },
  },
};

// Everything but the tuning notes, one after the other, for a session where several phones listen at once
SCRIPTS.all = {
  name: 'Everything', about: 'All the pieces above except the tuning notes, one after the other. About six minutes.',
  make() {
    const events = [];
    let t = 0;
    for (const id of ['quick', 'singles', 'chords', 'speed', 'dynamics', 'pedal']) {
      const part = SCRIPTS[id].make();
      for (const e of part.events) events.push({ ...e, t: +(e.t + t).toFixed(3) });
      t += part.seconds;
    }
    return { events, seconds: t };
  },
};

/** The script with its events made, by id. */
export function script(id) {
  const s = SCRIPTS[id];
  return s && { id, name: s.name, about: s.about, ...s.make() };
}

/** Each note of a script on its own: [{ midi, on, off, vel, kind, step }] in seconds, step = index of its event. */
export function notesOf({ events }) {
  const out = [];
  let step = 0;
  for (const e of events) {
    if (!e.midis) continue;
    e.midis.forEach((midi, j) => {
      const on = e.t + j * (e.spread ?? 0);
      out.push({ midi, on, off: e.t + e.dur, vel: e.vel, kind: e.kind, step });
    });
    step++;
  }
  return out;
}
