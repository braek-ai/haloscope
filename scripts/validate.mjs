#!/usr/bin/env node
// Checks every signal in this repository with the same rules as the pull-request check.
// Run it before you open a pull request:  node scripts/validate.mjs
// It needs Node 20 or later and nothing else.
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { checkFolder, loadFolders, loadRetired } from './lib/signals.mjs';
import { nextNumber, numberProblems } from './lib/rules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { folders, problems } = loadFolders(root);
let errors = 0;

for (const p of problems) {
  console.log(`✗ ${p}`);
  errors += 1;
}

const checked = [];
for (const folder of folders) {
  const { signal, errors: e, warnings: w } = checkFolder(folder);
  checked.push({ path: folder.path, number: signal?.number });
  if (!e.length && !w.length) {
    console.log(`✓ ${folder.path}`);
    continue;
  }
  console.log(`${e.length ? '✗' : '!'} ${folder.path}`);
  for (const msg of e) console.log(`    error: ${msg}`);
  for (const msg of w) console.log(`    review: ${msg}`);
  errors += e.length;
}

const retired = loadRetired(root);
for (const p of numberProblems(checked, retired)) {
  console.log(`✗ ${p}`);
  errors += 1;
}

const used = checked.map((s) => s.number).filter(Number.isInteger);
console.log(`\n${folders.length} signal${folders.length === 1 ? '' : 's'}, ${errors} error${errors === 1 ? '' : 's'}. The next free number is ${nextNumber(used, retired)}.`);
process.exit(errors ? 1 : 0);
