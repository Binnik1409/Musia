// Scores lab recordings: plays them back through the listening and compares what it hears with what
// was really played. Works in the browser (Musia Lab) and in Node (tools/score.mjs).
import { Detector, harmonicallyRelated } from '../js/detector.js';
import { Teacher } from '../js/lesson.js';
import { notesOf, script } from './scripts.js';

const BLOCK = 1024;

/** Feeds the sound to a Detector. plan(time, detector) may call detector.expect(); returns the onsets heard. */
function run(samples, sr, profile, plan = () => {}) {
  const d = new Detector(sr, profile);
  const heard = [];
  const t0 = now();
  for (let p = 0; p + BLOCK <= samples.length; p += BLOCK) {
    plan(p / sr, d, heard);
    for (const n of d.process(samples.subarray(p, p + BLOCK))) heard.push({ ...n, expected: d.expected.has(n.midi) });
  }
  const seconds = samples.length / sr;
  return { heard, drift: d.drift, cpu: (now() - t0) / seconds }; // cpu: ms of work per second of sound
}
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Groups notes struck together into steps. */
function stepsOf(notes) {
  const steps = [];
  for (const n of [...notes].sort((a, b) => a.on - b.on)) {
    const last = steps.at(-1);
    if (last && (n.step !== undefined ? n.step === last.step : n.on - last.on < 0.08)) { last.notes.push(n); last.end = Math.max(last.end, n.on); }
    else steps.push({ step: n.step, on: n.on, end: n.on, kind: n.kind ?? (0), notes: [n] });
  }
  for (const s of steps) { s.midis = [...new Set(s.notes.map((n) => n.midi))]; s.kind ||= s.midis.length > 1 ? 'chord' : 'single'; }
  return steps;
}

/** Where a script starts in a recording that only listened: the shift that lines up most notes. */
function align(notes, heard, length = Infinity, hint = null) {
  const bins = new Map();
  for (const h of heard) for (const n of notes) if (n.midi === h.midi) {
    const b = Math.round((h.time - n.on) / 0.02);
    if (b > -50) bins.set(b, (bins.get(b) ?? 0) + 1);
  }
  // Pieces repeat themselves, so a shift by one repeat can collect as many pairs as the right one. Each heard
  // note may only stand for one played note, and the best few shifts are compared that way
  const sums = [...bins.keys()].map((b) => ({ b, sum: bins.get(b) + (bins.get(b - 1) ?? 0) + (bins.get(b + 1) ?? 0) })).sort((x, y) => y.sum - x.sum);
  // When the devices' clocks say when the piece was played, only shifts near that are tried. Otherwise a shift
  // that puts the whole piece inside the recording wins over one that is nearly as good but runs off its end
  const near = (c) => hint === null || Math.abs(c.b * 0.02 - hint) <= 1.2;
  const tried = sums.filter(near).slice(0, 12);
  if (!tried.length) return hint === null ? null : align(notes, heard, length, null);
  for (const c of tried) {
    const used = new Set();
    c.shift = c.b * 0.02;
    c.got = 0;
    for (const n of notes) {
      const i = heard.findIndex((h, k) => !used.has(k) && h.midi === n.midi && Math.abs(h.time - n.on - c.shift) <= 0.04);
      if (i >= 0) { used.add(i); c.got++; }
    }
  }
  const most = Math.max(...tried.map((c) => c.got));
  const end = Math.max(...notes.map((n) => n.off));
  const fits = (c) => c.shift >= -0.1 && c.shift + end <= length + 0.5;
  const rank = (c) => (fits(c) && c.got >= 0.8 * most ? 1e6 : 0) + c.got;
  let best = null;
  for (const c of tried) if (!best || rank(c) > rank(best)) best = c;
  return best ? { shift: best.shift, support: best.got / notes.length } : null;
}

/** What was really played, in seconds from the start of the recording. */
export function truthOf(rec, profile) {
  const { meta, samples, sr } = rec;
  if (meta.truth?.length) return { notes: meta.truth, source: meta.mode === 'self' ? 'played by the computer' : 'cable' };
  const s = meta.script && script(meta.script);
  if (!s) return { notes: [], source: 'unknown' };
  const notes = notesOf(s);
  if (meta.mode === 'play') return { notes: [], steps: meta.steps, source: 'played by you, no cable' };
  const { heard } = run(samples, sr, profile);
  // The laptop and the phone both noted the time on the session's clock: when the piece was played and when
  // the recording started. That says where the piece is to within the clocks' error and the microphone's delay
  const hint = meta.playedAt && meta.startedAt ? (meta.playedAt - meta.startedAt) / 1000 : null;
  const a = align(notes, heard, samples.length / sr, hint);
  if (!a || a.support < 0.2) return { notes: [], source: 'could not line up the piece with the recording' };
  return { notes: notes.map((n) => ({ ...n, on: n.on + a.shift, off: n.off + a.shift })), source: `lined up with the piece (${Math.round(a.support * 100)}% of notes)`, aligned: true };
}

const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };
const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);

/** Hears without being told what to expect, like a transcription: share of notes found, extra notes, delay. */
export function scoreOpen(rec, notes, profile) {
  const { heard, cpu } = run(rec.samples, rec.sr, profile);
  const used = new Set();
  const delays = [];
  let found = 0;
  for (const n of [...notes].sort((a, b) => a.on - b.on)) {
    let best = -1;
    heard.forEach((h, i) => { if (!used.has(i) && h.midi === n.midi && h.time >= n.on - 0.06 && h.time <= n.on + 0.3 && (best < 0 || Math.abs(h.time - n.on) < Math.abs(heard[best].time - n.on))) best = i; });
    if (best >= 0) { used.add(best); found++; delays.push(heard[best].time - n.on); }
  }
  const extra = heard.filter((h, i) => !used.has(i));
  const overtone = extra.filter((h) => notes.some((n) => h.time >= n.on - 0.05 && h.time <= n.off + 0.3 && harmonicallyRelated(n.midi, h.midi)));
  return { notes: notes.length, found: pct(found, notes.length), extra: pct(extra.length, notes.length), extraNotOvertones: pct(extra.length - overtone.length, notes.length), delayMs: delays.length ? Math.round(median(delays) * 1000) : null, cpu: Math.round(cpu * 10) / 10 };
}

/**
 * Like practising in the app: Musia waits for each step and asks for the next as soon as it is heard.
 * change(step) can ask for other notes than were played, to see whether wrong playing would be accepted.
 */
export function scoreGuided(rec, notes, profile, { change, fixed = false } = {}) {
  const steps = stepsOf(notes);
  if (!steps.length) return null;
  let i = -1, askedAt = 0, prev = null;
  const accepted = new Array(steps.length).fill(null), wrongs = [];
  let got = new Set();
  const want = (k) => (change ? change(steps[k], k) : steps[k].midis);
  const ask = (k, t, d) => { i = k; askedAt = t; got = new Set(); d.expect(want(k)); };
  const { heard } = run(rec.samples, rec.sr, profile, (t, d, heard) => {
    // Take in what was heard during the last block
    for (const h of heard.splice(0)) {
      if (i < 0 || i >= steps.length) continue;
      const w = want(i);
      if (w.includes(h.midi)) {
        got.add(h.midi);
        if (w.every((m) => got.has(m)) && accepted[i] === null) {
          accepted[i] = h.time;
          prev = { midis: w, at: h.time };
          if (!fixed && i + 1 < steps.length) ask(i + 1, h.time, d);
        }
      } else if (!w.some((m) => harmonicallyRelated(m, h.midi) && got.has(m)) && !(prev && h.time - prev.at < 0.35 && prev.midis.some((m) => m === h.midi || harmonicallyRelated(m, h.midi)))) {
        wrongs.push(h);
      }
    }
    if (i < 0 && t >= steps[0].on - 0.15) ask(0, t, d);
    // The computer never waits: when the next step is about to be played and this one wasn't heard, it counts
    // as missed and the next one is asked for, as a player would move on after repeating it
    else if (i >= 0 && i + 1 < steps.length && t >= steps[i + 1].on - 0.15) ask(i + 1, t, d);
  });
  void heard;
  // When asking for other notes, leave out steps where those are what the player plays just before or after
  const fair = steps.map((s, k) => !change || !want(k).some((m) => !s.midis.includes(m) && [steps[k - 1], steps[k + 1]].some((o) => o?.midis.includes(m))));
  for (let k = 0; k < steps.length; k++) if (!fair[k]) accepted[k] = undefined;
  const counted = fair.filter(Boolean).length;
  const ok = accepted.filter((a) => a !== null && a !== undefined).length;
  const delays = steps.map((s, k) => accepted[k] != null && accepted[k] - s.end).filter((x) => x !== false && x > -0.1);
  const byKind = {};
  steps.forEach((s, k) => { if (!fair[k]) return; const b = (byKind[s.kind] ??= { n: 0, ok: 0 }); b.n++; if (accepted[k] != null) b.ok++; });
  return {
    steps: counted, accepted: pct(ok, counted), wrongPer100: pct(wrongs.length, steps.length),
    delayMs: delays.length ? Math.round(median(delays) * 1000) : null,
    byKind: Object.fromEntries(Object.entries(byKind).map(([k, b]) => [k, `${b.ok}/${b.n}`])),
    missed: steps.filter((s, k) => fair[k] && accepted[k] === null).slice(0, 12).map((s) => `${s.on.toFixed(1)}s ${s.midis.join('+')}`),
  };
}

/** How often wrong playing would be accepted: asked for a neighbour key, the other octave, or one note more than was played. */
export function scoreReject(rec, notes, profile) {
  const out = {};
  const variants = {
    'next key': (s, k) => s.midis.map((m, j) => (j === 0 ? m + (k % 2 ? 1 : -1) : m)),
    octave: (s, k) => s.midis.map((m) => m + (k % 2 ? 12 : -12)),
    'one more note': (s) => [...s.midis, Math.max(...s.midis) + (s.midis.length > 1 ? 3 : 4)],
  };
  for (const [name, change] of Object.entries(variants)) out[name] = scoreGuided(rec, notes, profile, { change, fixed: true })?.accepted;
  return out;
}

/** Learns a keyboard profile from a recording of the "Tuning notes" piece, as the app's tuning would. */
export function learn(rec) {
  const t = new Teacher(rec.sr);
  for (let p = 0; p + BLOCK <= rec.samples.length; p += BLOCK) t.process(rec.samples.subarray(p, p + BLOCK));
  const result = t.result();
  return result && { ...result, check: t.check(result) };
}

/** Everything about one recording. */
export function score(rec, { profile = rec.meta.profile?.data ?? {}, reject = true } = {}) {
  const truth = truthOf(rec, profile);
  const out = { file: rec.name, device: rec.meta.device?.name ?? '?', script: rec.meta.script ?? '?', mode: rec.meta.mode ?? '?', truth: truth.source, seconds: Math.round(rec.samples.length / rec.sr) };
  if (truth.notes.length) {
    out.open = scoreOpen(rec, truth.notes, profile);
    if (truth.aligned) out.open.delayMs = null; // lining up already took the delay away
    out.guided = scoreGuided(rec, truth.notes, profile);
    if (reject) out.reject = scoreReject(rec, truth.notes, profile);
  } else if (truth.steps) {
    out.live = { steps: truth.steps.length, accepted: pct(truth.steps.filter((s) => s.how === 'heard').length, truth.steps.length) };
  }
  return out;
}
