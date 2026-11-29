#!/usr/bin/env node
// The pull-request check (.github/workflows/check.yml).
//
// It runs on pull_request_target with a read-only token, from the BASE branch: nothing from the
// pull request is checked out, installed or run. It lists the pull request's files and reads them
// through the GitHub API as data, then applies the shared rules (scripts/lib/rules.mjs).
//
// Rules on top of the per-signal ones:
//   - a pull request from outside the team adds or changes one folder in signals/community/ and
//     touches nothing else;
//   - signals/team/ and everything outside signals/ are for the maintainers named in CODEOWNERS;
//   - a new signal takes the next free number; an existing signal keeps its number.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_IMAGE_BYTES, MAX_JSON_BYTES, SIGNAL_FILE, TERMS_VERSION, folderProblems, nextNumber } from './lib/rules.mjs';
import { checkFolder, loadFolders, loadRetired, parseSignal } from './lib/signals.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, PR_AUTHOR = '', GITHUB_STEP_SUMMARY } = process.env;
const SIGNAL_PATH = /^signals\/(team|community)\/([^/]+)\/([^/]+)$/;
const MAX_CHANGED = 30;

// Everything printed can carry text from the pull request: keep it to one printable ASCII line, and
// escape markdown in the job summary so a file name cannot add links, images or tables there.
const clean = (s) => String(s).replace(/[^\x20-\x7E]/g, '?').replace(/`/g, "'");
const md = (s) => clean(s).replace(/[\\[\]()<>*_|#!~]/g, (c) => `\\${c}`);

// Dependabot (.github/dependabot.yml) may update the pinned actions and the lockfile, nothing else;
// a maintainer still reviews and merges each of its pull requests.
const DEPENDABOT = 'dependabot[bot]';
const DEPENDABOT_PATHS = [/^\.github\/workflows\/[\w.-]+\.ya?ml$/, /^package(-lock)?\.json$/];

async function api(path, accept = 'application/vnd.github+json') {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'braek-haloscope-check',
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub API answered ${res.status} for ${path}`);
  return accept.includes('raw') ? Buffer.from(await res.arrayBuffer()) : res.json();
}

function maintainers() {
  const file = join(root, '.github', 'CODEOWNERS');
  if (!existsSync(file)) return [];
  const handles = new Set();
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    for (const m of line.matchAll(/@([A-Za-z0-9-]+)(?![/\w-])/g)) handles.add(m[1].toLowerCase());
  }
  return [...handles];
}

const errors = [];
const warnings = [];
const notes = [];

async function main() {
  if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !PR_NUMBER) throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY and PR_NUMBER are required');
  const repo = GITHUB_REPOSITORY;
  const isMaintainer = maintainers().includes(PR_AUTHOR.toLowerCase());

  const pr = await api(`/repos/${repo}/pulls/${PR_NUMBER}`);
  const changed = [];
  for (let page = 1; page <= 4; page += 1) {
    const batch = await api(`/repos/${repo}/pulls/${PR_NUMBER}/files?per_page=100&page=${page}`);
    changed.push(...batch);
    if (batch.length < 100) break;
  }
  if (changed.length > MAX_CHANGED) {
    errors.push(`this pull request changes ${changed.length} files; a signal is one folder of at most 6`);
    return;
  }

  const paths = changed.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename]));
  const touched = new Map(); // folder path -> { source, id }
  const outside = [];
  for (const p of paths) {
    const m = SIGNAL_PATH.exec(p);
    if (m) touched.set(`signals/${m[1]}/${m[2]}`, { source: m[1], id: m[2] });
    else outside.push(p);
  }

  const isDependabot = PR_AUTHOR === DEPENDABOT && !touched.size && outside.every((p) => DEPENDABOT_PATHS.some((re) => re.test(p)));
  if (outside.length) {
    if (isMaintainer) notes.push(`maintenance change outside signals/: ${outside.map(clean).join(', ')}. Review it by hand.`);
    else if (isDependabot) notes.push(`dependency update: ${outside.map(clean).join(', ')}. Review the new pins by hand before merging.`);
    else errors.push(`a signal pull request changes one folder in signals/community/ and nothing else; this one also changes ${outside.map(clean).join(', ')}`);
  }
  if (touched.size > 1 && !isMaintainer) errors.push('send one signal per pull request');
  if (!touched.size) {
    if (!outside.length) errors.push('no signal folder found: add signals/community/YYYY-MM-DD-short-name/');
    return;
  }

  const base = loadFolders(root);
  const retired = loadRetired(root);
  const numberOf = (folder) => {
    const raw = folder.files.get(SIGNAL_FILE);
    return raw ? parseSignal(raw).signal?.number : undefined;
  };
  const baseNumbers = new Map(base.folders.map((f) => [f.path, numberOf(f)]));
  const newNumbers = [];

  for (const [path, { source, id }] of touched) {
    if (source === 'team' && !isMaintainer) {
      errors.push(`${clean(path)}: signals/team/ is for the BRAEK team; put your signal in signals/community/`);
      continue;
    }
    // The folder name comes from the pull request: check it before it goes into an API path.
    const nameProblems = folderProblems(id);
    if (nameProblems.length) {
      errors.push(...nameProblems.map(clean));
      continue;
    }
    const entries = await api(`/repos/${repo}/contents/signals/${source}/${encodeURIComponent(id)}?ref=${encodeURIComponent(pr.head.sha)}`);
    if (entries === null) {
      if (isMaintainer) notes.push(`${clean(path)} is removed. Add its number to retired.json if it was published.`);
      else errors.push(`${clean(path)}: only maintainers remove signals; email support@braek.ai to take yours down`);
      continue;
    }
    if (!Array.isArray(entries)) {
      errors.push(`${clean(path)}: must be a folder`);
      continue;
    }
    const names = [];
    const files = new Map();
    for (const entry of entries) {
      if (entry.type !== 'file') {
        errors.push(`${clean(entry.path)}: only files go in a signal folder`);
        continue;
      }
      const limit = entry.name === SIGNAL_FILE ? MAX_JSON_BYTES : MAX_IMAGE_BYTES;
      names.push(entry.name);
      if (entry.size > limit) {
        files.set(entry.name, Buffer.alloc(limit + 1)); // reported as too large by the rules; never downloaded
        continue;
      }
      files.set(entry.name, await api(`/repos/${repo}/git/blobs/${entry.sha}`, 'application/vnd.github.raw+json'));
    }
    const result = checkFolder({ source, id, path, names, files });
    errors.push(...result.errors.map((e) => `${clean(path)}: ${clean(e)}`));
    warnings.push(...result.warnings.map((w) => `${clean(path)}: ${clean(w)}`));

    const isNew = !baseNumbers.has(path);
    if (isNew && result.signal && result.signal.terms !== TERMS_VERSION) {
      errors.push(`${clean(path)}: terms: a new signal carries "${TERMS_VERSION}", the current TERMS.md`);
    }
    if (!isNew && !isMaintainer) {
      warnings.push(`${clean(path)}: changes a published signal; confirm the author of this pull request is its maker (git log for the folder)`);
    }
    const number = result.signal?.number;
    if (!Number.isInteger(number)) continue;
    if (!isNew) {
      const before = baseNumbers.get(path);
      if (Number.isInteger(before) && before !== number) errors.push(`${clean(path)}: keep number ${before}; a signal's number never changes`);
    } else {
      newNumbers.push({ path, number });
    }
  }

  if (newNumbers.length) {
    const used = [...baseNumbers].filter(([p]) => !touched.has(p)).map(([, n]) => n).filter(Number.isInteger);
    const first = nextNumber(used, retired);
    newNumbers.sort((a, b) => a.number - b.number);
    newNumbers.forEach(({ path, number }, i) => {
      if (number !== first + i) errors.push(`${clean(path)}: use number ${first + i}, the next free number`);
    });
  }
}

function report() {
  for (const e of errors) console.log(`::error title=Haloscope::${clean(e)}`);
  for (const w of warnings) console.log(`::warning title=Haloscope review::${clean(w)}`);
  for (const n of notes) console.log(`::notice title=Haloscope::${clean(n)}`);
  if (!GITHUB_STEP_SUMMARY) return;
  const lines = [];
  if (errors.length) {
    lines.push('### This candidate needs changes', '', ...errors.map((e) => `- ${md(e)}`), '');
    lines.push('Push a fix to the same branch and this check runs again.');
  } else {
    lines.push('### This candidate passes the checks', '', 'A person on the BRAEK team reviews it next. Once it is merged it becomes a signal on braek.ai/haloscope.');
  }
  if (warnings.length) lines.push('', '#### For the reviewer', '', ...warnings.map((w) => `- ${md(w)}`));
  if (notes.length) lines.push('', '#### Notes', '', ...notes.map((n) => `- ${md(n)}`));
  appendFileSync(GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}

try {
  await main();
} catch (e) {
  errors.push(`the check could not finish: ${e.message}`);
}
report();
process.exit(errors.length ? 1 : 0);
