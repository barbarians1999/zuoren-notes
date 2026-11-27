const { isAbsoluteFilePath, normalizeFilePath, filePathKey } = require('../pathIdentity.cjs');
const { sameOrDescendantPath, remapDescendantPath } = require('../fileOperations.cjs');

function folderBaseName(folderPath) {
  const normalized = normalizeFilePath(folderPath);
  if (!normalized) return '';
  if (normalized === '/' || /^[a-z]:\\$/i.test(normalized)) return normalized;
  const trimmed = normalized.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) || normalized;
}

function folderParentHint(folderPath) {
  const normalized = normalizeFilePath(folderPath);
  if (!normalized || normalized === '/' || /^[a-z]:\\$/i.test(normalized)) return normalized;
  const trimmed = normalized.replace(/[\\/]+$/, '');
  const sepIndex = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (sepIndex <= 0) return trimmed;
  let parent = trimmed.slice(0, sepIndex);
  if (/^[a-z]:$/i.test(parent)) parent += '\\';
  if (parent.length <= 32) return parent;
  const sep = parent.startsWith('/') ? '/' : '\\';
  const parts = parent.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return parent;
  return `…${sep}${parts.slice(-2).join(sep)}`;
}

function lastSubfolderLabel(rootPath, directoryPath) {
  if (!rootPath || !directoryPath || !sameOrDescendantPath(directoryPath, rootPath)) return '';
  const rootKey = filePathKey(rootPath);
  const dirKey = filePathKey(directoryPath);
  if (!rootKey || rootKey === dirKey) return '';
  const normalizedRoot = normalizeFilePath(rootPath);
  const normalizedDir = normalizeFilePath(directoryPath);
  const relative = normalizedDir.slice(normalizedRoot.length).replace(/^[\\/]+/, '');
  if (!relative) return '';
  return relative.split(/[\\/]+/).filter(Boolean).join(' › ');
}

function buildFolderItems(roots = [], rootDirectories = {}) {
  const deduped = [];
  const seen = new Set();
  for (const raw of roots) {
    if (!isAbsoluteFilePath(raw)) continue;
    const key = filePathKey(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(normalizeFilePath(raw));
  }
  const counts = new Map();
  const names = deduped.map(folderBaseName);
  for (const name of names) {
    const k = name.toLocaleLowerCase('en-US');
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return deduped.map((folderPath, index) => {
    const name = names[index];
    const duplicate = (counts.get(name.toLocaleLowerCase('en-US')) || 0) > 1;
    const storedDir = resolveRootDirectory(rootDirectories, folderPath);
    return {
      path: folderPath,
      name,
      duplicate,
      parentHint: folderParentHint(folderPath),
      lastSubfolderName: lastSubfolderLabel(folderPath, storedDir),
    };
  });
}

function mergeFolderRoot(roots = [], nextRoot, limit = 20) {
  if (!isAbsoluteFilePath(nextRoot)) return [...roots];
  const normalized = normalizeFilePath(nextRoot);
  const targetKey = filePathKey(normalized);
  const clean = [];
  const seen = new Set();
  let matched = false;
  for (const item of roots) {
    if (!isAbsoluteFilePath(item)) continue;
    const itemNorm = normalizeFilePath(item);
    const key = filePathKey(itemNorm);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (key === targetKey) {
      clean.push(normalized);
      matched = true;
    } else {
      clean.push(itemNorm);
    }
  }
  if (matched) return clean.slice(0, limit);
  return [normalized, ...clean].slice(0, limit);
}

function removeFolderRoot(roots = [], activeRoot = '', targetRoot) {
  const targetKey = filePathKey(targetRoot);
  const activeKey = filePathKey(activeRoot);
  const normalizedRoots = [];
  const seen = new Set();
  for (const item of roots) {
    if (!isAbsoluteFilePath(item)) continue;
    const norm = normalizeFilePath(item);
    const key = filePathKey(norm);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    normalizedRoots.push(norm);
  }
  const removedIndex = normalizedRoots.findIndex(item => filePathKey(item) === targetKey);
  if (removedIndex < 0) return { roots: normalizedRoots, nextActiveRoot: activeRoot ? normalizeFilePath(activeRoot) : '' };
  const nextRoots = [...normalizedRoots.slice(0, removedIndex), ...normalizedRoots.slice(removedIndex + 1)];
  if (!targetKey || targetKey !== activeKey) {
    return { roots: nextRoots, nextActiveRoot: activeRoot ? normalizeFilePath(activeRoot) : '' };
  }
  const fallback = nextRoots[Math.min(removedIndex, nextRoots.length - 1)] || '';
  return { roots: nextRoots, nextActiveRoot: fallback };
}

function rememberRootDirectory(map = {}, root, directory) {
  if (!isAbsoluteFilePath(root) || !isAbsoluteFilePath(directory)) return map || {};
  const normRoot = normalizeFilePath(root);
  const normDir = normalizeFilePath(directory);
  if (!sameOrDescendantPath(normDir, normRoot)) return map || {};
  const targetKey = filePathKey(normRoot);
  const next = {};
  for (const [k, v] of Object.entries(map || {})) {
    if (filePathKey(k) !== targetKey && isAbsoluteFilePath(k) && isAbsoluteFilePath(v)) next[k] = v;
  }
  next[normRoot] = normDir;
  return next;
}

function resolveRootDirectory(map = {}, root) {
  if (!isAbsoluteFilePath(root)) return root || '';
  const normRoot = normalizeFilePath(root);
  const targetKey = filePathKey(normRoot);
  for (const [k, v] of Object.entries(map || {})) {
    if (filePathKey(k) === targetKey && isAbsoluteFilePath(v) && sameOrDescendantPath(v, normRoot)) {
      return normalizeFilePath(v);
    }
  }
  return normRoot;
}

function pruneRootDirectories(map = {}, roots = []) {
  const validByKey = new Map();
  for (const item of roots) {
    if (isAbsoluteFilePath(item)) {
      const norm = normalizeFilePath(item);
      validByKey.set(filePathKey(norm), norm);
    }
  }
  const next = {};
  for (const [k, v] of Object.entries(map || {})) {
    const canonicalRoot = validByKey.get(filePathKey(k));
    if (canonicalRoot && isAbsoluteFilePath(v) && sameOrDescendantPath(v, canonicalRoot)) {
      next[canonicalRoot] = normalizeFilePath(v);
    }
  }
  return next;
}

function remapFolderRoots(roots = [], rootDirectories = {}, oldPath, newPath) {
  const nextRoots = roots.map(item => sameOrDescendantPath(item, oldPath) ? remapDescendantPath(item, oldPath, newPath) : item);
  const nextDirs = {};
  for (const [k, v] of Object.entries(rootDirectories || {})) {
    const nextK = sameOrDescendantPath(k, oldPath) ? remapDescendantPath(k, oldPath, newPath) : k;
    const nextV = sameOrDescendantPath(v, oldPath) ? remapDescendantPath(v, oldPath, newPath) : v;
    nextDirs[nextK] = nextV;
  }
  return { roots: nextRoots, rootDirectories: nextDirs };
}

module.exports = {
  folderBaseName,
  folderParentHint,
  buildFolderItems,
  mergeFolderRoot,
  removeFolderRoot,
  rememberRootDirectory,
  resolveRootDirectory,
  pruneRootDirectories,
  remapFolderRoots,
};
