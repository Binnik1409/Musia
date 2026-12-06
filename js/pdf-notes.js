// Reads the notes from the shapes on a page of printed sheet music (see pdf-shapes.js).
//
// First every shape is recognised: lines by their form, symbols by comparing them with the same
// symbols in our own music font. Then they are put together: heads with stems, stems with
// beams, accidentals with heads. Last, the rhythm is worked out bar by bar, by looking for the
// timing in which everything fits: when a note ends, something else begins.
//
// Sizes are in "spaces", the distance between two staff lines.
import { TPQ, keyAlter, toMidi } from './model.js';

const WHOLE = TPQ * 4;
const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

// ---------- Symbols ----------

const SYMBOLS = {
  black: 0xe0a4, half: 0xe0a3, whole: 0xe0a2, treble: 0xe050, bass: 0xe062, alto: 0xe05c,
  sharp: 0xe262, flat: 0xe260, natural: 0xe261, dsharp: 0xe263, dflat: 0xe264,
  rest4: 0xe4e5, rest8: 0xe4e6, rest16: 0xe4e7, rest32: 0xe4e8,
  flag1up: 0xe240, flag1down: 0xe241, flag2up: 0xe242, flag2down: 0xe243, flag3up: 0xe244, flag3down: 0xe245,
  common: 0xe08a, cut: 0xe08b, dot: 0xe1e7,
  // These mean nothing here, but must not be taken for something else
  xF: 0xe522, xP: 0xe520, xM: 0xe521, xTrill: 0xe566, xTurn: 0xe567, xMordent: 0xe56d, xAccent: 0xe4a0, xFermata: 0xe4c0, xPed: 0xe650, xStar: 0xe655, xSegno: 0xe047, xCoda: 0xe048,
};
for (let d = 0; d < 10; d++) SYMBOLS['digit' + d] = 0xe080 + d;
const GRID = 20;

const surface = () => {
  const c = document.createElement('canvas');
  c.width = c.height = GRID;
  return c.getContext('2d', { willReadFrequently: true });
};
/** The shape's form, stretched to a small square. */
function picture(g, draw) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, GRID, GRID);
  draw(g);
  const d = g.getImageData(0, 0, GRID, GRID).data, out = new Float32Array(GRID * GRID);
  let size = 0;
  for (let i = 0; i < out.length; i++) { out[i] = d[i * 4 + 3] / 255; size += out[i] ** 2; }
  size = Math.sqrt(size) || 1;
  return out.map((v) => v / size);
}
const alike = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

let templates;
async function makeTemplates() {
  if (![...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Bravura')) document.fonts.add(new FontFace('Bravura', `url(${new URL('../fonts/Bravura.woff2', import.meta.url)})`));
  await document.fonts.load('40px Bravura');
  const big = document.createElement('canvas').getContext('2d'), g = surface(), px = 60; // pixels per space
  big.canvas.width = big.canvas.height = 12 * px;
  return Object.entries(SYMBOLS).map(([name, code]) => {
    big.clearRect(0, 0, 12 * px, 12 * px);
    big.font = `${4 * px}px Bravura`;
    big.fillText(String.fromCharCode(code), 3 * px, 6 * px);
    const m = big.measureText(String.fromCharCode(code));
    const x = 3 * px - m.actualBoundingBoxLeft, w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
    const y = 6 * px - m.actualBoundingBoxAscent, h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    g.imageSmoothingQuality = 'high';
    return { name, w: w / px, h: h / px, look: picture(g, () => g.drawImage(big.canvas, x, y, w, h, 0, 0, GRID, GRID)) };
  });
}

// ---------- Plain lines and boxes ----------

/** Split what was drawn in one go into separate lines, boxes and symbols. */
function pieces(shapes) {
  const lines = [], symbols = [], boxes = [];
  const bounds = (pts) => ({ x0: Math.min(...pts.map((p) => p[0])), x1: Math.max(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), y1: Math.max(...pts.map((p) => p[1])) });
  for (const s of shapes) {
    if (s.kind === 'image') continue;
    const parts = [];
    for (const c of s.path) { if (c[0] === 'M' || !parts.length) parts.push([]); parts.at(-1).push(c); }
    const straight = parts.map((p) => p.every((c) => c[0] !== 'C' && c[0] !== 'Q'));
    if (s.kind === 'stroke') {
      parts.forEach((p, i) => {
        const pts = p.filter((c) => c[0] !== 'Z').map((c) => c.slice(-2));
        if (pts.length < 2) return;
        const b = bounds(pts), closed = p.at(-1)[0] === 'Z' || (pts.length > 3 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 0.01);
        if (straight[i] && closed) boxes.push({ corners: pts.slice(0, 4), outline: s.pen, x0: b.x0 - s.pen / 2, x1: b.x1 + s.pen / 2, y0: b.y0 - s.pen / 2, y1: b.y1 + s.pen / 2 });
        else if (straight[i]) for (let k = 1; k < pts.length; k++) lines.push({ a: pts[k - 1], b: pts[k], pen: s.pen });
        else symbols.push({ path: p, ...b, curve: true, stroked: true });
      });
      continue;
    }
    const isBox = parts.map((p, i) => straight[i] && new Set(p.filter((c) => c[0] !== 'Z').map((c) => c.slice(1).map((v) => v.toFixed(1)).join())).size <= 4);
    if (isBox.every(Boolean) && parts.length) {
      for (const p of parts) {
        const pts = p.filter((c) => c[0] !== 'Z').map((c) => c.slice(-2));
        if (pts.length > 2) boxes.push({ corners: pts, ...bounds(pts) });
      }
    } else symbols.push({ path: s.path, x0: s.x0, x1: s.x1, y0: s.y0, y1: s.y1 });
  }
  return { lines, boxes, symbols };
}

/** Height of a box at a certain x: [top, bottom]. */
function edgesAt(corners, x) {
  const ys = [];
  for (let i = 0; i < corners.length; i++) {
    const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % corners.length];
    if (Math.abs(ax - bx) < 1e-6 || x < Math.min(ax, bx) - 1e-6 || x > Math.max(ax, bx) + 1e-6) continue;
    ys.push(ay + ((by - ay) * (x - ax)) / (bx - ax));
  }
  return ys.length ? [Math.min(...ys), Math.max(...ys)] : null;
}

/** Thin lines from both strokes and narrow boxes: across, upright, and thick ones (beams). */
function sortLines({ lines, boxes }) {
  const across = [], upright = [], thick = [];
  for (const { a, b, pen } of lines) {
    const w = Math.abs(a[0] - b[0]), h = Math.abs(a[1] - b[1]);
    const y = (a[1] + b[1]) / 2, x = (a[0] + b[0]) / 2;
    if (h < 0.02 * w + 0.5) across.push({ x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y, pen });
    else if (w < 0.02 * h + 0.5) upright.push({ x, y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]), pen });
    if (w > 4 && pen > 4) {
      const [l, r] = a[0] < b[0] ? [a, b] : [b, a];
      thick.push({ x0: l[0], x1: r[0], corners: [[l[0], l[1] - pen / 2], [r[0], r[1] - pen / 2], [r[0], r[1] + pen / 2], [l[0], l[1] + pen / 2]] });
    }
  }
  for (const box of boxes) {
    const w = box.x1 - box.x0, h = box.y1 - box.y0;
    if (w < 0.25 * h) upright.push({ x: (box.x0 + box.x1) / 2, y0: box.y0, y1: box.y1, pen: w });
    else if (h < 0.06 * w && h < 8) across.push({ x0: box.x0, x1: box.x1, y: (box.y0 + box.y1) / 2, pen: h });
    thick.push(box);
  }
  // A box is often filled and outlined, and long lines are drawn in pieces: make one line of them
  const joined = [];
  for (const u of upright.sort((a, b) => a.y0 - b.y0)) {
    const o = joined.findLast((v) => Math.abs(v.x - u.x) < 0.8 && u.y0 < v.y1 + 1 && Math.max(u.pen, v.pen) < 3 * Math.min(u.pen, v.pen) + 5);
    if (o) { o.y1 = Math.max(o.y1, u.y1); o.pen = Math.max(o.pen, u.pen); } else joined.push({ ...u });
  }
  return { across, upright: joined, thick };
}

// ---------- Staves ----------

function findStaves(across) {
  // Pieces of one line may have been drawn separately
  const rows = [];
  for (const l of across.filter((l) => l.x1 - l.x0 > 12).sort((a, b) => a.y - b.y)) {
    const row = rows.findLast((r) => Math.abs(r.y - l.y) < 1.2);
    if (row) { row.parts.push(l); row.y += (l.y - row.y) / row.parts.length; } else rows.push({ y: l.y, parts: [l] });
  }
  const long = rows.map((r) => {
    r.parts.sort((a, b) => a.x0 - b.x0);
    let best = null, cur = null;
    for (const p of r.parts) {
      if (cur && p.x0 < cur.x1 + 4) cur.x1 = Math.max(cur.x1, p.x1);
      else cur = { x0: p.x0, x1: p.x1 };
      if (!best || cur.x1 - cur.x0 > best.x1 - best.x0) best = cur;
    }
    return { y: r.y, ...best };
  }).filter((r) => r.x1 - r.x0 > 200);
  // Five lines of the same length at the same distance. Beams can lie in between.
  const staves = [], taken = new Set();
  for (const l of long) {
    if (taken.has(l)) continue;
    const alike = long.filter((o) => o.y > l.y && !taken.has(o) && Math.abs(o.x0 - l.x0) < 12 && Math.abs(o.x1 - l.x1) < 24);
    for (const second of alike) {
      const sp = second.y - l.y;
      if (sp < 8) continue;
      if (sp > 60) break;
      const five = [l, second, ...[2, 3, 4].map((k) => alike.find((o) => Math.abs(o.y - l.y - k * sp) < 0.1 * sp + 0.5))];
      if (five.some((o) => !o)) continue;
      five.forEach((o) => taken.add(o));
      staves.push({ top: l.y, bottom: five[4].y, sp: (five[4].y - l.y) / 4, x0: Math.min(...five.map((o) => o.x0)), x1: Math.max(...five.map((o) => o.x1)) });
      break;
    }
  }
  return staves;
}

/** Staves that belong together, joined by upright lines. For piano those are two. */
function findSystems(staves, upright) {
  const systems = [];
  const joined = (a, b) => upright.some((u) => u.y0 < a.top + 0.6 * a.sp && u.y1 > b.bottom - 0.6 * b.sp && u.x < a.x0 + (a.x1 - a.x0) * 1.02)
    || upright.filter((u) => u.y0 < a.bottom + 0.4 * a.sp && u.y1 > b.top - 0.4 * b.sp).length > 1;
  for (const s of staves) {
    const last = systems.at(-1);
    if (last && joined(last.at(-1), s) && Math.abs(last[0].x0 - s.x0) < 3 * s.sp) last.push(s);
    else systems.push([s]);
  }
  return systems;
}

// ---------- One system ----------

const CLEF = { // the step on the top line, counted from C0
  treble: 5 * 7 + 3, bass: 3 * 7 + 5, alto: 4 * 7 + 4,
};
const ORDER = { sharp: 'FCGDAEB', flat: 'BEADGCF' };

function readSystem(staves, all, memory) {
  const { sp } = staves[0], top = staves[0].top, bottom = staves.at(-1).bottom;
  const mid = (o) => (o.y0 + o.y1) / 2;
  // Everything between this system and its neighbours
  const inside = (y) => y > all.from && y < all.to;
  const staffAt = (y) => staves.reduce((a, b) => (Math.abs((b.top + b.bottom) / 2 - y) < Math.abs((a.top + a.bottom) / 2 - y) ? b : a));
  const symbols = all.symbols.filter((s) => inside(mid(s)) && s.x1 > staves[0].x0 - sp && s.x0 < staves[0].x1 + sp);
  const of = (...names) => symbols.filter((s) => names.includes(s.name));

  const heads = of('black', 'half', 'whole').filter((h) => !h.small).map((h) => ({ ...h, x: (h.x0 + h.x1) / 2, y: mid(h) }));
  const uprights = all.upright.filter((u) => inside((u.y0 + u.y1) / 2) && u.y1 - u.y0 > 0.9 * sp);

  // Bar lines reach exactly from the first to the last line of a staff and have no heads
  const touches = (u, h) => (Math.abs(u.x - h.x0) < 0.3 * sp || Math.abs(u.x - h.x1) < 0.3 * sp) && h.y > u.y0 - 0.45 * sp && h.y < u.y1 + 0.45 * sp;
  // A real one covers the whole system without a gap. Two stems above each other hardly ever do.
  const covers = (x, y0, y1) => {
    let y = y0 + 0.4 * sp;
    for (const u of uprights.filter((v) => Math.abs(v.x - x) < 0.25 * sp).sort((p, q) => p.y0 - q.y0)) if (u.y0 < y + 0.1 * sp) y = Math.max(y, u.y1);
    return y > y1 - 0.4 * sp;
  };
  const alone = (u) => !heads.some((h) => touches(u, h));
  const lineAt = (whole) => uprights.filter((u) => u.y0 > top - 0.5 * sp && u.y0 < top + 0.4 * sp && u.y1 < bottom + 0.5 * sp
    && (whole ? covers(u.x, top, bottom) : staves.every((s) => covers(u.x, s.top, s.bottom)))
    && (alone(u) || (whole && staves.length > 1 && u.y1 > bottom - 0.4 * sp)));
  let lines = lineAt(true);
  if (lines.filter((u) => u.x > staves[0].x0 + 2 * sp).length < 2) lines = [...lines, ...lineAt(false).filter((u) => !lines.includes(u))];
  const barX = [];
  for (const u of lines.sort((p, q) => p.x - q.x)) {
    const last = barX.at(-1);
    if (last && u.x - last.x1 < 1.1 * sp) { last.x1 = u.x; last.wide ||= u.pen > 0.3 * sp; } else barX.push({ x0: u.x, x1: u.x, wide: u.pen > 0.3 * sp });
  }
  const bars = [];
  let from = staves[0].x0;
  for (const b of barX) {
    if (b.x1 - staves[0].x0 < 1.5 * sp) { from = b.x1; continue; }
    bars.push({ x0: from, x1: b.x0, right: b });
    from = b.x1;
  }
  if (staves[0].x1 - from > 4 * sp) bars.push({ x0: from, x1: staves[0].x1 + sp, open: true });
  const barAt = (x) => bars.findIndex((b) => x >= b.x0 - 0.3 * sp && x < b.x1 + 0.3 * sp);

  // Stems, and the beams and flags on them
  const stems = uprights.filter((u) => u.pen < 0.3 * sp && !barX.some((b) => u.x > b.x0 - 0.1 * sp && u.x < b.x1 + 0.1 * sp)).map((u) => ({ ...u, heads: [] }));
  for (const h of heads) {
    if (h.name === 'whole') continue;
    const near = stems.filter((u) => touches(u, h)).sort((a, b) => {
      // Prefer the stem that ends at this head, on the side where it belongs
      const fit = (u) => { const up = u.y1 - h.y < h.y - u.y0; return (up === Math.abs(u.x - h.x1) < Math.abs(u.x - h.x0) ? 0 : 1) + Math.min(Math.abs(h.y - u.y0), Math.abs(h.y - u.y1)) / (20 * sp); };
      return fit(a) - fit(b);
    });
    h.stem = near[0] ?? null;
    h.stem?.heads.push(h);
  }
  const used = stems.filter((s) => s.heads.length);
  for (const s of used) {
    const hi = Math.min(...s.heads.map((h) => h.y)), lo = Math.max(...s.heads.map((h) => h.y));
    s.up = hi - s.y0 > s.y1 - lo;
    s.tip = s.up ? s.y0 : s.y1;
  }
  const beams = [];
  for (const b of all.thick) {
    const x = (b.x0 + b.x1) / 2, e = edgesAt(b.corners, x);
    if (!e || !inside((e[0] + e[1]) / 2)) continue;
    const thick = e[1] - e[0] + (b.outline ?? 0);
    if (thick < 0.28 * sp || thick > 0.85 * sp || b.x1 - b.x0 < 0.7 * sp) continue;
    if (beams.some((o) => Math.abs(o.x0 - b.x0) < 0.3 * sp && Math.abs(o.x1 - b.x1) < 0.3 * sp && Math.abs(o.y - (e[0] + e[1]) / 2) < 0.2 * sp)) continue;
    const beam = { ...b, y: (e[0] + e[1]) / 2, stems: [] };
    for (const s of used) {
      if (s.x < b.x0 - 0.25 * sp || s.x > b.x1 + 0.25 * sp) continue;
      const at = edgesAt(b.corners, Math.min(b.x1 - 0.01, Math.max(b.x0 + 0.01, s.x)));
      if (at && (at[0] + at[1]) / 2 > s.y0 - 0.5 * sp && (at[0] + at[1]) / 2 < s.y1 + 0.5 * sp) beam.stems.push(s);
    }
    if (beam.stems.length) beams.push(beam);
  }
  for (const s of used) {
    s.beams = beams.filter((b) => b.stems.includes(s));
    const flag = symbols.find((f) => f.name?.startsWith('flag') && !f.small && Math.abs(f.x0 - s.x) < 0.45 * sp && f.y0 < s.tip + 0.8 * sp && f.y1 > s.tip - 0.8 * sp);
    s.tails = s.beams.length || (flag ? +flag.name[4] : 0);
  }
  // Notes under the same beam belong together
  let group = 0;
  for (const b of [...beams].sort((a, c) => c.stems.length - a.stems.length)) {
    const g = b.stems.find((s) => s.group)?.group ?? ++group;
    if (b.stems.length > 1) for (const s of b.stems) s.group ??= g;
  }

  // Events: chords on a stem, whole notes, and rests
  const events = [];
  for (const s of used) {
    const main = s.heads.filter((h) => (s.up ? h.x < s.x : h.x > s.x));
    const x = (main.length ? main : s.heads).reduce((v, h) => v + h.x, 0) / (main.length || s.heads.length);
    const name = s.heads[0].name;
    events.push({ x, heads: s.heads, stem: s, up: s.up, dur: (name === 'half' ? WHOLE / 2 : WHOLE / 4) / 2 ** s.tails, group: s.group });
  }
  for (const h of heads.filter((v) => !v.stem)) {
    if (h.name === 'black') continue; // probably not a note at all
    const dur = h.name === 'whole' ? WHOLE : WHOLE / 2;
    const e = events.find((v) => !v.stem && Math.abs(v.x - h.x) < 1.4 * sp && v.dur === dur && staffAt(v.heads[0].y) === staffAt(h.y));
    if (e) e.heads.push(h); else events.push({ x: h.x, heads: [h], dur, up: true });
  }
  for (const r of of('rest4', 'rest8', 'rest16', 'rest32')) {
    if (r.small) continue;
    const s = staffAt(mid(r));
    if (mid(r) < s.top - 5 * sp || mid(r) > s.bottom + 5 * sp) continue;
    events.push({ x: (r.x0 + r.x1) / 2, rest: true, y: mid(r), staff: s, heads: [], dur: WHOLE / +r.name.slice(4), up: mid(r) < (s.top + s.bottom) / 2 });
  }
  const blocks = [...all.thick, ...symbols.filter((v) => v.block)].filter((b) => inside(mid(b)) && !beams.some((m) => m.x0 === b.x0 && m.y0 === b.y0));
  const seen = [];
  for (const b of blocks) {
    const w = (b.x1 - b.x0) / sp, h = (b.y1 - b.y0) / sp, s = staffAt(mid(b)), y = (mid(b) - s.top) / sp;
    if (w < 0.8 || w > 1.9 || h < 0.3 || h > 0.75 || y < -2 || y > 6 || seen.some((o) => Math.abs(o.x0 - b.x0) < 0.4 * sp && Math.abs(mid(o) - mid(b)) < 0.4 * sp)) continue;
    if (used.some((u) => u.x > b.x0 - 0.2 * sp && u.x < b.x1 + 0.2 * sp && mid(b) > u.y0 - 0.2 * sp && mid(b) < u.y1 + 0.2 * sp)) continue;
    seen.push(b);
    // A whole rest hangs from a line, a half rest sits on one
    const hangs = Math.abs(y - 0.25 - Math.round(y - 0.25)) < Math.abs(y + 0.25 - Math.round(y + 0.25));
    events.push({ x: (b.x0 + b.x1) / 2, rest: true, y: mid(b), staff: s, heads: [], dur: hangs ? WHOLE : WHOLE / 2, fills: hangs, up: y < 2 });
  }

  // Dots behind heads and rests
  const dots = of('dot').map((d) => ({ x: (d.x0 + d.x1) / 2, y: mid(d) }));
  const repeats = new Set();
  for (const b of bars.map((v, i) => [v, i])) for (const side of [-1, 1]) {
    const line = side < 0 ? b[0].right : barX.find((v) => Math.abs(v.x1 - b[0].x0) < 1);
    if (!line) continue;
    const edge = side < 0 ? line.x0 : line.x1;
    const pair = dots.filter((d) => side * (d.x - edge) > 0 && side * (d.x - edge) < 1.3 * sp && staves.some((s) => [1.5, 2.5].some((p) => Math.abs((d.y - s.top) / s.sp - p) < 0.25)));
    if (pair.length < 2 * staves.length) continue;
    pair.forEach((d) => repeats.add(d));
    if (side < 0) b[0].repeatEnd = true; else b[0].repeatStart = true;
  }
  for (const e of events) {
    const rows = e.rest ? [{ x1: e.x + 0.5 * sp, y: e.y }] : e.heads;
    const right = Math.max(...rows.map((h) => h.x1));
    let most = 0;
    for (const h of rows) {
      const behind = dots.filter((d) => !repeats.has(d) && d.x > h.x1 && d.x - right < 1.9 * sp && d.x > right - 0.2 * sp && Math.abs(d.y - h.y) < (e.rest ? 1.1 : 0.7) * sp).map((d) => d.x).sort((p, q) => p - q);
      // Dots above each other belong to other notes of the chord
      most = Math.max(most, behind.filter((x, i) => !i || x - behind[i - 1] > 0.3 * sp).length);
    }
    e.dots = Math.min(2, most);
    if (!e.fills) e.dur *= 2 - 1 / 2 ** e.dots;
  }

  // Clefs, keys and times, from left to right on each staff
  const signs = of('sharp', 'flat', 'natural', 'dsharp', 'dflat').filter((a) => !a.small).map((a) => ({
    ...a, x: (a.x0 + a.x1) / 2, y: a.name.endsWith('flat') ? a.y1 - 0.285 * (a.y1 - a.y0) : mid(a),
  }));
  staves.forEach((s, i) => {
    const on = (o) => staffAt(mid(o)) === s;
    const clefs = of('treble', 'bass', 'alto').filter((c) => on(c) && mid(c) > s.top - 2 * sp && mid(c) < s.bottom + 2 * sp).sort((a, b) => a.x0 - b.x0);
    const mem = (memory[i] ??= { clef: i ? 'bass' : 'treble' });
    s.clefs = [{ x: -Infinity, name: clefs[0] && clefs[0].x0 < s.x0 + 6 * sp ? clefs[0].name : mem.clef }];
    for (const c of clefs) if (c.x0 >= s.x0 + 6 * sp) s.clefs.push({ x: c.x0, name: c.name });
    mem.clef = s.clefs.at(-1).name;
    s.clefEnd = clefs[0] && clefs[0].x0 < s.x0 + 6 * sp ? clefs[0].x1 : s.x0;
  });
  const clefOf = (s, x) => s.clefs.findLast((c) => c.x <= x).name;
  const stepAt = (s, x, y) => CLEF[clefOf(s, x)] - Math.round(((y - s.top) / s.sp) * 2);

  // A key signature follows a clef or bar line and has its signs in the usual order, on every staff
  const keyAfter = (x, gap) => {
    const per = staves.map((s) => {
      const chain = [];
      let edge = x === null ? s.clefEnd : x;
      for (const a of signs.filter((v) => staffAt(v.y) === s && v.x0 > edge - 0.2 * sp).sort((p, q) => p.x0 - q.x0)) {
        if (a.x0 - edge > (chain.length ? 0.9 : gap) * sp) break;
        if (a.name === 'natural' && chain.every((c) => c.name === 'natural')) { chain.push(a); edge = a.x1; continue; }
        const kind = a.name, n = chain.filter((c) => c.name === kind).length;
        if (!ORDER[kind] || STEPS[((stepAt(s, a.x, a.y) % 7) + 7) % 7] !== ORDER[kind][n] || chain.some((c) => c.name !== kind && c.name !== 'natural')) break;
        chain.push(a);
        edge = a.x1;
      }
      return chain;
    });
    const value = (c) => c.filter((a) => a.name === 'sharp').length - c.filter((a) => a.name === 'flat').length;
    const v = per.map(value);
    if (!per.every((c) => c.length) || new Set(v).size > 1) {
      // One staff can be misread: at the start of a line, believe the longer one
      if (x !== null || !per.some((c) => c.length)) return null;
      const best = per.reduce((a, b) => (b.length > a.length ? b : a));
      return { fifths: value(best), signs: per.flat() };
    }
    return { fifths: v[0], signs: per.flat() };
  };
  const inKey = new Set();
  const start = keyAfter(null, 2.2);
  start?.signs.forEach((a) => inKey.add(a));
  if (start) memory.fifths = start.fifths;
  else if (staves.some((s) => s.clefEnd > s.x0)) memory.fifths = 0;
  bars.forEach((b, i) => {
    if (i) {
      const k = keyAfter(b.x0, b.repeatStart ? 3.4 : 1.8);
      // Only naturals: they must cancel the whole key, otherwise they belong to notes
      const cancels = k && (k.fifths || k.signs.length >= staves.length * Math.abs(memory.fifths ?? 0));
      const solid = cancels && k.signs.every((a) => !heads.some((h) => Math.abs(h.y - a.y) < 0.3 * sp && h.x0 - a.x1 < 0.7 * sp && h.x0 > a.x0));
      if (solid) { k.signs.forEach((a) => inKey.add(a)); memory.fifths = k.fifths; }
    }
    b.fifths = memory.fifths ?? 0;
  });

  for (const b of bars) {
    const s = staves[0], near = (o, p) => Math.abs((mid(o) - s.top) / sp - p) < 0.5;
    const big = symbols.filter((o) => /^digit/.test(o.name ?? '') && o.y1 - o.y0 > 1.5 * sp && o.x0 > b.x0 - 0.5 * sp && o.x1 < b.x1 && staffAt(mid(o)) === s);
    const num = big.filter((o) => near(o, 1)).sort((p, q) => p.x0 - q.x0), den = big.filter((o) => near(o, 3)).sort((p, q) => p.x0 - q.x0);
    const c = of('common', 'cut').find((o) => o.x0 > b.x0 - 0.5 * sp && o.x1 < b.x1 && staffAt(mid(o)) === s && near(o, 2));
    const value = (v) => +v.map((o) => o.name[5]).join('');
    if (num.length && den.length && [1, 2, 4, 8, 16].includes(value(den)) && value(num) > 0 && Math.abs(num[0].x0 - den[0].x0) < 1.5 * sp) memory.time = [value(num), value(den)];
    else if (c) memory.time = c.name === 'cut' ? [2, 2] : [4, 4];
    b.time = memory.time ?? null;
  }

  // Accidentals go with the next head at the same height, and hold until the end of the bar
  for (const a of signs) {
    if (inKey.has(a)) continue;
    const h = heads.filter((v) => Math.abs(v.y - a.y) < 0.32 * sp && v.x0 - a.x1 > -0.3 * sp && v.x0 - a.x1 < 4.5 * sp).sort((p, q) => p.x0 - q.x0)[0];
    if (h) h.sign = a.name;
  }
  const ALTER = { sharp: 1, flat: -1, natural: 0, dsharp: 2, dflat: -2 };
  for (const [i, b] of bars.entries()) {
    const now = new Map();
    for (const h of heads.filter((v) => barAt(v.x) === i).sort((p, q) => p.x - q.x)) {
      const s = staffFor(h), n = stepAt(s, h.x, h.y), step = STEPS[((n % 7) + 7) % 7], key = staves.indexOf(s) + ':' + n;
      if (h.sign) now.set(key, ALTER[h.sign]);
      const alter = now.get(key) ?? keyAlter(step, b.fifths), oct = Math.floor(n / 7);
      Object.assign(h, { staff: s, step, alter, oct, midi: toMidi(step, alter, oct), level: n });
    }
  }
  /** Between the staves, ledger lines show to which staff a note belongs; without any, the stem's company does. */
  function staffFor(h) {
    const near = staffAt(h.y);
    if (staves.length < 2 || (h.y > near.top - 0.8 * sp && h.y < near.bottom + 0.8 * sp)) return near;
    const ledgers = all.across.filter((l) => l.x1 - l.x0 < 3.5 * sp && l.x0 < h.x && l.x1 > h.x && inside(l.y));
    const fit = (s) => {
      let n = 0;
      if (h.y > s.bottom) for (let y = s.bottom + sp; y < h.y + 0.3 * sp; y += sp) n += ledgers.some((l) => Math.abs(l.y - y) < 0.25 * sp) ? 1 : -1.5;
      if (h.y < s.top) for (let y = s.top - sp; y > h.y - 0.3 * sp; y -= sp) n += ledgers.some((l) => Math.abs(l.y - y) < 0.25 * sp) ? 1 : -1.5;
      return n;
    };
    const scores = staves.map(fit), best = scores.indexOf(Math.max(...scores));
    return scores[best] > fit(near) ? staves[best] : near;
  }

  // Put the events in their bars
  bars.forEach((b) => (b.events = []));
  for (const e of events) {
    const i = barAt(e.x);
    if (i < 0) continue;
    e.staff ??= e.heads[0].staff;
    if (!e.rest) e.heads = e.heads.filter((h) => h.midi >= 21 && h.midi <= 108);
    if (e.rest || e.heads.length) bars[i].events.push(e);
  }
  // Curves that may be ties
  const curves = all.symbols.filter((c) => inside(mid(c)) && !c.name && c.x1 - c.x0 > 0.8 * sp && c.y1 - c.y0 < 2.6 * sp && c.path.some((p) => p[0] === 'C')).map((c) => {
    const pts = c.path.filter((p) => p.length > 2).map((p) => p.slice(-2));
    const l = pts.reduce((a, p) => (p[0] < a[0] ? p : a)), r = pts.reduce((a, p) => (p[0] > a[0] ? p : a));
    return { x0: l[0], y0: l[1], x1: r[0], y1: r[1] };
  }).filter((c) => Math.abs(c.y0 - c.y1) < 0.5 * sp);
  const small = symbols.filter((o) => /^digit[36]$/.test(o.name ?? '') && o.y1 - o.y0 < 1.6 * sp).map((o) => ({ n: +o.name[5], x: (o.x0 + o.x1) / 2, y: mid(o) }));
  return { bars, curves, small, sp, staves, top, bottom };
}

// ---------- Rhythm ----------

/**
 * Give every event in the bar a start. Everything in one column starts together. The next column
 * starts when one of the sounding notes ends; we try all possibilities and keep the one in which
 * the fewest things are left hanging and the bar is filled exactly.
 */
function timeBar(events, sp, length, scale) {
  const list = events.filter((e) => !e.fills).sort((a, b) => a.x - b.x);
  if (!list.length) return { cost: 0, end: length, starts: new Map() };
  const dur = (e) => e.dur * (scale?.get(e) ?? 1);
  const columns = [];
  for (const e of list) {
    const last = columns.at(-1);
    if (last && e.x - last.x < 0.5 * sp) last.events.push(e); else columns.push({ x: e.x, events: [e] });
  }
  let states = [{ t: 0, cost: 0, ends: [], starts: [] }];
  columns.forEach((c, i) => {
    const next = [];
    for (const s of states) {
      const ends = [...s.ends, ...c.events.map((e) => s.t + dur(e))], starts = [...s.starts, s.t];
      const after = columns[i + 1];
      if (!after) {
        const end = Math.max(...ends);
        // Each voice should reach the end of the bar
        const short = ends.filter((v) => v < end - 1).length - countFollowed(ends, starts, end);
        next.push({ ...s, ends, starts, end, cost: s.cost + Math.max(0, short) * 0.4 + (length ? (Math.abs(end - length) > 1 ? 2.5 + Math.abs(end - length) / length : 0) : 0) });
        continue;
      }
      const times = new Set(ends.filter((v) => v > s.t + 0.5 && (!length || v < length - 0.5)));
      if (after.x - c.x < 1.5 * sp) times.add(s.t); // two voices side by side
      if (!times.size) times.add(Math.max(...ends));
      for (const t of times) {
        const passed = ends.filter((v) => v > s.t + 0.5 && v < t - 0.5).length;
        next.push({ t, starts, ends, cost: s.cost + passed * 1.2 + (t === s.t ? 0.35 : 0) });
      }
    }
    // Keep the best for each moment
    const best = new Map();
    for (const s of next) { const k = Math.round((s.end ?? s.t) * 2); if (!best.has(k) || best.get(k).cost > s.cost) best.set(k, s); }
    states = [...best.values()].sort((a, b) => a.cost - b.cost).slice(0, 40);
  });
  const win = states[0], starts = new Map();
  columns.forEach((c, i) => c.events.forEach((e) => starts.set(e, win.starts[i])));
  return { cost: win.cost, end: win.end, starts, dur };
}
/** How many notes ended exactly where another began. */
function countFollowed(ends, starts, end) {
  return ends.filter((v) => v < end - 1 && starts.some((s) => Math.abs(s - v) < 1)).length;
}

/** Three notes in the time of two: groups under a beam that may be triplets. */
function tripletGuesses(events, small, sp) {
  const groups = new Map();
  for (const e of events) if (e.group) { if (!groups.has(e.group)) groups.set(e.group, []); groups.get(e.group).push(e); }
  const all = [...groups.values()].map((g) => {
    const x0 = Math.min(...g.map((e) => e.x)), x1 = Math.max(...g.map((e) => e.x)), tips = g.map((e) => e.stem.tip);
    const y0 = Math.min(...tips) - 3 * sp, y1 = Math.max(...tips) + 3 * sp, shortest = Math.min(...g.map((e) => e.dur));
    const total = g.reduce((s, e) => s + e.dur, 0) / shortest;
    return { g, fits: Number.isInteger(total) && total % 3 === 0, marked: small.some((d) => d.x > x0 - 0.5 * sp && d.x < x1 + 0.5 * sp && d.y > y0 && d.y < y1 && Math.abs(d.x - (x0 + x1) / 2) < 1.3 * sp) };
  }).filter((v) => v.fits);
  const make = (list) => new Map(list.flatMap((v) => v.g.map((e) => [e, 2 / 3])));
  const guesses = [null];
  const marked = all.filter((v) => v.marked);
  if (marked.length) guesses.push(make(marked));
  if (all.length) {
    guesses.push(make(all));
    for (const staff of new Set(all.map((v) => v.g[0].staff))) guesses.push(make(all.filter((v) => v.g[0].staff === staff)));
    if (all.length < 7) for (const v of all) guesses.push(make([v]));
  }
  return guesses;
}

// ---------- The whole piece ----------

/**
 * pdf: from openPdf. Returns { bars, doubtful: [bar], words } with bars ready for importers.js,
 * or null when the pages hold pictures instead of notes.
 */
export async function readNotes(pdf, progress = () => {}, trace = null) {
  templates ??= await makeTemplates();
  const g = surface(), memory = [], bars = [], doubtful = [], ties = [];
  for (let n = 1; n <= pdf.pages; n++) {
    progress((n - 1) / pdf.pages);
    const { shapes } = await pdf.shapes(n);
    const raw = pieces(shapes), { across, upright, thick } = sortLines(raw);
    const staves = findStaves(across);
    if (!staves.length) continue;
    const text = (await pdf.words(n)).filter((w) => /[a-zà-ÿ]{3}/i.test(w.text));
    const sp = staves[0].sp, known = new Map();
    const symbols = raw.symbols;
    for (const s of symbols) {
      const w = (s.x1 - s.x0) / sp, h = (s.y1 - s.y0) / sp;
      if (s.stroked || w > 5 || h > 9 || w < 0.1 || h < 0.1) continue;
      const key = s.path.map((c) => c[0] + c.slice(1).map((v, i) => Math.round((v - (i % 2 ? s.y0 : s.x0)) * 1.5)).join()).join('');
      if (!known.has(key)) known.set(key, recognise(s, w, h, g));
      Object.assign(s, known.get(key));
      // Letters can look like notes or numbers, but not like rests or clefs
      if (/^(black|half|whole|dot|digit|common|cut|flat)/.test(s.name ?? '') && text.some((w) => s.x0 > w.x - 1 && s.x1 < w.x + w.w + 1 && s.y1 < w.y + w.size * 0.4 && s.y0 > w.y - w.size)) s.name = 'other';
    }
    const systems = findSystems(staves, upright).map((s) => (s.length > 2 ? s.slice(-2) : s));
    systems.forEach((sys, i) => {
      const before = systems[i - 1]?.at(-1).bottom, after = systems[i + 1]?.[0].top;
      const from = before === undefined ? sys[0].top - 9 * sp : (before + sys[0].top) / 2, to = after === undefined ? sys.at(-1).bottom + 9 * sp : (sys.at(-1).bottom + after) / 2;
      const r = readSystem(sys, { symbols, across, upright, thick, from, to }, memory);
      let carry = false;
      for (const b of r.bars) {
        // Nothing in it, not even a rest: the space before a repeat sign, or after the last line
        if (!b.events.length) { carry ||= b.repeatStart; if (b.repeatEnd && bars.length) bars.at(-1).repeatEnd = true; continue; }
        if (carry) { b.repeatStart = true; carry = false; }
        const [num, den] = b.time ?? [4, 4], length = (WHOLE * num) / den;
        let best = null;
        for (const scale of tripletGuesses(b.events, r.small, r.sp)) {
          const t = timeBar(b.events, r.sp, length, scale);
          t.cost += scale ? 0.3 : 0;
          if (!best || t.cost < best.cost) best = t;
        }
        // A bar that is shorter but complete in itself: an upbeat, or a bar split by a repeat
        let end = length;
        if (best.cost > 0.5) {
          const own = timeBar(b.events, r.sp, 0, null);
          if (own.cost < 0.3 && own.end < length - 1) { best = own; end = own.end; }
        }
        const notes = [];
        const overlap = new Map();
        for (const e of b.events) {
          if (e.rest) continue;
          const start = best.starts.get(e), dur = best.dur(e), s = r.staves.indexOf(e.staff);
          (overlap.get(s) ?? overlap.set(s, []).get(s)).push([start, start + dur, e]);
        }
        const twoVoices = [...overlap].filter(([, v]) => v.some((a) => v.some((c) => a !== c && a[0] < c[1] - 1 && c[0] < a[1] - 1 && (a[0] !== c[0] || a[1] !== c[1])))).map(([s]) => s);
        for (const e of b.events) {
          if (e.rest) continue;
          const start = Math.round(best.starts.get(e)), dur = Math.max(3, Math.round(best.dur(e)));
          for (const h of e.heads) {
            const s = r.staves.indexOf(h.staff);
            notes.push({
              midi: h.midi, start, dur: Math.min(dur, Math.max(3, end - start)), hand: s ? 'L' : 'R', voice: twoVoices.includes(s) && !e.up ? 2 : 1,
              step: h.step, alter: h.alter, oct: h.oct, at: { n, x0: h.x0, x1: h.x1, y: h.y, system: bars.length, sys: `${n}.${i}` },
            });
          }
        }
        const bar = { notes, len: Math.round(end), num, den, fifths: b.fifths, repeatStart: b.repeatStart, repeatEnd: b.repeatEnd };
        trace?.push({ bar: bars.length + 1, cost: +best.cost.toFixed(2), end, clefs: r.staves.map((v) => v.clefs.map((c) => c.name).join('>')).join('/'), events: b.events.map((e) => `${((e.x - b.x0) / r.sp).toFixed(1)}${e.staff === r.staves[0] ? 'u' : 'l'}${e.rest ? 'R' : e.heads.map((h) => h.midi).join('+')}=${(e.dur / 12).toFixed(2)}@${((best.starts.get(e) ?? -12) / 12).toFixed(2)}${e.group ? 'g' + e.group : ''}`).sort((p, q) => parseFloat(p) - parseFloat(q)).join('  ') });
        if (best.cost > 0.9) { doubtful.push(bars.length); bar.doubt = true; }
        bars.push(bar);
      }
      ties.push({ id: `${n}.${i}`, curves: r.curves, sp: r.sp, x0: sys[0].x0, x1: sys[0].x1 });
    });
    await new Promise((ok) => setTimeout(ok));
  }
  if (!bars.length || !bars.some((b) => b.notes.length)) return null;
  joinTies(bars, ties);
  // A metronome mark such as "= 120"
  const tempo = (await pdf.words(1)).map((w) => /=\s*(?:ca?\.?\s*)?(\d{2,3})\b/.exec(w.text)?.[1]).map(Number).find((v) => v >= 30 && v <= 260);
  return { bars, doubtful, tempo: tempo ?? 0 };
}

/** How alike a shape must be. Fonts differ most in the large, ornate symbols, which are easy to tell apart by size. */
const LIMIT = (name) => (/^(treble|bass|alto)$/.test(name) ? 0.55 : /^(rest|flag)/.test(name) ? 0.68 : 0.8);
let seenSymbols = null;
export const watchSymbols = (list) => (seenSymbols = list); // for finding mistakes

function recognise(s, w, h, g) {
  const look = picture(g, () => {
    g.setTransform(GRID / (s.x1 - s.x0), 0, 0, GRID / (s.y1 - s.y0), (-s.x0 * GRID) / (s.x1 - s.x0), (-s.y0 * GRID) / (s.y1 - s.y0));
    g.beginPath();
    for (const [c, ...v] of s.path) {
      if (c === 'M') g.moveTo(...v); else if (c === 'L') g.lineTo(...v); else if (c === 'C') g.bezierCurveTo(...v); else if (c === 'Q') g.quadraticCurveTo(...v); else g.closePath();
    }
    g.fill();
  });
  let name, small = false, top = -1;
  const near = [];
  for (const t of templates) {
    const rw = w / t.w, rh = h / t.h, size = Math.sqrt(rw * rh), bend = Math.abs(Math.log(rw / rh));
    // Grace notes and cue notes are about two thirds of the size
    const least = t.name === 'dot' ? 0.6 : /^digit/.test(t.name) ? 0.4 : 0.5;
    if (size < least || size > (t.name === 'dot' ? 1.5 : 1.35) || bend > 0.45) continue;
    const v = alike(look, t.look) - 0.25 * bend - (size > 0.82 || /^digit|^dot/.test(t.name) ? 0.15 * Math.abs(Math.log(size)) : 0.06);
    near.push([t.name, +v.toFixed(2)]);
    if (v > LIMIT(t.name) && v > top) { top = v; name = t.name; small = size < 0.82 && !/^digit|^dot/.test(t.name); }
  }
  // A filled block can be a half or whole rest
  const block = !name && alike(look, new Float32Array(GRID * GRID).fill(1 / GRID)) > 0.985 && w > 0.8 && w < 1.9 && h > 0.3 && h < 0.75;
  seenSymbols?.push({ name: name ?? '-', w: +w.toFixed(2), h: +h.toFixed(2), near: near.sort((p, q) => q[1] - p[1]).slice(0, 3).join(' ') });
  return { name: name?.startsWith('x') ? 'other' : name, small, block };
}

/** Join notes of the same pitch that are connected by a curve. */
function joinTies(bars, systems) {
  const all = [];
  let t = 0;
  for (const b of bars) { for (const n of b.notes) all.push(Object.assign(n, { when: t + n.start, bar: b })); t += b.len; }
  for (const sys of systems) for (const c of sys.curves) {
    const { sp } = sys;
    const near = (n, x, y, side) => n.at.sys === sys.id && Math.abs((side > 0 ? n.at.x1 : n.at.x0) - x) < 1.3 * sp && Math.abs(n.at.y - y) < 1.5 * sp;
    const from = all.filter((n) => near(n, c.x0, c.y0, 1)).sort((p, q) => Math.abs(p.at.y - c.y0) - Math.abs(q.at.y - c.y0));
    const to = all.filter((n) => near(n, c.x1, c.y1, -1));
    for (const a of from) {
      let b = to.find((n) => n.midi === a.midi && n.hand === a.hand && Math.abs(a.when + a.dur - n.when) < 2 && !n.tieStop);
      // The curve can run off the end of the line and go on in the next one
      if (!b && c.x1 > sys.x1 - 2.5 * sp) b = all.find((n) => n.midi === a.midi && n.hand === a.hand && Math.abs(a.when + a.dur - n.when) < 2 && n.at.sys !== sys.id);
      if (b && !a.tieStart) { a.tieStart = true; b.tieStop = true; break; }
    }
  }
  for (const n of all) { delete n.when; delete n.bar; delete n.at; }
}
