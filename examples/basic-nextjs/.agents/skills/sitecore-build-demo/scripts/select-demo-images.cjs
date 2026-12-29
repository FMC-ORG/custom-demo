#!/usr/bin/env node
'use strict';
// Coordinator only: after validating the whole map, before a NEW demo upload.
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const yaml = require('js-yaml');
const { BUILD_CONTRACT } = require('./lib/contract.cjs');
const { imageType } = require('./lib/image-files.cjs');
const { getImageDimensions } = require('./lib/image-dimensions.cjs');
const { atomicJson, Blocked } = require('./lib/recovery.cjs');

function check(ok, reason) {
  if (!ok) throw new Blocked('image selection', reason);
}
const text = (s) => typeof s === 'string' && s.trim().length > 0;
const sourceUrl = (s) => text(s) && s.trim() === s && /^https?:\/\//i.test(s) && URL.canParse(s);

function mappedSources(plan, map, mappedAt) {
  check(
    plan.contract === BUILD_CONTRACT && text(mappedAt) && map.client?.mappedAt === mappedAt &&
      text(map.client.name) && map.client.name === plan.client?.name && !Object.hasOwn(map, 'datasourceItems'),
    'expected the freshly validated client map',
  );
  check(
    Array.isArray(plan.sections) && Array.isArray(map.sections) &&
      map.sections.some((s) => s.contentSource === 'extractor') &&
      map.sections.length === plan.sections.length && map.summary?.totalSections === map.sections.length,
    'expected the complete extractor-based map',
  );
  const remaining = new Map(plan.sections.map((s) => [s.position, s.matchedComponent?.manifestName]));
  const sources = new Map();
  let fields = 0;
  for (const section of map.sections) {
    const { position, componentName, children } = section;
    check(
      Number.isInteger(position) && position > 0 && text(componentName) &&
        componentName === section.manifestName &&
        remaining.get(position) === componentName && Array.isArray(children) &&
        ['simple', 'list', 'context-only'].includes(section.kind),
      'missing, repeated or inconsistent section',
    );
    remaining.delete(position);
    for (const [i, item] of [section, ...children].entries()) {
      const target = `position ${position}${i ? ` child ${i}` : ''}`;
      check(Array.isArray(item.imageFields) && (!i || !item.children ||
        (Array.isArray(item.children) && !item.children.length)), `invalid mapping at ${target}`);
      const names = new Set();
      for (const { field, src } of item.imageFields) {
        check(text(field) && !names.has(field) && sourceUrl(src),
          `missing or ambiguous image mapping at ${target}`);
        names.add(field);
        if (!sources.has(src)) sources.set(src, []);
        sources.get(src).push(`${target}, ${field}`);
        fields++;
      }
    }
  }
  check(fields === map.summary.imageFieldsMapped, 'inconsistent image field count');
  for (const { position, posterImage } of map.manualVideoTasks ?? []) {
    if (!posterImage) continue;
    const section = map.sections.find((s) => s.position === position);
    check(
      section && [section, ...section.children].some((item) =>
        item.imageFields.some(({ src }) => src === posterImage)),
      'unmapped video poster at the specified position',
    );
  }
  return sources;
}

function select(client, mappedAt) {
  check(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(client ?? ''), 'expected --client <client-kebab>');
  const demo = path.resolve('docs/ai/demos', client);
  const images = path.join(demo, 'images');
  check(fs.realpathSync(images) === images, 'unexpected images directory');
  for (const file of [
    'images/recovery-uploads.json', 'images/upload-result.json',
    'execution-plan.json', 'recovery-content.json', 'recovery-assembly.json',
    'population-result.json', 'assembly-result.json',
  ]) {
    check(!fs.lstatSync(path.join(demo, file), { throwIfNoEntry: false }),
      `${file} exists; preserve the started batch`);
  }
  const read = (file) => {
    check(fs.lstatSync(file).isFile(), 'expected regular input files');
    return fs.readFileSync(file, 'utf8');
  };
  const plan = yaml.load(read(path.join(demo, 'build-plan.yaml')));
  const map = yaml.load(read(path.join(demo, 'content-map.yaml')));
  const sources = mappedSources(plan, map, mappedAt);
  const file = path.join(images, 'image-manifest.json');
  const manifest = JSON.parse(read(file));
  check(Array.isArray(manifest), 'invalid manifest');
  const urls = new Set();
  const files = new Set();
  let skipped = 0;
  for (const image of manifest) {
    const { src, status, localFile } = image;
    check(!Object.keys(image).some((k) => /^(asset|upload|public|approved|imageFieldXml|thumbnailUrl|articleName)/i.test(k)),
      'prior asset, upload state or non-demo image');
    check(text(src) && !urls.has(src), 'missing or ambiguous manifest source');
    urls.add(src);
    if (status === 'failed' && localFile === null) continue; // Mapped failures remain in sources.
    check(
      status === 'downloaded' && sourceUrl(src) && text(localFile) &&
        path.basename(localFile) === localFile && !files.has(localFile),
      'invalid download, duplicate file or previously selected batch',
    );
    files.add(localFile);
    const input = path.join(images, localFile);
    const stat = fs.lstatSync(input, { throwIfNoEntry: false });
    check(
      stat?.isFile() && stat.size > 0 && stat.size === image.fileSize &&
        text(image.extension) && imageType(fs.readFileSync(input)) === image.extension,
      `missing or invalid download: ${localFile}`,
    );
    if (sources.delete(src)) {
      // The upload adapter uses this same reader for the required DAM XML dimensions.
      check(!image.conversionNeeded, `conversion required: ${localFile}`);
      const size = getImageDimensions(input);
      check(size?.width && size.height, `unverified dimensions: ${localFile}`);
    } else {
      image.status = 'skipped-unmapped';
      skipped++;
    }
  }
  // Never persist a partial selection, even when a later row blocks this batch.
  check(!sources.size, `missing or failed downloads for ${[...sources.values()].flat().join('; ')}`);
  if (skipped) atomicJson(file, manifest);
  return { selected: files.size - skipped, skipped, failed: manifest.length - files.size };
}

try {
  const { values } = parseArgs({ options: { client: { type: 'string' }, 'mapped-at': { type: 'string' } } });
  console.log(JSON.stringify(select(values.client, values['mapped-at'])));
} catch (error) {
  console.error(error instanceof Blocked ? error.message : 'Image selection stopped: check local plan, map, manifest and files.');
  process.exitCode = 2;
}
