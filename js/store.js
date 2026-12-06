// Everything the app remembers lives on this device only.
// The storage names still say "fermata", the app's first name: changing them would lose saved practice history.
const read = (key, def) => {
  try { return { ...def, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { return { ...def }; }
};
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ } };

export const settings = read('fermata.settings', { view: 'split', names: false, fingers: true, sensitivity: 0.5, a4: 440 });
export const saveSettings = () => write('fermata.settings', settings);

const progress = read('fermata.progress', {});
export const progressFor = (id) => progress[id] ?? {};
export function updateProgress(id, patch) {
  progress[id] = { ...progress[id], ...patch };
  write('fermata.progress', progress);
}
export function lastPractised() {
  return Object.entries(progress).filter((e) => e[1].last).sort((a, b) => b[1].last - a[1].last)[0]?.[0];
}

const days = read('fermata.days', {});
const dayKey = (d = new Date()) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
export function addPractice(seconds) {
  days[dayKey()] = (days[dayKey()] || 0) + seconds;
  write('fermata.days', days);
}
export function practiceSummary() {
  const at = (back) => { const d = new Date(); d.setDate(d.getDate() - back); return days[dayKey(d)] || 0; };
  let week = 0;
  for (let i = 0; i < 7; i++) week += at(i);
  return { today: Math.round(at(0) / 60), week: Math.round(week / 60) };
}

// Imported music goes in IndexedDB, which has room for large pieces
const db = () => new Promise((ok, no) => {
  const r = indexedDB.open('fermata', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('scores', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const run = async (mode, fn) => {
  const d = await db();
  return new Promise((ok, no) => {
    const tx = d.transaction('scores', mode);
    const req = fn(tx.objectStore('scores'));
    tx.oncomplete = () => { d.close(); ok(req.result); };
    tx.onerror = tx.onabort = () => { d.close(); no(tx.error); };
  });
};
export const importedScores = () => run('readonly', (s) => s.getAll());
export const saveScore = async (score) => {
  const id = 'my-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await run('readwrite', (s) => s.put({ id, added: Date.now(), score }));
  navigator.storage?.persist?.().catch(() => {});
  return id;
};
export const deleteScore = async (id) => {
  await run('readwrite', (s) => s.delete(id));
  delete progress[id];
  write('fermata.progress', progress);
};
