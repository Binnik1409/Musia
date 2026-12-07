// Talks to the Supabase project that lets several devices record one test together (see supabase/lab.sql).
import { LAB as PROJECT } from './config.js';

// For trying the lab against a test server: localStorage['musia.lab.server'] = '{"url": "...", "key": "..."}'
const LAB = (() => { try { return JSON.parse(localStorage.getItem('musia.lab.server')); } catch { return null; } })() ?? PROJECT;

export const ONLINE = !!(LAB.url && LAB.key);
const base = () => LAB.url.replace(/\/$/, '');
// Old-style keys are tokens and also go in Authorization; new "publishable" keys only in apikey
const headers = (extra = {}) => ({ apikey: LAB.key, ...(LAB.key.startsWith('eyJ') && { Authorization: `Bearer ${LAB.key}` }), ...extra });

async function check(r) {
  if (r.ok) return r;
  const e = await r.json().catch(() => ({}));
  throw new Error(e.message ?? e.error ?? `The server answered ${r.status}`);
}

async function rpc(name, args) {
  const r = await check(await fetch(`${base()}/rest/v1/rpc/${name}`, { method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(args) }));
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

/** A code that is hard to guess but easy to type: 8 letters and digits, without ones that are easily mixed up. */
export function newCode() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789', bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((b) => abc[b % abc.length]).join('');
}

export const create = (code) => rpc('lab_create', { p_code: code });
export const join = (code, name, info) => rpc('lab_join', { p_code: code, p_name: name, p_info: info });
// The server's clock, so that every device can say when things happened in the same time. Each poll gives a
// reading; the one with the quickest answer is the most exact
const clock = { skew: 0, rtt: Infinity };
const localMs = () => performance.timeOrigin + performance.now();
/** Milliseconds on the server's clock at a performance.now() time (default: now). */
export const serverMs = (perf = performance.now()) => performance.timeOrigin + perf + clock.skew;
export const clockKnown = () => clock.rtt < Infinity;

export async function poll(code, device = null, { state = null, level = null, files = null } = {}) {
  const t0 = localMs();
  const r = await rpc('lab_poll', { p_code: code, p_device: device, p_state: state, p_level: level, p_files: files });
  const t1 = localMs();
  // Readings get stale as clocks drift, so an old best one slowly counts for less
  clock.rtt += 2;
  if (r?.now && t1 - t0 < clock.rtt) { clock.rtt = t1 - t0; clock.skew = r.now * 1000 - (t0 + t1) / 2; }
  return r;
}
export const setState = (code, state, step, piece) => rpc('lab_set', { p_code: code, p_state: state, p_step: step, p_piece: piece });
export const leave = (code, device) => rpc('lab_leave', { p_code: code, p_device: device });
export const end = (code) => rpc('lab_end', { p_code: code });

const objectUrl = (path) => `${base()}/storage/v1/object/lab/${path.split('/').map(encodeURIComponent).join('/')}`;

export async function upload(path, buf) {
  await check(await fetch(objectUrl(path), { method: 'POST', headers: headers({ 'Content-Type': 'audio/wav', 'x-upsert': 'true' }), body: buf }));
}
export async function download(path) {
  const r = await check(await fetch(objectUrl(path).replace('/object/lab/', '/object/authenticated/lab/'), { headers: headers() }));
  return r.arrayBuffer();
}
export async function remove(paths) {
  if (!paths.length) return;
  await check(await fetch(`${base()}/storage/v1/object/lab`, { method: 'DELETE', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefixes: paths }) }));
}
