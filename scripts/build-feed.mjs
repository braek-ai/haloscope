#!/usr/bin/env node
// Builds what braek.ai/haloscope reads (.github/workflows/publish.yml):
//   _site/feed.json                 every signal, newest number first
//   _site/media/<number>.webp       the cover
//   _site/media/<number>-<k>.webp   preview page k (1 to 4)
//   _site/index.html                a pointer to the page, kept out of search
// It refuses to build if any signal breaks a rule, so a bad merge never replaces the feed that is
// live. Every image is decoded once here, in a job with a read-only token, and re-encoded to WebP:
// metadata (camera, location) is dropped and only pixels reach the site.
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { IMAGE_NAME_RE, MAX_PIXELS, numberProblems } from './lib/rules.mjs';
import { checkFolder, loadFolders, loadRetired } from './lib/signals.mjs';

export const FEED_SCHEMA = 'haloscope-feed/1';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outArg = process.argv.indexOf('--out');
const out = resolve(root, outArg > -1 ? process.argv[outArg + 1] : '_site');
const WIDTH = { cover: 1600, preview: 1200 };
const MAX_OUTPUT_BYTES = 450 * 1024;

sharp.cache(false);

async function encode(buf, width) {
  let last;
  for (const quality of [82, 72, 62, 52]) {
    last = await sharp(buf, { limitInputPixels: MAX_PIXELS, failOn: 'error', pages: 1 })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality, effort: 5 })
      .toBuffer({ resolveWithObject: true });
    if (last.data.length <= MAX_OUTPUT_BYTES) break;
  }
  return { data: last.data, width: last.info.width, height: last.info.height };
}

function commit() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex, nofollow">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Haloscope feed</title>
</head>
<body style="font-family: system-ui, sans-serif; max-width: 40rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.6">
<h1>Haloscope feed</h1>
<p>This is the data behind <a href="https://braek.ai/haloscope">braek.ai/haloscope</a>, the page of finished work made with AEXION.</p>
<p>To send a signal, see <a href="https://github.com/braek-ai/haloscope">github.com/braek-ai/haloscope</a>.</p>
</body>
</html>
`;

// Addresses go out normalised (lower-case host, resolved path), the form braek.ai shows; the rules
// have already checked each one.
const href = (url) => (url ? new URL(url).href : null);
const linkEntry = (value) => (value ? { url: href(value.url), label: value.label ?? null } : null);

/**
 * One feed item from a checked signal and its encoded images. braek.ai reads these fields
 * (website/src/features/haloscope/signals.ts) and ignores any it does not know, so a new optional
 * field such as `download` can go out before the site shows it.
 */
export function feedEntry({ folder, signal, cover, previews }) {
  return {
    number: signal.number,
    id: folder.id,
    source: folder.source,
    type: signal.type,
    title: signal.title,
    summary: signal.summary,
    brief: signal.brief,
    edition: signal.edition,
    feature: signal.feature,
    size: signal.size ?? null,
    edited: signal.edited,
    model: signal.model ?? null,
    made: signal.made,
    maker: {
      name: signal.maker.name,
      role: signal.maker.role ?? null,
      organization: signal.maker.organization ?? null,
      sector: signal.maker.sector ?? null,
      url: href(signal.maker.url),
    },
    link: linkEntry(signal.link),
    download: linkEntry(signal.download),
    cover,
    previews,
    featured: signal.featured === true,
  };
}

async function main() {
  const { folders, problems } = loadFolders(root);
  const errors = [...problems];
  const checked = [];
  for (const folder of folders) {
    const result = checkFolder(folder);
    errors.push(...result.errors.map((e) => `${folder.path}: ${e}`));
    checked.push({ folder, signal: result.signal, path: folder.path, number: result.signal?.number });
  }
  errors.push(...numberProblems(checked, loadRetired(root)));
  if (errors.length) {
    for (const e of errors) console.error(`::error title=Haloscope::${e.replace(/[\r\n]/g, ' ')}`);
    throw new Error(`${errors.length} problem${errors.length === 1 ? '' : 's'}; the feed was not built`);
  }

  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'media'), { recursive: true });

  const signals = [];
  for (const { folder, signal } of checked) {
    const n = signal.number;
    let cover = null;
    const previews = [];
    for (const name of folder.names) {
      const m = IMAGE_NAME_RE.exec(name);
      if (!m) continue;
      const key = m[1];
      const isCover = key === 'cover';
      const img = await encode(folder.files.get(name), isCover ? WIDTH.cover : WIDTH.preview);
      const k = isCover ? null : Number(key.slice('preview-'.length));
      writeFileSync(join(out, 'media', isCover ? `${n}.webp` : `${n}-${k}.webp`), img.data);
      const meta = { width: img.width, height: img.height, alt: signal.alt[key] };
      if (isCover) cover = meta;
      else previews.push({ n: k, ...meta });
    }
    previews.sort((a, b) => a.n - b.n);
    signals.push(feedEntry({ folder, signal, cover, previews }));
  }
  signals.sort((a, b) => b.number - a.number);

  const feed = { schema: FEED_SCHEMA, generated: new Date().toISOString(), commit: commit(), signals };
  writeFileSync(join(out, 'feed.json'), `${JSON.stringify(feed, null, 2)}\n`);
  writeFileSync(join(out, 'index.html'), INDEX_HTML);
  console.log(`Built ${signals.length} signal${signals.length === 1 ? '' : 's'} into ${out}`);
}

const isMain = () => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) await main();
