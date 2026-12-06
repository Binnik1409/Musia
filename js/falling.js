// Coloured bars falling onto a keyboard.
import { TPQ, measureAt, noteName, spell } from './model.js';

const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
const FLASH = 0.35; // seconds a key stays lit after being played

export class FallingView {
  constructor(canvas, { onKey, onKeyUp } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.options = { names: false, fingers: true };
    this.flashes = new Map(); // midi -> { kind, until }
    this.down = new Map();
    canvas.addEventListener('pointerdown', (e) => {
      const r = canvas.getBoundingClientRect();
      const m = this.#hit(e.clientX - r.left, e.clientY - r.top);
      if (m === null) return;
      this.down.set(e.pointerId, m);
      onKey?.(m);
    });
    const up = (e) => {
      if (!this.down.has(e.pointerId)) return;
      onKeyUp?.(this.down.get(e.pointerId));
      this.down.delete(e.pointerId);
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
  }

  /** notes: the ones being practised, in order */
  setScore(score, notes) {
    this.score = score;
    this.notes = notes;
    const own = notes.map((n) => n.midi);
    let lo = Math.min(...own), hi = Math.max(...own);
    // Round out to whole groups of keys, never fewer than about two octaves
    lo -= [0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 5, 6][lo % 12];
    hi += [4, 3, 2, 1, 0, 6, 5, 4, 3, 2, 1, 0][hi % 12];
    while (hi - lo < 23) {
      if (lo > 24 && (lo + hi) / 2 > 62) lo -= lo % 12 === 5 ? 5 : 7;
      else hi += hi % 12 === 4 ? 7 : 5;
    }
    this.need = [Math.max(21, lo), Math.min(108, hi)];
    this.keys = null;
  }

  /** Pixels per tick, and the point in the music at a height on the screen when the keys are at pos. */
  get scale() { return Math.max(0.9, Math.min(1.9, this.top / (TPQ * 5))); }
  tickAt(y, pos) { return pos + (this.top - y) / this.scale; }
  /** The note whose bar is at a place on the screen. */
  noteAt(x, y, pos) {
    const t = this.tickAt(y, pos), slack = 8 / this.scale;
    let best = null, near = 10;
    for (const n of this.notes ?? []) {
      const k = this.keys?.get(n.midi);
      if (!k || n.start > t + slack || n.start + n.dur < t - slack) continue;
      const d = Math.max(0, k.x - x, x - k.x - k.w);
      if (d < near) { near = d; best = n; }
    }
    return best;
  }
  onKeys(y) { return !this.keys || y >= this.top; }

  flash(midi, kind, now) { this.flashes.set(midi, { kind, until: now + FLASH * (kind === 'wrong' ? 1.6 : 1) }); }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    this.keys = null;
  }

  #place() {
    // On a wide screen, show more of the keyboard instead of very wide keys
    let [lo, hi] = this.need;
    const count = () => { let n = 0; for (let m = lo; m <= hi; m++) if (!isBlack(m)) n++; return n; };
    const tall = Math.min(this.h * 0.36, 230), widest = Math.max(this.w < 600 ? 60 : 22, tall / 4.6); // on a phone, large keys are easier to tap
    while (this.w / count() > widest && (lo > 21 || hi < 108)) {
      // Whole groups of keys (C to E, F to B), on the side with the least around the music
      if (hi >= 108 || (lo > 21 && this.need[0] - lo <= hi - this.need[1])) lo = Math.max(21, lo - (lo % 12 === 5 ? 5 : 7));
      else hi = Math.min(108, hi + (hi % 12 === 4 ? 7 : 5));
    }
    while (isBlack(lo)) lo--;
    while (isBlack(hi)) hi++;
    this.lo = lo;
    this.hi = hi;
    const whites = [];
    for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
    // Even a whole piano can be too small for a very wide screen: then it stands in the middle
    const w = Math.min(this.w / whites.length, Math.max(widest, 30)), bw = w * 0.62, left = (this.w - w * whites.length) / 2;
    this.kh = Math.max(56, Math.min(tall, w * 5.2));
    this.top = this.h - this.kh;
    this.keys = new Map();
    whites.forEach((m, i) => this.keys.set(m, { x: left + i * w, w }));
    for (let m = this.lo; m <= this.hi; m++) {
      if (!isBlack(m)) continue;
      const before = this.keys.get(m - 1);
      const edge = before ? before.x + w : left;
      const nudge = { 1: -0.1, 3: 0.1, 6: -0.13, 8: 0, 10: 0.13 }[m % 12] * w;
      this.keys.set(m, { x: edge - bw / 2 + nudge, w: bw, black: true });
    }
  }

  #hit(x, y) {
    if (!this.keys || y < this.top) return null;
    const inside = ([, k]) => x >= k.x && x < k.x + k.w;
    const list = [...this.keys];
    if (y < this.top + this.kh * 0.62) {
      const b = list.find((e) => e[1].black && inside(e));
      if (b) return b[0];
    }
    return list.find((e) => !e[1].black && inside(e))?.[0] ?? null;
  }

  /** state: { pos, now, next: [{midi, hand}], heard: Set of midi } */
  draw(state, theme) {
    if (!this.score || !this.w) return;
    if (!this.keys) this.#place();
    const { ctx, dpr, w, top } = this;
    const { score, notes } = this;
    const ppt = this.scale;
    const yOf = (t) => top - (t - state.pos) * ppt;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme.stage;
    ctx.fillRect(0, 0, w, this.h);

    // Lanes: a line at each C and F, matching the gaps on the keyboard
    for (const [m, k] of this.keys) {
      if (m % 12 === 0 || m % 12 === 5) {
        ctx.fillStyle = m % 12 === 0 ? theme.lane : theme.laneSoft;
        ctx.fillRect(Math.round(k.x), 0, 1, top);
      }
    }
    // Bar lines
    const until = state.pos + top / ppt;
    ctx.font = '500 11px system-ui, sans-serif';
    for (let i = measureAt(score, Math.max(0, state.pos)); i < score.measures.length; i++) {
      const t = score.measures[i].start;
      if (t > until) break;
      const y = yOf(t);
      if (y > top) continue;
      ctx.fillStyle = theme.lane;
      ctx.fillRect(0, Math.round(y), w, 1);
      ctx.fillStyle = theme.stageText;
      ctx.fillText(i + 1, 5, y - 5);
    }

    // Falling notes
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, top);
    ctx.clip();
    ctx.textAlign = 'center';
    for (const n of notes) {
      if (n.start > until) break;
      if (n.start + n.dur < state.pos) continue;
      const k = this.keys.get(n.midi);
      if (!k) continue;
      const pad = k.black ? 0 : Math.min(2, k.w * 0.08);
      const y2 = yOf(n.start), y1 = yOf(n.start + n.dur) + 3;
      const c = theme.hand[n.hand];
      ctx.fillStyle = k.black ? c.dark : c.main;
      const passed = n.start < state.pos - 1;
      ctx.globalAlpha = passed ? 0.45 : 1;
      ctx.beginPath();
      ctx.roundRect(k.x + pad, y1, k.w - pad * 2, Math.max(6, y2 - y1), Math.min(5, k.w * 0.25));
      ctx.fill();
      ctx.globalAlpha = 1;
      const label = this.options.names ? noteName(n) : this.options.fingers ? n.finger : null;
      if (label && y2 - y1 > 13 && k.w > 7) {
        ctx.fillStyle = k.black ? '#fff' : theme.onBar;
        ctx.font = `700 ${Math.min(14, k.w * (this.options.names ? 0.62 : 0.75))}px system-ui, sans-serif`;
        ctx.fillText(label, k.x + k.w / 2, y2 - 5);
      }
    }
    ctx.restore();

    this.#keyboard(state, theme);
  }

  #keyboard(state, theme) {
    const { ctx, top, kh, w } = this;
    const next = new Map((state.next ?? []).map((n) => [n.midi, n.hand]));
    const pressed = new Set(this.down.values());
    const fill = (m, black) => {
      const f = this.flashes.get(m);
      if (f && f.until > state.now) return f.kind === 'wrong' ? theme.wrong : theme.right;
      if (state.heard?.has(m)) return theme.right;
      if (next.has(m)) { const c = theme.hand[next.get(m)]; return black ? c.dark : c.main; }
      if (pressed.has(m)) return black ? '#555c66' : '#cfd4d8';
      return black ? theme.blackKey : theme.whiteKey;
    };
    const bh = kh * 0.62;
    ctx.fillStyle = theme.blackKey;
    ctx.fillRect(0, top, w, kh);
    ctx.textAlign = 'center';
    for (const [m, k] of this.keys) {
      if (k.black) continue;
      ctx.fillStyle = fill(m, false);
      ctx.beginPath();
      ctx.roundRect(k.x + 0.5, top, k.w - 1, kh - 1, [0, 0, 4, 4]);
      ctx.fill();
      const isC = m % 12 === 0;
      if (k.w > 11 && (isC || this.options.names)) {
        ctx.fillStyle = next.has(m) ? theme.onBar : theme.keyText;
        ctx.font = `600 ${Math.min(12, k.w * 0.5)}px system-ui, sans-serif`;
        ctx.fillText(noteName(spell(m, 0)) + (isC ? m / 12 - 1 : ''), k.x + k.w / 2, top + kh - 8);
      }
    }
    for (const [m, k] of this.keys) {
      if (!k.black) continue;
      ctx.fillStyle = theme.blackKey;
      ctx.beginPath();
      ctx.roundRect(k.x, top, k.w, bh, [0, 0, 3, 3]);
      ctx.fill();
      const c = fill(m, true);
      if (c !== theme.blackKey) {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.roundRect(k.x + 1.5, top, k.w - 3, bh - 2, [0, 0, 2, 2]);
        ctx.fill();
      }
    }
    // The strip of red felt that lies behind the keys on a real piano
    ctx.fillStyle = theme.felt;
    ctx.fillRect(0, top - 2, w, 5);
  }
}
