#!/usr/bin/env node
// Fetches the published feed (and braek.ai's copy, when SITE_FEED_URL is set) and checks that each
// answers with a feed this repository built. Used by .github/workflows/watch.yml.
const FEED_SCHEMA = 'haloscope-feed/1';
const targets = [
  ['GitHub Pages', process.env.PAGES_FEED_URL],
  ['braek.ai', process.env.SITE_FEED_URL],
].filter(([, url]) => url);

let failed = false;
const counts = {};
for (const [name, url] of targets) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'braek-haloscope-watch', 'Cache-Control': 'no-cache' } });
    if (!res.ok) throw new Error(`answered ${res.status}`);
    const feed = await res.json();
    if (feed.schema !== FEED_SCHEMA || !Array.isArray(feed.signals)) throw new Error('is not a Haloscope feed');
    counts[name] = feed.signals.length;
    console.log(`✓ ${name}: ${feed.signals.length} signals, built ${feed.generated}`);
  } catch (e) {
    failed = true;
    console.log(`::error title=Haloscope feed::${name} (${url}) ${e.message}`);
  }
}
if (counts['GitHub Pages'] !== undefined && counts['braek.ai'] !== undefined && counts['GitHub Pages'] !== counts['braek.ai']) {
  // braek.ai caches the feed for a few minutes, so a short difference after a merge is expected.
  console.log(`::warning title=Haloscope feed::braek.ai shows ${counts['braek.ai']} signals, GitHub Pages ${counts['GitHub Pages']}`);
}
process.exit(failed ? 1 : 0);
