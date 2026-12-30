'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { promisify } = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const sharp = require('sharp');
const { makeApp, read } = require('./fixture');

const scripts = path.resolve(__dirname, '../../../.agents/skills/sitecore-build-demo/scripts');

// Only the DOM is simulated. Run the extractor CLI, HTTP requests and normalizer as shipped.
test('three download slots preserve source order, duplicates, skips and individual failures', async () => {
  const png = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#036' } }).png().toBuffer();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 10"><rect width="30" height="10"/></svg>';
  const completed = [];
  let active = 0, peak = 0;
  const server = http.createServer((req, res) => {
    peak = Math.max(peak, ++active);
    setTimeout(() => {
      active--;
      completed.push(req.url);
      if (req.url === '/missing') res.statusCode = 404;
      res.end(req.url === '/logo' ? svg : png);
    }, req.url === '/slow' ? 150 : 10);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const img = id => ({ src: url + '/' + id });
  const sections = [
    { position: 2, images: [img('slow'), img('missing'), { src: 'data:image/png,tiny' }, img('logo')] },
    { position: 5, images: [img('slow')], listItems: [{ image: img('card') }], videos: [{ poster: img('poster').src }] },
  ];
  const cwd = makeApp({
    'package.json': { name: 'playwright', exports: './playwright.mjs' },
    'playwright.mjs': `
      const page = {
        goto() {}, waitForTimeout() {},
        evaluate(fn, args) {
          if (args?.sourceUrl) return ${JSON.stringify(sections)};
          return String(fn).includes('document.documentElement.lang') ? 'en' : 0;
        }
      };
      const context = { newPage: () => page, close() {} };
      export const chromium = { launch: () => ({ newContext: () => context, close() {} }) };
    `,
    'content-extractor.mjs': read(scripts, 'content-extractor.mjs'),
    'lib/image-files.cjs': `module.exports = require(${JSON.stringify(path.join(scripts, 'lib/image-files.cjs'))});`,
  });
  try {
    const run = () => exec(process.execPath, ['content-extractor.mjs', '--url', url, '--output', '.', '--download-images'], { cwd });
    await run();
    expect(peak).toBe(3);
    expect(completed).toHaveLength(5);
    expect(completed[0]).not.toBe('/slow');
    const manifest = read(cwd, 'images/image-manifest.json');
    expect(JSON.parse(manifest)).toMatchObject([
      { ...img('slow'), sectionPosition: 2, localFile: 'section2-img1.png' },
      { ...img('missing'), status: 'failed', error: 'HTTP 404', localFile: null },
      { ...img('logo'), convertedFrom: 'svg', localFile: 'section2-img4.png' },
      { ...img('card'), type: 'list-item', localFile: 'section5-img5.png' },
      { ...img('poster'), type: 'video-poster', localFile: 'section5-img6.png' },
    ]);
    expect(fs.readFileSync(path.join(cwd, 'images/section2-img1.png'))).toEqual(png);
    await expect(run()).rejects.toThrow('images directory is not empty');
    expect(read(cwd, 'images/image-manifest.json')).toBe(manifest);
  } finally {
    server.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
