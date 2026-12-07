// Hears piano notes in raw microphone samples.
//
// Every ~21 ms the last ~170 ms of sound is turned into a spectrum, which is then
// explained as a mix of 88 "what this key sounds like" templates (non-negative
// matrix factorisation with a fixed dictionary). A key counts as *struck* when its
// share of the mix jumps up, so notes that are merely still ringing don't count.
//
// Three helpers sit on top of that:
// - a short ~43 ms spectrum catches a key struck again while it is still ringing,
//   which the long one is too slow to see;
// - the pitch of clear notes is measured, and the templates follow when the whole
//   keyboard turns out to be sharp or flat;
// - wanted notes that began just before they were asked for, or that sound but are
//   hidden under the rest of a chord, are still accepted.

import { MAX_HZ, N, Spectrum } from './spectrum.js';
import { soundOf } from './instrument.js';

export const LOW = 21, HIGH = 108; // A0..C8, the whole piano
const KEYS = HIGH - LOW + 1;
const ITER = 24;
// How big a jump must be, relative to recent loudness, to count as a strike
const T_SINGLE = 0.15, T_CHORD = 0.09, T_MASKED = 0.06, T_OTHER = 0.45;
// Frames in a row it must hold: wanted notes should feel instant, while a note is
// only called wrong once the first clatter of the attack has settled
const HOLD_WANT = 2, HOLD_OTHER = 4;
const HARMONIC = [12, 19, 24, 28, 31, 34, 36];
// The short spectrum: a wanted key whose own overtones grow this much within ~40 ms was struck again
const SHORT = 2048, FLUX = 0.3;
// A chord note that sounds this strongly, relative to recent loudness, after others of the chord were heard
const SOUNDING = 0.16;
// How much softer than the sensitivity allows a note that was asked for may be, as long as it is above the room's noise
const WANT_GATE = 0.25;
// Following the pitch: measurements needed, and the smallest correction worth making (cents)
const PITCH_COUNT = 5, PITCH_MOVE = 6, PITCH_MAX = 80;

export const harmonicallyRelated = (a, b) => HARMONIC.includes(Math.abs(a - b));

export class Detector {
  constructor(sampleRate, { a4 = 440, sensitivity = 0.5, notes, ease, follow = true } = {}) {
    this.sr = sampleRate;
    this.hop = Math.round(sampleRate / 47);
    this.ring = new Float32Array(N);
    this.fill = 0;
    this.sinceHop = 0;
    this.expected = new Set();
    this.time = 0;
    this.setSensitivity(sensitivity);
    this.fft = new Spectrum(sampleRate);
    this.short = new Spectrum(sampleRate, SHORT);
    this.bins = this.fft.bins;
    this.mag = this.fft.mag;
    this.follow = follow; // follow the pitch of the keyboard
    this.setInstrument({ a4, notes, ease });
    this.act = new Float64Array(KEYS);
    this.ref = new Float64Array(KEYS);
    this.rise = new Float64Array(KEYS);
    this.hold = new Uint8Array(KEYS);
    this.flux = new Float64Array(KEYS);
    this.past = [new Float64Array(this.short.bins), new Float64Array(this.short.bins)];
    this.absorbUntil = 0;
    this.lastOnset = new Float64Array(KEYS).fill(-1);
    this.lastWanted = new Float64Array(KEYS).fill(-1); // when a key was last heard while it was wanted
    this.riseAt = new Float64Array(KEYS).fill(-1);     // when a key last jumped up, heard or not
    this.atExpect = new Float64Array(KEYS);            // how strongly each key sounded when the notes were asked for
    this.chordAt = -1;                                 // when the first note of the wanted chord was heard
    this.queue = [];
    this.loud = 0;      // recent loudness, decays slowly
    this.level = 0;     // for the mic meter, 0..1
    this.floor = 0;     // the noise of the room, followed as it changes
    this.pitch = [];
    this.checks = [];
  }

  setSensitivity(s) {
    this.gate = 0.02 * Math.pow(0.02, s); // s=0 only loud playing, s=1 very soft
  }

  /** How many cents the keyboard has turned out to be away from what it was tuned to. */
  get drift() { return this.shift; }

  /** Work out what each key looks like in the spectrum; notes are what instrument.js learned, if anything. */
  setInstrument({ a4 = 440, notes, ease = 1 } = {}) {
    this.ease = ease; // below 1, chords are accepted more easily
    this.base = { a4, notes };
    this.shift = 0;
    this.#build();
  }

  #build() {
    const { bins, sr, fft } = this;
    const { shape, R, Q } = fft.tone();
    const sound = soundOf(this.base.notes);
    const a4 = this.base.a4 * 2 ** (this.shift / 1200);
    this.T = [];
    for (let k = 0; k < KEYS; k++) {
      const t = new Float64Array(bins);
      let lo = bins, hi = 0;
      const parts = sound(LOW + k, a4);
      for (const { f, amp } of parts) {
        const c = (f * N) / sr;
        for (let b = Math.max(0, Math.ceil(c - R)); b <= Math.min(bins - 1, Math.floor(c + R)); b++) {
          t[b] += amp * shape[Math.round((b - c + R) * Q)];
          if (b < lo) lo = b;
          if (b > hi) hi = b;
        }
      }
      let sum = 0;
      for (let b = 0; b < bins; b++) { t[b] = Math.pow(t[b], 0.7); sum += t[b]; }
      for (let b = 0; b < bins; b++) t[b] /= sum || 1;
      if (hi < lo) lo = hi = 0;
      // Where its strongest overtones land in the short spectrum
      const near = new Map();
      for (const { f, amp } of parts.slice(0, 8)) {
        const b = Math.round((f * SHORT) / sr);
        if (b >= 2 && b < this.short.bins) near.set(b, (near.get(b) ?? 0) + amp);
      }
      // The overtone used to measure the pitch: the strongest of the first four that a phone hears well
      const clear = parts.slice(0, 4).filter((p) => p.f > 70).reduce((x, y) => (!x || y.amp > x.amp ? y : x), null);
      this.T.push({ w: t.subarray(lo, hi + 1), lo, sb: Int16Array.from(near.keys()), sw: Float64Array.from(near.values()), clear });
    }
  }

  /** Ask for these notes next. Notes that were struck a moment before still count. */
  expect(midis) {
    const before = this.expected;
    this.expected = new Set(midis);
    this.absorb();
    this.chordAt = -1;
    for (let k = 0; k < KEYS; k++) this.atExpect[k] = this.act?.[k] ?? 0;
    for (const midi of this.expected) {
      const k = midi - LOW;
      if (k < 0 || k >= KEYS || before.has(midi)) continue;
      const early = this.time - this.riseAt[k];
      if (early < 0.25 && this.time - this.lastWanted[k] > 0.4 && this.act[k] > Math.max(this.gate, 0.15 * this.loud)) {
        this.#heard(k, this.act[k], out => this.queue.push(out));
      }
    }
  }

  /** Feed samples; returns [{ midi, strength, time }] for keys that were just struck. */
  process(samples) {
    const out = this.queue;
    this.queue = [];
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

  /** How strongly a key sounds right now, relative to recent loudness (0..1 or so). */
  sounding(midi) {
    const k = midi - LOW;
    return k >= 0 && k < KEYS && this.loud ? this.act[k] / this.loud : 0;
  }

  #heard(k, a, push) {
    const midi = LOW + k, want = this.expected.has(midi);
    this.lastOnset[k] = this.time;
    this.ref[k] = a;
    this.hold[k] = 0;
    if (want) {
      this.lastWanted[k] = this.time;
      if (this.chordAt < 0) this.chordAt = this.time;
      if (this.follow && this.expected.size <= 4) this.checks.push({ k, at: this.time + 0.08 });
    } else if (this.follow && this.expected.size === 1) {
      // Asked for one key and heard its neighbour: perhaps the whole keyboard is half a key off. Measure against the one asked for
      const [asked] = this.expected;
      if (Math.abs(asked - midi) === 1 && asked - LOW >= 0 && asked - LOW < KEYS) this.checks.push({ k: asked - LOW, at: this.time + 0.08, near: true });
    }
    push({ midi, strength: this.loud ? this.rise[k] / this.loud : 0, time: this.time });
  }

  #analyse(out) {
    this.time += this.hop / this.sr;
    this.fft.read(this.ring, this.fill);
    const { mag, bins, act } = this;

    let peak = 0;
    for (let b = 4; b < bins; b++) if (mag[b] > peak) peak = mag[b];
    this.level = Math.min(1, Math.max(0, 1 + Math.log10(peak + 1e-9) / 4));
    // The room's noise: drops at once to anything quieter, creeps up slowly while there is sound
    this.floor = !this.floor || peak < this.floor ? peak : this.floor * 1.0015;
    const gateLin = Math.max(this.gate, this.floor * 2);
    // A note that was asked for may be much softer: only the room's noise limits it, not the sensitivity
    const wantLin = Math.max(this.gate * WANT_GATE, this.floor * 2);
    if (this.checks.length) this.#measurePitch();

    // Compressing the spectrum stops one loud partial from dominating
    let total = 0;
    for (let b = 0; b < bins; b++) { mag[b] = b < 4 ? 0 : Math.pow(mag[b], 0.7); total += mag[b]; }

    const gate = Math.pow(gateLin, 0.7), wantGate = Math.pow(wantLin, 0.7);
    // Below the sensitivity only the notes asked for are listened for; anything else that soft is the room
    const soft = Math.pow(peak, 0.7) < gate;
    const quiet = soft && (!this.expected.size || Math.pow(peak, 0.7) < wantGate);
    if (quiet) act.fill(0);
    else this.#explain(total);
    this.#shortFlux(quiet);

    let max = 0;
    for (let k = 0; k < KEYS; k++) if (act[k] > max) max = act[k];
    this.loud = Math.max(max, this.loud * 0.985);

    const { ref, rise, hold, lastOnset, expected, flux } = this;
    for (let k = 0; k < KEYS; k++) rise[k] = act[k] - ref[k];
    const absorbing = this.time < this.absorbUntil;
    const push = (n) => out.push(n);

    for (let k = 0; k < KEYS; k++) {
      const midi = LOW + k, a = act[k], want = expected.has(midi), g = want ? wantGate : soft ? Infinity : gate;
      const since = this.time - lastOnset[k];
      const jumped = a > g * 1.2 && rise[k] > this.#threshold(midi, want) * this.loud && a > ref[k] * 1.35;
      if (jumped && rise[k] > T_CHORD * this.loud) this.riseAt[k] = this.time;
      if (!absorbing && since > 0.1) {
        hold[k] = jumped && !this.#isEcho(k) ? hold[k] + 1 : 0;
        if (hold[k] >= (want ? HOLD_WANT : HOLD_OTHER)) { this.#heard(k, a, push); continue; }
        // Struck again while still ringing: the long spectrum hardly changes, the short one does
        if (want && since > 0.08 && flux[k] > FLUX && a > g * 1.2 && a > 0.35 * this.loud && this.#leads(k)) { this.#heard(k, a, push); continue; }
      }
      // The level a new strike has to beat: drops at once, climbs slowly,
      // except while a strike is still swelling
      if (a < ref[k] || absorbing || since < 0.12) ref[k] = since < 0.12 ? Math.max(ref[k], a) : a;
      else if (!hold[k]) ref[k] += (a - ref[k]) * 0.08;
    }
    if (!absorbing && expected.size > 1 && this.chordAt >= 0) this.#hidden(wantGate, push);
  }

  /** True if no neighbouring key, or key an octave away, explains this part of the sound better. */
  #leads(k) {
    const { act, flux } = this;
    for (const d of [-2, -1, 1, 2, -12, 12]) {
      const j = k + d;
      if (j >= 0 && j < KEYS && !this.expected.has(LOW + j) && (act[j] > act[k] * (Math.abs(d) === 12 ? 0.5 : 0.35) || flux[j] > flux[k] * 1.2)) return false;
    }
    return true;
  }

  /** Chord notes that sound but never stood out as a jump, usually because the others cover them. */
  #hidden(gate, push) {
    const passed = this.time - this.chordAt;
    if (passed < 0.06 || passed > 1.5) return;
    for (const midi of this.expected) {
      const k = midi - LOW;
      if (k < 0 || k >= KEYS || this.lastWanted[k] >= this.chordAt - 0.3) continue;
      const a = this.act[k];
      // A note an octave or a twelfth above another chord note gets part of that note's sound: ask for more
      const under = [12, 19, 24].some((d) => this.expected.has(midi - d));
      if (a > gate * 1.2 && a > (under ? 2 : 1) * SOUNDING * this.loud && a > 2.5 * this.atExpect[k] + 1e-9) this.#heard(k, a, push);
    }
  }

  /** How much each key's own overtones just grew in the short spectrum, as a share of their size. */
  #shortFlux(quiet) {
    const { short, flux, T, past } = this;
    if (quiet) { flux.fill(0); return; }
    const now = short.read(this.ring, this.fill);
    for (let b = 0; b < now.length; b++) now[b] = Math.sqrt(now[b]);
    const old = past[1]; // ~42 ms ago
    for (let k = 0; k < KEYS; k++) {
      const { sb, sw } = T[k];
      let up = 0, size = 0;
      for (let i = 0; i < sb.length; i++) {
        const b = sb[i], v = Math.max(now[b - 1] ?? 0, now[b], now[b + 1] ?? 0), o = Math.max(old[b - 1] ?? 0, old[b], old[b + 1] ?? 0);
        if (v > o) up += sw[i] * (v - o);
        size += sw[i] * v;
      }
      flux[k] = size > 0 ? up / size : 0;
    }
    past[1] = past[0];
    past[0] = Float64Array.from(now);
  }

  /** Measure the pitch of notes heard a moment ago, and retune the templates when the keyboard is off. */
  #measurePitch() {
    const { mag, sr } = this;
    const due = this.checks.filter((c) => c.at <= this.time);
    this.checks = this.checks.filter((c) => c.at > this.time);
    for (const { k, near } of due) {
      const p = this.T[k].clear;
      if (!p) continue;
      let max = 0;
      for (let j = 0; j < this.act.length; j++) if (this.act[j] > max) max = this.act[j];
      const main = Math.max(this.act[k], near ? Math.max(this.act[k - 1] ?? 0, this.act[k + 1] ?? 0) : 0);
      if (main < 0.5 * max) continue; // not the main sound any more
      const c = (p.f * N) / sr, r = Math.max(2, c * 0.05);
      let top = -1;
      for (let b = Math.max(2, Math.ceil(c - r)); b <= Math.min(mag.length - 2, Math.floor(c + r)); b++) if (top < 0 || mag[b] > mag[top]) top = b;
      if (top < 0) continue;
      let edge = 0, n = 0;
      for (const b of [Math.ceil(c - r) - 1, Math.floor(c + r) + 1]) if (b > 0 && b < mag.length) { edge += mag[b]; n++; }
      if (mag[top] < 4 * (edge / (n || 1)) || mag[top] <= mag[top - 1] || mag[top] < mag[top + 1]) continue;
      const [x, y, z] = [mag[top - 1], mag[top], mag[top + 1]].map((v) => Math.log(v + 1e-12));
      const bend = x - 2 * y + z;
      const at = top + (bend < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (x - z)) / bend)) : 0);
      const cents = 1200 * Math.log2(at / c);
      if (Math.abs(cents) < 70) this.pitch.push(cents);
    }
    const sorted = [...this.pitch].sort((a, b) => a - b), mid = sorted[sorted.length >> 1];
    // Far off and consistent: correct after three notes, otherwise wait for more
    const sure = sorted.length >= 3 && Math.abs(mid) > 20 && sorted.at(-1) - sorted[0] < 12;
    if (sure || sorted.length >= PITCH_COUNT) {
      this.pitch = [];
      if (Math.abs(mid) >= PITCH_MOVE) {
        this.shift = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, this.shift + mid));
        this.#build();
      }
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
