// Hears piano notes in raw microphone samples.
//
// Every ~21 ms the last ~170 ms of sound is turned into a spectrum, which is then
// explained as a mix of 88 "what this key sounds like" templates (non-negative
// matrix factorisation with a fixed dictionary). A key counts as *struck* when its
// share of the mix jumps up, so notes that are merely still ringing don't count.

import { N, Spectrum } from './spectrum.js';
import { soundOf } from './instrument.js';

const LOW = 28, HIGH = 103; // E1..G7
const KEYS = HIGH - LOW + 1;
const ITER = 24;
// How big a jump must be, relative to recent loudness, to count as a strike
const T_SINGLE = 0.15, T_CHORD = 0.09, T_MASKED = 0.06, T_OTHER = 0.45;
// Frames in a row it must hold: wanted notes should feel instant, while a note is
// only called wrong once the first clatter of the attack has settled
const HOLD_WANT = 2, HOLD_OTHER = 4;
const HARMONIC = [12, 19, 24, 28, 31, 34, 36];

export const harmonicallyRelated = (a, b) => HARMONIC.includes(Math.abs(a - b));

export class Detector {
  constructor(sampleRate, { a4 = 440, sensitivity = 0.5, notes, ease } = {}) {
    this.sr = sampleRate;
    this.hop = Math.round(sampleRate / 47);
    this.ring = new Float32Array(N);
    this.fill = 0;
    this.sinceHop = 0;
    this.expected = new Set();
    this.time = 0;
    this.setSensitivity(sensitivity);
    this.fft = new Spectrum(sampleRate);
    this.bins = this.fft.bins;
    this.mag = this.fft.mag;
    this.setInstrument({ a4, notes, ease });
    this.act = new Float64Array(KEYS);
    this.ref = new Float64Array(KEYS);
    this.rise = new Float64Array(KEYS);
    this.hold = new Uint8Array(KEYS);
    this.absorbUntil = 0;
    this.lastOnset = new Float64Array(KEYS).fill(-1);
    this.loud = 0;      // recent loudness, decays slowly
    this.level = 0;     // for the mic meter, 0..1
  }

  setSensitivity(s) {
    this.gate = 0.02 * Math.pow(0.02, s); // s=0 only loud playing, s=1 very soft
  }

  /** Work out what each key looks like in the spectrum; notes are what instrument.js learned, if anything. */
  setInstrument({ a4 = 440, notes, ease = 1 } = {}) {
    this.ease = ease; // below 1, chords are accepted more easily
    const { bins, sr, fft } = this;
    const { shape, R, Q } = fft.tone();
    const sound = soundOf(notes);
    this.T = [];
    for (let k = 0; k < KEYS; k++) {
      const t = new Float64Array(bins);
      let lo = bins, hi = 0;
      for (const { f, amp } of sound(LOW + k, a4)) {
        const c = (f * N) / sr;
        for (let b = Math.max(0, Math.ceil(c - R)); b <= Math.min(bins - 1, Math.floor(c + R)); b++) {
          t[b] += amp * shape[Math.round((b - c + R) * Q)];
          if (b < lo) lo = b;
          if (b > hi) hi = b;
        }
      }
      let sum = 0;
      for (let b = 0; b < bins; b++) { t[b] = Math.pow(t[b], 0.7); sum += t[b]; }
      for (let b = 0; b < bins; b++) t[b] /= sum;
      this.T.push({ w: t.subarray(lo, hi + 1), lo });
    }
  }

  /** Feed samples; returns [{ midi, strength, time }] for keys that were just struck. */
  process(samples) {
    const out = [];
    for (let i = 0; i < samples.length; i++) {
      this.ring[this.fill] = samples[i];
      this.fill = (this.fill + 1) % N;
      if (++this.sinceHop >= this.hop) {
        this.sinceHop = 0;
        this.#analyse(out);
      }
    }
    return out;
  }

  #analyse(out) {
    this.time += this.hop / this.sr;
    this.fft.read(this.ring, this.fill);
    const { mag, bins, act } = this;

    let peak = 0;
    for (let b = 4; b < bins; b++) if (mag[b] > peak) peak = mag[b];
    this.level = Math.min(1, Math.max(0, 1 + Math.log10(peak + 1e-9) / 4));

    // Compressing the spectrum stops one loud partial from dominating
    let total = 0;
    for (let b = 0; b < bins; b++) { mag[b] = b < 4 ? 0 : Math.pow(mag[b], 0.7); total += mag[b]; }

    const gate = Math.pow(this.gate, 0.7);
    if (Math.pow(peak, 0.7) < gate) act.fill(0);
    else this.#explain(total);

    let max = 0;
    for (let k = 0; k < KEYS; k++) if (act[k] > max) max = act[k];
    this.loud = Math.max(max, this.loud * 0.985);

    const { ref, rise, hold, lastOnset, expected } = this;
    for (let k = 0; k < KEYS; k++) rise[k] = act[k] - ref[k];
    const absorbing = this.time < this.absorbUntil;

    for (let k = 0; k < KEYS; k++) {
      const midi = LOW + k, a = act[k], want = expected.has(midi);
      const since = this.time - lastOnset[k];
      if (!absorbing && since > 0.1) {
        const jumped = a > gate * 1.2 && rise[k] > this.#threshold(midi, want) * this.loud && a > ref[k] * 1.35;
        hold[k] = jumped && !this.#isEcho(k) ? hold[k] + 1 : 0;
        if (hold[k] >= (want ? HOLD_WANT : HOLD_OTHER)) {
          hold[k] = 0;
          lastOnset[k] = this.time;
          ref[k] = a;
          out.push({ midi, strength: rise[k] / this.loud, time: this.time });
          continue;
        }
      }
      // The level a new strike has to beat: drops at once, climbs slowly,
      // except while a strike is still swelling
      if (a < ref[k] || absorbing || since < 0.12) ref[k] = since < 0.12 ? Math.max(ref[k], a) : a;
      else if (!hold[k]) ref[k] += (a - ref[k]) * 0.08;
    }
  }

  #threshold(midi, want) {
    if (!want) return T_OTHER;
    if (this.expected.size === 1) return T_SINGLE;
    // Notes an octave or twelfth above another chord note blend into it
    for (const d of [12, 19, 24, 31]) if (this.expected.has(midi - d)) return T_MASKED * this.ease;
    return T_CHORD * this.ease;
  }

  /** True if this key's jump is better explained by another key that wasn't asked for. */
  #isEcho(k) {
    const { rise, expected } = this;
    const beats = (b, share) => {
      if (b < 0 || b >= KEYS || rise[b] <= share * rise[k]) return false;
      const m = LOW + b;
      // A key that is itself just the overtone of a wanted note proves nothing
      return ![0, 12, 19, 24].some((d) => expected.has(m - d));
    };
    return beats(k - 1, 0.9) || beats(k + 1, 0.9) || beats(k - 12, 0.22) || beats(k - 19, 0.4) || beats(k - 24, 0.4);
  }

  /** Treat everything sounding right now as old news (called when a step is completed). */
  absorb(seconds = 0.08) {
    this.absorbUntil = this.time + seconds;
  }

  #explain(total) {
    const { mag, bins, T, act } = this;
    const model = (this.model ||= new Float64Array(bins));
    const ratio = (this.ratio ||= new Float64Array(bins));
    act.fill(total / KEYS);
    for (let it = 0; it < ITER; it++) {
      model.fill(1e-7);
      for (let k = 0; k < KEYS; k++) {
        const a = act[k];
        if (a < 1e-6) continue;
        const { w, lo } = T[k];
        for (let i = 0; i < w.length; i++) model[lo + i] += a * w[i];
      }
      for (let b = 0; b < bins; b++) ratio[b] = mag[b] / model[b];
      for (let k = 0; k < KEYS; k++) {
        if (act[k] < 1e-6) continue;
        const { w, lo } = T[k];
        let s = 0;
        for (let i = 0; i < w.length; i++) s += w[i] * ratio[lo + i];
        act[k] *= s;
      }
    }
  }
}
