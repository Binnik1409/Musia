// Songs that can be found online. The list comes with the app; a score is fetched when it is opened.
import { importFile } from './importers.js';

export const plain = (t) => (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Does every word that was typed appear somewhere? */
export const matches = (query, text) => plain(query).split(/\s+/).filter(Boolean).every((w) => text.includes(w));

let list;
/** Loads the list once: [{ id, title, composer, text, source, path }], favourites first. */
export const catalogue = () => (list ??= fetch(new URL('../songs.json', import.meta.url)).then(async (r) => {
  if (!r.ok) throw new Error(`songs.json: ${r.status}`);
  const { sources, songs } = await r.json();
  return songs.map(([s, path, title, composer, extra = '']) => ({
    id: 'web-' + path, kind: 'online', title, composer, source: sources[s], path, text: plain(`${title} ${composer} ${extra}`),
  }));
}).catch((e) => { list = null; throw e; }));

/** Fetch one score. Both addresses serve the same fixed version of the file. */
export async function download(song) {
  const [repo, version] = song.source.split('@');
  let data;
  for (const base of [`https://raw.githubusercontent.com/${repo}/${version}/`, `https://cdn.jsdelivr.net/gh/${song.source}/`]) {
    try {
      const r = await fetch(base + song.path, { signal: AbortSignal.timeout?.(15000) });
      if (r.ok) { data = await r.arrayBuffer(); break; }
    } catch { /* try the next address */ }
  }
  if (!data) throw new Error('Couldn’t get the song. Check that the phone is online and try again.');
  let score;
  try { score = await importFile(song.path, data); } catch { /* reported below */ }
  if (score) score.notes = score.notes.filter((n) => n.midi >= 21 && n.midi <= 108 && n.dur > 0); // some have keys no piano has
  if (!score?.notes.length) throw new Error('That score is damaged and can’t be opened. Try another version.');
  return { ...score, title: song.title, composer: song.composer };
}
