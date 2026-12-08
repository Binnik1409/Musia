// Musia's go-between for reading the notes from uploaded sheet music.
//   From the app (signed in):  { do: 'start', song }   put an upload in line, and wake the GitHub workflow
//   From the GitHub workflow:  { do: 'claim' }          the next upload in line, with a short-lived link to its PDF
//                              { do: 'done', song, score } / { do: 'failed', song, why }
// The workflow proves who it is with GitHub's signed token, so it holds no key of ours.
// Needs one secret: MUSIA_GITHUB_TOKEN, a fine-grained token with "Actions: write" on Binnik1409/Musia only.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@5';

const REPO = 'Binnik1409/Musia';
const WORKFLOW = 'read-sheet.yml';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const github = createRemoteJWKSet(new URL('https://token.actions.githubusercontent.com/.well-known/jwks'));

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function fromWorkflow(token: string) {
  try {
    const { payload } = await jwtVerify(token, github, { issuer: 'https://token.actions.githubusercontent.com', audience: 'musia-read-sheet' });
    return payload.repository === REPO && payload.workflow_ref === `${REPO}/.github/workflows/${WORKFLOW}@refs/heads/main`;
  } catch { return false; }
}

async function wake() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('MUSIA_GITHUB_TOKEN')}`, Accept: 'application/vnd.github+json', 'User-Agent': 'musia' },
    body: JSON.stringify({ ref: 'main' }),
  });
  if (!r.ok) console.error('GitHub said', r.status, await r.text());
  return r.ok;
}

/** A score sent back by the workflow: only the parts a score has, within sane sizes. */
function checked(s: any) {
  const ok = s && Array.isArray(s.notes) && Array.isArray(s.measures) && s.notes.length > 0 && s.notes.length <= 100000 && s.measures.length > 0 && s.measures.length <= 6000 && Number.isFinite(s.tempo);
  if (!ok) return null;
  const score: Record<string, unknown> = { tempo: s.tempo, notes: s.notes, measures: s.measures, end: s.end };
  if (Array.isArray(s.chords)) score.chords = s.chords;
  return JSON.stringify(score).length < 8_000_000 ? score : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
  let body: any;
  try { body = await req.json(); } catch { return answer({ error: 'bad request' }, 400); }

  if (body.do === 'start') {
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return answer({ error: 'Sign in first.' }, 401);
    const { data: song } = await db.from('songs').select('id, owner, paper, reading').eq('id', String(body.song).replace(/^song-/, '')).maybeSingle();
    if (!song || song.owner !== user.id) return answer({ error: 'You can only do this for your own uploads.' }, 403);
    if (!song.paper) return answer({ error: 'This song has no sheet music to read.' }, 400);
    if (song.reading !== 'waiting' && song.reading !== 'working') {
      const { count } = await db.from('songs').select('id', { count: 'exact', head: true }).eq('owner', user.id).in('reading', ['waiting', 'working']);
      if ((count ?? 0) >= 5) return answer({ error: 'Musia is already reading 5 of your uploads. Wait until they are done.' }, 429);
      await db.from('songs').update({ reading: 'waiting', read_at: new Date().toISOString(), read_why: null }).eq('id', song.id);
    }
    const woke = await wake();
    return answer({ reading: 'waiting', woke });
  }

  if (!(await fromWorkflow(token))) return answer({ error: 'not allowed' }, 403);

  if (body.do === 'claim') {
    const { data, error } = await db.rpc('claim_reading');
    if (error) return answer({ error: error.message }, 500);
    const job = data?.[0];
    if (!job) return answer({ song: null });
    const { data: link } = await db.storage.from('papers').createSignedUrl(job.paper, 15 * 60);
    if (!link) {
      await db.from('songs').update({ reading: 'failed', read_why: 'missing file' }).eq('id', job.song);
      return answer({ song: null });
    }
    return answer({ song: job.song, url: link.signedUrl });
  }
  if (body.do === 'done') {
    const score = checked(body.score);
    if (!score) return answer({ error: 'bad score' }, 400);
    const { data: old } = await db.from('songs').select('sound:score->sound').eq('id', body.song).maybeSingle();
    if (typeof old?.sound === 'string') score.sound = old.sound; // keep the piano sound the uploader chose
    await db.from('songs').update({ score, reading: 'done', read_at: new Date().toISOString(), read_why: null }).eq('id', body.song).eq('reading', 'working');
    return answer({ ok: true });
  }
  if (body.do === 'failed') {
    await db.from('songs').update({ reading: 'failed', read_at: new Date().toISOString(), read_why: String(body.why ?? '').slice(0, 100) }).eq('id', body.song).eq('reading', 'working');
    return answer({ ok: true });
  }
  return answer({ error: 'bad request' }, 400);
});
