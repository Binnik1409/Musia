// The community library: songs that members share with each other. Talks to Supabase directly.
import { PROJECT } from './community-config.js';

const KEEP = 'fermata.community';
export const COMMUNITY = !!(PROJECT.url && PROJECT.key);

let me = null; // { access, refresh, until, id, name, admin }
try { me = JSON.parse(localStorage.getItem(KEEP)); } catch { /* nothing stored */ }
const keep = () => { try { if (me) localStorage.setItem(KEEP, JSON.stringify(me)); else localStorage.removeItem(KEEP); } catch { /* storage blocked */ } };

export const member = () => (me?.name ? { id: me.id, name: me.name, admin: me.admin } : null);

const OFFLINE = 'Couldn’t reach the community. Check that you are online and try again.';

async function call(path, { method = 'GET', body, headers = {}, auth = true, raw = false } = {}) {
  if (auth) await freshen();
  let r;
  try {
    r = await fetch(PROJECT.url.replace(/\/$/, '') + path, {
      method,
      headers: { apikey: PROJECT.key, ...(auth && { Authorization: `Bearer ${me.access}` }), ...(body && !raw && { 'Content-Type': 'application/json' }), ...headers },
      body: raw || !body ? body : JSON.stringify(body),
    });
  } catch { throw new Error(OFFLINE); }
  if (r.ok) return r;
  const e = await r.json().catch(() => ({}));
  throw Object.assign(new Error(e.message ?? e.msg ?? e.error_description ?? `Error ${r.status}`), { status: r.status, server: true });
}

function signedIn(s) {
  me = { ...me, access: s.access_token, refresh: s.refresh_token, until: Date.now() + s.expires_in * 1000, id: s.user.id };
  keep();
}
let refreshing;
/** The pass to the server is valid for an hour; get a new one when it runs out. */
async function freshen() {
  if (!me?.access) throw new Error('Join the community first.');
  if (Date.now() < me.until - 60000) return;
  refreshing ??= call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: me.refresh }, auth: false })
    .then(async (r) => signedIn(await r.json()))
    .catch((e) => { if (e.server && e.status < 500 && e.status !== 429) { me = null; keep(); throw new Error('You have been signed out of the community. Join again with a new invitation.'); } throw e; })
    .finally(() => (refreshing = null));
  await refreshing;
}

/** Become a member with an invitation. */
export async function join(invite, name) {
  if (!me?.access) signedIn(await (await call('/auth/v1/signup', { method: 'POST', body: { data: {} }, auth: false })).json());
  try {
    await call('/rest/v1/rpc/join_community', { method: 'POST', body: { invite, member_name: name } });
  } catch (e) {
    throw new Error(/not valid/.test(e.message) ? 'That invitation isn’t valid. It may have been used already, or be older than 30 days.' : e.message);
  }
  const [row] = await (await call(`/rest/v1/members?select=name,admin&user_id=eq.${me.id}`)).json();
  Object.assign(me, { name: row.name, admin: row.admin });
  keep();
}

/** A code to give to one person. Admins only. */
export const invite = async () => (await call('/rest/v1/rpc/make_invite', { method: 'POST', body: {} })).json();

/** What has been shared, newest first, without the notes themselves. */
export async function shared() {
  const list = await (await call('/rest/v1/songs?select=id,title,composer,paper,tempo:score->tempo,shared_by,members!songs_shared_by_fkey(name)&order=shared_at.desc&limit=1000')).json();
  return list.map((s) => ({ id: 'com-' + s.id, title: s.title, composer: s.composer, kind: 'community', paper: !!s.paper, notes: s.tempo !== null, by: s.members?.name ?? '', mine: s.shared_by === me.id }));
}
const bare = (id) => encodeURIComponent(id.replace(/^com-/, ''));
const pathOf = (p) => p.split('/').map(encodeURIComponent).join('/');

/** Others wrote this, so take over only what a score consists of, and refuse anything odd. */
export function clean(raw) {
  if (!raw) return {};
  const num = (v, lo, hi) => { if (!Number.isFinite(v) || v < lo || v > hi) throw new Error('This song is damaged and can’t be opened.'); return v; };
  const list = (v, most) => { if (!Array.isArray(v) || v.length > most) num(NaN); return v; };
  const measures = list(raw.measures, 6000).map((m) => ({
    start: num(m.start, 0, 1e7), len: num(m.len, 1, 5000), num: num(m.num, 1, 64), den: num(m.den, 1, 64), fifths: num(m.fifths, -7, 7), ...(m.doubt && { doubt: true }),
  }));
  const notes = list(raw.notes, 100000).map((n) => {
    if (!/^[A-G]$/.test(n.step) || !/^[RL]$/.test(n.hand)) num(NaN);
    return {
      midi: num(n.midi, 21, 108), start: num(n.start, 0, 1e7), dur: num(n.dur, 1, 1e6), hand: n.hand, voice: num(n.voice, 0, 99), step: n.step, alter: num(n.alter, -2, 2), oct: num(n.oct, -1, 9),
      ...(n.finger >= 1 && n.finger <= 5 && { finger: Math.round(n.finger) }),
    };
  });
  if (!measures.length || !notes.length) num(NaN);
  const last = measures.at(-1);
  return {
    tempo: num(raw.tempo, 10, 400), measures, notes, end: last.start + last.len,
    ...(raw.chords && { chords: list(raw.chords, 20000).map((c) => ({ tick: num(c.tick, 0, 1e7), name: String(c.name).slice(0, 8) })) }),
  };
}

/** Returns { score, data }: the notes, if there are any, and the PDF, if there is one. */
export async function fetchSong(id) {
  const [s] = await (await call(`/rest/v1/songs?select=title,composer,score,paper&id=eq.${bare(id)}`)).json();
  if (!s) throw new Error('This song has been removed.');
  const data = s.paper ? await (await call(`/storage/v1/object/authenticated/papers/${pathOf(s.paper)}`)).arrayBuffer() : null;
  return { score: { ...clean(s.score), title: s.title, composer: s.composer, paper: !!data }, data };
}

/** why: 'old', 'own' or 'open', the reason why the music is free to share. */
export async function share({ title, composer = '', ...score }, data, why) {
  if (data?.byteLength > 10 * 1024 * 1024) throw new Error('The PDF is larger than 10 MB, which is too much to share.');
  await freshen();
  let paper = null;
  if (data) {
    paper = `${me.id}/${crypto.randomUUID()}.pdf`;
    await call(`/storage/v1/object/papers/${pathOf(paper)}`, { method: 'POST', body: data, raw: true, headers: { 'Content-Type': 'application/pdf' } });
  }
  try {
    await call('/rest/v1/songs', { method: 'POST', body: { title: title.slice(0, 200), composer: composer.slice(0, 200), why_free: why, score: score.measures ? score : null, paper }, headers: { Prefer: 'return=minimal' } });
  } catch (e) {
    if (paper) removePaper(paper).catch(() => {});
    throw e;
  }
}
const removePaper = (paper) => call('/storage/v1/object/papers', { method: 'DELETE', body: { prefixes: [paper] } });

/** Take a song out of the community: your own, or any as an admin. */
export async function remove(id) {
  const gone = await (await call(`/rest/v1/songs?id=eq.${bare(id)}&select=paper`, { method: 'DELETE', headers: { Prefer: 'return=representation' } })).json();
  if (!gone.length) throw new Error('You can only remove songs you shared yourself.');
  if (gone[0].paper) await removePaper(gone[0].paper).catch(() => {});
}

export async function report(id, reason) {
  try {
    await call('/rest/v1/reports', { method: 'POST', body: { song: id.replace(/^com-/, ''), reason: reason.slice(0, 500) }, headers: { Prefer: 'return=minimal' } });
  } catch (e) {
    if (e.status !== 409) throw e; // already reported by this member
  }
}
/** For admins: [{ id, song, title, reason, by }]. */
export async function reports() {
  const list = await (await call('/rest/v1/reports?select=id,song,reason,songs(title),members!reports_by_user_fkey(name)&order=at.desc&limit=100')).json();
  return list.map((r) => ({ id: r.id, song: 'com-' + r.song, title: r.songs?.title ?? '', reason: r.reason, by: r.members?.name ?? '' }));
}
export const clearReport = (id) => call(`/rest/v1/reports?id=eq.${+id}`, { method: 'DELETE' });
