// Screens and controls. The music logic lives in engine.js, listening in audio.js/detector.js.
import { library, LEVELS } from './library.js';
import { fromBars, importFile, isPdf } from './importers.js';
import { Cable } from './midi.js';
import { chosenNotes, measureAt, midiName } from './model.js';
import { Session } from './engine.js';
import { Mic, Synth } from './audio.js';
import { LESSON, Teacher } from './lesson.js';
import { CHORDS, Recording, chordScore, findChords } from './chords.js';
import { FEATURES } from './features.js';
import * as club from './community.js';
import { catalogue, download, matches, plain } from './songs.js';
import { SheetView } from './sheet.js';
import { FallingView } from './falling.js';
import { setFingers } from './fingers.js';
import { Scroller } from './scroll.js';
import {
  addPractice, currentSound, deleteScore, forget, importedScores, paperOf, practiceSummary, practised, progressFor, savePaper, saveScore, saveSettings, saveVisit, settings, updateProgress,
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

const HEADINGS = { sessions: 'Sessions', music: 'Music', practices: 'Practices' };
let tab = 'sessions';
let query = '';
const filter = { music: '', practices: '' };
let mine = [];

const itemFor = (id) => library.find((p) => p.id === id) ?? mine.find((p) => p.id === id);
const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

async function loadMine() {
  try {
    mine = (await importedScores()).sort((a, b) => b.added - a.added).map(({ id, score }) => ({
      id, title: score.title, composer: score.composer, kind: id.startsWith('web-') ? 'saved' : id.startsWith('com-') ? 'shared' : 'mine', by: score.by, paper: score.paper, load: score.measures ? () => score : null,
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
}

function section(name, items) {
  if (!items.length) return;
  if (name) $('list').append(el('h2', '', name));
  const grid = el('div', 'cards');
  grid.append(...items.map(songCard));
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
  section('', items);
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
  const groupOf = (p) => ({ mine: 'Added by you', saved: 'From your searches', shared: 'From the community' })[p.kind] ?? LEVELS[p.level];
  const groups = [...new Set(songs.map(groupOf))];
  showFilter(groups);
  const searching = query.trim().length > 1;
  $('filter').hidden = searching;
  if (!searching) {
    for (const g of groups) if (!filter.music || filter.music === g) section(g, songs.filter((p) => groupOf(p) === g));
    addOwn('Add another song');
    if (club.COMMUNITY) $('list').append(clubBox());
    return;
  }
  const here = songs.filter((p) => matches(query, plain(`${p.title} ${p.composer}`)));
  section(here.length ? 'On this phone' : '', here);
  const online = el('div');
  $('list').append(online);
  const asked = query;
  const wait = setTimeout(() => (online.textContent = 'Searching…'), 300);
  const others = communitySongs().then((all) => all.filter((p) => matches(asked, plain(`${p.title} ${p.composer}`)) && !mine.some((m) => m.id === p.id)));
  Promise.all([catalogue(), others]).then(([all, shared]) => {
    const found = all.filter((p) => matches(asked, p.text) && !mine.some((m) => m.id === p.id));
    return () => {
      section(shared.length ? 'From the community' : '', shared.slice(0, SHOWN));
      if (shared.length) $('list').append(el('p', 'note', 'Uploaded by other members, so there can be mistakes in them.'));
      section(found.length ? 'Found online' : '', found.slice(0, SHOWN));
      if (found.length > SHOWN) $('list').append(el('p', 'note', `And ${found.length - SHOWN} more. Type another word, such as the composer, to narrow it down.`));
      if (found.length) $('list').append(el('p', 'note', 'Free scores from the MuseTrainer library and the PDMX collection (CC BY 4.0).'));
      return found.length + shared.length;
    };
  }, () => () => { $('list').append(el('p', 'note', 'The online songs couldn’t be loaded. Check that the phone is online.')); return 0; }).then((show) => {
    clearTimeout(wait);
    if (asked !== query || tab !== 'music' || !online.isConnected) return; // something else was typed meanwhile
    online.remove();
    const count = show() + here.length;
    addOwn(count ? 'Not the one you wanted?' : `No free score of “${asked.trim()}” found`, asked.trim());
  });
}

function addOwn(title, wanted = '') {
  const box = el('div', 'add');
  box.append(el('h2', '', title));
  box.append(el('p', '', wanted ? `The search covers older music that is free to share.${FEATURES.musescore ? ' MuseScore has most modern songs.' : ' For newer songs, let Musia learn the chords from a recording, or add a file you have.'}`
    : 'Musia reads sheet music from PDF files. MusicXML (.musicxml, .mxl) and MIDI (.mid) files work too. Your files stay on this device.'));
  const row = el('div', 'buttons');
  if (FEATURES.musescore) {
    const find = el('button', wanted ? 'main' : 'second', wanted ? `Find “${wanted}” on MuseScore` : 'Find on MuseScore');
    find.onclick = () => openFetch(wanted);
    row.append(find);
  }
  const pick = el('button', 'second', 'Upload a PDF or music file');
  pick.onclick = () => { wantedSong = ''; $('file').click(); };
  const ear = el('button', 'second', 'Learn the chords by listening');
  ear.onclick = () => openHear(wanted);
  row.append(ear, pick);
  box.append(row);
  $('list').append(box);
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
  saveSettings();
  setTimeout(() => showFetched(true), 500);
};
$('fetch-add').onclick = () => $('file').click();
$('fetch').addEventListener('close', () => { delete settings.fetching; saveSettings(); });

/** Fetch an online song and open it. It is kept on the phone once it is practised. */
let fetching = false;
async function openOnline(song, card) {
  if (fetching) return;
  fetching = true;
  card.setAttribute('aria-busy', 'true');
  const from = tab;
  try {
    const score = await download(song);
    if (tab === from && $('practice').hidden && !document.querySelector('dialog[open]')) await openPiece({ ...song, load: () => score, keep: () => saveScore(score, song.id) });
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

const ICONS = {
  Sheet: '<path d="M3 6h18M3 10h18M3 14h18M3 18h18"/><ellipse cx="9" cy="16" rx="3" ry="2.2" fill="currentColor"/><path d="M12 16V5"/>',
  Bars: '<path d="M6 4v8M12 9v10M18 3v7" stroke-width="5"/>',
  PDF: '<path d="M6 3h8l5 5v13H6zM14 3v5h5"/>',
};
/** Shows in which ways a song can be seen. */
function viewsOf(it) {
  const t = el('span', 'views');
  const only = it.paper && !it.load && it.kind !== 'online' && !(it.kind === 'community' && it.notes);
  for (const name of only ? ['PDF'] : it.paper ? ['Sheet', 'Bars', 'PDF'] : ['Sheet', 'Bars']) {
    const s = el('span');
    s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
    s.append(only ? 'PDF only' : name);
    t.append(s);
  }
  return t;
}

function songCard(it) {
  const b = el('button', 'card');
  const name = el('span', 'name');
  name.append(el('b', '', it.title));
  if (it.composer) name.append(el('small', '', it.composer));
  if (it.id.startsWith('com-')) name.append(el('span', 'banner', it.by ? `Community, shared by ${it.by}` : 'Community'));
  name.append(viewsOf(it));
  b.append(name);
  const { best } = progressFor(it.id);
  if (best !== undefined) {
    const box = el('span', 'best', 'Best ');
    box.append(el('b', '', `${best}%`));
    b.append(box);
  }
  b.onclick = () => (it.kind === 'community' ? openCommunity(it, b) : it.load ? openPiece(it) : it.paper ? openReader(it) : openOnline(it, b));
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
  const ids = [];
  for (const f of files) {
    try {
      const data = await f.arrayBuffer();
      if (isPdf(data)) { ids.push(await addPdf(f.name, data)); continue; }
      const score = await importFile(f.name, data);
      // Downloads are sometimes called just "score", so fall back on what was searched for
      if (wantedSong && /^(untitled|score|download|title)?( ?\(?\d+\)?)?$/i.test(score.title)) score.title = wantedSong;
      ids.push(await saveScore(score));
    } catch (err) {
      toast(`${f.name}: ${err.message}`, 7000);
    }
  }
  if (!ids.length) return;
  await loadMine();
  query = $('search').value = '';
  filter.music = '';
  if ($('fetch').open) $('fetch').close();
  if (ids.length === 1) { const it = itemFor(ids[0]); return it.load ? openPiece(it) : openReader(it); }
  openTab('music');
  toast(`Added ${ids.length} songs`);
};

// ---------- Community ----------

let shelf = null; // what has been shared, kept for a few minutes
const communitySongs = () => {
  if (!club.COMMUNITY || !club.member()) return Promise.resolve([]);
  if (!shelf || Date.now() - shelf.t > 3e5) {
    const t = Date.now();
    shelf = { t, songs: club.shared().catch((e) => { shelf = null; toast(e.message, 4000); return []; }) };
  }
  return shelf.songs;
};

function clubBox() {
  const box = el('div', 'add'), who = club.member();
  box.append(el('h2', '', 'Community'), el('p', '', who ? `You are a member as ${who.name}. Songs that others share show up when you search. To share one of yours, open it and look in its options.`
    : 'Share songs with people you know, and play theirs. It is by invitation only.'));
  const b = el('button', 'second', who ? (who.admin ? 'Invitations and reports' : 'About your membership') : 'Join with an invitation');
  b.onclick = openClub;
  const row = el('div', 'buttons');
  row.append(b);
  box.append(row);
  return box;
}

function openClub() {
  const who = club.member();
  $('club-join').hidden = !!who;
  $('club-home').hidden = !who;
  $('club-title').textContent = who ? 'Community' : 'Join the community';
  if (who) {
    $('club-hello').textContent = `You are a member as ${who.name}, on this device only. If you delete the app, you need a new invitation.`;
    $('club-admin').hidden = !who.admin;
    $('club-made').textContent = 'Each invitation works for one person and for 30 days.';
    if (who.admin) showReports();
  }
  if (!$('club').open) $('club').showModal();
}
/** Run something that takes a moment, with its button switched off. Returns false if it went wrong. */
async function busy(button, work) {
  button.disabled = true;
  try { await work(); return true; } catch (e) { toast(e.message, 6000); return false; } finally { button.disabled = false; }
}
$('club-join').onsubmit = (e) => {
  e.preventDefault();
  busy(e.submitter ?? $('club-join').querySelector('button'), async () => {
    await club.join($('club-code').value, $('club-name').value.trim());
    $('club-code').value = '';
    shelf = null;
    openClub();
    if (tab === 'music') showList();
    toast('Welcome to the community');
  });
};
$('club-invite').onclick = () => busy($('club-invite'), async () => {
  const code = await club.invite();
  $('club-made').replaceChildren('Give this code to one person: ', el('b', 'code', code.match(/.{1,4}/g).join(' ')), ' They open Musia, go to Music, scroll to Community and choose “Join with an invitation”.');
});
async function showReports() {
  const box = $('club-reports');
  box.replaceChildren(el('p', 'help', 'Loading…'));
  try {
    const list = await club.reports();
    box.replaceChildren(...(list.length ? list.map((x) => {
      const row = el('div', 'reported');
      row.append(el('b', '', x.title), el('p', 'help', `${x.by}: ${x.reason}`));
      const fine = el('button', 'quiet', 'It’s fine'), away = el('button', 'danger', 'Remove song');
      fine.onclick = () => busy(fine, async () => { await club.clearReport(x.id); row.remove(); });
      away.onclick = () => { if (confirm(`Remove “${x.title}” from the community for everyone?`)) busy(away, async () => { await club.remove(x.song); shelf = null; showReports(); }); };
      const buttons = el('div', 'buttons');
      buttons.append(fine, away);
      row.append(buttons);
      return row;
    }) : [el('p', 'help', 'Nothing has been reported.')]));
  } catch (e) { box.replaceChildren(el('p', 'help', e.message)); }
}

async function openCommunity(song, card) {
  if (fetching) return;
  fetching = true;
  card.setAttribute('aria-busy', 'true');
  try {
    const { score: sc, data } = await club.fetchSong(song.id);
    await saveScore({ ...sc, by: song.by }, song.id);
    if (data) await savePaper(song.id, data);
    await loadMine();
    const it = itemFor(song.id);
    if ($('practice').hidden && $('reader').hidden && !document.querySelector('dialog[open]')) {
      if (it.load) await openPiece(it); else openReader(it);
      toast(`Shared by ${song.by || 'a member'}. There can be mistakes in it. You can report problems in the options.`, 5000);
    }
  } catch (e) {
    toast(e.message, 5000);
  }
  fetching = false;
  card.removeAttribute('aria-busy');
}

/** The buttons for sharing, reporting and taking back, in a song's options. */
async function showSharing(box, it, leaveIt) {
  box.replaceChildren();
  if (!club.COMMUNITY) return;
  if (it.kind === 'mine') {
    const b = el('button', 'second', 'Share with the community');
    b.onclick = () => (club.member() ? openGive(it) : openClub());
    box.append(b);
  } else if (it.kind === 'shared' && club.member()) {
    const b = el('button', 'quiet', 'Report a problem');
    b.onclick = () => {
      $('complain-text').value = '';
      $('complain-form').onsubmit = (e) => {
        e.preventDefault();
        busy(e.submitter ?? $('complain-form').querySelector('button'), async () => {
          await club.report(it.id, $('complain-text').value.trim());
          $('complain').close();
          toast('Thank you. The report has been sent.');
        });
      };
      $('complain').showModal();
    };
    box.append(b);
    const entry = (await communitySongs()).find((x) => x.id === it.id);
    if (entry && (entry.mine || club.member()?.admin) && box.isConnected) {
      const away = el('button', 'danger', 'Remove from the community');
      away.onclick = () => {
        if (!confirm(`Remove “${it.title}” from the community for everyone?`)) return;
        busy(away, async () => { await club.remove(it.id); shelf = null; await deleteScore(it.id); await loadMine(); leaveIt(); toast('Removed'); });
      };
      box.append(away);
    }
  }
}
function openGive(it) {
  $('give-title').textContent = `Share “${it.title}”`;
  $('give-form').reset();
  $('give-form').onsubmit = (e) => {
    e.preventDefault();
    const why = new FormData($('give-form')).get('why');
    busy(e.submitter ?? $('give-form').querySelector('button'), async () => {
      const { paper, by, ...sc } = it.load ? it.load() : { title: it.title, composer: it.composer };
      // The fingers someone chose themselves are worth sharing too
      const mine = progressFor(it.id).fingers ?? {};
      if (sc.notes) sc.notes = sc.notes.map((n) => (mine[noteKey(n)] ? { ...n, finger: mine[noteKey(n)] } : n));
      await club.share(sc, paper || it.paper ? await paperOf(it.id) : null, why);
      shelf = null;
      $('give').close();
      toast(`“${it.title}” is now in the community`);
    });
  };
  $('give').showModal();
}

// ---------- PDF files ----------

/** Read the notes from a PDF and keep both. A scan has no notes to read, and is kept as it is. */
async function addPdf(name, data) {
  $('reading-text').textContent = name;
  $('reading-meter').style.transform = 'scaleX(0)';
  $('reading').showModal();
  try {
    const { openPdf } = await import('./pdf-shapes.js'), { readNotes } = await import('./pdf-notes.js');
    let pdf;
    try { pdf = await openPdf(data); } catch (e) {
      throw new Error(e.name === 'PasswordException' ? 'This PDF is locked with a password.' : navigator.onLine ? 'This PDF is damaged and can’t be opened.' : 'Go online once, so that Musia can get its PDF reader.');
    }
    const file = name.replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim(), own = pdf.title.trim();
    const title = own.length > 2 && !/untitled|\.\w{3,4}$|microsoft|^score$|^\d+$/i.test(own) ? own : file || 'Untitled';
    let found = null;
    try { found = await readNotes(pdf, (done) => ($('reading-meter').style.transform = `scaleX(${done})`)); } catch (e) { console.warn('Reading the PDF failed', e); }
    pdf.close();
    const score = found ? fromBars({ title, composer: '', tempo: found.tempo, notes: [], measures: [], paper: true }, found.bars) : { title, composer: '', paper: true };
    const id = await saveScore(score);
    await savePaper(id, data);
    if (found) {
      const n = found.doubtful.length;
      toast(`Read ${found.bars.length} bars.${n ? ` Musia is unsure about ${n} of them, marked with “?”.` : ''} Compare with the PDF at the top if something sounds wrong.`, 8000);
    } else toast('This PDF is a scan or picture, so Musia can show it but not listen along.', 8000);
    return id;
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
  $('reader').hidden = false;
  $('reader-title').textContent = it.title;
  updateProgress(it.id, { last: Date.now() });
  showPages($('reader-pages'), it.id);
  const close = () => { $('reader').hidden = true; dropPages(); showLibrary(); };
  showSharing($('reader').querySelector('.sharing'), it, close);
  $('reader-back').onclick = close;
  $('reader-remove').onclick = async () => {
    if (!confirm(`Delete “${it.title}” from this device? This can’t be undone.`)) return;
    await deleteScore(it.id);
    await loadMine();
    close();
  };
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
    let it;
    try {
      const id = await saveScore(score);
      await loadMine();
      it = itemFor(id);
    } catch { /* reported below */ }
    if (!it) return toast('The song couldn’t be saved on this phone.', 5000);
    query = $('search').value = '';
    $('hear').close();
    openPiece(it);
  };
}
$('hear').addEventListener('close', () => {
  hearRun++;
  if (!hearing) return;
  hearing = null;
  mic.stop();
  keepAwake(false);
});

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
let visit; // this sitting's line in the history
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
    if (!mic.on) { await synth.start(); synth.play(midi, 1.2); }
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
  visit = { t: Date.now(), s: 0, acc: null, done: false };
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
  if (item.keep) {
    item.keep().then(loadMine, () => toast('The song couldn’t be saved on this phone, so it won’t be in Sessions later.', 5000));
    item.keep = null;
    item.kind = 'saved';
  }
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
  const p = progressFor(item.id), log = (p.log ?? []).slice(-5).reverse();
  $('past').hidden = !log.length;
  $('log').replaceChildren(...log.map((v) => {
    const li = el('li');
    li.append(el('span', '', dayText(v.t)), el('span', '', playingText(v)), el('span', '', `${Math.max(1, Math.round(v.s / 60))} min`), el('b', '', v.acc === null ? '' : `${v.acc}%`));
    return li;
  }));
  $('forget').hidden = !p.last;
  $('remove').hidden = !['mine', 'saved', 'shared'].includes(item.kind);
  showSharing($('options').querySelector('.sharing'), item, () => { $('options').close(); showLibrary(); });
  $('options').showModal();
  $('options').scrollTop = 0;
};
$('piano').onchange = (e) => { settings.sound = e.target.value; saveSettings(); };
$('restart').onclick = () => {
  $('options').close();
  newSession();
  sayState();
};
$('forget').onclick = () => {
  if (!confirm(`Remove “${item.title}” from Sessions? Its history and best score are deleted too.`)) return;
  forget(item.id);
  $('options').close();
  showLibrary();
};
$('remove').onclick = async () => {
  if (!confirm(`Delete “${item.title}” from this phone? This can’t be undone.`)) return;
  await deleteScore(item.id);
  await loadMine();
  $('options').close();
  showLibrary();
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
function directions({ midis, from, soft, back }) {
  if (soft) return ['Now very softly', 'Play the blue key in the middle again, as softly as you ever would.'];
  if (midis.length > 3 && Math.max(...midis) - Math.min(...midis) <= 12) return ['Four keys at once', 'Press the four blue keys together and hold them. Use both hands if that is easier.'];
  if (midis.length > 3) return ['Both hands together', 'Left hand: the blue key on the left. Right hand: the three on the right. Press all four at once and hold them.'];
  if (midis.length > 1) return ['Three keys at once', 'Press the three blue keys together and hold them.'];
  if (from === undefined) return ['Start in the middle', 'Find the two black keys closest to the middle of your keyboard. Press the white key just to the left of them, and hold it for a second.'];
  let steps = 0;
  for (let m = Math.min(from, midis[0]); m < Math.max(from, midis[0]); m++) if (!isBlack(m)) steps++;
  return [back ? 'Back to the middle' : 'Play the blue key', `${back ? 'The green key is the one you started with. From there' : 'From the green key'}, go ${count(steps, 'white key')} to the ${midis[0] > from ? 'right' : 'left'}. Hold it for a second.`];
}
function whatWentWrong({ problem, by }) {
  if (problem === 'chord') return 'Musia didn’t hear all of them. Press the blue keys at the same time, and a little firmer.';
  if (problem === 'unclear' || !by) return 'That wasn’t clear. Play only the blue key, and hold it for a second.';
  const side = by > 0 ? 'right' : 'left';
  if (Math.abs(by) === 12) return `Nearly: that was the same kind of key, but too far to the ${side}. Try the next one like it to the ${by > 0 ? 'left' : 'right'}.`;
  return `That was too far to the ${side}. Look at the picture and try the blue key.`;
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
    put('Tune Musia to your keyboard', problem || 'Musia shows you which keys to press and learns how your piano sounds. You don’t need to know any notes. It takes about a minute. Do it in a quiet room, with the phone where it usually stands when you play. Later, while you practise, Musia adapts to the noise around you by itself.');
    $('teach-go').textContent = problem ? 'Try again' : 'Let’s go';
    $('teach-go').onclick = beginLesson;
  } else if (state === 'quiet') {
    put('Quiet for a moment', 'Musia is listening to the room. Don’t play yet.');
  } else if (playing) {
    const { task } = lesson, [title, text] = directions(task);
    if (state === 'hold') put('Listening', 'Keep holding.');
    else if (state === 'release') put(lesson.problem ? 'Not quite' : 'Got it', 'Let go.');
    else put(lesson.problem ? 'Try once more' : title, lesson.problem ? whatWentWrong(lesson.problem) : text);
    $('teach-skip').textContent = task.midis.length > 1 || task.soft ? 'Skip this' : 'My keyboard doesn’t have this key';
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
cable.reconnect();
// The app was closed while the player was getting a song from MuseScore
if (settings.fetching && FEATURES.musescore) {
  const { wanted, t } = settings.fetching;
  if (Date.now() - t < 36e5) { openTab('music'); openFetch(wanted); showFetched(true); } else delete settings.fetching;
}
requestAnimationFrame(frame);
