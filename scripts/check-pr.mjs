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
//   - a team member named in .github/TEAM_AUTHORS may do the same in signals/team/, but not feature
//     a signal;
//   - everything else, in signals/ or outside it, is for the maintainers named in CODEOWNERS;
//   - a new signal takes the next free number; an existing signal keeps its number.
//
// checkPullRequest() takes the GitHub API as a function, so scripts/tests/check-pr.test.mjs runs it
// without a network or a token.
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_IMAGE_BYTES, MAX_JSON_BYTES, SIGNAL_FILE, TERMS_VERSION, folderProblems, nextNumber } from './lib/rules.mjs';
import { checkFolder, loadFolders, loadRetired, parseSignal } from './lib/signals.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SIGNAL_PATH = /^signals\/(team|community)\/([^/]+)\/([^/]+)$/;
const MAX_CHANGED = 30;

// Everything printed can carry text from the pull request: keep it to one printable ASCII line, and
// escape markdown in the job summary so a file name or a JSON key cannot add links, images, tables
// or mentions there. "&" is escaped so an entity cannot spell one ("&commat;"). Addresses
// ("https://", "www.", "x@y"), @mentions and issue references ("#1", "GH-1", "owner/repo#1") go in
// code spans, where GitHub neither links nor mentions; clean() has already removed every backtick,
// so nothing can close the span early.
export const clean = (s) => String(s).replace(/[^\x20-\x7E]/g, '?').replace(/`/g, "'");
const escape = (s) => s.replace(/[\\[\]()<>*_|#!~&]/g, (c) => (c === '&' ? '&amp;' : `\\${c}`));
// Also in code spans: "owner/repo/issues/N" (and /pull/, /discussions/), commit hashes of 7 or more
// hex digits, and "sha..sha" or "sha...sha" ranges, all of which GitHub links.
const LINKISH =
  /[a-z][a-z0-9+.-]*:\/\/[^\s"']*|\bwww\.[^\s"']*|[\w.+-]*@[^\s"']*|[\w.-]+\/[\w.-]+\/(?:issues|pull|discussions)\/\d+|[\w.-]+\/[\w.-]+#\d+|\bgh-\d+|#\d+|(?<![0-9a-f])[0-9a-f]{7,}(?:\.{2,3}[0-9a-f]{7,})?(?![0-9a-f])/gi;
export function md(s) {
  const text = clean(s);
  let out = '';
  let last = 0;
  for (const m of text.matchAll(LINKISH)) {
    out += `${escape(text.slice(last, m.index))}\`${m[0]}\``;
    last = m.index + m[0].length;
  }
  return out + escape(text.slice(last));
}

// Dependabot (.github/dependabot.yml) may update the pinned actions and the lockfile, nothing else;
// a maintainer still reviews and merges each of its pull requests.
export const DEPENDABOT = 'dependabot[bot]';
const DEPENDABOT_PATHS = [/^\.github\/workflows\/[\w.-]+\.ya?ml$/, /^package(-lock)?\.json$/];

/** The GitHub REST API, read-only: parsed JSON, a Buffer for raw content, or null for a 404. */
export function githubApi(token) {
  return async (path, accept = 'application/vnd.github+json') => {
    const res = await fetch(`https://api.github.com${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: accept,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'braek-haloscope-check',
      },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub API answered ${res.status} for ${path}`);
    return accept.includes('raw') ? Buffer.from(await res.arrayBuffer()) : res.json();
  };
}

/** The maintainers' handles (lower case) from .github/CODEOWNERS. */
export function maintainersFrom(file) {
  if (!existsSync(file)) return [];
  const handles = new Set();
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    for (const m of line.matchAll(/@([A-Za-z0-9-]+)(?![/\w-])/g)) handles.add(m[1].toLowerCase());
  }
  return [...handles];
}

/**
 * The team members' logins (lower case) from .github/TEAM_AUTHORS: one per line, "@" optional, "#"
 * starts a comment. A line that is not one login names nobody.
 */
export function teamAuthorsFrom(file) {
  if (!existsSync(file)) return [];
  const logins = new Set();
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^@?([A-Za-z0-9-]+)$/.exec(line.replace(/#.*/, '').trim());
    if (m) logins.add(m[1].toLowerCase());
  }
  return [...logins];
}

/**
 * Check one pull request: { errors, warnings, notes }.
 * options: { api(path, accept), repo, prNumber, author, maintainers, teamAuthors, baseFolders,
 *            retired, termsVersion?, now? }. `baseFolders` and `retired` are the base branch's signal folders
 * (scripts/lib/signals.mjs loadFolders) and retired numbers. A failure part-way keeps what was found.
 */
export async function checkPullRequest(options) {
  const result = { errors: [], warnings: [], notes: [] };
  try {
    await inspect(options, result);
  } catch (e) {
    result.errors.push(`the check could not finish: ${e.message}`);
  }
  return result;
}

async function inspect({ api, repo, prNumber, author = '', maintainers = [], teamAuthors = [], baseFolders = [], retired = [], termsVersion = TERMS_VERSION, now = new Date() }, result) {
  const { errors, warnings, notes } = result;
  const isMaintainer = maintainers.includes(author.toLowerCase());
  const isTeam = isMaintainer || teamAuthors.includes(author.toLowerCase());

  const pr = await api(`/repos/${repo}/pulls/${prNumber}`);
  const changed = [];
  for (let page = 1; page <= 4; page += 1) {
    const batch = await api(`/repos/${repo}/pulls/${prNumber}/files?per_page=100&page=${page}`);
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

  const isDependabot = author === DEPENDABOT && !touched.size && outside.every((p) => DEPENDABOT_PATHS.some((re) => re.test(p)));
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

  const numberOf = (folder) => {
    const raw = folder.files.get(SIGNAL_FILE);
    return raw ? parseSignal(raw).signal?.number : undefined;
  };
  const baseNumbers = new Map(baseFolders.map((f) => [f.path, numberOf(f)]));
  const isFeatured = (folder) => {
    const raw = folder.files.get(SIGNAL_FILE);
    return raw ? parseSignal(raw).signal?.featured === true : false;
  };
  const baseFeatured = new Set(baseFolders.filter(isFeatured).map((f) => f.path));
  const newNumbers = [];

  for (const [path, { source, id }] of touched) {
    if (source === 'team' && !isTeam) {
      errors.push(`${clean(path)}: signals/team/ is for the BRAEK team; put your signal in signals/community/`);
      continue;
    }
    // The folder name comes from the pull request: check it before it goes into an API path.
    const nameProblems = folderProblems(id, now);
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
    const checked = checkFolder({ source, id, path, names, files }, now);
    errors.push(...checked.errors.map((e) => `${clean(path)}: ${clean(e)}`));
    warnings.push(...checked.warnings.map((w) => `${clean(path)}: ${clean(w)}`));

    const isNew = !baseNumbers.has(path);
    if (isNew && checked.signal && checked.signal.terms !== termsVersion) {
      errors.push(`${clean(path)}: terms: a new signal carries "${termsVersion}", the current TERMS.md`);
    }
    if (!isNew && !isMaintainer) {
      warnings.push(`${clean(path)}: changes a published signal; confirm the author of this pull request is its maker (git log for the folder)`);
    }
    if (source === 'team' && !isMaintainer && checked.signal?.featured === true && !baseFeatured.has(path)) {
      errors.push(`${clean(path)}: featured: only maintainers feature a signal; leave it out`);
    }
    const number = checked.signal?.number;
    if (!Number.isInteger(number)) continue;
    if (!isNew) {
      const before = baseNumbers.get(path);
      if (Number.isInteger(before) && before !== number) errors.push(`${clean(path)}: keep number ${before}; a signal's number never changes`);
    } else {
      newNumbers.push({ path, number });
    }
  }

  if (newNumbers.length) {
    // Every number on the base branch is taken, including those of the signals this pull request
    // edits: an existing signal keeps its number (above), so a new one never takes it.
    const used = [...baseNumbers.values()].filter(Number.isInteger);
    const first = nextNumber(used, retired);
    newNumbers.sort((a, b) => a.number - b.number);
    newNumbers.forEach(({ path, number }, i) => {
      if (number !== first + i) errors.push(`${clean(path)}: use number ${first + i}, the next free number`);
    });
  }
}

/** The job summary, in markdown, with every line from the pull request escaped. */
export function summary({ errors, warnings, notes }) {
  const lines = [];
  if (errors.length) {
    lines.push('### This candidate needs changes', '', ...errors.map((e) => `- ${md(e)}`), '');
    lines.push('Push a fix to the same branch and this check runs again.');
  } else {
    lines.push('### This candidate passes the checks', '', 'A person on the BRAEK team reviews it next. Once it is merged it becomes a signal on braek.ai/haloscope.');
  }
  if (warnings.length) lines.push('', '#### For the reviewer', '', ...warnings.map((w) => `- ${md(w)}`));
  if (notes.length) lines.push('', '#### Notes', '', ...notes.map((n) => `- ${md(n)}`));
  return `${lines.join('\n')}\n`;
}

async function cli() {
  const { GITHUB_TOKEN, GITHUB_REPOSITORY, PR_NUMBER, PR_AUTHOR = '', GITHUB_STEP_SUMMARY } = process.env;
  let result;
  try {
    if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !PR_NUMBER) throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY and PR_NUMBER are required');
    result = await checkPullRequest({
      api: githubApi(GITHUB_TOKEN),
      repo: GITHUB_REPOSITORY,
      prNumber: PR_NUMBER,
      author: PR_AUTHOR,
      maintainers: maintainersFrom(join(root, '.github', 'CODEOWNERS')),
      teamAuthors: teamAuthorsFrom(join(root, '.github', 'TEAM_AUTHORS')),
      baseFolders: loadFolders(root).folders,
      retired: loadRetired(root),
    });
  } catch (e) {
    result = { errors: [`the check could not finish: ${e.message}`], warnings: [], notes: [] };
  }
  for (const e of result.errors) console.log(`::error title=Haloscope::${clean(e)}`);
  for (const w of result.warnings) console.log(`::warning title=Haloscope review::${clean(w)}`);
  for (const n of result.notes) console.log(`::notice title=Haloscope::${clean(n)}`);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summary(result));
  process.exit(result.errors.length ? 1 : 0);
}

const isMain = () => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) await cli();
