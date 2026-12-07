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

// braek.ai drops a signal whose maker fields break these rules (website/src/features/haloscope/
// signals.ts, parseSignal), so the check refuses them: a warning would let a signal merge and
// never appear.
const makerErrors = (maker, source = 'community') => signalProblems({ ...valid(), maker: { name: 'Sam Rivera', ...maker } }, { ...ctx, source }).errors;

test('a compliance phrase in the maker’s name, role or organization is refused, as on braek.ai', () => {
  assert.ok(makerErrors({ role: 'HIPAA Compliance Officer' }).some((e) => e.startsWith('maker.role')));
  assert.ok(makerErrors({ organization: 'GDPR Certified Consulting' }).some((e) => e.startsWith('maker.organization')));
  assert.ok(makerErrors({ name: 'SOC 2 Sam' }).some((e) => e.startsWith('maker.name')));
  assert.ok(makerErrors({ organization: 'HIPAA-ready Clinics' }).length);
  assert.ok(makerErrors({ role: 'HIPAA Compliance Officer' }, 'team').length, 'in every source');
  assert.deepEqual(makerErrors({ role: 'Practice manager', organization: 'Rivera Family Clinic' }), []);
});

test('a community maker named or organised as BRAEK or AEXION is refused, as on braek.ai', () => {
  assert.ok(makerErrors({ name: 'BRAEK team' }).some((e) => e.startsWith('maker.name')));
  assert.ok(makerErrors({ organization: 'AEXION Labs' }).some((e) => e.startsWith('maker.organization')));
  assert.ok(makerErrors({ organization: 'BRAEKteam' }).length, 'at the start of a word');
  assert.ok(makerErrors({ role: 'Founder, BRAEK' }).some((e) => e.startsWith('maker.role')));
  assert.ok(makerErrors({ name: 'B R A E K' }).length, 'spaced-out letters');
  assert.ok(makerErrors({ name: 'Braëk Studio' }).length, 'diacritics');
  assert.ok(makerErrors({ name: 'BRÆK' }).length, 'ligature');
  assert.ok(makerErrors({ name: 'Brek' }).length, 'the short spelling as a word');
  assert.deepEqual(makerErrors({ role: 'AEXION user' }), [], 'a role may say the maker uses AEXION');
  assert.deepEqual(makerErrors({ name: 'Daybreak Studio' }), []);
  assert.deepEqual(makerErrors({ name: 'Ola Brekke' }), []);
  assert.deepEqual(makerErrors({ name: 'Bob Raekelboom' }), []);
  assert.deepEqual(makerErrors({ name: 'BRAEK team' }, 'team'), [], 'the team signs as BRAEK');
});

test('text naming a framework without a claim is flagged for the reviewer', () => {
  const { errors, warnings } = signalProblems({ ...valid(), summary: 'Notes for a clinic getting ready for a HIPAA risk review.' }, ctx);
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((w) => w.includes('framework')));
});

// The site's claims list (CLAIMS in website/src/features/haloscope/signals.ts on braek-ai/BRAEK
// staging): anything it withholds must fail here first.
test('every claim braek.ai withholds is refused here', () => {
  const withheld = [
    'Built for our SOC II audit last spring.',
    'Ready for a SOC 3 report next quarter.',
    'Our SOC type 2 evidence, gathered by AEXION.',
    'The SOC audit binder, put together by AEXION.',
    'A guaranty that every clause was checked.',
    'Every figure guarantied by a second pass.',
    'A HIPAA-ready intake form for our clinic.',
    'A GDPR safe export of the customer list.',
    'A syllabus that meets FERPA for our school.',
    'Our HITRUST validated workflow, written up.',
    'FedRAMP authorized hosting notes for the team.',
    'StateRAMP approved vendors, compared side by side.',
    'A CJIS conformant evidence log for the county.',
    'An ISO/IEC 27701 aligned privacy notice.',
    'ISO 42001 attested model governance notes.',
    'Policies that comply with CCPA, in plain words.',
    'A plan audited against PCI DSS for the shop.',
    'It runs with zero retention on every call.',
    'Notes on our HIPPA compliance for the front desk.',
  ];
  for (const summary of withheld) assert.ok(errorsFor({ summary }).length, summary);
  assert.deepEqual(errorsFor({ summary: 'Our security operations SOC report for the month.' }), []);
});

const download = (d) => errorsFor({ download: d });

test('download: an https file link with an optional label, like link', () => {
  assert.deepEqual(download({ url: 'https://example.com/full-report.pdf', label: 'Download the PDF' }), []);
  assert.deepEqual(download({ url: 'https://example.com/full-report.pdf' }), []);
  assert.ok(download({ url: 'http://example.com/full-report.pdf' }).some((e) => e.startsWith('download.url')), 'http');
  assert.ok(download({ url: 'javascript:alert(1)' }).some((e) => e.startsWith('download.url')), 'javascript:');
  assert.ok(download({ url: 'https://user:pass@example.com/a.pdf' }).length, 'credentials');
  assert.ok(download({ url: 'https://203.0.113.9/a.pdf' }).length, 'IP address');
  const url = (n) => `https://example.com/${'a'.repeat(n - 'https://example.com/'.length)}`;
  assert.deepEqual(download({ url: url(300) }), []);
  assert.ok(download({ url: url(301) }).some((e) => e.startsWith('download.url')), 'too long');
  assert.ok(download({ label: 'Get it' }).some((e) => e.startsWith('download.url')), 'url required');
});

test('download: label 2 to 40 characters, under the same claims rules', () => {
  const at = (label) => download({ url: 'https://example.com/a.pdf', label });
  assert.deepEqual(at('Go'), []);
  assert.deepEqual(at('a'.repeat(40)), []);
  assert.ok(at('a').some((e) => e.startsWith('download.label')), 'too short');
  assert.ok(at('a'.repeat(41)).some((e) => e.startsWith('download.label')), 'too long');
  assert.ok(at('Guaranteed full report').some((e) => e.startsWith('download.label')), 'claims');
});

test('download: an object with url and label only', () => {
  assert.ok(download('https://example.com/a.pdf').some((e) => e.startsWith('download')));
  assert.ok(download({ url: 'https://example.com/a.pdf', size: '2 MB' }).some((e) => e.includes('unknown field "size"')));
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
  assert.deepEqual(urlProblems('link.url', 'https://user:pass@example.com'), ['link.url: no user name or password in the address']);
  assert.deepEqual(urlProblems('link.url', 'https://user@example.com'), ['link.url: no user name or password in the address']);
  assert.ok(urlProblems('link.url', 'https://203.0.113.9/file').length);
  assert.ok(urlProblems('link.url', 'https://localhost/file').length);
  assert.ok(urlProblems('link.url', 'https://example.com/a b').length);
});

test('a link is written https:// exactly, as the schema says', () => {
  // The URL parser accepts all of these as https; the raw text must still start with "https://".
  for (const url of ['https:example.com', 'https:/example.com', 'https:\\\\example.com\\a', 'HTTPS://example.com', 'Https://example.com', ' https://example.com']) {
    assert.ok(urlProblems('link.url', url).length, url);
    assert.ok(errorsFor({ link: { url } }).some((e) => e.startsWith('link.url')), `link ${url}`);
    assert.ok(errorsFor({ download: { url } }).some((e) => e.startsWith('download.url')), `download ${url}`);
    assert.ok(errorsFor({ maker: { name: 'Sam Rivera', url } }).some((e) => e.startsWith('maker.url')), `maker ${url}`);
  }
  assert.deepEqual(urlProblems('link.url', 'https://Example.com/A?b=C'), []);
});

test('the address shows the host it goes to', () => {
  // Each of these reads as one host in the text and another (or the same, hidden) to the parser.
  for (const url of [
    'https://evil.com\\@example.com/',
    'https://example.com\\@evil.com',
    'https://example.com\\a',
    'https://example.com/a\\b',
    'https:////example.com',
    'https://@example.com',
    'https://ex%61mple.com',
    'https://evil%2ecom/',
    'https://ex。ample.com',
    'https://example.com:443/a',
  ]) {
    assert.ok(urlProblems('link.url', url).length, url);
    assert.ok(errorsFor({ download: { url } }).some((e) => e.startsWith('download.url')), `download ${url}`);
    assert.ok(errorsFor({ maker: { name: 'Sam Rivera', url } }).some((e) => e.startsWith('maker.url')), `maker ${url}`);
  }
  assert.deepEqual(urlProblems('link.url', 'https://Example.COM/x'), []);
  assert.deepEqual(urlProblems('link.url', 'https://example.com?q=1'), []);
  assert.deepEqual(urlProblems('link.url', 'https://example.com#top'), []);
  assert.deepEqual(urlProblems('link.url', 'https://example.com:8443/a'), []);
  assert.deepEqual(urlProblems('link.url', 'https://example.com/a\\b'.replace('\\', '%5C')), []);
  // Look-alike letters from other scripts are the reviewer's to catch, here as on braek.ai.
  assert.deepEqual(urlProblems('link.url', 'https://еxample.com/'), []);
});

test('the published address stays within 300 characters', () => {
  const raw = `https://example.com/${'é'.repeat(280)}`;
  assert.equal([...raw].length, 300);
  assert.ok(new URL(raw).href.length > 300);
  for (const field of ['link', 'download']) {
    assert.ok(errorsFor({ [field]: { url: raw } }).some((e) => e.startsWith(`${field}.url`)), field);
  }
  assert.ok(errorsFor({ maker: { name: 'Sam Rivera', url: raw } }).some((e) => e.startsWith('maker.url')));
  const ascii = `https://example.com/${'a'.repeat(280)}`;
  assert.equal(new URL(ascii).href.length, 300);
  assert.deepEqual(urlProblems('link.url', ascii), []);
  // And the text itself: an address whose path folds away ("a/../") is still too long to write.
  const folding = `https://example.com/${'a/../'.repeat(60)}x`;
  assert.ok(folding.length > 300 && new URL(folding).href.length <= 300);
  for (const field of ['link', 'download']) {
    assert.ok(errorsFor({ [field]: { url: folding } }).some((e) => e.startsWith(`${field}.url`)), `${field} raw length`);
  }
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
