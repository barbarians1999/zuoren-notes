const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { FileStore } = require('../electron/storage.cjs');
const {
  folderBaseName,
  folderParentHint,
  buildFolderItems,
  mergeFolderRoot,
  removeFolderRoot,
  rememberRootDirectory,
  resolveRootDirectory,
  pruneRootDirectories,
  remapFolderRoots,
} = require('../src/workspace/folderRoots.cjs');

test('folderRoots disambiguates duplicate folder names and formats subfolder memory', () => {
  const roots = ['E:\\工作\\笔记', 'D:\\个人\\笔记', 'D:\\资料\\社科书库'];
  const dirs = {
    'E:\\工作\\笔记': 'E:\\工作\\笔记\\视频审核\\2026',
    'D:\\资料\\社科书库': 'D:\\资料\\社科书库',
  };
  const items = buildFolderItems(roots, dirs);
  assert.equal(items.length, 3);
  assert.equal(items[0].name, '笔记');
  assert.equal(items[0].duplicate, true);
  assert.equal(items[0].parentHint, 'E:\\工作');
  assert.equal(items[0].lastSubfolderName, '视频审核 › 2026');
  assert.equal(items[1].name, '笔记');
  assert.equal(items[1].duplicate, true);
  assert.equal(items[1].parentHint, 'D:\\个人');
  assert.equal(items[2].name, '社科书库');
  assert.equal(items[2].duplicate, false);
  assert.equal(items[2].lastSubfolderName, '');
  assert.equal(folderBaseName('D:\\'), 'D:\\');
  assert.equal(folderParentHint('C:\\very\\deeply\\nested\\folder\\structure\\here\\notes').startsWith('…\\'), true);
});

test('mergeFolderRoot keeps stable order for existing roots and prepends new ones', () => {
  const initial = ['C:\\A', 'C:\\B', 'C:\\C'];
  assert.deepEqual(mergeFolderRoot(initial, 'c:\\b'), ['C:\\A', 'c:\\b', 'C:\\C']);
  assert.deepEqual(mergeFolderRoot(initial, 'C:\\D'), ['C:\\D', 'C:\\A', 'C:\\B', 'C:\\C']);
});

test('removeFolderRoot picks next active root and handles empty fallback', () => {
  const r1 = removeFolderRoot(['C:\\A', 'C:\\B', 'C:\\C'], 'C:\\B', 'C:\\B');
  assert.deepEqual(r1, { roots: ['C:\\A', 'C:\\C'], nextActiveRoot: 'C:\\C' });

  const r2 = removeFolderRoot(['C:\\A', 'C:\\B'], 'C:\\B', 'C:\\B');
  assert.deepEqual(r2, { roots: ['C:\\A'], nextActiveRoot: 'C:\\A' });

  const r3 = removeFolderRoot(['C:\\A'], 'C:\\A', 'C:\\A');
  assert.deepEqual(r3, { roots: [], nextActiveRoot: '' });

  const r4 = removeFolderRoot(['C:\\A', 'C:\\B'], 'C:\\A', 'C:\\B');
  assert.deepEqual(r4, { roots: ['C:\\A'], nextActiveRoot: 'C:\\A' });
});

test('rememberRootDirectory, resolveRootDirectory, pruneRootDirectories, and remapFolderRoots', () => {
  let map = rememberRootDirectory({}, 'C:\\Work\\Notes', 'C:\\Work\\Notes\\Sub\\Deep');
  assert.equal(resolveRootDirectory(map, 'c:\\work\\notes'), 'C:\\Work\\Notes\\Sub\\Deep');
  // Out-of-root directory must be ignored
  map = rememberRootDirectory(map, 'C:\\Work\\Notes', 'D:\\Other');
  assert.equal(resolveRootDirectory(map, 'C:\\Work\\Notes'), 'C:\\Work\\Notes\\Sub\\Deep');

  const remapped = remapFolderRoots(['C:\\Work\\Notes'], map, 'C:\\Work\\Notes\\Sub', 'C:\\Work\\Notes\\Renamed');
  assert.equal(resolveRootDirectory(remapped.rootDirectories, 'C:\\Work\\Notes'), 'C:\\Work\\Notes\\Renamed\\Deep');

  const pruned = pruneRootDirectories(remapped.rootDirectories, ['D:\\Other']);
  assert.deepEqual(pruned, {});
});

test('FileStore.searchMultiple searches across multiple authorized roots and revokeRoot preserves open files', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'zuoren-multifolder-')));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const rootA = path.join(base, 'alpha');
  const rootB = path.join(base, 'beta');
  await fs.mkdir(rootA, { recursive: true });
  await fs.mkdir(rootB, { recursive: true });
  const noteA = path.join(rootA, 'first.md');
  const noteA2 = path.join(rootA, 'second.md');
  const noteB = path.join(rootB, 'guide.md');
  await fs.writeFile(noteA, '# Alpha\n\nshared-keyword in alpha\n', 'utf8');
  await fs.writeFile(noteA2, '# Second\n\nother text\n', 'utf8');
  await fs.writeFile(noteB, '# Beta\n\nshared-keyword in beta\n', 'utf8');

  const store = new FileStore();
  await store.grantRoot(rootA);
  await store.grantRoot(rootB);

  const combined = await store.searchMultiple([rootA, rootB, path.join(base, 'missing')], 'shared-keyword');
  assert.equal(combined.length, 2);
  assert.equal(combined[0].rootName, 'alpha');
  assert.equal(combined[1].rootName, 'beta');

  // Revoke rootA while preserving noteA
  await store.revokeRoot(rootA, [noteA]);
  // Preserved open note remains readable and saveable
  const loaded = await store.readNote(noteA);
  assert.match(loaded.content, /shared-keyword in alpha/);
  const saved = await store.saveNote({ path: noteA, content: loaded.content + 'edited\n', hash: loaded.hash });
  assert.ok(!saved.conflict && saved.hash && saved.hash !== loaded.hash);
  // Unpreserved sibling file inside revoked rootA is no longer authorized
  await assert.rejects(() => store.checked(noteA2), /请先通过/);
  // Disk files remain intact
  assert.equal(await fs.readFile(noteA2, 'utf8'), '# Second\n\nother text\n');
});
