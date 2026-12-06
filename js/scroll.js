// Dragging, flinging and press-and-hold on a canvas.
const HOLD = 550; // ms
const STILL = 9; // px a finger may wobble before it counts as a drag

export class Scroller {
  /**
   * allow(x, y): should a touch here scroll?
   * vertical(): which way does it scroll just now?
   * onStart(), onMove(px since onStart), onEnd(): a drag, including the glide after it
   * onTap(x, y) for a short touch
   * onPress(x, y) when a finger rests, onRelease() when it no longer does, onHold(x, y) once it has rested long enough
   */
  constructor(canvas, on) {
    Object.assign(this, { on, touch: null, glide: 0 });
    const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', (e) => {
      const [x, y] = at(e);
      if (this.touch || (e.pointerType === 'mouse' && e.button) || !on.allow(x, y)) return;
      cancelAnimationFrame(this.glide);
      canvas.setPointerCapture(e.pointerId);
      this.touch = { id: e.pointerId, from: on.vertical() ? y : x, vertical: on.vertical(), moved: false, trail: [] };
      on.onPress(x, y);
      this.timer = setTimeout(() => { this.touch = null; on.onRelease(); on.onHold(x, y); }, HOLD);
    });
    canvas.addEventListener('pointermove', (e) => {
      const t = this.touch;
      if (t?.id !== e.pointerId) return;
      const [x, y] = at(e), d = (t.vertical ? y : x) - t.from;
      if (!t.moved && Math.abs(d) > STILL) {
        t.moved = true;
        t.from += Math.sign(d) * STILL; // no jump when the drag begins
        clearTimeout(this.timer);
        on.onRelease();
        on.onStart();
      }
      if (!t.moved) return;
      const px = (t.vertical ? y : x) - t.from;
      t.trail.push([e.timeStamp, px]);
      if (t.trail.length > 6) t.trail.shift();
      on.onMove(px);
    });
    const up = (e) => {
      const t = this.touch;
      if (t?.id !== e.pointerId) return;
      this.touch = null;
      clearTimeout(this.timer);
      on.onRelease();
      if (!t.moved) { if (e.type === 'pointerup') on.onTap?.(...at(e)); return on.onEnd(); }
      const [a, b] = [t.trail[0], t.trail.at(-1)];
      const fresh = b && e.timeStamp - b[0] < 60 && b[0] > a[0];
      this.#fling(b?.[1] ?? 0, fresh ? (b[1] - a[1]) / (b[0] - a[0]) : 0);
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
  }

  #fling(px, speed) {
    let last = null;
    const step = (ms) => {
      const dt = Math.min(50, ms - (last ?? ms));
      last = ms;
      px += speed * dt;
      speed *= Math.exp(-dt / 280);
      if (Math.abs(speed) < 0.05) return this.on.onEnd();
      this.on.onMove(px);
      this.glide = requestAnimationFrame(step);
    };
    this.glide = requestAnimationFrame(step);
  }

  stop() {
    cancelAnimationFrame(this.glide);
    clearTimeout(this.timer);
    this.touch = null;
  }
}
