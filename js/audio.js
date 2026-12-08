// Microphone in, simple piano sound out.
import { Detector } from './detector.js';

const session = (type) => {
  // Tells iOS what we're doing, so playback ignores the silent switch
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* older iOS */ }
};

let recording = false; // the microphone is open: playback must not take the phone's audio away from it

export class Mic {
  /** onNotes(list) is called with keys that were just struck; onLost() if iOS takes the mic away. */
  constructor({ onNotes, onLost, before = () => {} }) {
    this.onNotes = onNotes;
    this.onLost = onLost;
    this.before = before; // runs before the microphone is opened
    this.settings = {};
  }

  get on() { return !!this.stream; }
  get level() { return (this.teacher ?? this.detector)?.level ?? 0; }

  /** settings: { a4, sensitivity, notes }, see instrument.js */
  async start(settings) {
    this.settings = settings;
    if (this.on) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t use the microphone here. Open the app over https.');
    const token = (this.token = {});
    // Other sound running at the same time can make iPhones deliver the microphone at the wrong speed, which puts
    // every note out of tune, or switch it off: close it first
    await this.before();
    session('play-and-record');
    // The clean-up meant for phone calls would filter out piano notes
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    let ctx;
    try {
      // Run at the microphone's own rate: iPhones can otherwise deliver its sound at the wrong speed
      const AC = window.AudioContext || window.webkitAudioContext, rate = stream.getAudioTracks()[0]?.getSettings?.().sampleRate;
      try { ctx = rate ? new AC({ sampleRate: rate }) : new AC(); } catch { ctx = new AC(); }
      await ctx.resume();
      await ctx.audioWorklet.addModule('js/worklet.js');
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      ctx?.close();
      throw e;
    }
    if (this.token !== token) { // stopped while the permission question was open
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
      return;
    }
    this.stream = stream;
    recording = true;
    this.used = true;
    this.ctx = ctx;
    this.detector = new Detector(ctx.sampleRate, this.settings);
    const src = ctx.createMediaStreamSource(stream);
    const tap = new AudioWorkletNode(ctx, 'tap');
    const mute = ctx.createGain();
    mute.gain.value = 0;
    src.connect(tap).connect(mute).connect(ctx.destination);
    tap.port.onmessage = (e) => {
      if (this.ctx !== ctx) return;
      // While the app is learning a sound, the lesson gets the microphone
      if (this.teacher) return this.teacher.process(e.data);
      const notes = this.detector.process(e.data);
      if (notes.length) this.onNotes(notes);
    };
    const lost = () => { if (this.stream === stream) { this.stop(); this.onLost?.(); } };
    stream.getTracks()[0].addEventListener('ended', lost);
    ctx.addEventListener('statechange', () => { if (ctx.state === 'interrupted') lost(); });
  }

  expect(midis) {
    this.detector?.expect(midis);
  }

  /** What the browser says about the microphone it gave us. */
  get track() { return this.stream?.getAudioTracks()[0]; }

  stop() {
    this.token = null;
    if (this.stream) recording = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close();
    this.stream = this.ctx = this.detector = this.teacher = null;
  }
}

/** The sounds Musia can play music with. */
export const SOUNDS = { grand: 'Grand piano', upright: 'Upright piano', soft: 'Soft piano', electric: 'Electric piano' };

// Recordings of a grand piano, every three keys: the Salamander Grand Piano by Alexander Holm (CC BY 3.0)
const SAMPLED = [];
for (let m = 21; m <= 108; m += 3) SAMPLED.push(m);
const sampleName = (m) => ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'][m % 12] + (Math.floor(m / 12) - 1);

export class Synth {
  voices = new Set();
  sound = 'grand';
  samples = new Map(); // midi -> AudioBuffer

  async start() {
    if (!recording) session('playback');
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.out = this.ctx.createDynamicsCompressor();
      this.out.connect(this.ctx.destination);
      const amps = [0, 1, 0.55, 0.3, 0.2, 0.1, 0.07, 0.04, 0.02];
      this.wave = this.ctx.createPeriodicWave(new Float32Array(amps.length), new Float32Array(amps));
    }
    await this.ctx.resume();
    this.load();
  }

  /** Let go of the speakers, so the microphone has the phone to itself. The piano recordings are kept. */
  async close() {
    this.silence();
    const { ctx } = this;
    this.ctx = this.out = this.wave = null;
    await ctx?.close().catch(() => {});
  }

  /** Fetch the piano recordings once, in the background. Until they are here, a simpler sound stands in. */
  load() {
    const { ctx } = this;
    this.loading ??= Promise.all(SAMPLED.filter((m) => !this.samples.has(m)).map(async (m) => {
      try {
        const r = await fetch(new URL(`../sounds/piano/${sampleName(m)}.mp3`, import.meta.url));
        const data = await r.arrayBuffer();
        const buf = await new Promise((ok, no) => ctx.decodeAudioData(data, ok, no));
        this.samples.set(m, buf);
      } catch { /* that key is played by a neighbour */ }
    })).then(() => { if (this.samples.size < SAMPLED.length) this.loading = null; }); // try the rest next time
    return this.loading;
  }

  /** How the music sounds: one of SOUNDS. */
  use(sound) { this.sound = SOUNDS[sound] ? sound : 'grand'; }

  play(midi, seconds, delay = 0) {
    if (!this.ctx) return null;
    const { ctx } = this;
    const t = ctx.currentTime + Math.max(0, delay);
    const voice = this.sound !== 'electric' && this.samples.size ? this.#sampled(midi, t) : this.sound === 'electric' ? this.#electric(midi, t) : this.#simple(midi, t);
    voice.ended = () => this.voices.delete(voice);
    this.voices.add(voice);
    voice.stop(t + seconds);
    return voice;
  }

  #sampled(midi, t) {
    const { ctx } = this;
    let from = SAMPLED[0];
    for (const m of SAMPLED) if (this.samples.has(m) && Math.abs(m - midi) < Math.abs(from - midi)) from = m;
    if (!this.samples.has(from)) from = [...this.samples.keys()][0];
    const src = ctx.createBufferSource(), gain = ctx.createGain();
    src.buffer = this.samples.get(from);
    src.playbackRate.value = 2 ** ((midi - from) / 12);
    let chain = src;
    const level = { grand: 0.8, upright: 0.7, soft: 1 }[this.sound];
    if (this.sound === 'upright') {
      // Brighter and a little out of tune with itself, like an upright piano
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'highshelf'; shelf.frequency.value = 2500; shelf.gain.value = 7;
      chain = chain.connect(shelf);
      const twin = ctx.createBufferSource(), tg = ctx.createGain();
      twin.buffer = src.buffer;
      twin.playbackRate.value = src.playbackRate.value * 2 ** (7 / 1200);
      tg.gain.value = 0.35;
      twin.connect(tg).connect(shelf);
      twin.start(t);
      src.addEventListener('ended', () => twin.stop());
    } else if (this.sound === 'soft') {
      // Felt between hammer and string: the high sounds are muffled
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 900 + midi * 6; lp.Q.value = 0.4;
      chain = chain.connect(lp);
    }
    gain.gain.setValueAtTime(level, t);
    chain.connect(gain).connect(this.out);
    src.start(t);
    const voice = {
      stop: (at = ctx.currentTime) => {
        // The damper falls on the string
        gain.gain.setTargetAtTime(0, Math.max(at, t), 0.12);
        try { src.stop(Math.max(at, t) + 1); } catch { /* already stopped */ }
      },
    };
    src.onended = () => voice.ended?.();
    return voice;
  }

  #electric(midi, t) {
    // Two sine waves, one bending the other: the bell of an electric piano
    const { ctx } = this;
    const f = 440 * 2 ** ((midi - 69) / 12);
    const car = ctx.createOscillator(), mod = ctx.createOscillator(), depth = ctx.createGain(), gain = ctx.createGain();
    car.frequency.value = f;
    mod.frequency.value = f;
    depth.gain.setValueAtTime(f * 2.2, t);
    depth.gain.setTargetAtTime(f * 0.4, t, 0.25);
    mod.connect(depth).connect(car.frequency);
    const ring = Math.max(0.5, 2.6 - (midi - 40) * 0.03);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.3, t + 0.004);
    gain.gain.setTargetAtTime(0, t + 0.004, ring * 0.6);
    car.connect(gain).connect(this.out);
    car.start(t); mod.start(t);
    const voice = {
      stop: (at = ctx.currentTime) => {
        gain.gain.setTargetAtTime(0, Math.max(at, t), 0.08);
        car.stop(Math.max(at, t) + 0.5); mod.stop(Math.max(at, t) + 0.5);
      },
    };
    car.onended = () => voice.ended?.();
    return voice;
  }

  #simple(midi, t) {
    const { ctx } = this;
    const osc = ctx.createOscillator(), gain = ctx.createGain(), lp = ctx.createBiquadFilter();
    osc.setPeriodicWave(this.wave);
    osc.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(osc.frequency.value * 7 + 800, t);
    lp.frequency.exponentialRampToValueAtTime(osc.frequency.value * 2 + 300, t + 1.2);
    const ring = Math.max(0.35, 2.2 - (midi - 40) * 0.028);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.26, t + 0.006);
    gain.gain.setTargetAtTime(0, t + 0.006, ring * 0.5);
    osc.connect(lp).connect(gain).connect(this.out);
    osc.start(t);
    const voice = {
      stop: (at = ctx.currentTime) => {
        gain.gain.setTargetAtTime(0, at, 0.06);
        osc.stop(at + 0.4);
      },
    };
    osc.onended = () => voice.ended?.();
    return voice;
  }

  silence() { for (const v of this.voices) v.stop(); this.voices.clear(); }
}
