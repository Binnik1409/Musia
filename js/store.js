// Everything the app remembers lives on this device only.
// The storage names still say "fermata", the app's first name: changing them would lose saved practice history.
const read = (key, def) => {
  try { return { ...def, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { return { ...def }; }
};
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ } };

export const settings = read('fermata.settings', { view: 'split', names: false, fingers: true, sensitivity: 0.5, a4: 440, sounds: [], sound: '', size: 'medium' });
/** The keyboard sound in use: one the app was taught, or the standard settings. */
export const currentSound = () => settings.sounds.find((s) => s.id === settings.sound) ?? settings;
export const saveSettings = () => write('fermata.settings', settings);

const progress = read('fermata.progress', {});
export const progressFor = (id) => progress[id] ?? {};
export function updateProgress(id, patch) {
  progress[id] = { ...progress[id], ...patch };
  write('fermata.progress', progress);
}
/** Ids of everything practised so far, latest first. */
export const practised = () => Object.entries(progress).filter((e) => e[1].last).sort((a, b) => b[1].last - a[1].last).map((e) => e[0]);
export function forget(id) {
  delete progress[id];
  write('fermata.progress', progress);
}
/** Keep one line of history per sitting; saving the same sitting again updates it. */
export function saveVisit(id, visit) {
  const log = (progress[id]?.log ?? []).filter((v) => v.t !== visit.t);
  updateProgress(id, { log: [...log, visit].slice(-20) });
}

const days = read('fermata.days', {});
const dayKey = (d = new Date()) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
export function addPractice(seconds) {
  days[dayKey()] = (days[dayKey()] || 0) + seconds;
  write('fermata.days', days);
}
export function practiceSummary() {
  const week = [6, 5, 4, 3, 2, 1, 0].map((back) => {
    const date = new Date();
    date.setDate(date.getDate() - back);
    return { date, minutes: (days[dayKey(date)] || 0) / 60 };
  });
  return { week, total: Math.ceil(week.reduce((sum, d) => sum + d.minutes, 0)) };
}

// Imported music goes in IndexedDB, which has room for large pieces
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
export const saveScore = async (score, id = 'my-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)) => {
  await run('readwrite', (s) => s.put({ id, added: Date.now(), score }));
  navigator.storage?.persist?.().catch(() => {});
  return id;
};
export const deleteScore = async (id) => {
  await run('readwrite', (s) => s.delete(id));
  await run('readwrite', (s) => s.delete(id), 'papers');
  forget(id);
};
/** The PDF a song was read from. */
export const savePaper = (id, data) => run('readwrite', (s) => s.put({ id, data }), 'papers');
export const paperOf = async (id) => (await run('readonly', (s) => s.get(id), 'papers'))?.data;
