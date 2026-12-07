// Microphone in, simple piano sound out.
import { Detector } from './detector.js';

const session = (type) => {
  // Tells iOS what we're doing, so playback ignores the silent switch
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* older iOS */ }
};

export class Mic {
  /** onNotes(list) is called with keys that were just struck; onLost() if iOS takes the mic away. */
  constructor({ onNotes, onLost }) {
    this.onNotes = onNotes;
    this.onLost = onLost;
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
    session('play-and-record');
    // The clean-up meant for phone calls would filter out piano notes
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    let ctx;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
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
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close();
    this.stream = this.ctx = this.detector = this.teacher = null;
  }
}

export class Synth {
  voices = new Set();

  async start() {
    session('playback');
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.out = this.ctx.createDynamicsCompressor();
      this.out.connect(this.ctx.destination);
      const amps = [0, 1, 0.55, 0.3, 0.2, 0.1, 0.07, 0.04, 0.02];
      this.wave = this.ctx.createPeriodicWave(new Float32Array(amps.length), new Float32Array(amps));
    }
    await this.ctx.resume();
  }

  play(midi, seconds, delay = 0) {
    if (!this.ctx) return null;
    const { ctx } = this;
    const t = ctx.currentTime + Math.max(0, delay);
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
    osc.onended = () => this.voices.delete(voice);
    this.voices.add(voice);
    voice.stop(t + seconds);
    return voice;
  }

  silence() { for (const v of this.voices) v.stop(); }
}
