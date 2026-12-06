// Make-believe pop songs with known chords, to test js/chords.js with.
import { CHORDS, Recording, chordScore, findChords } from '../js/chords.js';
import { random } from './sounds.js';

const C = (name) => { const m = /^([A-G])([#b]?)(m?)$/.exec(name); return { root: ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? 11 : 0)) % 12, minor: !!m[3] }; };

export const SONGS = [
  { name: 'Four chords, drums and singing', bpm: 96, bars: 'C G Am F', times: 6, drums: 1, voice: 1 },
  { name: 'Ballad, two chords a bar', bpm: 68, bars: 'G,D Em,C G,D C', times: 4, drums: 0.4, voice: 1.2 },
  { name: 'Fast rock', bpm: 148, bars: 'E E A B', times: 7, drums: 1.6, voice: 0.8, bright: 1 },
  { name: 'Minor key, flat keys', bpm: 112, bars: 'Cm Ab Eb Bb', times: 6, drums: 1, voice: 1 },
  { name: 'Waltz', bpm: 120, meter: 3, bars: 'D A Bm G', times: 8, drums: 0.5, voice: 1 },
  { name: 'Out of tune, noisy phone', bpm: 104, bars: 'F C Dm Bb F C Bb Bb', times: 3, drums: 1, voice: 1, cents: 35, noise: 0.02 },
  { name: 'Busy singing, borrowed chords', bpm: 88, bars: 'A E F#m D Dm A Bm E', times: 3, drums: 1, voice: 2 },
  { name: 'Guitar only', bpm: 80, bars: 'Em C G D', times: 4, drums: 0, voice: 0 },
];

export function perform({ bpm, bars, times, drums, voice, meter = 4, cents = 0, noise = 0.003, bright = 0 }, sr = 44100, seed = 1) {
  const rnd = random(seed), beat = 60 / bpm, lead = 0.8 + rnd() * 0.7;
  const plan = Array(times).fill(bars.split(' ')).flat().map((b) => b.split(',').map(C));
  const x = new Float32Array(Math.ceil((lead + plan.length * meter * beat + 1.5) * sr)), truth = [];
  const tone = (midi, t, dur, loud, partials, { attack = 0.005, decay = 3, vibrato = 0 } = {}) => {
    const f = 440 * 2 ** ((midi - 69) / 12 + cents / 1200), a = Math.floor(t * sr), n = Math.min(x.length - a, Math.floor((dur + 0.08) * sr));
    partials.forEach((amp, h) => {
      if (f * (h + 1) > 8000 || !amp) return;
      let ph = rnd() * 6.28;
      for (let i = 0; i < n; i++) {
        const s = i / sr;
        ph += (2 * Math.PI * f * (h + 1) * (1 + vibrato * 0.012 * Math.sin(34 * s))) / sr;
        x[a + i] += loud * amp * Math.sin(ph) * Math.min(1, s / attack) * Math.exp(-s * decay) * (s > dur ? Math.exp((dur - s) * 60) : 1);
      }
    });
  };
  const thump = (t, loud, len, low) => {
    const a = Math.floor(t * sr);
    let y = 0, ph = 0;
    for (let i = 0; i < len * sr && a + i < x.length; i++) {
      const s = i / sr, w = rnd() * 2 - 1;
      y += (w - y) * 0.5;
      if (low) { ph += (2 * Math.PI * (48 + 90 * Math.exp(-s * 40))) / sr; x[a + i] += loud * Math.sin(ph) * Math.exp(-s * 18); } else x[a + i] += loud * (w - y) * Math.exp((-s * 6) / len);
    }
  };
  const guitar = [1, 0.7, 0.5, 0.35, 0.25, 0.2, 0.12].map((a, h) => a * (1 + bright * h * 0.4)), bassy = [1, 0.6, 0.35, 0.15], singing = [1, 0.9, 0.5, 0.4, 0.2, 0.1];
  const scale = new Set(plan.flat().flatMap(({ root, minor }) => [root, root + (minor ? 3 : 4), root + 7].map((p) => p % 12)));
  plan.forEach((chords, b) => {
    for (let q = 0; q < meter; q++) {
      const t = lead + (b * meter + q) * beat + (rnd() - 0.5) * 0.012, chord = chords[Math.floor((q * chords.length) / meter)];
      if (!(q % (meter / chords.length))) truth.push({ t, ...chord });
      const { root, minor } = chord, notes = [0, minor ? 3 : 4, 7, 12, minor ? 15 : 16].map((d) => 40 + ((root + 8) % 12) + d);
      for (const half of [0, 0.5]) if (!half || rnd() < 0.6) notes.forEach((m, i) => tone(m, t + half * beat + i * 0.008, beat * 0.6, 0.03 * (half ? 0.7 : 1), guitar));
      tone(28 + ((root - 4 + 12) % 12) + (q && rnd() < 0.2 ? 7 : 0), t, beat * 0.9, 0.12, bassy, { decay: 1.5 });
      if (voice) for (const half of rnd() < 0.5 ? [0] : [0, 0.5]) {
        let m;
        do m = 60 + Math.floor(rnd() * 14); while (!scale.has(m % 12) || (!half && q === 0 && ![root, root + (minor ? 3 : 4), root + 7].some((p) => p % 12 === m % 12)));
        tone(m, t + half * beat, beat * 0.45, 0.045 * voice, singing, { attack: 0.03, decay: 0.3, vibrato: 1 });
      }
      if (drums) {
        if (q % 2 === 0) thump(t, 0.3 * drums, 0.25, true); else thump(t, 0.16 * drums, 0.16, false);
        for (const h of [0, 0.5]) thump(t + h * beat, 0.04 * drums, 0.04, false);
      }
    }
  });
  // A small speaker in a room
  const out = new Float32Array(x.length), echo = Array.from({ length: 9 }, () => [Math.floor(sr * (0.005 + rnd() * 0.13)), (rnd() - 0.5) * 0.45]);
  let y = 0;
  const hp = 1 - Math.exp((-2 * Math.PI * 110) / sr);
  for (let i = 0; i < x.length; i++) {
    let v = x[i];
    for (const [d, g] of echo) v += (x[i - d] ?? 0) * g;
    y += hp * (v - y);
    out[i] = (v - y * 0.85) * 0.6 + (rnd() - 0.5) * noise;
  }
  return { samples: out, truth, end: lead + plan.length * meter * beat };
}

export async function judge(song, seed = 1, sr = 44100) {
  const { samples, truth, end } = perform(song, sr, seed), rec = new Recording(sr);
  for (let p = 0; p < samples.length; p += 1024) rec.process(samples.subarray(p, p + 1024));
  const t0 = performance.now(), found = await findChords(rec.samples(), rec.sr);
  if (!found) return { name: song.name, right: 0 };
  let ok = 0, roots = 0, n = 0;
  for (let t = truth[0].t; t < end; t += 0.1) {
    const want = truth.findLast((c) => c.t <= t), got = CHORDS[found.chords[found.beats.findLastIndex((b) => b <= t)]];
    n++;
    if (got?.root === want.root) { roots++; if (got.minor === want.minor) ok++; }
  }
  const score = chordScore(found, song.name);
  return {
    name: song.name, right: Math.round((100 * ok) / n), roots: Math.round((100 * roots) / n), bpm: `${found.bpm} (${song.bpm})`, meter: `${found.meter} (${song.meter ?? 4})`,
    fifths: found.fifths, sure: +found.sure.toFixed(2), start: score.chords.slice(0, 8).map((c) => c.name).join(' '), wanted: song.bars, bars: score.measures.length, ms: Math.round(performance.now() - t0),
  };
}
