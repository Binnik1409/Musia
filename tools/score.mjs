// Scores Musia Lab recordings from the command line:
//   node tools/score.mjs <files or folders> [--profile profile.json] [--learn tuning.wav] [--json]
// Without --profile each recording uses the keyboard profile it was made with, if any.
// --learn makes a profile from a recording of the "Tuning notes" piece and uses that for all.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { decodeWav } from '../lab/wav.js';
import { learn, score } from '../lab/score.js';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return null; const [, v] = args.splice(i, 2); return v; };
const asJson = args.includes('--json') && args.splice(args.indexOf('--json'), 1);
const profileFile = flag('--profile'), learnFile = flag('--learn');
const files = args.flatMap((a) => (statSync(a).isDirectory() ? readdirSync(a).filter((f) => /\.wav$/i.test(f)).map((f) => join(a, f)) : [a]));
const load = (f) => { const b = readFileSync(f); return { ...decodeWav(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), name: basename(f) }; };

let profile;
if (profileFile) profile = JSON.parse(readFileSync(profileFile, 'utf8'));
if (learnFile) {
  profile = learn(load(learnFile));
  console.error(profile ? `Learned a profile: A4 = ${profile.a4} Hz, ${profile.notes.length} notes, check ${profile.check.heard}/${profile.check.total}` : 'Could not learn a profile from that recording');
}

const rows = files.map((f) => score(load(f), profile ? { profile } : {}));
if (asJson) console.log(JSON.stringify(rows, null, 1));
else {
  const cell = (x) => (x === null || x === undefined ? '–' : x);
  console.log('| File | Device | Piece | Truth | Found (open) | Extra (open) | Delay ms | Steps accepted | Wrong /100 | Step delay ms | Accepts next key | Accepts octave | Accepts missing note |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of rows) console.log(`| ${r.file} | ${r.device} | ${r.script} | ${r.truth} | ${cell(r.open?.found)}% | ${cell(r.open?.extra)}% | ${cell(r.open?.delayMs)} | ${cell(r.guided?.accepted ?? r.live?.accepted)}% | ${cell(r.guided?.wrongPer100)} | ${cell(r.guided?.delayMs)} | ${cell(r.reject?.['next key'])}% | ${cell(r.reject?.octave)}% | ${cell(r.reject?.['one more note'])}% |`);
  for (const r of rows) if (r.guided?.missed?.length) console.log(`\n${r.file}: missed ${r.guided.missed.join(', ')}\n  by kind: ${JSON.stringify(r.guided.byKind)}`);
}
