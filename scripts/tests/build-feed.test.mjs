import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEED_SCHEMA, feedEntry } from '../build-feed.mjs';

const folder = { source: 'community', id: '2026-12-01-clinic-brief' };
const signal = (patch = {}) => ({
  number: 4,
  title: 'A cited brief on state privacy laws',
  type: 'report',
  summary: 'Twelve state privacy laws compared for a small clinic, with every claim cited.',
  brief: 'Compare the state privacy laws a small clinic in Ohio has to follow, and cite each one.',
  edition: 'cloud',
  feature: 'deep-search',
  edited: false,
  made: '2026-11-20',
  maker: { name: 'Sam Rivera' },
  terms: 'haloscope-terms-v1',
  ...patch,
});
const entry = (patch) => feedEntry({ folder, signal: signal(patch), cover: null, previews: [] });

test('the feed keeps its schema and item shape, with download added', () => {
  assert.equal(FEED_SCHEMA, 'haloscope-feed/1');
  assert.deepEqual(Object.keys(entry()), [
    'number', 'id', 'source', 'type', 'title', 'summary', 'brief', 'edition', 'feature', 'size', 'edited', 'model', 'made',
    'maker', 'link', 'download', 'cover', 'previews', 'featured',
  ]);
});

test('download goes into the feed, with a null label when there is none', () => {
  assert.deepEqual(entry({ download: { url: 'https://example.com/a.pdf', label: 'Download the PDF' } }).download, {
    url: 'https://example.com/a.pdf',
    label: 'Download the PDF',
  });
  assert.deepEqual(entry({ download: { url: 'https://example.com/a.pdf' } }).download, { url: 'https://example.com/a.pdf', label: null });
  assert.equal(entry().download, null);
});

test('addresses go into the feed in their normalised form', () => {
  const item = entry({
    maker: { name: 'Sam Rivera', url: 'https://Example.COM' },
    link: { url: 'https://EXAMPLE.com:443/a/../b' },
    download: { url: 'https://example.com/r%65port.pdf#page=2', label: 'PDF' },
  });
  assert.equal(item.maker.url, 'https://example.com/');
  assert.equal(item.link.url, 'https://example.com/b');
  assert.equal(item.download.url, 'https://example.com/r%65port.pdf#page=2');
  assert.equal(item.maker.url, new URL('https://Example.COM').href);
  assert.equal(entry().maker.url, null);
});

test('link is unchanged', () => {
  assert.deepEqual(entry({ link: { url: 'https://example.com/b' } }).link, { url: 'https://example.com/b', label: null });
  assert.equal(entry().link, null);
});
