// Draws a score as real notation on a canvas, using the Bravura music font.
// Distances are in staff spaces ("sp", the gap between two staff lines).
import { keyAlter, measureAt, noteName, stepIndex } from './model.js';

const G = {
  treble: '', bass: '', brace: '',
  head: { 1: '', 2: '', 4: '' },
  rest: { 1: '', 2: '', 4: '', 8: '', 16: '', 32: '', 64: '' },
  flagUp: { 8: '', 16: '', 32: '', 64: '' },
  flagDown: { 8: '', 16: '', 32: '', 64: '' },
  acc: { '-2': '', '-1': '', 0: '', 1: '', 2: '' },
  dot: '', three: '', digit: (d) => String.fromCharCode(0xe080 + d),
};
const FONT = 'Bravura';
const HEAD_W = 1.18, STEM = 3.5;

// ticks -> [note type, dots, triplet]
const VALUES = new Map([
  [288, [1, 1]], [192, [1, 0]], [168, [2, 2]], [144, [2, 1]], [96, [2, 0]], [84, [4, 2]], [72, [4, 1]], [48, [4, 0]],
  [36, [8, 1]], [24, [8, 0]], [18, [16, 1]], [12, [16, 0]], [9, [32, 1]], [6, [32, 0]], [3, [64, 0]],
  [128, [1, 0, 1]], [64, [2, 0, 1]], [32, [4, 0, 1]], [16, [8, 0, 1]], [8, [16, 0, 1]], [4, [32, 0, 1]],
]);
const PLAIN = [192, 144, 96, 72, 48, 36, 24, 18, 12, 9, 6, 3];

/** Break a length into note values that can be written down (tied together). */
function splitLength(d) {
  const out = [];
  while (d > 2) {
    let v = VALUES.has(d) ? d : 0;
    if (!v && d % 3) v = [64, 32, 16, 8, 4].find((x) => x <= d && (d - x) % 3 === 0) ?? 0;
    v ||= PLAIN.find((x) => x <= d);
    out.push(v);
    d -= v;
  }
  return out;
}

const gapWidth = (d) => {
  const x = Math.max(-1.5, Math.log2(d / 12));
  return 2.3 + 0.95 * x + 0.06 * x * x;
};

/** Work out everything about the notation that doesn't depend on screen size. */
export function engrave(score) {
  const staves = [];
  for (const hand of ['R', 'L']) {
    const own = score.notes.filter((n) => n.hand === hand);
    if (!own.length) continue;
    const mean = own.reduce((s, n) => s + n.midi, 0) / own.length;
    const clef = hand === 'R' ? (mean < 52 ? 'bass' : 'treble') : mean > 64 ? 'treble' : 'bass';
    staves.push({ hand, clef, base: clef === 'treble' ? 30 : 18, top: -1.5, bottom: 5.5, tops: [], bottoms: [] });
  }
  const yOf = (staff, idx) => 4 - (idx - staff.base) / 2;

  const bars = score.measures.map((m, i) => ({ ...m, index: i, events: [], lead: new Map(), ticks: new Set([m.start]) }));

  for (const staff of staves) {
    // Cut notes at bar lines
    const perBar = bars.map(() => []);
    for (const n of score.notes) {
      if (n.hand !== staff.hand) continue;
      const end = n.start + n.dur;
      for (let i = measureAt(score, n.start); i < bars.length && bars[i].start < end; i++) {
        const b = bars[i], from = Math.max(n.start, b.start), to = Math.min(end, b.start + b.len);
        perBar[i].push({ note: n, start: from, end: to, tieOut: to < end });
      }
    }

    bars.forEach((bar, i) => {
      const voices = new Map();
      for (const seg of perBar[i]) {
        const v = seg.note.voice;
        if (!voices.has(v)) voices.set(v, new Map());
        const at = voices.get(v);
        if (!at.has(seg.start)) at.set(seg.start, []);
        at.get(seg.start).push(seg);
      }
      const ids = [...voices.keys()].sort((a, b) => a - b);
      const barEnd = bar.start + bar.len;
      if (!ids.length) {
        bar.events.push({ staff, start: bar.start, dur: bar.len, rest: 1, centred: true });
        return;
      }
      ids.forEach((id, vi) => {
        const starts = [...voices.get(id)].sort((a, b) => a[0] - b[0]);
        const list = [];
        let t = bar.start;
        starts.forEach(([start, segs], k) => {
          if (vi === 0 && start > t) addRests(list, staff, bar, t, start);
          const next = starts[k + 1]?.[0] ?? barEnd;
          const dur = Math.min(next - start, Math.max(...segs.map((s) => s.end - s.start)));
          let at = start;
          const pieces = splitLength(Math.max(3, dur));
          pieces.forEach((v, j) => {
            const [type, dots, trip] = VALUES.get(v);
            const heads = segs
              .map((s) => ({
                note: s.note, idx: stepIndex(s.note), y: yOf(staff, stepIndex(s.note)),
                tie: j < pieces.length - 1 || (s.tieOut && start + dur === barEnd),
                first: j === 0 && s.start === s.note.start, dx: 0,
              }))
              .sort((a, b) => a.idx - b.idx);
            list.push({ staff, start: at, dur: v, type, dots, trip, heads, voice: vi });
            at += v;
          });
          t = start + dur;
        });
        if (vi === 0 && t < barEnd) addRests(list, staff, bar, t, barEnd);

        for (const e of list) {
          if (!e.heads) continue;
          const mid = (e.heads[0].y + e.heads.at(-1).y) / 2;
          e.up = ids.length > 1 ? vi === 0 : mid > 2;
        }
        beam(list, bar);
        for (const e of list) if (e.heads) spreadHeads(e);
        bar.events.push(...list);
      });

      // Accidentals: shown only when they differ from the key or an earlier one in the bar
      const state = new Map();
      const own = bar.events.filter((e) => e.staff === staff && e.heads).sort((a, b) => a.start - b.start);
      for (const e of own) {
        const cols = [];
        for (const h of [...e.heads].reverse()) {
          const cur = state.get(h.idx) ?? keyAlter(h.note.step, bar.fifths);
          if (cur === h.note.alter || (!h.first && h.note.start < bar.start)) continue;
          state.set(h.idx, h.note.alter);
          let c = cols.findIndex((last) => last - h.idx >= 6);
          if (c < 0) c = cols.length;
          cols[c] = h.idx;
          h.acc = { glyph: G.acc[h.note.alter], col: c };
        }
        const left = Math.min(0, ...e.heads.map((h) => h.dx));
        bar.lead.set(e.start, Math.max(bar.lead.get(e.start) ?? 0, cols.length * 1.05 - left));
        const lo = e.heads[0].y, hi = e.heads.at(-1).y;
        staff.tops.push(hi - (e.up && e.type > 1 ? STEM + 0.3 : 1));
        staff.bottoms.push(lo + (!e.up && e.type > 1 ? STEM + 0.3 : 1));
      }
      // Two voices meeting on the same or neighbouring lines: nudge the second aside
      for (const e of own) {
        if (!e.voice) continue;
        const other = own.find((o) => o.voice === 0 && o.start === e.start);
        if (other && e.heads.at(-1).idx >= other.heads[0].idx - 1) e.shift = HEAD_W + 0.1;
      }
    });
  }

  // Room above and below each staff. A few notes far away from the rest, often misread from a PDF,
  // would push the music to a corner and make it small, so they may stick out instead.
  for (const staff of staves) {
    const at = (list, q) => list.sort((a, b) => a - b)[Math.floor((list.length - 1) * q)];
    if (staff.tops.length) staff.top = Math.min(staff.top, Math.max(at(staff.tops, 0.01), -8));
    if (staff.bottoms.length) staff.bottom = Math.max(staff.bottom, Math.min(at(staff.bottoms, 0.99), 12));
    delete staff.tops;
    delete staff.bottoms;
  }

  // Horizontal spacing
  let prev = null;
  for (const bar of bars) {
    for (const e of bar.events) if (!e.centred) bar.ticks.add(e.start);
    const ticks = [...bar.ticks].sort((a, b) => a - b);
    bar.newKey = prev && prev.fifths !== bar.fifths;
    bar.newTime = !prev || prev.num !== bar.num || prev.den !== bar.den;
    let x = 0;
    if (bar.newKey) x += Math.max(Math.abs(bar.fifths), 1) + 1;
    if (bar.newTime) x += 2.6;
    bar.head = x;
    x = 0.9;
    bar.cols = ticks.map((t, i) => {
      x += bar.lead.get(t) ?? 0;
      const col = { t, x };
      x += gapWidth((ticks[i + 1] ?? bar.start + bar.len) - t);
      return col;
    });
    bar.body = Math.max(x + 0.3, 5);
    prev = bar;
  }
  return { score, staves, bars };
}

function addRests(list, staff, bar, from, to) {
  if (from === bar.start && to === bar.start + bar.len) {
    list.push({ staff, start: from, dur: bar.len, rest: 1, centred: true });
    return;
  }
  const beat = bar.den === 8 && bar.num % 3 === 0 ? 72 : 48;
  while (to - from > 2) {
    const off = (from - bar.start) % beat;
    const room = off ? Math.min(to - from, beat - off) : to - from;
    if (room <= 2) { from += room; continue; } // too short to write down
    const v = splitLength(room)[0];
    const [type, dots, trip] = VALUES.get(v);
    list.push({ staff, start: from, dur: v, rest: type, dots, trip });
    from += v;
  }
}

/** Notes a second apart can't share one side of the stem. */
function spreadHeads(e) {
  const hs = e.up ? e.heads : [...e.heads].reverse();
  let moved = false;
  for (let i = 1; i < hs.length; i++) {
    moved = Math.abs(hs[i].idx - hs[i - 1].idx) <= 1 && !moved;
    hs[i].dx = moved ? (e.up ? HEAD_W : -HEAD_W) : 0;
  }
}

function beam(list, bar) {
  const compound = bar.den === 8 && bar.num % 3 === 0;
  const unit = compound ? 72 : 48;
  const groups = [];
  let cur = null;
  for (const e of list) {
    const ok = e.heads && e.type >= 8;
    const g = Math.floor((e.start - bar.start) / unit);
    if (ok && cur && cur.g === g) cur.ev.push(e);
    else if (ok) groups.push((cur = { g, ev: [e] }));
    else cur = null;
  }
  // Plain eighths read better in fours when they fill half a 4/4 bar
  if (!compound && bar.num % 2 === 0) {
    for (let i = 0; i + 1 < groups.length; i++) {
      const [a, b] = [groups[i], groups[i + 1]];
      const plain = (x) => x.ev.length === 2 && x.ev.every((e) => e.type === 8 && !e.trip && !e.dots);
      if (a.g % 2 === 0 && b.g === a.g + 1 && plain(a) && plain(b)) { a.ev.push(...b.ev); groups.splice(i + 1, 1); }
    }
  }
  for (const { ev } of groups) {
    if (ev.length < 2) continue;
    const multi = ev.some((e) => e.voice) || list.some((e) => e.voice);
    if (!multi) {
      const far = ev.flatMap((e) => e.heads.map((h) => h.y - 2)).reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
      const up = far > 0;
      for (const e of ev) e.up = up;
    } else for (const e of ev) e.up = ev[0].up;
    for (const e of ev) e.group = ev;
  }
}

// ---------- Drawing ----------

export class SheetView {
  /** mode 'line' scrolls sideways on one endless staff; 'page' wraps like a printed page. */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = null;
    this.pan = 0; // how far the page has been scrolled away from the music, in pixels
    this.options = { names: false, fingers: true };
  }

  setScore(score) {
    this.music = engrave(score);
    this.cam = null;
    this.pan = 0;
    this.layout = null;
  }

  resize(mode) {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.dpr = dpr;
    this.mode = mode;
    this.layout = null;
  }

  #place() {
    const { staves, bars } = this.music;
    let y = 0;
    const roof = this.music.score.chords ? 2.4 : 0; // room for the names of the chords
    y += roof;
    const offsets = staves.map((s) => {
      const isLower = s.hand === 'L', most = this.#maxChord(s);
      const extra = this.options.names ? 1.3 * most : this.options.fingers && this.#hasFingers() ? 0.3 + 1.25 * most : 0;
      y += -s.top + (isLower ? 0.6 : extra);
      const at = y;
      y += s.bottom + (isLower ? extra : 0.6);
      return at;
    });
    const height = y;
    const keyW = (f) => (f ? Math.abs(f) + 0.6 : 0);
    const startW = (f) => 3.6 + keyW(f);
    const systems = [];
    let sp;
    if (this.mode === 'line') {
      sp = Math.max(6, Math.min(this.w > 900 ? 15 : 12, (this.h - 12) / height));
      const sys = { bars: [], x0: startW(bars[0].fifths), stretch: 1, y: Math.max(0, (this.h / sp - height) / 2) };
      let x = sys.x0;
      for (const b of bars) { sys.bars.push({ b, x }); x += b.head + b.body; }
      sys.end = x;
      systems.push(sys);
    } else {
      sp = this.w > 700 ? 10 : 9;
      const W = this.w / sp - 2.4;
      let i = 0, top = 2;
      while (i < bars.length) {
        const sys = { bars: [], x0: startW(bars[i].fifths), y: top };
        let heads = 0, body = 0;
        while (i < bars.length && (!sys.bars.length || sys.x0 + heads + bars[i].head + body + bars[i].body <= W)) {
          sys.bars.push({ b: bars[i] });
          heads += bars[i].head;
          body += bars[i].body;
          i++;
        }
        const s = (W - sys.x0 - heads) / body;
        sys.stretch = i >= bars.length && s > 1.5 ? 1.2 : s;
        let x = sys.x0;
        for (const p of sys.bars) { p.x = x; x += p.b.head + p.b.body * sys.stretch; }
        sys.end = x;
        systems.push(sys);
        top += height + 2.5;
      }
    }
    const where = new Map();
    systems.forEach((s) => s.bars.forEach((p) => where.set(p.b.index, { sys: s, p })));
    this.layout = { offsets, height, systems, sp, where, margin: this.mode === 'line' ? 1 : 1.6 };
  }

  /** The most notes at once on a staff, which need as many lines for their names or fingers. */
  #maxChord(staff) {
    return (staff.most ??= this.music.bars.reduce((m, b) => b.events.reduce((k, e) => Math.max(k, e.staff === staff ? e.heads?.length ?? 0 : 0), m), 1));
  }
  #hasFingers() { return this.music.score.notes.some((n) => n.finger); }

  #colX(p, sys, t) {
    const { b, x } = p;
    const c = b.cols;
    let i = 0;
    while (i < c.length - 1 && c[i + 1].t <= t) i++;
    const x1 = c[i].x, t1 = c[i].t;
    const x2 = c[i + 1]?.x ?? b.body, t2 = c[i + 1]?.t ?? b.start + b.len;
    const f = t2 > t1 ? (t - t1) / (t2 - t1) : 0;
    return x + b.head + (x1 + (x2 - x1) * Math.max(0, f)) * sys.stretch;
  }

  /** state: { pos, look: the point to show instead of pos, colour(note) -> css colour or null, range: [fromBar, toBar] } */
  draw(state, theme) {
    if (!this.music || !this.w) return;
    if (!this.layout) this.#place();
    const { ctx, dpr } = this;
    const { offsets, height, systems, sp, where, margin } = this.layout;
    const { score, bars } = this.music;
    this.theme = theme;
    this.drawn = (this.drawn ?? 0) + 1;
    const pos = Math.min(Math.max(state.pos, 0), score.end);
    const cur = where.get(measureAt(score, Math.min(pos, score.end - 1)));
    const cx = this.#colX(cur.p, cur.sys, pos) + HEAD_W / 2;
    const looking = state.look !== null && state.look !== undefined;

    // Camera follows the music; a finger drag adds a temporary offset
    let want;
    if (this.mode === 'line') want = Math.max(0, (looking ? this.#xOf(state.look) + HEAD_W / 2 : cx) - (this.w / sp) * 0.34);
    else {
      const total = systems.at(-1).y + height + 2;
      want = Math.max(0, Math.min(cur.sys.y - 2, total - this.h / sp));
      if (cur.sys !== systems[0] && this.h / sp > 2.2 * height) want = Math.max(0, Math.min(want, cur.sys.y - height - 4));
    }
    this.cam = this.cam === null || (looking && this.mode === 'line') || Math.abs(want - this.cam) > 400 ? want : this.cam + (want - this.cam) * 0.16;
    const cam = this.cam + this.pan / sp;
    const ox = this.mode === 'line' ? margin - cam : margin;
    const oy = this.mode === 'line' ? 0 : -cam;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme.paper;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.setTransform(dpr * sp, 0, 0, dpr * sp, 0, 0);
    ctx.textBaseline = 'alphabetic';

    const viewW = this.w / sp, viewH = this.h / sp;
    for (const sys of systems) {
      const y0 = sys.y + oy;
      if (y0 > viewH || y0 + height < 0) continue;
      if (sys === cur.sys) {
        ctx.fillStyle = theme.cursor;
        const top = y0 + offsets[0] - 2, bot = y0 + offsets.at(-1) + 6;
        ctx.beginPath();
        ctx.roundRect(ox + cx - 1.3, top, 2.6, bot - top, 0.6);
        ctx.fill();
      }
      this.#lines(sys, ox, y0, viewW);
      for (const p of sys.bars) {
        const left = ox + p.x, right = left + p.b.head + p.b.body * sys.stretch;
        if (right < -3 || left > viewW + 3) continue;
        const outside = state.range && (p.b.index < state.range[0] || p.b.index > state.range[1]);
        ctx.globalAlpha = outside ? 0.28 : 1;
        this.#bar(p, sys, ox, y0, state, p.b.index === bars.length - 1);
        ctx.globalAlpha = 1;
      }
      this.#systemStart(sys, ox, y0);
    }
  }

  #lines(sys, ox, y0, viewW) {
    const { ctx, theme } = this;
    const a = Math.max(ox, -1), b = Math.min(ox + sys.end, viewW + 1);
    ctx.strokeStyle = theme.staff;
    ctx.lineWidth = 0.12;
    ctx.beginPath();
    for (const o of this.layout.offsets) for (let i = 0; i < 5; i++) { ctx.moveTo(a, y0 + o + i); ctx.lineTo(b, y0 + o + i); }
    ctx.stroke();
  }

  #glyph(ch, x, y, size = 4) {
    this.ctx.font = `${size}px ${FONT}`;
    this.ctx.fillText(ch, x, y);
  }

  #keySig(staff, fifths, x, y, natural = 0) {
    const n = fifths || natural;
    const order = n > 0 ? [38, 35, 39, 36, 33, 37, 34] : [34, 37, 33, 36, 32, 35, 31];
    const shift = staff.clef === 'bass' ? 14 : 0;
    for (let i = 0; i < Math.abs(n); i++) {
      const idx = order[i] - shift;
      this.#glyph(fifths ? G.acc[n > 0 ? 1 : -1] : G.acc[0], x + i, y + 4 - (idx - staff.base) / 2);
    }
  }

  #systemStart(sys, ox, y0) {
    const { ctx, theme } = this;
    const { offsets, margin } = this.layout;
    const { staves } = this.music;
    const line = this.mode === 'line';
    let first = sys.bars[0].b, x = ox;
    if (line) {
      // Keep clef and key signature pinned at the left edge while scrolling
      x = Math.max(ox, 0.4);
      if (ox < 0.4) {
        for (const p of sys.bars) if (p.x + ox <= sys.x0) first = p.b;
        const w = x + 3.6 + (first.fifths ? Math.abs(first.fifths) + 0.6 : 0);
        const fade = ctx.createLinearGradient(w - 0.4, 0, w + 1.6, 0);
        fade.addColorStop(0, theme.paper);
        fade.addColorStop(1, theme.paperClear);
        ctx.fillStyle = fade;
        ctx.fillRect(-1, y0 - 1, w + 2.6, this.layout.height + 2);
        ctx.strokeStyle = theme.staff;
        ctx.lineWidth = 0.12;
        ctx.beginPath();
        for (const o of offsets) for (let i = 0; i < 5; i++) { ctx.moveTo(x, y0 + o + i); ctx.lineTo(w + 0.4, y0 + o + i); }
        ctx.stroke();
      }
    }
    ctx.fillStyle = theme.ink;
    staves.forEach((s, i) => {
      const y = y0 + offsets[i];
      this.#glyph(G[s.clef], x + 0.5, y + (s.clef === 'treble' ? 3 : 1));
      this.#keySig(s, first.fifths, x + 3.5, y);
    });
    ctx.fillRect(x - 0.08, y0 + offsets[0], 0.16, offsets.at(-1) + 4 - offsets[0]);
    if (staves.length > 1 && margin > 1.2) {
      const span = offsets[1] + 4 - offsets[0];
      ctx.save();
      ctx.translate(x - 0.35, y0 + offsets[1] + 4);
      ctx.scale(1.1, span / 4);
      ctx.textAlign = 'right';
      this.#glyph(G.brace, 0, 0);
      ctx.restore();
    }
  }

  #bar(p, sys, ox, y0, state, isLast) {
    const { ctx, theme } = this;
    const { offsets } = this.layout;
    const { staves } = this.music;
    const { b } = p;
    for (const c of this.music.score.chords ?? []) {
      if (c.tick < b.start || c.tick >= b.start + b.len) continue;
      ctx.fillStyle = theme.ink;
      ctx.font = '700 2.1px system-ui, sans-serif';
      ctx.fillText(c.name, ox + this.#colX(p, sys, c.tick), y0 + 1.9);
    }
    const right = ox + p.x + b.head + b.body * sys.stretch;
    const top = y0 + offsets[0], bot = y0 + offsets.at(-1) + 4;
    ctx.fillStyle = theme.staff;
    ctx.fillRect(right - (isLast ? 0.9 : 0.16), top, 0.16, bot - top);
    if (isLast) { ctx.fillStyle = theme.ink; ctx.fillRect(right - 0.5, top, 0.5, bot - top); }
    if (b.index % 2 === 0 || this.mode === 'page' || b.doubt) {
      ctx.fillStyle = b.doubt ? theme.wrong : theme.faint;
      ctx.font = `${b.doubt ? '' : 'italic '}1.2px Georgia, serif`;
      // It ends at the bar line, clear of the first note's finger
      ctx.textAlign = 'right';
      if (b.index || b.doubt) ctx.fillText(b.index + 1 + (b.doubt ? ' ?' : ''), ox + p.x + 0.7, top - 0.7);
      ctx.textAlign = 'left';
    }
    ctx.fillStyle = theme.ink;
    let hx = ox + p.x + 0.7;
    if (b.newKey) {
      if (b !== sys.bars[0].b) staves.forEach((s, i) => this.#keySig(s, b.fifths, hx, y0 + offsets[i], this.music.bars[b.index - 1].fifths));
      hx += Math.max(Math.abs(b.fifths), 1) + 1;
    }
    if (b.newTime) {
      ctx.textAlign = 'center';
      staves.forEach((s, i) => {
        const digits = (v) => [...String(v)].map((d) => G.digit(+d)).join('');
        this.#glyph(digits(b.num), hx + 0.8, y0 + offsets[i] + 1);
        this.#glyph(digits(b.den), hx + 0.8, y0 + offsets[i] + 3);
      });
      ctx.textAlign = 'left';
    }
    for (const e of b.events) {
      const y = y0 + offsets[staves.indexOf(e.staff)];
      if (e.rest) { this.#rest(e, p, sys, ox, y); continue; }
      e.seen = this.drawn;
      e.x = ox + this.#colX(p, sys, e.start) + (e.shift ?? 0);
      e.sy = y;
    }
    for (const e of b.events) {
      if (e.heads) this.#event(e, p, sys, ox, state);
    }
    for (const group of new Set(b.events.map((e) => e.group).filter(Boolean))) this.#beams(group);
    for (const e of b.events) if (e.heads) this.#labels(e);
    this.#tuplets(b);
  }

  #rest(e, p, sys, ox, y) {
    const { ctx, theme } = this;
    ctx.fillStyle = theme.soft;
    let x = e.centred ? ox + p.x + p.b.head + (p.b.body * sys.stretch) / 2 - 0.6 : ox + this.#colX(p, sys, e.start);
    // Step aside if the staff's other voice has a note here
    if (p.b.events.some((o) => o.heads && o.staff === e.staff && o.start === e.start)) x += 1.4;
    this.#glyph(G.rest[e.rest], x, y + (e.rest === 1 ? 1 : 2));
    for (let d = 0; d < (e.dots ?? 0); d++) this.#glyph(G.dot, x + 1.5 + d * 0.6, y + 1.5);
  }

  #event(e, p, sys, ox, state) {
    const { ctx, theme } = this;
    const main = state.colour?.(e.heads[0].note) ?? theme.ink;
    e.colour = main;

    // Ledger lines
    ctx.fillStyle = theme.staff;
    const wide = e.type === 1 ? 1.7 : HEAD_W;
    for (const h of e.heads) {
      for (let l = -1; l >= h.y; l--) ctx.fillRect(e.x + h.dx - 0.35, e.sy + l - 0.07, wide + 0.7, 0.14);
      for (let l = 5; l <= h.y; l++) ctx.fillRect(e.x + h.dx - 0.35, e.sy + l - 0.07, wide + 0.7, 0.14);
    }

    const rightmost = Math.max(0, ...e.heads.map((h) => h.dx));
    const leftmost = Math.min(0, ...e.heads.map((h) => h.dx));
    for (const h of e.heads) {
      const y = e.sy + h.y;
      ctx.fillStyle = state.colour?.(h.note) ?? theme.ink;
      this.#glyph(G.head[Math.min(e.type, 4)], e.x + h.dx, y);
      if (h.acc) this.#glyph(h.acc.glyph, e.x + leftmost - 1.15 - h.acc.col * 1.05, y);
      for (let d = 0; d < e.dots; d++) this.#glyph(G.dot, e.x + rightmost + wide + 0.35 + d * 0.6, h.idx % 2 === e.staff.base % 2 ? y - 0.5 : y);
      if (h.tie) this.#tie(e, h, p, sys, ox);
    }

    // Stem, and flag if the note stands alone
    const low = e.heads[0].y, high = e.heads.at(-1).y;
    if (e.type > 1) {
      const sx = e.up ? e.x + HEAD_W - 0.12 : e.x;
      const from = e.sy + (e.up ? low - 0.17 : high + 0.17);
      let tip;
      if (!e.group) {
        tip = e.up ? Math.min(high - STEM, 2) : Math.max(low + STEM, 2);
        ctx.fillStyle = main;
        if (e.type >= 8) this.#glyph((e.up ? G.flagUp : G.flagDown)[e.type], sx, e.sy + tip);
        ctx.fillRect(sx, Math.min(from, e.sy + tip), 0.12, Math.abs(from - e.sy - tip));
        e.tip = tip;
      } else {
        e.stem = { sx, from };
      }
    }

  }

  #labels(e) {
    const { ctx, theme, options } = this;
    const heads = e.heads.filter((h) => h.first);
    if (!heads.length) return;
    const upper = e.staff.hand === 'R';
    ctx.textAlign = 'center';
    const x = e.x + HEAD_W / 2;
    const edge = upper ? Math.min(-0.6, e.heads.at(-1).y - 0.9, (e.tip ?? 0) - 0.2) : Math.max(4.6, e.heads[0].y + 0.9, (e.tip ?? 0) + 0.2);
    const text = options.names ? heads.map((h) => noteName(h.note)) : options.fingers ? heads.map((h) => h.note.finger).filter(Boolean).map(String) : [];
    // In the colour of the hand, so that they aren't taken for bar numbers
    ctx.fillStyle = options.names ? theme.soft : theme.handInk[e.staff.hand];
    ctx.font = `${options.names ? 600 : 700} 1.3px system-ui, sans-serif`;
    text.forEach((s, i) => {
      const y = upper ? edge - 0.3 - i * 1.25 : edge + 1 + (text.length - 1 - i) * 1.25;
      ctx.fillText(s, x, e.sy + y);
    });
    ctx.textAlign = 'left';
  }

  #tie(e, h, p, sys, ox) {
    const { ctx, theme } = this;
    const end = e.start + e.dur, { b } = p;
    let x2;
    if (end < b.start + b.len) x2 = ox + this.#colX(p, sys, end);
    else {
      const next = sys.bars[sys.bars.indexOf(p) + 1];
      x2 = next ? ox + this.#colX(next, sys, end) : ox + sys.end;
    }
    const x1 = e.x + HEAD_W + 0.1, y = e.sy + h.y + (e.up ? 0.6 : -0.6), k = (e.up ? 1 : -1) * Math.min(1.3, 0.5 + (x2 - x1) * 0.06);
    const mx = (x1 + x2) / 2;
    ctx.fillStyle = theme.ink;
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.quadraticCurveTo(mx, y + k * 1.5, x2 - 0.2, y);
    ctx.quadraticCurveTo(mx, y + k * 1.15, x1, y);
    ctx.fill();
  }

  #beams(ev) {
    const { ctx } = this;
    const up = ev[0].up, dir = up ? 1 : -1;
    const a = ev[0], z = ev.at(-1);
    const tipOf = (e) => e.sy + (up ? e.heads.at(-1).y - 3.2 : e.heads[0].y + 3.2);
    const x1 = a.stem.sx, x2 = z.stem.sx;
    const slope = Math.max(-1, Math.min(1, (tipOf(z) - tipOf(a)) * 0.5)) / Math.max(1, x2 - x1);
    // Move the beam out until every stem is long enough
    let off = up ? Infinity : -Infinity;
    for (const e of ev) {
      const at = tipOf(e) - slope * (e.stem.sx - x1);
      off = up ? Math.min(off, at) : Math.max(off, at);
    }
    const yAt = (x) => off + slope * (x - x1);
    for (const e of ev) {
      const y = yAt(e.stem.sx);
      e.tip = y - e.sy;
      ctx.fillStyle = e.colour;
      ctx.fillRect(e.stem.sx, Math.min(e.stem.from, y), 0.12, Math.abs(e.stem.from - y));
    }
    const bar = (xa, xb, level, colour) => {
      const d = level * 0.75 * dir;
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.moveTo(xa, yAt(xa) + d);
      ctx.lineTo(xb, yAt(xb) + d);
      ctx.lineTo(xb, yAt(xb) + d + 0.5 * dir);
      ctx.lineTo(xa, yAt(xa) + d + 0.5 * dir);
      ctx.fill();
    };
    const count = (e) => Math.log2(e.type) - 2;
    const ink = this.theme.ink;
    bar(x1, x2 + 0.12, 0, ink);
    for (let l = 1; l < 4; l++) {
      for (let i = 0; i < ev.length; i++) {
        if (count(ev[i]) <= l) continue;
        let j = i;
        while (j + 1 < ev.length && count(ev[j + 1]) > l) j++;
        if (j > i) bar(ev[i].stem.sx, ev[j].stem.sx + 0.12, l, ink);
        else if (i > 0) bar(ev[i].stem.sx - 1, ev[i].stem.sx + 0.12, l, ink);
        else bar(ev[i].stem.sx, ev[i].stem.sx + 1.1, l, ink);
        i = j;
      }
    }
  }

  #tuplets(b) {
    const groups = new Map();
    for (const e of b.events) {
      if (!e.trip || !e.heads) continue;
      const span = e.dur > 16 ? 96 : 48;
      const key = `${e.staff.hand}${e.voice}${span}-${Math.floor((e.start - b.start) / span)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(e);
    }
    this.ctx.fillStyle = this.theme.soft;
    for (const ev of groups.values()) {
      const x = (ev[0].x + ev.at(-1).x) / 2 + 0.1;
      const tips = ev.map((e) => e.sy + (e.tip ?? (e.up ? -1 : 5)));
      this.#glyph(G.three, x, ev[0].up ? Math.min(...tips) - 0.5 : Math.max(...tips) + 1.8);
    }
  }

  #xOf(tick) {
    const { score } = this.music;
    const t = Math.min(Math.max(tick, 0), score.end - 1);
    const { p, sys } = this.layout.where.get(measureAt(score, t));
    return this.#colX(p, sys, t);
  }

  /** On one long staff: the point that takes the place of tick when the music is dragged dx pixels to the left. */
  shifted(tick, dx) {
    if (!this.layout) return tick;
    const { sp, systems } = this.layout;
    // Near the start the staff stands still, so count from where it begins to move
    const x = Math.max(this.#xOf(tick), (this.w / sp) * 0.34 - HEAD_W / 2) + dx / sp;
    const p = systems[0].bars.findLast((b) => b.x <= x) ?? systems[0].bars[0];
    const { cols, head, body, start, len } = p.b;
    const inside = Math.max(0, x - p.x - head);
    const i = Math.max(0, cols.findLastIndex((c) => c.x <= inside));
    const a = cols[i], bx = cols[i + 1]?.x ?? body, bt = cols[i + 1]?.t ?? start + len;
    return a.t + (bt - a.t) * Math.min(1, Math.max(0, (inside - a.x) / (bx - a.x || 1)));
  }

  /** On a page: scroll, but not past the first or last line. */
  scrollTo(pan) {
    if (!this.layout) return;
    const { sp, systems, height } = this.layout;
    const cam = this.cam * sp, max = (systems.at(-1).y + height + 2) * sp - this.h;
    this.pan = Math.max(-cam, Math.min(Math.max(0, max) - cam, pan));
  }

  /** The note at a place on the screen, or null. */
  noteAt(px, py) {
    if (!this.layout) return null;
    const { sp, systems } = this.layout, x = px / sp, y = py / sp;
    let best = null, near = 1.7;
    for (const s of systems) for (const p of s.bars) for (const e of p.b.events) {
      if (!e.heads || e.seen !== this.drawn) continue; // only what is on the screen now
      for (const h of e.heads) {
        const d = Math.hypot(e.x + HEAD_W / 2 + h.dx - x, e.sy + h.y - y);
        if (d < near) { near = d; best = h.note; }
      }
    }
    return best;
  }

  /** The point in the music at a place on the screen, or null. */
  tickAt(px, py) {
    if (!this.layout) return null;
    const { sp, systems, height, margin } = this.layout;
    const cam = this.cam + this.pan / sp, line = this.mode === 'line';
    const x = px / sp - margin + (line ? cam : 0), y = py / sp + (line ? 0 : cam);
    for (const s of systems) {
      if (!line && (y < s.y - 1 || y > s.y + height + 1)) continue;
      const p = s.bars.find((b) => x >= b.x && x < b.x + b.b.head + b.b.body * s.stretch);
      if (!p) continue;
      const inside = (x - p.x - p.b.head) / s.stretch - HEAD_W / 2;
      return p.b.cols.reduce((a, c) => (Math.abs(c.x - inside) < Math.abs(a.x - inside) ? c : a)).t;
    }
    return null;
  }
}
