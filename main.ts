// main.ts — Tumbleworks' hand-in program (Node 22+, standard library only).
// It copies this repository's game/ and screenshots/ into the grader's
// output directory and writes /output/dossier.json with the kit's vendored
// library, so the judge can read the game. It renders nothing at grade
// time: the game is pre-built static files, and the screenshots are real
// renders taken while the game was played in a browser.
//
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, GAME_PATH_MAX_BYTES, INDEX_HTML_MAX_BYTES, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's own caps, from the kit's rules: game/ at most 993 entries
// and 48 MiB, index.html at most 1 MiB, 4 screenshots at most 256 KiB each,
// dossier text at most 160 KiB. The program refuses loudly, locally, if
// any of them would fail in the grader.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(out, { recursive: true });

// Fail fast, with a readable message, when the game itself is not here:
// cpSync would otherwise throw a bare ENOENT mid-copy.
if (!existsSync(join(here, 'game'))) {
  console.error('main.ts: game/ is missing beside main.ts — nothing to hand in');
  process.exit(1);
}
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log(`tumbleworks: wrote ${join(out, 'dossier.json')}`);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(`main.ts: no dossier.json written: ${err.message}`);
  for (const line of localRefusals(out)) console.error(`  ${line}`);
  process.exitCode = 1;
}

// A local pre-flight check, so a refusal is found here and not in grading:
// walks game/ and screenshots/ and names every cap the entry would break.
function localRefusals(dir: string): string[] {
  const found: string[] = [];
  const gameDir = join(dir, 'game');
  if (!existsSync(gameDir)) return ['dossier: game/ is missing'];
  let entries = 0;
  let bytes = 0;
  const walk = (path: string, rel: string): void => {
    for (const e of readdirSync(path, { withFileTypes: true })) {
      entries++;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (Buffer.byteLength(childRel) > GAME_PATH_MAX_BYTES) {
        found.push(`dossier cap: game/${childRel} path is over ${GAME_PATH_MAX_BYTES} bytes`);
      }
      const child = join(path, e.name);
      if (e.isDirectory()) walk(child, childRel);
      else if (e.isFile()) {
        const size = lstatSync(child).size;
        bytes += size;
        if (childRel === 'index.html' && size > INDEX_HTML_MAX_BYTES) {
          found.push(`dossier cap: game/index.html is ${size} bytes (max ${INDEX_HTML_MAX_BYTES})`);
        }
      } else {
        found.push(`dossier: game/${childRel} is not a plain file`);
      }
    }
  };
  walk(gameDir, '');
  if (entries > 993) found.push(`dossier cap: game/ has ${entries} entries (max 993)`);
  if (bytes > 50331648) found.push(`dossier cap: game/ is ${bytes} bytes (max 50331648)`);
  const shotsDir = join(dir, 'screenshots');
  if (!existsSync(shotsDir)) {
    found.push('dossier: screenshots/ is missing');
    return found;
  }
  const shots = readdirSync(shotsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
  if (shots.length === 0) found.push('dossier: screenshots/ holds no image');
  if (shots.length > DOSSIER_MAX_IMAGES) found.push(`dossier cap: screenshots/ has ${shots.length} files (max ${DOSSIER_MAX_IMAGES})`);
  for (const name of shots) {
    const size = lstatSync(join(shotsDir, name)).size;
    if (size > DOSSIER_MAX_BYTES) found.push(`dossier cap: screenshots/${name} is ${size} bytes (max ${DOSSIER_MAX_BYTES})`);
    const head = readFileSync(join(shotsDir, name)).subarray(0, 8);
    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    if (!isPng && !isJpeg) found.push(`dossier: screenshots/${name} is neither PNG nor JPEG`);
  }
  return found;
}
