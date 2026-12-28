#!/usr/bin/env node
/**
 * One-command verification of a deployed demo (backlog B5).
 *
 * Usage (from examples/basic-nextjs):
 *   node .agents/skills/sitecore-build-demo/scripts/verify-demo.mjs [url] [--client <name>]
 *        [--expect-indexing] [--max-pages <n>] [--skip-search] [--out <file>]
 *
 * Checks:
 *   1. deployed commit (X-Build-Sha) — reported, not asserted (use wait-for-deploy.mjs first)
 *   2. indexing policy (ADR 0012): noindex header + meta, AI crawlers blocked, search engines
 *      may crawl, no sitemaps — or the opposite with --expect-indexing
 *   3. page sweep: every same-origin page linked from Home (and /Articles) answers < 400.
 *      Server-rendered links only — search cards render client-side; the search
 *      protocols below open those in a browser.
 *   4. --client reads the Search decision from demo-progress.yaml. Approval requires
 *      /Articles, facets, Related and Latest (unless declined on Home), plus typeahead.
 *      Exclusion leaves only the normal page sweep.
 *      Without a decision, auto-detect Search by /Articles. --skip-search skips browser
 *      protocols only. Skips are listed separately; ok covers executed checks only.
 *
 * url defaults to showcaseUrl in docs/ai/demos/<client>/setup.json. The result is written to
 * docs/ai/demos/<client>/verify-result.json (gitignored) or .tmp-search-verify/verify-result.json.
 * Exit codes: 0 = executed checks passed, 2 = failures, 1 = usage/setup error.
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');
const { checkIndexingPolicy, extractInternalLinks, parsePassed } = require('./lib/verify-demo.cjs');

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));

if (args.includes('--help')) {
  console.log(readFileSync(new URL(import.meta.url)).toString().split('*/')[0]);
  process.exit(0);
}

const client = opt('client');
const demoDir = client && join('docs/ai/demos', client);
let base = positional[0];
if (!base && demoDir) {
  try {
    base = JSON.parse(readFileSync(join(demoDir, 'setup.json'), 'utf8')).showcaseUrl;
  } catch {
    // reported below
  }
}
if (!base) {
  console.error('No URL. Pass one, or --client <name> with showcaseUrl in setup.json.');
  process.exit(1);
}
base = base.replace(/\/$/, '');
const out =
  opt('out') ||
  (demoDir ? join(demoDir, 'verify-result.json') : '.tmp-search-verify/verify-result.json');

let search;
if (demoDir) {
  try {
    const progress = yaml.load(readFileSync(join(demoDir, 'demo-progress.yaml'), 'utf8'));
    search = progress?.phases?.phase6_5_search;
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Cannot read demo-progress.yaml to determine the Search decision.');
      process.exit(1);
    }
  }
}

if (search?.included != null && typeof search.included !== 'boolean') {
  console.error('Invalid demo-progress.yaml: phases.phase6_5_search.included must be a boolean (true or false), null or omitted.');
  process.exit(1);
}

const results = [];
const record = (group, name, pass, detail) => {
  results.push({ group, name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} [${group}] ${name} — ${detail}`);
};
const get = (path) =>
  fetch(`${base}${path}`, { redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(60000) });

// 1 + 2: home page, deployed commit, indexing policy
let homeHtml = '';
let buildSha = null;
try {
  const home = await get('/');
  homeHtml = await home.text();
  buildSha = home.headers.get('x-build-sha');
  record('site', 'home', home.ok, `HTTP ${home.status}, X-Build-Sha ${buildSha ? buildSha.slice(0, 8) : '(missing)'}`);
  const robots = await get('/robots.txt');
  const robotsTxt = robots.ok ? await robots.text() : '';
  for (const c of checkIndexingPolicy({
    robotsHeader: home.headers.get('x-robots-tag'),
    html: homeHtml,
    robotsTxt,
    expectIndexing: args.includes('--expect-indexing'),
  }))
    record('indexing', c.name, c.pass, c.detail);
} catch (error) {
  record('site', 'home', false, `unreachable: ${error.message}`);
}

// 3: page sweep — Home links, plus /Articles links when it exists (demo navs often link
// off-site, so Home alone can be nearly empty)
const maxPages = Number(opt('max-pages') || 25);
let articlesHtml = null;
let articlesError;
try {
  const articles = await get('/Articles');
  if (articles.ok) articlesHtml = await articles.text();
  else articlesError = `HTTP ${articles.status}`;
} catch (error) {
  articlesError = `${error.name}: ${error.message}`;
}
const hasArticles = articlesHtml !== null;
const paths = [
  ...new Set([
    ...extractInternalLinks(homeHtml, base, maxPages),
    ...(hasArticles ? ['/Articles', ...extractInternalLinks(articlesHtml, base, maxPages)] : []),
  ]),
].slice(0, maxPages);
const broken = [];
for (const path of paths) {
  try {
    const res = await get(path);
    if (res.status >= 400) broken.push(`${path} -> ${res.status}`);
  } catch (error) {
    broken.push(`${path} -> ${error.name}`);
  }
}
record('sweep', 'linked-pages', paths.length > 0 && broken.length === 0, broken.length ? broken.join(', ') : `${paths.length} pages < 400`);

// 4: search protocols. An approved route is required even outside the linked-page sweep.
const skipped = [];
const skipSearch = (detail, name = 'protocols') => {
  skipped.push({ group: 'search', name, detail });
  console.log(`SKIP [search] ${name} — ${detail}`);
};
if (search?.included === true && !hasArticles) {
  record('search', '/Articles', false, articlesError);
} else if (args.includes('--skip-search')) {
  skipSearch(search?.included === true ? 'Search requested but not verified (--skip-search)' : '--skip-search');
} else if (search?.included === false) {
  skipSearch('Search excluded in Phase 2');
} else if (!hasArticles) {
  skipSearch(`/Articles unavailable: ${articlesError}`);
} else {
  for (const script of ['search-verify', 'collection-verify', 'typeahead-verify']) {
    const command = [`.agents/skills/sitecore-search/scripts/${script}.mjs`, base];
    if (search?.included === true && script !== 'typeahead-verify') {
      command.push('--require-search-features');
      if (script === 'collection-verify' && search.homePlacement === 'none') command.push('--skip-latest');
    }
    const run = spawnSync(process.execPath, command, { encoding: 'utf8', timeout: 600000 });
    const output = `${run.stdout || ''}${run.stderr || ''}`;
    for (const [, name, detail] of output.matchAll(/^SKIP (\S+) — (.+)$/gm)) skipSearch(detail, name);
    const counts = parsePassed(output);
    const failures = output.split('\n').filter((l) => l.startsWith('FAIL')).slice(0, 3);
    record(
      'search',
      script,
      run.status === 0,
      counts ? `${counts.passed}/${counts.total} passed${failures.length ? ` — ${failures.join(' | ')}` : ''}` : `exit ${run.status}: ${output.trim().split('\n').slice(-2).join(' ')}`,
    );
  }
}

const failed = results.filter((r) => !r.pass);
const summary = {
  url: base,
  buildSha,
  checkedAt: new Date().toISOString(),
  passed: results.length - failed.length,
  total: results.length,
  ok: failed.length === 0,
  results,
  skipped,
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(summary, null, 2)}\n`);
console.log(`\n${summary.passed}/${summary.total} passed. ${skipped.length} skipped. Result: ${out}`);
process.exit(failed.length ? 2 : 0);
