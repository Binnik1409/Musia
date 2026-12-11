// Reads the notes from uploaded sheet music, on a GitHub runner, with Audiveris.
// Asks Musia's server for waiting uploads, one at a time, until there are none left.
// The server knows this is our own workflow from GitHub's signed token, so no key is kept here.
// The logs of this repository are public: never print titles, file names or notes.
//
//   node worker.mjs              work through the waiting uploads
//   node worker.mjs file.pdf     read one file, and print how it went
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toScore } from './to-score.mjs';

const AUDIVERIS = process.env.AUDIVERIS ?? '/opt/audiveris/bin/Audiveris';
const SERVER = 'https://wobczsglvewwnrkbucmw.supabase.co/functions/v1/read-sheet';
const MINUTES = 15; // the longest one upload may take
const HERE = dirname(fileURLToPath(import.meta.url));

function run(cmd, args, minutes, quiet = !process.env.SHOW_LOG) {
  return new Promise((done) => {
    const p = spawn(cmd, args, { stdio: ['ignore', quiet ? 'ignore' : 'inherit', quiet ? 'ignore' : 'inherit'], env: { ...process.env, JAVA_TOOL_OPTIONS: '-Djava.awt.headless=true -Xmx5g' } });
    const t = setTimeout(() => p.kill('SIGKILL'), minutes * 60000);
    p.on('exit', (code) => { clearTimeout(t); done(code); });
    p.on('error', () => { clearTimeout(t); done(-1); });
  });
}

async function* files(dir) {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory()) yield* files(join(dir, e.name));
    else yield join(dir, e.name);
  }
}

/** The notes in a PDF, or null with the reason. */
export async function read(pdf) {
  const out = await mkdtemp(join(tmpdir(), 'out-'));
  try {
    const started = Date.now();
    // Scans saved too small are enlarged first, or Audiveris misses notes and whole bars
    const sharp = join(out, 'sharp.pdf');
    await run('python3', ['-I', join(HERE, 'sharpen.py'), pdf, sharp], 3, true);
    const page = await stat(sharp).then(() => sharp, () => pdf);
    const code = await run(AUDIVERIS, ['-batch', '-transcribe', '-export', '-output', join(out, 'read'), '--', page], MINUTES);
    const seconds = Math.round((Date.now() - started) / 1000);
    let best = null;
    for await (const f of files(join(out, 'read'))) {
      if (!/\.mxl$/i.test(f)) continue;
      try {
        const s = await toScore(f);
        if (!best || s.notes.length > best.notes.length) best = s;
      } catch { /* a part without notes */ }
    }
    return { score: best, seconds, code, why: best ? '' : code ? 'Audiveris stopped' : 'no notes found' };
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}

async function githubToken() {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: pass } = process.env;
  if (!url) throw new Error('Run this in the GitHub workflow, with id-token: write');
  const r = await fetch(`${url}&audience=musia-read-sheet`, { headers: { Authorization: `Bearer ${pass}` } });
  return (await r.json()).value;
}

async function work() {
  const token = await githubToken();
  const ask = async (body) => {
    const r = await fetch(SERVER, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`Server said ${r.status}`);
    return r.json();
  };
  for (let n = 1; n <= 12; n++) {
    const job = await ask({ do: 'claim' });
    if (!job.song) { console.log(n === 1 ? 'Nothing waiting.' : 'All done.'); return; }
    const dir = await mkdtemp(join(tmpdir(), 'job-'));
    try {
      const pdf = join(dir, 'sheet.pdf');
      const got = await fetch(job.url);
      if (!got.ok) throw new Error(`download ${got.status}`);
      await writeFile(pdf, Buffer.from(await got.arrayBuffer()));
      const { score, seconds, why } = await read(pdf);
      if (score) await ask({ do: 'done', song: job.song, score });
      else await ask({ do: 'failed', song: job.song, why });
      console.log(`Upload ${n}: ${score ? `${score.measures.length} bars` : why}, ${seconds} s`);
    } catch (e) {
      console.log(`Upload ${n}: failed (${e.message})`);
      await ask({ do: 'failed', song: job.song, why: 'reading failed' }).catch(() => {});
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const file = process.argv[2];
  if (file) {
    const { size } = await stat(file);
    const { score, seconds, why, code } = await read(file);
    console.log(JSON.stringify({ size, seconds, code, why, bars: score?.measures.length, notes: score?.notes.length, tempo: score?.tempo, hands: score && { R: score.notes.filter((n) => n.hand === 'R').length, L: score.notes.filter((n) => n.hand === 'L').length } }));
  } else await work();
}
