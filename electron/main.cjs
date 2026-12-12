const { app, BrowserWindow, dialog, ipcMain, nativeTheme, protocol, Menu, shell, screen } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { FileStore, atomicWrite, digest, inside } = require('./storage.cjs');
const { FileMoves } = require('./file-moves.cjs');
const { MoveJournal } = require('./move-journal.cjs');
const { assertMoveSession, remapMoveSettings, sessionHash } = require('./move-session.cjs');
const { recoveryIdPattern, validateSession, sessionFilePaths } = require('./session.cjs');
const { SettingsStore } = require('./settings.cjs');
const { readSettingsFile } = require('./settings-file.cjs');
const { saveNoteAndCleanup } = require('./note-service.cjs');
const { installWindowFocus } = require('./window-focus.cjs');
const { installFileRefreshShortcut } = require('./file-refresh-shortcut.cjs');
const { noteImageBytes, openImage } = require('./note-image.cjs');
const { isAbsoluteFilePath, normalizeFilePath, filePathKey } = require('../src/pathIdentity.cjs');
const { PdfPreviewCache } = require('./pdf-preview-cache.cjs');
const { THEMES } = require('../src/appearanceTheme.cjs');
const { checkForUpdates, downloadUpdate, installDownloadedUpdate } = require('./app-updater.cjs');

if (process.env.ZHAOYE_TEST_USER_DATA) app.setPath('userData', process.env.ZHAOYE_TEST_USER_DATA);
else app.setPath('userData', path.join(app.getPath('appData'), '照页'));
app.setName('左人笔记');
if (process.env.ZUOREN_DISABLE_GPU === '1') {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
}

protocol.registerSchemesAsPrivileged([{ scheme: 'reader-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const store = new FileStore();
const pdfPreviewCache = new PdfPreviewCache();
const fileMoves = new FileMoves(store, {
  journal: new MoveJournal(path.join(app.getPath('userData'), 'file-move-transactions')),
  onPrepare: async plan => {
    await settingsStore.flush();
    const settings = await readSettings({ strictMove: true });
    assertMoveSession(settings, plan);
    const mapped = remapMoveSettings(settings, { oldPath: plan.source, entry: { path: plan.target } });
    return { beforeHash: sessionHash(settings.session), afterHash: sessionHash(mapped.session) };
  },
  onFinalize: (result, intent) => settingsStore.update(settings => {
    const state = intent.plan.sessionState, current = sessionHash(settings.session);
    if (!state || current !== state.beforeHash && current !== state.afterHash) throw new Error('工作现场与持久移动摘要不符，恢复引用保持保护；请先核对设置原件。');
    return remapMoveSettings(settings, result);
  }, { read: () => readSettings({ strictMove: true }) }),
});
store.moveGuard = (file, options) => fileMoves.assertAccess(file, options);
const jobs = new Map();
let mainWindow;
let withWindowDialog;
let allowClose = false;
let quitRequested = false;
let windowMinimumSyncTimer;
const pendingMacFiles = [];
let launchItems = { files: [] };
let lastCheckedUpdate = null;
let lastDownloadedUpdate = null;
let activeUpdateAbort = null;

function resolveMinimumWindowWidth(workAreaWidth) {
  return Math.max(300, Math.min(380, Math.floor(workAreaWidth / 4)));
}

function syncWindowMinimumWidth(window) {
  if (!window || window.isDestroyed() || window !== mainWindow) return;
  const display = screen.getDisplayMatching(window.getBounds());
  const width = resolveMinimumWindowWidth(display.workAreaSize.width);
  const [currentWidth, currentHeight] = window.getMinimumSize();
  if (currentWidth !== width) window.setMinimumSize(width, currentHeight);
}

function scheduleWindowMinimumWidthSync(window) {
  clearTimeout(windowMinimumSyncTimer);
  windowMinimumSyncTimer = setTimeout(() => syncWindowMinimumWidth(window), 140);
}

// Finder sends open-file rather than command-line arguments on macOS.
// Register before ready so a cold launch does not lose the selected file.
app.on('open-file', (event, file) => {
  event.preventDefault();
  if (!mainWindow || mainWindow.isDestroyed()) pendingMacFiles.push(file);
  else void collectLaunchItems([file]).then(deliverLaunchItems).catch(console.error);
});

function sameOrInsidePath(candidate, parent) {
  const c = filePathKey(candidate), p = filePathKey(parent);
  if (!c || !p) return false;
  const sep = p.startsWith('/') ? '/' : '\\';
  return c === p || c.startsWith(p.endsWith(sep) ? p : `${p}${sep}`);
}
function sanitizeRootDirectories(raw, validRoots = []) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const validByKey = new Map();
  for (const item of validRoots) {
    if (isAbsoluteFilePath(item)) {
      const norm = normalizeFilePath(item);
      validByKey.set(filePathKey(norm), norm);
    }
  }
  const clean = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= 20) break;
    if (!isAbsoluteFilePath(key) || !isAbsoluteFilePath(value)) continue;
    const canonicalRoot = validByKey.get(filePathKey(key));
    if (!canonicalRoot || !sameOrInsidePath(value, canonicalRoot)) continue;
    clean[canonicalRoot] = normalizeFilePath(value);
    count++;
  }
  return clean;
}
function settingsFile() { return path.join(app.getPath('userData'), 'settings.json'); }
const emptySettings = () => ({ recentFiles: [], roots: [], rootDirectories: {}, session: null });
let settingsWarning = '';
async function readSettings({ strictMove = false } = {}) {
    const { parsed, backup } = await readSettingsFile(settingsFile());
    if (backup) settingsWarning = `设置文件损坏，原件已保留在 ${backup}；已使用空设置启动。`;
    if (strictMove && (!parsed || backup || !Object.hasOwn(parsed, 'session') || parsed.session !== null && !validateSession(parsed.session)
      || !Array.isArray(parsed.roots) || !parsed.roots.every(item => typeof item === 'string')
      || !Array.isArray(parsed.recentFiles) || !parsed.recentFiles.every(item => typeof item === 'string')))
      throw new Error('移动工作现场缺失、损坏或无效，事务保持闭锁；请保留设置原件和备份。');
    if (!parsed) return emptySettings();
    const window = parsed.window && typeof parsed.window === 'object' ? {
      ...(Number.isFinite(parsed.window.x) ? { x: Math.round(parsed.window.x) } : {}),
      ...(Number.isFinite(parsed.window.y) ? { y: Math.round(parsed.window.y) } : {}),
      ...(Number.isFinite(parsed.window.width) && parsed.window.width >= 300 ? { width: Math.round(parsed.window.width) } : {}),
      ...(Number.isFinite(parsed.window.height) && parsed.window.height >= 640 ? { height: Math.round(parsed.window.height) } : {}),
    } : undefined;
    const roots = Array.isArray(parsed.roots) ? parsed.roots.filter(item => typeof item === 'string').slice(0, 20) : [];
    const rootDirectories = sanitizeRootDirectories(parsed.rootDirectories, roots);
    return { recentFiles: Array.isArray(parsed.recentFiles) ? parsed.recentFiles.filter(item => typeof item === 'string').slice(0, 30) : [], roots, rootDirectories, window: window && Object.keys(window).length ? window : undefined, session: validateSession(parsed.session) };
}
async function writeSettings(value) {
  await fs.mkdir(path.dirname(settingsFile()), { recursive: true });
  await atomicWrite(settingsFile(), JSON.stringify(value, null, 2));
  return value;
}
const settingsStore = new SettingsStore({ read: readSettings, write: writeSettings });
async function rememberFile(file) {
  await settingsStore.update(settings => ({
    ...settings,
    recentFiles: [file, ...settings.recentFiles.filter(item => item !== file)].slice(0, 30),
  }));
}
async function restoreGrants() {
  const settings = await readSettings();
  const savedRoots = [...new Set([...(settings.roots || []), settings.session?.root].filter(Boolean))];
  const sessionFiles = [...new Set(sessionFilePaths(settings.session))];
  const [rootResults, recentResults] = await Promise.all([
    Promise.all(savedRoots.map(root => store.grantRoot(root).catch(() => null))),
    Promise.all((settings.recentFiles || []).map(file => store.grantFile(file).catch(() => null))),
    Promise.all(sessionFiles.map(file => store.grantFile(file).catch(() => null))),
  ]);
  const roots = [];
  const seenRootKeys = new Set();
  for (const candidate of rootResults.filter(Boolean)) {
    const key = filePathKey(candidate);
    if (!key || seenRootKeys.has(key)) continue;
    seenRootKeys.add(key);
    roots.push(candidate);
  }
  const recentFiles = recentResults.filter(Boolean);
  const rootDirectories = sanitizeRootDirectories(settings.rootDirectories, roots);
  const rootDirsChanged = Object.keys(rootDirectories).length !== Object.keys(settings.rootDirectories || {}).length;
  if (!fileMoves.journal.hasPending && !fileMoves.journal.problem && (roots.length !== (settings.roots || []).length || recentFiles.length !== (settings.recentFiles || []).length || rootDirsChanged)) {
    // Keep cleanup inside the same read -> mutate -> write queue as every
    // other settings/session update.  A direct write here could otherwise
    // race with a session save during startup and restore an old snapshot.
    await settingsStore.update(current => ({ ...current, roots, recentFiles, rootDirectories: sanitizeRootDirectories(current.rootDirectories, roots) }));
  }
  return { ...settings, roots, recentFiles, rootDirectories };
}
function entry(file, relative = path.basename(file)) {
  return { path: file, name: path.basename(file), relative, type: /\.pdf$/i.test(file) ? 'pdf' : /\.epub$/i.test(file) ? 'epub' : 'md' };
}
async function collectLaunchItems(argv, workingDirectory = process.cwd()) {
  const items = { files: [] };
  const candidates = argv.filter(value => value && !value.startsWith('-')).map(value => path.isAbsolute(value) ? value : path.resolve(workingDirectory, value)).filter(value => app.isPackaged || path.resolve(value) !== path.resolve(app.getAppPath()));
  for (const candidate of candidates) {
    try {
      const stat = await fs.stat(candidate);
      if (stat.isDirectory()) {
        const root = await store.grantRoot(candidate);
        return { root, files: (await store.list(root)).files };
      }
      if (stat.isFile() && /\.(pdf|epub|md|markdown)$/i.test(candidate)) {
        const file = await store.grantFile(candidate);
        items.files.push(entry(file));
      }
    } catch { /* not a launch path */ }
  }
  return items;
}
async function authorizeLaunchArgs() {
  launchItems = await collectLaunchItems([...process.argv.slice(1), ...pendingMacFiles.splice(0)]);
}
function deliverLaunchItems(items) {
  if (!items.root && !items.files.length) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    launchItems = items;
    return;
  }
  const send = () => {
    if (!mainWindow?.isDestroyed()) mainWindow.webContents.send('open-launch-items', items);
  };
  if (mainWindow.webContents.isLoadingMainFrame()) mainWindow.webContents.once('did-finish-load', send);
  else send();
}
async function chooseWorkspace() {
  const result = await withWindowDialog(() => dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] }));
  if (result.canceled || !result.filePaths[0]) return null;
  const root = await store.grantRoot(result.filePaths[0]);
  const listing = await store.list(root);
  const updated = await settingsStore.update(settings => {
    const targetKey = filePathKey(root);
    const existingIndex = (settings.roots || []).findIndex(item => filePathKey(item) === targetKey);
    const nextRoots = existingIndex >= 0
      ? settings.roots.map((item, idx) => idx === existingIndex ? root : item)
      : [root, ...(settings.roots || [])].slice(0, 20);
    return {
      ...settings,
      roots: nextRoots,
      rootDirectories: sanitizeRootDirectories(settings.rootDirectories, nextRoots),
    };
  });
  return { path: root, files: listing.files, roots: updated.roots };
}
async function chooseFiles() {
  const result = await withWindowDialog(() => dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF、EPUB 与 Markdown', extensions: ['pdf', 'epub', 'md', 'markdown'] }],
  }));
  if (result.canceled) return [];
  const files = [];
  for (const selected of result.filePaths) {
    const file = await store.grantFile(selected);
    files.push(entry(file));
    await rememberFile(file);
  }
  return files;
}
async function ensurePdf(file, expectedId) {
  const checked = await store.checked(file, { asset: true });
  if (!/\.pdf$/i.test(checked)) return null;
  return (await store.contentIdentity(checked)) === expectedId ? checked : null;
}
async function ensureEpub(file, expectedId) {
  const checked = await store.checked(file, { asset: true });
  if (!/\.epub$/i.test(checked)) return null;
  return (await store.contentIdentity(checked)) === expectedId ? checked : null;
}
function mimeFor(file) {
  return ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' })[path.extname(file).toLowerCase()] || 'application/octet-stream';
}
function ocrResourcePath() {
  const packed = path.join(app.getAppPath(), 'dist', 'ocr');
  const unpacked = packed.replace(/\.asar([\\/]|$)/, '.asar.unpacked$1');
  return unpacked !== packed && fsSync.existsSync(unpacked) ? unpacked : packed;
}
function windowState(window) { return { maximized: window.isMaximized(), fullscreen: window.isFullScreen() }; }

function installHandlers() {
  const handle = (channel, callback) => ipcMain.handle(channel, (event, ...args) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('不受信任的页面请求');
    return callback(event, ...args);
  });
  handle('get-launch-items', () => launchItems);
  handle('get-app-info', () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
  }));
  handle('check-for-updates', async () => {
    const result = await checkForUpdates({
      currentVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
    });
    if (result.status === 'available') {
      if (lastCheckedUpdate?.latestVersion !== result.latestVersion) lastDownloadedUpdate = null;
      lastCheckedUpdate = result;
    } else if (result.status === 'up-to-date') {
      lastCheckedUpdate = null;
      lastDownloadedUpdate = null;
    }
    return result;
  });
  handle('download-update', async () => {
    if (!lastCheckedUpdate?.asset) {
      return { status: 'error', message: '请先检查更新后再下载。' };
    }
    if (activeUpdateAbort) {
      activeUpdateAbort.abort();
      activeUpdateAbort = null;
    }
    const controller = new AbortController();
    activeUpdateAbort = controller;
    try {
      const updatesDir = path.join(app.getPath('userData'), 'updates');
      const downloaded = await downloadUpdate({
        asset: lastCheckedUpdate.asset,
        destDir: updatesDir,
        signal: controller.signal,
        onProgress: progress => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('update-progress', progress);
          }
        },
      });
      lastDownloadedUpdate = {
        version: lastCheckedUpdate.latestVersion,
        filePath: downloaded.filePath,
        assetKind: lastCheckedUpdate.asset.kind,
      };
      return {
        status: 'downloaded',
        version: lastCheckedUpdate.latestVersion,
        filePath: downloaded.filePath,
        assetKind: lastCheckedUpdate.asset.kind,
      };
    } catch (error) {
      if (error?.code === 'ABORTED' || controller.signal.aborted) {
        return { status: 'cancelled', message: '已取消下载。' };
      }
      return { status: 'error', message: error instanceof Error ? error.message : '下载更新失败，请重试。' };
    } finally {
      if (activeUpdateAbort === controller) activeUpdateAbort = null;
    }
  });
  handle('cancel-update-download', () => {
    if (activeUpdateAbort) {
      activeUpdateAbort.abort();
      activeUpdateAbort = null;
      return true;
    }
    return false;
  });
  handle('install-update', async () => {
    if (!lastDownloadedUpdate?.filePath) {
      return { status: 'error', message: '尚未下载更新包，请先下载后再安装。' };
    }
    try {
      const result = await installDownloadedUpdate({
        filePath: lastDownloadedUpdate.filePath,
        assetKind: lastDownloadedUpdate.assetKind,
        platform: process.platform,
        isPackaged: app.isPackaged,
        execPath: process.execPath,
        openPathImpl: target => shell.openPath(target),
        showItemImpl: target => shell.showItemInFolder(target),
      });
      if (result.status === 'launching-installer' || result.status === 'installing-relaunch') {
        allowClose = true;
        quitRequested = true;
        setTimeout(() => app.quit(), 150);
      }
      return result;
    } catch (error) {
      return { status: 'error', message: error instanceof Error ? error.message : '安装更新失败。' };
    }
  });
  handle('choose-workspace', chooseWorkspace);
  handle('choose-files', chooseFiles);
  handle('list-workspace', async (_event, root) => store.list(await store.checked(root)));
  handle('list-directory', async (_event, input) => store.listDirectory(input.root, input.directory));
  handle('choose-relocation', async (_event, input) => {
    const result = await withWindowDialog(() => dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] }));
    if (result.canceled || !result.filePaths[0]) return null;
    const selected = await store.grantFile(result.filePaths[0]);
    return ensurePdf(selected, input.pdfId);
  });
  handle('choose-epub-relocation', async (_event, input) => {
    const result = await withWindowDialog(() => dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: [{ name: 'EPUB', extensions: ['epub'] }] }));
    if (result.canceled || !result.filePaths[0]) return null;
    const selected = await store.grantFile(result.filePaths[0]);
    return ensureEpub(selected, input.epubId);
  });
  handle('read-note', async (_event, file) => store.readNote(await store.checked(file)));
  handle('save-note', (_event, input) => saveNoteAndCleanup(store, input));
  handle('note-history', async (_event, file) => store.history(await store.checked(file)));
  handle('write-recovery', (_event, input) => store.writeRecovery(input));
  handle('check-recovery', (_event, input) => store.checkRecovery(input.sourcePath, input.recoveryId));
  handle('delete-recovery', (_event, input) => store.deleteRecoveryIfHash(input.sourcePath, input.recoveryId, input.draftHash));
  handle('open-pdf', async (_event, file) => {
    const pdf = await store.openPdfDescriptor(await store.checked(file));
    void rememberFile(pdf.path).catch(() => {});
    return pdf;
  });
  handle('read-pdf-range', async (_event, input) => store.readPdfRange(input.path, input.begin, input.end));
  handle('read-pdf-page-snapshot', async (_event, input) => pdfPreviewCache.read(input));
  handle('write-pdf-page-snapshot', async (_event, input) => pdfPreviewCache.write(input));
  handle('save-pdf-meta', async (_event, input) => store.savePdf(await store.checked(input.path), input.meta));
  handle('open-epub', async (_event, file) => {
    const book = await store.epub(await store.checked(file));
    await rememberFile(book.path);
    return book;
  });
  handle('save-epub-meta', async (_event, input) => store.saveEpub(await store.checked(input.path), input.meta));
  handle('search', async (_event, input) => {
    if (Array.isArray(input?.roots)) return store.searchMultiple(input.roots, input.query);
    return store.search(await store.checked(input.root), input.query);
  });
  handle('remove-workspace-root', async (_event, input) => {
    if (fileMoves.sessionLocked) throw new Error('移动事务尚未确认，请先核对移动结果后再移除文件夹。');
    const target = typeof input?.root === 'string' ? input.root : '';
    if (!isAbsoluteFilePath(target)) throw new Error('要移除的文件夹路径无效');
    const targetKey = filePathKey(target);
    const updated = await settingsStore.update(current => {
      const nextRoots = (current.roots || []).filter(item => filePathKey(item) !== targetKey);
      return {
        ...current,
        roots: nextRoots,
        rootDirectories: sanitizeRootDirectories(current.rootDirectories, nextRoots),
      };
    });
    const candidates = [
      ...(Array.isArray(input?.preserveFiles) ? input.preserveFiles : []),
      ...sessionFilePaths(updated.session),
    ].filter(file => typeof file === 'string' && isAbsoluteFilePath(file) && sameOrInsidePath(file, target));
    await store.revokeRoot(target, [...new Set(candidates)]);
    return { roots: updated.roots, rootDirectories: updated.rootDirectories || {} };
  });
  handle('get-settings', async () => {
    try { return { ...await readSettings(), warning: settingsWarning || undefined }; }
    catch (error) { return { ...emptySettings(), settingsReadFailed: true, warning: `无法读取或保留设置文件，设置写入已停止：${error instanceof Error ? error.message : String(error)}` }; }
  });
  handle('get-window-state', event => windowState(BrowserWindow.fromWebContents(event.sender)));
  handle('edit-clipboard', (event, action) => {
    if (action === 'cut') event.sender.cut();
    else if (action === 'copy') event.sender.copy();
    else if (action === 'paste') event.sender.paste();
    else throw new Error('无效的剪贴板操作');
  });
  handle('window-control', (event, action) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) return { maximized: false, fullscreen: false };
    if (action === 'minimize') window.minimize();
    else if (action === 'maximize') window.isMaximized() ? window.unmaximize() : window.maximize();
    else if (action === 'fullscreen') window.setFullScreen(!window.isFullScreen());
    else if (action === 'close') window.close();
    return windowState(window);
  });
  handle('update-settings', async (_event, patch) => {
    return settingsStore.update(current => {
      const updated = { ...current };
      if (patch?.window && typeof patch.window === 'object') updated.window = patch.window;
      if (patch && Object.hasOwn(patch, 'rootDirectories')) {
        updated.rootDirectories = sanitizeRootDirectories(patch.rootDirectories, updated.roots || []);
      }
      if (patch && typeof patch.appearanceTheme === 'string' && Object.hasOwn(THEMES, patch.appearanceTheme)) {
        updated.appearanceTheme = patch.appearanceTheme;
      }
      if (patch && Object.hasOwn(patch, 'session')) {
        if (fileMoves.sessionLocked) throw new Error('移动事务尚未确认，工作现场保持保护。');
        const session = patch.session === null ? null : validateSession(patch.session);
        if (session || patch.session === null) updated.session = session;
      }
      return updated;
    });
  });
  handle('save-session', async (_event, session) => {
    await fileMoves.journal.load();
    if (fileMoves.sessionLocked) throw new Error('移动事务尚未完成，旧工作现场不会覆盖持久现场。');
    const validated = validateSession(session);
    if (!validated) throw new Error('工作现场数据无效');
    return settingsStore.update(settings => {
      if (fileMoves.sessionLocked) throw new Error('移动事务尚未完成，旧工作现场不会覆盖持久现场。');
      return { ...settings, session: validated };
    });
  });
  handle('show-item-in-folder', async (_event, file) => {
    const checked = await store.checked(file, { inspect: true });
    shell.showItemInFolder(checked);
    return true;
  });
  handle('create-note-at', async (_event, input) => {
    const loaded = await store.createNoteAt(input.directory, input.name, input.initialContent || '');
    await rememberFile(loaded.path);
    return loaded;
  });
  handle('create-folder-at', (_event, input) => store.createFolderAt(input.directory, input.name));
  handle('rename-entry', async (_event, input) => {
    const renamed = await store.renameEntry(input.path, input.name);
    if (renamed.kind === 'file') await rememberFile(renamed.path);
    return renamed;
  });
  const rememberMove = async result => {
    if (result.ok) try { await rememberFile(result.entry.path); }
    catch { return { ...result, warning: [result.warning, '文件已移动，但最近文件记录暂未更新。'].filter(Boolean).join(' ') }; }
    return result;
  };
  handle('move-file', async (_event, input) => rememberMove(await fileMoves.move(input)));
  handle('file-move-capability', () => fileMoves.capability());
  handle('undo-file-move', async (_event, input) => rememberMove(await fileMoves.undo(input)));
  handle('file-move-status', (_event, operationId) => fileMoves.status(operationId));
  handle('pending-file-move', () => fileMoves.pendingIssue());
  handle('finalize-file-move', (_event, operationId) => fileMoves.finalize(operationId));
  handle('recover-file-move', async (_event, operationId) => rememberMove(await fileMoves.recover(operationId)));
  handle('trash-entry', (_event, file) => store.entryMutation(async () => {
    const checked = await store.checked(file, { mutation: true });
    await shell.trashItem(checked); store.forgetEntry(checked); return true;
  }));
  const createDialogNote = (file, content) => store.entryMutation(async () => {
    if (!/\.(md|markdown)$/i.test(file) || typeof content !== 'string') throw new Error('只能创建 Markdown 笔记');
    // The native save dialog authorizes this exact new path. Do not grant its
    // parent or write any bytes until both spellings pass the move guard.
    await fileMoves.assertAccess(file, { mutation: true });
    const canonical = path.join(await fs.realpath(path.dirname(file)), path.basename(file));
    await fileMoves.assertAccess(canonical, { mutation: true });
    await fs.writeFile(canonical, content, { encoding: 'utf8', flag: 'wx' });
    const granted = await store.grantFile(canonical);
    await rememberFile(granted);
    return store.readNote(granted);
  });
  handle('create-note', async (_event, input = {}) => {
    const result = await withWindowDialog(() => dialog.showSaveDialog(mainWindow, { defaultPath: input.suggestedName || '新笔记.md', filters: [{ name: 'Markdown', extensions: ['md'] }] }));
    if (result.canceled || !result.filePath) return null;
    const file = path.extname(result.filePath) ? result.filePath : `${result.filePath}.md`;
    return createDialogNote(file, input.initialContent || '');
  });
  handle('save-as', async (_event, input) => {
    const result = await withWindowDialog(() => dialog.showSaveDialog(mainWindow, { defaultPath: input.suggestedName || '笔记.md', filters: [{ name: 'Markdown', extensions: ['md'] }] }));
    if (result.canceled || !result.filePath) return null;
    const file = path.extname(result.filePath) ? result.filePath : `${result.filePath}.md`;
    return createDialogNote(file, input.content || '');
  });
  handle('save-attachment', (_event, input) => store.entryMutation(async () => {
    const source = await store.checked(input.sourcePath, { mutation: true });
    if (!/\.(pdf|md|markdown)$/i.test(source)) throw new Error('附件必须关联 PDF 或 Markdown');
    if (input.purpose !== undefined && input.purpose !== 'note-image') throw new Error('附件用途无效');
    if (input.purpose === 'note-image' && !/\.(md|markdown)$/i.test(source)) throw new Error('粘贴图片必须关联 Markdown 笔记');
    const image = input.purpose === 'note-image' ? noteImageBytes(input) : null;
    const attach = path.join(path.dirname(source), 'attachments');
    await store.checked(attach, { create: true, asset: true, mutation: true });
    await fs.mkdir(attach, { recursive: true });
    await store.checked(attach, { asset: true, mutation: true });
    if (image && !inside(path.dirname(source), await fs.realpath(attach))) throw new Error('附件文件夹指向笔记目录以外，已停止写入');
    const extension = image?.extension || String(input.extension || 'png').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
    const target = path.join(attach, `${Date.now()}-${crypto.randomUUID()}.${extension}`);
    await store.checked(target, { create: true, asset: true, mutation: true });
    await fs.writeFile(target, image?.bytes || Buffer.from(input.data), { flag: 'wx' });
    return path.relative(path.dirname(source), target).replace(/\\/g, '/');
  }));
  handle('open-image', (_event, file) => openImage(store, shell, file));
  handle('open-markdown-link', async (_event, input) => {
    const source = await store.checked(input?.sourcePath);
    if (!/\.(md|markdown)$/i.test(source)) throw new Error('链接来源必须是 Markdown 笔记');
    if (typeof input.href !== 'string' || !input.href.trim() || input.href.length > 4096) throw new Error('Markdown 链接无效');
    const href = input.href.trim();
    const scheme = /^([a-z][a-z\d+.-]*):/i.exec(href)?.[1]?.toLowerCase();
    if (scheme && !/^[a-z]:[\\/]/i.test(href)) {
      const url = new URL(href);
      if (['http:', 'https:', 'mailto:'].includes(url.protocol)) {
        if (url.username || url.password) throw new Error('不支持包含账号信息的外部链接');
        await shell.openExternal(url.href);
        return true;
      }
      if (url.protocol !== 'file:') throw new Error('只允许打开网页、邮件或本地文件链接');
    }
    let target;
    if (scheme === 'file') target = fileURLToPath(new URL(href));
    else if (path.isAbsolute(href)) target = path.resolve(decodeURIComponent(href));
    else target = fileURLToPath(new URL(href, pathToFileURL(path.dirname(source) + path.sep)));
    const checked = await store.checked(target, { asset: true });
    const error = await shell.openPath(checked);
    if (error) throw new Error(error);
    return true;
  });
  handle('asset-url', async (_event, file) => {
    const checked = await store.checked(file, { asset: true });
    return `reader-asset://local/${encodeURIComponent(checked)}`;
  });
  handle('make-anchor-path', async (_event, input) => {
    const from = await store.checked(input.fromFile);
    const to = await store.checked(input.toFile);
    const relative = path.relative(path.dirname(from), to);
    return path.isAbsolute(relative) ? to : relative.replace(/\\/g, '/');
  });
  handle('resolve-anchor-path', async (_event, input) => {
    const from = await store.checked(input.fromFile);
    const candidate = path.isAbsolute(input.storedPath) ? input.storedPath : path.resolve(path.dirname(from), input.storedPath);
    try {
      if (typeof input.epubId === 'string') return await ensureEpub(candidate, input.epubId);
      return await ensurePdf(candidate, input.pdfId);
    } catch { return null; }
  });
  handle('start-ocr', async (event, input) => {
    const { createWorker } = require('tesseract.js');
    const jobId = crypto.randomUUID();
    const requested = Array.isArray(input.languages) ? input.languages : ['chi_sim', 'eng'];
    const languages = requested.filter(language => ['chi_sim', 'chi_tra', 'eng'].includes(language));
    const job = { canceled: false, worker: null };
    jobs.set(jobId, job);
    event.sender.send('ocr-progress', { jobId, progress: 0, status: '正在准备识别' });
    void (async () => {
      try {
        job.worker = await createWorker(languages.join('+') || 'chi_sim+eng', 1, {
          langPath: ocrResourcePath(), gzip: true,
          logger: information => {
            if (!job.canceled && !event.sender.isDestroyed()) event.sender.send('ocr-progress', { jobId, progress: Number(information.progress || 0), status: information.status || '正在识别' });
          },
        });
        if (job.canceled) return;
        const result = await job.worker.recognize(Buffer.from(input.image));
        if (!job.canceled && !event.sender.isDestroyed()) event.sender.send('ocr-progress', { jobId, progress: 1, status: 'done', text: result.data.text || '' });
      } catch (error) {
        if (!job.canceled && !event.sender.isDestroyed()) event.sender.send('ocr-progress', { jobId, progress: 0, status: 'error', message: error.message || String(error) });
      } finally {
        try { await job.worker?.terminate(); } catch { /* already terminated */ }
        jobs.delete(jobId);
      }
    })();
    return { jobId };
  });
  handle('cancel-ocr', async (_event, jobId) => {
    const job = jobs.get(jobId);
    if (!job) return false;
    job.canceled = true;
    try { await job.worker?.terminate(); } catch { /* already terminated */ }
    jobs.delete(jobId);
    return true;
  });
}

function createWindow(settings = {}) {
  allowClose = false;
  quitRequested = false;
  const initialMinimumWidth = resolveMinimumWindowWidth(screen.getPrimaryDisplay().workAreaSize.width);
  const initialBackground = (settings.appearanceTheme && THEMES[settings.appearanceTheme]?.colors.canvas)
    || (nativeTheme.shouldUseDarkColors ? '#0c0f16' : '#f1f3f1');
  mainWindow = new BrowserWindow({
    icon: path.join(__dirname, 'assets', process.platform === 'win32' ? 'app-constructivist.ico' : 'app-constructivist.png'),
    width: settings.window?.width || 1440, height: settings.window?.height || 920,
    show: false,
    minWidth: initialMinimumWidth, minHeight: 640,
    frame: false, thickFrame: true, roundedCorners: true, hasShadow: true,
    title: '左人笔记 · 阅读与思考', backgroundColor: initialBackground,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const window = mainWindow;
  const scheduleWidthSync = () => scheduleWindowMinimumWidthSync(window);
  const syncChangedDisplay = (_event, display) => {
    if (screen.getDisplayMatching(window.getBounds()).id === display.id) scheduleWindowMinimumWidthSync(window);
  };
  window.on('move', scheduleWidthSync);
  window.on('moved', scheduleWidthSync);
  screen.on('display-metrics-changed', syncChangedDisplay);
  screen.on('display-added', scheduleWidthSync);
  screen.on('display-removed', scheduleWidthSync);
  window.once('closed', () => {
    clearTimeout(windowMinimumSyncTimer);
    screen.removeListener('display-metrics-changed', syncChangedDisplay);
    screen.removeListener('display-added', scheduleWidthSync);
    screen.removeListener('display-removed', scheduleWidthSync);
  });
  syncWindowMinimumWidth(window);
  withWindowDialog = installWindowFocus(mainWindow);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^mailto:/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // Native shortcut also works when focus is inside an EPUB iframe.
  installFileRefreshShortcut(mainWindow.webContents);
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.isAutoRepeat && !input.control && !input.alt && !input.meta) {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    }
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (/^https?:|^mailto:/i.test(url)) void shell.openExternal(url);
  });
  // On Windows the fullscreen event can precede isFullScreen() updating.
  // The event itself confirms the transition; do not publish an old getter.
  const sendWindowState = fullscreen => { if (!mainWindow?.isDestroyed()) mainWindow.webContents.send('window-state', { ...windowState(mainWindow), ...(typeof fullscreen === 'boolean' ? { fullscreen } : {}) }); };
  mainWindow.on('maximize', sendWindowState);
  mainWindow.on('unmaximize', sendWindowState);
  mainWindow.on('enter-full-screen', () => sendWindowState(true));
  mainWindow.on('leave-full-screen', () => sendWindowState(false));
  // Establish the native window state before loading the renderer, so its
  // initial state query cannot race a later ready-to-show maximization.
  // Saved dimensions remain the normal bounds for the restore button.
  mainWindow.maximize();
  mainWindow.show();
  mainWindow.on('close', event => {
    if (allowClose) return;
    event.preventDefault();
    mainWindow.webContents.send('app-closing');
  });
  const developmentUrl = !app.isPackaged && process.env.VITE_DEV_SERVER_URL;
  if (developmentUrl) mainWindow.loadURL(developmentUrl);
  else mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

ipcMain.on('confirm-close', event => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) return;
  allowClose = true;
  mainWindow.close();
  if (quitRequested) app.quit();
});
app.on('before-quit', event => {
  if (process.platform !== 'darwin' || !mainWindow || mainWindow.isDestroyed() || allowClose) return;
  event.preventDefault();
  quitRequested = true;
  mainWindow.close(); // The existing renderer close/save gate owns confirmation.
});
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', (_event, commandLine, workingDirectory) => {
    void collectLaunchItems(commandLine.slice(1), workingDirectory).then(deliverLaunchItems);
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); }
  });
  app.whenReady().then(async () => {
    const sendAppCommand = command => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app-command', command);
    };
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
      { role: 'appMenu', submenu: [
        { role: 'about' }, { type: 'separator' },
        { label: '设置…', accelerator: 'Command+,', click: () => sendAppCommand('toggle-settings') },
        { type: 'separator' }, { role: 'services' },
        { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        // Explicitly route native Quit and Cmd+Q through before-quit's save gate.
        { id: 'quit-application', label: `退出 ${app.getName()}`, accelerator: 'Command+Q', click: () => app.quit() },
      ] },
      { label: '文件', submenu: [
        { label: '打开文件…', accelerator: 'Command+O', click: () => sendAppCommand('open-files') },
        { label: '打开资料文件夹…', accelerator: 'Command+Shift+O', click: () => sendAppCommand('open-workspace') },
        { label: '新建笔记', accelerator: 'Command+N', click: () => sendAppCommand('new-note') },
        { type: 'separator' },
        { label: '保存笔记', accelerator: 'Command+S', click: () => sendAppCommand('save-note') },
        { label: '关闭标签', accelerator: 'Command+W', click: () => sendAppCommand('close-tab') },
      ] },
      { role: 'editMenu' },
      { label: '视图', submenu: [
        { label: '显示/隐藏资料栏', accelerator: 'Command+\\', click: () => sendAppCommand('toggle-sidebar') },
        { type: 'separator' },
        { label: '阅读模式', click: () => sendAppCommand('layout-read') },
        { label: '笔记模式', click: () => sendAppCommand('layout-note') },
        { label: '对照模式', click: () => sendAppCommand('layout-split') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ] },
      { role: 'windowMenu' },
    ]) : null);
    await Promise.all([
      fileMoves.journal.load(),
      store.loadIdentityCache(path.join(app.getPath('userData'), 'content-identity-cache.json')),
      pdfPreviewCache.init(path.join(app.getPath('userData'), 'pdf-page-cache')),
    ]);
    let settings = await restoreGrants().catch(() => emptySettings());
    const hadPendingMoves = fileMoves.journal.hasPending;
    await fileMoves.resumeKnown();
    if (hadPendingMoves) settings = await readSettings().catch(() => settings);
    if (fileMoves.sessionLocked) settingsWarning = [settingsWarning, '上次文件移动尚未确认，相关路径保持保护，请先核对移动结果。'].filter(Boolean).join('；');
    await authorizeLaunchArgs();
    protocol.handle('reader-asset', async request => {
      try {
        const encoded = new URL(request.url).pathname.slice(1);
        const file = await store.checked(decodeURIComponent(encoded), { asset: true });
        return new Response(await fs.readFile(file), { headers: { 'Content-Type': mimeFor(file) } });
      } catch { return new Response('Not found', { status: 404 }); }
    });
    installHandlers();
    createWindow(settings);
    if (pendingMacFiles.length) void collectLaunchItems(pendingMacFiles.splice(0)).then(deliverLaunchItems).catch(console.error);
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(settings); });
  });
}
app.on('will-quit', () => {
  void store.flushIdentityCache().catch(() => {});
  void pdfPreviewCache.flush().catch(() => {});
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
