// Learns what one particular instrument sounds like through this phone's microphone.
//
// The player strikes a few single notes across the keyboard. For each one we measure
// how strong every overtone is and how far it is out of tune. The keys in between are
// filled in from their neighbours, so nine notes are enough for the whole keyboard.
import { MAX_HZ, N, Spectrum } from './spectrum.js';

export const LESSON = [36, 43, 48, 55, 60, 67, 72, 79, 84]; // fits a 61-key keyboard
const PARTIALS = 20;
const STIFF = 0.0003; // how much sharper than pure the overtones of a piano string are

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

/** Runs the lesson on live sound. onChange() is called whenever state, index or heard changes. */
export class Teacher {
  constructor(sampleRate, { lesson = LESSON, onChange = () => {} } = {}) {
    Object.assign(this, { sr: sampleRate, lesson, onChange });
    this.fft = new Spectrum(sampleRate);
    this.hop = Math.round(sampleRate / 47);
    this.ring = new Float32Array(N);
    this.fill = 0;
    this.sinceHop = 0;
    this.notes = [];
    this.index = 0;
    this.state = 'quiet'; // quiet | play | hold | release | done
    this.time = 0;
    this.since = 0;
    this.level = 0;
    this.problem = null; // why the last note wasn't used: 'other' | 'unclear'
    this.noise = new Float64Array(this.fft.bins);
    this.frames = 0;
    this.noisePeak = 0;
    this.recent = [];
  }

  get midi() { return this.lesson[this.index]; }

  #go(state) {
    this.state = state;
    this.since = this.time;
    this.frames = 0;
    this.onChange();
  }

  #next() {
    this.index++;
    this.#go(this.index < this.lesson.length ? 'play' : 'done');
  }

  /** Leave out a note the keyboard doesn't have. */
  skip() {
    if (this.state === 'quiet' || this.state === 'done') return;
    this.problem = null;
    this.recent = [];
    this.#next();
  }

  process(samples) {
    for (let i = 0; i < samples.length; i++) {
      this.ring[this.fill] = samples[i];
      this.fill = (this.fill + 1) % N;
      if (++this.sinceHop >= this.hop) {
        this.sinceHop = 0;
        this.time += this.hop / this.sr;
        this.#look();
      }
    }
  }

  #look() {
    const mag = this.fft.read(this.ring, this.fill);
    let peak = 0, sum = 0;
    for (let b = 4; b < mag.length; b++) { if (mag[b] > peak) peak = mag[b]; sum += mag[b]; }
    this.level = Math.min(1, Math.max(0, 1 + Math.log10(peak + 1e-9) / 4));
    const passed = this.time - this.since;

    if (this.state === 'quiet') {
      if (passed < 0.4) return; // the tap on the button, and the window filling up
      this.frames++;
      for (let b = 0; b < mag.length; b++) this.noise[b] += (mag[b] - this.noise[b]) / this.frames;
      this.noisePeak = Math.max(this.noisePeak, peak);
      if (passed > 1.9) { this.noiseSum = this.noise.reduce((a, b) => a + b, 0); this.#go('play'); }
    } else if (this.state === 'play') {
      // A strike: clearly louder than the room and than a few frames ago
      this.recent.push({ sum, mag: mag.slice() });
      if (this.recent.length > 6) this.recent.shift();
      const before = this.recent[0];
      if (this.recent.length === 6 && sum > this.noiseSum * 2 && sum > before.sum * 1.6 && peak > Math.max(0.0004, this.noisePeak * 2.5)) {
        this.before = before.mag;
        this.sound = new Float64Array(mag.length);
        this.peak = 0;
        this.#go('hold');
      }
    } else if (this.state === 'hold') {
      if (passed < 0.04) return;
      this.frames++;
      this.peak = Math.max(this.peak, peak);
      for (let b = 0; b < mag.length; b++) this.sound[b] += (mag[b] - this.sound[b]) / this.frames;
      if (passed > 0.5) {
        // Take away the room and whatever was still ringing from the note before
        for (let b = 0; b < mag.length; b++) this.sound[b] = b < 4 ? 0 : Math.max(0, this.sound[b] - Math.max(this.noise[b], this.before[b] * 0.7));
        const note = measure(this.sound, this.midi, this.sr);
        this.problem = note.problem ?? null;
        if (!note.problem) this.notes.push({ ...note, peak: this.peak });
        this.held = this.peak;
        this.recent = [];
        this.#go('release');
      }
    } else if (this.state === 'release') {
      // Wait for the note to fade, so it doesn't get mixed into the next one
      if (passed > 0.25 && (peak < this.held * 0.2 || passed > 2)) {
        if (this.problem) this.#go('play');
        else this.#next();
      }
    }
  }

  /** What was learned, ready to be stored and given to the Detector. */
  result() {
    const { notes } = this;
    if (notes.length < 4) return null;
    const mid = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
    const offset = mid(notes.map((n) => n.cents));
    // Ignore sounds well below the softest note played, and the noise of the room
    const gate = Math.max(this.noisePeak * 2, Math.min(...notes.map((n) => n.peak)) * 0.05);
    const round = (x, d) => +x.toPrecision(d);
    return {
      a4: Math.round(440 * 2 ** (offset / 1200) * 10) / 10,
      sensitivity: Math.round(20 * Math.min(1, Math.max(0, Math.log(gate / 0.02) / Math.log(0.02)))) / 20,
      notes: notes.map((n) => ({ midi: n.midi, cents: round(n.cents - offset, 3), stiff: round(n.stiff, 3), off: n.off.map((x) => round(x, 3)), amps: n.amps.map((a) => round(a, 3)) })),
    };
  }
}

/** Measure one recorded note, or say why it can't be the one we asked for. */
export function measure(mag, midi, sr) {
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
  const fitAs = (m, stiff, step = 1, from = 1) => {
    let e = 0;
    for (let h = from; h <= PARTIALS; h += step) {
      const f = partial(freqOf(m, 440), h, stiff);
      if (f > MAX_HZ) break;
      e += energyAt(f, 0.012);
    }
    return e / total;
  };
  // Real strings are stiff, electronic sounds often aren't: use whichever suits
  const guess = (m) => [0, 0.00015, STIFF, 0.0006].map((stiff) => ({ stiff, e: fitAs(m, stiff) })).reduce((x, y) => (y.e > x.e ? y : x));
  const { e: own, stiff: first } = guess(midi);
  let best = midi, most = own * 1.15;
  for (let d = -11; d <= 11; d++) {
    const e = d ? guess(midi + d).e : 0;
    if (e > most) { best = midi + d; most = e; }
  }
  if (best !== midi) return { problem: 'other' };
  if (own < 0.45) return { problem: 'unclear' };
  // A key whose own pitch is the 2nd or 3rd overtone leaves the ones in between empty; an octave too low fills the gaps
  const odd = fitAs(midi, first, 2, 1), between = fitAs(midi, first, 3, 1) + fitAs(midi, first, 3, 2);
  if (Math.min(odd, between) < 0.02 * own || fitAs(midi, first, 1, 0.5) > 0.3 * own) return { problem: 'other' };

  let f0 = freqOf(midi, 440), stiff = first, found, loudest;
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
  const cents = 1200 * Math.log2(f0 / freqOf(midi, 440));
  return { midi, cents: Math.max(-60, Math.min(60, cents)), stiff, off, amps: found.map((p) => p.amp / loudest) };
}
