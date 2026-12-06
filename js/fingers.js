// Suggests which finger plays each note.
//
// For every pair of fingers there are distances that feel relaxed, comfortable or just possible. We
// look for the fingers for a whole hand's part that add up to the least strain, also counting
// awkward things such as the thumb on a black key or jumps. The approach and the table of
// distances follow Parncutt and others, "An ergonomic model of keyboard fingering" (1997).

const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);

// In semitones, for the right hand going up: [possible, comfortable, relaxed, relaxed, comfortable, possible]
const SPAN = {
  12: [-5, -3, 1, 5, 8, 10], 13: [-4, -2, 3, 7, 10, 12], 14: [-3, -1, 5, 9, 12, 14], 15: [-1, 1, 7, 10, 13, 15],
  23: [1, 1, 1, 2, 3, 5], 24: [1, 1, 3, 4, 5, 7], 25: [2, 2, 5, 6, 8, 10],
  34: [1, 1, 1, 2, 2, 4], 35: [1, 1, 3, 4, 5, 7], 45: [1, 1, 1, 2, 3, 5],
};
export const SIZES = { small: -1, medium: 0, large: 1 };
// What else makes a fingering awkward, and how much. Tuned on scales and on scores with printed fingering.
export const COST = {
  repeat: 4, hop: 20, hopFar: 0.25, near: 1, nearOther: 1.8, far: 2.2, farOther: 2, outside: 0.5, never: 8,
  pass: 3.75, passBlackThumb: 6, passFromBlack: -0.5, passFifth: 4, passSecond: 0.5, cross: 9, third: 1.5,
  fourth: 0.65, fifth: 0.6, blackThumb: 6.5, blackFifth: 0.6, reuse: 1.5, reuseOn: 2.6, change: 1.8, shift: 0.5, shiftFar: 0.5,
};
const FIXED = 60; // the cost of ignoring a finger that the player or the score asks for

/** Ways to put fingers on n keys at once, from low to high. */
const GRIPS = [[]];
for (let n = 1; n <= 5; n++) {
  const all = [];
  const add = (from, list) => { if (list.length === n) all.push(list); else for (let f = from; f <= 5; f++) add(f + 1, [...list, f]); };
  add(1, []);
  GRIPS.push(all);
}

class Hand {
  constructor(size) {
    this.memo = new Map();
    this.size = size;
  }

  /** The strain of going from one key and finger to another; chord means both at once. */
  pair(a, f, b, g, chord) {
    const k = (((a - b + 64) * 6 + f) * 6 + g) * 8 + (isBlack(a) ? 4 : 0) + (isBlack(b) ? 2 : 0) + (chord ? 1 : 0);
    let v = this.memo.get(k);
    if (v === undefined) this.memo.set(k, (v = this.#strain(a, f, b, g, chord)));
    return v;
  }

  #strain(a, f, b, g, chord) {
    if (a === b) return f === g ? 0 : chord ? 50 : COST.repeat; // the same key again: keep the finger
    if (f === g) return chord ? 50 : COST.hop + Math.min(6, Math.abs(a - b) * COST.hopFar); // one finger has to hop
    // Look at it from the lower finger number
    const [lo, hi, d] = f < g ? [f, g, b - a] : [g, f, a - b];
    const [p0, c0, r0, r1, c1, p1] = SPAN[lo * 10 + hi], s = this.size;
    let v = 0;
    if (d < r0) v += (r0 - d) * (lo === 1 ? COST.near : COST.nearOther);
    if (d > r1 + s) v += (d - r1 - s) * (lo === 1 ? COST.far : COST.farOther) * (chord ? 0.6 : 1);
    if (d < c0) v += (c0 - d) * COST.outside;
    if (d > c1 + s) v += (d - c1 - s) * COST.outside;
    if (d < p0 || d > p1 + s) v += COST.never;
    if (!chord) {
      // The thumb passing under, or a finger crossing over it: fine on white keys, hard when the thumb lands on a black one
      if (lo === 1 && d < 0) v += COST.pass + (isBlack(f === 1 ? a : b) ? COST.passBlackThumb : isBlack(f === 1 ? b : a) ? COST.passFromBlack : 0) + (hi === 5 ? COST.passFifth : hi === 2 ? COST.passSecond : 0);
      if (lo > 1 && d < 0) v += COST.cross; // other fingers don't cross each other
      if (lo === 3 && hi === 4 && isBlack(f === 3 ? a : b) && !isBlack(f === 3 ? b : a)) v += COST.third;
    }
    return v;
  }
}

/** Strain of a chord, or a single note, on its own. */
function ownStrain(hand, keys, grip) {
  let v = 0;
  for (let i = 0; i < keys.length; i++) {
    const f = grip[i];
    if (f === 4) v += COST.fourth;
    if (f === 5) v += COST.fifth;
    if (isBlack(keys[i])) v += (keys.length > 1 ? 0.5 : 1) * (f === 1 ? COST.blackThumb : f === 5 ? COST.blackFifth : 0);
    for (let j = i + 1; j < keys.length; j++) v += hand.pair(keys[i], f, keys[j], grip[j], true);
  }
  return v;
}

/**
 * notes: one hand's notes in order, with { midi, start, dur } and optionally want, the finger that is asked for.
 * Sets finger on each of them. beat is the length of a beat in the same unit as start, bpm the tempo.
 */
function fingerHand(notes, left, { size, beat, bpm }) {
  const hand = new Hand(size), steps = [];
  for (const n of notes) {
    const last = steps.at(-1);
    if (last && n.start - last.start < beat / 16) last.notes.push(n); else steps.push({ start: n.start, notes: [n] });
  }
  for (const s of steps) {
    // The left hand is the right hand in a mirror; D is the middle of the pattern of black keys
    const key = (n) => (left ? 124 - n.midi : n.midi);
    const byKey = new Map();
    for (const n of s.notes) { n.finger = undefined; const k = key(n); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(n); }
    let keys = [...byKey.keys()].sort((a, b) => a - b);
    // More than five keys: the outer ones keep their own fingers, two in the middle can share one
    if (keys.length > 5) keys = [...keys.slice(0, 2), ...keys.slice(-3)];
    Object.assign(s, { keys, owners: keys.map((k) => byKey.get(k)), grips: GRIPS[keys.length] });
    s.own = s.grips.map((g) => ownStrain(hand, keys, g) + s.owners.reduce((v, list, i) => v + (list.some((n) => n.want && n.want !== g[i]) ? FIXED : 0), 0));
    s.ends = s.owners.map((list) => Math.max(...list.map((n) => n.start + n.dur)));
  }

  /** The strain between two steps: the closest keys count, and everything is easier with more time. */
  const move = (p, gp, s, gs) => {
    const seconds = ((s.start - p.start) / beat) * (60 / bpm), rest = s.start - Math.max(...p.ends);
    const ease = rest >= beat * 0.9 ? 0.25 : seconds > 1.2 ? 0.6 : 1;
    let sum = 0, n = 0;
    for (let i = 0; i < p.keys.length; i++) for (let j = 0; j < s.keys.length; j++) {
      const single = p.keys.length * s.keys.length === 1, edge = single || i === 0 || j === 0 || i === p.keys.length - 1 || j === s.keys.length - 1;
      if (!edge) continue;
      let v = hand.pair(p.keys[i], gp[i], s.keys[j], gs[j], false);
      // A key that is still held keeps its finger
      if (p.ends[i] > s.start + beat / 12) { if (gp[i] === gs[j] && p.keys[i] !== s.keys[j]) v += 30; v += 0.5 * Math.min(v, 10); }
      sum += Math.min(v, 45);
      n++;
    }
    // From chord to chord the whole hand moves, so the shape of each chord matters more than the way there
    const block = p.keys.length > 2 && s.keys.length > 2 ? 0.3 : p.keys.length > 1 && s.keys.length > 1 ? 0.6 : 1;
    return (sum / Math.sqrt(n)) * ease * block;
  };
  /** Three in a row: a hand that has to change its position twice, or a finger reused for another key. */
  const turn = (a, ga, b, gb, c, gc) => {
    if (a.keys.length > 1 || b.keys.length > 1 || c.keys.length > 1) return 0;
    const [x, y, z] = [a.keys[0], b.keys[0], c.keys[0]], [f, g, h] = [ga[0], gb[0], gc[0]];
    if (c.start - a.start > beat * 3) return 0;
    let v = 0;
    if (f === h && x !== z) v += COST.reuse + (Math.sign(y - x) === Math.sign(z - y) && g !== 1 ? COST.reuseOn : 0);
    if (x === z && f !== h) v += COST.change;
    if (f !== h && x !== z) {
      const [lo, hi, d] = f < h ? [f, h, z - x] : [h, f, x - z], [, c0, , , c1] = SPAN[lo * 10 + hi];
      if (d < c0 || d > c1 + size) v += COST.shift + Math.min(3, (d < c0 ? c0 - d : d - c1 - size) * COST.shiftFar);
    }
    return v;
  };

  // The cheapest way to reach each pair of grips, step by step
  let cost = null;
  const back = [];
  steps.forEach((s, i) => {
    if (!i) { cost = [s.own.slice()]; return; } // cost[grip before][grip now]
    const p = steps[i - 1], pp = steps[i - 2], next = p.grips.map(() => new Float64Array(s.grips.length)), from = p.grips.map(() => new Uint8Array(s.grips.length));
    for (let b = 0; b < p.grips.length; b++) for (let c = 0; c < s.grips.length; c++) {
      const m = move(p, p.grips[b], s, s.grips[c]) + s.own[c];
      let best = Infinity, arg = 0;
      for (let a = 0; a < cost.length; a++) {
        const v = cost[a][b] + (pp ? turn(pp, pp.grips[a], p, p.grips[b], s, s.grips[c]) : 0);
        if (v < best) { best = v; arg = a; }
      }
      next[b][c] = best + m;
      from[b][c] = arg;
    }
    back.push(from);
    cost = next;
  });
  if (!steps.length) return;
  let b = 0, c = 0;
  cost.forEach((row, x) => row.forEach((v, y) => { if (v < cost[b][c]) { b = x; c = y; } }));
  for (let i = steps.length - 1; i >= 0; i--) {
    steps[i].owners.forEach((list, k) => { for (const n of list) n.finger = steps[i].grips[c][k]; });
    if (!i) break;
    const a = back[i - 1][b][c];
    c = b;
    b = a;
  }
}

/** notes of both hands, sorted by start. Sets note.finger; note.want, if there, is kept to where a hand can do it. */
export function setFingers(notes, { size = 'medium', beat = 48, bpm = 90 } = {}) {
  for (const h of ['R', 'L']) fingerHand(notes.filter((n) => n.hand === h), h === 'L', { size: SIZES[size] ?? 0, beat, bpm });
}
