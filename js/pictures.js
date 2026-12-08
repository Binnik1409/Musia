// Photos and pictures of sheet music become a PDF, one page per picture, so that they are kept and shown
// like any other sheet music. Musia can't read notes from a picture, so it shows them without listening along.

export const isPicture = (file) => /^image\//.test(file.type) || /\.(jpe?g|png|gif|webp|bmp|heic|heif|avif|tiff?)$/i.test(file.name);

const LONGEST = 2200; // pixels: plenty to read the notes, and the PDF stays well under 10 MB

/** A picture as JPEG bytes, made smaller if it is very large. */
async function asJpeg(file) {
  let img;
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Some browsers only open a picture as an <img>, such as HEIC in Safari
    const url = URL.createObjectURL(file);
    try {
      img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    } catch {
      throw new Error(/\.hei[cf]$/i.test(file.name) ? 'This browser can’t open HEIC pictures. Use JPEG or PNG, or upload from an iPhone.' : 'This picture couldn’t be opened.');
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  const w0 = img.width || img.naturalWidth, h0 = img.height || img.naturalHeight;
  const scale = Math.min(1, LONGEST / Math.max(w0, h0));
  const w = Math.round(w0 * scale), h = Math.round(h0 * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; // transparent parts become paper, not black
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  img.close?.();
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
  if (!blob) throw new Error('This picture couldn’t be opened.');
  return { w, h, bytes: new Uint8Array(await blob.arrayBuffer()) };
}

/** Pictures in the given order, as one PDF file (an ArrayBuffer). */
export async function picturesToPdf(files) {
  const pages = [];
  for (const f of files) pages.push(await asJpeg(f));
  const enc = new TextEncoder();
  const parts = [], offsets = [];
  let size = 0;
  const add = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; };
  const obj = (n, body, stream = null) => {
    offsets[n] = size;
    add(`${n} 0 obj\n${body}\n`);
    if (stream) { add('stream\n'); add(stream); add('\nendstream\n'); }
    add('endobj\n');
  };
  add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length;
  // 1 catalogue, 2 page list, then three objects per page: the page, its picture and what to draw
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${n} >>`);
  pages.forEach((p, i) => {
    const W = 595, H = Math.round((595 * p.h) / p.w); // as wide as A4
    const page = 3 + i * 3, pic = page + 1, draw = page + 2;
    obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${pic} 0 R >> >> /Contents ${draw} 0 R >>`);
    obj(pic, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>`, p.bytes);
    const ops = enc.encode(`q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`);
    obj(draw, `<< /Length ${ops.length} >>`, ops);
  });
  const xref = size, count = 3 + n * 3;
  add(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`);
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const b of parts) { out.set(b, at); at += b.length; }
  return out.buffer;
}
