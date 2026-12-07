import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEPENDABOT, checkPullRequest, md, summary } from '../check-pr.mjs';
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
function fakeApi(changed, head = {}) {
  const blobs = new Map();
  const routes = new Map([
    [`/repos/${REPO}/pulls/${PR}`, { head: { sha: HEAD } }],
    [`/repos/${REPO}/pulls/${PR}/files?per_page=100&page=1`, changed.map((filename) => ({ filename }))],
  ]);
  for (const [path, value] of Object.entries(head)) {
    const sha = `blob-${blobs.size}`;
    blobs.set(`/repos/${REPO}/git/blobs/${sha}`, bytes(value));
    const [, source, id] = path.split('/');
    routes.set(`/repos/${REPO}/contents/signals/${source}/${id}?ref=${HEAD}`, [
      { type: 'file', name: 'signal.json', path: `${path}/signal.json`, size: bytes(value).length, sha },
    ]);
  }
  return async (path) => {
    if (blobs.has(path)) return blobs.get(path);
    return routes.has(path) ? routes.get(path) : null;
  };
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
