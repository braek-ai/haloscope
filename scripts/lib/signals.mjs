// Reads signal folders from disk and checks each one with the shared rules.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  IMAGE_NAME_RE,
  MAX_JSON_BYTES,
  SIGNAL_FILE,
  SOURCES,
  fileListProblems,
  folderProblems,
  imageKeys,
  imageProblems,
  signalProblems,
} from './rules.mjs';

/** Files allowed beside the signal folders in signals/team and signals/community. */
const LOOSE_FILES = new Set(['README.md']);

/**
 * Every signal folder under <root>/signals: { source, id, path, names, files: Map(name -> Buffer) },
 * plus problems with anything else found there (links, stray files, nested folders).
 */
export function loadFolders(root) {
  const folders = [];
  const problems = [];
  for (const source of SOURCES) {
    const dir = join(root, 'signals', source);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir).sort()) {
      const p = join(dir, entry);
      const stat = lstatSync(p);
      if (stat.isSymbolicLink()) {
        problems.push(`signals/${source}/${entry}: links are not allowed`);
        continue;
      }
      if (stat.isFile()) {
        if (!LOOSE_FILES.has(entry)) problems.push(`signals/${source}/${entry}: only signal folders go here`);
        continue;
      }
      const names = [];
      const files = new Map();
      for (const name of readdirSync(p).sort()) {
        const fp = join(p, name);
        if (!lstatSync(fp).isFile()) {
          problems.push(`signals/${source}/${entry}/${name}: only files go in a signal folder`);
          continue;
        }
        names.push(name);
        files.set(name, readFileSync(fp));
      }
      folders.push({ source, id: entry, path: `signals/${source}/${entry}`, names, files });
    }
  }
  return { folders, problems };
}

/** Parse signal.json bytes. Returns { signal } or { error }. A UTF-8 byte-order mark is allowed. */
export function parseSignal(buf) {
  if (buf.length > MAX_JSON_BYTES) return { error: 'signal.json: at most 16 KB' };
  try {
    return { signal: JSON.parse(buf.toString('utf8').replace(/^﻿/, '')) };
  } catch (e) {
    return { error: `signal.json: not valid JSON (${e.message})` };
  }
}

/** Check one folder that has been read: { signal, errors, warnings }. */
export function checkFolder(folder, now = new Date()) {
  const errors = [...folderProblems(folder.id, now), ...fileListProblems(folder.names)];
  const warnings = [];
  let signal = null;
  const raw = folder.files.get(SIGNAL_FILE);
  if (raw) {
    const parsed = parseSignal(raw);
    if (parsed.error) errors.push(parsed.error);
    else signal = parsed.signal;
  }
  if (signal) {
    const result = signalProblems(signal, { source: folder.source, images: imageKeys(folder.names), now });
    errors.push(...result.errors);
    warnings.push(...result.warnings);
  }
  for (const name of folder.names) {
    if (IMAGE_NAME_RE.test(name)) errors.push(...imageProblems(name, folder.files.get(name)));
  }
  return { signal, errors, warnings };
}

/** retired.json: numbers of signals taken down. They are never used again. */
export function loadRetired(root) {
  const p = join(root, 'retired.json');
  if (!existsSync(p)) return [];
  const value = JSON.parse(readFileSync(p, 'utf8'));
  if (!Array.isArray(value) || !value.every((n) => Number.isInteger(n) && n > 0)) {
    throw new Error('retired.json must be a list of whole numbers, for example [4, 9]');
  }
  return value;
}
