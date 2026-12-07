import { test } from 'node:test';
import assert from 'node:assert/strict';
import { malformed, watchFeeds } from '../watch-feed.mjs';

// The feed watcher, run against a fake fetch: no network.
const item = (patch = {}) => ({
  number: 1,
  title: 'An approval flow, drawn as one slide',
  type: 'image',
  edition: 'cloud',
  feature: 'image-generation',
  source: 'team',
  ...patch,
});

test('malformed counts the items braek.ai would drop', () => {
  assert.equal(malformed([item(), item({ number: 2, source: 'community' })]), 0);
  assert.equal(malformed([item(), null]), 1);
  assert.equal(malformed([item({ number: '1' })]), 1);
  assert.equal(malformed([item({ title: 7 })]), 1);
  assert.equal(malformed([item({ type: 'poster' })]), 1);
  assert.equal(malformed([item({ edition: 'desktop' })]), 1);
  assert.equal(malformed([item({ feature: 'magic' })]), 1);
  assert.equal(malformed([item({ source: 'braek' })]), 1);
  assert.equal(malformed([item({ type: 'poster' }), item({ source: 'x' }), item()]), 2);
});

const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const feed = (signals) => ({ schema: 'haloscope-feed/1', generated: '2026-12-06T00:00:00.000Z', signals });

async function watch(bodies) {
  const lines = [];
  const targets = Object.keys(bodies).map((name) => [name, `https://feed.test/${encodeURIComponent(name)}`]);
  const fetch = async (url) => {
    const name = decodeURIComponent(url.slice('https://feed.test/'.length));
    const [status, body] = bodies[name];
    return response(status, body);
  };
  const failed = await watchFeeds({ targets, fetch, log: (l) => lines.push(l) });
  return { failed, lines };
}

test('a good feed passes', async () => {
  const { failed, lines } = await watch({ 'GitHub Pages': [200, feed([item()])] });
  assert.equal(failed, false, lines.join('\n'));
});

test('a feed holding a malformed signal fails the watch', async () => {
  const { failed, lines } = await watch({ 'GitHub Pages': [200, feed([item(), item({ number: 2, type: 'poster' })])] });
  assert.equal(failed, true);
  assert.ok(lines.some((l) => l.startsWith('::error') && l.includes('1 malformed signal')), lines.join('\n'));
});

test('a missing feed, or something that is not a feed, fails the watch', async () => {
  assert.equal((await watch({ 'GitHub Pages': [404, null] })).failed, true);
  assert.equal((await watch({ 'GitHub Pages': [200, { schema: 'other', signals: [] }] })).failed, true);
});

test('an error status fails the watch even when its body looks like a feed', async () => {
  for (const status of [301, 404, 500, 503]) {
    const { failed, lines } = await watch({ 'GitHub Pages': [status, feed([item()])] });
    assert.equal(failed, true, `${status}`);
    assert.ok(lines.some((l) => l.startsWith('::error') && l.includes(`answered ${status}`)), lines.join('\n'));
  }
});

test('a count difference between the two copies is a warning, not a failure', async () => {
  const { failed, lines } = await watch({ 'GitHub Pages': [200, feed([item(), item({ number: 2 })])], 'braek.ai': [200, feed([item()])] });
  assert.equal(failed, false);
  assert.ok(lines.some((l) => l.startsWith('::warning')));
});
