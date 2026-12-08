// Accounts, and everything kept in the database: uploaded songs, the Community, the library of each player,
// their practice sittings and settings. Talks to Supabase directly, without a library.
import { PROJECT } from './cloud-config.js';

const KEEP = 'musia.auth';
const OFFLINE = 'Couldn’t reach Musia’s server. Check that you are online and try again.';

let me = null; // { access, refresh, until, id, email, name, admin }
try { me = JSON.parse(localStorage.getItem(KEEP)); } catch { /* nothing stored */ }
const keep = () => { try { if (me) localStorage.setItem(KEEP, JSON.stringify(me)); else localStorage.removeItem(KEEP); } catch { /* storage blocked */ } };

/** The signed-in player, or null. */
export const user = () => (me?.refresh ? { id: me.id, email: me.email, name: me.name ?? '', admin: !!me.admin } : null);
let onSignedOut = () => {};
export const whenSignedOut = (fn) => { onSignedOut = fn; };

async function call(path, { method = 'GET', body, headers = {}, auth = true, raw = false } = {}) {
  if (auth) await freshen();
  let r;
  try {
    r = await fetch(PROJECT.url + path, {
      method,
      headers: { apikey: PROJECT.key, ...(auth && { Authorization: `Bearer ${me.access}` }), ...(body && !raw && { 'Content-Type': 'application/json' }), ...headers },
      body: raw || !body ? body : JSON.stringify(body),
    });
  } catch { throw Object.assign(new Error(OFFLINE), { offline: true }); }
  if (r.ok) return r;
  const e = await r.json().catch(() => ({}));
  throw Object.assign(new Error(e.message ?? e.msg ?? e.error_description ?? `Error ${r.status}`), { status: r.status, code: e.error_code ?? e.code, server: true });
}
const json = async (p) => (await p).json();

function signedIn(s) {
  me = { ...me, access: s.access_token, refresh: s.refresh_token, until: Date.now() + s.expires_in * 1000, id: s.user?.id ?? me?.id, email: s.user?.email ?? me?.email };
  keep();
}
let refreshing;
/** The pass to the server lasts an hour; get a new one when it runs out. */
async function freshen() {
  if (!me?.refresh) throw new Error('Sign in first.');
  if (Date.now() < me.until - 60000) return;
  refreshing ??= call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: me.refresh }, auth: false })
    .then(async (r) => signedIn(await r.json()))
    .catch((e) => {
      if (e.server && e.status < 500 && e.status !== 429) { me = null; keep(); onSignedOut(); throw new Error('You have been signed out. Sign in again.'); }
      throw e;
    })
    .finally(() => (refreshing = null));
  await refreshing;
}

const here = () => location.origin + location.pathname.replace(/index\.html$/, '');
const AUTH_WORDS = {
  invalid_credentials: 'That email and password don’t match. Check them, or reset the password.',
  email_not_confirmed: 'Confirm your email address first: open the link in the email Musia sent you.',
  user_already_exists: 'There is already an account with that email address. Sign in instead.',
  weak_password: 'Choose a longer password, at least 8 characters.',
  over_email_send_rate_limit: 'Too many emails were sent just now. Wait a few minutes and try again.',
  email_address_invalid: 'That email address doesn’t look right.',
  email_address_not_authorized: 'Musia can’t send email to that address yet. Try again later.',
};
const explain = (e) => { if (AUTH_WORDS[e.code]) e.message = AUTH_WORDS[e.code]; return e; };

async function loadProfile(name = '') {
  const [row] = await json(call(`/rest/v1/profiles?select=name,admin&user_id=eq.${me.id}`));
  Object.assign(me, { name: row?.name || name, admin: !!row?.admin });
  if (row && !row.name && name) await setName(name).catch(() => {});
  keep();
}

/** Returns 'in' when signed in at once, or 'confirm' when the email address has to be confirmed first. */
export async function signUp(email, password, name) {
  let s;
  try {
    s = await json(call(`/auth/v1/signup?redirect_to=${encodeURIComponent(here())}`, { method: 'POST', body: { email, password, data: { name } }, auth: false }));
  } catch (e) { throw explain(e); }
  if (!s.access_token) {
    // The server answers this way also when the address already has an account
    if (s.identities?.length === 0) throw new Error(AUTH_WORDS.user_already_exists);
    return 'confirm';
  }
  signedIn(s);
  await loadProfile(name);
  return 'in';
}
export async function signIn(email, password) {
  try {
    signedIn(await json(call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password }, auth: false })));
  } catch (e) { throw explain(e); }
  await loadProfile();
}
export async function resetPassword(email) {
  try { await call(`/auth/v1/recover?redirect_to=${encodeURIComponent(here())}`, { method: 'POST', body: { email }, auth: false }); } catch (e) { throw explain(e); }
}
export async function setPassword(password) {
  try { await call('/auth/v1/user', { method: 'PUT', body: { password } }); } catch (e) { throw explain(e); }
}
export async function setName(name) {
  await call(`/rest/v1/profiles?user_id=eq.${me.id}`, { method: 'PATCH', body: { name }, headers: { Prefer: 'return=minimal' } });
  me.name = name;
  keep();
}
/** The links in Musia's emails come back with a pass in the address. Returns the kind of link, or ''. */
export async function fromLink() {
  const h = new URLSearchParams(location.hash.slice(1));
  const err = h.get('error_description');
  if (!h.get('access_token') && !err) return '';
  history.replaceState(null, '', location.pathname + location.search);
  if (err) throw new Error(/expired|invalid/i.test(err) ? 'That link has expired. Ask for a new one.' : err);
  me = null;
  signedIn({ access_token: h.get('access_token'), refresh_token: h.get('refresh_token'), expires_in: +h.get('expires_in') || 3600 });
  const u = await json(call('/auth/v1/user'));
  Object.assign(me, { id: u.id, email: u.email });
  await loadProfile(u.user_metadata?.name ?? '');
  return h.get('type') ?? 'signup';
}
export async function signOut() {
  const was = me;
  me = null;
  keep();
  if (was?.access) fetch(PROJECT.url + '/auth/v1/logout', { method: 'POST', headers: { apikey: PROJECT.key, Authorization: `Bearer ${was.access}` } }).catch(() => {});
}

// ---------- The player's own things ----------

const LIB_COLUMNS = ['title', 'composer', 'liked', 'practice', 'mine', 'added', 'played', 'seconds'];
const iso = (t) => (t ? new Date(t).toISOString() : null);
const ms = (t) => (t ? Date.parse(t) : undefined);

/** Everything the player keeps: { library: { id: entry }, sittings: [...], settings: { data, updated } | null }. */
export async function pull() {
  const [lib, sit, set] = await Promise.all([
    json(call('/rest/v1/library?select=*&limit=10000')),
    json(call('/rest/v1/sittings?select=id,song,at,seconds,hands,part,acc,acc_l,acc_r,done&order=at.asc&limit=50000')),
    json(call('/rest/v1/settings?select=data,updated')),
  ]);
  const library = {};
  for (const r of lib) {
    library[r.song] = { ...r.progress, title: r.title, composer: r.composer, liked: r.liked, practice: r.practice, mine: r.mine, added: ms(r.added), last: ms(r.played), seconds: r.seconds };
  }
  const sittings = sit.map((s) => ({ ...s, at: ms(s.at) }));
  return { library, sittings, settings: set[0] ? { data: set[0].data, updated: ms(set[0].updated) } : null };
}

/** Send what changed: entries of the library, sittings and the settings. Removed entries come as null. */
export async function push({ library = {}, sittings = [], settings = null }) {
  const rows = [], gone = [];
  for (const [song, e] of Object.entries(library)) {
    if (!e) { gone.push(song); continue; }
    const { title = '', composer = '', liked = false, practice = false, mine = false, added, last, seconds = 0, ...progress } = e;
    rows.push({ user_id: me.id, song, title: title.slice(0, 200), composer: composer.slice(0, 200), liked, practice, mine, added: iso(added), played: iso(last), seconds, progress });
  }
  const upsert = { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } };
  if (rows.length) await call('/rest/v1/library?on_conflict=user_id,song', { ...upsert, body: rows });
  for (const song of gone) await call(`/rest/v1/library?song=eq.${encodeURIComponent(song)}`, { method: 'DELETE' });
  if (sittings.length) {
    await call('/rest/v1/sittings?on_conflict=id', { ...upsert, body: sittings.map((s) => ({ ...s, user_id: me.id, at: iso(s.at), seconds: Math.round(s.seconds) })) });
  }
  if (settings) await call('/rest/v1/settings?on_conflict=user_id', { ...upsert, body: { user_id: me.id, data: settings.data, updated: iso(settings.updated) } });
}

// ---------- Songs ----------

const pathOf = (p) => p.split('/').map(encodeURIComponent).join('/');
const uuidOf = (id) => encodeURIComponent(id.replace(/^song-/, ''));

/** Songs shared with the Community, newest first, without the notes themselves. */
export async function community() {
  const list = await json(call('/rest/v1/songs?select=id,title,composer,owner,has:score->tempo,paper,profiles(name)&community=is.true&order=shared_at.desc&limit=2000'));
  return list.map((s) => ({ id: 'song-' + s.id, title: s.title, composer: s.composer, kind: 'song', community: true, paper: !!s.paper, notes: s.has !== null, by: s.profiles?.name ?? '', mine: s.owner === me?.id }));
}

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
    ...(['grand', 'upright', 'soft', 'electric'].includes(raw.sound) && { sound: raw.sound }),
  };
}

/** Returns { score, data, info }: the notes if there are any, the PDF if there is one, and who shared it. */
export async function fetchSong(id) {
  const [s] = await json(call(`/rest/v1/songs?select=title,composer,score,paper,community,owner,profiles(name)&id=eq.${uuidOf(id)}`));
  if (!s) throw new Error('This song has been removed.');
  const data = s.paper ? await (await call(`/storage/v1/object/authenticated/papers/${pathOf(s.paper)}`)).arrayBuffer() : null;
  return {
    score: { ...clean(s.score), title: s.title, composer: s.composer, paper: !!data },
    data,
    info: { community: s.community, mine: s.owner === me.id, by: s.profiles?.name ?? '' },
  };
}

/** Upload a song, to share with the Community or not. Returns its id. */
export async function addSong({ title, composer = '', score, data = null, community = false }) {
  if (data?.byteLength > 10 * 1024 * 1024) throw new Error('The PDF is larger than 10 MB, which is too much to upload.');
  await freshen();
  const id = crypto.randomUUID();
  let paper = null;
  if (data) {
    paper = `${me.id}/${id}.pdf`;
    await call(`/storage/v1/object/papers/${pathOf(paper)}`, { method: 'POST', body: data, raw: true, headers: { 'Content-Type': 'application/pdf' } });
  }
  const { title: _t, composer: _c, paper: _p, by: _b, ...notes } = score ?? {};
  try {
    await call('/rest/v1/songs', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: { id, title: title.slice(0, 200), composer: composer.slice(0, 200), score: notes.measures ? notes : null, paper, community, shared_at: community ? new Date().toISOString() : null },
    });
  } catch (e) {
    if (paper) removePaper(paper).catch(() => {});
    throw e;
  }
  return 'song-' + id;
}
/** Rename an upload, or share it with the Community or take it back. */
export async function changeSong(id, { title, composer, community }) {
  await call(`/rest/v1/songs?id=eq.${uuidOf(id)}`, {
    method: 'PATCH', headers: { Prefer: 'return=minimal' },
    body: { title: title.slice(0, 200), composer: composer.slice(0, 200), community, shared_at: community ? new Date().toISOString() : null },
  });
}
const removePaper = (paper) => call('/storage/v1/object/papers', { method: 'DELETE', body: { prefixes: [paper] } });
/** Delete a song for everyone: your own, or any as an admin. */
export async function removeSong(id) {
  const gone = await json(call(`/rest/v1/songs?id=eq.${uuidOf(id)}&select=paper`, { method: 'DELETE', headers: { Prefer: 'return=representation' } }));
  if (!gone.length) throw new Error('You can only delete songs you uploaded yourself.');
  if (gone[0].paper) await removePaper(gone[0].paper).catch(() => {});
}

export async function report(id, reason) {
  try {
    await call('/rest/v1/reports', { method: 'POST', body: { song: id.replace(/^song-/, ''), reason: reason.slice(0, 500) }, headers: { Prefer: 'return=minimal' } });
  } catch (e) {
    if (e.status !== 409) throw e; // already reported by this player
  }
}
/** For admins: [{ id, song, title, reason, by }]. */
export async function reports() {
  const list = await json(call('/rest/v1/reports?select=id,song,reason,songs(title),profiles(name)&order=at.desc&limit=100'));
  return list.map((r) => ({ id: r.id, song: 'song-' + r.song, title: r.songs?.title ?? '', reason: r.reason, by: r.profiles?.name ?? '' }));
}
export const clearReport = (id) => call(`/rest/v1/reports?id=eq.${+id}`, { method: 'DELETE' });

// ---------- Reading the notes from sheet music ----------
// Uploaded PDFs, scans and photos are read by Audiveris on a GitHub runner. It takes a few minutes.

/** Put an upload in line to have its notes read. */
export async function readSheet(id) {
  await call('/functions/v1/read-sheet', { method: 'POST', body: { do: 'start', song: id.replace(/^song-/, '') } });
}
/** How far the reading of these uploads has come: { id: { reading, why, at } }. */
export async function readings(ids) {
  if (!ids.length) return {};
  const list = await json(call(`/rest/v1/songs?select=id,reading,read_why,read_at&id=in.(${ids.map(uuidOf).join(',')})`));
  return Object.fromEntries(list.map((s) => ['song-' + s.id, { reading: s.reading, why: s.read_why, at: ms(s.read_at) }]));
}
