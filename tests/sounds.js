// Make-believe instruments in a make-believe room, for testing the listening.
export function random(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Each gives the partials of a key: [frequency ratio, strength, decay per second]
const str = (h, b = 0.0003) => h * Math.sqrt(1 + b * h * h);
const list = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
export const INSTRUMENTS = {
  'Grand piano': { partials: (m) => list(16, (h) => [str(h), Math.exp(-(0.3 + Math.max(0, m - 40) * 0.016) * (h - 1)), 1 + h * 0.4]) },
  'Bright piano': { partials: (m) => list(20, (h) => [str(h, 0.0005), Math.exp(-(0.12 + Math.max(0, m - 40) * 0.008) * (h - 1)) * (h % 7 ? 1 : 0.2), 1 + h * 0.25]) },
  'Honky-tonk': { partials: (m) => list(14, (h) => h).flatMap((h) => [-9, 8].map((c) => [str(h) * 2 ** (c / 1200), 0.6 * Math.exp(-(0.25 + Math.max(0, m - 40) * 0.014) * (h - 1)), 1 + h * 0.3])) },
  'Electric piano (tine)': { partials: () => [[1, 1, 1.1], [2, 0.35, 2], [3, 0.12, 3], [4, 0.05, 4], [5, 0.03, 5], [7.1, 0.25, 14]] },
  'Electric piano (FM)': { partials: () => [[1, 1, 1], [2, 0.12, 2], [3, 0.3, 2.2], [5, 0.06, 3], [13, 0.22, 5], [14, 0.1, 5], [15, 0.22, 5]] },
  'Clavinet': { partials: () => list(20, (h) => [str(h, 0.0001), Math.abs(Math.sin(h * 0.9)) / Math.sqrt(h), 1.5 + h * 0.2]) },
  'Piano with strings': { partials: (m) => [...list(14, (h) => [str(h), Math.exp(-(0.3 + Math.max(0, m - 40) * 0.016) * (h - 1)), 1 + h * 0.4]), ...list(8, (h) => [h * 1.003, 0.3 / h, -1])] },
};

/** One keyboard, speaker, room and phone. */
export function studio(name, sr, seed, { noise = 0.0006, a4 = 440 } = {}) {
  const rnd = random(seed), inst = INSTRUMENTS[name];
  // Speaker and phone: weak bass plus bumps and dips of up to about 9 dB
  const bumps = list(9, () => [90 * 2 ** (rnd() * 5.8), (rnd() - 0.5) * 2, 0.15 + rnd() * 0.4]);
  const response = (f) => Math.exp(bumps.reduce((s, [c, g, w]) => s + g * Math.exp(-((Math.log2(f / c) / w) ** 2)), 0)) / Math.sqrt(1 + (150 / f) ** 4);
  const echoes = list(7, () => [Math.round(sr * (0.006 + rnd() * 0.11)), (rnd() - 0.5) * 0.4]);
  return {
    rnd,
    /** events: [{ t, midis, dur, loud }] */
    record(events, seconds) {
      const n = Math.round(seconds * sr), dry = new Float32Array(n), out = new Float32Array(n);
      for (const e of events) for (const m of e.midis) {
        const f0 = a4 * 2 ** ((m - 69) / 12), loud = e.loud ?? 0.06;
        const start = Math.round((e.t + rnd() * 0.02) * sr), len = Math.min(n - start, Math.round((e.dur + 0.25) * sr));
        for (const [ratio, amp, decay] of inst.partials(m)) {
          const f = f0 * ratio;
          if (f > 9000) continue;
          const w = (2 * Math.PI * f) / sr, g = amp * loud * response(f), ph = rnd() * 6.28;
          for (let i = 0; i < len; i++) {
            const t = i / sr;
            const env = decay < 0 ? Math.min(1, t * 6) : Math.min(1, t * 250) * Math.exp(-t * decay * (0.5 + m / 90));
            dry[start + i] += g * env * Math.sin(w * i + ph) * (t > e.dur ? Math.exp((e.dur - t) * 18) : 1);
          }
        }
      }
      for (let i = 0; i < n; i++) {
        let v = dry[i];
        for (const [d, g] of echoes) if (i >= d) v += dry[i - d] * g;
        out[i] = v + (rnd() - 0.5) * 2 * noise;
      }
      return out;
    },
  };
}
