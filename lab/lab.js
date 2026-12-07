// Musia Lab: records test pieces with the real listening on any device, and scores the recordings.
// It is separate from the app and changes nothing there; it only reads the keyboard profiles the app saved.
import { Detector } from '../js/detector.js';
import { midiName } from '../js/model.js';
import { SCRIPTS, notesOf, script } from './scripts.js';
import { encodeWav, withMeta } from './wav.js';
import * as server from './backend.js';

const VERSION = 'lab 2';
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', className: cls ?? '' });
$('version').textContent = VERSION;

// ---------- Profiles saved by the app on this device ----------
const appSettings = (() => { try { return JSON.parse(localStorage.getItem('fermata.settings') || '{}'); } catch { return {}; } })();
const profiles = [{ id: '', name: 'Not tuned', data: {} }, ...(appSettings.sounds ?? []).map((s) => ({ id: s.id, name: s.name, data: s }))];
for (const sel of [$('profile'), $('score-profile')]) {
  if (sel === $('score-profile')) sel.append(el('option', 'Profile the recording was made with'));
  for (const p of profiles) sel.append(Object.assign(el('option', sel === $('profile') ? `Keyboard: ${p.name}` : `Score as: ${p.name}`), { value: p.id }));
}
$('profile').value = appSettings.sound ?? '';
const profile = () => profiles.find((p) => p.id === $('profile').value) ?? profiles[0];
$('profile').onchange = () => detector?.setInstrument(profile().data);

$('device-name').value = localStorage.getItem('musia.lab.device') || guessDevice();
$('device-name').oninput = () => localStorage.setItem('musia.lab.device', $('device-name').value);
function guessDevice() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad|Macintosh.*Mobile/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : 'Computer';
  const browser = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : 'browser';
  return `${os}, ${browser}`;
}

// ---------- Microphone ----------
let ctx, stream, node, detector, firstFrame = null, chunks = [], recording = false, cpu = { work: 0, sound: 0 };
const live = []; // what the listening heard while recording: { midi, time }
let onHeard = () => {};
const recent = [];

async function startMic() {
  if (ctx) return;
  try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch { /* older iOS */ }
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume();
  await ctx.audioWorklet.addModule('tap.js');
  detector = new Detector(ctx.sampleRate, profile().data);
  const src = ctx.createMediaStreamSource(stream);
  node = new AudioWorkletNode(ctx, 'lab-tap');
  const mute = ctx.createGain();
  mute.gain.value = 0;
  src.connect(node).connect(mute).connect(ctx.destination);
  node.port.onmessage = ({ data: { frame, samples } }) => {
    if (recording) {
      if (firstFrame === null) firstFrame = frame;
      chunks.push(samples);
    }
    const t0 = performance.now();
    const notes = detector.process(samples);
    cpu.work += performance.now() - t0;
    cpu.sound += samples.length / ctx.sampleRate;
    for (const n of notes) {
      const at = recording && firstFrame !== null ? (frame - firstFrame + samples.length) / ctx.sampleRate : null;
      if (at !== null) live.push({ midi: n.midi, time: +at.toFixed(3), expected: detector.expected.has(n.midi) });
      showHeard(n.midi);
      onHeard(n);
    }
  };
  stream.getTracks()[0].addEventListener('ended', () => say('The microphone was taken away, for example by a phone call. Start it again.'));
  $('mic-go').textContent = 'Microphone on';
  $('mic-go').disabled = true;
  showInfo();
  setInterval(showInfo, 2000);
  requestAnimationFrame(meter);
}
$('mic-go').onclick = () => startMic().catch((e) => say(e.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this page in the browser’s settings.' : `Couldn’t start the microphone: ${e.message}`));

function meter() {
  if (detector) $('meter').style.transform = `scaleX(${detector.level})`;
  requestAnimationFrame(meter);
}
function showHeard(midi) {
  recent.unshift(midi);
  recent.length = Math.min(recent.length, 14);
  $('heard').replaceChildren(...recent.map((m, i) => el('span', midiName(m), i === 0 ? 'new' : '')));
}

/** What this device and browser say about the sound they give us. */
function deviceInfo() {
  const s = stream?.getAudioTracks()[0]?.getSettings?.() ?? {};
  return {
    name: $('device-name').value.trim() || guessDevice(),
    ua: navigator.userAgent,
    sampleRate: ctx?.sampleRate,
    baseLatency: ctx?.baseLatency, outputLatency: ctx?.outputLatency,
    mic: { echoCancellation: s.echoCancellation, noiseSuppression: s.noiseSuppression, autoGainControl: s.autoGainControl, sampleRate: s.sampleRate, channelCount: s.channelCount, latency: s.latency, label: stream?.getAudioTracks()[0]?.label },
    midi: !!navigator.requestMIDIAccess,
  };
}
function showInfo() {
  const d = deviceInfo(), ms = (x) => (x === undefined || x === null ? '–' : `${Math.round(x * 1000)} ms`);
  const yesNo = (x) => (x === undefined ? 'not reported' : x ? 'ON (bad for music)' : 'off');
  const rows = [
    ['Browser', d.ua],
    ['Sample rate', d.sampleRate ? `${d.sampleRate} Hz` : '–'],
    ['Microphone', d.mic.label || '–'],
    ['Echo cancelling', yesNo(d.mic.echoCancellation)],
    ['Noise suppression', yesNo(d.mic.noiseSuppression)],
    ['Automatic volume', yesNo(d.mic.autoGainControl)],
    ['Delay reported', `input ${ms(d.mic.latency)}, audio ${ms(d.baseLatency)}, output ${ms(d.outputLatency)}`],
    ['Listening work', cpu.sound ? `${(cpu.work / cpu.sound).toFixed(1)} ms per second of sound (${((cpu.work / cpu.sound) / 10).toFixed(1)}% of one core)` : '–'],
    ['Room noise', detector ? `${(20 * Math.log10(detector.floor + 1e-9)).toFixed(0)} dB` : '–'],
    ['Keyboard pitch', detector ? `${detector.drift >= 0 ? '+' : ''}${detector.drift.toFixed(0)} cents from the profile` : '–'],
    ['Web MIDI (cable)', d.midi ? 'yes' : 'no'],
  ];
  $('info').replaceChildren(...rows.map(([k, v]) => { const tr = el('tr'); tr.append(el('th', k), el('td', v)); return tr; }));
}

// ---------- Cable ----------
let midi = null;
const cableLog = []; // { midi, on, off, vel } in seconds of the recording
const down = new Map();
const cableRecent = [];
$('cable-help').hidden = false;
if (!navigator.requestMIDIAccess) {
  $('cable-go').disabled = true;
  $('cable-help').textContent = 'This browser can’t use a keyboard cable (iPhones and iPads can’t). That’s fine: this device can still listen and record while a computer makes the keyboard play.';
}
$('cable-go').onclick = async () => {
  try { midi = await navigator.requestMIDIAccess(); } catch { say('The browser didn’t allow the keyboard. Allow MIDI devices for this page and try again.'); return; }
  midi.onstatechange = showCable;
  showCable();
};
function showCable() {
  const ins = [...midi.inputs.values()].filter((i) => i.state === 'connected');
  const outs = [...midi.outputs.values()].filter((o) => o.state === 'connected' && !/through/i.test(o.name ?? ''));
  for (const i of ins) i.onmidimessage = onMidi;
  $('cable-out').replaceChildren(...outs.map((o) => Object.assign(el('option', `Play on: ${o.name}`), { value: o.id })));
  $('cable-out').hidden = $('cable-test').hidden = !outs.length;
  $('cable-go').textContent = ins.length ? `Connected: ${ins.map((i) => i.name).join(', ')}` : 'No keyboard found. Plug it in and switch it on.';
}
const output = () => midi && [...midi.outputs.values()].find((o) => o.id === $('cable-out').value);
$('cable-test').onclick = () => {
  const o = output();
  if (!o) return;
  const t = performance.now();
  for (const m of [60, 64, 67]) { o.send([0x90, m, 80], t); o.send([0x80, m, 0], t + 700); }
};
function onMidi({ data: [status, key, vel], timeStamp }) {
  const type = status & 0xf0;
  const at = recording ? secondsAt(timeStamp) : null;
  if (type === 0x90 && vel > 0) {
    cableRecent.unshift(key);
    cableRecent.length = Math.min(cableRecent.length, 14);
    $('cable-heard').replaceChildren(...cableRecent.map((m) => el('span', midiName(m))));
    if (at !== null) { const n = { midi: key, on: at, off: at + 0.5, vel }; cableLog.push(n); down.set(key, n); }
    onCable(key);
  } else if ((type === 0x80 || (type === 0x90 && vel === 0)) && at !== null && down.has(key)) {
    down.get(key).off = at;
    down.delete(key);
  }
}
let onCable = () => {};

/** The performance.now() time at which the recording started. */
function perfAtStart() {
  if (!ctx || firstFrame === null) return null;
  const ts = ctx.getOutputTimestamp?.();
  return ts?.performanceTime ? ts.performanceTime + (firstFrame / ctx.sampleRate - ts.contextTime) * 1000 : performance.now() + (firstFrame / ctx.sampleRate - ctx.currentTime) * 1000;
}

/** Where a moment (performance.now() time) falls in the recording, in seconds. */
function secondsAt(perfMs) {
  if (!ctx || firstFrame === null) return null;
  const ts = ctx.getOutputTimestamp?.();
  const ctxTime = ts?.performanceTime ? ts.contextTime + (perfMs - ts.performanceTime) / 1000 : ctx.currentTime + (perfMs - performance.now()) / 1000;
  return +((ctxTime * ctx.sampleRate - firstFrame) / ctx.sampleRate).toFixed(4);
}

// ---------- Running a test ----------
for (const [id, s] of Object.entries(SCRIPTS)) $('piece').append(Object.assign(el('option', s.name), { value: id }));
const mode = () => document.querySelector('input[name=mode]:checked').value;
function explain() {
  $('piece-about').textContent = SCRIPTS[$('piece').value].about;
  $('mode-help').textContent = {
    self: 'A computer with the cable makes the keyboard play the piece through its own speakers, exactly the same every time. Other phones can choose “Only record” and listen at the same time.',
    play: 'You play the notes shown, at your own speed, like in Musia. With the cable connected, the lab also knows exactly what you played.',
    listen: 'This device just records. Start it a few seconds before the keyboard starts playing, and stop it after. The piece is lined up with the recording afterwards.',
  }[mode()];
}
$('piece').onchange = explain;
for (const r of document.querySelectorAll('input[name=mode]')) r.onchange = explain;
explain();

let run = null, last = null;
$('run').onclick = async () => {
  try { await startMic(); } catch (e) { say(`The microphone is needed: ${e.message}`); return; }
  if (mode() === 'self' && !output()) { say('Connect the keyboard with the cable first (step 2), or choose another way to run the test.'); return; }
  begin();
};
$('stop').onclick = () => finish(true);
$('skip').onclick = () => run?.skip?.();

function begin() {
  const s = script($('piece').value);
  chunks = [];
  firstFrame = null;
  live.length = cableLog.length = 0;
  down.clear();
  recording = true;
  detector.setInstrument(profile().data);
  detector.expect([]);
  run = { script: s, mode: mode(), started: new Date(), t0: performance.now(), steps: [], truth: null };
  $('run').hidden = true;
  $('stop').hidden = false;
  $('done-box').hidden = true;
  $('play-box').hidden = run.mode !== 'play';
  $('skip').hidden = run.mode !== 'play';
  if (run.mode === 'self') playOnKeyboard(s);
  if (run.mode === 'play') guide(s);
  tick();
}

function tick() {
  if (!run) return;
  const passed = (performance.now() - run.t0) / 1000;
  const total = run.mode === 'play' ? run.script.events.filter((e) => e.midis).length : run.script.seconds + (run.mode === 'self' ? 1 : 0);
  const done = run.mode === 'play' ? run.index ?? 0 : passed;
  $('progress').style.width = `${Math.min(100, (done / total) * 100)}%`;
  if (run.mode === 'self' && passed > total) return finish();
  if (run.mode === 'listen') say(`Recording: ${Math.floor(passed)} s. Press Stop when the keyboard has finished.`);
  requestAnimationFrame(tick);
}

/** Make the keyboard play the piece over the cable. The truth is what was sent. */
function playOnKeyboard(s) {
  run.place = sendPiece(output(), s, performance.now() + 1000);
  say('The keyboard is playing. Keep quiet until it has finished.');
}

/** Sends a piece to the keyboard, starting at a performance.now() time. Returns a function that gives its notes
 * in seconds of the recording that is running. */
function sendPiece(o, s, start) {
  for (const e of s.events) {
    const t = start + e.t * 1000;
    if (e.pedal !== undefined) { o.send([0xb0, 64, e.pedal ? 127 : 0], t); continue; }
    e.midis.forEach((m, j) => {
      const on = t + j * (e.spread ?? 0) * 1000;
      o.send([0x90, m, e.vel], on);
      o.send([0x80, m, 0], t + e.dur * 1000);
    });
  }
  // Placed in the recording once it has started; until then the start isn't known
  return () => notesOf(s).map((n) => ({ ...n, on: secondsAt(start + n.on * 1000), off: secondsAt(start + n.off * 1000) }));
}

/** Show the notes one step at a time and wait until they are heard, like Musia does. */
function guide(s) {
  const steps = s.events.filter((e) => e.midis);
  run.index = 0;
  let got = new Set(), askedAt = 0;
  const show = () => {
    if (run.index >= steps.length) return finish();
    const m = steps[run.index].midis;
    got = new Set();
    askedAt = secondsNow();
    detector.expect(m);
    $('play-names').textContent = m.map((x) => midiName(x)).join(' + ');
    drawKeys(m);
  };
  const next = (how) => {
    run.steps.push({ midis: steps[run.index].midis, start: askedAt, end: secondsNow(), how });
    run.index++;
    show();
  };
  onHeard = (n) => {
    if (run?.mode !== 'play' || run.index >= steps.length) return;
    if (steps[run.index].midis.includes(n.midi)) got.add(n.midi);
    if (steps[run.index].midis.every((x) => got.has(x))) next('heard');
  };
  run.skip = () => next('skipped');
  say('Play the notes shown. The lab moves on when it hears them. Use Skip if it doesn’t.');
  show();
}
const secondsNow = () => +((chunks.length * 1024) / (ctx?.sampleRate || 48000)).toFixed(3);

function finish(stopped = false) {
  if (!run) return;
  recording = false;
  onHeard = () => {};
  detector.expect([]);
  if (run.mode === 'self') { const o = output(); o?.send([0xb0, 123, 0]); o?.send([0xb0, 64, 0]); }
  const sr = ctx.sampleRate, samples = new Float32Array(chunks.length * 1024);
  chunks.forEach((c, i) => samples.set(c, i * 1024));
  const truth = run.mode === 'self' ? run.place().filter((n) => n.on !== null && n.on < samples.length / sr) : cableLog.length ? [...cableLog] : undefined;
  const meta = {
    v: 1, lab: VERSION, device: deviceInfo(), profile: { name: profile().name, data: profile().data },
    script: run.script.id, mode: run.mode, started: run.started.toISOString(), stopped,
    truth, cable: cableLog.length ? [...cableLog] : undefined, steps: run.mode === 'play' ? run.steps : undefined,
    live: [...live], drift: detector.drift, cpu: cpu.sound ? +(cpu.work / cpu.sound).toFixed(2) : null,
  };
  const stamp = run.started.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const name = `musia-lab_${meta.device.name}_${run.script.id}_${run.mode}_${stamp}.wav`.replace(/[^\w.-]+/g, '-');
  last = { name, buf: encodeWav(samples, sr, meta) };
  saved.push(last);
  const heardSteps = run.steps.filter((s) => s.how === 'heard').length;
  $('done-text').textContent = `Recorded ${Math.round(samples.length / sr)} seconds (${(last.buf.byteLength / 1e6).toFixed(1)} MB).`
    + (run.mode === 'play' ? ` Musia heard ${heardSteps} of ${run.steps.length} steps without skipping.` : '')
    + (truth ? ` ${truth.length} notes are known exactly from the cable.` : '')
    + ' Save the recording and send it on, or score it here.';
  $('share').hidden = !(navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(1)], 'x.wav', { type: 'audio/wav' })] }));
  run = null;
  $('run').hidden = false;
  $('stop').hidden = $('skip').hidden = $('play-box').hidden = true;
  $('done-box').hidden = false;
  say('');
}

const saved = [];
$('save').onclick = () => {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([last.buf], { type: 'audio/wav' }));
  a.download = last.name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
};
$('share').onclick = () => navigator.share({ files: [new File([last.buf], last.name, { type: 'audio/wav' })], title: last.name }).catch(() => {});
$('score-now').onclick = () => scoreAll([{ name: last.name, buf: last.buf.slice(0) }]);

function say(text) { $('score-status').textContent = ''; $('mode-help').dataset.msg = text; if (text) $('mode-help').textContent = text; else explain(); }

// ---------- A keyboard picture for "I play it" ----------
function drawKeys(midis) {
  const c = $('play-keys'), dpr = Math.min(3, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight;
  c.width = w * dpr;
  c.height = h * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const black = (m) => [1, 3, 6, 8, 10].includes(m % 12);
  let lo = Math.min(...midis) - 5, hi = Math.max(...midis) + 5;
  while (lo % 12 !== 0) lo--;
  while (hi % 12 !== 11) hi++;
  const whites = [];
  for (let m = lo; m <= hi; m++) if (!black(m)) whites.push(m);
  const kw = w / whites.length, css = getComputedStyle(document.body);
  whites.forEach((m, i) => {
    g.fillStyle = midis.includes(m) ? css.getPropertyValue('--accent') : '#fdfcf9';
    g.fillRect(i * kw + 1, 0, kw - 2, h);
    if (m % 12 === 0) { g.fillStyle = '#888'; g.font = '11px system-ui'; g.fillText(midiName(m), i * kw + 3, h - 6); }
  });
  whites.forEach((m, i) => {
    if (!black(m + 1) || m + 1 > hi) return;
    g.fillStyle = midis.includes(m + 1) ? css.getPropertyValue('--accent') : '#222';
    g.fillRect((i + 1) * kw - kw * 0.3, 0, kw * 0.6, h * 0.6);
  });
}

// ---------- Scoring ----------
let worker, jobs = 0;
const pending = new Map();
function work(msg, transfer) {
  worker ??= new Worker('score-worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => { pending.get(data.id)?.(data); pending.delete(data.id); };
  const id = ++jobs;
  return new Promise((ok) => { pending.set(id, ok); worker.postMessage({ id, ...msg }, transfer); });
}
let learned = null;
$('files').onchange = async () => {
  const files = [...$('files').files];
  await scoreAll(await Promise.all(files.map(async (f) => ({ name: f.name, buf: await f.arrayBuffer() }))));
};
$('learn').onclick = () => $('learn-file').click();
$('learn-file').onchange = async () => {
  const f = $('learn-file').files[0];
  if (!f) return;
  $('score-status').textContent = `Learning a profile from ${f.name}…`;
  const { learned: p, error } = await work({ name: f.name, learnFrom: await f.arrayBuffer() });
  if (!p) { $('score-status').textContent = error ?? 'No profile could be learned from that recording. It needs the “Tuning notes” piece.'; return; }
  learned = p;
  $('score-profile').append(Object.assign(el('option', `Score as: learned from ${f.name}`), { value: 'learned' }));
  $('score-profile').value = 'learned';
  $('score-status').textContent = `Learned: A4 = ${p.a4} Hz, ${p.notes.length} notes; it heard ${p.check.heard} of ${p.check.total} of the tuning sounds back.`;
};
const scoreProfile = () => {
  const v = $('score-profile').value;
  if (v === 'learned') return learned;
  const p = profiles.find((x) => x.id === v && $('score-profile').selectedIndex > 0);
  return p ? p.data : null;
};

const results = [];
async function scoreAll(files) {
  for (const [i, f] of files.entries()) {
    $('score-status').textContent = `Scoring ${i + 1} of ${files.length}: ${f.name}…`;
    const { result, error } = await work({ name: f.name, buf: f.buf, profile: scoreProfile() }, [f.buf]);
    if (error) { $('score-status').textContent = `${f.name}: ${error}`; continue; }
    results.push(result);
    showResults();
  }
  $('score-status').textContent = 'Done. Higher is better in the first green columns; lower is better in the last ones.';
}
function showResults() {
  const head = ['Recording', 'Device', 'Piece', 'How it was known', 'Notes found', 'Extra notes', 'Delay', 'Steps accepted', 'Wrong per 100', 'Accepts next key', 'Accepts octave', 'Accepts missing note'];
  const tr = el('tr');
  tr.append(...head.map((h) => el('th', h)));
  const n = (x, unit = '%') => (x === null || x === undefined ? '–' : `${x}${unit}`);
  const rows = results.map((r) => {
    const row = el('tr');
    row.append(...[r.file, r.device, r.script, r.truth, n(r.open?.found), n(r.open?.extra), n(r.open?.delayMs, ' ms'), n(r.guided?.accepted ?? r.live?.accepted), n(r.guided?.wrongPer100, ''), n(r.reject?.['next key']), n(r.reject?.octave), n(r.reject?.['one more note'])].map((v) => el('td', String(v))));
    return row;
  });
  $('results').replaceChildren(tr, ...rows);
  $('details').replaceChildren(...results.filter((r) => r.guided).map((r) => el('p', `${r.file}: by kind ${Object.entries(r.guided.byKind).map(([k, v]) => `${k} ${v}`).join(', ')}${r.guided.missed.length ? `. Missed: ${r.guided.missed.join(', ')}` : ''}`, 'help')));
}

// ---------- Several devices at once ----------
// The computer with the cable hosts a session; phones join it with its code. The host tells everyone when a
// piece starts and stops, plays it on the keyboard, and at the end collects every recording.
const PLANS = { full: ['tuning', 'quick', 'singles', 'chords', 'speed', 'dynamics', 'pedal'], quick: ['tuning', 'quick'] };
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const safe = (x) => x.replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'device';
let wake = null;
async function keepAwake() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (guest || host)) keepAwake(); });

function startRecording() {
  chunks = [];
  firstFrame = null;
  live.length = cableLog.length = 0;
  down.clear();
  recording = true;
  return new Date();
}
function stopRecording() {
  recording = false;
  const samples = new Float32Array(chunks.length * 1024);
  chunks.forEach((c, i) => samples.set(c, i * 1024));
  return samples;
}
// startedAt: when the recording started on the session's shared clock, so the scorer knows where the piece is
const metaFor = (piece, mode, started, extra = {}) => ({
  startedAt: server.clockKnown() && perfAtStart() !== null ? Math.round(server.serverMs(perfAtStart())) : undefined,
  v: 1, lab: VERSION, device: deviceInfo(), profile: { name: profile().name, data: profile().data },
  script: piece, mode, started: started.toISOString(), live: [...live], drift: detector?.drift, cpu: cpu.sound ? +(cpu.work / cpu.sound).toFixed(2) : null, ...extra,
});

if (!server.ONLINE) { $('together-off').hidden = false; $('together-on').hidden = true; }
if (!navigator.requestMIDIAccess) $('host-box').hidden = true;
const joinCode = new URLSearchParams(location.search).get('join');
$('guest-code').value = joinCode ?? localStorage.getItem('musia.lab.code') ?? '';
if (joinCode) $('together').scrollIntoView();

// ----- Guest: a phone that records -----
let guest = null;
$('guest-go').onclick = async () => {
  const code = $('guest-code').value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (code.length < 8) { $('guest-status').textContent = 'Type the code shown on the computer.'; return; }
  // Phones of one kind all guess the same name, and then their recordings can't be told apart
  if (!localStorage.getItem('musia.lab.device')?.trim()) {
    $('guest-status').textContent = 'First give this device its own name at the top of the page (step 1), for example “Anna’s iPhone 13”. Then join.';
    $('device-name').focus();
    $('device-name').scrollIntoView({ block: 'center' });
    return;
  }
  $('guest-go').disabled = true;
  keepAwake(); // while the tap still counts
  try {
    await startMic();
    const id = await server.join(code, deviceInfo().name, deviceInfo());
    localStorage.setItem('musia.lab.code', code);
    guest = { code, id, step: -1, started: null, piece: null, files: [], queue: [], sending: false, done: false };
    keepAwake();
    $('guest-go').hidden = true;
    $('guest-leave').hidden = false;
    $('guest-status').textContent = 'Joined. Waiting for the computer to start…';
    guestLoop(guest);
  } catch (e) {
    $('guest-status').textContent = `Couldn’t join: ${e.message}`;
  }
  $('guest-go').disabled = false;
};
$('guest-leave').onclick = async () => {
  const g = guest;
  guest = null;
  if (recording) stopRecording();
  $('guest-go').hidden = false;
  $('guest-leave').hidden = true;
  $('guest-status').textContent = 'You left the session.';
  wake?.release?.();
  try { await server.leave(g.code, g.id); } catch { /* gone already */ }
};

async function guestLoop(g) {
  let fails = 0;
  while (guest === g) {
    let r;
    const state = g.step >= 0 && recording ? `recording ${g.step}` : g.queue.length || g.sending ? 'sending' : 'ready';
    try {
      r = await server.poll(g.code, g.id, { state, level: detector?.level ?? 0, files: g.files });
      fails = 0;
    } catch (e) {
      if (/No test/.test(e.message)) {
        const sent = g.files.length && !g.queue.length && !g.sending;
        $('guest-status').textContent = sent ? `All ${g.files.length} recordings sent. Thank you! You can close this page.` : 'The session has ended.';
        $('guest-go').hidden = false;
        $('guest-leave').hidden = true;
        guest = null;
        break;
      }
      if (++fails > 20) { $('guest-status').textContent = `Lost the connection: ${e.message}`; }
      await pause(1000);
      continue;
    }
    const s = r.session;
    if (s.state === 'recording' && s.step !== g.step) {
      if (recording) finishPiece(g); // missed the stop
      g.step = s.step;
      g.piece = s.piece;
      g.started = startRecording();
      $('guest-status').textContent = `Recording: ${SCRIPTS[s.piece]?.name ?? s.piece}. Keep quiet.`;
    } else if ((s.state === 'stop' || s.state === 'done' || s.state === 'waiting') && recording && g.step >= 0) {
      finishPiece(g);
    }
    if (s.state === 'done' && !recording && !g.queue.length && !g.sending) {
      g.done = true;
      $('guest-status').textContent = 'All recordings sent. Thank you! You can close this page.';
    }
    await pause(700);
  }
}

function finishPiece(g) {
  const samples = stopRecording(), sr = ctx.sampleRate;
  const name = `${g.step}-${g.piece}.wav`;
  const path = `${g.code}/${g.id}/${name}`;
  g.queue.push({ path, name, buf: encodeWav(samples, sr, metaFor(g.piece, 'listen', g.started, { session: g.code })) });
  $('guest-status').textContent = 'Got it. Waiting for the next piece…';
  sendQueue(g);
}
async function sendQueue(g) {
  if (g.sending) return;
  g.sending = true;
  while (g.queue.length && guest === g) {
    const item = g.queue[0];
    try {
      await server.upload(item.path, item.buf);
      g.files.push(item.path);
      g.queue.shift();
    } catch (e) {
      $('guest-status').textContent = `Sending failed, trying again: ${e.message}`;
      await pause(3000);
    }
  }
  g.sending = false;
}

// ----- Host: the computer with the cable -----
let host = null;
$('host-go').onclick = async () => {
  $('host-go').disabled = true;
  try {
    if (!midi) { midi = await navigator.requestMIDIAccess(); midi.onstatechange = showCable; showCable(); }
    const code = server.newCode();
    await server.create(code);
    host = { code, devices: [], running: false, stop: false };
    $('host-code').textContent = code.replace(/(.{4})/, '$1 ');
    $('host-link').textContent = `or open ${location.origin}${location.pathname}?join=${code}`;
    $('host').hidden = false;
    $('host-go').hidden = true;
    keepAwake();
    hostLoop(host);
  } catch (e) {
    $('host-status').textContent = `Couldn’t start a session: ${e.message}`;
    $('host').hidden = false;
  }
  $('host-go').disabled = false;
};

async function hostLoop(h) {
  while (host === h) {
    try {
      const r = await server.poll(h.code);
      h.devices = r.devices;
      showDevices(h);
    } catch { /* try again */ }
    await pause(800);
  }
}
const active = (h) => h.devices.filter((d) => d.ago < 8);
function showDevices(h) {
  const tr = el('tr');
  tr.append(...['Device', 'Microphone', 'Doing', 'Recordings sent'].map((x) => el('th', x)));
  const rows = h.devices.map((d) => {
    const row = el('tr'), lvl = el('span', '', 'lvl'), bar = el('i');
    bar.style.width = `${Math.round((d.level ?? 0) * 100)}%`;
    lvl.append(bar);
    const levelCell = el('td');
    levelCell.append(lvl);
    row.append(el('td', d.name), levelCell, el('td', d.ago > 8 ? 'not answering' : d.state), el('td', String(d.files?.length ?? 0)));
    return row;
  });
  $('devices').replaceChildren(tr, ...(rows.length ? rows : [Object.assign(el('tr'), { innerHTML: '<td colspan="4">No devices yet. Join from the phones with the code above.</td>' })]));
}

let folder = null;
$('host-run').onclick = async () => {
  const h = host;
  if (!h || h.running) return;
  const o = output();
  if (!o) { $('host-status').textContent = 'Connect the keyboard with the cable first (step 2).'; return; }
  if ($('host-mic').checked) { try { await startMic(); } catch (e) { $('host-status').textContent = `This computer’s microphone didn’t start: ${e.message}`; return; } }
  if (window.showDirectoryPicker && !folder) {
    try { folder = await showDirectoryPicker({ id: 'musia-lab', mode: 'readwrite', startIn: 'documents' }); } catch { /* use downloads instead */ }
  }
  h.running = true;
  h.stop = false;
  h.mine = [];
  h.playedAt = [];
  $('host-run').hidden = true;
  $('host-stop').hidden = false;
  try { await runPlan(h, o, PLANS[$('plan').value]); } catch (e) { $('host-status').textContent = `Stopped: ${e.message}`; }
  h.running = false;
  $('host-run').hidden = false;
  $('host-stop').hidden = true;
};
$('host-stop').onclick = () => { if (host) host.stop = true; };

async function runPlan(h, o, pieces) {
  const total = pieces.reduce((t, id) => t + script(id).seconds + 4, 0);
  let done = 0;
  const status = (t) => { $('host-status').textContent = t; };
  const progress = (x) => { $('host-progress').style.width = `${Math.min(100, x * 100)}%`; };
  const recordHere = $('host-mic').checked && !!ctx;
  for (const [i, id] of pieces.entries()) {
    if (h.stop) break;
    const s = script(id);
    await server.setState(h.code, 'recording', i, id);
    status(`Starting ${s.name} (${i + 1} of ${pieces.length}) on every device…`);
    const started = recordHere ? startRecording() : null;
    // Wait until every device has started, but not for one that has stopped answering
    for (let t = 0; t < 12; t++) {
      if (active(h).every((d) => d.state === `recording ${i}`)) break;
      await pause(500);
    }
    await pause(1000);
    status(`Playing ${s.name} (${i + 1} of ${pieces.length}). Keep the room quiet.`);
    const playPerf = performance.now() + 500;
    const place = sendPiece(o, s, playPerf);
    h.playedAt[i] = Math.round(server.serverMs(playPerf));
    const t0 = performance.now(), length = (s.seconds + 1) * 1000;
    while (performance.now() - t0 < length && !h.stop) {
      progress((done + (performance.now() - t0) / 1000) / total);
      await pause(200);
    }
    if (h.stop) { o.send([0xb0, 123, 0]); o.send([0xb0, 64, 0]); }
    done += s.seconds + 4;
    await server.setState(h.code, 'stop', i, id);
    if (recordHere) {
      const truth = place().filter((n) => n.on !== null);
      const samples = stopRecording();
      h.mine.push({ name: `${i}-${id}.wav`, buf: encodeWav(samples, ctx.sampleRate, metaFor(id, 'self', started, { session: h.code, truth, cable: cableLog.length ? [...cableLog] : undefined })) });
    }
    await pause(2500);
  }
  await server.setState(h.code, 'done', pieces.length, null);
  progress(1);
  await collect(h, pieces.length, status);
}

/** Wait for every device's recordings, save them all in one folder, take them off the server, and score them. */
async function collect(h, count, status) {
  const until = performance.now() + 5 * 60e3;
  while (performance.now() < until) {
    const waiting = active(h).filter((d) => (d.files?.length ?? 0) < count);
    if (!waiting.length) break;
    status(`Waiting for recordings from ${waiting.map((d) => d.name).join(', ')}…`);
    await pause(1500);
  }
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
  const dir = folder ? await folder.getDirectoryHandle(`session-${stamp}`, { create: true }) : null;
  const saved = [];
  const keep = async (name, buf) => {
    if (dir) {
      const f = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await f.write(buf);
      await f.close();
    } else {
      const a = el('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
      a.download = `session-${stamp}_${name}`;
      document.body.append(a);
      a.click();
      a.remove();
    }
    saved.push({ name, buf });
  };
  const here = safe(deviceInfo().name);
  for (const m of h.mine ?? []) await keep(`${here}_${m.name}`, m.buf);
  const paths = [];
  for (const d of h.devices) for (const path of d.files ?? []) {
    status(`Fetching ${saved.length + 1}: ${d.name}…`);
    try {
      let buf = await server.download(path);
      // When the laptop played this piece, on the same clock as the phone's start, so it can be lined up exactly
      const i = +path.split('/').pop().split('-')[0];
      if (h.playedAt?.[i]) { try { buf = withMeta(buf, { playedAt: h.playedAt[i] }); } catch { /* keep it as it came */ } }
      await keep(`${safe(d.name)}_${path.split('/').pop()}`, buf);
      paths.push(path);
    } catch (e) {
      status(`Couldn’t fetch a recording from ${d.name}: ${e.message}`);
      await pause(1500);
    }
  }
  try { await server.remove(paths); } catch { /* cleared after a day anyway */ }
  try { await server.end(h.code); } catch { /* already gone */ }
  host = null;
  $('host-go').hidden = false;
  status(`${saved.length} recordings saved${dir ? ` in the folder session-${stamp}` : ' to Downloads'}. Scoring them now…`);
  // A quick score for the summary; the full one is done afterwards on the saved files. The summary is written
  // after every recording, so closing the page part way still leaves what was scored so far
  const rows = [];
  const summary = async (note) => {
    if (!dir) return;
    const md = ['| Recording | Device | Piece | Notes found | Extra notes | Steps accepted | Wrong per 100 |', '| --- | --- | --- | --- | --- | --- | --- |',
      ...rows.map((r) => (r.error ? `| ${r.file} | | | could not score: ${r.error} | | | |` : `| ${r.file} | ${r.device} | ${r.script} | ${r.open?.found ?? '–'}% | ${r.open?.extra ?? '–'}% | ${r.guided?.accepted ?? '–'}% | ${r.guided?.wrongPer100 ?? '–'} |`))].join('\n');
    try {
      const f = await (await dir.getFileHandle('quick-results.md', { create: true })).createWritable();
      await f.write(`# Musia Lab session ${stamp}\n\n${note}\n\n${md}\n`);
      await f.close();
    } catch { /* the recordings are what matter */ }
  };
  const toScore = saved.filter((f) => !/tuning\.wav$/.test(f.name));
  await summary(`Scoring ${toScore.length} recordings…`);
  for (const [k, f] of toScore.entries()) {
    status(`Scoring ${k + 1} of ${toScore.length}: ${f.name}. This can take a few minutes; the recordings are already saved, so you can close the page.`);
    const { result, error } = await work({ name: f.name, buf: f.buf.slice(0), reject: false });
    if (result) { rows.push(result); results.push(result); showResults(); }
    else if (error) rows.push({ file: f.name, error });
    await summary(k + 1 < toScore.length ? `Scored ${k + 1} of ${toScore.length} so far.` : 'All scored.');
  }
  status(`Done: ${saved.length} recordings saved${dir ? ` in session-${stamp}` : ''} and scored. Tell Claude, and it will go through them in detail.`);
  document.querySelector('details').open = true;
}
