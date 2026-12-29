import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEPENDABOT, checkPullRequest, md, summary, teamAuthorsFrom } from '../check-pr.mjs';
import { TERMS_VERSION } from '../lib/rules.mjs';

// The pull-request check, run against a fake GitHub API: no network, no token.
const NOW = new Date('2026-12-06T12:00:00Z');
const REPO = 'braek-ai/haloscope';
const PR = 7;
const HEAD = 'headsha';
const MAINTAINER = 'maintainer-one';

const signal = (number, patch = {}) => ({
  number,
  title: `A cited brief, number ${number}`,
  type: 'report',
  summary: 'Twelve state privacy laws compared for a small clinic, with every claim cited.',
  brief: 'Compare the state privacy laws a small clinic in Ohio has to follow, and cite each one.',
  edition: 'cloud',
  feature: 'deep-search',
  edited: false,
  made: '2026-11-20',
  maker: { name: 'Sam Rivera' },
  terms: TERMS_VERSION,
  ...patch,
});
const bytes = (value) => Buffer.from(JSON.stringify(value));

/** A signal folder as scripts/lib/signals.mjs loadFolders() reads it from the base branch. */
const folder = (source, id, value) => ({
  source,
  id,
  path: `signals/${source}/${id}`,
  names: ['signal.json'],
  files: new Map([['signal.json', bytes(value)]]),
});

/**
 * A fake api(path, accept) for one pull request. `changed` lists the file paths it changes;
 * `head` maps a folder path to its signal.json on the pull request's head (absent = removed).
 */
function fakeApi(changed, head = {}, { extra = {} } = {}) {
  const blobs = new Map();
  const routes = new Map([
    [`/repos/${REPO}/pulls/${PR}`, { head: { sha: HEAD } }],
    [`/repos/${REPO}/pulls/${PR}/files?per_page=100&page=1`, changed.map((filename) => ({ filename }))],
  ]);
  for (const [path, value] of Object.entries(head)) {
    const sha = `blob-${blobs.size}`;
    blobs.set(`/repos/${REPO}/git/blobs/${sha}`, bytes(value));
    const [, source, id] = path.split('/');
    // `extra` adds directory entries to a folder, as { [folder path]: [{ name, size }] }.
    const more = (extra[path] ?? []).map(({ name, size }, i) => ({ type: 'file', name, path: `${path}/${name}`, size, sha: `extra-${i}` }));
    routes.set(`/repos/${REPO}/contents/signals/${source}/${id}?ref=${HEAD}`, [
      { type: 'file', name: 'signal.json', path: `${path}/signal.json`, size: bytes(value).length, sha },
      ...more,
    ]);
  }
  const api = async (path) => {
    api.calls.push(path);
    if (blobs.has(path)) return blobs.get(path);
    return routes.has(path) ? routes.get(path) : null;
  };
  api.calls = [];
  return api;
}

const run = (opts) =>
  checkPullRequest({ repo: REPO, prNumber: PR, author: 'a-maker', maintainers: [MAINTAINER], baseFolders: [], retired: [], now: NOW, ...opts });

const TEAM_1 = 'signals/team/2026-11-29-approval-flow-slide';
const TEAM_2 = 'signals/team/2026-12-06-harness-benchmark';
const baseTeam1 = () => [folder('team', '2026-11-29-approval-flow-slide', signal(1, { maker: { name: 'BRAEK team' } }))];

test('a new signal beside an edit to an existing one takes the next free number', async () => {
  // The README's "featuring a team signal" flow: add signal 2 featured, unfeature signal 1.
  const result = await run({
    author: MAINTAINER,
    baseFolders: baseTeam1(),
    api: fakeApi([`${TEAM_1}/signal.json`, `${TEAM_2}/signal.json`], {
      [TEAM_1]: signal(1, { maker: { name: 'BRAEK team' }, featured: false }),
      [TEAM_2]: signal(2, { maker: { name: 'BRAEK team' }, featured: true }),
    }),
  });
  assert.deepEqual(result.errors, []);
});

test('a new signal may not reuse the number of a signal the pull request also edits', async () => {
  const result = await run({
    author: MAINTAINER,
    baseFolders: baseTeam1(),
    api: fakeApi([`${TEAM_1}/signal.json`, `${TEAM_2}/signal.json`], {
      [TEAM_1]: signal(1, { maker: { name: 'BRAEK team' } }),
      [TEAM_2]: signal(1, { maker: { name: 'BRAEK team' } }),
    }),
  });
  assert.ok(result.errors.some((e) => e.includes('use number 2')), result.errors.join('\n'));
});

test('an existing signal keeps its number', async () => {
  const result = await run({
    author: MAINTAINER,
    baseFolders: baseTeam1(),
    api: fakeApi([`${TEAM_1}/signal.json`], { [TEAM_1]: signal(5, { maker: { name: 'BRAEK team' } }) }),
  });
  assert.ok(result.errors.some((e) => e.includes('keep number 1')));
});

const COMMUNITY = 'signals/community/2026-12-01-clinic-brief';

test('a community signal with the next free number passes', async () => {
  const result = await run({ baseFolders: baseTeam1(), api: fakeApi([`${COMMUNITY}/signal.json`], { [COMMUNITY]: signal(2) }) });
  assert.deepEqual(result, { errors: [], warnings: [], notes: [] });
});

test('only Dependabot counts as Dependabot', async () => {
  const workflow = '.github/workflows/check.yml';
  const someone = await run({ author: 'someone-else', api: fakeApi([workflow]) });
  assert.ok(someone.errors.some((e) => e.includes(workflow)), 'a stranger changing a workflow');
  const bot = await run({ author: DEPENDABOT, api: fakeApi([workflow, 'package-lock.json']) });
  assert.deepEqual(bot.errors, []);
  assert.ok(bot.notes.some((n) => n.startsWith('dependency update')));
});

test('Dependabot may change the pinned actions and the lockfile, nothing else', async () => {
  for (const path of ['scripts/check-pr.mjs', '.github/CODEOWNERS', 'README.md']) {
    const result = await run({ author: DEPENDABOT, api: fakeApi(['package-lock.json', path]) });
    assert.ok(result.errors.some((e) => e.includes(path)), path);
  }
  const signalToo = await run({ author: DEPENDABOT, api: fakeApi(['package.json', `${COMMUNITY}/signal.json`], { [COMMUNITY]: signal(2) }) });
  assert.ok(signalToo.errors.length, 'and no signal folder');
});

test('a new signal carries the newest terms version', async () => {
  // A second terms version: the signal carries the first, which existing signals may keep.
  const termsVersion = 'haloscope-terms-v2';
  const fresh = await run({ termsVersion, api: fakeApi([`${COMMUNITY}/signal.json`], { [COMMUNITY]: signal(1) }) });
  assert.ok(fresh.errors.some((e) => e.includes(`a new signal carries "${termsVersion}"`)), fresh.errors.join('\n'));
  const published = await run({
    termsVersion,
    baseFolders: [folder('community', '2026-12-01-clinic-brief', signal(1))],
    api: fakeApi([`${COMMUNITY}/signal.json`], { [COMMUNITY]: signal(1, { title: 'A cited brief, revised' }) }),
  });
  assert.deepEqual(published.errors, []);
});

test('a change to a published signal from outside the team is flagged for the reviewer', async () => {
  const baseFolders = [folder('community', '2026-12-01-clinic-brief', signal(1))];
  const api = () => fakeApi([`${COMMUNITY}/signal.json`], { [COMMUNITY]: signal(1, { title: 'A cited brief, revised' }) });
  const outsider = await run({ baseFolders, api: api() });
  assert.deepEqual(outsider.errors, []);
  assert.ok(outsider.warnings.some((w) => w.includes('changes a published signal')));
  const maintainer = await run({ author: MAINTAINER, baseFolders, api: api() });
  assert.deepEqual(maintainer.warnings, []);
});

test('md escapes markdown so pull request text cannot add links, images or tables', () => {
  assert.equal(md('[x](y)'), '\\[x\\]\\(y\\)');
  assert.equal(md('![i](https)'), '\\!\\[i\\]\\(https\\)');
  assert.equal(md('a|b <b>c</b> *d* _e_ #f ~g~'), 'a\\|b \\<b\\>c\\</b\\> \\*d\\* \\_e\\_ \\#f \\~g\\~');
  assert.equal(md('tick ` and é'), "tick ' and ?");
});

/** The text md() leaves outside code spans: what GitHub may turn into links or mentions. */
const outsideCode = (s) => s.replace(/`[^`]*`/g, '');

test('md stops bare autolinks and @mentions', () => {
  for (const input of [
    'see https://evil.example/x now',
    'see http://evil.example now',
    'see www.evil.example now',
    'ping @hazemawadalla please',
    'ping @braek-ai/maintainers please',
    'write to someone@evil.example today',
    'ftp://evil.example/x',
  ]) {
    const out = outsideCode(md(input));
    assert.ok(!/:\/\/|\bwww\.|@/i.test(out), `${input} -> ${md(input)}`);
  }
  assert.equal(md('see https://evil.example/x now'), 'see `https://evil.example/x` now');
  assert.equal(md('ping @someone'), 'ping `@someone`');
});

test('an unknown JSON key cannot add a link or a mention to the job summary', async () => {
  const result = await run({
    api: fakeApi([`${COMMUNITY}/signal.json`], { [COMMUNITY]: { ...signal(1), 'https://evil.example/x': 1, '@hazemawadalla [x](y)': 1 } }),
  });
  const text = summary(result);
  assert.ok(result.errors.length);
  assert.ok(text.includes('"`https://evil.example/x`"'), text);
  assert.ok(!/:\/\/|@/.test(outsideCode(text)), text);
  assert.ok(text.includes('\\[x\\]\\(y\\)'));
});

test('md escapes & so an entity cannot spell a mention or a link', () => {
  assert.equal(md('&commat;octocat'), '&amp;commat;octocat');
  assert.equal(md('&lbrack;x&rbrack;(y)'), '&amp;lbrack;x&amp;rbrack;\\(y\\)');
  for (const input of ['&commat;octocat', 'a &amp; b', '&#x40;x', '&#64;octocat', '&#58;']) {
    assert.ok(!/&(?!amp;)/.test(outsideCode(md(input))), `${input} -> ${md(input)}`);
  }
});

test('md stops issue and pull request references', () => {
  assert.equal(md('see #1 and GH-12 and braek-ai/BRAEK#1427 now'), 'see `#1` and `GH-12` and `braek-ai/BRAEK#1427` now');
  for (const input of ['#1', 'fixes #42.', 'gh-7', 'GH-1', 'owner/repo#1', 'see a.b/c-d#9', 'x#5']) {
    const out = outsideCode(md(input));
    assert.ok(!/#\d|gh-\d|\/[\w.-]+\\?#/i.test(out), `${input} -> ${md(input)}`);
  }
  assert.equal(md('a #heading'), 'a \\#heading', 'a # without a number stays escaped text');
});

test('md stops issue, pull request and discussion paths', () => {
  assert.equal(
    md('owner/repo/issues/12, braek-ai/BRAEK/pull/1427 and a.b/c-d/discussions/4'),
    '`owner/repo/issues/12`, `braek-ai/BRAEK/pull/1427` and `a.b/c-d/discussions/4`',
  );
  for (const input of ['docs/braek-ai/BRAEK/pull/1427', 'x/y/issues/1/', 'o/r/pull/2/files', 'o/r/discussions/9#x']) {
    const out = outsideCode(md(input));
    assert.ok(!/\/(?:issues|pull|discussions)\/\d/.test(out), `${input} -> ${md(input)}`);
  }
});

test('md stops commit hashes and ranges', () => {
  assert.equal(md('at 56fc14d now'), 'at `56fc14d` now');
  assert.equal(md('56fc14d96ad8e2e825c8280be1a4c3057a9bae8c'), '`56fc14d96ad8e2e825c8280be1a4c3057a9bae8c`');
  assert.equal(md('74981ab...56fc14d'), '`74981ab...56fc14d`');
  assert.equal(md('74981ab..56fc14d'), '`74981ab..56fc14d`');
  assert.equal(md('abc123 and 2026-12-01'), 'abc123 and 2026-12-01', 'short runs are left alone');
  for (const input of ['deadbeef', 'see DEADBEEF1.', 'x 0123456789abcdef0123456789abcdef01234567 y', 'a1b2c3d4...e5f6a7b8']) {
    const out = outsideCode(md(input));
    assert.ok(!/(?<![0-9a-f])[0-9a-f]{7,}(?![0-9a-f])/i.test(out), `${input} -> ${md(input)}`);
  }
});

test('a changed file path cannot put an issue path in the job summary', async () => {
  const result = await run({ api: fakeApi(['notes/braek-ai/BRAEK/pull/1427', 'x/56fc14d96ad8e2e8']) });
  const text = summary(result);
  assert.ok(result.errors.some((e) => e.includes('also changes')), result.errors.join('\n'));
  assert.ok(!/\/(?:issues|pull|discussions)\/\d|56fc14d/.test(outsideCode(text)), text);
});

test('signals/team/ is closed to anyone outside the team', async () => {
  const api = fakeApi([`${TEAM_2}/signal.json`], { [TEAM_2]: signal(1) });
  const result = await run({ api });
  assert.ok(result.errors.some((e) => e.includes('signals/team/ is for the BRAEK team')), result.errors.join('\n'));
  assert.ok(!api.calls.some((p) => p.includes('/contents/')), 'its files are never read');
});

test('a file over the size limit is never downloaded', async () => {
  const big = signal(1, { brief: 'x'.repeat(17 * 1024) });
  const api = fakeApi([`${COMMUNITY}/signal.json`, `${COMMUNITY}/cover.png`], { [COMMUNITY]: big }, { extra: { [COMMUNITY]: [{ name: 'cover.png', size: 3 * 1024 * 1024 + 1 }] } });
  const result = await run({ api });
  assert.ok(result.errors.some((e) => e.includes('at most 16 KB')), result.errors.join('\n'));
  assert.ok(result.errors.some((e) => e.includes('cover.png: at most 3 MB')), result.errors.join('\n'));
  assert.ok(!api.calls.some((p) => p.includes('/git/blobs/')), api.calls.join('\n'));
});

test('the folder name is checked before it goes into an API path', async () => {
  for (const id of ['Not-A-Date', '2026-11-29-x?ref=main', '2026-11-29-..', '2026-11-29-a%2F..']) {
    const api = fakeApi([`signals/community/${id}/signal.json`]);
    const result = await run({ api });
    assert.ok(result.errors.some((e) => e.includes('folder "')), `${id}: ${result.errors.join('\n')}`);
    assert.ok(!api.calls.some((p) => p.includes('/contents/')), `${id}: ${api.calls.join('\n')}`);
  }
});

test('one signal per pull request from outside the team', async () => {
  const other = 'signals/community/2026-12-02-second-brief';
  const files = [`${COMMUNITY}/signal.json`, `${other}/signal.json`];
  const head = { [COMMUNITY]: signal(1), [other]: signal(2) };
  const outsider = await run({ api: fakeApi(files, head) });
  assert.ok(outsider.errors.includes('send one signal per pull request'), outsider.errors.join('\n'));
  const maintainer = await run({ author: MAINTAINER, api: fakeApi(files, head) });
  assert.deepEqual(maintainer.errors, []);
});

const AUTHOR = 'team-author';
const TEAM_NEW = 'signals/team/2026-12-05-linux-book';
const teamRun = (opts) => run({ author: AUTHOR, teamAuthors: [AUTHOR], baseFolders: baseTeam1(), ...opts });

test('a team author may add one signal to signals/team/, whatever the case of the login', async () => {
  const api = () => fakeApi([`${TEAM_NEW}/signal.json`], { [TEAM_NEW]: signal(2) });
  assert.deepEqual(await teamRun({ api: api() }), { errors: [], warnings: [], notes: [] });
  assert.deepEqual((await teamRun({ author: 'Team-Author', api: api() })).errors, []);
});

test('a team author is not a maintainer: no other file, no second signal, no removal', async () => {
  for (const path of ['.github/CODEOWNERS', '.github/TEAM_AUTHORS', 'scripts/check-pr.mjs', 'signals/team/README.md']) {
    const result = await teamRun({ api: fakeApi([`${TEAM_NEW}/signal.json`, path], { [TEAM_NEW]: signal(2) }) });
    assert.ok(result.errors.some((e) => e.includes(path)), path);
  }
  const two = await teamRun({ api: fakeApi([`${TEAM_NEW}/signal.json`, `${COMMUNITY}/signal.json`], { [TEAM_NEW]: signal(2), [COMMUNITY]: signal(3) }) });
  assert.ok(two.errors.some((e) => e.includes('one signal per pull request')));
  const removed = await teamRun({ api: fakeApi([`${TEAM_1}/signal.json`]) });
  assert.ok(removed.errors.some((e) => e.includes('only maintainers remove signals')));
});

test('a team author changing a published team signal is flagged, and only maintainers feature one', async () => {
  const edit = await teamRun({ api: fakeApi([`${TEAM_1}/signal.json`], { [TEAM_1]: signal(1) }) });
  assert.deepEqual(edit.errors, []);
  assert.ok(edit.warnings.some((w) => w.includes('changes a published signal')));
  const featured = await teamRun({ api: fakeApi([`${TEAM_NEW}/signal.json`], { [TEAM_NEW]: signal(2, { featured: true }) }) });
  assert.ok(featured.errors.some((e) => e.includes('only maintainers feature a signal')), featured.errors.join('\n'));
});

test('TEAM_AUTHORS: one login per line, comments ignored, no file means nobody', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haloscope-'));
  try {
    const file = join(dir, 'TEAM_AUTHORS');
    assert.deepEqual(teamAuthorsFrom(file), []);
    writeFileSync(file, '# @not-me\n@Team-Author\r\nother-1 # a note about @someone\n\ntwo words\n@org/team\n');
    assert.deepEqual(teamAuthorsFrom(file), ['team-author', 'other-1']);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
