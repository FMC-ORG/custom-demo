'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sharp = require('sharp');
const {
  uploadImages,
} = require('../../../.agents/skills/sitecore-build-demo/scripts/lib/uploads.cjs');
const { temporary } = require('./demo-fixture');
let directory;
beforeEach(() => {
  directory = temporary();
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));
function fixture(count = 3, imageDir = directory) {
  let time = 0;
  const sleeps = [];
  const assets = [];
  const links = [];
  const calls = { approve: 0, createAsset: 0, createLink: 0, public: 0 };
  const manifest = Array.from({ length: count }, (_, index) => ({
    localFile: `${index}.png`,
    status: 'downloaded',
    alt: 'A & B',
  }));
  for (const image of manifest) fs.writeFileSync(path.join(imageDir, image.localFile), 'test');
  const api = {
    createAsset: async () => {
      calls.createAsset++;
      const asset = {
        id: `asset-${assets.length}`,
        identifier: `id-${assets.length}`,
        approved: false,
      };
      assets.push(asset);
      return { ...asset };
    },
    readAsset: async (id) => ({ ...assets.find((x) => x.id === id) }),
    approve: async (id) => {
      calls.approve++;
      assets.find((x) => x.id === id).approved = true;
      return {};
    },
    createLink: async (assetId) => {
      calls.createLink++;
      const link = { id: `link-${links.length}`, assetId, url: `https://hub.example/${assetId}` };
      links.push(link);
      return { id: link.id };
    },
    readLink: async (id) => ({ ...links.find((x) => x.id === id) }),
    verifyPublic: async () => {
      calls.public++;
      return time >= 6000;
    },
  };
  const options = {
    directory: imageDir,
    manifest,
    environment: { host: 'https://hub.example' },
    api,
    now: () => time,
    sleep: async (ms) => {
      sleeps.push(ms);
      time += ms;
    },
    publicLinkTimeoutMs: 10000,
    approvalTimeoutMs: 10000,
  };
  return {
    options,
    api,
    assets,
    links,
    calls,
    sleeps,
    time: () => time,
    advance: (ms) => {
      time += ms;
    },
  };
}

test('delayed public links share one window and finish with one asset/link creation per image', async () => {
  const f = fixture();
  const result = await uploadImages({ ...f.options, initialize: true });
  expect(result.status).toBe('complete');
  expect(f.sleeps.length).toBeGreaterThan(0);
  expect(f.time()).toBeLessThanOrEqual(10000);
  expect(f.calls.createAsset).toBe(3);
  expect(f.calls.createLink).toBe(3);
  expect(f.options.manifest.every((x) => x.uploadStatus === 'uploaded')).toBe(true);
});

test('unavailable links preserve identities at one shared deadline and resume without creating duplicates', async () => {
  const f = fixture();
  f.api.verifyPublic = async () => {
    f.advance(1000);
    return false;
  };
  const result = await uploadImages({ ...f.options, publicLinkTimeoutMs: 5000, initialize: true });
  expect(result.status).toBe('partial');
  expect(f.time()).toBeLessThanOrEqual(5000); // requests and sleeps share one exact batch deadline
  expect(f.options.manifest.every((x) => x.publicLinkId && !x.imageFieldXml)).toBe(true);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'image-manifest.json'), 'utf8'));
  f.api.verifyPublic = async () => true;
  expect((await uploadImages({ ...f.options, manifest })).status).toBe('complete');
  expect(f.calls.createAsset).toBe(3);
  expect(f.calls.createLink).toBe(3);
});

test('a ready image finishes while another public link reaches the shared deadline', async () => {
  const f = fixture(2);
  f.api.verifyPublic = async (url) => url.endsWith('asset-1');
  const result = await uploadImages({ ...f.options, publicLinkTimeoutMs: 5000, initialize: true });
  expect(result.status).toBe('partial');
  expect(f.time()).toBe(5000);
  expect(f.options.manifest[1].uploadStatus).toBe('uploaded');
  expect(f.options.manifest[0].uploadStatus).toBe('needs-reconciliation');
  expect(f.calls.createLink).toBe(2);
});

test('a slow public URL does not starve a ready image in the shared verification window', async () => {
  jest.useFakeTimers();
  try {
    const f = fixture(2);
    f.api.verifyPublic = async (url) => {
      if (url.endsWith('asset-1')) return true;
      await new Promise((resolve) => setTimeout(resolve, 5000));
      return false;
    };
    const run = uploadImages({
      ...f.options,
      publicLinkTimeoutMs: 5000,
      now: () => Date.now(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      initialize: true,
    });
    await jest.advanceTimersByTimeAsync(1);
    expect(f.options.manifest[1].uploadStatus).toBe('uploaded');
    await jest.advanceTimersByTimeAsync(5000);
    expect((await run).status).toBe('partial');
    expect(f.calls.createLink).toBe(2);
  } finally {
    jest.useRealTimers();
  }
});

test('approval lag is read-only, batch-wide, and prevents link creation until verified', async () => {
  const f = fixture();
  f.api.approve = async () => {
    f.calls.approve++;
    throw new Error('acknowledgement lost');
  };
  f.api.readAsset = async (id) => ({
    ...f.assets.find((x) => x.id === id),
    approved: f.time() >= 6000,
  });
  const createLink = f.api.createLink;
  f.api.createLink = async (...args) => {
    expect(f.time()).toBeGreaterThanOrEqual(6000);
    return createLink(...args);
  };
  expect((await uploadImages({ ...f.options, initialize: true })).status).toBe('complete');
  expect(f.calls.approve).toBe(3);
  expect(f.time()).toBeLessThanOrEqual(10000);
  expect((await uploadImages(f.options)).status).toBe('complete');
  expect(f.calls.approve).toBe(3);
});

test('approval deadline preserves pending assets and independent approved images', async () => {
  const f = fixture(2);
  f.api.readAsset = async (id) => ({
    ...f.assets.find((x) => x.id === id),
    approved: id === 'asset-1',
  });
  f.api.verifyPublic = async () => true;
  expect(
    (await uploadImages({ ...f.options, approvalTimeoutMs: 5000, initialize: true })).status,
  ).toBe('partial');
  expect(f.time()).toBe(5000);
  expect(f.calls.createLink).toBe(1);
  expect(f.options.manifest[1].uploadStatus).toBe('uploaded');
  expect(f.options.manifest[0].assetId).toBe('asset-0');
  f.api.readAsset = async (id) => ({ ...f.assets.find((x) => x.id === id), approved: true });
  expect((await uploadImages(f.options)).status).toBe('complete');
  expect(f.calls.approve).toBe(1); // already-approved asset never needed a write
  expect(f.calls.createAsset).toBe(2);
  expect(f.calls.createLink).toBe(2);
});

describe('new demo image selection before upload', () => {
  const cli = path.resolve(__dirname, '../../../.agents/skills/sitecore-build-demo/scripts/select-demo-images.cjs');
  const mappedAt = '2026-05-10T12:00:00Z';
  const select = () => spawnSync(process.execPath, [cli, '--client', 'demo', '--mapped-at', mappedAt],
    { cwd: directory, encoding: 'utf8' });
  const src = id => `https://cdn.example/image?size=full&id=${id}`;
  const field = (id, field = 'Photo') => ({ field, src: src(id) });
  let f, images, manifest, map, file, mapFile;
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const save = () => {
    fs.writeFileSync(file, JSON.stringify(manifest));
    fs.writeFileSync(mapFile, JSON.stringify(map));
  };
  beforeEach(async () => {
    const demo = path.join(directory, 'docs/ai/demos/demo');
    images = path.join(demo, 'images');
    fs.mkdirSync(images, { recursive: true });
    file = path.join(images, 'image-manifest.json');
    mapFile = path.join(demo, 'content-map.yaml');
    f = fixture(24, images);
    manifest = f.options.manifest;
    const png = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#036' } }).png().toBuffer();
    manifest.forEach((image, i) => {
      Object.assign(image, { src: src(i), extension: 'png', fileSize: png.length, sectionPosition: 1 });
      fs.writeFileSync(path.join(images, image.localFile), png);
    });
    const client = { name: 'Demo', mappedAt };
    const sections = ['NavigationHeader', 'CustomCards', 'SiteFooter'].map((componentName, position) => ({
      componentName, manifestName: componentName, position: position + 1, kind: 'list', contentSource: 'extractor',
      children: [], imageFields: [field(20, 'BrandLogo')],
    }));
    sections[1].imageFields = [field(2, 'VariantBanner')];
    sections[1].children = [1, 4, 6, 8, 10, 12].map(id => ({ imageFields: [field(id)] }));
    map = { client, sections, summary: { totalSections: 3, imageFieldsMapped: 9 } };
    fs.writeFileSync(path.join(demo, 'build-plan.yaml'), JSON.stringify({ contract: 'demo-framework-v2', client,
      sections: sections.map(({ position, manifestName }) => ({ position, matchedComponent: { manifestName } })),
    }));
    save();
  });

  test.each([24, 8])('%i unique uploads with no extra writes on resume', async count => {
    if (count === 8) {
      const result = select();
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ selected: 8, skipped: 16, failed: 0 });
      expect(read()).toEqual(manifest.map((image, i) => [1, 2, 4, 6, 8, 10, 12, 20].includes(i)
        ? image : { ...image, status: 'skipped-unmapped' }));
      expect(JSON.parse(fs.readFileSync(mapFile, 'utf8'))).toEqual(map);
      for (const { localFile } of manifest) expect(fs.existsSync(path.join(images, localFile))).toBe(true);
    }
    const upload = initialize => uploadImages({ ...f.options, manifest: read(), initialize });
    const writes = { createAsset: count, approve: count, createLink: count };
    expect((await upload(true)).status).toBe('complete');
    expect(f.calls).toMatchObject(writes);
    expect(read().filter(x => x.status === 'skipped-unmapped')).toHaveLength(24 - count);
    const before = fs.readFileSync(file);
    expect(select().status).toBe(2);
    expect(fs.readFileSync(file)).toEqual(before);
    expect((await upload(false)).status).toBe('complete');
    expect(f.calls).toMatchObject(writes);
  });

  test('a section and a child in another position can share the same video poster', () => {
    map.sections[0].imageFields.push(field(4, 'Poster'));
    map.summary.imageFieldsMapped++;
    map.manualVideoTasks = [{ position: 1, posterImage: src(4) }, { position: 2, posterImage: src(4) }];
    save();
    const result = select();
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ selected: 8, skipped: 16, failed: 0 });
    expect(read()[4]).toEqual(manifest[4]);
  });

  test('an unrelated failure stays visible and is not marked unused', () => {
    Object.assign(manifest[0], { status: 'failed', localFile: null, error: 'HTTP 404' });
    save();
    expect(JSON.parse(select().stdout)).toEqual({ selected: 8, skipped: 15, failed: 1 });
    expect(read()[0]).toEqual(manifest[0]);
  });

  test.each([
    ['started population', () => { map.datasourceItems = []; }],
    ['frozen execution plan', () => fs.writeFileSync(path.join(images, '../execution-plan.json'), '{}')],
    ['inconsistent reference count', () => { map.summary.imageFieldsMapped = 8; }],
    ['screenshot-only map', () => map.sections.forEach(s => { s.contentSource = 'screenshot'; })],
    ['missing shared reference', () => { map.sections[2].imageFields[0].src = ''; }],
    ['repeated position', () => { map.sections[1].position = 1; }],
    ['poster not mapped', () => { map.manualVideoTasks = [{ position: 2, posterImage: src(11) }]; }],
    ['poster mapped only at other positions', () => { map.manualVideoTasks = [{ position: 2, posterImage: src(20) }]; }],
    ['conversion required', () => { manifest[20].conversionNeeded = true; }],
    ['previous selection', () => { manifest[0].status = 'skipped-unmapped'; }],
    ['existing upload state', () => { manifest[0].uploadStatus = 'needs-reconciliation'; }],
    ['missing exact URL', () => { map.sections[0].imageFields[0].src = src(99); }],
    ['ambiguous source', () => { manifest[0].src = src(20); }],
    ['ambiguous field', () => { map.sections[0].imageFields.push(field(3, 'BrandLogo')); map.summary.imageFieldsMapped++; }],
    ['failed download', () => Object.assign(manifest[1], { localFile: null, status: 'failed' })],
    ['missing file', () => fs.unlinkSync(path.join(images, '1.png'))],
    ['bad bytes', () => fs.writeFileSync(path.join(images, '1.png'), Buffer.alloc(manifest[1].fileSize))],
    ['incomplete child', () => { delete map.sections[1].children[0].imageFields; }],
    ['incomplete map', () => { map.sections.pop(); map.summary.totalSections--; map.summary.imageFieldsMapped--; }],
    ['stale map', () => { map.client.mappedAt = 'earlier'; }],
    ['prior asset on unused row', () => { manifest[0].assetId = 'existing'; }],
    ['Search image', () => { manifest[0].articleName = 'Article'; }],
    ['journal only', () => fs.writeFileSync(path.join(images, 'recovery-uploads.json'), 'existing')],
    ['result only', () => fs.writeFileSync(path.join(images, 'upload-result.json'), 'existing')],
  ])('%s stops before changing the manifest', (_, change) => {
    change();
    save();
    expect(select().status).toBe(2);
    expect(fs.readFileSync(file, 'utf8')).toBe(JSON.stringify(manifest));
  });
});
