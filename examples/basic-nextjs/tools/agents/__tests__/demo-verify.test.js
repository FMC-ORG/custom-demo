'use strict';
// sitecore-build-demo: deploy-aware verification helpers and CLI (backlog B5).
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { makeApp, writeFiles, read, exists } = require('./fixture');
const path = require('node:path');
const {
  shaMatches,
  checkIndexingPolicy,
  extractInternalLinks,
  parsePassed,
} = require('../../../.agents/skills/sitecore-build-demo/scripts/lib/verify-demo.cjs');

test('a deploy matches on full or short SHA, never on "local" or a missing header', () => {
  const full = 'dd55673a1b2c3d4e5f60718293a4b5c6d7e8f901';
  expect(shaMatches(full, 'dd55673a')).toBe(true);
  expect(shaMatches('dd55673a', full)).toBe(true);
  expect(shaMatches(full.toUpperCase(), full)).toBe(true);
  expect(shaMatches(full, 'b3457e8c')).toBe(false);
  expect(shaMatches('local', full)).toBe(false);
  expect(shaMatches('', full)).toBe(false);
  expect(shaMatches(full, 'dd5')).toBe(false); // too short to be meaningful
});

const demoRobots = [
  'User-agent: GPTBot',
  'Disallow: /',
  '',
  'User-agent: ClaudeBot',
  'Disallow: /',
  '',
  'User-agent: CCBot',
  'Disallow: /',
  '',
  'User-agent: Google-Extended',
  'Disallow: /',
  '',
  'User-agent: *',
  'Allow: /',
  '',
].join('\n');
const noindexHtml = '<head><meta name="robots" content="noindex, nofollow"/></head>';

test('the demo indexing policy passes for a noindex site that blocks AI crawlers only', () => {
  const checks = checkIndexingPolicy({
    robotsHeader: 'noindex, nofollow, noarchive',
    html: noindexHtml,
    robotsTxt: demoRobots,
  });
  expect(checks.filter((c) => !c.pass)).toEqual([]);
});

test('the policy flags an indexable site, a blanket Disallow, and advertised sitemaps', () => {
  const checks = checkIndexingPolicy({
    robotsHeader: null,
    html: '<head></head>',
    robotsTxt: 'User-agent: *\nDisallow: /\n\nSitemap: https://x/sitemap.xml\n',
  });
  const failed = checks.filter((c) => !c.pass).map((c) => c.name);
  expect(failed).toEqual([
    'robots-header',
    'meta-robots',
    'robots-ai-crawlers-blocked',
    'robots-search-engines-may-crawl',
    'robots-no-sitemaps',
  ]);
});

test('--expect-indexing inverts the header and meta checks', () => {
  const checks = checkIndexingPolicy({ robotsHeader: '', html: '<head></head>', robotsTxt: '', expectIndexing: true });
  expect(checks.every((c) => c.pass)).toBe(true);
});

test('the sweep collects same-origin pages once, skipping assets, APIs and other hosts', () => {
  const html = `
    <a href="/">Home</a><a href="/Articles">A</a><a href="/Articles/">A again</a>
    <a href="https://demo.example/About?x=1">About</a><a href="https://other.example/x">ext</a>
    <a href="/api/robots">api</a><a href="/sitemap.xml">sm</a><a href="#top">top</a>
    <a href="/_next/static/a.js">js</a><a href="/Articles/One">one</a>`;
  expect(extractInternalLinks(html, 'https://demo.example')).toEqual([
    '/',
    '/Articles',
    '/About',
    '/Articles/One',
  ]);
  expect(extractInternalLinks(html, 'https://demo.example', 2)).toEqual(['/', '/Articles']);
});

test('protocol output is summarized from the last "N/M passed" line', () => {
  expect(parsePassed('PASS a\nFAIL b\n\n11/12 passed. Screenshots in x/')).toEqual({ passed: 11, total: 12 });
  expect(parsePassed('crashed')).toBeNull();
});

const cli = path.resolve(__dirname, '../../../.agents/skills/sitecore-build-demo/scripts/verify-demo.mjs');
const protocols = ['search-verify', 'collection-verify', 'typeahead-verify'];

// Self-reference the fixture package as 'playwright' so the real protocols run offline.
function fakePlaywright(missing) {
  return `
    import { writeFileSync } from 'node:fs';
    import { basename } from 'node:path';
    writeFileSync(basename(process.argv[1], '.mjs') + '.called', '');
    const missing = ${JSON.stringify(missing)};
    const cards = ['First', 'Second', 'Third'];
    const counts = { AI: 2, Personalization: 3, Engineering: 4, Security: 2, Design: 2 };
    let url;
    const query = () => url.searchParams.get('q');
    const topics = () => url.searchParams.get('ArticleTopic')?.split('|') ?? [];
    const page = {
      goto(value) {
        url = new URL(value);
        if (url.origin !== 'https://demo.example') throw new Error('Unexpected URL: ' + value);
      },
      url: () => url.href,
      on() {}, waitForTimeout() {}, screenshot() {}, waitFor() {},
      locator(selector) {
        switch (selector) {
          case 'section.search-results': return page;
          case 'section.search-collection':
            return { ...page, count: () => Number(!missing.includes(url.pathname === '/' ? 'latest' : 'related')) };
          case 'h2': return { textContent: async () => url.pathname === '/' ? 'Latest Articles' : 'Related articles' };
          case 'h3': return { allTextContents: () => !query() ? cards : query() === 'canary' ? ['Canary Releases'] : [] };
          case 'p.text-sm': return { allTextContents: () => ['2026-03-01', '2026-02-01', '2026-01-01'] };
          case 'a': return {
            evaluateAll: () => cards.map((title) => '/Articles/' + title),
            first: () => ({ getAttribute: async () => '/Articles/Canary-Releases-Explained' }),
          };
          case '[role="search"] input': return {
            inputValue: query,
            fill: () => url.searchParams.delete('q'),
            pressSequentially: (value) => url.searchParams.set('q', value),
          };
          case 'p[aria-live="polite"]': return { textContent: () => {
            if (query()) return query() === 'canary' ? '1 result' : '0 results';
            return (topics().reduce((sum, topic) => sum + counts[topic], 0) || 13) + ' results';
          } };
          case '[data-testid="facet-sidebar"]': return { ...page, count: () => Number(!missing.includes('facets')) };
          case 'label': return { allTextContents: () => Object.keys(counts) };
          default: throw new Error('Unexpected selector: ' + selector);
        }
      },
      getByText: (text) => ({ count: () => Number(text === 'Topic') }),
      getByRole(role, options) {
        if (role === 'alert') return { first: () => ({ isVisible: async () => false }) };
        if (role === 'button') return { click: () => url.searchParams.delete('ArticleTopic') };
        const topic = Object.keys(counts).find((value) => options.name.test(value));
        return {
          evaluate: () => String(counts[topic]),
          check: () => url.searchParams.set('ArticleTopic', [...topics(), topic].join('|')),
          isChecked: () => topics().includes(topic),
        };
      },
    };
    export const chromium = { launch: () => ({ newPage: () => page, close() {} }) };
  `;
}

function verify({ included, homePlacement = 'after-hero', articles = 200, link = '/About', urlOnly = false, skip = false, missing = [] }) {
  const showcaseUrl = 'https://demo.example';
  const home = `${noindexHtml}<a href="${link}">Page</a>`;
  const cwd = makeApp({
    'package.json': { name: 'playwright', exports: './playwright.mjs' },
    'playwright.mjs': fakePlaywright(missing),
    'docs/ai/demos/acme/setup.json': { showcaseUrl },
    'offline.mjs': `
      import { writeFileSync } from 'node:fs';
      globalThis.fetch = async (url) => {
        writeFileSync('fetched', url);
        switch (new URL(url).pathname) {
          case '/': return new Response(${JSON.stringify(home)}, { headers: { 'x-robots-tag': 'noindex' } });
          case '/robots.txt': return new Response(${JSON.stringify(demoRobots)});
          case '/About': return new Response('About');
          case '/Articles': {
            const status = ${JSON.stringify(articles)};
            if (status === 'timeout') throw new DOMException('Timed out', 'TimeoutError');
            return new Response('Articles', { status });
          }
          default: throw new Error('Unexpected URL: ' + url);
        }
      };
    `,
  });
  try {
    if (included !== undefined) {
      writeFiles(cwd, {
        'docs/ai/demos/acme/demo-progress.yaml':
          `phases:\n  phase6_5_search:\n    included: ${JSON.stringify(included)}\n    homePlacement: ${homePlacement}\n`,
      });
    }
    for (const script of protocols) {
      const file = `.agents/skills/sitecore-search/scripts/${script}.mjs`;
      const source = script === 'typeahead-verify'
        ? "import 'playwright'; console.log('1/1 passed');"
        : read(path.resolve(__dirname, '../../..'), file);
      writeFiles(cwd, { [file]: source });
    }
    const args = urlOnly ? [showcaseUrl] : ['--client', 'acme'];
    if (skip) args.push('--skip-search');
    const run = spawnSync(
      process.execPath,
      ['--import', './offline.mjs', cli, ...args, '--out', 'result.json'],
      { cwd, encoding: 'utf8' },
    );
    if (run.status === 1) return { exit: 1, stderr: run.stderr, fetched: exists(cwd, 'fetched') };
    if (![0, 2].includes(run.status)) throw new Error(run.stderr || String(run.error));
    const result = JSON.parse(read(cwd, 'result.json'));
    const calls = protocols.filter((script) => exists(cwd, `${script}.called`));
    return { exit: run.status, stdout: run.stdout, ...result, calls, search: result.results.filter((r) => r.group === 'search') };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

test.each([404, 500, 'timeout'])('approved Search requires /Articles even if Home does not link it (%s)', (articles) => {
  const result = verify({ included: true, articles });
  expect(result).toMatchObject({ exit: 2, ok: false, search: [{ name: '/Articles', pass: false }] });
  expect(result.search[0].detail.toLowerCase()).toContain(String(articles));
  expect(result.results).toContainEqual(expect.objectContaining({ group: 'sweep', pass: true }));
});

test('excluded Search skips the protocols, not broken Home links to /Articles', () => {
  expect(verify({ included: false })).toMatchObject({ exit: 0, ok: true, search: [], calls: [] });
  expect(verify({ included: false, articles: 404 })).toMatchObject({ exit: 0, ok: true, search: [] });
  const broken = verify({ included: false, link: '/Articles', articles: 404 });
  expect(broken).toMatchObject({ exit: 2, ok: false, search: [] });
  expect(broken.results).toContainEqual(expect.objectContaining({ group: 'sweep', pass: false }));
});

test.each([{ included: true }, { included: undefined }, { included: null }, { included: false, urlOnly: true }])(
  'runs all protocols on a reachable /Articles for approved or auto-detected Search (%j)', (options) => {
    const result = verify(options);
    expect(result.exit).toBe(0);
    expect(result.search.map((r) => r.name)).toEqual(protocols);
    expect(result.skipped).toEqual([]);
    expect(result.search.map((r) => r.detail)).toEqual(['12/12 passed', '9/9 passed', '1/1 passed']);
  },
);

test.each(['true', 'false', 0, 1, {}, []])('invalid included (%j) fails before any request', (included) => {
  expect(verify({ included, articles: 500 })).toMatchObject({
    exit: 1, fetched: false, stderr: expect.stringContaining('phases.phase6_5_search.included'),
  });
});

test.each([
  ['facets', 'search-verify', 'FAIL facets'],
  ['related', 'collection-verify', 'FAIL related'],
  ['latest', 'collection-verify', 'FAIL component-present'],
])('approved Search fails without %s', (feature, script, failure) => {
  const result = verify({ included: true, missing: [feature] });
  expect(result).toMatchObject({ exit: 2, ok: false, skipped: [] });
  expect(result.search.filter((r) => !r.pass)).toMatchObject([{ name: script, detail: expect.stringContaining(failure) }]);
});

test('a named Home position still requires Latest Articles', () => {
  const result = verify({ included: true, homePlacement: 'before-footer', missing: ['latest'] });
  expect(result).toMatchObject({ exit: 2, ok: false, skipped: [] });
  expect(result.search.filter((r) => !r.pass)).toMatchObject([
    { name: 'collection-verify', detail: expect.stringContaining('FAIL component-present') },
  ]);
});

test('declining Latest on Home keeps all Search protocols, including Related', () => {
  const options = { included: true, homePlacement: 'none' };
  expect(verify({ ...options, missing: ['latest'] })).toMatchObject({
    exit: 0, calls: protocols, skipped: [{ name: 'latest' }],
  });
  const missing = verify({ ...options, missing: ['latest', 'related', 'facets'] });
  expect(missing).toMatchObject({ exit: 2, ok: false, skipped: [{ name: 'latest' }] });
  expect(missing.stdout).toContain('FAIL related');
  expect(missing.stdout).toContain('FAIL facets');
});

test.each([{}, { included: null }, { urlOnly: true }])('optional omissions are reported but never counted as passes (%j)', (options) => {
  const result = verify({ ...options, missing: ['facets', 'related'] });
  expect(result).toMatchObject({
    exit: 0, ok: true, skipped: [{ group: 'search', name: 'facets' }, { group: 'search', name: 'related' }],
  });
  expect(result.search.map((r) => r.detail)).toEqual(['7/7 passed', '7/7 passed', '1/1 passed']);
  expect(result.stdout).toContain('SKIP [search] facets');
  expect(result.stdout).toContain('SKIP [search] related');
});

test.each([{}, { included: null }, { urlOnly: true }])('auto-detection tolerates absent /Articles (%j)', (options) => {
  const result = verify({ ...options, articles: 404 });
  expect(result).toMatchObject({ exit: 0, ok: true, search: [] });
});

test('--skip-search leaves requested protocols unverified and outside the pass count', () => {
  const result = verify({ included: true, skip: true });
  expect(result).toMatchObject({
    exit: 0,
    search: [],
    calls: [],
    skipped: [{ group: 'search', detail: expect.stringContaining('--skip-search') }],
  });
  expect(result.passed).toBe(result.results.length);
  expect(result.total).toBe(result.results.length);
});

test('--skip-search does not waive the approved /Articles route', () => {
  const result = verify({ included: true, skip: true, articles: 404 });
  expect(result).toMatchObject({ exit: 2, ok: false, search: [{ name: '/Articles', pass: false }] });
});
