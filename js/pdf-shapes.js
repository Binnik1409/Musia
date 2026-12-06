// Opens PDF files, and lists every shape that is drawn on a page.
// The program that drew the sheet music has already kept the symbols apart for us:
// each note head, stem and beam is a shape of its own. Scans have no shapes, only a picture.
let lib;
const pdfjs = () => (lib ??= import('../lib/pdfjs/pdf.min.mjs').then((m) => {
  m.GlobalWorkerOptions.workerSrc = new URL('../lib/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  return m;
}).catch((e) => { lib = null; throw e; }));

const SCALE = 4; // pdf.js makes thin lines at least one unit wide, so use small units

// pdf.js hands over each symbol of a font as a finished path. Keep what it was made from.
const PlainPath = globalThis.Path2D;
class NotedPath extends PlainPath {
  constructor(d) {
    super(d);
    if (typeof d === 'string') this.commands = [...d.matchAll(/([MLCQZ])([^MLCQZ]*)/gi)].map(([, c, v]) => [c.toUpperCase(), ...(v.match(/-?[\d.]+(?:e-?\d+)?/gi) ?? []).map(Number)]);
  }
}

/** A drawing surface that writes down what is drawn on it, in page coordinates. */
function recorder(canvas, shapes) {
  const real = canvas.getContext('2d', { willReadFrequently: true });
  let path = [], at = null, first = null;
  const put = (x, y) => { const m = real.getTransform(); return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]; };
  const line = (x, y) => { const p = put(x, y); if (!at) return move(x, y); path.push(['L', ...p]); at = p; };
  const move = (x, y) => { const p = put(x, y); path.push(['M', ...p]); at = first = p; };
  const own = {
    beginPath() { path = []; at = null; },
    moveTo: move,
    lineTo: line,
    bezierCurveTo(a, b, c, d, x, y) { const p = put(x, y); path.push(['C', ...put(a, b), ...put(c, d), ...p]); at = p; },
    quadraticCurveTo(a, b, x, y) { const p = put(x, y); path.push(['Q', ...put(a, b), ...p]); at = p; },
    rect(x, y, w, h) { move(x, y); line(x + w, y); line(x + w, y + h); line(x, y + h); path.push(['Z']); at = first; },
    closePath() { path.push(['Z']); at = first; },
    fill(p) { save('fill', p); },
    stroke(p) { save('stroke', p); },
    fillRect(x, y, w, h) { const keep = path; path = []; at = null; own.rect(x, y, w, h); save('fill'); path = keep; },
    strokeRect() {}, fillText() {}, strokeText() {}, clearRect() {}, clip() {},
    drawImage(img, ...r) {
      // Another surface of this page is put on top: it has been written down already
      if (img?.recorded) return;
      const [x, y, w, h] = r.length >= 8 ? r.slice(4) : [r[0], r[1], r[2] ?? 1, r[3] ?? 1];
      const a = put(x, y), b = put(x + w, y + h);
      shapes.push({ kind: 'image', x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]), y0: Math.min(a[1], b[1]), y1: Math.max(a[1], b[1]) });
    },
  };
  function save(kind, given) {
    const p = given?.commands ? given.commands.map(([c, ...v]) => { const out = [c]; for (let i = 0; i < v.length; i += 2) out.push(...put(v[i], v[i + 1])); return out; }) : path;
    if (!p.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of p) for (let i = 1; i < c.length; i += 2) { x0 = Math.min(x0, c[i]); x1 = Math.max(x1, c[i]); y0 = Math.min(y0, c[i + 1]); y1 = Math.max(y1, c[i + 1]); }
    const style = kind === 'fill' ? real.fillStyle : real.strokeStyle;
    if (typeof style === 'string' && /^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/i.test(style)) return; // white paper
    const m = real.getTransform();
    const pen = kind === 'stroke' ? Math.max(0.1, real.lineWidth * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c))) : 0;
    shapes.push({ kind, path: p, pen, x0: x0 - pen / 2, x1: x1 + pen / 2, y0: y0 - pen / 2, y1: y1 + pen / 2 });
  }
  return new Proxy(real, {
    get: (t, k) => {
      if (k in own) return own[k];
      const v = t[k];
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set: (t, k, v) => { t[k] = v; return true; },
  });
}

/** data: ArrayBuffer. Returns { pages, title, shapes(n), words(n), draw(n, canvas, width), close() }. */
export async function openPdf(data) {
  const { getDocument } = await pdfjs();
  // pdf.js takes the memory for itself, so give it a copy
  const open = (options) => getDocument({ data: data.slice(0), isEvalSupported: false, useSystemFonts: false, ...options }).promise;
  const doc = await open({});
  const info = await doc.getMetadata().catch(() => null);
  let outlines; // the same file once more, with letters and symbols drawn as shapes
  return {
    pages: doc.numPages,
    title: info?.info?.Title ?? '',
    async shapes(n) {
      const all = [];
      class Factory {
        create(w, h) {
          const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, w), height: Math.max(1, h), recorded: true });
          return { canvas, context: recorder(canvas, all) };
        }
        reset(c, w, h) { c.canvas.width = w; c.canvas.height = h; }
        destroy(c) { c.canvas.width = c.canvas.height = 0; }
      }
      outlines ??= await open({ disableFontFace: true, CanvasFactory: Factory });
      const page = await outlines.getPage(n), viewport = page.getViewport({ scale: SCALE });
      const { canvas, context } = new Factory().create(Math.ceil(viewport.width), Math.ceil(viewport.height));
      globalThis.Path2D = NotedPath;
      try { await page.render({ canvasContext: context, viewport }).promise; } finally { globalThis.Path2D = PlainPath; }
      canvas.width = 0;
      return { width: viewport.width, height: viewport.height, shapes: all };
    },
    async words(n) {
      const page = await doc.getPage(n), viewport = page.getViewport({ scale: SCALE });
      const { items } = await page.getTextContent();
      return items.filter((i) => i.str?.trim()).map((i) => {
        const [x, y] = viewport.convertToViewportPoint(i.transform[4], i.transform[5]);
        return { text: i.str.trim(), x, y, w: i.width * SCALE, size: Math.hypot(i.transform[2], i.transform[3]) * SCALE };
      });
    },
    async draw(n, canvas, width) {
      const page = await doc.getPage(n), plain = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: width / plain.width });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    },
    close() { doc.destroy(); outlines?.destroy(); },
  };
}
