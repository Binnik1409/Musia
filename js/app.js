// Screens and controls. The music logic lives in engine.js, listening in audio.js/detector.js.
import { library } from './library.js';
import { fromBars, importFile, isPdf } from './importers.js';
import { Cable } from './midi.js';
import { chosenNotes, measureAt, midiName } from './model.js';
import { Session } from './engine.js';
import { Mic, SOUNDS, Synth } from './audio.js';
import { LESSON, Teacher } from './lesson.js';
import { CHORDS, Recording, chordScore, findChords } from './chords.js';
import { FEATURES } from './features.js';
import * as cloud from './cloud.js';
import { catalogue, download, matches, plain } from './songs.js';
import { isPicture, picturesToPdf } from './pictures.js';
import { SheetView } from './sheet.js';
import { FallingView } from './falling.js';
import { setFingers } from './fingers.js';
import { Scroller } from './scroll.js';
import {
  clearAll, currentSound, deleteScore, dropLegacy, pruneScores, entries, forget, importedScores, legacy, paperOf, pending, progressFor, savePaper, saveScore, saveSettings, saveSitting,
  scoreOf, settings, sittingsOf, takeOver, updateProgress, whenChanged,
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

// ---------- Signing in ----------

let signMode = 'in'; // in | up | forgot | newpass
const SIGN = {
  in: { title: 'Sign in', go: 'Sign in', other: 'New here? Create an account' },
  up: { title: 'Create an account', go: 'Create account', other: 'Have an account? Sign in' },
  forgot: { title: 'Reset the password', go: 'Send me a link', other: 'Back to signing in' },
  newpass: { title: 'Choose a new password', go: 'Save the password', other: '' },
};
function showSignIn(mode = signMode, message = '') {
  signMode = mode;
  for (const id of ['library', 'practice', 'reader', 'stats']) $(id).hidden = true;
  $('signin').hidden = false;
  const t = SIGN[mode];
  $('signin-title').textContent = t.title;
  $('signin-go').textContent = t.go;
  $('signin-switch').textContent = t.other;
  $('signin-switch').hidden = !t.other;
  $('signin-name-row').hidden = mode !== 'up';
  $('signin-email-row').hidden = mode === 'newpass';
  $('signin-password-row').hidden = mode === 'forgot';
  $('signin-password-label').textContent = mode === 'in' ? 'Password' : mode === 'newpass' ? 'New password' : 'Choose a password (at least 8 characters)';
  $('signin-password').autocomplete = mode === 'in' ? 'current-password' : 'new-password';
  $('signin-forgot').hidden = mode !== 'in';
  $('signin-message').textContent = message;
}
$('signin-switch').onclick = () => showSignIn(signMode === 'in' ? 'up' : 'in');
$('signin-forgot').onclick = () => showSignIn('forgot');
$('signin-form').onsubmit = (e) => {
  e.preventDefault();
  const email = $('signin-email').value.trim(), password = $('signin-password').value, name = $('signin-name').value.trim();
  const say = (m) => ($('signin-message').textContent = m);
  if (signMode !== 'newpass' && !/^\S+@\S+\.\S+$/.test(email)) return say('Type your email address.');
  if (signMode !== 'forgot' && password.length < (signMode === 'in' ? 1 : 8)) return say(signMode === 'in' ? 'Type your password.' : 'The password needs at least 8 characters.');
  if (signMode === 'up' && !name) return say('Type the name others will see.');
  say('');
  busy($('signin-go'), async () => {
    try {
      if (signMode === 'in') { await cloud.signIn(email, password); await enter(); }
      else if (signMode === 'up') {
        if (await cloud.signUp(email, password, name) === 'in') await enter('Welcome to Musia');
        else showSignIn('in', `Almost done. Open the link in the email sent to ${email}, then sign in here.`);
      } else if (signMode === 'forgot') {
        await cloud.resetPassword(email);
        showSignIn('in', `If ${email} has an account, an email with a link to choose a new password is on its way.`);
      } else {
        await cloud.setPassword(password);
        await enter('Your new password is saved');
      }
      $('signin-password').value = '';
    } catch (err) { say(err.message); }
  }, { quiet: true });
};

/** Signed in: bring this device up to date and show the app. */
async function enter(hello = '') {
  $('signin').hidden = true;
  tab = 'mine';
  showLibrary();
  if (hello) toast(hello);
  await sync();
  await handOver();
}

cloud.whenSignedOut(() => { clearAll().then(() => showSignIn('in', 'You have been signed out. Sign in again.')); });

// ---------- Keeping the database up to date ----------

let syncing = null, syncTimer = 0, lastSync = 0;
whenChanged(() => { clearTimeout(syncTimer); syncTimer = setTimeout(sync, 3000); });
async function flush() {
  for (let i = 0; i < 5; i++) {
    const p = pending();
    if (!p) return;
    await cloud.push(p);
    p.sent();
  }
}
/** Send what changed here, then take over what changed elsewhere. */
function sync({ pull = true } = {}) {
  if (!cloud.user()) return Promise.resolve();
  syncing ??= (async () => {
    try {
      await flush();
      if (pull) {
        const fresh = await cloud.pull();
        if (takeOver(fresh)) { applyLabels(); useSound(); }
        if (!fresh.settings) saveSettings(); // a new account takes over the pianos tuned on this device
        lastSync = Date.now();
        checkReadings();
        pruneScores();
        if (!$('library').hidden && !document.querySelector('dialog[open]')) showList({ keepOpen: true });
      }
    } catch (e) {
      if (!e.offline) console.warn('Sync failed', e);
    } finally { syncing = null; }
  })();
  return syncing;
}
addEventListener('online', () => sync());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sync({ pull: false });
  else if (Date.now() - lastSync > 60000) sync();
});

// ---------- Reading the notes from sheet music ----------
// Uploaded sheet music is read by Audiveris on the server side, which takes a few minutes.
// Meanwhile the upload says "Reading the notes…", and Musia checks back now and then.
const READING = ['waiting', 'working'];
let readTimer = 0;
async function startReading(id) {
  updateProgress(id, { reading: 'waiting', readSince: Date.now() });
  try { await cloud.readSheet(id); } catch (e) { updateProgress(id, { reading: undefined }); throw e; }
  clearTimeout(readTimer);
  readTimer = setTimeout(checkReadings, 60000);
}
async function checkReadings() {
  clearTimeout(readTimer);
  const waiting = entries().filter((e) => READING.includes(e.reading));
  if (!waiting.length || !cloud.user()) return;
  let now;
  try { now = await cloud.readings(waiting.map((e) => e.id)); } catch { now = {}; }
  let changed = false;
  for (const e of waiting) {
    const r = now[e.id];
    if (!r) continue;
    if (r.reading === 'done') {
      fetched.delete(e.id);
      await deleteScore(e.id).catch(() => {});
      try {
        const f = await cloud.fetchSong(e.id);
        await saveScore({ ...f.score, ...(e.sound && { sound: e.sound }) }, e.id);
        updateProgress(e.id, { reading: undefined, notes: true });
        toast(`“${e.title}” is ready to play`, 5000);
      } catch { continue; }
      changed = true;
    } else if (r.reading === 'failed') {
      updateProgress(e.id, { reading: undefined });
      toast(`Musia couldn’t find notes in “${e.title}”. A sharper, straighter picture may help.`, 7000);
      changed = true;
    } else if (r.reading === 'waiting' && Date.now() - (r.at ?? 0) > 15 * 60000) {
      cloud.readSheet(e.id).catch(() => {}); // the runner never came: wake it again
    }
  }
  if (changed && !$('library').hidden && !document.querySelector('dialog[open]')) showList({ keepOpen: true });
  if (entries().some((e) => READING.includes(e.reading))) readTimer = setTimeout(checkReadings, 30000);
}

/** Practice history and songs from before accounts move into the account, once. */
async function handOver() {
  const old = legacy();
  if (!old) return;
  try {
    // Music uploaded on this device before accounts is not moved into the account: BJ started over clean
    const moved = {};
    for (const [id, p] of Object.entries(old)) {
      if (id.startsWith('my-')) continue;
      const to = moved[id] ?? id;
      const it = await findItem(to);
      if (!it) continue;
      const { log = [], last, ...rest } = p;
      const seconds = log.reduce((sum, v) => sum + (v.s || 0), 0);
      updateProgress(to, { ...rest, title: it.title, composer: it.composer ?? '', last, practice: true, seconds: (progressFor(to).seconds ?? 0) + seconds });
      for (const v of log) saveSitting({ id: crypto.randomUUID(), song: to, at: v.t, seconds: v.s || 0, hands: v.hands ?? 'RL', part: v.part ?? 'all', acc: v.acc ?? null, acc_l: null, acc_r: null, done: !!v.done });
    }
    dropLegacy();
    await sync();
    toast('Your earlier practice is now saved in your account', 4000);
  } catch (e) {
    console.warn('Moving the old history failed; trying again next time', e);
  }
}

// ---------- Songs ----------

const HEADINGS = { mine: 'My Music', browse: 'Browse', practice: 'Practice' };
let tab = 'mine';
let query = '';
const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text });
const svg = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
const ICON = {
  play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
};

const builtIns = library.map((p) => ({ ...p, kind: p.kind === 'exercise' ? 'exercise' : 'builtin' }));
let shelf = null; // the Community, kept for a few minutes
const communitySongs = (fresh = false) => {
  if (!cloud.user()) return Promise.resolve([]);
  if (fresh || !shelf || Date.now() - shelf.t > 3e5) {
    shelf = { t: Date.now(), songs: cloud.community().catch((e) => { shelf = null; if (!e.offline) toast(e.message, 4000); return []; }) };
  }
  return shelf.songs;
};
const online = () => catalogue().catch(() => []);

/** Everything known about a song, from its id: built in, found online, or uploaded. */
async function findItem(id) {
  const b = builtIns.find((p) => p.id === id);
  if (b) return b;
  const e = progressFor(id);
  if (id.startsWith('web-')) {
    const c = (await online()).find((s) => s.id === id);
    return c ?? (e.title ? { id, title: e.title, composer: e.composer, kind: 'online' } : null);
  }
  if (id.startsWith('song-')) {
    const shared = (await communitySongs()).find((s) => s.id === id);
    return { id, title: e.title || shared?.title || 'Untitled', composer: e.composer ?? shared?.composer ?? '', kind: 'song', community: !!shared, by: shared?.by, mine: !!e.mine || !!shared?.mine, paper: e.paper ?? shared?.paper, notes: e.notes ?? shared?.notes ?? true, reading: e.reading };
  }
  return null;
}
const itemFromEntry = (e) => {
  const b = builtIns.find((p) => p.id === e.id);
  if (b) return b;
  return { id: e.id, title: e.title || 'Untitled', composer: e.composer ?? '', kind: e.id.startsWith('web-') ? 'online' : 'song', mine: !!e.mine, community: !!e.community, paper: e.paper, notes: e.notes ?? true, reading: e.reading };
};

/** The notes of a song, from this device if it is kept here, otherwise from the internet. */
const fetched = new Map(); // songs looked at, but not kept
async function scoreFor(it, { keep = false } = {}) {
  if (it.load) return it.load();
  let sc = await scoreOf(it.id).catch(() => null);
  if (sc) return sc.measures ? sc : null;
  if (fetched.has(it.id)) {
    const f = await fetched.get(it.id);
    if (keep) await keepSong(it.id, f);
    return f.score.measures ? f.score : null;
  }
  const p = (async () => {
    if (it.kind === 'online') {
      const src = it.source ? it : (await online()).find((s) => s.id === it.id);
      if (!src) throw new Error('This song is no longer online.');
      return { score: await download(src), data: null };
    }
    return cloud.fetchSong(it.id);
  })();
  fetched.set(it.id, p);
  p.catch(() => fetched.delete(it.id));
  const f = await p;
  if (fetched.size > 12) fetched.delete(fetched.keys().next().value);
  if (keep) await keepSong(it.id, f);
  return f.score.measures ? f.score : null;
}
async function keepSong(id, { score: sc, data }) {
  await saveScore(sc, id).catch(() => {});
  if (data) await savePaper(id, data).catch(() => {});
}

/** Open a song to play it: the play area, or the PDF when it has no notes. */
let opening = false;
async function openSong(it, from = null) {
  if (opening) return;
  opening = true;
  const row = from?.closest('.song');
  row?.setAttribute('aria-busy', 'true');
  try {
    const sc = await scoreFor(it, { keep: true });
    const e = progressFor(it.id);
    updateProgress(it.id, { title: it.title, composer: it.composer ?? '', paper: !!(it.paper || sc?.paper) || undefined, notes: !!sc, added: e.added ?? Date.now(), last: Date.now() });
    if (!document.querySelector('dialog[open]')) {
      if (sc) await openPiece({ ...it, paper: it.paper || sc.paper }, { sc });
      else openReader(it);
    }
  } catch (err) {
    toast(err.message, 5000);
  }
  opening = false;
  row?.removeAttribute('aria-busy');
}

// ---------- Hearing a song before choosing it ----------

let preview = null; // { id, timer, done }
function stopPreview() {
  if (!preview) return;
  clearInterval(preview.timer);
  synth.silence();
  document.querySelector(`.song[data-id="${CSS.escape(preview.id)}"]`)?.classList.remove('sounding');
  preview.done?.();
  preview = null;
}
/** The sound a song is played with: the player's choice, else the one it came with, else a grand piano. */
const soundFor = (id, sc) => progressFor(id).sound ?? sc?.sound ?? 'grand';

/** Play music from the beginning through the speakers. get() returns the score; done() runs when it stops. */
async function hearMusic(id, get, sound, done = null) {
  const again = preview?.id === id;
  stopPreview();
  if (again || mode !== 'idle') return false;
  const mine = preview = { id, timer: 0, done };
  try {
    await synth.start(); // straight after the tap, or iPhones stay silent
    const sc = await get();
    await synth.load();
    if (preview !== mine) return false;
    if (!sc) { stopPreview(); toast('This one is a PDF without notes, so it can’t be played.'); return false; }
    synth.use(typeof sound === 'function' ? sound(sc) : sound);
    const notes = [...sc.notes].sort((a, b) => a.start - b.start);
    const rate = (sc.tempo / 60) * 48;
    const t0 = synth.ctx.currentTime + 0.15, first = notes[0]?.start ?? 0;
    let i = 0;
    const feed = () => {
      const now = synth.ctx.currentTime - t0;
      while (i < notes.length && (notes[i].start - first) / rate < now + 0.4) {
        const n = notes[i++];
        synth.play(n.midi, (n.dur / rate) * 0.95, Math.max(0, (n.start - first) / rate - now));
      }
      if (i >= notes.length && now > (notes.at(-1).start + notes.at(-1).dur - first) / rate + 0.5) stopPreview();
    };
    feed();
    mine.timer = setInterval(feed, 150);
    return true;
  } catch (err) {
    if (preview === mine) stopPreview();
    toast(err.message, 5000);
    return false;
  }
}
function startPreview(it, row) {
  row.classList.add('sounding');
  hearMusic(it.id, () => scoreFor(it), (sc) => soundFor(it.id, sc), () => row.classList.remove('sounding'));
}

// ---------- Lists ----------

let openRow = null; // the id of the card that shows its buttons
function songRow(it, { stats = false } = {}) {
  const row = el('div', 'song');
  row.dataset.id = it.id;
  if (preview?.id === it.id) row.classList.add('sounding');
  const top = el('div', 'song-top');
  const main = el('button', 'song-main');
  const text = el('span', 'song-text');
  text.append(el('b', '', it.title));
  if (READING.includes(it.reading)) text.append(el('small', 'reading', 'Reading the notes…'));
  else if (it.composer) text.append(el('small', '', it.composer));
  main.append(text);
  if (it.community) main.append(el('span', 'tag', 'Community'));
  const hear = el('button', 'hear');
  hear.setAttribute('aria-label', `Hear ${it.title}`);
  hear.innerHTML = svg(ICON.play) + svg(ICON.stop);
  hear.hidden = it.notes === false || editing;
  top.append(main, hear);
  if (editing && tab !== 'browse') {
    const out = el('button', 'take-out');
    out.innerHTML = svg('<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>');
    out.setAttribute('aria-label', tab === 'mine' && mineView === 'uploads' ? `Delete ${it.title}` : `Take ${it.title} out`);
    out.onclick = () => takeOut(it, out);
    top.append(out);
  }
  row.append(top);
  main.setAttribute('aria-expanded', 'false');
  main.onclick = () => (editing ? null : stats ? openStats(it) : toggleRow(row, it));
  hear.onclick = () => { startPreview(it, row); if (!stats && openRow !== it.id) toggleRow(row, it); };
  if (openRow === it.id && !stats) toggleRow(row, it, true);
  return row;
}
function toggleRow(row, it, open = !row.classList.contains('open')) {
  document.querySelectorAll('.song.open').forEach((r) => { if (r !== row) { r.classList.remove('open'); r.querySelector('.song-more')?.remove(); r.querySelector('.song-main').setAttribute('aria-expanded', 'false'); } });
  row.querySelector('.song-more')?.remove();
  row.classList.toggle('open', open);
  row.querySelector('.song-main').setAttribute('aria-expanded', open);
  openRow = open ? it.id : null;
  if (open) row.append(rowButtons(it, row));
}
function rowButtons(it, row) {
  const box = el('div', 'song-more');
  const play = el('button', 'main', 'Play');
  play.onclick = () => { stopPreview(); openSong(it, play); };
  const e = progressFor(it.id);
  const add = el('button', 'second');
  const showAdd = () => {
    const on = !!progressFor(it.id).practice;
    add.innerHTML = svg(on ? ICON.check : ICON.plus);
    add.append(on ? 'In Practice' : 'Add to Practice');
    add.setAttribute('aria-pressed', on);
  };
  showAdd();
  add.onclick = () => {
    const on = !progressFor(it.id).practice;
    note(it, { practice: on });
    showAdd();
    toast(on ? `Added to Practice` : 'Taken out of Practice');
    if (tab === 'practice') showList();
  };
  const like = el('button', 'like');
  like.innerHTML = svg(ICON.heart);
  like.setAttribute('aria-label', 'Like this music');
  like.setAttribute('aria-pressed', !!e.liked);
  like.onclick = () => {
    const on = !progressFor(it.id).liked;
    note(it, { liked: on, likedAt: on ? Date.now() : undefined });
    like.setAttribute('aria-pressed', on);
  };
  box.append(play, add, like);
  const extra = el('div', 'song-extra');
  if (it.kind === 'song' && (it.mine || e.mine)) {
    const edit = el('button', 'quiet', 'Edit');
    edit.onclick = () => openAdd({ it });
    extra.append(edit);
  } else if (it.kind === 'song' && it.community) {
    if (it.by) extra.append(el('span', 'by', `Shared by ${it.by}`));
    const flag = el('button', 'quiet', 'Report');
    flag.onclick = () => openReport(it);
    extra.append(flag);
    if (cloud.user()?.admin) {
      const away = el('button', 'danger', 'Remove');
      away.onclick = () => removeShared(it, away);
      extra.append(away);
    }
  }
  if (it.kind === 'online') extra.append(el('span', 'by', 'Free score, from the PDMX collection (CC BY 4.0) or MuseTrainer'));
  if (extra.childNodes.length) box.append(extra);
  return box;
}
/** Remember something about a song, with its name, so that lists can show it without looking it up. */
function note(it, patch) {
  const e = progressFor(it.id);
  updateProgress(it.id, { title: it.title, composer: it.composer ?? '', added: e.added ?? Date.now(), ...(it.paper && { paper: true }), ...(it.notes === false && { notes: false }), ...patch });
}

function showLibrary() {
  for (const id of ['practice', 'reader', 'stats', 'signin']) $(id).hidden = true;
  $('library').hidden = false;
  $('heading').textContent = HEADINGS[tab];
  for (const b of document.querySelectorAll('.tabs button')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  $('finder').hidden = tab !== 'browse';
  $('upload').hidden = tab !== 'mine';
  $('edit').hidden = tab === 'browse';
  $('install').hidden = tab !== 'mine' || standalone || !iOS || settings.hideInstall;
  showList();
}
function showList({ keepOpen = false } = {}) {
  if (!keepOpen) openRow = null;
  const y = scrollY;
  $('list').replaceChildren();
  ({ mine: listMine, browse: listBrowse, practice: listPractice })[tab]();
  if (keepOpen) scrollTo(0, y);
}
function rows(items, how) {
  const box = el('div', 'songs');
  box.append(...items.map((it) => songRow(it, how)));
  $('list').append(box);
  return box;
}
function empty(text, button, go) {
  const d = el('div', 'empty');
  d.append(el('p', '', text));
  if (button) { const b = el('button', 'main', button); b.onclick = go; d.append(b); }
  $('list').append(d);
}

/** Played, liked or uploaded: one of the three at a time, latest first. */
const MINE = { history: 'History', liked: 'Liked', uploads: 'Uploads' };
let mineView = 'history';
let editing = false; // the lists show a button to take each song out
function listMine() {
  const bar = el('div', 'chips');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Show');
  for (const [k, name] of Object.entries(MINE)) {
    const b = el('button', '', name);
    b.setAttribute('aria-pressed', k === mineView);
    b.onclick = () => { mineView = k; editing = false; showList(); };
    bar.append(b);
  }
  $('list').append(bar);
  const pick = {
    history: [(e) => e.last && !(e.hidden > e.last), (e) => e.last],
    liked: [(e) => e.liked, (e) => e.likedAt ?? 0],
    uploads: [(e) => e.mine, (e) => e.added ?? 0],
  }[mineView];
  const items = entries().filter(pick[0]).sort((a, b) => pick[1](b) - pick[1](a)).map(itemFromEntry);
  showEdit(items.length);
  if (!items.length) {
    empty({ history: 'Music you play shows up here.', liked: 'Tap the heart on music you like, and find it here.', uploads: 'Upload sheet music as PDF, MusicXML, MIDI or photos, and it is kept here.' }[mineView],
      mineView === 'uploads' ? 'Upload music' : 'Browse music', () => (mineView === 'uploads' ? $('file').click() : openTab('browse')));
  } else rows(items);
  pausedWays();
}
/** Other ways to add music, switched off in features.js for now. */
function pausedWays() {
  if (!FEATURES.chordsByEar && !FEATURES.musescore) return;
  const row = el('div', 'buttons more-ways');
  if (FEATURES.musescore) { const b = el('button', 'second', 'Find on MuseScore'); b.onclick = () => openFetch(''); row.append(b); }
  if (FEATURES.chordsByEar) { const b = el('button', 'second', 'Learn the chords by listening'); b.onclick = () => openHear(''); row.append(b); }
  $('list').append(row);
}

/** What the player is working on, latest first. */
function listPractice() {
  const items = entries().filter((e) => e.practice).sort((a, b) => Math.max(b.last ?? 0, b.added ?? 0) - Math.max(a.last ?? 0, a.added ?? 0)).map(itemFromEntry);
  showEdit(items.length);
  if (!items.length) return empty('Choose “Add to Practice” on music in Browse, and follow how you get on with it here.', 'Browse music', () => openTab('browse'));
  rows(items, { stats: true });
}

/** The Edit button: while it is on, each song has a button that takes it out of the list. */
function showEdit(any) {
  if (!any) editing = false;
  $('edit').hidden = !any;
  $('edit').textContent = editing ? 'Done' : 'Edit';
  $('edit').className = editing ? 'main' : 'second';
}
$('edit').onclick = () => { editing = !editing; showList(); };
/** Take a song out of the list on the screen. */
async function takeOut(it, button) {
  if (tab === 'practice') note(it, { practice: false });
  else if (mineView === 'liked') note(it, { liked: false });
  else if (mineView === 'history') note(it, { hidden: Date.now() });
  else {
    if (!confirm(`Delete “${it.title}”?${it.community ? ' It is also taken out of the Community.' : ''} This can’t be undone.`)) return;
    if (!await busy(button, () => deleteUpload(it))) return;
  }
  showList({ keepOpen: true });
}
async function deleteUpload(it) {
  await cloud.removeSong(it.id);
  await deleteScore(it.id);
  forget(it.id);
  shelf = null;
}

const PAGE = 60;
let browseRun = 0;
async function listBrowse() {
  const run = ++browseRun, asked = query.trim();
  const wait = setTimeout(() => { if (run === browseRun) $('list').replaceChildren(el('p', 'note', 'Loading…')); }, 250);
  const [shared, found] = await Promise.all([communitySongs(), online()]);
  clearTimeout(wait);
  if (run !== browseRun || tab !== 'browse') return;
  $('list').replaceChildren();
  const all = [...shared, ...builtIns, ...found];
  const items = asked.length > 1 ? all.filter((p) => matches(asked, p.text ?? plain(`${p.title} ${p.composer}`))) : all;
  if (!items.length) {
    $('list').append(el('p', 'note', found.length ? `Nothing called “${asked}”. Try the composer’s name, or upload it yourself in My Music.` : 'The online music couldn’t be loaded. Check that you are online.'));
    return;
  }
  let shown = 0;
  const box = rows([]);
  const more = el('p', 'note');
  const next = () => {
    box.append(...items.slice(shown, shown + PAGE).map((it) => songRow(it)));
    shown += PAGE;
    more.textContent = shown < items.length ? 'Loading more…' : found.length ? 'Free scores from the MuseTrainer library and the PDMX collection (CC BY 4.0).' : '';
  };
  next();
  $('list').append(more);
  new IntersectionObserver((seen, watcher) => {
    if (run !== browseRun) return watcher.disconnect();
    if (seen.some((s) => s.isIntersecting) && shown < items.length) next();
  }, { rootMargin: '600px' }).observe(more);
}

function openTab(name) {
  stopPreview();
  if (name !== tab) editing = false;
  tab = name;
  showLibrary();
  scrollTo(0, 0);
}
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => openTab(b.dataset.tab);
let searchTimer;
$('search').oninput = (e) => { query = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(showList, 150); };
$('search').onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };

// ---------- A song's progress ----------

/** How long ago, short enough for a tile. */
const ago = (t) => {
  const m = (Date.now() - t) / 60000;
  if (m < 60) return `${Math.max(1, Math.round(m))} min`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h`;
  const d = Math.round(m / 1440);
  return d < 60 ? `${d} ${d === 1 ? 'day' : 'days'}` : `${Math.round(d / 30)} mo`;
};
const minutes = (s) => (s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
const dayOf = (t) => new Date(t).toDateString();

let statsOf = null;
function openStats(it) {
  stopPreview();
  statsOf = it;
  $('library').hidden = true;
  $('stats').hidden = false;
  $('stats-title').textContent = it.title;
  $('stats-composer').textContent = it.composer ?? '';
  const e = progressFor(it.id), list = sittingsOf(it.id);
  const body = $('stats-body');
  body.replaceChildren();
  // Accuracy: the average of the latest five sittings, for each hand and for both together
  const recent = (pick) => {
    const v = list.map(pick).filter((x) => x !== null && x !== undefined).slice(-5);
    return v.length ? { now: Math.round(v.reduce((a, b) => a + b, 0) / v.length), best: Math.max(...list.map(pick).filter((x) => x != null)) } : null;
  };
  const acc = el('section', 'stat-group');
  acc.append(el('h2', '', 'Accuracy'));
  const tiles = el('div', 'tiles');
  for (const [name, pick, cls] of [['Left hand', (s) => s.acc_l, 'l'], ['Right hand', (s) => s.acc_r, 'r'], ['Both hands', (s) => (s.hands === 'RL' ? s.acc : null), '']]) {
    const v = recent(pick), t = el('div', 'tile');
    const label = el('span', 'label');
    if (cls) label.append(el('i', `dot ${cls}`));
    label.append(name);
    t.append(label, el('b', '', v ? `${v.now}%` : '–'), el('small', '', v ? `Best ${v.best}%` : 'Not yet'));
    tiles.append(t);
  }
  acc.append(tiles, el('p', 'note', 'Notes right the first time, over your last five sittings. When you play with both hands, a wrong note counts for the hand it was nearest to.'));
  const time = el('section', 'stat-group');
  time.append(el('h2', '', 'Time'));
  const total = Math.max(e.seconds ?? 0, list.reduce((a, s) => a + (s.seconds || 0), 0));
  const days = new Set(list.filter((s) => s.seconds > 0).map((s) => dayOf(s.at))).size;
  const last = Math.max(e.last ?? 0, ...list.map((s) => s.at));
  const tt = el('div', 'tiles');
  for (const [name, value, small] of [
    ['Total', total ? minutes(total) : '–', days ? `On ${days} ${days === 1 ? 'day' : 'days'}` : ''],
    ['Per day', days ? minutes(total / days) : '–', 'On days you practised'],
    ['Last played', last ? ago(last) : '–', last ? 'ago, ' + new Date(last).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : 'Not yet'],
  ]) {
    const t = el('div', 'tile');
    t.append(el('span', 'label', name), el('b', '', value), el('small', '', small));
    tt.append(t);
  }
  time.append(tt);
  const out = el('button', 'quiet', 'Take out of Practice');
  out.onclick = () => { note(it, { practice: false }); closeStats(); };
  body.append(acc, time, out);
  scrollTo(0, 0);
}
function closeStats() {
  statsOf = null;
  $('stats').hidden = true;
  showLibrary();
}
$('stats-back').onclick = closeStats;
$('stats-go').onclick = () => openSong(statsOf);

// ---------- Uploading ----------

$('upload').onclick = () => $('file').click();
$('file').onchange = async (e) => {
  const files = [...e.target.files];
  const [f] = files;
  e.target.value = '';
  if (!f) return;
  try {
    // Pictures, one or more pages: kept as a PDF to look at
    if (files.every(isPicture)) {
      const pages = await orderPages(files);
      if (!pages) return;
      const [p] = pages;
      $('reading-text').textContent = pages.length > 1 ? `${pages.length} pictures` : p.name;
      $('reading-meter').style.transform = 'scaleX(0)';
      $('reading').showModal();
      let data;
      try { data = await picturesToPdf(pages); } finally { $('reading').close(); }
      if (data.byteLength > 10 * 1024 * 1024) throw new Error('These pictures are too large together. Upload fewer pages at a time.');
      return openAdd({ file: pages.length > 1 ? `${p.name} and ${pages.length - 1} more` : p.name, score: null, data, name: p.name });
    }
    if (files.length > 1) toast('Only the first file is added. Several files at once work for pictures, as the pages of one piece.', 5000);
    const data = await f.arrayBuffer();
    const read = isPdf(data) ? await readPdf(f.name, data) : { score: await importFile(f.name, data), data: null };
    openAdd({ file: f.name, ...read });
  } catch (err) {
    toast(`${f.name}: ${err.message}`, 7000);
  }
};

/** The window for putting uploaded pictures in order, as the pages of one piece. Gives the pictures in order, or null if closed. */
function orderPages(first) {
  const box = $('pages');
  let pages = first.map((file) => ({ file, url: URL.createObjectURL(file) }));
  const icon = (d) => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
  const draw = () => {
    $('pages-flip').disabled = pages.length < 2;
    $('pages-go').textContent = pages.length ? 'Next' : 'Add pages first';
    $('pages-go').disabled = !pages.length;
    $('pages-list').replaceChildren(...pages.map((pg, i) => {
      const li = el('li');
      const pic = el('button', 'pic');
      pic.type = 'button';
      pic.setAttribute('aria-label', `See page ${i + 1} full size`);
      pic.onclick = () => viewPage(i);
      const img = el('img');
      img.alt = `Page ${i + 1}`;
      img.src = pg.url;
      img.onerror = () => img.replaceWith(el('small', '', pg.file.name)); // e.g. HEIC outside Safari
      pic.append(img);
      const acts = el('div', 'acts');
      const act = (label, d, on, off = false) => {
        const b = el('button');
        b.type = 'button';
        b.setAttribute('aria-label', label);
        b.innerHTML = icon(d);
        b.disabled = off;
        b.onclick = on;
        return b;
      };
      const move = (to) => { pages.splice(to, 0, pages.splice(i, 1)[0]); draw(); };
      acts.append(
        act(`Move page ${i + 1} earlier`, 'M15 5l-7 7 7 7', () => move(i - 1), i === 0),
        act(`Remove page ${i + 1}`, 'M6 6l12 12M18 6L6 18', () => { URL.revokeObjectURL(pg.url); pages.splice(i, 1); draw(); }),
        act(`Move page ${i + 1} later`, 'M9 5l7 7-7 7', () => move(i + 1), i === pages.length - 1),
      );
      li.append(pic, el('div', 'num', `Page ${i + 1}`), acts);
      return li;
    }));
  };
  // One page full size, to check its number in the corner. Tap to zoom in.
  let viewing = 0;
  const viewPage = (i) => {
    viewing = i;
    $('pv-title').textContent = `Page ${i + 1} of ${pages.length}`;
    $('pv-img').src = pages[i].url;
    $('pv-img').alt = `Page ${i + 1}`;
    $('pv-back').disabled = i === 0;
    $('pv-next').disabled = i === pages.length - 1;
    $('pv-scroll').classList.remove('zoom');
    $('page-view').querySelector('.pv-hint').textContent = 'Tap the page to zoom in';
    $('pv-scroll').scrollTo(0, 0);
    if (!$('page-view').open) $('page-view').showModal();
  };
  $('pv-back').onclick = () => viewPage(viewing - 1);
  $('pv-next').onclick = () => viewPage(viewing + 1);
  $('pv-close').onclick = () => $('page-view').close();
  $('pv-img').onclick = (e) => {
    const sc = $('pv-scroll'), r = e.target.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height; // zoom in where tapped
    sc.classList.toggle('zoom');
    $('page-view').querySelector('.pv-hint').textContent = sc.classList.contains('zoom') ? 'Tap again to see the whole page' : 'Tap the page to zoom in';
    if (sc.classList.contains('zoom')) sc.scrollTo(fx * sc.scrollWidth - sc.clientWidth / 2, fy * sc.scrollHeight - sc.clientHeight / 2);
  };
  $('pages-flip').onclick = () => { pages.reverse(); draw(); };
  $('pages-more').onclick = () => $('pages-file').click();
  $('pages-file').onchange = (e) => {
    const more = [...e.target.files].filter(isPicture);
    e.target.value = '';
    pages.push(...more.map((file) => ({ file, url: URL.createObjectURL(file) })));
    draw();
  };
  draw();
  box.showModal();
  return new Promise((done) => {
    let chosen = null;
    $('pages-go').onclick = () => { chosen = pages.map((pg) => pg.file); box.close(); };
    box.addEventListener('close', () => {
      if ($('page-view').open) $('page-view').close();
      for (const pg of pages) URL.revokeObjectURL(pg.url);
      done(chosen);
    }, { once: true });
  });
}

/** The window for naming new music, choosing its sound and whether to share it. Also used to change it later. */
function openAdd({ it = null, file = '', score: sc = null, data = null, name = file }) {
  const fromFile = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
  const shared = !!(it?.community || (it && progressFor(it.id).community));
  let sound = it ? soundFor(it.id, null) : sc?.sound ?? 'grand';
  const hearIt = async () => (it ? scoreFor(it) : sc);
  $('add-title').textContent = it ? 'Edit music' : 'Add music';
  $('add-file').textContent = it ? '' : !sc && data ? `${file}. Musia reads the notes from these pages after you save, which takes a few minutes. Until then you can look at the pages.` : file;
  $('add-file').hidden = !!it;
  $('add-name').value = it?.title ?? (sc?.title && !/^(untitled|score|title)$/i.test(sc.title) ? sc.title : fromFile);
  $('add-author').value = it?.composer ?? sc?.composer ?? '';
  $('add-share').checked = shared;
  $('add-share-help').hidden = !shared;
  $('add-go').textContent = it ? 'Save' : 'Save to My Music';
  $('add-delete').hidden = !it;
  const own = it && progressFor(it.id).mine && (it.paper || progressFor(it.id).paper);
  $('add-read').hidden = !own || READING.includes(progressFor(it?.id ?? '').reading);
  $('add-read').onclick = () => busy($('add-read'), async () => {
    await startReading(it.id);
    $('add').close();
    showList({ keepOpen: true });
    toast('Musia is reading the notes again. It takes a few minutes.', 5000);
  });
  $('add-share').onchange = () => ($('add-share-help').hidden = !$('add-share').checked);
  // The sound, and a way to hear the music with it before saving
  const canHear = it ? progressFor(it.id).notes !== false : !!sc;
  $('add-sound').closest('.choice').hidden = !canHear;
  const listenText = (on) => {
    $('add-listen').querySelector('span').textContent = on ? 'Stop' : 'Listen to it';
    $('add-listen').querySelector('path').setAttribute('d', on ? 'M7 7h10v10H7z' : 'M8 5.5v13l11-6.5z');
  };
  const listen = () => hearMusic('add', hearIt, () => sound, () => listenText(false)).then((on) => listenText(on));
  $('add-sound').replaceChildren(...Object.entries(SOUNDS).map(([k, name]) => {
    const b = el('button', '', name);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', k === sound);
    b.onclick = () => {
      sound = k;
      for (const x of $('add-sound').children) x.setAttribute('aria-checked', x === b);
      if (preview?.id === 'add') { stopPreview(); listen(); } // hear the new sound at once
    };
    return b;
  }));
  listenText(false);
  $('add-listen').onclick = listen;
  $('add-form').onsubmit = (ev) => {
    ev.preventDefault();
    stopPreview();
    const title = $('add-name').value.trim(), composer = $('add-author').value.trim(), community = $('add-share').checked;
    if (!title) return toast('Give the music a name');
    busy($('add-go'), async () => {
      if (it) {
        await cloud.changeSong(it.id, { title, composer, community });
        note({ ...it, title, composer }, { title, composer, community, sound });
        shelf = null;
        $('add').close();
        toast('Saved');
      } else {
        const music = sc && { ...sc, title, composer, sound };
        const id = await cloud.addSong({ title, composer, score: music, data, community });
        if (music) await saveScore(music, id);
        if (data) await savePaper(id, data);
        updateProgress(id, { title, composer, mine: true, community, added: Date.now(), ...(data && { paper: true }), ...(!sc && { notes: false }) });
        shelf = null;
        $('add').close();
        if (data) await startReading(id).catch(() => toast('Musia couldn’t start reading the notes. Try “Read the notes again” under Edit.', 6000));
        toast(data ? `“${title}” is in your music. Musia is reading the notes, which takes a few minutes.` : community ? `“${title}” is in your music, and in Browse for everyone` : `“${title}” is in your music`, 5000);
      }
      openRow = null;
      mineView = 'uploads';
      openTab('mine');
    });
  };
  $('add-delete').onclick = () => {
    if (!confirm(`Delete “${it.title}”?${shared ? ' It is also taken out of the Community.' : ''} This can’t be undone.`)) return;
    busy($('add-delete'), async () => {
      await deleteUpload(it);
      $('add').close();
      showList();
    });
  };
  $('add').showModal();
}
$('add').addEventListener('close', () => { if (preview?.id === 'add') stopPreview(); });

// ---------- The Community ----------

function openReport(it) {
  $('complain-text').value = '';
  $('complain-form').onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter ?? $('complain-form').querySelector('button'), async () => {
      await cloud.report(it.id, $('complain-text').value.trim());
      $('complain').close();
      toast('Thank you. The report has been sent.');
    });
  };
  $('complain').showModal();
}
function removeShared(it, button) {
  if (!confirm(`Remove “${it.title}” for everyone?`)) return;
  busy(button, async () => { await cloud.removeSong(it.id); shelf = null; showList(); if ($('account').open) showReports(); toast('Removed'); });
}

/** Run something that takes a moment, with its button switched off. Returns false if it went wrong. */
async function busy(button, work, { quiet = false } = {}) {
  button.disabled = true;
  try { await work(); return true; } catch (e) { if (quiet) throw e; toast(e.message, 6000); return false; } finally { button.disabled = false; }
}

// ---------- Account ----------

$('account-open').onclick = () => {
  const u = cloud.user();
  $('account-who').textContent = `Signed in as ${u.email}.`;
  $('account-name').value = u.name;
  const waiting = pending();
  $('account-sync').textContent = waiting ? 'Some practice is waiting to be saved. It is sent as soon as this device is online.' : 'Everything is saved in your account, so it is there on any device you sign in on.';
  $('account-admin').hidden = !u.admin;
  if (u.admin) showReports();
  $('account').showModal();
};
$('account-name').onchange = (e) => {
  const name = e.target.value.trim();
  if (name) cloud.setName(name).then(() => toast('Name saved'), (err) => toast(err.message, 5000));
};
$('sign-out').onclick = () => busy($('sign-out'), async () => {
  if (pending()) await sync({ pull: false });
  if (pending() && !confirm('Some practice from this device hasn’t been saved yet, because it is offline. Sign out anyway and lose it?')) return;
  await cloud.signOut();
  await clearAll();
  $('account').close();
  showSignIn('in');
});
async function showReports() {
  const box = $('account-reports');
  box.replaceChildren(el('p', 'help', 'Loading…'));
  try {
    const list = await cloud.reports();
    box.replaceChildren(...(list.length ? list.map((x) => {
      const row = el('div', 'reported');
      row.append(el('b', '', x.title), el('p', 'help', `${x.by}: ${x.reason}`));
      const fine = el('button', 'quiet', 'It’s fine'), away = el('button', 'danger', 'Remove song');
      fine.onclick = () => busy(fine, async () => { await cloud.clearReport(x.id); row.remove(); });
      away.onclick = () => removeShared({ id: x.song, title: x.title }, away);
      const buttons = el('div', 'buttons');
      buttons.append(fine, away);
      row.append(buttons);
      return row;
    }) : [el('p', 'help', 'Nothing has been reported.')]));
  } catch (e) { box.replaceChildren(el('p', 'help', e.message)); }
}

// ---------- Songs from MuseScore ----------

// The player downloads the song with their own account. An iPhone can't hand a file
// straight to a web app, so Musia waits with the next step ready when they come back.
let wantedSong = ''; // the song that was searched for
function openFetch(wanted) {
  wantedSong = wanted;
  $('fetch-title').textContent = wanted ? `Get “${wanted}” from MuseScore` : 'Get a song from MuseScore';
  $('fetch-go').href = 'https://musescore.com/sheetmusic' + (wanted ? `?text=${encodeURIComponent(wanted)}` : '');
  showFetched(false);
  if (!$('fetch').open) $('fetch').showModal();
}
/** Once MuseScore has been opened, adding the file is the main thing to do. */
function showFetched(been) {
  $('fetch-go').className = been ? 'second' : 'main';
  $('fetch-add').className = been ? 'main' : 'second';
  $('fetch-go').textContent = been ? 'Open MuseScore again' : 'Open MuseScore';
}
$('fetch-go').onclick = () => {
  // iOS may close the app meanwhile, so remember what was going on
  settings.fetching = { wanted: wantedSong, t: Date.now() };
  saveSettings({ quiet: true });
  setTimeout(() => showFetched(true), 500);
};
$('fetch-add').onclick = () => $('file').click();
$('fetch').addEventListener('close', () => { delete settings.fetching; saveSettings({ quiet: true }); });

// ---------- PDF files ----------

/** Read the notes from a PDF. A scan has no notes to read, and is kept as it is. */
async function readPdf(name, data) {
  $('reading-text').textContent = name;
  $('reading-meter').style.transform = 'scaleX(0)';
  $('reading').showModal();
  try {
    const { openPdf } = await import('./pdf-shapes.js'), { readNotes } = await import('./pdf-notes.js');
    let pdf;
    try { pdf = await openPdf(data); } catch (e) {
      throw new Error(e.name === 'PasswordException' ? 'This PDF is locked with a password.' : navigator.onLine ? 'This PDF is damaged and can’t be opened.' : 'Go online once, so that Musia can get its PDF reader.');
    }
    const own = pdf.title.trim();
    const title = own.length > 2 && !/untitled|\.\w{3,4}$|microsoft|^score$|^\d+$/i.test(own) ? own : '';
    let found = null;
    try { found = await readNotes(pdf, (done) => ($('reading-meter').style.transform = `scaleX(${done})`)); } catch (e) { console.warn('Reading the PDF failed', e); }
    pdf.close();
    const score = found ? fromBars({ title, composer: '', tempo: found.tempo, notes: [], measures: [], paper: true }, found.bars) : null;
    return { score, data };
  } finally {
    $('reading').close();
  }
}
$('reading').addEventListener('cancel', (e) => e.preventDefault());

let pagesOf = null; // { id, box } whose pages are on the screen
async function showPages(box, id) {
  if (pagesOf?.id === id && pagesOf.box === box) return;
  pagesOf = { id, box };
  const mine = pagesOf;
  box.replaceChildren(el('p', 'note', 'Opening…'));
  box.scrollTop = 0;
  try {
    const data = await paperOf(id);
    if (!data) throw new Error('missing');
    const { openPdf } = await import('./pdf-shapes.js'), pdf = await openPdf(data);
    if (pagesOf !== mine) return pdf.close();
    box.replaceChildren();
    for (let n = 1; n <= pdf.pages && pagesOf === mine; n++) {
      const c = el('canvas');
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', `Page ${n} of ${pdf.pages}`);
      box.append(c);
      // Phones have little memory for pictures, so very long files get fewer dots
      await pdf.draw(n, c, Math.min(box.clientWidth || 800, 1100) * Math.min(pdf.pages > 12 ? 1.5 : 2, devicePixelRatio || 1));
    }
    pdf.close();
  } catch {
    if (pagesOf === mine) { box.replaceChildren(el('p', 'note', 'The PDF couldn’t be shown.')); pagesOf = null; }
  }
}
function dropPages() {
  pagesOf = null;
  $('paper').replaceChildren();
  $('reader-pages').replaceChildren();
}

function openReader(it) {
  $('library').hidden = true;
  $('stats').hidden = true;
  $('reader').hidden = false;
  $('reader-title').textContent = it.title;
  note(it, { last: Date.now(), paper: true, notes: false });
  showPages($('reader-pages'), it.id);
  $('reader-back').onclick = () => { $('reader').hidden = true; dropPages(); if (statsOf) openStats(statsOf); else showLibrary(); };
}

// ---------- Chords by listening ----------

const LONGEST = 8 * 60; // seconds
let hearing = null; // the Recording while the app is listening
let hearRun = 0; // goes up whenever the dialog closes, so that late results are dropped

function showHear(title, text, { live = false, name = false, go = '', file = false } = {}) {
  $('hear-title').textContent = title;
  $('hear-text').textContent = text;
  $('hear-live').hidden = !live;
  $('hear-name').hidden = !name;
  $('hear-go').hidden = !go;
  $('hear-go').textContent = go;
  $('hear-file').hidden = !file;
}
function openHear(wanted = '', problem = '') {
  wantedSong = wanted;
  hearing = null;
  showHear(wanted ? `Listen to “${wanted}”` : 'Listen to a song', problem || 'Play the song on a speaker near the phone, from another device if you can. Musia listens, works out the chords and makes a practice from them. The melody isn’t included, and some chords may be wrong.', { go: 'Start listening', file: true });
  $('hear-go').onclick = startHearing;
  if (!$('hear').open) $('hear').showModal();
}

async function startHearing() {
  const run = hearRun;
  $('hear-go').disabled = true;
  try {
    await mic.start(currentSound());
    if (run !== hearRun) mic.stop();
    else if (mic.on) {
      hearing = mic.teacher = new Recording(mic.ctx.sampleRate);
      keepAwake(true);
      showHear('Listening', 'Let the song play. A whole song is best, but a verse and a chorus are enough.', { live: true, go: 'Done' });
      $('hear-go').onclick = () => {
        const rec = hearing;
        hearing = null;
        mic.stop();
        keepAwake(false);
        workOut(rec);
      };
    }
  } catch (e) {
    openHear(wantedSong, micProblem(e));
  }
  $('hear-go').disabled = false;
}

$('hear-file').onclick = () => $('sound-file').click();
$('sound-file').onchange = async (e) => {
  const [file] = e.target.files, run = hearRun;
  e.target.value = '';
  if (!file) return;
  showHear('Opening the recording', 'One moment.');
  let rec;
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    const sound = await ctx.decodeAudioData(await file.arrayBuffer());
    rec = new Recording(sound.sampleRate);
    const sides = Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i));
    const end = Math.min(sound.length, LONGEST * sound.sampleRate), part = 16384;
    for (let p = 0; p < end; p += part) {
      const mono = new Float32Array(Math.min(part, end - p));
      for (const side of sides) for (let i = 0; i < mono.length; i++) mono[i] += side[p + i] / sides.length;
      rec.process(mono);
    }
    wantedSong ||= file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
  } catch {
    rec = null;
  }
  ctx.close();
  if (run !== hearRun) return;
  if (rec) workOut(rec);
  else openHear(wantedSong, 'That file couldn’t be opened. Use a sound recording such as MP3 or M4A. Songs from streaming apps are locked, so let Musia listen to those instead.');
};

async function workOut(rec) {
  const run = hearRun;
  showHear('Working out the chords', 'This takes a few seconds.');
  await new Promise((r) => setTimeout(r, 50)); // let the screen change first
  let found = null;
  if (rec.seconds > 12) found = await findChords(rec.samples(), rec.sr, (done) => { if (run === hearRun) $('hear-text').textContent = `This takes a few seconds. ${Math.round(done * 100)}%`; });
  if (run !== hearRun) return;
  const kinds = new Map();
  for (const c of found?.chords ?? []) if (c < CHORDS.length) kinds.set(c, (kinds.get(c) ?? 0) + 1);
  const score = kinds.size > 1 ? chordScore(found, '') : null;
  if (!score) return openHear(wantedSong, rec.seconds > 12 ? 'Musia didn’t hear enough music. Turn the song up, or put the phone closer to the speaker.' : 'That was too short. Let the song play for at least half a minute.');
  const common = [...new Map(score.chords.map((c) => [c.name, score.chords.filter((d) => d.name === c.name).length]))].sort((a, b) => b[1] - a[1]).slice(0, 5).map((c) => c[0]);
  showHear('Here are the chords', `${score.measures.length} bars at ${found.bpm} beats a minute. Mostly ${common.slice(0, -1).join(', ')} and ${common.at(-1)}.${found.sure < 0.7 ? ' This song was hard to follow, so expect mistakes.' : ''}`, { name: true, go: 'Save and play' });
  $('song-name').value = wantedSong;
  $('hear-go').onclick = async () => {
    score.title = $('song-name').value.trim() || 'Chords by ear';
    let id;
    try {
      id = await cloud.addSong({ title: score.title, score });
      await saveScore(score, id);
      updateProgress(id, { title: score.title, composer: '', mine: true, added: Date.now() });
    } catch (e) { return toast(e.message, 5000); }
    $('hear').close();
    openSong({ id, title: score.title, composer: '', kind: 'song', mine: true });
  };
}
$('hear').addEventListener('close', () => {
  hearRun++;
  if (!hearing) return;
  hearing = null;
  mic.stop();
  keepAwake(false);
});

const HANDS = { L: 'Left hand', RL: 'Both hands', R: 'Right hand' };

/** Where to carry on: 0 when the last run was finished. */
const resumeBar = (it, sc) => (it.random ? 0 : Math.min(progressFor(it.id).bar ?? 0, sc.measures.length - 1));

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

const choice = (name) => document.querySelector(`[data-opt=${name}]`).children;
function showChoices() {
  for (const b of choice('hands')) {
    b.setAttribute('aria-pressed', b.dataset.v === opts.hands);
    b.disabled = !opts.both && b.dataset.v !== opts.hands;
  }
  for (const b of choice('part')) {
    b.setAttribute('aria-pressed', b.dataset.v === opts.part);
    // Looks switched off, but can be tapped to find out why
    b.setAttribute('aria-disabled', b.dataset.v === 'chords' && !chosenNotes(score, opts.hands, 'chords').length);
  }
  $('speed-now').textContent = `${Math.round(opts.speed * 100)}%`;
}
for (const name of ['hands', 'part']) for (const b of choice(name)) b.onclick = () => {
  if (opts[name] === b.dataset.v) return;
  if (b.getAttribute('aria-disabled') === 'true') return toast(`There are no chords in ${opts.hands === 'RL' ? 'this piece' : `the ${HANDS[opts.hands].toLowerCase()} here`}, only one note at a time`);
  opts[name] = b.dataset.v;
  if (!chosenNotes(score, opts.hands, opts.part).length) opts.part = 'all';
  updateProgress(item.id, { hands: opts.hands, part: opts.part });
  keepGoing();
};

// ---------- Practice ----------

const synth = new Synth();
const mic = new Mic({
  before: () => { stopPreview(); return synth.close(); },
  onNotes: (notes) => {
    for (const n of notes) {
      if ($('mic').open) showHeard(n.midi);
      else play(n.midi, true);
    }
  },
  onLost: () => { if (mode === 'practise') pause('The microphone was interrupted. Tap Continue to go on.'); },
});

// A keyboard on a USB cable tells us exactly which keys are pressed, so no microphone is needed
const cable = new Cable({
  onNote: (midi) => {
    if ($('mic').open) showHeard(midi);
    else if (mode === 'practise') { play(midi, false); redraw(); }
  },
  onChange: () => {
    showCable();
    if (cable.on) { if (mode === 'practise' && mic.on) { mic.stop(); sayState(); updateControls(); } } else if (mode === 'practise' && !mic.on) pause('The keyboard was unplugged. Tap Continue to go on.');
  },
});
function showCable() {
  for (const box of document.querySelectorAll('.cable')) {
    box.hidden = !Cable.supported || (box.closest('dialog').id === 'teach' && !!lesson);
    box.querySelector('.cable-text').textContent = cable.on ? `Connected by cable: ${cable.name}. Musia gets every key exactly, so you don’t need to tune it.`
      : cable.asked ? 'No keyboard found. Switch it on and use its almost square USB port, the one for computers. The flat port is for memory sticks. The keyboard appears here by itself.' : 'On a computer you can also plug the keyboard in with a USB cable. Then Musia doesn’t need to listen.';
    box.querySelector('.cable-go').hidden = cable.on || cable.asked;
  }
}
for (const b of document.querySelectorAll('.cable-go')) b.onclick = async () => {
  if (!await cable.connect()) toast('The browser didn’t allow it. Allow MIDI devices for this page in the browser’s settings, then try again.', 6000);
  showCable();
};

let item, score, session, opts;
let chosen = new Set(); // the notes being practised
let visit; // this sitting, for the statistics
let mode = 'idle'; // idle | practise | listen
let clock = 0, wakeUntil = 0, lastPos = null, lastHit = 0, unsaved = 0;
let screenLock = null;

const sheet = new SheetView($('sheet'));
const bars = new FallingView($('bars'), {
  onKey: async (midi) => {
    redraw();
    if (mode === 'listen') return;
    play(midi, false);
    // With the mic open, our own sound would be heard as playing
    if (!mic.on) { await synth.start(); synth.use(soundFor(item.id, score)); synth.play(midi, 1.2); }
  },
  onKeyUp: () => redraw(),
});

const redraw = () => (wakeUntil = clock + 1.4);

// ---------- Looking around in the music ----------

// Dragging shows another part of the music for a while. Press and hold sets the place to
// carry on from; otherwise the view goes back to where the player was.
let look = null; // the point being shown, or null when the view follows the player
let goingBack = false, backTimer, lookFrom, panFrom;
const looking = () => look !== null || sheet.pan !== 0;

function startLook() {
  clearTimeout(backTimer);
  goingBack = false;
  lookFrom = look ?? session.pos;
  panFrom = sheet.pan;
  say('Press and hold a note to carry on from there');
}
function lookAt(tick) {
  look = Math.max(0, Math.min(score.end, tick));
  redraw();
}
function endLook() {
  clearTimeout(backTimer);
  if (looking()) backTimer = setTimeout(() => { goingBack = true; redraw(); }, 2000);
}
function stopLook() {
  clearTimeout(backTimer);
  for (const s of scrollers) s.stop();
  $('holding').hidden = true;
  look = null;
  sheet.pan = 0;
  goingBack = false;
}
/** One frame of gliding back to the player's place. */
function glideBack(dt) {
  const near = Math.exp(-dt * 9);
  if (look !== null) look = session.pos + (look - session.pos) * near;
  sheet.pan *= near;
  if ((look === null || Math.abs(look - session.pos) < 1) && Math.abs(sheet.pan) < 1) { stopLook(); sayState(); }
  redraw();
}
function carryOnFrom(tick) {
  if (tick === null) return endLook();
  const bar = measureAt(score, Math.max(0, Math.min(tick, score.end - 1)));
  if (bar < opts.from || bar > opts.to) { endLook(); return toast(`Bar ${bar + 1} is outside the section you chose`); }
  if (session.done) newSession();
  const to = session.seek(tick);
  if (mode === 'listen') { synth.silence(); session.pos = session.step.tick; heardTo = session.pos - 0.001; }
  stopLook();
  toast(`Carrying on from bar ${to + 1}`);
  updateControls();
  sayState();
  redraw();
}

const gestures = (canvas, more) => new Scroller(canvas, {
  onStart: startLook,
  onEnd: endLook,
  onPress: (x, y) => {
    clearTimeout(backTimer);
    goingBack = false;
    const a = canvas.getBoundingClientRect(), b = $('stage').getBoundingClientRect();
    Object.assign($('holding').style, { left: `${a.left - b.left + x}px`, top: `${a.top - b.top + y}px` });
    $('holding').hidden = false;
  },
  onRelease: () => ($('holding').hidden = true),
  ...more,
});
const scrollers = [
  gestures($('bars'), {
    allow: (x, y) => !!session && !bars.onKeys(y),
    vertical: () => true,
    onMove: (px) => lookAt(lookFrom + px / bars.scale),
    onTap: (x, y) => openFinger(bars.noteAt(x, y, look ?? session.pos)),
    onHold: (x, y) => carryOnFrom(bars.tickAt(y, look ?? session.pos)),
  }),
  gestures($('sheet'), {
    allow: () => !!session,
    vertical: () => sheet.mode !== 'line',
    onMove: (px) => {
      if (sheet.mode === 'line') lookAt(sheet.shifted(lookFrom, -px));
      else { sheet.scrollTo(panFrom - px); redraw(); }
    },
    onTap: (x, y) => openFinger(sheet.noteAt(x, y)),
    onHold: (x, y) => carryOnFrom(sheet.tickAt(x, y)),
  }),
];

/** Choose another finger for a note. Not while playing, when a stray touch would only disturb. */
function openFinger(n) {
  if (!n || mode !== 'idle' || !settings.fingers || settings.names || !chosen.has(n)) return;
  const own = progressFor(item.id).fingers ?? {}, key = noteKey(n);
  $('finger-title').textContent = `${midiName(n.midi, keyNow())}, ${HANDS[n.hand].toLowerCase()}`;
  const choose = (f) => {
    const next = { ...own };
    if (f) next[key] = f; else delete next[key];
    updateProgress(item.id, { fingers: next });
    $('finger').close();
    fingerNotes();
    if (f && n.finger !== f) toast('That finger can’t reach together with the others, so Musia kept another one');
  };
  const names = ['thumb', 'index', 'middle', 'ring', 'little'];
  // In the order in which the fingers lie on the keys
  $('finger-choice').replaceChildren(...(n.hand === 'L' ? [5, 4, 3, 2, 1] : [1, 2, 3, 4, 5]).map((f) => {
    const b = el('button', '', '');
    b.append(el('b', '', f), el('small', '', names[f - 1]));
    b.setAttribute('aria-pressed', f === n.finger);
    b.onclick = () => choose(f);
    return b;
  }));
  $('finger-auto').hidden = !own[key];
  $('finger-auto').onclick = () => choose(0);
  $('finger').showModal();
}

/** A copy whose notes we may put fingers on, without changing the stored song. given is the finger that was printed. */
const withOwnNotes = (sc) => ({ ...sc, notes: sc.notes.map((n) => ({ ...n, given: n.finger })) });
const noteKey = (n) => `${n.hand}${n.start}:${n.midi}`;
/** Work out the fingers for the notes being practised. The player's own choices come first, then printed ones. */
function fingerNotes() {
  const mine = progressFor(item.id).fingers ?? {};
  for (const n of score.notes) { n.want = mine[noteKey(n)] ?? n.given; n.finger = undefined; }
  setFingers([...chosen], { size: settings.size, bpm: score.tempo * opts.speed });
  sheet.layout = null;
  redraw();
}

async function openPiece(it, { sc = it.load(), fromStart = false } = {}) {
  await document.fonts.load('20px Bravura').catch(() => {});
  item = it;
  score = withOwnNotes(sc);
  opts = { ...startingOptions(it, sc), speed: progressFor(it.id).speed ?? 1, from: 0, to: sc.measures.length - 1, loop: false };
  mode = 'idle';
  $('library').hidden = true;
  $('practice').hidden = false;
  $('title').textContent = it.title;
  sheet.setScore(score);
  newSession();
  const bar = fromStart ? 0 : resumeBar(it, sc);
  if (bar) session.seekBar(bar);
  for (const b of viewButtons) if (b.dataset.v === 'paper') b.hidden = !it.paper;
  document.querySelector('.switches').classList.toggle('more', !!it.paper);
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
  visit = newVisit();
  stopLook();
  const notes = chosenNotes(score, opts.hands, opts.part);
  chosen = new Set(notes);
  bars.setScore(score, notes);
  fingerNotes();
  s.addEventListener('step', expectNext);
  s.addEventListener('hit', (e) => { lastHit = clock; if (looking()) stopLook(); bars.flash(e.detail.midi, 'right', clock); redraw(); });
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
  if (mode === 'practise') sayState();
}

/** The line under the music, when there is nothing special to say. */
function sayState() {
  say(mode === 'listen' ? 'Playing it for you' : mode !== 'practise' ? '' : cable.on ? `Play on your ${cable.name}` : mic.on ? 'Listening' : 'Tap the keys on the screen');
}

function play(midi, fromMic) {
  if (mode !== 'practise') return;
  session.noteOn(midi, { mic: fromMic });
}

function say(text) { $('status-text').textContent = text; }

async function startPractice() {
  stopListening();
  stopLook();
  if (session.done) { newSession(); }
  $('start').disabled = true;
  try {
    if (!cable.on) await mic.start(currentSound());
  } catch (e) {
    const blocked = e.name === 'NotAllowedError';
    toast(blocked
      ? 'The microphone is blocked. Tap the keys on the screen for now, or allow the microphone in the settings of your phone or browser.'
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
  const p = progressFor(item.id);
  visit.seconds += unsaved;
  updateProgress(item.id, { last: Date.now(), bar: session.done ? 0 : session.bar, seconds: (p.seconds ?? 0) + unsaved });
  unsaved = 0;
  // A few notes say little about accuracy
  const r = session.passed >= 4 ? session.result : null;
  Object.assign(visit, { hands: opts.hands, part: opts.part, done: session.done, acc: r?.accuracy ?? null, acc_l: r?.left ?? null, acc_r: r?.right ?? null });
  if (visit.seconds >= 1 || r) saveSitting({ ...visit, seconds: Math.round(visit.seconds) });
}
/** Each run through the music is a sitting of its own, with its own choices and accuracy. */
const newVisit = () => ({ id: crypto.randomUUID(), song: item.id, at: Date.now(), seconds: 0, hands: opts.hands, part: opts.part, acc: null, acc_l: null, acc_r: null, done: false });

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
  if (session.skipped > 1 && mic.used && !settings.sound) $('finish-note').append(' If Musia didn’t hear notes you played, tune it to your piano under My keyboard.');
  const drill = $('drill');
  drill.hidden = !t.length || score.measures.length < 4;
  if (t.length) {
    // The worst bar plus a lead-in from the bar before it
    const to = t[0], from = Math.max(0, to - 1);
    drill.textContent = from === to ? `Repeat bar ${to + 1}` : `Repeat bars ${from + 1}–${to + 1}`;
    drill.onclick = () => { $('finish').close(); Object.assign(opts, { from, to, loop: true }); newSession(); startPractice(); toast('Open the options at the top right when you want the whole piece again', 4500); };
  }
  $('again').className = drill.hidden ? 'main' : 'quiet';
  $('finish').showModal();
}
$('again').onclick = () => {
  $('finish').close();
  if (item.random) { score = withOwnNotes(item.load()); sheet.setScore(score); }
  newSession();
  startPractice();
};
$('leave').onclick = () => { $('finish').close(); leave(); };

function leave() {
  pause();
  dropPages();
  $('practice').hidden = true;
  if (statsOf) openStats(statsOf);
  else showLibrary();
}

// Listening to the app play it
let heardTo = 0;
async function listen() {
  if (mode === 'listen') { stopListening(); say(''); updateControls(); return; }
  if (mode === 'practise') pause();
  if (session.done) newSession();
  await synth.start();
  synth.use(soundFor(item.id, score));
  if (!synth.samples.size) { say('Getting the piano sound…'); await synth.load(); }
  if (mode !== 'idle' || $('practice').hidden) return;
  mode = 'listen';
  session.pos = session.step.tick;
  heardTo = session.pos - 0.001;
  keepAwake(true);
  sayState();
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
  if (hearing) $('hear').close();
});

// ---------- Controls ----------

function updateControls() {
  $('start').textContent = mode === 'practise' ? 'Pause' : session.index > 0 && !session.done ? 'Continue' : 'Start';
  $('listen').textContent = mode === 'listen' ? 'Stop' : 'Listen';
  $('skip').disabled = mode !== 'practise';
  $('status').classList.toggle('live', mode === 'practise' && mic.on);
  showChoices();
}

const viewButtons = document.querySelectorAll('[data-opt=view] button');
function setView(v) {
  if (looking()) { stopLook(); sayState(); }
  // The PDF is only for a look: the next song opens in the usual view
  if (v === 'paper') showPages($('paper'), item.id);
  else { settings.view = v; saveSettings(); }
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

// With a mouse or touchpad, scrolling looks around in the music
for (const [canvas, at] of [[$('bars'), (d) => lookAt(lookFrom - d / bars.scale)], [$('sheet'), (d) => (sheet.mode === 'line' ? lookAt(sheet.shifted(lookFrom, d)) : (sheet.scrollTo(panFrom + d), redraw()))]]) {
  canvas.addEventListener('wheel', (e) => {
    if (!session || e.ctrlKey) return;
    e.preventDefault();
    startLook();
    at((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode ? 30 : 1));
    endLook();
  }, { passive: false });
}
// The space bar starts and pauses
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || $('practice').hidden || $('start').disabled || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  document.activeElement?.blur();
  $('start').click();
});

$('back').onclick = leave;
$('start').onclick = () => (mode === 'practise' ? pause() : startPractice());
$('listen').onclick = listen;
$('skip').onclick = () => { session.skip(); redraw(); };
for (const b of viewButtons) b.onclick = () => setView(b.dataset.v);

/** Apply changed options without losing the place in the piece. */
function keepGoing() {
  const bar = Math.min(Math.max(session.bar, opts.from), opts.to);
  const was = mode === 'practise';
  savePractice();
  stopListening();
  newSession();
  if (bar > opts.from) session.seekBar(bar);
  if (was) { session.playing = true; expectNext(); } else sayState();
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
  $('hand-size').value = settings.size;
  showFingerOptions();
  $('piano-row').hidden = !settings.sounds.length;
  $('piano').replaceChildren(...pianos().map((p) => new Option(p.name, p.id)));
  $('piano').value = settings.sound;
  $('part-select').value = opts.part;
  $('sound-select').replaceChildren(...Object.entries(SOUNDS).map(([k, name]) => new Option(name, k)));
  $('sound-select').value = soundFor(item.id, score);
  $('options').showModal();
  $('options').scrollTop = 0;
};
$('piano').onchange = (e) => { settings.sound = e.target.value; saveSettings(); };
$('restart').onclick = () => {
  $('options').close();
  newSession();
  sayState();
};
$('sound-select').onchange = (e) => {
  updateProgress(item.id, { sound: e.target.value });
  synth.start().then(() => { synth.use(e.target.value); synth.play(60, 0.8); synth.play(64, 0.8, 0.15); synth.play(67, 1.2, 0.3); });
};
$('part-select').onchange = (e) => {
  if (e.target.value === 'chords' && !chosenNotes(score, opts.hands, 'chords').length) { e.target.value = opts.part; return toast('There are no chords here, only one note at a time'); }
  opts.part = e.target.value;
  updateProgress(item.id, { part: opts.part });
  keepGoing();
};
$('speed').oninput = (e) => {
  opts.speed = e.target.value / 100;
  session.speed = opts.speed;
  $('speed-out').textContent = $('speed-now').textContent = e.target.value + '%';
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
function showFingerOptions() {
  for (const id of ['size-row', 'finger-help']) $(id).hidden = !settings.fingers;
  $('finger-help').textContent = settings.names ? 'Note names are shown instead. Switch them off to see the fingers.' : '1 is the thumb and 5 the little finger. To change a number, pause and tap the note.';
  $('finger-reset').hidden = !settings.fingers || !item || !Object.keys(progressFor(item.id).fingers ?? {}).length;
}
$('hand-size').onchange = (e) => { settings.size = e.target.value; saveSettings(); fingerNotes(); };
$('finger-reset').onclick = () => { updateProgress(item.id, { fingers: {} }); fingerNotes(); showFingerOptions(); };
function applyLabels() {
  for (const v of [sheet, bars]) v.options = { names: settings.names, fingers: settings.fingers };
  showFingerOptions();
  sheet.layout = null;
  redraw();
}
$('names').onchange = $('fingers').onchange = labels;
// ---------- My keyboard ----------

function showHeard(midi) { $('mic-note').textContent = midiName(midi); }

const micProblem = (e) => (e.name === 'NotAllowedError'
  ? 'The microphone is blocked. Allow it for this app in the settings of your phone or browser, then try again.'
  : `Couldn’t start the microphone. ${e.message}`);

const pianos = () => [{ id: '', name: 'Any piano (not tuned)' }, ...settings.sounds];

function showSounds() {
  $('sounds').replaceChildren(...pianos().map(({ id, name }) => {
    const b = el('button', 'sound', name);
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', id === settings.sound);
    b.onclick = () => { settings.sound = id; saveSettings(); showSounds(); useSound(); };
    return b;
  }));
  showCable();
  $('sens').value = currentSound().sensitivity;
  $('retune').hidden = $('sound-remove').hidden = !settings.sound;
}
function useSound() {
  mic.detector?.setInstrument(currentSound());
  mic.detector?.setSensitivity(currentSound().sensitivity);
}

async function openKeyboard() {
  $('mic-note').textContent = '–';
  $('mic-help').textContent = '';
  showSounds();
  $('mic').showModal();
  $('mic').scrollTop = 0;
  try {
    if (cable.on) return;
    await mic.start(currentSound());
    mic.expect([]);
  } catch (e) {
    $('mic-help').textContent = micProblem(e);
  }
}
$('mic-open').onclick = () => (settings.sounds.length || cable.on ? openKeyboard() : openLesson());
$('mic').addEventListener('close', () => mic.stop());
$('sens').oninput = (e) => { currentSound().sensitivity = +e.target.value; saveSettings(); mic.detector?.setSensitivity(+e.target.value); };
$('sound-remove').onclick = () => {
  if (!confirm(`Delete “${currentSound().name}”? You would have to tune it again.`)) return;
  settings.sounds = settings.sounds.filter((s) => s.id !== settings.sound);
  settings.sound = '';
  saveSettings();
  showSounds();
  useSound();
};

// ---------- Tuning to a piano ----------

let lesson = null; // the Teacher while a tuning is running
let retuning = null; // the piano being tuned again, if any
function openLesson(piano = null) {
  retuning = piano;
  lesson = null;
  if ($('mic').open) $('mic').close();
  showLesson();
  $('teach').showModal();
}
$('teach-open').onclick = () => openLesson();
$('retune').onclick = () => openLesson(currentSound());
$('teach').addEventListener('close', () => {
  lesson = null;
  if (!$('mic').open) mic.stop(); // after saving, My keyboard is already listening again
});

const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
const count = (n, word) => `${['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'][n] ?? n} ${word}${n === 1 ? '' : 's'}`;

/** How to find the keys, for someone who doesn't know their names. */
function directions({ midis, from, soft, back, anchor }) {
  if (anchor) return ['Back to the middle', 'Play the key you started with again: find the two black keys closest to the middle of your keyboard, and press the white key just to the left of them.'];
  if (soft) return ['Now very softly', 'Play the blue key in the middle again, as softly as you ever would.'];
  if (midis.length > 3 && Math.max(...midis) - Math.min(...midis) <= 12) return ['Four keys at once', 'Press the four blue keys together and hold them. Use both hands if that is easier.'];
  if (midis.length > 3) return ['Both hands together', 'Left hand: the blue key on the left. Right hand: the three on the right. Press all four at once and hold them.'];
  if (midis.length > 1) return ['Three keys at once', 'Press the three blue keys together and hold them.'];
  if (from === undefined) return ['Start in the middle', 'Find the two black keys closest to the middle of your keyboard. Press the white key just to the left of them, and hold it for a second.'];
  let steps = 0;
  for (let m = Math.min(from, midis[0]); m < Math.max(from, midis[0]); m++) if (!isBlack(m)) steps++;
  return [back ? 'Back to the middle' : 'Play the blue key', `${back ? 'The green key is the one you started with. From there' : 'From the green key'}, go ${count(steps, 'white key')} to the ${midis[0] > from ? 'right' : 'left'}. Hold it for a second.`];
}
function whatWentWrong({ problem, by }, asked, anchor = false) {
  if (problem === 'faint') return 'Musia hasn’t heard a key yet. Play it a little firmer and hold it, or put the phone closer to the keyboard’s speakers. The bar under the keys should jump when you play.';
  if (problem === 'chord') return 'Musia didn’t hear all of them. Press the blue keys at the same time, and a little firmer.';
  if (problem === 'unclear' || !by) return 'That wasn’t clear. Play only the blue key, and hold it for a second.';
  const side = by > 0 ? 'right' : 'left', heard = ` (Musia heard ${midiName(asked + by)}.)`;
  if (anchor) return `That was the same kind of key, but ${Math.abs(by) / 12 === 1 ? 'one' : 'two'} further to the ${side}. Go back to the middle of the keyboard: the white key just left of the two black keys nearest the middle.${heard}`;
  if (Math.abs(by) === 12) return `Nearly: that was the same kind of key, but too far to the ${side}. Try the next one like it to the ${by > 0 ? 'left' : 'right'}.${heard}`;
  return `That was too far to the ${side}. Look at the picture and try the blue key.${heard}`;
}

function showLesson(problem = '') {
  const state = lesson?.state ?? 'intro';
  const playing = ['play', 'hold', 'release'].includes(state);
  const learned = state === 'done' ? lesson.result() : null;
  showCable();
  $('teach-lesson').hidden = !playing;
  $('teach-skip').hidden = state !== 'play';
  $('teach-name').hidden = !learned;
  $('teach-go').hidden = playing || state === 'quiet';
  const put = (title, text) => { $('teach-title').textContent = title; $('teach-text').textContent = text; };
  if (state === 'intro') {
    put('Tune Musia to your keyboard', problem || 'Musia shows you which keys to press and learns how your piano sounds. You don’t need to know any notes. It takes about two minutes. Do it in a quiet room, with the phone where it usually stands when you play. Later, while you practise, Musia adapts to the noise around you by itself.');
    $('teach-go').textContent = problem ? 'Try again' : 'Let’s go';
    $('teach-go').onclick = beginLesson;
  } else if (state === 'quiet') {
    put('Quiet for a moment', 'Musia is listening to the room. Don’t play yet.');
  } else if (playing) {
    const { task } = lesson, [title, text] = directions(task);
    if (state === 'hold') put('Listening', 'Keep holding.');
    else if (state === 'release') put(lesson.problem ? 'Not quite' : 'Got it', 'Let go.');
    else put(lesson.problem ? 'Try once more' : title, lesson.problem ? whatWentWrong(lesson.problem, task.midis[0], task.anchor) : text);
    $('teach-skip').textContent = task.midis.length > 1 || task.soft || task.anchor ? 'Skip this' : 'My keyboard doesn’t have this key';
    $('teach-steps').replaceChildren(...LESSON.map((_, i) => el('i', i < lesson.index || (i === lesson.index && state === 'release' && !lesson.problem) ? 'done' : i === lesson.index ? 'now' : '')));
    $('teach-steps').setAttribute('aria-label', `Step ${lesson.index + 1} of ${LESSON.length}`);
    $('teach-keys').setAttribute('aria-label', `Keyboard with ${task.midis.map((m) => midiName(m)).join(', ')} marked`);
    drawKeys(task, state === 'release' && !lesson.problem);
  } else if (learned) {
    const check = lesson.check(learned);
    const how = !check.total ? '' : check.heard === check.total ? `Musia played back all ${check.total} of your test sounds and heard every one. `
      : check.heard >= check.total * 0.8 ? `Musia played back your ${check.total} test sounds and heard ${check.heard}. That is good enough to practise. `
      : `Musia played back your ${check.total} test sounds and heard only ${check.heard}. Try again with the phone closer to the speakers, or with less reverb on the keyboard. `;
    put('Your piano is tuned', `${how}Give it a name. If your keyboard has several piano sounds, you can tune each one and switch between them under My keyboard.`);
    $('sound-name').value = retuning?.name ?? (settings.sounds.length ? `Piano ${settings.sounds.length + 1}` : 'My piano');
    $('teach-go').textContent = 'Save';
    $('teach-go').onclick = () => {
      const name = $('sound-name').value.trim() || 'My piano';
      const old = retuning && settings.sounds.find((s) => s.id === retuning.id);
      const id = old?.id ?? 's' + Date.now().toString(36);
      learned.made = { ...learned.made, device: navigator.userAgent, check: `${check.heard}/${check.total}` };
      if (old) Object.assign(old, { name, ...learned });
      else settings.sounds.push({ id, name, ...learned });
      settings.sound = id;
      saveSettings();
      mic.stop();
      $('teach').close();
      openKeyboard();
    };
  } else {
    put('That wasn’t enough notes', 'Musia needs at least four single notes to learn how a piano sounds.');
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

/** The part of the keyboard the player needs: blue keys to press, green where they come from. */
function drawKeys({ midis, from }, right) {
  const c = $('teach-keys'), dpr = Math.min(3, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight;
  c.width = w * dpr;
  c.height = h * dpr;
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  const all = from === undefined ? midis : [...midis, from];
  // Whole groups of keys on both sides, so that the pattern of black keys can be recognised
  let lo = Math.min(...all) - 5, hi = Math.max(...all) + 5;
  while (lo % 12 !== 0 && lo % 12 !== 5) lo--;
  while (hi % 12 !== 4 && hi % 12 !== 11) hi++;
  const whites = [];
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
  const kw = w / whites.length;
  const colour = (m) => (midis.includes(m) ? (right ? theme.right : theme.hand.R.main) : m === from ? theme.right : theme.whiteKey);
  whites.forEach((m, i) => {
    g.fillStyle = colour(m);
    g.beginPath();
    g.roundRect(i * kw + 1, 0, kw - 2, h, [0, 0, 5, 5]);
    g.fill();
    if (midis.includes(m)) {
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc((i + 0.5) * kw, h - kw * 0.62, Math.min(11, kw * 0.3), 0, 7);
      g.fill();
    }
  });
  whites.forEach((m, i) => {
    if (!isBlack(m + 1) || m + 1 > hi) return;
    g.fillStyle = theme.blackKey;
    g.beginPath();
    g.roundRect((i + 1) * kw - kw * 0.31, 0, kw * 0.62, h * 0.6, [0, 0, 4, 4]);
    g.fill();
  });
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
  if (hearing) {
    $('hear-meter').style.transform = `scaleX(${mic.level})`;
    const s = Math.floor(hearing.seconds), time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if ($('hear-time').textContent !== time) $('hear-time').textContent = time;
    if (s >= LONGEST) $('hear-go').click();
  }
  if (!$('practice').hidden && session) {
    if (mode === 'listen') tickListen(dt);
    else session.tick(dt);
    if (mode === 'practise') {
      if (clock - lastHit < 60) unsaved += dt; // a forgotten phone isn't practice
      $('meter').style.backgroundSize = `${mic.level * 100}% 100%`;
    }
    if (goingBack) glideBack(dt);
    if (session.pos !== lastPos || clock < wakeUntil) {
      if (session.pos !== lastPos) redraw();
      lastPos = session.pos;
      drawViews();
    }
  }
  requestAnimationFrame(frame);
}

/** The name of the chord, for songs learned by listening. */
function chordAt(tick) {
  const c = score.chords?.findLast((x) => x.tick <= tick + 1);
  return c ? `, ${c.name}` : '';
}

function drawViews() {
  const listening = mode === 'listen';
  const bar = look !== null ? measureAt(score, Math.min(look, score.end - 1)) : listening ? measureAt(score, session.pos) : session.bar;
  const part = opts.from > 0 || opts.to < score.measures.length - 1;
  const where = `Bar ${bar + 1} of ${score.measures.length}` + (part ? `, ${opts.loop ? 'repeating' : 'section'} ${opts.from + 1}–${opts.to + 1}` : '') + chordAt(look ?? (listening ? session.pos : session.step?.tick ?? 0));
  if ($('where').textContent !== where) $('where').textContent = where;
  if (settings.view !== 'bars') {
    const range = part ? [opts.from, opts.to] : null;
    // The sheet cursor sits on the note to play; only the bars glide up to it
    const pos = listening ? session.pos : session.step?.tick ?? session.steps.at(-1).tick;
    sheet.draw({ pos, look, colour: sheetColour, range }, theme);
  }
  if (settings.view !== 'sheet') {
    const next = listening
      ? [...chosen].filter((n) => n.start <= session.pos && n.start + n.dur * 0.95 > session.pos)
      : session.step?.notes ?? [];
    bars.draw({ pos: look ?? session.pos, now: clock, next, heard: listening ? null : session.heard }, theme);
  }
}

// ---------- Start-up ----------

dark.addEventListener('change', () => { readTheme(); if (!$('library').hidden) showList({ keepOpen: true }); else redraw(); });

const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
$('install-hide').onclick = () => { settings.hideInstall = true; saveSettings(); $('install').hidden = true; };

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

$('names').checked = settings.names;
$('fingers').checked = settings.fingers;
applyLabels();
setView(settings.view);
start();
cable.reconnect();

async function start() {
  try {
    const link = await cloud.fromLink();
    if (link === 'recovery') return showSignIn('newpass');
    if (link) return enter('Your email address is confirmed. Welcome to Musia');
  } catch (e) { return showSignIn('in', e.message); }
  if (cloud.user()) enter();
  else showSignIn('in');
}
// The app was closed while the player was getting a song from MuseScore
if (settings.fetching && FEATURES.musescore) {
  const { wanted, t } = settings.fetching;
  if (Date.now() - t < 36e5) { openTab('mine'); openFetch(wanted); showFetched(true); } else delete settings.fetching;
}
requestAnimationFrame(frame);
