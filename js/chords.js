// Works out the chords of a song from a recording of it.
//
// The sound is cut into beats. For each beat we look at which of the twelve notes are
// strong, in the middle of the sound and in the bass, and compare that with every major
// and minor chord. The most likely *sequence* wins, since chords rarely change off the beat.
import { TPQ, finish, spell } from './model.js';
import { N, Spectrum } from './spectrum.js';

const SLOWER = 4; // chords need no high frequencies, so most samples can be left out
const FPS = 10; // how often we look at the notes, per second
const ENV = 100; // how often we look at the loudness

/** Collects a recording, from the microphone or a file. */
export class Recording {
  constructor(sampleRate) {
    this.sr = sampleRate / SLOWER;
    this.parts = [];
    this.length = 0;
    this.level = 0;
    // Low-pass filter, so that the high frequencies don't fold back
    const taps = 48, cut = 0.42 / SLOWER;
    this.fir = Float32Array.from({ length: taps }, (_, i) => {
      const x = i - (taps - 1) / 2;
      return (Math.sin(2 * Math.PI * cut * x) / (Math.PI * x)) * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / taps));
    });
    this.tail = new Float32Array(taps);
    this.phase = 0;
  }

  get seconds() { return this.length / this.sr; }

  process(samples) {
    const { fir, tail } = this, taps = fir.length;
    const all = new Float32Array(taps + samples.length);
    all.set(tail);
    all.set(samples, taps);
    const out = [];
    let sum = 0;
    let i = this.phase;
    for (; i < samples.length; i += SLOWER) {
      let v = 0;
      for (let j = 0; j < taps; j++) v += all[i + j + 1] * fir[j];
      out.push(v);
      sum += v * v;
    }
    this.phase = i - samples.length;
    this.tail = all.slice(-taps);
    this.parts.push(Float32Array.from(out));
    this.length += out.length;
    this.level = Math.min(1, Math.max(0, 1 + Math.log10(Math.sqrt(sum / (out.length || 1)) + 1e-9) / 3.5));
  }

  samples() {
    const all = new Float32Array(this.length);
    let at = 0;
    for (const p of this.parts) { all.set(p, at); at += p.length; }
    return all;
  }
}

// ---------- Beats ----------

/** How suddenly the sound gets louder, in four ranges of pitch, 100 times a second. */
function onsets(x, sr) {
  const hop = sr / ENV, count = Math.floor(x.length / hop);
  const env = new Float32Array(count);
  let low = x;
  for (const cut of [2000, 600, 150, 0]) {
    // Split off what lies above the cut
    const a = 1 - Math.exp((-2 * Math.PI * cut) / sr);
    const band = new Float32Array(x.length), rest = new Float32Array(x.length);
    let y = 0, z = 0;
    for (let i = 0; i < x.length; i++) { y += a * (low[i] - y); z += a * (y - z); rest[i] = cut ? z : 0; band[i] = low[i] - rest[i]; }
    low = rest;
    let before = -Infinity;
    const loud = new Float32Array(count);
    let mean = 0;
    for (let k = 0; k < count; k++) {
      let e = 0;
      for (let i = Math.floor(k * hop); i < Math.floor((k + 1) * hop); i++) e += band[i] * band[i];
      loud[k] = e;
      mean += e / count;
    }
    let smooth = 0;
    for (let k = 0; k < count; k++) {
      smooth += (loud[k] - smooth) * 0.45;
      const db = Math.log(smooth / (mean + 1e-12) + 0.01);
      if (before > -Infinity) env[k] += Math.max(0, db - before);
      before = db;
    }
  }
  // Compare with the surroundings, so that quiet passages count as well
  const out = new Float32Array(count);
  let sd = 0;
  for (let k = 0; k < count; k++) {
    let m = 0, n = 0;
    for (let j = Math.max(0, k - 40); j < Math.min(count, k + 40); j++) { m += env[j]; n++; }
    out[k] = Math.max(0, env[k] - m / n);
    sd += out[k] ** 2;
  }
  sd = Math.sqrt(sd / count) || 1;
  return out.map((v) => v / sd);
}

/** The time between beats, in steps of the loudness curve. */
function beatLength(env) {
  const most = Math.round(ENV * 4.2), ac = new Float32Array(most);
  for (let l = 1; l < most; l++) {
    let s = 0;
    for (let k = l; k < env.length; k++) s += env[k] * env[k - l];
    ac[l] = s / (env.length - l || 1);
  }
  const at = (l) => { const i = Math.floor(l); return i + 1 < most ? ac[i] + (ac[i + 1] - ac[i]) * (l - i) : 0; };
  let best = 0, top = -1;
  for (let l = ENV * 0.33; l <= ENV * 1.05; l += 0.1) { // 57 to 180 beats a minute
    const bpm = (60 * ENV) / l;
    const s = (at(l) + at(2 * l) * 0.8 + at(4 * l) * 0.6 + at(3 * l) * 0.3) * Math.exp(-0.5 * (Math.log2(bpm / 105) / 0.55) ** 2);
    if (s > top) { top = s; best = l; }
  }
  return best;
}

/** Places beats where the sound has accents, as evenly as possible. */
function findBeats(env, period) {
  const n = env.length, score = new Float32Array(n), from = new Int32Array(n).fill(-1);
  const soft = env.map((v, k) => v * 0.6 + (env[k - 1] ?? 0) * 0.2 + (env[k + 1] ?? 0) * 0.2);
  for (let k = 0; k < n; k++) {
    let top = 0, arg = -1;
    for (let j = Math.round(k - period * 1.5); j <= k - period * 0.6; j++) {
      if (j < 0) continue;
      const s = score[j] - 90 * Math.log((k - j) / period) ** 2;
      if (s > top) { top = s; arg = j; }
    }
    score[k] = soft[k] + top;
    from[k] = arg;
  }
  let k = n - 1;
  for (let j = Math.max(0, Math.floor(n - period * 1.2)); j < n; j++) if (score[j] > score[k]) k = j;
  const beats = [];
  for (; k >= 0; k = from[k]) beats.push(k / ENV);
  return beats.reverse();
}

// ---------- Notes ----------

/** The peaks in the spectrum, 10 times a second: [{ pitch, amp }]. */
async function findPeaks(x, sr, progress) {
  const fft = new Spectrum(sr), ring = new Float32Array(N), frames = [];
  const hop = sr / FPS, count = Math.floor(x.length / hop);
  let pause = performance.now();
  for (let k = 0; k < count; k++) {
    const end = Math.floor((k + 1) * hop);
    for (let i = 0; i < N; i++) ring[i] = x[end - N + i] ?? 0;
    const mag = fft.read(ring, 0), peaks = [];
    const last = Math.min(mag.length - 2, Math.floor((2600 * N) / sr));
    let around = 0;
    const W = 14;
    for (let b = 0; b < 2 * W; b++) around += mag[b];
    for (let b = W; b < last; b++) {
      around += mag[b + W] - mag[b - W];
      const m = mag[b];
      if (m <= mag[b - 1] || m < mag[b + 1] || m < (1.8 * around) / (2 * W)) continue;
      const [a, c, d] = [mag[b - 1], m, mag[b + 1]].map((v) => Math.log(v + 1e-12));
      const f = ((b + (0.5 * (a - d)) / (a - 2 * c + d || 1)) * sr) / N;
      peaks.push({ pitch: 69 + 12 * Math.log2(f / 440), amp: m - around / (2 * W) });
    }
    frames.push(peaks);
    if (performance.now() - pause > 60) { progress(k / count); await new Promise((r) => setTimeout(r)); pause = performance.now(); }
  }
  return frames;
}

/** How far the whole recording is off from standard pitch, in semitones. */
function tuningOf(frames) {
  let re = 0, im = 0;
  for (const f of frames) for (const { pitch, amp } of f) {
    if (pitch < 50) continue;
    const w = Math.sqrt(amp), a = 2 * Math.PI * pitch;
    re += w * Math.cos(a);
    im += w * Math.sin(a);
  }
  return Math.atan2(im, re) / (2 * Math.PI);
}

// Every played note also makes overtones, and the fifth one turns a minor chord into a major
// one if it is taken for a note. So explain what we see as a mix of whole notes.
const LOW = 28, HIGH = 88, TOP = 100;
const NOTE = [0, 12, 19, 24, 28, 31, 34, 36, 38, 40].map((up, h) => [up, 0.72 ** h]);
function notesIn(seen) {
  const act = new Float64Array(HIGH - LOW + 1).fill(0.1), model = new Float64Array(TOP + 1);
  for (let it = 0; it < 60; it++) {
    model.fill(1e-4);
    act.forEach((a, i) => { for (const [up, w] of NOTE) if (LOW + i + up <= TOP) model[LOW + i + up] += a * w; });
    act.forEach((a, i) => {
      let got = 0, sum = 0.12; // the extra weight keeps the mix simple
      for (const [up, w] of NOTE) if (LOW + i + up <= TOP) { got += (w * seen[LOW + i + up]) / model[LOW + i + up]; sum += w; }
      act[i] = (a * got) / sum;
    });
  }
  return act;
}

// The 24 chords, and silence
export const CHORDS = [0, 1].flatMap((minor) => Array.from({ length: 12 }, (_, root) => ({ root, minor: !!minor })));
const tones = ({ root, minor }) => [root, (root + (minor ? 3 : 4)) % 12, (root + 7) % 12];

function likeness(middle, bass, chord) {
  const [r, t, f] = tones(chord);
  let other = 0;
  for (let p = 0; p < 12; p++) if (p !== r && p !== t && p !== f) other += middle[p];
  // A chord is as convincing as its weakest note, which tells major from minor
  const fit = middle[r] + middle[t] + middle[f] - other * 0.45 + 0.8 * Math.min(middle[r], middle[t], middle[f]);
  return fit + 0.9 * bass[r] + 0.2 * bass[f] + 0.15 * bass[t] - 0.35 * bass[(r + 1) % 12] - 0.35 * bass[(r + 11) % 12];
}

/** The most likely sequence of chords. change(i) is the cost of a new chord on beat i. */
function bestPath(scores, change) {
  const S = scores[0].length;
  let cost = scores[0].slice();
  const back = [];
  for (let i = 1; i < scores.length; i++) {
    let top = 0;
    for (let s = 1; s < S; s++) if (cost[s] > cost[top]) top = s;
    const c = change(i), from = new Uint8Array(S), next = new Float64Array(S);
    for (let s = 0; s < S; s++) {
      const stay = cost[s], move = cost[top] - c;
      from[s] = stay >= move ? s : top;
      next[s] = Math.max(stay, move) + scores[i][s];
    }
    back.push(from);
    cost = next;
  }
  let s = cost.indexOf(Math.max(...cost));
  const path = [s];
  for (let i = back.length - 1; i >= 0; i--) path.push((s = back[i][s]));
  return path.reverse();
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];

/**
 * recording: Float32Array at sr. Returns { bpm, meter, fifths, beats: [time], chords: [0..24 for each beat], first, sure }
 * where first is the first beat of the first bar and sure is 0..1; or null when there is too little music.
 */
export async function findChords(x, sr, progress = () => {}) {
  const env = onsets(x, sr), period = beatLength(env), beats = findBeats(env, period);
  if (beats.length < 12) return null;
  const frames = await findPeaks(x, sr, progress), tune = tuningOf(frames);

  // Strength of the twelve notes during each beat
  const seen = (0.27 * N) / sr; // the spectrum shows what sounded a little earlier
  const perBeat = beats.map((t, i) => {
    const end = beats[i + 1] ?? t + period / ENV;
    const middle = new Float64Array(12), bass = new Float64Array(12), sum = new Float64Array(TOP + 1);
    let loud = 0, used = 0;
    for (let k = Math.max(0, Math.floor((t + seen) * FPS)); k <= (end + seen) * FPS && k < frames.length; k++) {
      let top = 0;
      for (const p of frames[k]) if (p.amp > top) top = p.amp;
      if (!top) continue;
      used++;
      loud += top;
      for (const p of frames[k]) {
        const pitch = p.pitch - tune, near = Math.round(pitch);
        if (near >= LOW && near <= TOP) sum[near] += Math.exp(-(((pitch - near) / 0.3) ** 2)) * (p.amp / top) ** 0.6;
      }
    }
    if (used) notesIn(sum.map((v) => v / used)).forEach((v, i) => {
      const near = LOW + i;
      middle[near % 12] += v * Math.exp(-(((near - 62) / 13) ** 2));
      if (near <= 52) bass[near % 12] += v * (near < 46 ? 1 : 0.5);
    });
    const norm = (v) => { const s = Math.hypot(...v) || 1; return Array.from(v, (a) => a / s); };
    return { middle: norm(middle), bass: norm(bass), loud: used ? loud / used : 0 };
  });

  // The key, from how often each note is heard
  const all = Array(12).fill(0);
  for (const b of perBeat) b.middle.forEach((v, p) => (all[p] += v + b.bass[p] * 0.5));
  const inKey = (k) => MAJOR.reduce((s, d) => s + all[(k + d) % 12], 0) + 0.3 * (all[k] + all[(k + 7) % 12] + all[(k + 9) % 12]);
  let key = 0;
  for (let k = 1; k < 12; k++) if (inKey(k) > inKey(key)) key = k;
  const home = CHORDS.map((c) => tones(c).every((p) => MAJOR.includes((p - key + 12) % 12)));

  const typical = perBeat.map((b) => b.loud).sort((a, b) => a - b)[perBeat.length >> 1];
  const scores = perBeat.map((b) => Float64Array.from([
    ...CHORDS.map((c, i) => likeness(b.middle, b.bass, c) + (home[i] ? 0.12 : 0)),
    b.loud < typical * 0.06 ? 4 : 0.6, // silence
  ]));

  // First find the changes, then where the bars begin, then try again knowing that
  let path = bestPath(scores, () => 1.1);
  const changes = path.map((c, i) => (i && c !== path[i - 1] ? 1 : 0));
  let meter = 4, first = 0, top = -1;
  for (const m of [4, 3]) for (let f = 0; f < m; f++) {
    let on = 0, total = 0, accent = 0, n = 0;
    changes.forEach((c, i) => { total += c; if (i % m === f) { on += c; accent += env[Math.round(beats[i] * ENV)] ?? 0; n++; } });
    // By chance one change in m would fall there; 4 is far more common than 3
    const s = (on / (total || 1) - 1 / m) / (1 - 1 / m) + 0.02 * (accent / (n || 1)) - (m === 3 ? 0.12 : 0);
    if (s > top) { top = s; meter = m; first = f; }
  }
  path = bestPath(scores, (i) => { const at = (i - first + meter) % meter; return at === 0 ? 0.7 : at * 2 === meter ? 1.2 : 2; });

  // How much better each choice was than the next best
  let sure = 0;
  path.forEach((c, i) => { sure += scores[i][c] - Math.max(...scores[i].filter((_, j) => j !== c)) > -0.1 ? 1 / path.length : 0; });
  const fifths = ((key * 7 + 5) % 12) - 5;
  const bpm = Math.round((60 * (beats.length - 1)) / (beats.at(-1) - beats[0]));
  return { bpm, meter, fifths, beats, chords: path, first, sure };
}

export function chordName(c, fifths) {
  if (c === CHORDS.length) return '';
  const { root, minor } = CHORDS[c], n = spell(60 + root, fifths);
  return n.step + ({ '-1': '♭', 1: '♯' }[n.alter] ?? '') + (minor ? 'm' : '');
}

/** Turn the chords into a piece to practise: chords in the right hand, bass notes in the left. */
export function chordScore({ bpm, meter, fifths, chords, first }, title) {
  const none = CHORDS.length;
  // Start with a whole bar, and leave out silence at both ends
  let list = first ? [...Array(meter - first).fill(none), ...chords] : [...chords];
  while (list.length % meter) list.push(none);
  const bars = [];
  for (let i = 0; i < list.length; i += meter) bars.push(list.slice(i, i + meter));
  const empty = (b) => b.every((c) => c === none);
  while (bars.length > 1 && empty(bars[0])) bars.shift();
  while (bars.length > 1 && empty(bars.at(-1))) bars.pop();

  const len = meter * TPQ, notes = [], names = [];
  let centre = 64;
  const add = (midi, start, dur, hand) => notes.push({ midi, start, dur, hand, voice: 1, ...spell(midi, fifths) });
  bars.forEach((bar, i) => {
    for (let b = 0; b < meter;) {
      let n = 1;
      while (b + n < meter && bar[b + n] === bar[b]) n++;
      if (bar[b] !== none) {
        const start = i * len + b * TPQ, dur = n * TPQ, t = tones(CHORDS[bar[b]]);
        // The position of the chord that is closest to the one before, around middle C
        const shapes = [];
        for (let base = 55; base <= 66; base++) {
          if (!t.includes(base % 12)) continue;
          shapes.push(t.map((p) => base + ((p - base) % 12 + 12) % 12).sort((x, y) => x - y));
        }
        const mid = (s) => (s[0] + s[1] + s[2]) / 3;
        const cost = (s) => Math.abs(mid(s) - centre) + 0.3 * Math.abs(mid(s) - 64);
        const shape = shapes.reduce((x, y) => (cost(y) < cost(x) ? y : x));
        centre = mid(shape);
        for (const m of shape) add(m, start, dur, 'R');
        add(36 + ((t[0] - 4 + 12) % 12) + 4, start, dur, 'L'); // E2 to E♭3
        names.push({ tick: start, name: chordName(bar[b], fifths) });
      }
      b += n;
    }
  });
  return finish({
    title, composer: 'Chords by ear', tempo: bpm, notes, chords: names,
    measures: bars.map((_, i) => ({ start: i * len, len, num: meter, den: 4, fifths })),
  });
}
