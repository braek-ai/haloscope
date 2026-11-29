import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TERMS_VERSION,
  fileListProblems,
  folderProblems,
  imageKeys,
  nextNumber,
  numberProblems,
  signalProblems,
  urlProblems,
} from '../lib/rules.mjs';

const NOW = new Date('2026-11-29T12:00:00Z');

const valid = () => ({
  number: 3,
  title: 'A cited brief on state privacy laws',
  type: 'report',
  summary: 'Twelve state privacy laws compared for a small clinic, with every claim cited.',
  brief: 'Compare the state privacy laws a small clinic in Ohio has to follow, and cite each one.',
  edition: 'cloud',
  feature: 'deep-search',
  size: '42 sources',
  edited: false,
  made: '2026-11-20',
  maker: { name: 'Sam Rivera', role: 'Practice manager', sector: 'healthcare', url: 'https://example.com/sam' },
  link: { url: 'https://example.com/brief.pdf', label: 'Read the brief' },
  alt: { cover: 'The first page of the brief, with a table of twelve states' },
  terms: TERMS_VERSION,
});
const ctx = { source: 'community', images: ['cover'], now: NOW };
const errorsFor = (patch, c = ctx) => signalProblems({ ...valid(), ...patch }, c).errors;

test('a complete signal passes', () => {
  assert.deepEqual(signalProblems(valid(), ctx), { errors: [], warnings: [] });
});

test('folder names: date, short name, no future', () => {
  assert.deepEqual(folderProblems('2026-11-29-approval-flow-slide', NOW), []);
  assert.equal(folderProblems('Approval Flow', NOW).length, 1);
  assert.equal(folderProblems('2026-02-30-bad-date', NOW).length, 1);
  assert.equal(folderProblems('2027-01-01-from-the-future', NOW).length, 1);
  assert.equal(folderProblems('2026-11-29-double--hyphen', NOW).length, 1);
  assert.equal(folderProblems('2026-11-29-x?ref=main', NOW).length, 1);
});

test('folder contents: signal.json, one cover, up to four previews, nothing else', () => {
  assert.deepEqual(fileListProblems(['signal.json', 'cover.png', 'preview-1.jpg']), []);
  assert.equal(fileListProblems(['cover.png']).length, 1);
  assert.equal(fileListProblems(['signal.json', 'cover.png', 'cover.jpg']).length, 1);
  assert.equal(fileListProblems(['signal.json', 'cover.svg']).length, 1);
  assert.equal(fileListProblems(['signal.json', 'notes.md']).length, 1);
  assert.deepEqual(imageKeys(['signal.json', 'preview-2.webp', 'cover.png']), ['cover', 'preview-2']);
});

test('the old spelling of the product is refused', () => {
  assert.ok(errorsFor({ title: 'A report I made with Axion' }).some((e) => e.includes('AEXION')));
  assert.deepEqual(errorsFor({ title: 'A report I made with AEXION' }), []);
});

test('compliance, retention and guarantee claims are refused', () => {
  assert.ok(errorsFor({ summary: 'Our SOC 2 audit pack, built in an afternoon.' }).length);
  assert.ok(errorsFor({ summary: 'A HIPAA compliant intake summary for our clinic.' }).length);
  assert.ok(errorsFor({ summary: 'Certified for GDPR use across the whole team.' }).length);
  assert.ok(errorsFor({ summary: 'It runs with zero data retention on every call.' }).length);
  assert.ok(errorsFor({ summary: 'Guaranteed to catch every missing clause.' }).length);
  assert.deepEqual(errorsFor({ summary: 'A plain-language summary of what HIPAA asks of a two-person clinic.' }), []);
});

test('links, emails and phone numbers stay out of the text', () => {
  assert.ok(errorsFor({ summary: 'See https://example.com for the full version of it.' }).length);
  assert.ok(errorsFor({ summary: 'Questions? Write to sam@example.com about this one.' }).length);
  assert.ok(errorsFor({ summary: 'Call me on +1 (555) 010-0199 to talk about this one.' }).length);
  assert.deepEqual(errorsFor({ summary: 'A 187-page guide made on 2026-08-23 in twenty chapters.' }), []);
});

test('invisible and look-alike characters are refused', () => {
  assert.ok(errorsFor({ title: 'A report​ with a hidden space' }).length);
  assert.ok(errorsFor({ title: 'A report ‮esrever' }).length);
  assert.ok(errorsFor({ title: 'A report that trails off…' }).length);
  assert.ok(errorsFor({ title: 'Ａ full-width title here' }).length);
  assert.ok(errorsFor({ title: 'Two lines\nof title' }).length);
});

test('invisible characters cannot hide a banned word', () => {
  assert.ok(errorsFor({ summary: 'Our guar⁣antee: every clause checked twice over.' }).length, 'invisible separator');
  assert.ok(errorsFor({ summary: 'Built for a SOC\u{E0020}2 audit, made in an afternoon.' }).length, 'tag character');
  assert.ok(errorsFor({ title: 'A report️ with a variation selector' }).length, 'variation selector');
  assert.ok(errorsFor({ title: 'A report on two lines' }).length, 'line separator');
  assert.ok(errorsFor({ title: 'A report ㅤ with a filler' }).length, 'Hangul filler');
});

test('image descriptions follow the same claims rules', () => {
  assert.ok(errorsFor({ alt: { cover: 'A page stamped SOC 2 certified in the corner' } }).length);
  assert.ok(errorsFor({ alt: { cover: 'The first page of the Axion report' } }).length);
});

test('a maker’s own job title may name a framework; the reviewer sees it', () => {
  const { errors, warnings } = signalProblems({ ...valid(), maker: { name: 'Sam Rivera', role: 'HIPAA Compliance Officer' } }, ctx);
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((w) => w.startsWith('maker.role')));
});

test('a community maker naming BRAEK, or text naming a framework, is flagged for the reviewer', () => {
  assert.ok(signalProblems({ ...valid(), maker: { name: 'BRAEK team' } }, ctx).warnings.length);
  assert.deepEqual(signalProblems({ ...valid(), maker: { name: 'BRAEK team' } }, { ...ctx, source: 'team' }).warnings, []);
  const { errors, warnings } = signalProblems({ ...valid(), summary: 'Notes for a clinic getting ready for a HIPAA risk review.' }, ctx);
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((w) => w.includes('framework')));
});

test('outcome numbers are flagged for the reviewer, not refused', () => {
  const { errors, warnings } = signalProblems({ ...valid(), summary: 'This brief saved our team 10 hours a week on research.' }, ctx);
  assert.deepEqual(errors, []);
  assert.ok(warnings.length >= 1);
});

test('enums and the CLI pairing', () => {
  assert.ok(errorsFor({ type: 'poster' }).length);
  assert.ok(errorsFor({ edition: 'desktop' }).length);
  assert.ok(errorsFor({ edition: 'cli', feature: 'deep-search' }).length);
  assert.ok(errorsFor({ edition: 'cloud', feature: 'cli-agent' }).length);
  assert.deepEqual(errorsFor({ type: 'code', edition: 'cli', feature: 'cli-agent' }), []);
  assert.ok(errorsFor({ feature: 'image-generation' }).length, 'image generation makes an image');
});

test('dates, honesty flag and terms are required', () => {
  assert.ok(errorsFor({ made: '2026-13-01' }).length);
  assert.ok(errorsFor({ made: '2024-12-31' }).length);
  assert.ok(errorsFor({ made: '2027-01-01' }).length);
  assert.ok(errorsFor({ edited: 'no' }).length);
  assert.ok(errorsFor({ terms: undefined }).length);
});

test('only the team features a signal', () => {
  assert.ok(errorsFor({ featured: true }).length);
  assert.deepEqual(errorsFor({ featured: true }, { ...ctx, source: 'team' }), []);
});

test('every image has alt text, and alt text only for images that exist', () => {
  assert.ok(errorsFor({ alt: {} }).length);
  assert.ok(errorsFor({ alt: { cover: 'The first page of the brief', 'preview-1': 'A page that is not there' } }).length);
  assert.deepEqual(signalProblems({ ...valid(), alt: undefined }, { ...ctx, images: [] }).errors, []);
});

test('unknown fields are refused', () => {
  assert.ok(errorsFor({ html: '<b>hi</b>' }).length);
  assert.ok(errorsFor({ maker: { name: 'Sam Rivera', email: 'x' } }).length);
});

test('links are https, with a host name and no credentials', () => {
  assert.deepEqual(urlProblems('link.url', 'https://example.com/a?b=c'), []);
  assert.ok(urlProblems('link.url', 'http://example.com').length);
  assert.ok(urlProblems('link.url', 'javascript:alert(1)').length);
  assert.ok(urlProblems('link.url', 'https://user:pass@example.com').length);
  assert.ok(urlProblems('link.url', 'https://203.0.113.9/file').length);
  assert.ok(urlProblems('link.url', 'https://localhost/file').length);
  assert.ok(urlProblems('link.url', 'https://example.com/a b').length);
});

test('numbers are unique, never retired, and the next one is max + 1', () => {
  const list = [
    { path: 'a', number: 1 },
    { path: 'b', number: 2 },
    { path: 'c', number: 2 },
    { path: 'd', number: 4 },
  ];
  const problems = numberProblems(list, [4]);
  assert.equal(problems.length, 2);
  assert.equal(nextNumber([1, 2], [5]), 6);
  assert.equal(nextNumber([], []), 1);
});
