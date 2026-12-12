const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const {
  isTrustedDownloadUrl,
  compareSemver,
  parseSha256Sums,
  cleanReleaseNotes,
  selectReleaseAsset,
  resolveMacAppBundlePath,
  checkForUpdates,
  downloadUpdate,
  createMacSwapScript,
  installDownloadedUpdate,
} = require('../electron/app-updater.cjs');

test('compareSemver compares x.y.z versions accurately and ignores leading v', () => {
  assert.equal(compareSemver('0.5.9', '0.5.10'), -1);
  assert.equal(compareSemver('0.5.9', 'v0.5.9'), 0);
  assert.equal(compareSemver('0.6.0', '0.5.19'), 1);
  assert.equal(compareSemver('1.0.0', '0.9.99'), 1);
  assert.equal(compareSemver('invalid', '0.5.10'), 0);
});

test('isTrustedDownloadUrl accepts only HTTPS GitHub release hosts', () => {
  assert.equal(isTrustedDownloadUrl('https://github.com/barbarians1999/zuoren-notes/releases/download/v0.5.10/ZuorenNotes-Setup-0.5.10.exe'), true);
  assert.equal(isTrustedDownloadUrl('https://release-assets.githubusercontent.com/github-production-release-asset/123'), true);
  assert.equal(isTrustedDownloadUrl('https://objects.githubusercontent.com/abc'), true);
  assert.equal(isTrustedDownloadUrl('http://github.com/barbarians1999/zuoren-notes'), false);
  assert.equal(isTrustedDownloadUrl('https://evil.example.com/update.exe'), false);
  assert.equal(isTrustedDownloadUrl('file:///C:/update.exe'), false);
  assert.equal(isTrustedDownloadUrl(''), false);
});

test('selectReleaseAsset picks platform-appropriate asset and prefers macOS zip over dmg', () => {
  const release = {
    tag_name: 'v0.5.10',
    assets: [
      { name: 'ZuorenNotes-Setup-0.5.10.exe', size: 1000, digest: 'sha256:' + 'a'.repeat(64), browser_download_url: 'https://github.com/barbarians1999/zuoren-notes/releases/download/v0.5.10/ZuorenNotes-Setup-0.5.10.exe' },
      { name: 'ZuorenNotes-0.5.10-macOS-arm64.dmg', size: 2000, browser_download_url: 'https://github.com/barbarians1999/zuoren-notes/releases/download/v0.5.10/ZuorenNotes-0.5.10-macOS-arm64.dmg' },
      { name: 'ZuorenNotes-0.5.10-macOS-arm64.zip', size: 1900, digest: 'sha256:' + 'b'.repeat(64), browser_download_url: 'https://github.com/barbarians1999/zuoren-notes/releases/download/v0.5.10/ZuorenNotes-0.5.10-macOS-arm64.zip' },
      { name: 'ZuorenNotes-0.5.10-macOS-x64.dmg', size: 2100, browser_download_url: 'https://github.com/barbarians1999/zuoren-notes/releases/download/v0.5.10/ZuorenNotes-0.5.10-macOS-x64.dmg' },
    ],
  };

  const win = selectReleaseAsset(release, { platform: 'win32', arch: 'x64' });
  assert.equal(win.kind, 'win-installer');
  assert.equal(win.sha256, 'a'.repeat(64));

  const macArm = selectReleaseAsset(release, { platform: 'darwin', arch: 'arm64' });
  assert.equal(macArm.kind, 'mac-zip');
  assert.equal(macArm.sha256, 'b'.repeat(64));

  const macX64 = selectReleaseAsset(release, { platform: 'darwin', arch: 'x64', checksums: parseSha256Sums(`${'c'.repeat(64)}  ZuorenNotes-0.5.10-macOS-x64.dmg\n`) });
  assert.equal(macX64.kind, 'mac-dmg');
  assert.equal(macX64.sha256, 'c'.repeat(64));
});

test('cleanReleaseNotes strips macOS download footer and build metadata lines', () => {
  const raw = [
    '- 新功能一',
    '- 修复问题二',
    '',
    'Source: `abcdef1234`',
    'Verification: `ui` - smoke',
    'Windows SHA256: `1234`',
    '',
    '<!-- macos-downloads -->',
    '## macOS 测试版',
    '- detail',
    '<!-- /macos-downloads -->',
  ].join('\n');
  assert.equal(cleanReleaseNotes(raw), '- 新功能一\n- 修复问题二');
});

test('resolveMacAppBundlePath extracts .app root only from packaged macOS binary paths', () => {
  assert.equal(
    resolveMacAppBundlePath('/Applications/左人笔记.app/Contents/MacOS/左人笔记'),
    '/Applications/左人笔记.app',
  );
  assert.equal(
    resolveMacAppBundlePath('/Users/test/Applications/左人笔记.app/Contents/MacOS/ZuorenNotes'),
    '/Users/test/Applications/左人笔记.app',
  );
  assert.equal(resolveMacAppBundlePath('/usr/local/bin/electron'), null);
});

test('checkForUpdates handles up-to-date, available, rate-limit, and network error responses', async () => {
  const upToDate = await checkForUpdates({
    currentVersion: '0.5.10',
    platform: 'win32',
    arch: 'x64',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ tag_name: 'v0.5.10', html_url: 'https://github.com/x/y/releases/tag/v0.5.10', body: '- ok', assets: [] }),
    }),
  });
  assert.equal(upToDate.status, 'up-to-date');

  const available = await checkForUpdates({
    currentVersion: '0.5.9',
    platform: 'darwin',
    arch: 'arm64',
    fetchImpl: async url => {
      if (url.includes('SHA256SUMS')) {
        return { ok: true, status: 200, text: async () => `${'d'.repeat(64)}  ZuorenNotes-0.5.10-macOS-arm64.zip\n` };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: 'v0.5.10',
          html_url: 'https://github.com/barbarians1999/zuoren-notes/releases/tag/v0.5.10',
          body: '- 新增应用内升级\n\nSource: `abc`',
          assets: [
            { name: 'ZuorenNotes-0.5.10-macOS-arm64.zip', size: 4096, browser_download_url: 'https://github.com/barbarians1999/zuoren-notes/releases/download/v0.5.10/ZuorenNotes-0.5.10-macOS-arm64.zip' },
            { name: 'macOS-SHA256SUMS-0.5.10.txt', size: 120, browser_download_url: 'https://github.com/barbarians1999/zuoren-notes/releases/download/v0.5.10/macOS-SHA256SUMS-0.5.10.txt' },
          ],
        }),
      };
    },
  });
  assert.equal(available.status, 'available');
  assert.equal(available.latestVersion, '0.5.10');
  assert.equal(available.releaseNotes, '- 新增应用内升级');
  assert.equal(available.asset.kind, 'mac-zip');
  assert.equal(available.asset.sha256, 'd'.repeat(64));

  const rateLimited = await checkForUpdates({
    currentVersion: '0.5.9',
    fetchImpl: async () => ({ ok: false, status: 403 }),
  });
  assert.equal(rateLimited.status, 'error');
  assert.match(rateLimited.message, /受限/);

  const offline = await checkForUpdates({
    currentVersion: '0.5.9',
    fetchImpl: async () => { throw new Error('ENOTFOUND'); },
  });
  assert.equal(offline.status, 'error');
  assert.match(offline.message, /网络/);
});

test('downloadUpdate verifies SHA-256, reports progress, cleans up on mismatch, and supports cancellation', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zuoren-upd-test-'));
  try {
    const payload = Buffer.from('hello-update-binary');
    const expectedHash = crypto.createHash('sha256').update(payload).digest('hex');
    const progressEvents = [];

    const makeStreamFetch = bytes => async url => ({
      ok: true,
      status: 200,
      url,
      headers: { get: name => (name.toLowerCase() === 'content-length' ? String(bytes.length) : null) },
      body: {
        getReader() {
          let sent = false;
          return {
            read: async () => {
              if (sent) return { done: true, value: undefined };
              sent = true;
              return { done: false, value: bytes };
            },
          };
        },
      },
    });

    const okResult = await downloadUpdate({
      asset: {
        name: 'ZuorenNotes-Setup-0.5.10.exe',
        url: 'https://github.com/barbarians1999/zuoren-notes/releases/download/v0.5.10/ZuorenNotes-Setup-0.5.10.exe',
        size: payload.length,
        sha256: expectedHash,
        kind: 'win-installer',
      },
      destDir: dir,
      fetchImpl: makeStreamFetch(payload),
      onProgress: p => progressEvents.push(p),
    });
    assert.equal(okResult.sha256, expectedHash);
    assert.equal(progressEvents.at(-1).percent, 100);
    assert.deepEqual(await fs.readFile(okResult.filePath), payload);

    await assert.rejects(() => downloadUpdate({
      asset: {
        name: 'bad.exe',
        url: 'https://github.com/barbarians1999/zuoren-notes/releases/download/v0.5.10/bad.exe',
        size: payload.length,
        sha256: '0'.repeat(64),
        kind: 'win-installer',
      },
      destDir: dir,
      fetchImpl: makeStreamFetch(payload),
    }), /校验/);
    assert.deepEqual(await fs.readdir(dir), ['ZuorenNotes-Setup-0.5.10.exe']);

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(() => downloadUpdate({
      asset: {
        name: 'cancelled.exe',
        url: 'https://github.com/barbarians1999/zuoren-notes/releases/download/v0.5.10/cancelled.exe',
        size: payload.length,
        sha256: expectedHash,
        kind: 'win-installer',
      },
      destDir: dir,
      signal: controller.signal,
      fetchImpl: async () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      },
    }), error => error.code === 'ABORTED');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('installDownloadedUpdate handles Windows launch, macOS manual/dmg fallback, and swap script content', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zuoren-inst-test-'));
  try {
    const exePath = path.join(dir, 'ZuorenNotes-Setup-0.5.10.exe');
    await fs.writeFile(exePath, 'exe');

    let spawned = null;
    let unrefCalled = false;
    const winRes = await installDownloadedUpdate({
      filePath: exePath,
      assetKind: 'win-installer',
      platform: 'win32',
      spawnImpl: (cmd, args, opts) => {
        spawned = { cmd, args, opts };
        return { unref: () => { unrefCalled = true; } };
      },
    });
    assert.equal(winRes.status, 'launching-installer');
    assert.equal(spawned.cmd, exePath);
    assert.equal(spawned.opts.detached, true);
    assert.equal(unrefCalled, true);

    const zipPath = path.join(dir, 'ZuorenNotes-0.5.10-macOS-arm64.zip');
    await fs.writeFile(zipPath, 'zip');
    let shown = null;
    const unpackagedMac = await installDownloadedUpdate({
      filePath: zipPath,
      assetKind: 'mac-zip',
      platform: 'darwin',
      isPackaged: false,
      execPath: '/tmp/Electron',
      showItemImpl: file => { shown = file; },
    });
    assert.equal(unpackagedMac.status, 'manual-required');
    assert.equal(shown, zipPath);

    let openedDmg = null;
    const dmgRes = await installDownloadedUpdate({
      filePath: path.join(dir, 'ZuorenNotes-Setup-0.5.10.exe'),
      assetKind: 'mac-dmg',
      platform: 'darwin',
      openPathImpl: async file => { openedDmg = file; return ''; },
    });
    assert.equal(dmgRes.status, 'opened-dmg');
    assert.ok(openedDmg);

    const script = createMacSwapScript();
    assert.match(script, /kill -0 "\$OLD_PID"/);
    assert.match(script, /xattr -dr com\.apple\.quarantine/);
    assert.match(script, /open -n "\$TARGET_APP"/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
