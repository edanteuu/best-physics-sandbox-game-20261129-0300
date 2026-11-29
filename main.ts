// Tumbleworks — make.fun entrypoint (Node 22, standard library only).
// Copies game/ and screenshots/ from this repository into the output
// directory, then writes the dossier buildDossier produces from them.
// Deterministic: entries are copied in sorted order, plain files only,
// and no timestamps or other run-varying data are written.

import { copyFileSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const repoRoot = dirname(fileURLToPath(import.meta.url));
const outputDir = resolve(process.env.MAKEFUN_OUTPUT_DIR || '/output');

function copyTree(sourceDir: string, targetDir: string): void {
  let entries;
  try {
    entries = readdirSync(sourceDir);
  } catch {
    // A missing game/ or screenshots/ directory simply contributes nothing.
    return;
  }
  entries.sort();
  mkdirSync(targetDir, { recursive: true });
  for (const name of entries) {
    const source = join(sourceDir, name);
    const target = join(targetDir, name);
    const stat = lstatSync(source);
    if (stat.isDirectory()) {
      copyTree(source, target);
    } else if (stat.isFile()) {
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, target);
    }
    // Anything else (symlinks, sockets, devices) is skipped: game/ and
    // screenshots/ hold plain files and directories only.
  }
}

mkdirSync(outputDir, { recursive: true });
copyTree(join(repoRoot, 'game'), join(outputDir, 'game'));
copyTree(join(repoRoot, 'screenshots'), join(outputDir, 'screenshots'));

const dossier = buildDossier(outputDir, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
});
writeFileSync(join(outputDir, 'dossier.json'), dossier);
