// Turn MIDI (.mid) and MusicXML (.musicxml, .xml, .mxl) files into scores.
import { TPQ, finish, spell, toMidi } from './model.js';
import { parseAbc, parseMscx } from './formats.js';

export const isPdf = (buffer) => String.fromCharCode(...new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength))) === '%PDF';

export async function importFile(name, buffer) {
  const bytes = new Uint8Array(buffer);
  const base = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Untitled';
  const tag = String.fromCharCode(...bytes.slice(0, 4));
  let score;
  if (tag === 'MThd') score = parseMidi(bytes);
  else if (tag === '%PDF') throw new Error('This is a PDF file.');
  else if (/\.mscz$/i.test(name) || (tag.startsWith('PK') && /\.msc/i.test(name))) score = parseMscx(await readZip(bytes, /\.mscx$/i));
  else if (/\.mscx$/i.test(name)) score = parseMscx(new TextDecoder().decode(bytes));
  else if (/\.(mp3|m4a|wav)$/i.test(name)) throw new Error('This is a sound recording. Use a PDF, MusicXML or MIDI file, or learn the chords by listening.');
  else if (tag.startsWith('PK')) score = parseMusicXml(await readZip(bytes));
  else {
    const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
    const enc = utf16 ? (bytes[0] === 0xff ? 'utf-16le' : 'utf-16be') : 'utf-8';
    const text = new TextDecoder(enc).decode(bytes);
    if (/<museScore/.test(text)) score = parseMscx(text);
    else if (/\.abc$/i.test(name) || /^\s*(%.*\n\s*)*X:/m.test(text.slice(0, 2000))) score = parseAbc(text);
    else if (!/<score-(partwise|timewise)/.test(text)) {
      throw new Error('This isn’t a file Musia can read. Use a PDF, a picture, MusicXML (.musicxml, .mxl), MIDI (.mid), MuseScore (.mscz) or ABC (.abc).');
    } else score = parseMusicXml(text);
  }
  if (!score.notes.length) throw new Error('This file has no piano notes in it.');
  score.title ||= base;
  return score;
}

// ---------- MIDI ----------

function parseMidi(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const str = (p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
  const division = dv.getInt16(12);
  if (division <= 0) throw new Error('This MIDI file uses video timing, which the app can’t read.');
  const raw = [], times = [], keys = [];
  let tempo = null, track = 0, p = 8 + dv.getUint32(4), endTick = 0;

  while (p + 8 <= b.length) {
    const len = dv.getUint32(p + 4);
    const isTrack = str(p) === 'MTrk';
    p += 8;
    const end = Math.min(p + len, b.length);
    if (!isTrack) { p = end; continue; }
    const open = new Map();
    let t = 0, status = 0;
    const varint = () => {
      let v = 0, c;
      do { c = b[p++]; v = (v << 7) | (c & 127); } while (c & 128 && p < end);
      return v;
    };
    while (p < end) {
      t += varint();
      if (b[p] & 128) status = b[p++];
      if (status === 0xff) {
        const type = b[p++], n = varint();
        if (type === 0x51 && tempo === null) tempo = 6e7 / ((b[p] << 16) | (b[p + 1] << 8) | b[p + 2]);
        if (type === 0x58) times.push({ t, num: b[p], den: 2 ** b[p + 1] });
        if (type === 0x59) keys.push({ t, fifths: (b[p] << 24) >> 24 });
        p += n;
      } else if (status === 0xf0 || status === 0xf7) {
        p += varint();
      } else {
        const type = status >> 4, ch = status & 15, d1 = b[p++];
        const d2 = type === 12 || type === 13 ? 0 : b[p++];
        if (ch === 9) continue; // drums
        const key = ch * 128 + d1;
        if (type === 9 || type === 8) {
          const on = open.get(key);
          if (on) { on.dur = t - on.start; open.delete(key); }
          if (type === 9 && d2 > 0) {
            const n = { midi: d1, start: t, dur: division, part: track * 16 + ch };
            open.set(key, n);
            raw.push(n);
          }
        }
        endTick = Math.max(endTick, t);
      }
    }
    p = end;
    track++;
  }
  const score = { title: '', composer: '', tempo: Math.round(tempo ?? 100), notes: [], measures: [] };
  if (!raw.length) return score;

  // Snap to 16ths or triplet 8ths, whichever fits each beat better
  const k = TPQ / division;
  const onsetsByBeat = new Map();
  for (const n of raw) {
    n.s = n.start * k;
    n.e = (n.start + n.dur) * k;
    const beat = Math.floor(n.s / TPQ);
    if (!onsetsByBeat.has(beat)) onsetsByBeat.set(beat, []);
    onsetsByBeat.get(beat).push(n.s - beat * TPQ);
  }
  const grid = new Map();
  for (const [beat, list] of onsetsByBeat) {
    const err = (g) => list.reduce((s, x) => s + Math.abs(x - Math.round(x / g) * g), 0);
    grid.set(beat, err(16) < err(12) * 0.6 ? 16 : 12);
  }
  const snap = (x) => {
    const beat = Math.floor(x / TPQ), g = grid.get(beat) ?? 12;
    return beat * TPQ + Math.round((x - beat * TPQ) / g) * g;
  };

  // Hands: use two tracks if the file has them, otherwise split by position
  const parts = new Map();
  for (const n of raw) {
    if (!parts.has(n.part)) parts.set(n.part, []);
    parts.get(n.part).push(n.midi);
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const order = [...parts].sort((a, b) => mean(b[1]) - mean(a[1])).map((e) => e[0]);
  const seen = new Map();
  for (const n of raw) {
    const start = snap(n.s);
    const dur = Math.max(snap(n.e) - start, grid.get(Math.floor(start / TPQ)) ?? 12);
    const id = start * 128 + n.midi;
    if (seen.has(id)) { seen.get(id).dur = Math.max(seen.get(id).dur, dur); continue; }
    const note = { midi: n.midi, start, dur, hand: n.part === order[0] ? 'R' : 'L', voice: 1 };
    seen.set(id, note);
    score.notes.push(note);
  }
  if (order.length !== 2) splitHands(score.notes);

  times.sort((x, y) => x.t - y.t);
  keys.sort((x, y) => x.t - y.t);
  const at = (list, t, def) => list.reduce((acc, x) => (x.t * k <= t + 1 ? x : acc), def);
  const total = Math.max(...score.notes.map((n) => n.start + 1));
  for (let t = 0; t < total; ) {
    const { num, den } = at(times, t, { num: 4, den: 4 });
    const len = (num * 4 * TPQ) / den;
    score.measures.push({ start: t, len, num, den, fifths: at(keys, t, { fifths: 0 }).fifths });
    t += len;
  }
  trimEmptyStart(score);
  finish(score);
  let m = 0;
  for (const n of score.notes) {
    while (m < score.measures.length - 1 && score.measures[m + 1].start <= n.start) m++;
    Object.assign(n, spell(n.midi, score.measures[m].fifths));
    n.dur = Math.min(n.dur, score.end - n.start);
  }
  return score;
}

/** One-track files: follow where the hands would naturally sit. */
function splitHands(notes) {
  const groups = new Map();
  for (const n of notes) {
    if (!groups.has(n.start)) groups.set(n.start, []);
    groups.get(n.start).push(n);
  }
  let split = 60;
  for (const [, g] of [...groups].sort((a, b) => a[0] - b[0])) {
    g.sort((a, b) => a.midi - b.midi);
    let cut = g.filter((n) => n.midi < split).length;
    // A group wider than a hand is split at its largest gap
    if (g[g.length - 1].midi - g[0].midi > 14) {
      let best = -1;
      for (let i = 1; i < g.length; i++) {
        const score = g[i].midi - g[i - 1].midi - Math.abs((g[i].midi + g[i - 1].midi) / 2 - split) * 0.5;
        if (best === -1 || score > best) { best = score; cut = i; }
      }
    }
    g.forEach((n, i) => (n.hand = i < cut ? 'L' : 'R'));
    const edge = cut === 0 ? g[0].midi - 5 : cut === g.length ? g[cut - 1].midi + 5 : (g[cut - 1].midi + g[cut].midi) / 2;
    split = Math.min(67, Math.max(53, split * 0.8 + edge * 0.2));
  }
}

function trimEmptyStart(score) {
  const first = Math.min(...score.notes.map((n) => n.start));
  let i = 0;
  while (score.measures[i + 1] && score.measures[i + 1].start <= first) i++;
  if (!i) return;
  const off = score.measures[i].start;
  score.measures = score.measures.slice(i);
  for (const x of [...score.measures, ...score.notes]) x.start -= off;
}

// ---------- MusicXML ----------

export function parseMusicXml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('This MusicXML file is damaged and can’t be read.');
  if (doc.querySelector('score-timewise')) throw new Error('This file is “timewise” MusicXML. Export it again as regular MusicXML.');
  const txt = (el, sel) => el.querySelector(sel)?.textContent.trim() ?? '';
  const num = (el, sel, def = 0) => { const v = parseFloat(txt(el, sel)); return Number.isFinite(v) ? v : def; };

  // The piano part is the first one with two staves, else the first one or two parts
  const parts = [...doc.querySelectorAll('score-partwise > part')];
  if (!parts.length) throw new Error('This file has no music in it.');
  const grand = parts.find((p) => num(p, 'attributes > staves', 1) >= 2);
  const used = grand ? [grand] : parts.slice(0, 2);

  const score = {
    title: txt(doc, 'work > work-title') || txt(doc, 'movement-title'),
    composer: txt(doc, 'identification > creator[type="composer"]'),
    tempo: 0, notes: [], measures: [],
  };

  const bars = []; // written measures, before repeats are played out
  used.forEach((part, pi) => {
    let div = 1, beats = 4, beatType = 4, fifths = 0;
    [...part.children].filter((e) => e.tagName === 'measure').forEach((mEl, mi) => {
      let t = 0, max = 0, lastStart = 0;
      const notes = [];
      const bar = (bars[mi] ||= { notes: [], len: 0 });
      for (const el of mEl.children) {
        const dur = () => Math.round((num(el, 'duration') * TPQ) / div);
        if (el.tagName === 'attributes') {
          div = num(el, 'divisions', div) || 1;
          beats = num(el, 'time > beats', beats);
          beatType = num(el, 'time > beat-type', beatType);
          fifths = num(el, 'key > fifths', fifths);
        } else if (el.tagName === 'backup') t = Math.max(0, t - dur());
        else if (el.tagName === 'forward') t += dur();
        else if (el.tagName === 'direction' || el.tagName === 'sound') {
          const s = el.tagName === 'sound' ? el : el.querySelector('sound[tempo]');
          const bpm = parseFloat(s?.getAttribute('tempo'));
          if (!score.tempo && bpm > 0) score.tempo = Math.round(bpm);
        } else if (el.tagName === 'barline') {
          const r = el.querySelector('repeat')?.getAttribute('direction');
          if (r === 'forward') bar.repeatStart = true;
          if (r === 'backward') bar.repeatEnd = true;
          const e = el.querySelector('ending');
          if (e?.getAttribute('type') === 'start') bar.endingStart = (e.getAttribute('number') || '1').split(/[ ,]+/).map(Number);
          if (e && e.getAttribute('type') !== 'start') bar.endingStop = true;
        } else if (el.tagName === 'note') {
          if (el.querySelector(':scope > grace') || el.querySelector(':scope > cue')) continue;
          const d = dur(), chord = el.querySelector(':scope > chord');
          const start = chord ? lastStart : t;
          if (!chord) { lastStart = t; t += d; }
          max = Math.max(max, t);
          const pitch = el.querySelector(':scope > pitch');
          if (!pitch) continue;
          const step = txt(pitch, 'step'), alter = Math.round(num(pitch, 'alter')), oct = num(pitch, 'octave', 4);
          const staff = grand ? num(el, 'staff', 1) : pi + 1;
          const ties = [...el.querySelectorAll(':scope > tie')].map((x) => x.getAttribute('type'));
          const n = {
            midi: toMidi(step, alter, oct), start, dur: d, hand: staff === 1 ? 'R' : 'L', voice: num(el, 'voice', 1),
            step, alter, oct, tieStart: ties.includes('start'), tieStop: ties.includes('stop'),
          };
          const f = parseInt(txt(el, 'notations > technical > fingering'), 10);
          if (f >= 1 && f <= 5) n.finger = f;
          notes.push(n);
        }
      }
      bar.notes.push(...notes);
      bar.len = Math.max(bar.len, max);
      if (pi === 0) Object.assign(bar, { num: beats, den: beatType, fifths });
    });
  });
  return fromBars(score, bars);
}

/** Put written bars into playing order and join tied notes. Also used for PDF files. */
export function fromBars(score, bars) {
  score.tempo ||= 90;
  let t = 0;
  const open = new Map();
  for (const bar of playOrder(bars)) {
    const len = bar.len || (bar.num * 4 * TPQ) / bar.den;
    score.measures.push({ start: t, len, num: bar.num, den: bar.den, fifths: bar.fifths, ...(bar.doubt && { doubt: true }) });
    for (const src of [...bar.notes].sort((a, b) => a.start - b.start)) {
      const { tieStart, tieStop, ...n } = src;
      n.start += t;
      const key = n.hand + n.midi, held = open.get(key);
      if (tieStop && held && held.start + held.dur === n.start) {
        held.dur += n.dur;
        if (!tieStart) open.delete(key);
      } else {
        score.notes.push(n);
        if (tieStart) open.set(key, n);
      }
    }
    t += len;
  }
  return finish(score);
}

/** Play out repeats and first/second endings. */
function playOrder(bars) {
  let cur = null;
  for (const b of bars) {
    if (b.endingStart) cur = b.endingStart;
    b.endings = cur;
    if (b.endingStop || b.repeatEnd) cur = null;
  }
  const out = [];
  let start = 0, pass = 1;
  for (let i = 0; i < bars.length && out.length < 5000; i++) {
    const b = bars[i];
    if (b.repeatStart && i !== start) { start = i; pass = 1; }
    if (b.endings && !b.endings.includes(pass)) continue;
    out.push(b);
    if (b.repeatEnd) {
      const total = Math.max(2, ...(b.endings ?? []).map((n) => n + 1));
      if (pass < total) { pass++; i = start - 1; } else { start = i + 1; pass = 1; }
    } else if (b.endings && b.endingStop) {
      start = i + 1; // the last ending closes the section
      pass = 1;
    }
  }
  return out;
}

/** .mxl is a zip; find the score inside and unpack it. */
async function readZip(b, want = null) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = b.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('This .mxl file is damaged and can’t be opened.');
  const files = {};
  let p = dv.getUint32(e + 16, true);
  for (let i = dv.getUint16(e + 10, true); i > 0; i--) {
    const nameLen = dv.getUint16(p + 28, true);
    files[new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen))] = {
      method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), at: dv.getUint32(p + 42, true),
    };
    p += 46 + nameLen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  const read = async (f) => {
    const from = f.at + 30 + dv.getUint16(f.at + 26, true) + dv.getUint16(f.at + 28, true);
    const data = b.subarray(from, from + f.size);
    if (f.method === 0) return new TextDecoder().decode(data);
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
  if (want) {
    const name = Object.keys(files).find((n) => want.test(n));
    if (!name) throw new Error('There is no score inside this file.');
    return read(files[name]);
  }
  const container = files['META-INF/container.xml'];
  const listed = container && /full-path="([^"]+)"/.exec(await read(container))?.[1];
  const name = files[listed] ? listed : Object.keys(files).find((n) => /\.(musicxml|xml)$/i.test(n) && !n.startsWith('META-INF'));
  if (!name) throw new Error('There is no score inside this file. Is it an .mxl or .musicxml file?');
  return read(files[name]);
}
