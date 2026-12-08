// The practice session: where we are in the piece, what has to be played next,
// and whether what was just heard is right. Knows nothing about screens or audio.
import { measureAt, stepsFor, TPQ } from './model.js';
import { harmonicallyRelated } from './detector.js';

const CHORD_WINDOW = 2; // seconds within which all notes of a chord must be heard
const LEAD_IN = TPQ * 2;

export class Session extends EventTarget {
  constructor(score, { hands = 'RL', part = 'all', from = 0, to = score.measures.length - 1, loop = false, speed = 1 } = {}) {
    super();
    Object.assign(this, { score, hands, part, from, to, loop, speed });
    this.steps = stepsFor(score, hands, from, to, part);
    this.now = 0;
    this.playing = false;
    this.restart();
  }

  get step() { return this.steps[this.index]; }
  get done() { return this.index >= this.steps.length; }
  get bar() { return measureAt(this.score, this.step ? this.step.tick : this.steps.at(-1)?.tick ?? 0); }
  /** Every note was played in this run, with no starting in the middle. */
  get complete() { return this.done && this.passed === this.steps.length; }
  get remaining() { return this.done ? [] : this.step.midis.filter((m) => !this.heard.has(m)); }

  restart() {
    this.misses = new Map(); // bar -> number of steps that went wrong
    this.clean = 0;
    this.byHand = { L: { clean: 0, all: 0 }, R: { clean: 0, all: 0 } };
    this.skipped = 0;
    this.passed = 0;
    this.#goto(0);
    this.pos = (this.step?.tick ?? 0) - LEAD_IN;
  }

  /** Jump to the first step in a bar. */
  seekBar(bar) {
    const tick = this.score.measures[bar].start;
    const i = this.steps.findIndex((s) => s.tick >= tick);
    this.#goto(i < 0 ? this.steps.length - 1 : i);
    this.pos = this.step.tick - TPQ / 2;
    this.lastStep = null;
  }

  /** Jump to the note nearest to a point in the music. Returns its bar. */
  seek(tick) {
    let best = 0;
    this.steps.forEach((s, i) => { if (Math.abs(s.tick - tick) < Math.abs(this.steps[best].tick - tick)) best = i; });
    this.#goto(best);
    this.pos = this.step.tick - TPQ / 2;
    this.lastStep = null;
    return this.bar;
  }

  #goto(i) {
    this.index = i;
    this.heard = new Map(); // midi -> time heard
    this.stepWrong = false;
    this.wrongHands = new Set();
    this.#emit('step');
  }

  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  /** Let the music flow up to the next note, then hold there. */
  tick(dt) {
    this.now += dt;
    for (const [m, t] of this.heard) if (this.now - t > CHORD_WINDOW) this.heard.delete(m);
    if (!this.playing) return;
    const target = this.done ? this.steps.at(-1).tick + TPQ : this.step.tick;
    const rate = (this.score.tempo / 60) * TPQ * this.speed;
    const gap = target - this.pos;
    // Runs at the piece's tempo, but hurries if the player is ahead of it
    if (gap > 0) this.pos = Math.min(target, this.pos + Math.max(rate, gap * 5) * dt);
  }

  /** A key was struck. Returns 'hit', 'wrong' or 'ignored'. */
  noteOn(midi, { mic = false } = {}) {
    if (!this.playing || this.done) return 'ignored';
    if (this.step.midis.includes(midi)) {
      this.heard.set(midi, this.now);
      this.#emit('hit', { midi, note: this.step.notes.find((n) => n.midi === midi) });
      if (!this.remaining.length) this.#advance();
      return 'hit';
    }
    if (mic) {
      // Overtones of the right notes, and the tail of the previous step, aren't mistakes
      if (this.step.midis.some((m) => harmonicallyRelated(m, midi) && this.heard.has(m))) return 'ignored';
      const prev = this.lastStep;
      if (prev && this.now - prev.at < 0.35 && prev.midis.some((m) => m === midi || harmonicallyRelated(m, midi))) return 'ignored';
    }
    this.#miss(this.#handFor(midi));
    this.#emit('wrong', { midi });
    return 'wrong';
  }

  skip() {
    if (this.done) return;
    this.skipped++;
    this.#miss('L');
    this.#miss('R');
    this.#advance();
  }

  /** Which hand a wrong note most likely came from: the one whose notes it is nearest to. */
  #handFor(midi) {
    let best = null;
    for (const n of this.step.notes) if (!best || Math.abs(n.midi - midi) < Math.abs(best.midi - midi)) best = n;
    return best?.hand ?? 'R';
  }

  #miss(hand) {
    this.wrongHands.add(hand);
    if (this.stepWrong) return;
    this.stepWrong = true;
    this.misses.set(this.bar, (this.misses.get(this.bar) || 0) + 1);
  }

  #advance() {
    this.passed++;
    if (!this.stepWrong) this.clean++;
    for (const h of new Set(this.step.notes.map((n) => n.hand))) {
      this.byHand[h].all++;
      if (!this.wrongHands.has(h)) this.byHand[h].clean++;
    }
    this.lastStep = { midis: this.step.midis, at: this.now };
    const last = this.index === this.steps.length - 1;
    if (last && this.loop) {
      this.#emit('lap');
      this.#goto(0);
      this.pos = this.step.tick - LEAD_IN;
      return;
    }
    this.#goto(this.index + 1);
    if (last) {
      this.playing = false;
      this.#emit('finish');
    }
  }

  get result() {
    const total = this.passed || 1;
    return {
      accuracy: Math.round((this.clean / total) * 100),
      // Per hand. With both hands, a wrong note is put down to the hand whose notes it was nearest to.
      left: this.byHand.L.all ? Math.round((this.byHand.L.clean / this.byHand.L.all) * 100) : null,
      right: this.byHand.R.all ? Math.round((this.byHand.R.clean / this.byHand.R.all) * 100) : null,
      skipped: this.skipped,
      trouble: [...this.misses].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 3).map((e) => e[0]),
    };
  }
}
