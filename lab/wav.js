// Lab recordings are ordinary WAV files (any player can open them) with one extra chunk, "mzia",
// that holds what was played, what was heard and about which device, as JSON.

/** samples: Float32Array. Stored as 16 bits, scaled up so quiet microphones keep their detail; the scale is kept in meta. */
export function encodeWav(samples, sr, meta) {
  let peak = 1e-9;
  for (const v of samples) if (Math.abs(v) > peak) peak = Math.abs(v);
  const gain = Math.min(1e4, 0.95 / peak);
  const json = new TextEncoder().encode(JSON.stringify({ ...meta, gain }));
  const jsonPad = json.length + (json.length & 1);
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(12 + 24 + 8 + dataBytes + 8 + jsonPad);
  const v = new DataView(buf);
  let p = 0;
  const str = (s) => { for (const c of s) v.setUint8(p++, c.charCodeAt(0)); };
  const u32 = (x) => { v.setUint32(p, x, true); p += 4; };
  const u16 = (x) => { v.setUint16(p, x, true); p += 2; };
  str('RIFF'); u32(buf.byteLength - 8); str('WAVE');
  str('fmt '); u32(16); u16(1); u16(1); u32(sr); u32(sr * 2); u16(2); u16(16);
  str('data'); u32(dataBytes);
  for (const s of samples) { v.setInt16(p, Math.max(-32767, Math.min(32767, Math.round(s * gain * 32767))), true); p += 2; }
  str('mzia'); u32(json.length);
  new Uint8Array(buf, p, json.length).set(json);
  return buf;
}

/** Reads a lab recording, or any 16-bit or float WAV: { samples, sr, meta }. */
export function decodeWav(buf) {
  const v = new DataView(buf);
  const tag = (p) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  let p = 12, fmt, data, meta = {};
  while (p + 8 <= buf.byteLength) {
    const id = tag(p), size = v.getUint32(p + 4, true), at = p + 8;
    if (id === 'fmt ') fmt = { code: v.getUint16(at, true), channels: v.getUint16(at + 2, true), sr: v.getUint32(at + 4, true), bits: v.getUint16(at + 14, true) };
    else if (id === 'data') data = { at, size: Math.min(size, buf.byteLength - at) };
    else if (id === 'mzia') meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, at, size)));
    p = at + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('WAV file without sound');
  const { channels, bits, code, sr } = fmt, step = (bits / 8) * channels, n = Math.floor(data.size / step);
  const samples = new Float32Array(n), gain = meta.gain ?? 1;
  for (let i = 0; i < n; i++) {
    const q = data.at + i * step;
    samples[i] = (code === 3 ? v.getFloat32(q, true) : bits === 16 ? v.getInt16(q, true) / 32767 : bits === 24 ? ((v.getUint8(q) | (v.getUint8(q + 1) << 8) | (v.getInt8(q + 2) << 16)) / 8388607) : v.getInt32(q, true) / 2147483647) / gain;
  }
  return { samples, sr, meta };
}

/** The same lab recording with more facts added to its meta, the sound untouched. */
export function withMeta(buf, extra) {
  const v = new DataView(buf);
  const tag = (p) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
  let p = 12, meta = null, keep = buf.byteLength;
  while (p + 8 <= buf.byteLength) {
    const id = tag(p), size = v.getUint32(p + 4, true);
    if (id === 'mzia') { meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, p + 8, size))); keep = p; break; }
    p += 8 + size + (size & 1);
  }
  const json = new TextEncoder().encode(JSON.stringify({ ...meta, ...extra }));
  const out = new Uint8Array(keep + 8 + json.length + (json.length & 1));
  out.set(new Uint8Array(buf, 0, keep));
  const w = new DataView(out.buffer);
  out.set([0x6d, 0x7a, 0x69, 0x61], keep); // "mzia"
  w.setUint32(keep + 4, json.length, true);
  out.set(json, keep + 8);
  w.setUint32(4, out.length - 8, true);
  return out.buffer;
}
