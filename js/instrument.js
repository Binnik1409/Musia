// Learns what one particular instrument sounds like through this phone's microphone.
//
// The player strikes a few single notes across the keyboard (see lesson.js). For each one we
// measure how strong every overtone is and how far it is out of tune. The keys in between
// are filled in from their neighbours, so nine notes are enough for the whole keyboard.
import { MAX_HZ, N } from './spectrum.js';

const PARTIALS = 20;
const STIFF = 0.0003; // how much sharper than pure the overtones of a piano string are
const CLIMB = 0.9; // how nearly a higher key must explain a sound to be preferred, see measure()

/** Strength of overtone h for an ordinary piano. */
function usual(midi, h, f) {
  const slope = 0.28 + 0.75 * Math.min(1, Math.max(0, (midi - 40) / 45));
  // Phone speakers and mics lose the deepest frequencies
  return Math.exp(-slope * (h - 1)) / Math.sqrt(1 + (110 / f) ** 4);
}
const freqOf = (midi, a4) => a4 * 2 ** ((midi - 69) / 12);
const partial = (f0, h, stiff) => h * f0 * Math.sqrt(1 + stiff * h * h);

/**
 * Returns sound(midi, a4) -> [{ f, amp }], the overtones of any key.
 * Without notes it is an ordinary piano.
 */
export function soundOf(notes) {
  if (!notes?.length) {
    return (midi, a4) => {
      const out = [];
      for (let h = 1; h <= 14; h++) {
        const f = partial(freqOf(midi, a4), h, STIFF);
        if (f > MAX_HZ) break;
        out.push({ f, amp: usual(midi, h, f) });
      }
      return out;
    };
  }
  // Store each lesson as its difference from an ordinary piano: that carries over to other keys best
  const known = [...notes].sort((a, b) => a.midi - b.midi).map((n) => {
    const base = n.amps.map((_, i) => usual(n.midi, i + 1, partial(freqOf(n.midi, 440), i + 1, STIFF)));
    const size = (v) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
    const a = size(n.amps), b = size(base);
    return { ...n, diff: n.amps.map((x, i) => Math.max(-5, Math.min(7, Math.log(Math.max(x / a, 1e-3) / (base[i] / b))))) };
  });
  return (midi, a4) => {
    let j = known.findIndex((n) => n.midi >= midi);
    if (j < 0) j = known.length - 1;
    const hi = known[j], lo = hi.midi > midi && j > 0 ? known[j - 1] : hi;
    const t = hi === lo ? 0 : (midi - lo.midi) / (hi.midi - lo.midi);
    const mix = (a, b) => (a === undefined ? b : b === undefined ? a : a + (b - a) * t);
    const f0 = freqOf(midi, a4) * 2 ** (mix(lo.cents, hi.cents) / 1200);
    const stiff = mix(lo.stiff, hi.stiff);
    const out = [];
    for (let h = 1; h <= PARTIALS; h++) {
      const f = partial(f0, h, stiff) * (1 + (mix(lo.off[h - 1], hi.off[h - 1]) ?? 0));
      const d = mix(lo.diff[h - 1], hi.diff[h - 1]);
      if (f > MAX_HZ || d === undefined) break;
      out.push({ f, amp: usual(midi, h, f) * Math.exp(d) });
    }
    return out;
  };
}

/** How much of a sound lies on the overtones of any of these keys, from 0 to 1: noise is low, notes are high. */
export function tonality(mag, midis, sr, a4 = 440, sound = soundOf()) {
  let total = 0, on = 0;
  const near = new Uint8Array(mag.length);
  for (const m of midis) {
    for (const { f } of sound(m, a4)) {
      if (f > MAX_HZ) break;
      const c = (f * N) / sr, r = Math.max(1.5, c * 0.015);
      for (let b = Math.max(0, Math.ceil(c - r)); b <= Math.min(mag.length - 1, c + r); b++) near[b] = 1;
    }
  }
  for (let b = 0; b < mag.length; b++) { const e = mag[b] * mag[b]; total += e; if (near[b]) on += e; }
  return total ? on / total : 0;
}

/**
 * Measure one recorded note, or say why it can't be the one we asked for: { problem, by }, where by
 * is how many keys too high it was, if that is clear. tune is how many cents the whole
 * instrument is off; leave it out for the first note, when that isn't known yet.
 */
export function measure(mag, midi, sr, tune = null, trust = false) {
  const bin = (f) => (f * N) / sr;
  let total = 0;
  for (const m of mag) total += m * m;

  // How much of the sound lies on the overtones of a given key?
  const energyAt = (f, wide) => {
    const c = bin(f), r = Math.max(1.3, c * wide);
    let e = 0;
    for (let b = Math.max(0, Math.ceil(c - r)); b <= Math.min(mag.length - 1, c + r); b++) e += mag[b] * mag[b];
    return e;
  };
  let a4 = 440 * 2 ** ((tune ?? 0) / 1200);
  const fitAs = (m, stiff, step = 1, from = 1) => {
    let e = 0;
    for (let h = from; h <= PARTIALS; h += step) {
      const f = partial(freqOf(m, a4), h, stiff);
      if (f > MAX_HZ) break;
      e += energyAt(f, 0.012);
    }
    return e / total;
  };
  // Real strings are stiff, electronic sounds often aren't: use whichever suits
  const guess = (m) => [0, 0.00015, STIFF, 0.0006].map((stiff) => ({ stiff, e: fitAs(m, stiff) })).reduce((x, y) => (y.e > x.e ? y : x));
  if (tune === null) {
    const tried = [0, -15, 15, -30, 30, -45, 45].map((cents) => { a4 = 440 * 2 ** (cents / 1200); return { a4, e: guess(midi).e }; });
    a4 = tried.reduce((x, y) => (y.e > x.e * 1.02 ? y : x)).a4;
  }
  const { e: own, stiff: first } = guess(midi);
  const fit = new Map([[midi, own]]);
  const fitOf = (m) => (m < 21 || m > 108 ? 0 : fit.get(m) ?? fit.set(m, guess(m).e).get(m));
  let best = midi, most = own * 1.15;
  for (let d = -24; d <= 24; d++) {
    const e = d ? fitOf(midi + d) : 0;
    if (e > most) { best = midi + d; most = e; }
  }
  // A key an octave or a twelfth lower has every overtone of the one played, and a few more. If a higher key
  // explains nearly as much, that is the one that was played: otherwise "too far to the left" would point the wrong way
  for (let moved = true; moved && best !== midi;) {
    moved = false;
    for (const up of [28, 24, 19, 12]) {
      if (fitOf(best + up) > fitOf(best) * CLIMB) { best += up; moved = true; break; }
    }
  }
  // After a few tries the tuning trusts the player and takes any clear note as the key asked for, except one an
  // octave (or a twelfth, or two octaves) away: learning that as this key would spoil the whole tuning
  const octave = [12, 19, 24, 28].includes(Math.abs(best - midi));
  if (best !== midi && fitOf(best) >= 0.45 && (octave || !trust)) return { problem: 'other', by: best - midi };
  if ((best !== midi && !trust) || own < (trust ? 0.15 : 0.45)) return { problem: 'unclear' };
  // A key whose own pitch is the 2nd or 3rd overtone leaves the ones in between empty; an octave too low fills the gaps.
  // Through a phone, low keys can have almost nothing on their own pitch and the odd overtones, so only refuse
  // when those are really empty
  const odd = fitAs(midi, first, 2, 1), between = fitAs(midi, first, 3, 1) + fitAs(midi, first, 3, 2);
  if (odd < 0.003 * own) return { problem: 'other', by: 12 };
  if (between < 0.003 * own) return { problem: 'other', by: 19 };
  if (fitAs(midi, first, 1, 0.5) > 0.3 * own) return { problem: 'other', by: -12 };

  let f0 = freqOf(midi, a4), stiff = first, found, loudest;
  for (const wide of [0.015, 0.006]) { // find the overtones roughly, then again from the better pitch
    found = [];
    for (let h = 1; h <= PARTIALS; h++) {
      const want = bin(partial(f0, h, stiff));
      if (want > mag.length - 3) break;
      const r = Math.max(1.5, want * wide);
      let top = Math.round(want);
      for (let b = Math.max(1, Math.ceil(want - r)); b <= Math.min(mag.length - 2, want + r); b++) if (mag[b] > mag[top]) top = b;
      const [a, b, c] = [mag[top - 1], mag[top], mag[top + 1]].map((x) => Math.log(x + 1e-12));
      const bend = a - 2 * b + c;
      const at = top + (bend < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / bend)) : 0);
      found.push({ h, f: (at * sr) / N, amp: mag[top] });
    }
    loudest = Math.max(...found.map((p) => p.amp));
    // Pitch and string stiffness from the overtones that stand out: (f/h)^2 = f0^2 (1 + stiff h^2)
    const clear = found.filter((p) => p.amp > loudest * 0.05);
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const { h, f, amp } of clear) {
      const w = amp * h * h, x = h * h, y = (f / h) ** 2;
      sw += w; sx += w * x; sy += w * y; sxx += w * x * x; sxy += w * x * y;
    }
    const det = sw * sxx - sx * sx;
    const slope = clear.length > 3 && det > 0 ? (sw * sxy - sx * sy) / det : -1;
    const square = (sy - slope * sx) / sw;
    if (slope >= 0 && slope <= 0.002 * square) {
      f0 = Math.sqrt(square);
      stiff = slope / square;
    } else {
      // Too few to tell the stiffness: go by the lowest ones, where it hardly matters
      const low = clear.filter((p) => p.h <= 6);
      const use = low.length ? low : clear;
      stiff = first;
      f0 = use.reduce((s, p) => s + (p.amp * p.f) / partial(1, p.h, stiff), 0) / use.reduce((s, p) => s + p.amp, 0);
    }
  }
  // Electronic sounds can have strong overtones that don't follow the rule: note how far off they are
  const off = found.map(({ h, f, amp }) => {
    const rule = partial(f0, h, stiff);
    return amp > loudest * 0.05 && Math.abs(bin(f - rule)) > 0.5 ? f / rule - 1 : 0;
  });
  const cents = 1200 * Math.log2(f0 / freqOf(midi, 440)), away = cents - (tune ?? 0);
  if (Math.abs(away) > 55) {
    if (!trust) return { problem: 'other', by: Math.sign(away) };
    // Trusted, but far from the key's pitch: keep its sound, not its tuning
    return { midi, cents: tune ?? 0, stiff, off: off.map(() => 0), amps: found.map((p) => p.amp / loudest) };
  }
  return { midi, cents, stiff, off, amps: found.map((p) => p.amp / loudest) };
}
