const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { patchPdfWorkerSource } = require('../scripts/patchPdfWorker.cjs');
const { PdfPreviewCache } = require('../electron/pdf-preview-cache.cjs');
const { createSmokeWorkspace, cleanupSmokeWorkspace } = require('./smokeWorkspace.cjs');

let PdfBitmapCache, pdfBitmapCacheKey, PdfRenderQueue;
test.before(async () => {
  ({ PdfBitmapCache, pdfBitmapCacheKey } = await import('../src/readers/pdfBitmapCache.ts'));
  ({ PdfRenderQueue } = await import('../src/readers/pdfRenderQueue.ts'));
});

test('patchPdfWorkerSource cleanly patches all CFF CIDFont fast-path anchors in pdf.worker.min.mjs', () => {
  const workerPath = path.resolve(__dirname, '../node_modules/pdfjs-dist/build/pdf.worker.min.mjs');
  const source = fs.readFileSync(workerPath, 'utf8');
  const patched = patchPdfWorkerSource(source);

  assert.notEqual(patched, source);
  assert.ok(patched.includes('__skipCompositeCff'));
  assert.ok(patched.includes('__rawCid'));
  assert.ok(patched.includes('_rawHmtx'));
  assert.ok(patched.includes('c.count>=65535'));
  assert.throws(() => patchPdfWorkerSource('invalid'), /not found/);
});

test('PdfPreviewCache validates keys, reads/writes snapshots, and evicts LRU entries on budget', async () => {
  const workspace = await createSmokeWorkspace('pdf-preview-cache');
  const cacheDir = path.join(workspace.userData, 'pdf-page-cache');
  try {
    const cache = new PdfPreviewCache({ maxEntries: 2, maxBytes: 1024, maxEntryBytes: 600 });
    await cache.init(cacheDir);

    const idA = 'a'.repeat(64);
    const idB = 'b'.repeat(64);
    const idC = 'c'.repeat(64);

    assert.equal(await cache.write({
      id: '../bad-id',
      page: 1,
      scale: 1,
      outputScale: 1,
      dark: false,
      cssWidth: 595,
      cssHeight: 842,
      rotation: 0,
      bytes: new Uint8Array([1, 2, 3]),
    }), false);

    assert.equal(await cache.write({
      id: idA,
      page: 1,
      scale: 1,
      outputScale: 1.5,
      dark: false,
      cssWidth: 595,
      cssHeight: 842,
      rotation: 0,
      bytes: new Uint8Array(400).fill(7),
    }), true);

    assert.equal(await cache.write({
      id: idB,
      page: 1,
      scale: 1,
      outputScale: 1.5,
      dark: false,
      cssWidth: 595,
      cssHeight: 842,
      rotation: 90,
      bytes: new Uint8Array(400).fill(9),
    }), true);

    // Reading A promotes A so adding C evicts B (not A).
    const hitA = await cache.read({ id: idA, page: 1, scale: 1, outputScale: 1.5, dark: false });
    assert.ok(hitA);
    assert.equal(hitA.bytes.byteLength, 400);
    assert.equal(hitA.bytes[0], 7);
    assert.equal(hitA.rotation, 0);

    assert.equal(await cache.write({
      id: idC,
      page: 1,
      scale: 1,
      outputScale: 1.5,
      dark: true,
      cssWidth: 600,
      cssHeight: 850,
      rotation: 0,
      bytes: new Uint8Array(400).fill(5),
    }), true);

    assert.equal(await cache.read({ id: idB, page: 1, scale: 1, outputScale: 1.5, dark: false }), null);
    assert.ok(await cache.read({ id: idA, page: 1, scale: 1, outputScale: 1.5, dark: false }));
    await cache.flush();

    // Re-loading from disk recovers index cleanly and handles unlinked corrupt entry.
    const reloaded = new PdfPreviewCache({ maxEntries: 2, maxBytes: 1024, maxEntryBytes: 600 });
    await reloaded.init(cacheDir);
    const hitReloaded = await reloaded.read({ id: idA, page: 1, scale: 1, outputScale: 1.5, dark: false });
    assert.ok(hitReloaded);
    assert.equal(hitReloaded.bytes[0], 7);

    const files = await fsp.readdir(cacheDir);
    const webp = files.find(name => name.startsWith(idC));
    assert.ok(webp);
    await fsp.unlink(path.join(cacheDir, webp));
    assert.equal(await reloaded.read({ id: idC, page: 1, scale: 1, outputScale: 1.5, dark: true }), null);
  } finally {
    await cleanupSmokeWorkspace(workspace);
  }
});

test('PdfRenderQueue.setMaxConcurrent scales concurrency and pdfBitmapCacheKey separates pdfId', async () => {
  assert.equal(pdfBitmapCacheKey('a.pdf', 1, 1, 2, false), 'a.pdf::1::1.000::2.00::light');
  assert.notEqual(
    pdfBitmapCacheKey('a.pdf', 1, 1, 2, false, 'id1'),
    pdfBitmapCacheKey('a.pdf', 1, 1, 2, false, 'id2'),
  );

  const cache = new PdfBitmapCache(1024);
  assert.equal(cache.bytes, 0);

  const queue = new PdfRenderQueue(1, () => 1);
  let releaseOne;
  let startedTwo = false;
  const p1 = queue.enqueue(1, () => new Promise(resolve => { releaseOne = resolve; })).promise;
  const p2 = queue.enqueue(2, async () => { startedTwo = true; return 2; }).promise;
  await Promise.resolve();
  assert.equal(startedTwo, false, 'concurrency=1 keeps page 2 queued behind initial page');

  queue.setMaxConcurrent(2);
  await Promise.resolve();
  assert.equal(startedTwo, true, 'increasing maxConcurrent to 2 immediately pumps pending work');
  releaseOne(1);
  assert.deepEqual(await Promise.all([p1, p2]), [1, 2]);
});
