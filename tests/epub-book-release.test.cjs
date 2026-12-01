require('./typescript-loader.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
test('EPUB teardown clears queued work but retains section hooks until the active location load settles', async () => {
  const { releaseEpubBook } = await import('../src/readers/epubBookRelease.ts');
  const events = []; let finish;
  const section = { hooks: { content: true } };
  const loading = new Promise(resolve => { finish = () => { assert.equal(section.hooks.content, true); events.push('active-load-finished'); resolve(); }; });
  const book = { locations: { q: { clear: () => events.push('queue-cleared') } }, destroy: () => { section.hooks = undefined; events.push('destroyed'); } };
  const disposal = releaseEpubBook(book, loading);
  assert.deepEqual(events, ['queue-cleared']); finish(); await disposal;
  assert.deepEqual(events, ['queue-cleared', 'active-load-finished', 'destroyed']);
});
test('EPUB cleanup also releases resources after rejected generation or before generation begins', async () => {
  const { releaseEpubBook } = await import('../src/readers/epubBookRelease.ts');
  let count = 0;
  await releaseEpubBook({ locations: {}, destroy: () => count++ }, Promise.reject(Error('read failed')));
  await releaseEpubBook({ locations: undefined, destroy: () => count++ }); assert.equal(count, 2);
});
test('disposeEpubRendition stops rendition and manager queues and detaches book even if destroy throws', async () => {
  const { disposeEpubRendition } = await import('../src/readers/epubBookRelease.ts');
  const events = [];
  const rendition = {
    book: { marker: true },
    q: { stop: () => events.push('rendition-stop') },
    manager: { q: { pause: () => events.push('manager-pause'), clear: () => events.push('manager-clear') } },
    destroy: () => {
      events.push('rendition-destroy');
      throw Error('mid-transition manager teardown');
    }
  };
  disposeEpubRendition(rendition);
  assert.deepEqual(events, ['rendition-stop', 'manager-pause', 'manager-clear', 'rendition-destroy']);
  assert.equal(rendition.book, undefined);
});
test('releaseEpubBook disposes and detaches book.rendition before awaiting pending work or calling book.destroy', async () => {
  const { releaseEpubBook } = await import('../src/readers/epubBookRelease.ts');
  const events = []; let finish;
  const pending = new Promise(resolve => { finish = () => { events.push('pending-settled'); resolve(); }; });
  const rendition = {
    book: null,
    q: { stop: () => events.push('rendition-stop') },
    manager: { q: { stop: () => events.push('manager-stop') } },
    destroy: () => {
      events.push('rendition-destroy');
      throw Error('broken manager');
    }
  };
  const book = {
    locations: { q: { clear: () => events.push('locations-clear') } },
    rendition,
    destroy: () => {
      assert.equal(book.rendition, undefined);
      events.push('book-destroy');
    }
  };
  rendition.book = book;
  const disposal = releaseEpubBook(book, pending);
  assert.deepEqual(events, ['locations-clear', 'rendition-stop', 'manager-stop', 'rendition-destroy']);
  assert.equal(rendition.book, undefined);
  assert.equal(book.rendition, undefined);
  finish();
  await disposal;
  assert.deepEqual(events, ['locations-clear', 'rendition-stop', 'manager-stop', 'rendition-destroy', 'pending-settled', 'book-destroy']);
});
