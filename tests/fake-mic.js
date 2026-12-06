// For trying the app without a piano. In the browser's console, on the app's page:
//   const { pretend } = await import('./tests/fake-mic.js'); const strike = pretend('Electric piano (tine)');
// From then on the app's microphone hears strike([60, 64, 67]) and nothing else.
import { studio } from './sounds.js';

export function pretend(instrument, seed = 3) {
  const ctx = new AudioContext(), room = studio(instrument, ctx.sampleRate, seed);
  let out;
  const play = (samples, loop = false) => {
    const b = ctx.createBuffer(1, samples.length, ctx.sampleRate), s = ctx.createBufferSource();
    b.copyToChannel(samples, 0);
    Object.assign(s, { buffer: b, loop });
    s.connect(out);
    s.start();
  };
  navigator.mediaDevices.getUserMedia = async () => {
    await ctx.resume();
    out = ctx.createMediaStreamDestination();
    play(room.record([], 2), true); // the hiss of the room
    return out.stream;
  };
  return (midis, { dur = 0.9, loud = 0.06 } = {}) => play(room.record([{ t: 0.02, midis, dur, loud }], dur + 0.7));
}
