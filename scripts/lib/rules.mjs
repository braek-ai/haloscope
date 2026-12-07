// What a signal may contain. One set of rules for the pull-request check, the local validator
// and the publish build, so a signal that passes one passes all three.
import { domainToASCII } from 'node:url';
import { textProblems } from './text.mjs';
import { imageInfo } from './image-size.mjs';

// Every version of TERMS.md a published signal may carry, oldest first. A signal stays under the
// version it was sent with (TERMS.md section 8), so a new version is added here, never swapped in;
// new signals must carry the newest (scripts/check-pr.mjs).
export const TERMS_VERSIONS = ['haloscope-terms-v1'];
export const TERMS_VERSION = TERMS_VERSIONS[TERMS_VERSIONS.length - 1];
export const SOURCES = ['team', 'community'];
export const TYPES = ['report', 'book', 'deck', 'code', 'analysis', 'image', 'agent'];
export const EDITIONS = ['cloud', 'on-prem', 'cli'];
export const FEATURES = [
  'cited-chat',
  'knowledge-bases',
  'deep-search',
  'books',
  'slides',
  'image-generation',
  'code-interpreter',
  'agent-mode',
  'cli-agent',
];
export const SECTORS = ['healthcare', 'legal', 'finance', 'government', 'education', 'research', 'software', 'small-business', 'other'];
export const MODELS = ['local', 'hosted'];

export const SIGNAL_FILE = 'signal.json';
export const FOLDER_RE = /^(\d{4})-(\d{2})-(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
export const IMAGE_NAME_RE = /^(cover|preview-[1-4])\.(png|jpe?g|webp)$/;
export const MAX_FOLDER_LENGTH = 80;
export const MAX_JSON_BYTES = 16 * 1024;
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const MAX_PIXELS = 40_000_000;
export const MAX_FILES = 6; // signal.json, a cover and up to four preview pages
export const EARLIEST_MADE = '2025-01-01';

const LIMITS = {
  title: [3, 80],
  summary: [10, 200],
  brief: [3, 600],
  size: [1, 24],
  name: [2, 60],
  role: [2, 60],
  organization: [2, 60],
  label: [2, 40],
  alt: [10, 200],
};
const MAX_URL = 300;

const KEYS = new Set(['$schema', 'number', 'title', 'type', 'summary', 'brief', 'edition', 'feature', 'size', 'edited', 'model', 'made', 'maker', 'link', 'download', 'alt', 'featured', 'terms']);
const MAKER_KEYS = new Set(['name', 'role', 'organization', 'sector', 'url']);
const LINK_KEYS = new Set(['url', 'label']);

// braek.ai's own copy rules, applied to what a maker writes: once BRAEK shows a signal, its words
// read as BRAEK's. HARD fails the check in every field; SOFT is flagged for the reviewer.
// HARD is the site's list: CLAIMS in website/src/features/haloscope/signals.ts (braek-ai/BRAEK),
// whose parser drops any signal that breaks one. A rule here that is narrower than the site's lets a
// signal pass, merge and never appear, so change both together.
const FRAMEWORK = String.raw`(?:hipaa|hippa|gdpr|fedramp|stateramp|iso(?:[\s/-]*iec)?[\s-]*(?:27\d{3}|42001)|pci(?:[\s_-]*dss)?|cmmc|itar|ccpa|ferpa|hitrust|cjis)`;
const HELD = String.raw`(?:complian\w*|compl(?:y|ies|ied|ying)|conform\w*|certifi\w*|accredit\w*|approved|attest\w*|authori[sz]\w*|validat\w*|aligned|audited|meets?|satisf(?:y|ies|ied|ying)|adher\w*|fulfil\w*)`;
const HARD = [
  { re: /\baxion\b/i, why: 'the product is spelled AEXION' },
  {
    re: /\bsoc[\s_-]*(?:[123]|i{1,3}\b|one\b|two\b|three\b)|\bsoc\b[\s_-]*(?:type|audit\w*|attest\w*|exam\w*)|\bsoc\b[^.]{0,40}\b(?:type[\s_-]*(?:[123]|i{1,3}|one|two|three)\b|audit\w*|attest\w*)/i,
    why: 'no SOC or audit claims',
  },
  { re: new RegExp(String.raw`\b${FRAMEWORK}\b[^.]{0,60}\b${HELD}`, 'i'), why: 'no compliance or certification claims' },
  { re: new RegExp(String.raw`\b${HELD}\b[^.]{0,60}\b${FRAMEWORK}\b`, 'i'), why: 'no compliance or certification claims' },
  { re: new RegExp(String.raw`\b${FRAMEWORK}[\s-](?:ready|safe)\b`, 'i'), why: 'no compliance claims ("ready", "safe")' },
  { re: /\b(?:zdr|zero[\s-]*(?:data[\s-]*)?retention)\b/i, why: 'no data-retention claims' },
  { re: /\bguarant(?:ee|y|ie)\w*/i, why: 'no guarantees' },
  { re: /https?:\/\/|\bwww\./i, why: 'put links in "link" or "maker.url", not in the text' },
  { re: /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, why: 'no email addresses in the text' },
  { re: /(?<!\d)(?:\+?\d[\s().-]{0,2}){10,}(?!\d)/, why: 'no phone numbers in the text' },
];

// A community maker named or organised as BRAEK or AEXION speaks as BRAEK; a community role may not
// claim BRAEK, but may say the maker uses AEXION. Read folded, as the site does (foldName and
// POSES_AS_BRAEK in signals.ts): "BRÆK", "Braëk" and "B R A E K" read as "braek"; "brek" only as a
// whole word, so "Brekke" and "Daybreak" pass.
const POSES_AS_BRAEK = [/(?<![\p{L}\p{N}])(?:braek|aexion)/u, /(?<![\p{L}\p{N}])brek(?![\p{L}\p{N}])/u];
const CLAIMS_BRAEK = [/(?<![\p{L}\p{N}])braek/u, /(?<![\p{L}\p{N}])brek(?![\p{L}\p{N}])/u];

/** Lower case, diacritics and compatibility forms removed, æ as "ae", runs of single letters joined. */
export function foldName(value) {
  const s = value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ø/g, 'o');
  return s.replace(/(?<![\p{L}\p{N}])\p{L}(?:[\s._-]+\p{L}(?![\p{L}\p{N}])){2,}/gu, (m) => m.replace(/[\s._-]+/g, ''));
}
const SOFT = [
  { re: /\bair[\s-]*gap\w*/i, why: 'air-gap wording: check it describes the maker’s own setup' },
  { re: /\boffline\b/i, why: '"offline": check it is true of this signal' },
  { re: /\bnever\s+(?:leaves|left|sent|shared|stored)\b/i, why: 'a data-handling claim: check it is true and the maker’s own' },
  { re: /\bleak\w*/i, why: 'leak wording: keep the signal about the work' },
  { re: /\b(?:saved?|saving|cut|reduc\w+|faster|increas\w+|boost\w*)\b[^.]{0,40}\d/i, why: 'an outcome number: check it is the maker’s own, measured claim' },
  { re: /\d\s*%|\bpercent\b/i, why: 'a percentage: check it is the maker’s own, measured claim' },
  { re: new RegExp(String.raw`\b(?:${FRAMEWORK}|fisma|nist)\b`, 'i'), why: 'names a compliance framework: check the text claims no compliance' },
];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Length, text hygiene, then the claims rules by mode:
 *   'claims'  what the maker says about the work: HARD and SOFT
 *   'maker'   the maker's own name, role, organization: HARD and SOFT, and a community maker
 *             presenting as BRAEK refused (braek.ai drops it)
 *   'alt'     image descriptions: HARD only (an alt attribute is copy on braek.ai too)
 */
function checkText(label, value, [min, max], errors, warnings, mode = 'claims', source) {
  if (typeof value !== 'string') {
    errors.push(`${label}: must be text`);
    return;
  }
  const length = [...value].length;
  if (length < min || length > max) errors.push(`${label}: ${min} to ${max} characters (it has ${length})`);
  for (const problem of textProblems(value)) errors.push(`${label}: ${problem}`);
  for (const { re, why } of HARD) if (re.test(value)) errors.push(`${label}: ${why}`);
  if (mode === 'alt') return;
  for (const { re, why } of SOFT) if (re.test(value)) warnings.push(`${label}: ${why}`);
  if (mode === 'maker' && source !== 'team') {
    const folded = foldName(value);
    const rules = label === 'maker.role' ? CLAIMS_BRAEK : POSES_AS_BRAEK;
    if (rules.some((re) => re.test(folded))) {
      errors.push(
        label === 'maker.role'
          ? `${label}: a community role may not claim BRAEK (braek.ai withholds it); "AEXION user" is fine`
          : `${label}: a community maker may not be named or organised as BRAEK or AEXION (braek.ai withholds it)`,
      );
    }
  }
}

/** A link-like field ("link", "download"): an object with an https url and an optional label. */
function checkLinkObject(field, value, errors, warnings) {
  if (value === undefined) return;
  if (!isObject(value)) {
    errors.push(`${field}: an object with a "url"`);
    return;
  }
  for (const key of Object.keys(value)) if (!LINK_KEYS.has(key)) errors.push(`${field}: unknown field "${key}"`);
  errors.push(...urlProblems(`${field}.url`, value.url));
  if (value.label !== undefined) checkText(`${field}.label`, value.label, LIMITS.label, errors, warnings);
}

/**
 * True when the text between "https://" and the next "/", "?" or "#" is the host the parser reads,
 * ignoring case: no empty, "@", percent-encoded or ideographic-dot hosts, and no default port.
 * A host in another script (a look-alike) is compared in its ASCII (punycode) form and left to the
 * reviewer, as braek.ai documents.
 */
function showsHost(value, url) {
  const authority = value.slice('https://'.length).split(/[/?#]/, 1)[0];
  if (/^[\x21-\x7e]*$/.test(authority)) return authority.toLowerCase() === url.host;
  if (/[%@\u3002]/.test(authority)) return false;
  return domainToASCII(authority) === url.host;
}

/** Errors for one URL a signal links to: https only, no credentials, a real host name. */
export function urlProblems(label, value) {
  if (typeof value !== 'string') return [`${label}: must be text`];
  if (value.length > MAX_URL) return [`${label}: at most ${MAX_URL} characters`];
  if (/\s/.test(value) || textProblems(value).length) return [`${label}: remove spaces and special characters`];
  // The URL parser also reads "https:example.com", "https:\\example.com" and "HTTPS://" as https;
  // the address is written the one way the schema shows.
  if (!value.startsWith('https://')) return [`${label}: must start with https://`];
  // The parser reads "\" as "/", so text such as "https://evil.com\@example.com" shows one host and
  // goes to another.
  if (value.includes('\\')) return [`${label}: no backslashes`];
  let url;
  try {
    url = new URL(value);
  } catch {
    return [`${label}: not a valid address`];
  }
  if (url.username || url.password) return [`${label}: no user name or password in the address`];
  if (!showsHost(value, url)) return [`${label}: write the host plainly, as https://${url.host}/...`];
  const problems = [];
  // What is published is url.href, which percent-encoding can make longer than the text.
  if (url.href.length > MAX_URL) problems.push(`${label}: at most ${MAX_URL} characters once encoded (it is ${url.href.length})`);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url.hostname) || /^[\d.]+$/.test(url.hostname)) problems.push(`${label}: use a domain name, not an IP address`);
  return problems;
}

/** True when `value` is a real calendar date written YYYY-MM-DD. */
export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Today in UTC, plus one day so a maker ahead of UTC is never refused. */
export function latestAllowedDate(now = new Date()) {
  return new Date(now.getTime() + 24 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Errors for a signal folder's name (`YYYY-MM-DD-short-name`). */
export function folderProblems(id, now = new Date()) {
  const m = FOLDER_RE.exec(id);
  if (!m) return [`folder "${id}": name it YYYY-MM-DD-short-name, lower-case letters, digits and single hyphens`];
  const problems = [];
  if (id.length > MAX_FOLDER_LENGTH) problems.push(`folder "${id}": at most ${MAX_FOLDER_LENGTH} characters`);
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!isDate(date)) problems.push(`folder "${id}": ${date} is not a date`);
  else if (date > latestAllowedDate(now)) problems.push(`folder "${id}": the date is in the future`);
  return problems;
}

/** Errors for the list of file names in one signal folder. */
export function fileListProblems(names) {
  const problems = [];
  if (!names.includes(SIGNAL_FILE)) problems.push(`add ${SIGNAL_FILE}`);
  const keys = new Map();
  for (const name of names) {
    if (name === SIGNAL_FILE) continue;
    const m = IMAGE_NAME_RE.exec(name);
    if (!m) {
      problems.push(`"${name}" is not allowed here: a signal folder holds ${SIGNAL_FILE}, cover.png|jpg|webp and preview-1 to preview-4`);
      continue;
    }
    if (keys.has(m[1])) problems.push(`two files for ${m[1]}: keep one`);
    keys.set(m[1], name);
  }
  if (names.length > MAX_FILES) problems.push(`at most ${MAX_FILES} files in a signal folder`);
  return problems;
}

/** The image keys ("cover", "preview-1"...) present in a folder, from its file names. */
export function imageKeys(names) {
  return names.map((n) => IMAGE_NAME_RE.exec(n)?.[1]).filter(Boolean).sort();
}

/**
 * Errors and reviewer warnings for one signal.json, already parsed.
 * ctx: { source: 'team' | 'community', images: ['cover', 'preview-1', ...], now?: Date }
 */
export function signalProblems(signal, ctx) {
  const errors = [];
  const warnings = [];
  const now = ctx.now ?? new Date();
  if (!isObject(signal)) return { errors: ['signal.json must hold one JSON object'], warnings };

  for (const key of Object.keys(signal)) if (!KEYS.has(key)) errors.push(`unknown field "${key}"`);

  if (!Number.isInteger(signal.number) || signal.number < 1 || signal.number > 999999) errors.push('number: a whole number from 1 (a maintainer can tell you the next free one)');

  checkText('title', signal.title, LIMITS.title, errors, warnings);
  checkText('summary', signal.summary, LIMITS.summary, errors, warnings);
  checkText('brief', signal.brief, LIMITS.brief, errors, warnings);

  if (!TYPES.includes(signal.type)) errors.push(`type: one of ${TYPES.join(', ')}`);
  if (!EDITIONS.includes(signal.edition)) errors.push(`edition: one of ${EDITIONS.join(', ')}`);
  if (!FEATURES.includes(signal.feature)) errors.push(`feature: one of ${FEATURES.join(', ')}`);
  if ((signal.edition === 'cli') !== (signal.feature === 'cli-agent') && EDITIONS.includes(signal.edition) && FEATURES.includes(signal.feature)) {
    errors.push('feature: "cli-agent" goes with edition "cli", and only with it');
  }
  if (signal.feature === 'image-generation' && signal.type !== 'image') errors.push('type: image generation makes an "image"');

  if (signal.size !== undefined) checkText('size', signal.size, LIMITS.size, errors, warnings);
  if (typeof signal.edited !== 'boolean') errors.push('edited: true if you changed what AEXION handed back, false if you did not');
  if (signal.model !== undefined && !MODELS.includes(signal.model)) errors.push(`model: one of ${MODELS.join(', ')}`);

  if (!isDate(signal.made)) errors.push('made: the date AEXION made it, YYYY-MM-DD');
  else if (signal.made < EARLIEST_MADE || signal.made > latestAllowedDate(now)) errors.push('made: a date from 2025 to today');

  if (!isObject(signal.maker)) {
    errors.push('maker: an object with at least a "name"');
  } else {
    for (const key of Object.keys(signal.maker)) if (!MAKER_KEYS.has(key)) errors.push(`maker: unknown field "${key}"`);
    checkText('maker.name', signal.maker.name, LIMITS.name, errors, warnings, 'maker', ctx.source);
    if (signal.maker.role !== undefined) checkText('maker.role', signal.maker.role, LIMITS.role, errors, warnings, 'maker', ctx.source);
    if (signal.maker.organization !== undefined) checkText('maker.organization', signal.maker.organization, LIMITS.organization, errors, warnings, 'maker', ctx.source);
    if (signal.maker.sector !== undefined && !SECTORS.includes(signal.maker.sector)) errors.push(`maker.sector: one of ${SECTORS.join(', ')}`);
    if (signal.maker.url !== undefined) errors.push(...urlProblems('maker.url', signal.maker.url));
  }

  checkLinkObject('link', signal.link, errors, warnings);
  checkLinkObject('download', signal.download, errors, warnings);

  const images = ctx.images ?? [];
  if (images.length && !isObject(signal.alt)) {
    errors.push(`alt: describe each image in one line, for example { "cover": "..." }`);
  } else if (signal.alt !== undefined) {
    if (!isObject(signal.alt)) errors.push('alt: an object');
    else {
      for (const key of Object.keys(signal.alt)) if (!images.includes(key)) errors.push(`alt.${key}: there is no ${key} image in the folder`);
      for (const key of images) {
        if (signal.alt[key] === undefined) errors.push(`alt.${key}: describe this image in one line`);
        else checkText(`alt.${key}`, signal.alt[key], LIMITS.alt, errors, warnings, 'alt');
      }
    }
  }

  if (signal.featured !== undefined) {
    if (typeof signal.featured !== 'boolean') errors.push('featured: true or false');
    else if (signal.featured && ctx.source !== 'team') errors.push('featured: only the BRAEK team sets this');
  }

  if (!TERMS_VERSIONS.includes(signal.terms)) errors.push(`terms: "${TERMS_VERSION}" (it records that you accept TERMS.md)`);

  return { errors, warnings };
}

/** Errors for one image file, from its bytes (header only, nothing is decoded). */
export function imageProblems(name, buf) {
  const m = IMAGE_NAME_RE.exec(name);
  if (!m) return [`"${name}" is not an allowed image name`];
  const [, key, ext] = m;
  if (buf.length > MAX_IMAGE_BYTES) return [`${name}: at most 3 MB`];
  const info = imageInfo(buf);
  const expected = ext === 'png' ? 'png' : ext === 'webp' ? 'webp' : 'jpeg';
  if (!info) return [`${name}: not a PNG, JPEG or WebP image we can read`];
  if (info.format !== expected) return [`${name}: the file is a ${info.format.toUpperCase()}; rename it to match`];
  const problems = [];
  const { width, height } = info;
  if (width * height > MAX_PIXELS) problems.push(`${name}: at most 40 megapixels`);
  const ratio = width / height;
  if (key === 'cover') {
    if (width < 1200) problems.push(`${name}: at least 1200 px wide (it is ${width})`);
    if (ratio < 1.25 || ratio > 2) problems.push(`${name}: a landscape image, between 5:4 and 2:1 (it is ${width}×${height}); 16:10 or 16:9 is best`);
  } else {
    if (Math.max(width, height) < 800) problems.push(`${name}: at least 800 px on its long side`);
    if (ratio < 0.5 || ratio > 2) problems.push(`${name}: between 1:2 and 2:1 (it is ${width}×${height})`);
  }
  return problems;
}

/** Errors for the signal numbers across the whole set: unique, and never a retired one. */
export function numberProblems(signals, retired) {
  const problems = [];
  const seen = new Map();
  for (const s of signals) {
    if (!Number.isInteger(s.number)) continue;
    if (retired.includes(s.number)) problems.push(`${s.path}: number ${s.number} is retired`);
    if (seen.has(s.number)) problems.push(`${s.path}: number ${s.number} is also used by ${seen.get(s.number)}`);
    seen.set(s.number, s.path);
  }
  return problems;
}

/** The next free signal number: one more than any number used or retired. */
export function nextNumber(numbers, retired) {
  return Math.max(0, ...numbers, ...retired) + 1;
}
