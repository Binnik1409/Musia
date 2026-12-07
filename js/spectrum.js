// Turns the latest ~170 ms of sound into a spectrum.
export const N = 8192;
export const MAX_HZ = 5200;

export class Spectrum {
  /** size: samples per spectrum, a power of two. The default is the long one the listening is built on. */
  constructor(sampleRate, size = N) {
    const N = (this.n = size);
    this.sr = sampleRate;
    this.bins = Math.min(N / 2, Math.ceil((MAX_HZ * N) / sampleRate));
    this.mag = new Float64Array(this.bins);
    // A lopsided window: its peak sits near the newest samples, which halves the delay
    this.win = new Float64Array(N);
    const peak = Math.round(N * 0.78);
    let sum = 0;
    for (let n = 0; n < N; n++) {
      const x = n < peak ? n / peak : (N - n) / (N - peak);
      this.win[n] = 0.5 - 0.5 * Math.cos(Math.PI * x);
      sum += this.win[n];
    }
    for (let n = 0; n < N; n++) this.win[n] *= 2 / sum;
    this.cos = new Float64Array(N / 2);
    this.sin = new Float64Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / N); this.sin[i] = -Math.sin((2 * Math.PI * i) / N); }
    const bits = Math.log2(N);
    this.rev = new Uint16Array(N);
    for (let i = 0; i < N; i++) this.rev[i] = (this.rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
    this.re = new Float64Array(N);
    this.im = new Float64Array(N);
  }

  /** ring holds the latest samples, the oldest of them at index start; its length is a power of two of at least
   * this spectrum's size, and the newest samples are used. The result is in this.mag. */
  read(ring, start) {
    const { re, im, rev, cos, sin, win, mag, bins, n: N } = this;
    const mask = ring.length - 1, from = start + ring.length - N;
    for (let i = 0; i < N; i++) re[rev[i]] = ring[(from + i) & mask] * win[i];
    im.fill(0);
    for (let size = 2; size <= N; size *= 2) {
      const half = size / 2, step = N / size;
      for (let s = 0; s < N; s += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = s + j, b = a + half;
          const tr = re[b] * cos[k] - im[b] * sin[k], ti = re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
    for (let b = 0; b < bins; b++) mag[b] = Math.sqrt(re[b] * re[b] + im[b] * im[b]);
    return mag;
  }

  /** Shape of one pure tone in the spectrum: R bins either side, Q samples per bin. */
  tone() {
    const R = 5, Q = 16, N = this.n;
    const shape = new Float64Array(2 * R * Q + 1);
    for (let i = 0; i < shape.length; i++) {
      const w = (2 * Math.PI * (i / Q - R)) / N;
      let re = 0, im = 0;
      for (let n = 0; n < N; n++) { re += this.win[n] * Math.cos(w * n); im += this.win[n] * Math.sin(w * n); }
      shape[i] = Math.hypot(re, im);
    }
    return { shape, R, Q };
  }
}
