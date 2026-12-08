// Turns the MusicXML that Audiveris writes into Musia's own notes, with the app's own reader.
// Runs in Node, so it borrows a DOM for the XML.
import { readFile } from 'node:fs/promises';
import { DOMParser as LinkeDOMParser } from 'linkedom';

globalThis.DOMParser = class {
  parseFromString(text) { return new LinkeDOMParser().parseFromString(text, 'text/xml'); }
};
const { importFile } = await import('../../js/importers.js');

/** The notes in a MusicXML file (.mxl or .musicxml), as Musia keeps them. */
export async function toScore(path) {
  const data = await readFile(path);
  const score = await importFile(path.split('/').pop(), data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  const { title, composer, ...notes } = score;
  for (const n of notes.notes) { delete n.tieStart; delete n.tieStop; }
  return notes;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const s = await toScore(process.argv[2]);
  console.log(JSON.stringify({ bars: s.measures.length, notes: s.notes.length, tempo: s.tempo, first: s.notes.slice(0, 4) }));
}
