// The guided tuning: asks for notes one by one and builds a profile of the keyboard from them.
import { Detector } from './detector.js';
import { measure, soundOf, tonality } from './instrument.js';
import { N, Spectrum } from './spectrum.js';

// Starts at middle C, goes up by C, E, G and A, then down. It fits keyboards from 49 keys.
// from: the key the player can count from. anchor: back to a key already learned, checked against what it sounded
// like, so that the way down can't start in the wrong octave
export const LESSON = [
  { midis: [60] }, { midis: [64], from: 60 }, { midis: [67], from: 64 }, { midis: [69], from: 67 }, { midis: [72], from: 69 },
  { midis: [76], from: 72 }, { midis: [79], from: 76 }, { midis: [81], from: 79 }, { midis: [84], from: 81 },
  { midis: [60], back: true, anchor: true }, { midis: [57], from: 60 }, { midis: [52], from: 57 }, { midis: [48], from: 52 }, { midis: [45], from: 48 },
  { midis: [40], from: 45 }, { midis: [36], from: 40 },
  { midis: [60], soft: true },
  { midis: [60, 64, 67] }, { midis: [55, 59, 62] }, { midis: [57, 60, 64] }, { midis: [60, 64, 67, 72] }, { midis: [48, 60, 64, 67] },
];
const EASE = [1, 0.8, 0.65]; // how lenient to be with chords, strictest first

/** Runs the lesson on live sound. onChange() is called whenever state, index or problem changes. */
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
    this.problem = null; // why the last try wasn't used: { problem: 'other' | 'unclear' | 'chord', by }
    this.tries = 0;
    this.noise = new Float64Array(this.fft.bins);
    this.frames = 0;
    this.noisePeak = 0;
    this.room = []; // what the room sounded like during the quiet moment
    this.recent = [];
    this.tape = []; // the last moments of sound, to check chords with
    this.softest = null;
    this.ease = 1;
    this.heard = []; // the sound of every step that was accepted, to check the result with
  }

  get task() { return this.lesson[this.index]; }
  get #chord() { return this.task?.midis.length > 1; }

  #go(state) {
    this.state = state;
    this.since = this.time;
    this.frames = 0;
    this.onChange();
  }

  #next() {
    this.index++;
    this.tries = 0;
    this.problem = null;
    this.#go(this.index < this.lesson.length ? 'play' : 'done');
  }

  /** Leave out something the player can't or won't play. */
  skip() {
    if (this.state === 'quiet' || this.state === 'done') return;
    this.recent = [];
    this.#next();
  }

  process(samples) {
    this.tape.push(samples.slice());
    if (this.state !== 'hold') while (this.tape.length * samples.length > this.sr * 0.6) this.tape.shift();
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
      this.room.push({ sum, peak, mag: mag.slice() });
      if (passed > 1.9) this.#heardRoom();
    } else if (this.state === 'play') {
      // A strike: clearly louder than the room and than a few frames ago
      this.recent.push({ sum, mag: mag.slice() });
      if (this.recent.length > 6) this.recent.shift();
      const before = this.recent[0], louder = this.task.soft ? 1.25 : 2;
      if (passed > 0.2 && this.recent.length === 6 && sum > this.noiseSum * louder && sum > before.sum * Math.min(1.6, louder) && peak > Math.max(0.0004, this.noisePeak * 2.5)) {
        this.before = before.mag;
        this.sound = new Float64Array(mag.length);
        this.peak = 0;
        this.#go('hold');
      } else if (sum < this.noiseSum * 1.3 && peak < this.noisePeak * 1.3) {
        // The room while nothing is played: follow it, so a noise during the quiet moment doesn't make Musia deaf
        for (let b = 0; b < mag.length; b++) this.noise[b] += (mag[b] - this.noise[b]) * 0.05;
        this.noiseSum += (sum - this.noiseSum) * 0.05;
        this.noisePeak += (peak - this.noisePeak) * 0.05;
      }
      if (passed > 10 && !this.problem) {
        this.problem = { problem: 'faint' };
        this.onChange();
      }
    } else if (this.state === 'hold') {
      if (passed < 0.04) return;
      this.frames++;
      this.peak = Math.max(this.peak, peak);
      for (let b = 0; b < mag.length; b++) this.sound[b] += (mag[b] - this.sound[b]) / this.frames;
      if (passed > (this.#chord ? 0.7 : 0.5)) {
        // A knock, a voice or a rustle is not a try at the chord or the soft note: keep waiting, without a word
        if ((this.#chord || this.task.soft) && !this.#played()) { this.recent = []; this.#go('play'); return; }
        this.problem = this.#chord ? this.#hearChord() : this.#hearNote();
        if (!this.problem && !this.task.soft) this.heard.push({ midis: this.task.midis, tape: [...this.tape] });
        this.tries++;
        this.held = this.peak;
        this.recent = [];
        this.#go('release');
      }
    } else if (this.state === 'release') {
      // Wait until the note and its echo have died away, so the next try never hears this one
      if (passed > 0.4 && (peak < Math.max(this.held * 0.05, this.noisePeak * 3) || passed > 4)) {
        // The softness and the chords only fine-tune, so don't get stuck there; and never on a single key either
        if (this.problem && this.tries < ((this.#chord || this.task.soft) ? 3 : 4)) this.#go('play');
        else this.#next();
      }
    }
  }

  #hearNote() {
    const { sound, noise, before, task } = this;
    // Take away the room and whatever was still ringing from the note before
    for (let b = 0; b < sound.length; b++) sound[b] = b < 4 ? 0 : Math.max(0, sound[b] - Math.max(noise[b], before[b] * 0.7));
    if (task.anchor) return this.#sameAs(task.midis[0]);
    // After two refusals, trust the player: they know which key they pressed
    const note = measure(sound, task.midis[0], this.sr, this.notes.length ? this.#tune() : null, this.tries >= 2);
    if (task.soft) {
      if (note.problem === 'other') return note;
      this.softest = this.peak;
      return null;
    }
    if (note.problem) return note;
    this.notes.push({ ...note, peak: this.peak });
    return null;
  }

  /**
   * Which of the keys learned so far sounds most like what was just played? With this piano's own sound,
   * middle C and the C's above it are easy to tell apart, which the overtones alone can't do.
   */
  #sameAs(midi) {
    const { sound } = this, profile = this.result();
    if (!profile) return null;
    const of = soundOf(profile.notes), bin = (f) => Math.round((f * N) / this.sr);
    const keys = [...new Set(this.notes.map((n) => n.midi))].filter((m) => (m - midi) % 12 === 0);
    if (!keys.includes(midi)) return null;
    // Every overtone of every candidate: how strong it is now
    const bins = new Set();
    const parts = new Map(keys.map((m) => [m, of(m, profile.a4).filter((p) => bin(p.f) < sound.length - 2)]));
    for (const ps of parts.values()) for (const p of ps) bins.add(bin(p.f));
    const at = (b) => Math.max(sound[b - 1] ?? 0, sound[b], sound[b + 1] ?? 0);
    const heard = new Map([...bins].map((b) => [b, at(b)]));
    let total = 0;
    for (const v of heard.values()) total += v * v;
    if (!total) return { problem: 'unclear' };
    let best = midi, least = Infinity;
    for (const [m, ps] of parts) {
      // The best fit of this key's sound, at any loudness: what is left over is what it can't explain
      const want = new Map();
      for (const p of ps) want.set(bin(p.f), (want.get(bin(p.f)) ?? 0) + p.amp);
      let pp = 0, ph = 0;
      for (const [b, a] of want) { pp += a * a; ph += a * heard.get(b); }
      const k = pp ? Math.max(0, ph / pp) : 0;
      let left = 0;
      for (const [b, v] of heard) left += (v - k * (want.get(b) ?? 0)) ** 2;
      if (left < least) { least = left; best = m; }
    }
    return best === midi ? null : { problem: 'other', by: best - midi };
  }

  /** Were the asked keys played: mostly on their overtones, and for a chord about as loud as the single notes? */
  #played() {
    const peaks = this.notes.map((n) => n.peak).sort((a, b) => a - b), usual = peaks[peaks.length >> 1] ?? 0;
    if (this.#chord && this.peak < usual * 0.2) return false;
    const clean = this.sound.map((x, b) => (b < 4 ? 0 : Math.max(0, x - Math.max(this.noise[b], this.before[b] * 0.7))));
    // On the overtones as this piano has them, so electric pianos with odd overtones count too
    const profile = this.result(), a4 = profile?.a4 ?? 440, sound = soundOf(profile?.notes), on = tonality(clean, this.task.midis, this.sr, a4, sound);
    // Noise lies just as much between the keys, a quarter tone off, as on them
    const off = Math.max(...[-1, 1].map((q) => tonality(clean, this.task.midis, this.sr, a4 * 2 ** (q / 24), sound)));
    return this.#chord ? on > 0.4 && on > off * 1.25 : on > 0.5 && on > off * 1.15;
  }

  /** Would the app hear this chord with what it has learned? If not, see whether being more lenient helps. */
  #hearChord() {
    const profile = this.result();
    if (!profile) return null;
    for (const ease of EASE) {
      if (ease > this.ease) continue;
      const d = new Detector(this.sr, { ...profile, ease, follow: false });
      d.expect(this.task.midis);
      const heard = new Set();
      for (const part of this.tape) for (const n of d.process(part)) heard.add(n.midi);
      if (this.task.midis.every((m) => heard.has(m))) { this.ease = ease; return null; }
    }
    return { problem: 'chord' };
  }

  /** The room's noise from the quiet moment. Medians, so that a knock or a word then doesn't count. */
  #heardRoom() {
    const { room } = this, mid = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1];
    for (let b = 0; b < this.noise.length; b++) this.noise[b] = mid(room.map((f) => f.mag[b]));
    this.noiseSum = mid(room.map((f) => f.sum));
    this.noisePeak = mid(room.map((f) => f.peak)) * 1.5;
    this.room = [];
    this.#go('play');
  }

  #tune() {
    const cents = this.notes.map((n) => n.cents).sort((a, b) => a - b);
    return cents[cents.length >> 1];
  }

  /** Plays back every accepted step to the listening as it would be with this tuning: { heard, total, missed }. */
  check(profile = this.result()) {
    const missed = [];
    for (const { midis, tape } of this.heard) {
      const d = new Detector(this.sr, { ...profile, follow: false }), got = new Set();
      d.expect(midis);
      for (const part of tape) for (const n of d.process(part)) got.add(n.midi);
      if (!midis.every((m) => got.has(m))) missed.push(midis);
    }
    return { heard: this.heard.length - missed.length, total: this.heard.length, missed };
  }

  /** What was learned, ready to be stored and given to the Detector. */
  result() {
    const { notes } = this;
    if (notes.length < 4) return null;
    const offset = this.#tune();
    // Keys that weren't asked for must sound nearly as strong as a usual note in the tuning; keys that were asked
    // for may be four times softer (see the Detector). Going by the softest note instead let knocks and voices
    // through as notes. The room's noise is left out on purpose: it changes from day to day, and the listening
    // follows it by itself while you play
    const peaks = notes.map((n) => n.peak).sort((a, b) => a - b);
    const gate = peaks[peaks.length >> 1] * 0.8;
    const round = (x, d) => +x.toPrecision(d);
    return {
      a4: Math.round(440 * 2 ** (offset / 1200) * 10) / 10,
      sensitivity: Math.round(20 * Math.min(0.8, Math.max(0.1, Math.log(gate / 0.02) / Math.log(0.02)))) / 20,
      ease: this.ease,
      made: { sr: this.sr, at: new Date().toISOString().slice(0, 10), v: 2 },
      notes: notes.map((n) => ({
        midi: n.midi, cents: round(n.cents - offset, 3), stiff: round(n.stiff, 3), off: n.off.map((x) => round(x, 3)), amps: n.amps.map((a) => round(a, 3)),
      })).sort((a, b) => a.midi - b.midi),
    };
  }
}
