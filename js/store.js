// What the app remembers. The database is where it is kept (cloud.js); this device keeps a copy, so that
// practice works offline and the screens open at once. Changes go to the database a moment later.
// Some storage names still say "fermata", the app's first name.
const read = (key, def) => {
  try { return { ...def, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { return { ...def }; }
};
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ } };
const readList = (key) => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } };

const DEFAULTS = { view: 'split', names: false, fingers: true, sensitivity: 0.5, a4: 440, sounds: [], sound: '', size: 'medium' };
export const settings = read('fermata.settings', DEFAULTS);
/** The keyboard sound in use: one the app was taught, or the standard settings. */
// Tunings made before 11 December 2026 set the sensitivity from the softest note, far too high: hold them to a usual level
const fixOld = (s) => {
  if (s?.notes && !(s.made?.v >= 2)) { s.sensitivity = Math.min(s.sensitivity ?? 0.5, 0.35); s.made = { ...s.made, v: 2 }; }
  return s;
};
export const currentSound = () => fixOld(settings.sounds.find((s) => s.id === settings.sound) ?? settings);
export function saveSettings({ quiet = false } = {}) {
  if (!quiet) { settings.updated = Date.now(); outbox.settings = true; changed(); }
  write('fermata.settings', settings);
}

// Changes not yet in the database
const outbox = read('musia.outbox', { library: [], sittings: [], settings: false });
let onChange = () => {};
export const whenChanged = (fn) => { onChange = fn; };
function changed() {
  write('musia.outbox', outbox);
  onChange();
}

/** One entry per song the player has touched: title, composer, liked, practice, mine, added, last (played),
 *  seconds, and the choices made in it (bar, hands, part, speed, best, runs, fingers). */
let library = read('musia.library', {});
const saveLibrary = (id) => {
  write('musia.library', library);
  if (id && !outbox.library.includes(id)) outbox.library.push(id);
  changed();
};
export const progressFor = (id) => library[id] ?? {};
export const entries = () => Object.entries(library).map(([id, e]) => ({ id, ...e }));
export function updateProgress(id, patch) {
  library[id] = { ...library[id], ...patch };
  saveLibrary(id);
}
export function forget(id) {
  delete library[id];
  saveLibrary(id);
}

let sittings = readList('musia.sittings');
export const sittingsOf = (id) => sittings.filter((s) => s.song === id);
/** One line per sitting at a song; saving the same sitting again updates it. */
export function saveSitting(s) {
  sittings = [...sittings.filter((x) => x.id !== s.id), s];
  write('musia.sittings', sittings);
  if (!outbox.sittings.includes(s.id)) outbox.sittings.push(s.id);
  changed();
}

/** What has to go to the database, and a way to say it went. */
export function pending() {
  if (!outbox.library.length && !outbox.sittings.length && !outbox.settings) return null;
  const libraryIds = [...outbox.library], sittingIds = [...outbox.sittings], withSettings = outbox.settings;
  return {
    library: Object.fromEntries(libraryIds.map((id) => [id, library[id] ?? null])),
    sittings: sittings.filter((s) => sittingIds.includes(s.id)),
    settings: withSettings ? { data: settings, updated: settings.updated ?? Date.now() } : null,
    sent() {
      outbox.library = outbox.library.filter((id) => !libraryIds.includes(id));
      outbox.sittings = outbox.sittings.filter((id) => !sittingIds.includes(id));
      if (withSettings && settings.updated <= (this.settings?.updated ?? 0)) outbox.settings = false;
      write('musia.outbox', outbox);
    },
  };
}
/** Take over what the database holds, keeping changes that haven't gone there yet. */
export function takeOver(cloud) {
  const next = cloud.library;
  for (const id of outbox.library) { if (library[id]) next[id] = library[id]; else delete next[id]; }
  library = next;
  write('musia.library', library);
  const mineToGo = sittings.filter((s) => outbox.sittings.includes(s.id));
  sittings = [...cloud.sittings.filter((s) => !outbox.sittings.includes(s.id)), ...mineToGo];
  write('musia.sittings', sittings);
  if (cloud.settings && !outbox.settings && (cloud.settings.updated ?? 0) > (settings.updated ?? 0)) {
    for (const k of Object.keys(settings)) delete settings[k];
    Object.assign(settings, DEFAULTS, cloud.settings.data);
    write('fermata.settings', settings);
    return true; // the settings changed
  }
  return false;
}
/** Signing out: nothing of this player stays on the device. */
export async function clearAll() {
  library = {};
  sittings = [];
  for (const k of ['musia.library', 'musia.sittings', 'musia.outbox']) localStorage.removeItem(k);
  Object.assign(outbox, { library: [], sittings: [], settings: false });
  for (const k of Object.keys(settings)) delete settings[k];
  Object.assign(settings, DEFAULTS);
  write('fermata.settings', settings);
  await run('readwrite', (s) => s.clear()).catch(() => {});
  await run('readwrite', (s) => s.clear(), 'papers').catch(() => {});
}

/** Practice history from before accounts, kept on this device only. Read once, then handed over. */
export function legacy() {
  const progress = read('fermata.progress', {});
  return Object.keys(progress).length ? progress : null;
}
export const dropLegacy = () => { localStorage.removeItem('fermata.progress'); localStorage.removeItem('fermata.days'); };

// Songs go in IndexedDB, which has room for large pieces. It is a copy, so that they open offline.
const db = () => new Promise((ok, no) => {
  const r = indexedDB.open('fermata', 2);
  r.onupgradeneeded = () => {
    // PDF files are kept apart, so that the list of songs stays quick to load
    for (const name of ['scores', 'papers']) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name, { keyPath: 'id' });
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const run = async (mode, fn, name = 'scores') => {
  const d = await db();
  return new Promise((ok, no) => {
    const tx = d.transaction(name, mode);
    const req = fn(tx.objectStore(name));
    tx.oncomplete = () => { d.close(); ok(req.result); };
    tx.onerror = tx.onabort = () => { d.close(); no(tx.error); };
  });
};
export const importedScores = () => run('readonly', (s) => s.getAll());
export const scoreOf = async (id) => (await run('readonly', (s) => s.get(id)))?.score;
export const saveScore = async (score, id) => {
  await run('readwrite', (s) => s.put({ id, added: Date.now(), score }));
  navigator.storage?.persist?.().catch(() => {});
  return id;
};
/** Copies of uploads that the account no longer has (deleted here, or on another device) go too. */
export async function pruneScores() {
  const kept = await run('readonly', (s) => s.getAllKeys()).catch(() => []);
  const papers = await run('readonly', (s) => s.getAllKeys(), 'papers').catch(() => []);
  for (const id of new Set([...kept, ...papers])) {
    if (/^(song|my)-/.test(id) && !library[id]) await deleteScore(id).catch(() => {});
  }
}
export const deleteScore = async (id) => {
  await run('readwrite', (s) => s.delete(id));
  await run('readwrite', (s) => s.delete(id), 'papers');
};
/** The PDF a song was read from. */
export const savePaper = (id, data) => run('readwrite', (s) => s.put({ id, data }), 'papers');
export const paperOf = async (id) => (await run('readonly', (s) => s.get(id), 'papers'))?.data;
