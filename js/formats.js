// MuseScore files (.mscz, .mscx) and ABC notation (.abc), turned into written bars like MusicXML.
import { TPQ, keyAlter, toMidi } from './model.js';
import { fromBars } from './importers.js';

const WHOLE = 4 * TPQ;
const LENGTHS = { long: 16, breve: 8, whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25, '32nd': 0.125, '64th': 0.0625, '128th': 0.03125 };
const fraction = (s) => { const [a, b] = String(s).split('/').map(Number); return b ? a / b : a || 0; };

// ---------- MuseScore ----------

/** The written notes of MuseScore 3 or 4 (.mscx inside an .mscz). */
export function parseMscx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('This MuseScore file is damaged and can’t be read.');
  const root = doc.querySelector('museScore > Score');
  if (!root) throw new Error('This file has no music in it.');
  const version = parseFloat(doc.documentElement.getAttribute('version')) || 0;
  if (version && version < 3) throw new Error('This file is from MuseScore 2 or older. Open it in MuseScore and save it again, or export it as MusicXML.');
  const kids = (el, tag) => [...el.children].filter((c) => c.tagName === tag);
  const kid = (el, tag) => [...el.children].find((c) => c.tagName === tag);
  const val = (el, tag) => kid(el, tag)?.textContent.trim() ?? '';
  const meta = (name) => root.querySelector(`metaTag[name="${name}"]`)?.textContent.trim() ?? '';

  // The piano: the first part with two staves, else the first part
  const parts = kids(root, 'Part');
  if (!parts.length) throw new Error('This file has no music in it.');
  const piano = parts.find((p) => kids(p, 'Staff').length >= 2) ?? parts[0];
  const ids = kids(piano, 'Staff').map((s) => s.getAttribute('id')).slice(0, 2);
  const staves = new Map(kids(root, 'Staff').map((s) => [s.getAttribute('id'), s]));

  const score = { title: meta('workTitle') || root.querySelector('VBox Text text')?.textContent.trim() || '', composer: meta('composer'), tempo: 0, notes: [], measures: [] };
  const bars = [];
  ids.forEach((id, si) => {
    const staff = staves.get(id);
    if (!staff) return;
    const hand = si === 0 ? 'R' : 'L';
    let fifths = 0, num = 4, den = 4;
    kids(staff, 'Measure').forEach((m, mi) => {
      const bar = (bars[mi] ||= { notes: [], len: 0 });
      // The other staff takes the time and key from the first, as a MuseScore file has them there
      if (si > 0 && bar.num) ({ num, den, fifths } = bar);
      const voices = kids(m, 'voice');
      (voices.length ? voices : [m]).forEach((v, vi) => {
        let t = 0, ratio = 1;
        for (const el of v.children) {
          const tag = el.tagName;
          if (tag === 'KeySig') {
            const k = val(el, 'concertKey') || val(el, 'accidental');
            if (k !== '') fifths = +k;
          } else if (tag === 'TimeSig') { num = +val(el, 'sigN') || num; den = +val(el, 'sigD') || den; }
          else if (tag === 'Tempo') { const q = parseFloat(val(el, 'tempo')); if (!score.tempo && q > 0) score.tempo = Math.round(q * 60); }
          else if (tag === 'location') t += fraction(val(el, 'fractions')) * WHOLE;
          else if (tag === 'Tuplet' && kid(el, 'normalNotes')) ratio = (+val(el, 'normalNotes') || 1) / (+val(el, 'actualNotes') || 1);
          else if (tag === 'endTuplet') ratio = 1;
          else if (tag === 'Rest' || tag === 'Chord') {
            const type = val(el, 'durationType');
            const dots = +val(el, 'dots') || 0;
            let d = type === 'measure' ? fraction(val(el, 'duration') || `${num}/${den}`) * WHOLE : (LENGTHS[type] ?? 1) * TPQ * (2 - 1 / 2 ** dots) * ratio;
            d = Math.round(d);
            if (tag === 'Chord') {
              // Grace notes take no time, so they are left out
              if ([...el.children].some((c) => /^(grace|acciaccatura|appoggiatura)/.test(c.tagName))) continue;
              for (const n of kids(el, 'Note')) {
                const pitch = +val(n, 'pitch'), tpc = +val(n, 'tpc');
                if (!(pitch >= 0)) continue;
                const step = Number.isFinite(tpc) && val(n, 'tpc') !== '' ? 'FCGDAEB'[((tpc + 1) % 7 + 7) % 7] : null;
                const alter = step ? Math.floor((tpc + 1) / 7) - 2 : 0;
                const sp = step ?? ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'][pitch % 12];
                const al = step ? alter : [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0][pitch % 12];
                const oct = Math.floor((pitch - al) / 12) - 1;
                const tie = kids(n, 'Spanner').filter((s) => s.getAttribute('type') === 'Tie');
                const note = {
                  midi: toMidi(sp, al, oct), start: t, dur: d, hand, voice: vi + 1, step: sp, alter: al, oct,
                  tieStart: !!kid(n, 'Tie') || tie.some((s) => kid(s, 'next')), tieStop: !!kid(n, 'endSpanner') || tie.some((s) => kid(s, 'prev')),
                };
                const f = parseInt(n.querySelector('Fingering text')?.textContent, 10);
                if (f >= 1 && f <= 5) note.finger = f;
                bar.notes.push(note);
              }
            }
            t += d;
          }
        }
        bar.len = Math.max(bar.len, t);
      });
      const written = m.getAttribute('len');
      bar.len = Math.max(bar.len, written ? 0 : (num * WHOLE) / den);
      if (written) bar.len = Math.max(bar.len, fraction(written) * WHOLE);
      if (si === 0) {
        Object.assign(bar, { num, den, fifths });
        if (kid(m, 'startRepeat')) bar.repeatStart = true;
        if (kid(m, 'endRepeat')) bar.repeatEnd = true;
      }
    });
  });
  if (!bars.length) throw new Error('This file has no music in it.');
  return fromBars(score, bars);
}

// ---------- ABC ----------

const MAJOR = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
const MODES = { '': 0, maj: 0, ion: 0, m: -3, min: -3, aeo: -3, mix: -1, dor: -2, phr: -4, loc: -5, lyd: 1 };
function abcKey(k) {
  const m = /^\s*([A-G])([#b]?)\s*([a-zA-Z]*)/.exec(k);
  if (!m) return 0;
  const mode = MODES[m[3].toLowerCase().slice(0, 3)] ?? (m[3].toLowerCase() === 'm' ? -3 : 0);
  const base = MAJOR[m[1] + m[2]];
  // Keys outside the table, such as G#, come out as their sharp or flat neighbour
  const f = (base ?? (m[2] === '#' ? MAJOR[m[1]] + 7 : MAJOR[m[1]] - 7)) + mode;
  return Math.max(-7, Math.min(7, f));
}
const meterOf = (m) => (m === 'C' ? [4, 4] : m === 'C|' ? [2, 2] : /^(\d+)\/(\d+)/.test(m) ? m.split('/').map((x) => parseInt(x, 10)) : [4, 4]);

/** The first tune in an ABC file. Voices: the first is the right hand, the second the left. */
export function parseAbc(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const start = lines.findIndex((l) => /^X:/.test(l));
  const tune = [];
  for (let i = Math.max(0, start); i < lines.length; i++) {
    if (i > start && start >= 0 && /^X:/.test(lines[i])) break;
    tune.push(lines[i]);
  }
  const score = { title: '', composer: '', tempo: 0, notes: [], measures: [] };
  let meter = [4, 4], unit = 0, fifths = 0, inBody = false;
  const voices = new Map(); // id -> { bars, bar, t, ... }
  const order = [];
  let cur = null;
  const voice = (id) => {
    if (!voices.has(id)) {
      voices.set(id, { bars: [], t: 0, notes: [], acc: new Map(), ties: new Map(), tuplet: null, broken: 1, bass: false });
      order.push(id);
    }
    return voices.get(id);
  };
  const unitLen = () => unit || (meter[0] / meter[1] < 0.75 ? 1 / 16 : 1 / 8);
  const closeBar = (v, how = {}) => {
    if (!v.notes.length && !v.t && !how.force) { Object.assign(v.pending ??= {}, how.next ?? {}); if (how.end) Object.assign(v.bars.at(-1) ?? {}, how.end); return; }
    const bar = { notes: v.notes, len: v.t, num: meter[0], den: meter[1], fifths, ...(v.pending ?? {}), ...(how.end ?? {}) };
    v.bars.push(bar);
    v.notes = []; v.t = 0; v.acc = new Map(); v.pending = { ...(how.next ?? {}) };
  };
  const field = (k, v) => {
    if (k === 'T' && !score.title) score.title = v.trim();
    else if (k === 'C' && !score.composer) score.composer = v.trim();
    else if (k === 'M') meter = meterOf(v.trim());
    else if (k === 'L') unit = fraction(v.trim());
    else if (k === 'Q') {
      const m = /(?:(\d+\/\d+)\s*=\s*)?(\d+)/.exec(v);
      if (m && !score.tempo) score.tempo = Math.round(+m[2] * (m[1] ? fraction(m[1]) * 4 : 1));
    } else if (k === 'K') { fifths = abcKey(v); inBody = true; if (/clef\s*=\s*bass/.test(v) && cur) cur.bass = true; }
    else if (k === 'V') { const [id, ...rest] = v.trim().split(/\s+/); cur = voice(id); if (/clef\s*=\s*bass|bass/.test(rest.join(' '))) cur.bass = true; }
  };

  for (const raw of tune) {
    const line = raw.replace(/%.*$/, '');
    const head = /^([A-Za-z]):(.*)$/.exec(line);
    if (head) {
      if (head[1] === 'w' || head[1] === 'W') continue;
      field(head[1], head[2]);
      continue;
    }
    if (!inBody || !line.trim()) continue;
    cur ??= voice('1');
    let i = 0;
    const s = line;
    const v = () => cur;
    const readLen = () => {
      let m = /^(\d*)(\/*)(\d*)/.exec(s.slice(i));
      i += m[0].length;
      let a = m[1] ? +m[1] : 1, b = 1;
      if (m[2]) b = m[3] ? +m[3] * 2 ** (m[2].length - 1) : 2 ** m[2].length;
      return a / b;
    };
    const readNote = () => {
      let acc = null;
      const a = /^(\^\^|\^|__|_|=)/.exec(s.slice(i));
      if (a) { acc = { '^^': 2, '^': 1, '__': -2, '_': -1, '=': 0 }[a[0]]; i += a[0].length; }
      const ch = s[i++];
      let oct = ch === ch.toUpperCase() ? 4 : 5;
      while (s[i] === "'" || s[i] === ',') oct += s[i++] === "'" ? 1 : -1;
      return { step: ch.toUpperCase(), acc, oct };
    };
    const addNotes = (heads, len) => {
      const vv = v();
      let d = len * unitLen() * WHOLE * vv.broken;
      vv.broken = 1;
      if (vv.tuplet) { d *= vv.tuplet.ratio; if (--vv.tuplet.left <= 0) vv.tuplet = null; }
      // Broken rhythm: a>b makes a longer and b shorter
      const br = /^\s*(>+|<+)/.exec(s.slice(i));
      if (br) {
        i += br[0].length;
        const k = br[1].length, long = 2 - 1 / 2 ** k, short = 1 / 2 ** k;
        d *= br[1][0] === '>' ? long : short;
        vv.broken = br[1][0] === '>' ? short : long;
      }
      d = Math.round(d);
      for (const h of heads) {
        const key = h.step + h.oct;
        const alter = h.acc ?? vv.acc.get(key) ?? keyAlter(h.step, fifths);
        if (h.acc !== null) vv.acc.set(key, h.acc);
        const midi = toMidi(h.step, alter, h.oct);
        const tieStop = vv.ties.has(midi);
        vv.ties.delete(midi);
        vv.notes.push({ midi, start: vv.t, dur: d, hand: 'R', voice: 1, step: h.step, alter, oct: h.oct, tieStart: !!h.tie, tieStop, vid: vv });
        if (h.tie) vv.ties.set(midi, true);
      }
      vv.t += d;
    };
    while (i < s.length) {
      const c = s[i];
      const rest = s.slice(i);
      if (c === ' ' || c === '\t' || c === '\\' || c === '`') { i++; continue; }
      if (c === '"') { const e = s.indexOf('"', i + 1); i = e < 0 ? s.length : e + 1; continue; } // chord names and text
      if (c === '!' || c === '+') { const e = s.indexOf(c, i + 1); i = e < 0 ? s.length : e + 1; continue; } // decorations
      if (c === '{') { const e = s.indexOf('}', i); i = e < 0 ? s.length : e + 1; continue; } // grace notes
      if (/^\[[A-Za-z]:/.test(rest)) { const e = s.indexOf(']', i); field(s[i + 1], s.slice(i + 3, e < 0 ? s.length : e)); i = e < 0 ? s.length : e + 1; continue; }
      if (/^\[\d/.test(rest)) { const m = /^\[([\d,\-]+)/.exec(rest); v().pending = { ...(v().pending ?? {}), endingStart: m[1].split(',').map(Number) }; i += m[0].length; continue; }
      if (/^(:\|:|::|\|\]|\|\||\[\||:\||\|:|\|)\s*(\d[\d,]*)?/.test(rest) && /^[:|[]/.test(rest)) {
        const m = /^(:\|:|::|\|\]|\|\||\[\||:\||\|:|\|)\s*(\d[\d,]*)?/.exec(rest);
        i += m[0].length;
        const bar = m[1], end = {}, next = {};
        if (bar.startsWith(':')) end.repeatEnd = true;
        if (bar.endsWith(':')) next.repeatStart = true;
        if (bar === '||' || bar === '|]') end.endingStop = true;
        if (m[2]) next.endingStart = m[2].split(',').map(Number);
        closeBar(v(), { end, next });
        continue;
      }
      if (c === '(' && /^\(\d/.test(rest)) {
        const m = /^\((\d)(?::(\d*))?(?::(\d*))?/.exec(rest);
        i += m[0].length;
        const p = +m[1], q = m[2] ? +m[2] : { 2: 3, 3: 2, 4: 3, 6: 2, 8: 3 }[p] ?? 2;
        v().tuplet = { ratio: q / p, left: m[3] ? +m[3] : p };
        continue;
      }
      if (c === '[') {
        // A chord: [CEG]2
        const e = s.indexOf(']', i);
        const inner = s.slice(i + 1, e < 0 ? s.length : e);
        i = e < 0 ? s.length : e + 1;
        const heads = [];
        let j = 0, first = null;
        const sub = inner;
        while (j < sub.length) {
          const mm = /^(\^\^|\^|__|_|=)?([A-Ga-g])([',]*)(\d*\/*\d*)(-?)/.exec(sub.slice(j));
          if (!mm) { j++; continue; }
          j += mm[0].length;
          const acc = mm[1] ? { '^^': 2, '^': 1, '__': -2, '_': -1, '=': 0 }[mm[1]] : null;
          let oct = mm[2] === mm[2].toUpperCase() ? 4 : 5;
          for (const o of mm[3]) oct += o === "'" ? 1 : -1;
          if (first === null && mm[4]) { const [a, b] = mm[4].split('/'); first = (a ? +a : 1) / (mm[4].includes('/') ? (b ? +b : 2) : 1); }
          heads.push({ step: mm[2].toUpperCase(), acc, oct, tie: mm[5] === '-' });
        }
        let len = readLen() * (first ?? 1);
        if (s[i] === '-') { i++; for (const h of heads) h.tie = true; }
        if (heads.length) addNotes(heads, len);
        continue;
      }
      if (/^(\^\^|\^|__|_|=)?[A-Ga-g]/.test(rest)) {
        const h = readNote();
        const len = readLen();
        if (s[i] === '-') { i++; h.tie = true; }
        addNotes([h], len);
        continue;
      }
      if (c === 'z' || c === 'x') { i++; const len = readLen(); addNotes([], len); continue; }
      if (c === 'Z' || c === 'X') {
        i++;
        const n = /^\d+/.exec(s.slice(i));
        if (n) i += n[0].length;
        for (let k = 0; k < (n ? +n[0] : 1); k++) { v().t = (meter[0] * WHOLE) / meter[1]; closeBar(v(), { force: true }); }
        continue;
      }
      i++; // slurs, decorations and anything else that doesn't change the notes
    }
  }
  for (const id of order) closeBar(voices.get(id));
  const used = order.map((id) => voices.get(id)).filter((x) => x.bars.some((b) => b.notes.length));
  if (!used.length) throw new Error('This ABC file has no notes in it.');
  // The first voice is the right hand, the second (or one in the bass clef) the left
  const right = used.find((x) => !x.bass) ?? used[0];
  const left = used.find((x) => x !== right);
  const bars = right.bars.map((b) => ({ ...b, notes: [...b.notes] }));
  if (left) left.bars.forEach((b, k) => {
    const into = (bars[k] ||= { ...b, notes: [] });
    into.notes.push(...b.notes.map((n) => ({ ...n, hand: 'L', voice: 1 })));
    into.len = Math.max(into.len, b.len);
  });
  for (const b of bars) for (const n of b.notes) delete n.vid;
  if (!left) {
    // One voice only: low notes go to the left hand
    for (const b of bars) for (const n of b.notes) if (n.midi < 57) n.hand = 'L';
  }
  return fromBars(score, bars);
}
