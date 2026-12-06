// Screens and controls. The music logic lives in engine.js, listening in audio.js/detector.js.
import { library, LEVELS } from './library.js';
import { importFile } from './importers.js';
import { chosenNotes, measureAt, midiName } from './model.js';
import { Session } from './engine.js';
import { Mic, Synth } from './audio.js';
import { LESSON, Teacher } from './instrument.js';
import { catalogue, download, matches, plain } from './songs.js';
import { SheetView, drawIncipit } from './sheet.js';
import { FallingView } from './falling.js';
import {
  addPractice, currentSound, deleteScore, forget, importedScores, practiceSummary, practised, progressFor, saveScore, saveSettings, saveVisit, settings, updateProgress,
} from './store.js';

const $ = (id) => document.getElementById(id);
const dark = matchMedia('(prefers-color-scheme: dark)');
let theme;

function readTheme() {
  const css = getComputedStyle(document.documentElement);
  const v = (n) => css.getPropertyValue('--' + n).trim();
  theme = {
    paper: v('paper'), paperClear: v('paper-clear'), ink: v('ink'), soft: v('soft'), faint: v('faint'), unplayed: v('unplayed'), staff: v('staff'), cursor: v('cursor'),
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

const HEADINGS = { sessions: 'My sessions', music: 'Music', practices: 'Practices' };
let tab = 'sessions';
let query = '';
const filter = { music: '', practices: '' };
let mine = [];

const itemFor = (id) => library.find((p) => p.id === id) ?? mine.find((p) => p.id === id);
const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

async function loadMine() {
  try {
    mine = (await importedScores()).sort((a, b) => b.added - a.added).map(({ id, score }) => ({
      id, title: score.title, composer: score.composer, kind: id.startsWith('web-') ? 'saved' : 'mine', load: () => score,
    }));
  } catch {
    mine = [];
  }
}

function showLibrary() {
  $('practice').hidden = true;
  $('library').hidden = false;
  $('heading').textContent = HEADINGS[tab];
  for (const b of document.querySelectorAll('.tabs button')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  $('finder').hidden = tab !== 'music';
  $('filter').hidden = tab === 'sessions';
  showList();
}

function showList() {
  $('list').replaceChildren();
  ({ sessions: listSessions, music: listMusic, practices: listPractices })[tab]();
  drawIncipits();
}

function section(name, items, card = songCard) {
  if (!items.length) return;
  if (name) $('list').append(el('h2', '', name));
  const grid = el('div', 'cards');
  grid.append(...items.map(card));
  $('list').append(grid);
}

/** A row of buttons that narrow the list to one group. */
function showFilter(names) {
  if (!names.includes(filter[tab])) filter[tab] = '';
  $('filter').replaceChildren(...['', ...names].map((name) => {
    const b = el('button', '', name || 'All');
    b.setAttribute('aria-pressed', name === filter[tab]);
    b.onclick = () => { filter[tab] = name; showList(); };
    return b;
  }));
}

function listSessions() {
  const items = practised().map(itemFor).filter(Boolean);
  if (!items.length) {
    const d = el('div', 'empty');
    d.append(el('p', '', 'Songs you practise will show up here, so you can carry on where you stopped.'));
    const go = el('button', 'main', 'Find a song');
    go.onclick = () => openTab('music');
    d.append(go);
    $('list').append(d);
    return;
  }
  $('list').append(weekChart());
  section('', items, sessionCard);
}

function weekChart() {
  const { week, total } = practiceSummary();
  const box = el('div', 'week');
  const sum = el('p');
  sum.append(el('b', '', `${total} min`), ' in the last 7 days');
  const days = el('div', 'days');
  days.setAttribute('aria-hidden', 'true');
  const most = Math.max(10, ...week.map((d) => d.minutes));
  for (const { date, minutes } of week) {
    const day = el('span', '', date.toLocaleDateString('en', { weekday: 'narrow' }));
    const bar = el('i');
    bar.style.height = minutes ? `${Math.max(12, (minutes / most) * 100)}%` : '0';
    const track = el('span', 'track');
    track.append(bar);
    day.prepend(track);
    days.append(day);
  }
  box.append(sum, days);
  return box;
}

const SHOWN = 40;
function listMusic() {
  const songs = [...mine, ...library.filter((p) => p.kind === 'piece')];
  const groupOf = (p) => ({ mine: 'Added by you', saved: 'From your searches' })[p.kind] ?? LEVELS[p.level];
  const groups = [...new Set(songs.map(groupOf))];
  showFilter(groups);
  const searching = query.trim().length > 1;
  $('filter').hidden = searching;
  if (!searching) {
    for (const g of groups) if (!filter.music || filter.music === g) section(g, songs.filter((p) => groupOf(p) === g));
    addOwn('Add another song');
    return;
  }
  const here = songs.filter((p) => matches(query, plain(`${p.title} ${p.composer}`)));
  section(here.length ? 'On this phone' : '', here);
  const online = el('div');
  $('list').append(online);
  const asked = query;
  const wait = setTimeout(() => (online.textContent = 'Searching…'), 300);
  catalogue().then((all) => {
    const found = all.filter((p) => matches(asked, p.text) && !mine.some((m) => m.id === p.id));
    return () => {
      section(found.length ? 'Found online' : '', found.slice(0, SHOWN));
      if (found.length > SHOWN) $('list').append(el('p', 'note', `And ${found.length - SHOWN} more. Type another word, such as the composer, to narrow it down.`));
      if (found.length) $('list').append(el('p', 'note', 'Free scores from the MuseTrainer library and the PDMX collection (CC BY 4.0).'));
      return found.length;
    };
  }, () => () => { $('list').append(el('p', 'note', 'The online songs couldn’t be loaded. Check that the phone is online.')); return 0; }).then((show) => {
    clearTimeout(wait);
    if (asked !== query || tab !== 'music' || !online.isConnected) return; // something else was typed meanwhile
    online.remove();
    const count = show() + here.length;
    addOwn(count ? 'Not the one you wanted?' : `No free score of “${asked.trim()}” found`, asked.trim());
    drawIncipits();
  });
}

function addOwn(title, wanted = '') {
  const box = el('div', 'add');
  box.append(el('h2', '', title));
  if (wanted) box.append(el('p', '', 'The search covers older music that is free to share. Newer songs are under copyright, but you can add one yourself if you have it as a file.'));
  box.append(el('p', '', 'Musia opens MIDI (.mid) and MusicXML (.musicxml, .mxl) files. They stay on this phone.'));
  const row = el('div', 'buttons');
  const pick = el('button', 'second', 'Add music file');
  pick.onclick = () => $('file').click();
  row.append(pick);
  if (wanted) row.append(Object.assign(el('a', 'second', 'Look on MuseScore'), { href: 'https://musescore.com/sheetmusic?text=' + encodeURIComponent(wanted), target: '_blank', rel: 'noopener' }));
  box.append(row);
  $('list').append(box);
}

/** Fetch an online song, then let the player choose how to play it. It is kept on the phone once it is practised. */
let fetching = false;
async function openOnline(song, card) {
  if (fetching) return;
  fetching = true;
  card.setAttribute('aria-busy', 'true');
  const from = tab;
  try {
    const score = await download(song);
    if (tab === from && $('practice').hidden && !document.querySelector('dialog[open]')) openSetup({ ...song, load: () => score, keep: () => saveScore(score, song.id) });
  } catch (e) {
    toast(e.message, 5000);
  }
  fetching = false;
  card.removeAttribute('aria-busy');
}

const GROUPS = ['Chords', 'Scales', 'Arpeggios', 'Finger technique', 'Note reading'];
function listPractices() {
  showFilter(GROUPS);
  for (const g of GROUPS) if (!filter.practices || filter.practices === g) section(g, library.filter((p) => p.group === g));
}

function musicLine(it, bar = 0) {
  const c = el('canvas');
  Object.assign(c, { item: it, bar });
  return c;
}

function songCard(it) {
  const b = el('button', 'card');
  const head = el('span', 'head');
  head.append(el('b', '', it.title));
  const { best } = progressFor(it.id);
  if (best !== undefined) head.append(el('span', 'best', `Best ${best}%`));
  b.append(head);
  if (it.composer) b.append(el('small', '', it.composer));
  if (!it.random && it.load) b.append(musicLine(it));
  b.onclick = () => (it.load ? openSetup(it) : openOnline(it, b));
  return b;
}

const HANDS = { L: 'Left hand', RL: 'Both hands', R: 'Right hand' };
const PARTS = { all: '', chords: 'chords', single: 'single notes' };
const playingText = (o) => [HANDS[o.hands], PARTS[o.part ?? 'all']].filter(Boolean).join(', ');

function dayText(t) {
  const start = (d) => new Date(d).setHours(0, 0, 0, 0);
  const ago = Math.round((start(Date.now()) - start(t)) / 864e5);
  return ago <= 0 ? 'Today' : ago === 1 ? 'Yesterday' : ago < 7 ? `${ago} days ago` : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Where to carry on: 0 when the last run was finished. */
const resumeBar = (it, sc) => (it.random ? 0 : Math.min(progressFor(it.id).bar ?? 0, sc.measures.length - 1));

function sessionCard(it) {
  const p = progressFor(it.id), sc = it.load(), bar = resumeBar(it, sc);
  const box = el('article', 'card session');
  const open = el('button', 'about');
  const head = el('span', 'head');
  head.append(el('b', '', it.title));
  if (p.best !== undefined) head.append(el('span', 'best', `Best ${p.best}%`));
  open.append(head, el('small', '', `${dayText(p.last)}, ${playingText(startingOptions(it, sc)).toLowerCase()}`));
  if (!it.random) open.append(musicLine(it, bar));
  open.onclick = () => openSetup(it);
  const foot = el('div', 'foot');
  const place = el('div', 'place');
  if (bar) {
    place.append(el('span', '', `Bar ${bar + 1} of ${sc.measures.length}`));
    const track = el('span', 'track'), done = el('i');
    done.style.width = `${(bar / sc.measures.length) * 100}%`;
    track.append(done);
    place.append(track);
  } else place.append(el('span', '', p.log?.at(-1)?.done ? 'Finished last time' : 'From the beginning'));
  const go = el('button', 'main', bar ? 'Continue' : 'Play again');
  go.setAttribute('aria-label', `${go.textContent}: ${it.title}`);
  go.onclick = () => openPiece(it);
  foot.append(place, go);
  box.append(open, foot);
  return box;
}

// ---------- Choosing what to play ----------

/** What was chosen last time, as far as it fits the piece. */
function startingOptions(it, sc) {
  const saved = progressFor(it.id);
  const has = (h) => sc.notes.some((n) => n.hand === h);
  const both = has('R') && has('L');
  const o = { hands: both ? saved.hands ?? 'RL' : has('R') ? 'R' : 'L', part: saved.part ?? 'all', both };
  if (!chosenNotes(sc, o.hands, o.part).length) o.part = 'all';
  return o;
}

/** Show the current choices in a dialog and react when one is tapped. */
function fillChoices(root, sc, o, changed) {
  const show = () => {
    const chords = chosenNotes(sc, o.hands, 'chords').length > 0;
    for (const [opt, value] of [['hands', o.hands], ['part', o.part]]) {
      for (const b of root.querySelector(`[data-opt=${opt}]`).children) {
        b.setAttribute('aria-pressed', b.dataset.v === value);
        b.disabled = opt === 'hands' ? !o.both && b.dataset.v !== value : b.dataset.v === 'chords' && !chords;
      }
    }
    const where = o.hands === 'RL' ? 'this piece' : `the ${HANDS[o.hands].toLowerCase()} here`;
    root.querySelector('.part-help').textContent = !chords ? `There are no chords in ${where}, only one note at a time.`
      : { all: 'Everything as written.', chords: 'Only the places where one hand plays several notes at once.', single: 'One note at a time in each hand. Chords become their main note.' }[o.part];
  };
  for (const opt of ['hands', 'part']) {
    for (const b of root.querySelector(`[data-opt=${opt}]`).children) b.onclick = () => {
      if (o[opt] === b.dataset.v) return;
      o[opt] = b.dataset.v;
      if (!chosenNotes(sc, o.hands, o.part).length) o.part = 'all';
      show();
      changed();
    };
  }
  show();
}

function openSetup(it) {
  const sc = it.load(), o = startingOptions(it, sc), p = progressFor(it.id), bar = resumeBar(it, sc);
  $('setup-title').textContent = it.title;
  $('setup-by').textContent = it.composer ?? '';
  fillChoices($('setup'), sc, o, () => {});
  const go = async (fromStart) => {
    if (it.keep) {
      try { await it.keep(); await loadMine(); } catch { toast('The song couldn’t be saved on this phone, so it won’t be in My sessions later.', 5000); }
    }
    updateProgress(it.id, { hands: o.hands, part: o.part });
    $('setup').close();
    openPiece(it, { sc, fromStart });
  };
  $('setup-go').textContent = bar ? `Continue from bar ${bar + 1}` : 'Practise';
  $('setup-go').onclick = () => go(false);
  $('setup-restart').hidden = !bar;
  $('setup-restart').onclick = () => go(true);
  const log = (p.log ?? []).slice(-5).reverse();
  $('setup-past').hidden = !log.length;
  $('setup-log').replaceChildren(...log.map((v) => {
    const li = el('li');
    li.append(el('span', '', dayText(v.t)), el('span', '', playingText(v)), el('span', '', `${Math.max(1, Math.round(v.s / 60))} min`), el('b', '', v.acc === null ? '' : `${v.acc}%`));
    return li;
  }));
  $('forget').hidden = !p.last;
  $('forget').onclick = () => {
    if (!confirm(`Remove “${it.title}” from My sessions? Its history and best score are deleted too.`)) return;
    forget(it.id);
    $('setup').close();
    showList();
  };
  $('remove').hidden = !['mine', 'saved'].includes(it.kind);
  $('remove').onclick = async () => {
    if (!confirm(`Delete “${it.title}” from this phone? This can’t be undone.`)) return;
    await deleteScore(it.id);
    await loadMine();
    $('setup').close();
    showList();
  };
  $('setup').showModal();
  $('setup').scrollTop = 0;
}

const seen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    seen.unobserve(e.target);
    drawIncipit(e.target, e.target.item.load(), theme, e.target.bar);
  }
}, { rootMargin: '300px' });
async function drawIncipits() {
  await document.fonts.load('20px Bravura').catch(() => {});
  seen.disconnect();
  for (const c of document.querySelectorAll('#list canvas')) seen.observe(c);
}

function openTab(name) {
  tab = name;
  showLibrary();
  scrollTo(0, 0);
}
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => openTab(b.dataset.tab);
$('search').oninput = (e) => { query = e.target.value; showList(); };
$('search').onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };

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
  if (added) { query = $('search').value = ''; filter.music = ''; }
  showLibrary();
  if (added) scrollTo(0, 0);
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
let chosen = new Set(); // the notes being practised
let visit; // this sitting's line in the history
let mode = 'idle'; // idle | practise | listen
let clock = 0, wakeUntil = 0, lastPos = null, lastHit = 0, unsaved = 0;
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

async function openPiece(it, { sc = it.load(), fromStart = false } = {}) {
  await document.fonts.load('20px Bravura').catch(() => {});
  item = it;
  score = sc;
  opts = { ...startingOptions(it, sc), speed: progressFor(it.id).speed ?? 1, from: 0, to: sc.measures.length - 1, loop: false };
  visit = { t: Date.now(), s: 0, acc: null, done: false };
  mode = 'idle';
  $('library').hidden = true;
  $('practice').hidden = false;
  $('title').textContent = it.title;
  sheet.setScore(score);
  newSession();
  const bar = fromStart ? 0 : resumeBar(it, sc);
  if (bar) session.seekBar(bar);
  setView(settings.view);
  updateControls();
  say('');
}

function newSession() {
  // A hand can be silent in the chosen section: then there is nothing to wait for
  const s = new Session(score, opts);
  if (!s.steps.length) {
    toast('There is nothing to play in this section with those choices, so here is the whole piece');
    if (!chosenNotes(score, opts.hands, opts.part).length) opts.part = 'all';
    opts.from = 0;
    opts.to = score.measures.length - 1;
    return newSession();
  }
  session = s;
  const notes = chosenNotes(score, opts.hands, opts.part);
  chosen = new Set(notes);
  bars.setScore(score, notes);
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
    await mic.start(currentSound());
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
  savePractice();
  stopListening();
  session.playing = false;
  mode = 'idle';
  mic.stop();
  keepAwake(false);
  say(message);
  updateControls();
  redraw();
}

/** Runs at every pause, because iOS can close the app at any moment after that. */
function savePractice() {
  if (mode !== 'practise') return;
  if (unsaved > 1) addPractice(unsaved);
  visit.s += unsaved;
  unsaved = 0;
  Object.assign(visit, { hands: opts.hands, part: opts.part, done: session.done });
  if (session.passed) visit.acc = session.result.accuracy;
  updateProgress(item.id, { last: Date.now(), bar: session.done ? 0 : session.bar });
  if (session.passed) saveVisit(item.id, { ...visit, s: Math.round(visit.s) });
}

function finish() {
  const full = session.complete && opts.from === 0 && opts.to === score.measures.length - 1;
  const r = session.result;
  pause();
  const p = progressFor(item.id);
  if (full && opts.part === 'all' && (!opts.both || opts.hands === 'RL')) updateProgress(item.id, { best: Math.max(p.best ?? 0, r.accuracy), runs: (p.runs ?? 0) + 1 });
  $('acc').textContent = r.accuracy + '%';
  const t = r.trouble;
  const names = t.map((b) => b + 1).sort((a, b) => a - b);
  $('finish-note').textContent = t.length
    ? `The tricky ${t.length > 1 ? 'bars were' : 'bar was'} ${names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : names[0]}.`
    : 'No wrong notes. Try it a little faster, or with the sheet only.';
  if (session.skipped > 1 && mic.used && !settings.sound) $('finish-note').append(' If Musia didn’t hear notes you played, teach it your keyboard’s sound under My keyboard.');
  const drill = $('drill');
  drill.hidden = !t.length || score.measures.length < 4;
  if (t.length) {
    // The worst bar plus a lead-in from the bar before it
    const to = t[0], from = Math.max(0, to - 1);
    drill.textContent = from === to ? `Repeat bar ${to + 1}` : `Repeat bars ${from + 1}–${to + 1}`;
    drill.onclick = () => { $('finish').close(); Object.assign(opts, { from, to, loop: true }); newSession(); startPractice(); toast('Tap the choices above the music when you want the whole piece again', 4500); };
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
  if (visit.acc !== null) tab = 'sessions'; // something was played, so it is at the top there
  showLibrary();
  scrollTo(0, 0);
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
  for (const n of chosen) {
    if (n.start > ahead) break;
    if (n.start <= heardTo || n.start >= end) continue;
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
  for (const d of ['mic', 'teach']) if ($(d).open) $(d).close();
});

// ---------- Controls ----------

function updateControls() {
  $('start').textContent = mode === 'practise' ? 'Pause' : session.index > 0 && !session.done ? 'Continue' : 'Start';
  $('listen').textContent = mode === 'listen' ? 'Stop' : 'Listen';
  $('skip').disabled = mode !== 'practise';
  $('status').classList.toggle('live', mode === 'practise' && mic.on);
  $('playing').textContent = playingText(opts);
}

const viewButtons = document.querySelectorAll('[data-opt=view] button');
function setView(v) {
  settings.view = v;
  saveSettings();
  $('stage').dataset.view = v;
  for (const b of viewButtons) b.setAttribute('aria-pressed', b.dataset.v === v);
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
for (const b of viewButtons) b.onclick = () => setView(b.dataset.v);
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
  fillChoices($('options'), score, opts, () => {
    updateProgress(item.id, { hands: opts.hands, part: opts.part });
    keepGoing();
    $('from').value = opts.from;
    $('to').value = opts.to;
  });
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
// ---------- My keyboard ----------

function showHeard(midi) { $('mic-note').textContent = midiName(midi); }

const micProblem = (e) => (e.name === 'NotAllowedError'
  ? 'The microphone is blocked. Allow it for this app in your phone’s Settings, then try again.'
  : `Couldn’t start the microphone. ${e.message}`);

function showSounds() {
  const s = currentSound();
  $('sounds').replaceChildren(...[{ id: '', name: 'Standard piano' }, ...settings.sounds].map(({ id, name }) => {
    const b = el('button', 'sound', name);
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', id === settings.sound);
    b.onclick = () => { settings.sound = id; saveSettings(); showSounds(); mic.detector?.setInstrument(currentSound()); mic.detector?.setSensitivity(currentSound().sensitivity); };
    return b;
  }));
  $('sens').value = s.sensitivity;
  $('a4').value = s.a4;
  $('a4-out').textContent = s.a4 + ' Hz';
  $('sound-remove').hidden = !settings.sound;
}

async function openKeyboard() {
  $('mic-note').textContent = '–';
  $('mic-help').textContent = '';
  showSounds();
  $('mic').showModal();
  $('mic').scrollTop = 0;
  try {
    await mic.start(currentSound());
    mic.expect([]);
  } catch (e) {
    $('mic-help').textContent = micProblem(e);
  }
}
$('mic-open').onclick = openKeyboard;
$('mic').addEventListener('close', () => mic.stop());
$('sens').oninput = (e) => { currentSound().sensitivity = +e.target.value; saveSettings(); mic.detector?.setSensitivity(+e.target.value); };
$('a4').oninput = (e) => { currentSound().a4 = +e.target.value; $('a4-out').textContent = e.target.value + ' Hz'; };
$('a4').onchange = () => { saveSettings(); mic.detector?.setInstrument(currentSound()); };
$('sound-remove').onclick = () => {
  if (!confirm(`Delete the sound “${currentSound().name}”? You would have to teach it again.`)) return;
  settings.sounds = settings.sounds.filter((s) => s.id !== settings.sound);
  settings.sound = '';
  saveSettings();
  showSounds();
  mic.detector?.setInstrument(currentSound());
};

// ---------- Teaching a sound ----------

let lesson = null; // the Teacher while a lesson is running
$('teach-open').onclick = () => {
  $('mic').close();
  lesson = null;
  showLesson();
  $('teach').showModal();
};
$('teach').addEventListener('close', () => {
  lesson = null;
  if (!$('mic').open) mic.stop(); // after saving, My keyboard is already listening again
});

function where(midi) {
  const n = (midi - 60) / 12;
  if (!n) return 'middle C';
  const words = ['', 'one octave', 'two octaves'][Math.abs(n)];
  return words ? `${words} ${n < 0 ? 'below' : 'above'} middle C` : '';
}

function showLesson(problem = '') {
  const state = lesson?.state ?? 'intro';
  const playing = ['play', 'hold', 'release'].includes(state);
  const learned = state === 'done' ? lesson.result() : null;
  $('teach-lesson').hidden = !playing;
  $('teach-skip').hidden = state !== 'play';
  $('teach-name').hidden = !learned;
  $('teach-go').hidden = playing || state === 'quiet';
  if (state === 'intro') {
    $('teach-title').textContent = 'Teach Musia a sound';
    $('teach-text').textContent = problem || `Choose the sound you want to practise with on your keyboard, and put the phone where it usually stands. Musia then asks for ${LESSON.length} single notes. It takes less than a minute.`;
    $('teach-go').textContent = 'Begin';
    $('teach-go').onclick = beginLesson;
  } else if (state === 'quiet') {
    $('teach-title').textContent = 'Quiet, please';
    $('teach-text').textContent = 'Musia is listening to the room. Don’t play yet.';
  } else if (playing) {
    $('teach-title').textContent = state === 'release' ? (lesson.problem ? 'Not quite' : 'Got it') : state === 'hold' ? 'Listening' : 'Play this key';
    $('teach-text').textContent = state === 'hold' ? 'Keep holding it.'
      : state === 'release' ? (lesson.problem ? 'Let go.' : 'Let go, and get ready for the next one.')
        : { other: 'That sounded like another key. Try the coloured one again.', unclear: 'That wasn’t clear. Play only this key, and hold it for a second.' }[lesson.problem] ?? 'Hold it for about a second, at your normal loudness.';
    const name = midiName(lesson.midi), hint = where(lesson.midi);
    $('teach-note').textContent = name;
    $('teach-step').textContent = [`Note ${lesson.index + 1} of ${LESSON.length}`, hint].filter(Boolean).join(', ');
    $('teach-keys').setAttribute('aria-label', `Keyboard with ${name} marked`);
    drawKeys(lesson.midi);
  } else if (learned) {
    $('teach-title').textContent = 'Musia knows this sound now';
    $('teach-text').textContent = 'Give it a name. If you change the sound on your keyboard, choose the matching one under My keyboard, or teach a new one.';
    $('sound-name').value = settings.sounds.length ? `Sound ${settings.sounds.length + 1}` : 'My keyboard';
    $('teach-go').textContent = 'Save and try it';
    $('teach-go').onclick = () => {
      const id = 's' + Date.now().toString(36);
      settings.sounds.push({ id, name: $('sound-name').value.trim() || 'My keyboard', ...learned });
      settings.sound = id;
      saveSettings();
      mic.stop();
      $('teach').close();
      openKeyboard();
    };
  } else {
    $('teach-title').textContent = 'That wasn’t enough notes';
    $('teach-text').textContent = 'Musia needs at least four of them to learn a sound.';
    $('teach-go').textContent = 'Start again';
    $('teach-go').onclick = beginLesson;
  }
}

async function beginLesson() {
  $('teach-go').disabled = true;
  try {
    await mic.start(currentSound());
    if (!$('teach').open) mic.stop();
    else if (mic.on) {
      lesson = mic.teacher = new Teacher(mic.ctx.sampleRate, { onChange: () => showLesson() });
      showLesson();
    }
  } catch (e) {
    lesson = null;
    showLesson(micProblem(e));
  }
  $('teach-go').disabled = false;
}
$('teach-skip').onclick = () => lesson?.skip();

/** A 61-key keyboard with one key marked. */
function drawKeys(midi) {
  const c = $('teach-keys'), dpr = Math.min(3, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight;
  c.width = w * dpr;
  c.height = h * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const black = (m) => [1, 3, 6, 8, 10].includes(m % 12);
  const kw = w / 36;
  let x = 0;
  const later = [];
  for (let m = 36; m <= 96; m++) {
    if (black(m)) { later.push([m, x - kw * 0.32]); continue; }
    g.fillStyle = m === midi ? theme.hand.R.main : theme.whiteKey;
    g.fillRect(x + 0.5, 0, kw - 1, h);
    if (m === 60) { g.fillStyle = m === midi ? theme.onBar : theme.felt; g.beginPath(); g.arc(x + kw / 2, h - 8, 2.5, 0, 7); g.fill(); }
    x += kw;
  }
  for (const [, at] of later) { g.fillStyle = theme.blackKey; g.fillRect(at, 0, kw * 0.64, h * 0.6); }
}

// ---------- Frame loop ----------

function sheetColour(n) {
  if (!chosen.has(n)) return theme.unplayed;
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
  if ($('teach').open) $('teach-meter').style.transform = `scaleX(${mic.level})`;
  if (!$('practice').hidden && session) {
    if (mode === 'listen') tickListen(dt);
    else session.tick(dt);
    if (mode === 'practise') {
      if (clock - lastHit < 60) unsaved += dt; // a forgotten phone isn't practice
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
      ? [...chosen].filter((n) => n.start <= session.pos && n.start + n.dur * 0.95 > session.pos)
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
setView(settings.view);
showLibrary();
loadMine().then(() => { if ($('practice').hidden && mine.length) showList(); });
requestAnimationFrame(frame);
