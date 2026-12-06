// Screens and controls. The music logic lives in engine.js, listening in audio.js/detector.js.
import { library, LEVELS } from './library.js';
import { importFile } from './importers.js';
import { measureAt, midiName } from './model.js';
import { Session } from './engine.js';
import { Mic, Synth } from './audio.js';
import { SheetView, drawIncipit } from './sheet.js';
import { FallingView } from './falling.js';
import {
  addPractice, deleteScore, importedScores, lastPractised, practiceSummary, progressFor, saveScore, saveSettings, settings, updateProgress,
} from './store.js';

const $ = (id) => document.getElementById(id);
const dark = matchMedia('(prefers-color-scheme: dark)');
let theme;

function readTheme() {
  const css = getComputedStyle(document.documentElement);
  const v = (n) => css.getPropertyValue('--' + n).trim();
  theme = {
    paper: v('paper'), paperClear: v('paper-clear'), ink: v('ink'), soft: v('soft'), faint: v('faint'), staff: v('staff'), cursor: v('cursor'),
    stage: v('stage'), lane: '#ffffff24', laneSoft: '#ffffff0f', stageText: '#9aa3ab', onBar: '#10151a',
    whiteKey: '#eef0ef', blackKey: '#17191d', keyText: '#5a636c', felt: v('felt'), right: v('ok'), wrong: v('bad'),
    hand: { R: { main: v('right-hand'), dark: v('right-hand-dark') }, L: { main: v('left-hand'), dark: v('left-hand-dark') } },
    handInk: { R: v('right-ink'), L: v('left-ink') },
  };
}
readTheme();

let toastTimer;
function toast(text, ms = 2600) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), ms);
}

$('toast').onclick = () => ($('toast').hidden = true);

// ---------- Library ----------

let tab = 'piece';
let mine = [];

const itemFor = (id) => library.find((p) => p.id === id) ?? mine.find((p) => p.id === id);

async function loadMine() {
  try {
    mine = (await importedScores()).sort((a, b) => b.added - a.added).map(({ id, score }) => ({
      id, title: score.title, composer: score.composer, kind: 'mine', load: () => score,
    }));
  } catch {
    mine = [];
  }
}

function showLibrary() {
  $('practice').hidden = true;
  $('library').hidden = false;
  const { today, week } = practiceSummary();
  $('summary').textContent = week ? `${today} min today, ${week} min in the last 7 days` : 'Plays along at your pace: it waits for the right note.';
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', b.dataset.tab === tab);

  const list = $('list');
  list.replaceChildren();
  const section = (name, items) => {
    if (!items.length) return;
    if (name) list.append(Object.assign(document.createElement('h3'), { textContent: name }));
    for (const it of items) list.append(row(it));
  };
  if (tab === 'mine') {
    if (!mine.length) {
      const d = document.createElement('div');
      d.className = 'empty';
      d.innerHTML = '<p><strong>Add your own music.</strong> Open MIDI (.mid) or MusicXML (.musicxml, .mxl) files from your phone. MuseScore and most notation programs can export both.</p><p>MusicXML gives the best sheet music. Files stay on this phone.</p>';
      list.append(d);
    }
    const add = Object.assign(document.createElement('button'), { className: 'main', textContent: 'Add music file' });
    add.onclick = () => $('file').click();
    section('', mine);
    list.append(add);
  } else if (tab === 'piece') {
    const last = itemFor(lastPractised());
    if (last) section('Pick up where you left off', [last]);
    LEVELS.forEach((name, lv) => section(name, library.filter((p) => p.kind === 'piece' && p.level === lv)));
  } else {
    const ex = library.filter((p) => p.kind === 'exercise');
    for (const g of new Set(ex.map((p) => p.group))) section(g, ex.filter((p) => p.group === g));
  }
  drawIncipits();
}

function row(it) {
  const b = document.createElement('button');
  b.className = 'item';
  const head = document.createElement('span');
  head.className = 'head';
  head.append(Object.assign(document.createElement('b'), { textContent: it.title }));
  const { best } = progressFor(it.id);
  if (best !== undefined) head.append(Object.assign(document.createElement('span'), { className: 'best', textContent: `best ${best}%` }));
  b.append(head);
  if (it.composer) b.append(Object.assign(document.createElement('small'), { textContent: it.composer }));
  if (!it.random) {
    const c = document.createElement('canvas');
    c.item = it;
    b.append(c);
  }
  b.onclick = () => openPiece(it);
  return b;
}

const seen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    seen.unobserve(e.target);
    drawIncipit(e.target, e.target.item.load(), { ...theme, paper: getComputedStyle(document.documentElement).getPropertyValue('--ground').trim(), paperClear: 'transparent' });
  }
}, { rootMargin: '300px' });
async function drawIncipits() {
  await document.fonts.load('20px Bravura').catch(() => {});
  seen.disconnect();
  for (const c of document.querySelectorAll('#list canvas')) seen.observe(c);
}

for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => { tab = b.dataset.tab; showLibrary(); scrollTo(0, 0); };

$('file').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  let added = 0;
  for (const f of files) {
    try {
      await saveScore(await importFile(f.name, await f.arrayBuffer()));
      added++;
    } catch (err) {
      toast(`${f.name}: ${err.message}`, 6000);
    }
  }
  await loadMine();
  showLibrary();
  if (added && added === files.length) toast(added === 1 ? `Added “${mine[0].title}”` : `Added ${added} pieces`);
};

// ---------- Practice ----------

const synth = new Synth();
const mic = new Mic({
  onNotes: (notes) => {
    for (const n of notes) {
      if ($('mic').open) showHeard(n.midi);
      else play(n.midi, true);
    }
  },
  onLost: () => { if (mode === 'practise') pause('The microphone was interrupted. Tap Continue to go on.'); },
});

let item, score, session, opts;
let mode = 'idle'; // idle | practise | listen
let clock = 0, wakeUntil = 0, lastPos = null, lastHit = 0, practised = 0;
let screenLock = null;

const sheet = new SheetView($('sheet'), {
  onSeek: (bar) => {
    if (bar < opts.from || bar > opts.to) return toast(`Bar ${bar + 1} is outside the section you chose`);
    stopListening();
    session.seekBar(bar);
    redraw();
  },
});
const bars = new FallingView($('bars'), {
  onKey: async (midi) => {
    redraw();
    if (mode === 'listen') return;
    play(midi, false);
    // With the mic open, our own sound would be heard as playing
    if (!mic.on) { await synth.start(); synth.play(midi, 1.2); }
  },
  onKeyUp: () => redraw(),
});

const redraw = () => (wakeUntil = clock + 1.4);

async function openPiece(it) {
  item = it;
  score = it.load();
  const has = (h) => score.notes.some((n) => n.hand === h);
  const both = has('R') && has('L');
  const saved = progressFor(it.id);
  opts = { hands: both ? saved.hands ?? 'RL' : has('R') ? 'R' : 'L', speed: saved.speed ?? 1, from: 0, to: score.measures.length - 1, loop: false, both };
  mode = 'idle';
  $('library').hidden = true;
  $('practice').hidden = false;
  $('title').textContent = it.title;
  await document.fonts.load('20px Bravura').catch(() => {});
  if ($('practice').hidden || item !== it) return;
  sheet.setScore(score);
  newSession();
  setView(settings.view);
  say('');
}

function newSession() {
  // A hand can be silent in the chosen section: then there is nothing to wait for
  const s = new Session(score, opts);
  if (!s.steps.length) {
    toast('There are no notes for that hand in this section');
    opts.hands = opts.both ? 'RL' : opts.hands;
    opts.from = 0;
    opts.to = score.measures.length - 1;
    return newSession();
  }
  session = s;
  bars.setScore(score, opts.hands);
  s.addEventListener('step', expectNext);
  s.addEventListener('hit', (e) => { lastHit = clock; bars.flash(e.detail.midi, 'right', clock); redraw(); });
  s.addEventListener('wrong', (e) => { bars.flash(e.detail.midi, 'wrong', clock); say(`That was ${midiName(e.detail.midi, keyNow())}. Try again.`); redraw(); });
  s.addEventListener('lap', () => toast('Once more from the start of the section'));
  s.addEventListener('finish', finish);
  expectNext();
  updateControls();
  redraw();
}

const keyNow = () => score.measures[session.bar].fifths;

function expectNext() {
  if (!session || session.done) return;
  mic.expect(session.step.midis);
  if (mode === 'practise') say(mic.on ? 'Listening' : 'Tap the keys on the screen');
}

function play(midi, fromMic) {
  if (mode !== 'practise') return;
  session.noteOn(midi, { mic: fromMic });
}

function say(text) { $('status-text').textContent = text; }

async function startPractice() {
  stopListening();
  if (session.done) { newSession(); }
  $('start').disabled = true;
  try {
    await mic.start({ sensitivity: settings.sensitivity, a4: settings.a4 });
  } catch (e) {
    const blocked = e.name === 'NotAllowedError';
    toast(blocked
      ? 'The microphone is blocked. Tap the keys on the screen for now, or allow the microphone in your phone’s Settings.'
      : `Couldn’t start the microphone, so use the keys on the screen. (${e.message})`, 7000);
    if (settings.view === 'sheet') setView('split');
  }
  $('start').disabled = false;
  if ($('practice').hidden) return mic.stop();
  mode = 'practise';
  lastHit = clock;
  session.playing = true;
  expectNext();
  keepAwake(true);
  updateProgress(item.id, { last: Date.now() });
  updateControls();
  redraw();
}

function pause(message = '') {
  logPractice();
  stopListening();
  session.playing = false;
  mode = 'idle';
  mic.stop();
  keepAwake(false);
  say(message);
  updateControls();
  redraw();
}

function logPractice() {
  if (practised > 1) addPractice(practised);
  practised = 0;
}

function finish() {
  const full = opts.from === 0 && opts.to === score.measures.length - 1;
  const r = session.result;
  pause();
  const p = progressFor(item.id);
  if (full && opts.hands === (opts.both ? 'RL' : opts.hands)) updateProgress(item.id, { best: Math.max(p.best ?? 0, r.accuracy), runs: (p.runs ?? 0) + 1 });
  $('acc').textContent = r.accuracy + '%';
  const t = r.trouble;
  const names = t.map((b) => b + 1).sort((a, b) => a - b);
  $('finish-note').textContent = t.length
    ? `The tricky ${t.length > 1 ? 'bars were' : 'bar was'} ${names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : names[0]}.`
    : 'No wrong notes. Try it a little faster, or with the sheet only.';
  const drill = $('drill');
  drill.hidden = !t.length || score.measures.length < 4;
  if (t.length) {
    // The worst bar plus a lead-in from the bar before it
    const to = t[0], from = Math.max(0, to - 1);
    drill.textContent = from === to ? `Repeat bar ${to + 1}` : `Repeat bars ${from + 1}–${to + 1}`;
    drill.onclick = () => { $('finish').close(); Object.assign(opts, { from, to, loop: true }); newSession(); startPractice(); toast('Change the section in Options when you want the whole piece again', 4500); };
  }
  $('again').className = drill.hidden ? 'main' : 'quiet';
  $('finish').showModal();
}
$('again').onclick = () => {
  $('finish').close();
  if (item.random) { score = item.load(); sheet.setScore(score); }
  newSession();
  startPractice();
};
$('leave').onclick = () => { $('finish').close(); leave(); };

function leave() {
  pause();
  showLibrary();
}

// Listening to the app play it
let heardTo = 0;
async function listen() {
  if (mode === 'listen') { stopListening(); say(''); updateControls(); return; }
  if (mode === 'practise') pause();
  if (session.done) newSession();
  await synth.start();
  mode = 'listen';
  session.pos = session.step.tick;
  heardTo = session.pos - 0.001;
  keepAwake(true);
  say('Playing it for you');
  updateControls();
}
function stopListening() {
  if (mode !== 'listen') return;
  mode = 'idle';
  synth.silence();
  keepAwake(false);
  session.pos = session.step.tick;
  redraw();
}
function tickListen(dt) {
  const rate = (score.tempo / 60) * 48 * opts.speed;
  const last = score.measures[opts.to], end = last.start + last.len;
  session.pos += rate * dt;
  const ahead = session.pos + rate * 0.12;
  for (const n of score.notes) {
    if (n.start > ahead) break;
    if (n.start <= heardTo || n.start >= end || !opts.hands.includes(n.hand)) continue;
    synth.play(n.midi, (n.dur / rate) * 0.95, (n.start - session.pos) / rate);
  }
  heardTo = Math.max(heardTo, ahead);
  if (session.pos >= end) {
    if (opts.loop) { session.pos = score.measures[opts.from].start; heardTo = session.pos - 0.001; } else { stopListening(); say(''); updateControls(); }
  }
}

async function keepAwake(on) {
  try {
    if (on) screenLock ??= await navigator.wakeLock?.request('screen');
    else { const l = screenLock; screenLock = null; await l?.release(); }
  } catch { screenLock = null; }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (!$('practice').hidden && mode !== 'idle') pause('Paused');
  if ($('mic').open) $('mic').close();
});

// ---------- Controls ----------

function updateControls() {
  $('start').textContent = mode === 'practise' ? 'Pause' : session.passed && !session.done ? 'Continue' : 'Start';
  $('listen').textContent = mode === 'listen' ? 'Stop' : 'Listen';
  $('skip').disabled = mode !== 'practise';
  $('status').classList.toggle('live', mode === 'practise' && mic.on);
  for (const b of $('hands').children) {
    b.setAttribute('aria-pressed', b.dataset.v === opts.hands);
    b.disabled = false;
  }
  $('hands').hidden = !opts.both;
}

function setView(v) {
  settings.view = v;
  saveSettings();
  $('stage').dataset.view = v;
  for (const b of $('view').children) b.setAttribute('aria-pressed', b.dataset.v === v);
  sizeViews();
}
function sizeViews() {
  if ($('practice').hidden || !score) return;
  // Wrap like a printed page only when the sheet has the whole tall screen
  const tall = settings.view === 'sheet' && $('stage').clientHeight > 380;
  if (settings.view !== 'bars') sheet.resize(tall ? 'page' : 'line');
  if (settings.view !== 'sheet') bars.resize();
  redraw();
}
new ResizeObserver(sizeViews).observe($('stage'));

$('back').onclick = leave;
$('start').onclick = () => (mode === 'practise' ? pause() : startPractice());
$('listen').onclick = listen;
$('skip').onclick = () => { session.skip(); redraw(); };
for (const b of $('view').children) b.onclick = () => setView(b.dataset.v);
for (const b of $('hands').children) b.onclick = () => {
  if (b.dataset.v === opts.hands) return;
  opts.hands = b.dataset.v;
  updateProgress(item.id, { hands: opts.hands });
  keepGoing();
};
$('sheet').addEventListener('pointermove', redraw);

/** Apply changed options without losing the place in the piece. */
function keepGoing() {
  const bar = Math.min(Math.max(session.bar, opts.from), opts.to);
  const was = mode === 'practise';
  stopListening();
  newSession();
  if (bar > opts.from) session.seekBar(bar);
  if (was) { session.playing = true; expectNext(); }
  updateControls();
}

$('options-open').onclick = () => {
  if (mode !== 'idle') pause('Paused');
  const fill = (sel, v) => {
    sel.replaceChildren(...score.measures.map((_, i) => new Option(i + 1, i)));
    sel.value = v;
  };
  fill($('from'), opts.from);
  fill($('to'), opts.to);
  $('speed').value = Math.round(opts.speed * 100);
  $('speed-out').textContent = $('speed').value + '%';
  $('loop').checked = opts.loop;
  $('names').checked = settings.names;
  $('fingers').checked = settings.fingers;
  $('remove').hidden = item.kind !== 'mine';
  $('options').showModal();
};
$('speed').oninput = (e) => {
  opts.speed = e.target.value / 100;
  session.speed = opts.speed;
  $('speed-out').textContent = e.target.value + '%';
};
$('speed').onchange = () => updateProgress(item.id, { speed: opts.speed });
const sectionChanged = (moved) => {
  let from = +$('from').value, to = +$('to').value;
  if (from > to) { if (moved === 'from') to = from; else from = to; }
  $('from').value = from;
  $('to').value = to;
  Object.assign(opts, { from, to });
  if (from > 0 || to < score.measures.length - 1) $('loop').checked = opts.loop = true;
  newSession();
  $('from').value = opts.from;
  $('to').value = opts.to;
};
$('from').onchange = () => sectionChanged('from');
$('to').onchange = () => sectionChanged('to');
$('loop').onchange = (e) => { opts.loop = session.loop = e.target.checked; };
const labels = () => {
  Object.assign(settings, { names: $('names').checked, fingers: $('fingers').checked });
  saveSettings();
  applyLabels();
};
function applyLabels() {
  for (const v of [sheet, bars]) v.options = { names: settings.names, fingers: settings.fingers };
  sheet.layout = null;
  redraw();
}
$('names').onchange = $('fingers').onchange = labels;
$('remove').onclick = async () => {
  if (!confirm(`Delete “${item.title}” from this phone? This can’t be undone.`)) return;
  $('options').close();
  await deleteScore(item.id);
  await loadMine();
  leave();
};

// ---------- Mic check ----------

function showHeard(midi) { $('mic-note').textContent = midiName(midi); }
$('mic-open').onclick = async () => {
  $('mic-note').textContent = '–';
  $('mic-help').textContent = '';
  $('sens').value = settings.sensitivity;
  $('a4').value = settings.a4;
  $('a4-out').textContent = settings.a4 + ' Hz';
  $('mic').showModal();
  try {
    await mic.start({ sensitivity: settings.sensitivity, a4: settings.a4 });
    mic.expect([]);
  } catch (e) {
    $('mic-help').textContent = e.name === 'NotAllowedError'
      ? 'The microphone is blocked. Allow it for this app in your phone’s Settings, then open Mic check again.'
      : `Couldn’t start the microphone. ${e.message}`;
  }
};
$('mic').addEventListener('close', () => mic.stop());
$('sens').oninput = (e) => { settings.sensitivity = +e.target.value; saveSettings(); mic.detector?.setSensitivity(settings.sensitivity); };
$('a4').oninput = (e) => { settings.a4 = +e.target.value; $('a4-out').textContent = settings.a4 + ' Hz'; };
$('a4').onchange = () => { saveSettings(); mic.detector?.setTuning(settings.a4); };

// ---------- Frame loop ----------

function sheetColour(n) {
  if (!opts.hands.includes(n.hand)) return theme.faint;
  if (mode === 'listen') return n.start <= session.pos + 1 && n.start + n.dur > session.pos ? theme.handInk[n.hand] : null;
  const step = session.step;
  if (!step || n.start < step.tick) return theme.soft;
  if (n.start === step.tick) return session.heard.has(n.midi) ? theme.right : theme.handInk[n.hand];
  return null;
}

let prevTime = 0;
function frame(ms) {
  const dt = Math.min(0.1, (ms - prevTime) / 1000);
  prevTime = ms;
  clock += dt;
  if ($('mic').open) $('mic-meter').style.transform = `scaleX(${mic.level})`;
  if (!$('practice').hidden && session) {
    if (mode === 'listen') tickListen(dt);
    else session.tick(dt);
    if (mode === 'practise') {
      if (clock - lastHit < 60) practised += dt; // a forgotten phone isn't practice
      $('meter').style.backgroundSize = `${mic.level * 100}% 100%`;
    }
    if (session.pos !== lastPos || clock < wakeUntil) {
      if (session.pos !== lastPos) redraw();
      lastPos = session.pos;
      drawViews();
    }
  }
  requestAnimationFrame(frame);
}

function drawViews() {
  const listening = mode === 'listen';
  const bar = listening ? measureAt(score, session.pos) : session.bar;
  const part = opts.from > 0 || opts.to < score.measures.length - 1;
  const where = `Bar ${bar + 1} of ${score.measures.length}` + (part ? `, ${opts.loop ? 'repeating' : 'section'} ${opts.from + 1}–${opts.to + 1}` : '') + (opts.speed !== 1 ? `, ${Math.round(opts.speed * 100)}% speed` : '');
  if ($('where').textContent !== where) $('where').textContent = where;
  if (settings.view !== 'bars') {
    const range = part ? [opts.from, opts.to] : null;
    // The sheet cursor sits on the note to play; only the bars glide up to it
    const pos = listening ? session.pos : session.step?.tick ?? session.steps.at(-1).tick;
    sheet.draw({ pos, colour: sheetColour, range }, theme);
  }
  if (settings.view !== 'sheet') {
    const next = listening
      ? score.notes.filter((n) => opts.hands.includes(n.hand) && n.start <= session.pos && n.start + n.dur * 0.95 > session.pos)
      : session.step?.notes ?? [];
    bars.draw({ pos: session.pos, now: clock, next, heard: listening ? null : session.heard }, theme);
  }
}

// ---------- Start-up ----------

dark.addEventListener('change', () => { readTheme(); if ($('practice').hidden) showLibrary(); else redraw(); });

const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
$('install').hidden = standalone || !iOS || settings.hideInstall;
$('install-hide').onclick = () => { settings.hideInstall = true; saveSettings(); $('install').hidden = true; };

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

$('names').checked = settings.names;
$('fingers').checked = settings.fingers;
applyLabels();
showLibrary();
loadMine().then(() => { if ($('practice').hidden && (mine.length || tab === 'mine')) showLibrary(); });
requestAnimationFrame(frame);
