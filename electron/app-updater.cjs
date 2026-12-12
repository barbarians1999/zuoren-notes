const fs = require('node:fs/promises');
const fsConstants = require('node:fs').constants;
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const DEFAULT_REPO = 'barbarians1999/zuoren-notes';
const TRUSTED_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

function isTrustedDownloadUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return TRUSTED_HOSTS.has(parsed.hostname) || parsed.hostname.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}

function parseSemver(version) {
  if (typeof version !== 'string') return null;
  const cleaned = version.trim().replace(/^v/i, '').split('-')[0];
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareSemver(current, latest) {
  const a = parseSemver(current);
  const b = parseSemver(latest);
  if (!a || !b) return 0;
  for (let i = 0; i < 3; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

function parseSha256Sums(text) {
  const map = new Map();
  if (typeof text !== 'string') return map;
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([a-f0-9]{64})\s+\*?(.+?)\s*$/i);
    if (match) map.set(match[2].trim(), match[1].toLowerCase());
  }
  return map;
}

function cleanReleaseNotes(body) {
  if (typeof body !== 'string') return '';
  return body
    .replace(/<!--\s*macos-downloads\s*-->[\s\S]*?<!--\s*\/macos-downloads\s*-->/gi, '')
    .replace(/^\s*(?:Source|Verification|Windows SHA256)\s*:.*$/gim, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractDigest(asset, checksums) {
  if (typeof asset?.digest === 'string') {
    const match = asset.digest.match(/^sha256:([a-f0-9]{64})$/i);
    if (match) return match[1].toLowerCase();
  }
  if (checksums instanceof Map && asset?.name) {
    return checksums.get(asset.name) || null;
  }
  return null;
}

function selectReleaseAsset(release, { platform = process.platform, arch = process.arch, checksums } = {}) {
  const tag = typeof release?.tag_name === 'string' ? release.tag_name : '';
  const version = tag.trim().replace(/^v/i, '');
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  let chosen = null;
  let kind = '';

  if (platform === 'win32') {
    const preferred = `ZuorenNotes-Setup-${version}.exe`;
    chosen = assets.find(a => a?.name === preferred)
      || assets.find(a => typeof a?.name === 'string' && /\.exe$/i.test(a.name) && !/\.blockmap$/i.test(a.name));
    kind = 'win-installer';
  } else if (platform === 'darwin') {
    const macArch = arch === 'x64' ? 'x64' : 'arm64';
    const zipName = `ZuorenNotes-${version}-macOS-${macArch}.zip`;
    const dmgName = `ZuorenNotes-${version}-macOS-${macArch}.dmg`;
    chosen = assets.find(a => a?.name === zipName);
    if (chosen) {
      kind = 'mac-zip';
    } else {
      chosen = assets.find(a => a?.name === dmgName)
        || assets.find(a => typeof a?.name === 'string' && a.name.endsWith(`-macOS-${macArch}.dmg`));
      if (chosen) kind = 'mac-dmg';
    }
  }

  if (!chosen || !chosen.browser_download_url || !isTrustedDownloadUrl(chosen.browser_download_url)) {
    return null;
  }

  return {
    name: chosen.name,
    url: chosen.browser_download_url,
    size: Number(chosen.size) || 0,
    sha256: extractDigest(chosen, checksums),
    kind,
  };
}

function resolveMacAppBundlePath(execPath) {
  if (typeof execPath !== 'string' || !execPath) return null;
  const match = execPath.match(/^(.*?\.app)\/Contents\/MacOS\/[^/]+$/);
  return match ? match[1] : null;
}

async function checkForUpdates({
  currentVersion,
  platform = process.platform,
  arch = process.arch,
  repo = DEFAULT_REPO,
  fetchImpl = fetch,
} = {}) {
  let response;
  try {
    response = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'ZuorenNotes-Updater',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    return {
      status: 'error',
      currentVersion,
      message: error?.name === 'TimeoutError'
        ? '连接 GitHub 超时，请检查网络后重试。'
        : '无法连接 GitHub 检查更新，请检查网络设置。',
    };
  }

  if (!response.ok) {
    if (response.status === 404) {
      return { status: 'error', currentVersion, message: '未找到已发布的版本信息。' };
    }
    if (response.status === 403 || response.status === 429) {
      return { status: 'error', currentVersion, message: '访问 GitHub 次数受限，请稍后再试。' };
    }
    return { status: 'error', currentVersion, message: `检查更新失败（状态码 ${response.status}）。` };
  }

  let release;
  try {
    release = await response.json();
  } catch {
    return { status: 'error', currentVersion, message: '解析版本信息失败，请稍后重试。' };
  }

  const latestVersion = typeof release?.tag_name === 'string' ? release.tag_name.trim().replace(/^v/i, '') : '';
  if (!parseSemver(latestVersion)) {
    return { status: 'error', currentVersion, message: '线上版本号格式无效，请前往 GitHub 查看。', releaseUrl: release?.html_url };
  }

  if (compareSemver(currentVersion, latestVersion) >= 0) {
    return {
      status: 'up-to-date',
      currentVersion,
      latestVersion,
      releaseUrl: release.html_url || `https://github.com/${repo}/releases`,
    };
  }

  let asset = selectReleaseAsset(release, { platform, arch });
  if (asset && !asset.sha256 && Array.isArray(release.assets)) {
    const sumNames = platform === 'darwin'
      ? [`macOS-SHA256SUMS-${latestVersion}.txt`, 'SHA256SUMS.txt']
      : ['SHA256SUMS.txt'];
    const sumAsset = release.assets.find(a => sumNames.includes(a?.name) && isTrustedDownloadUrl(a?.browser_download_url));
    if (sumAsset) {
      try {
        const sumRes = await fetchImpl(sumAsset.browser_download_url, {
          headers: { 'User-Agent': 'ZuorenNotes-Updater' },
          signal: AbortSignal.timeout(15000),
        });
        if (sumRes.ok) {
          const checksums = parseSha256Sums(await sumRes.text());
          asset = selectReleaseAsset(release, { platform, arch, checksums });
        }
      } catch {
        // Optional checksum lookup failed; leave digest null or checked if present.
      }
    }
  }

  if (!asset) {
    return {
      status: 'error',
      currentVersion,
      latestVersion,
      releaseUrl: release.html_url || `https://github.com/${repo}/releases`,
      message: '检测到新版本，但未找到适配当前系统的安装包，请前往 GitHub 手动下载。',
    };
  }

  return {
    status: 'available',
    currentVersion,
    latestVersion,
    releaseNotes: cleanReleaseNotes(release.body),
    releaseUrl: release.html_url || `https://github.com/${repo}/releases/tag/v${latestVersion}`,
    publishedAt: release.published_at || '',
    asset,
  };
}

async function downloadUpdate({ asset, destDir, fetchImpl = fetch, onProgress, signal } = {}) {
  if (!asset || !isTrustedDownloadUrl(asset.url)) {
    throw new Error('更新包下载地址不受信任，已中止下载。');
  }
  const safeName = path.basename(String(asset.name || ''));
  if (!safeName || safeName === '.' || safeName === '..') {
    throw new Error('更新包文件名无效。');
  }

  await fs.mkdir(destDir, { recursive: true });
  const destPath = path.join(destDir, safeName);
  const partPath = `${destPath}.part`;
  await fs.rm(partPath, { force: true }).catch(() => {});

  let response;
  try {
    response = await fetchImpl(asset.url, {
      headers: { 'User-Agent': 'ZuorenNotes-Updater' },
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError' || signal?.aborted) {
      const aborted = new Error('已取消下载');
      aborted.code = 'ABORTED';
      throw aborted;
    }
    throw new Error('下载更新包失败，请检查网络连接。');
  }

  if (!isTrustedDownloadUrl(response.url || asset.url)) {
    throw new Error('更新包重定向到了不受信任的地址，已中止下载。');
  }
  if (!response.ok || !response.body) {
    throw new Error(`下载更新包失败（状态码 ${response.status}）。`);
  }

  const totalBytes = Number(response.headers?.get?.('content-length')) || asset.size || 0;
  const hash = crypto.createHash('sha256');
  let receivedBytes = 0;
  let lastProgressAt = 0;
  const handle = await fs.open(partPath, 'w');

  try {
    const reader = response.body.getReader();
    while (true) {
      if (signal?.aborted) {
        const aborted = new Error('已取消下载');
        aborted.code = 'ABORTED';
        throw aborted;
      }
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      await handle.write(chunk);
      hash.update(chunk);
      receivedBytes += chunk.length;
      const now = Date.now();
      if (typeof onProgress === 'function' && (now - lastProgressAt >= 80 || (totalBytes > 0 && receivedBytes >= totalBytes))) {
        lastProgressAt = now;
        const percent = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;
        onProgress({ receivedBytes, totalBytes, percent });
      }
    }
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => {});
    await fs.rm(partPath, { force: true }).catch(() => {});
    if (error?.name === 'AbortError' || error?.code === 'ABORTED' || signal?.aborted) {
      const aborted = new Error('已取消下载');
      aborted.code = 'ABORTED';
      throw aborted;
    }
    throw error;
  }

  const actualHash = hash.digest('hex').toLowerCase();
  if (asset.sha256 && actualHash !== asset.sha256.toLowerCase()) {
    await fs.rm(partPath, { force: true }).catch(() => {});
    throw new Error('下载的文件校验未通过，已自动删除，请重试。');
  }

  await fs.rm(destPath, { force: true }).catch(() => {});
  await fs.rename(partPath, destPath);
  if (typeof onProgress === 'function') {
    onProgress({ receivedBytes, totalBytes: totalBytes || receivedBytes, percent: 100 });
  }
  return { filePath: destPath, sha256: actualHash, size: receivedBytes };
}

function createMacSwapScript() {
  return [
    '#!/bin/sh',
    'set -eu',
    'OLD_PID="$1"',
    'TARGET_APP="$2"',
    'STAGED_APP="$3"',
    'STAGING_DIR="$4"',
    'ARCHIVE_PATH="$5"',
    'BACKUP_APP="${TARGET_APP}.backup"',
    'i=0',
    'while kill -0 "$OLD_PID" 2>/dev/null && [ "$i" -lt 150 ]; do',
    '  sleep 0.2',
    '  i=$((i + 1))',
    'done',
    'rm -rf "$BACKUP_APP" 2>/dev/null || true',
    'if ! mv "$TARGET_APP" "$BACKUP_APP"; then',
    '  rm -rf "$STAGING_DIR" 2>/dev/null || true',
    '  exit 1',
    'fi',
    'if ! mv "$STAGED_APP" "$TARGET_APP"; then',
    '  mv "$BACKUP_APP" "$TARGET_APP" 2>/dev/null || true',
    '  rm -rf "$STAGING_DIR" 2>/dev/null || true',
    '  exit 1',
    'fi',
    'xattr -dr com.apple.quarantine "$TARGET_APP" 2>/dev/null || true',
    'rm -rf "$BACKUP_APP" "$STAGING_DIR" "$ARCHIVE_PATH" 2>/dev/null || true',
    'open -n "$TARGET_APP"',
    '',
  ].join('\n');
}

async function installDownloadedUpdate({
  filePath,
  assetKind,
  platform = process.platform,
  isPackaged = false,
  execPath = process.execPath,
  spawnImpl = spawn,
  openPathImpl,
  showItemImpl,
  fsImpl = fs,
  execFileImpl = execFileAsync,
} = {}) {
  try {
    await fsImpl.access(filePath, fsConstants.R_OK);
  } catch {
    throw new Error('更新安装包不存在或已移动，请重新下载。');
  }

  if (assetKind === 'win-installer' && platform === 'win32') {
    const child = spawnImpl(filePath, [], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    if (typeof child?.unref === 'function') child.unref();
    return { status: 'launching-installer', filePath };
  }

  if (assetKind === 'mac-zip' && platform === 'darwin') {
    const appBundlePath = resolveMacAppBundlePath(execPath);
    if (!isPackaged || !appBundlePath) {
      if (typeof showItemImpl === 'function') showItemImpl(filePath);
      return {
        status: 'manual-required',
        filePath,
        message: '当前不是已打包应用，已为你打开更新包位置，请解压后替换应用。',
      };
    }

    try {
      await fsImpl.access(path.dirname(appBundlePath), fsConstants.W_OK);
      await fsImpl.access(appBundlePath, fsConstants.W_OK);
    } catch {
      if (typeof showItemImpl === 'function') showItemImpl(filePath);
      return {
        status: 'manual-required',
        filePath,
        message: '当前应用目录需要管理员权限，已为你打开更新包，请解压后拖入“应用程序”替换。',
      };
    }

    const stagingDir = await fsImpl.mkdtemp(path.join(os.tmpdir(), 'zuoren-update-'));
    try {
      await execFileImpl('ditto', ['-x', '-k', filePath, stagingDir]);
      const entries = await fsImpl.readdir(stagingDir);
      const appEntry = entries.find(name => name.endsWith('.app'));
      if (!appEntry) throw new Error('压缩包中未找到应用程序');
      const stagedAppPath = path.join(stagingDir, appEntry);
      await fsImpl.access(path.join(stagedAppPath, 'Contents', 'Info.plist'), fsConstants.R_OK);

      const scriptPath = path.join(stagingDir, 'apply-update.sh');
      await fsImpl.writeFile(scriptPath, createMacSwapScript(), { mode: 0o700 });
      const child = spawnImpl('/bin/sh', [scriptPath, String(process.pid), appBundlePath, stagedAppPath, stagingDir, filePath], {
        detached: true,
        stdio: 'ignore',
      });
      if (typeof child?.unref === 'function') child.unref();
      return { status: 'installing-relaunch', filePath, appPath: appBundlePath };
    } catch {
      await fsImpl.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
      if (typeof showItemImpl === 'function') showItemImpl(filePath);
      return {
        status: 'manual-required',
        filePath,
        message: '应用内解压替换未成功，已打开更新包位置，请解压后手动替换。',
      };
    }
  }

  if (assetKind === 'mac-dmg' && platform === 'darwin') {
    const openError = typeof openPathImpl === 'function' ? await openPathImpl(filePath) : 'openPath unavailable';
    if (openError && typeof showItemImpl === 'function') showItemImpl(filePath);
    return {
      status: 'opened-dmg',
      filePath,
      message: '已打开新版磁盘镜像，请将「左人笔记」拖入“应用程序”完成替换。',
    };
  }

  throw new Error('暂不支持在当前环境自动安装此更新包。');
}

module.exports = {
  DEFAULT_REPO,
  isTrustedDownloadUrl,
  parseSemver,
  compareSemver,
  parseSha256Sums,
  cleanReleaseNotes,
  selectReleaseAsset,
  resolveMacAppBundlePath,
  checkForUpdates,
  downloadUpdate,
  createMacSwapScript,
  installDownloadedUpdate,
};
