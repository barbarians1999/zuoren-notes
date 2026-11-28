const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { _electron } = require('./electronHarness.cjs');
const { createSmokeWorkspace, cleanupSmokeWorkspace } = require('./smokeWorkspace.cjs');

const repoRoot = path.resolve(__dirname, '..');

test('multi-folder switcher supports switching, subfolder memory, cross-folder search, and safe removal', { timeout: 60000 }, async () => {
  const workspace = await createSmokeWorkspace('multi-folder');
  const workNotes = path.join(workspace.fixture, 'work', 'notes');
  const workSub = path.join(workNotes, 'sub');
  const personalNotes = path.join(workspace.fixture, 'personal', 'notes');
  const booksRoot = path.join(workspace.fixture, 'books');
  const noteA = path.join(workNotes, 'alpha.md');
  const subNote = path.join(workSub, 'deep.md');
  const bookNote = path.join(booksRoot, 'book-unique.md');

  let app;
  const launch = async () => {
    const packaged = process.env.ZHAOYE_SMOKE_EXECUTABLE || process.env.ZHAOYE_EXE;
    const instance = await _electron.launch({
      executablePath: packaged || path.join(repoRoot, 'node_modules/electron/dist/electron.exe'),
      args: packaged ? [] : [repoRoot],
      env: { ...process.env, ZHAOYE_TEST_USER_DATA: workspace.userData },
    });
    const page = await instance.firstWindow();
    await page.waitForFunction(() => document.querySelector('.app')?.dataset.sessionReady === 'true');
    return { app: instance, page };
  };

  try {
    await fs.mkdir(workSub, { recursive: true });
    await fs.mkdir(personalNotes, { recursive: true });
    await fs.mkdir(booksRoot, { recursive: true });
    await fs.mkdir(workspace.userData, { recursive: true });

    await fs.writeFile(noteA, '# Alpha Note\n\nOriginal content.\n', 'utf8');
    await fs.writeFile(subNote, '# Deep Note\n\nInside sub.\n', 'utf8');
    await fs.writeFile(path.join(personalNotes, 'diary.md'), '# Diary\n\nPersonal entry.\n', 'utf8');
    await fs.writeFile(bookNote, '# Book Notes\n\nUniqueKeywordBeta in books.\n', 'utf8');

    await fs.writeFile(path.join(workspace.userData, 'settings.json'), JSON.stringify({
      roots: [workNotes, personalNotes, booksRoot],
      recentFiles: [],
      session: null,
    }, null, 2));

    let started = await launch();
    app = started.app;
    let page = started.page;

    // 1. Streamlined 2-column chrome + Approach A: no left-rail, no 打开文件 button, single add-folder in dropdown
    await page.locator('.folder-switcher-trigger').waitFor();
    assert.equal(await page.locator('.left-rail').count(), 0, 'legacy left rail is removed');
    assert.equal(await page.getByRole('button', { name: '打开文件', exact: true }).count(), 0, 'open file button is removed');
    assert.equal(await page.getByRole('button', { name: '添加文件夹', exact: true }).count(), 0, 'add folder button lives solely inside dropdown');
    assert.equal(await page.getByRole('button', { name: '新笔记', exact: true }).count(), 1, 'new note button moves beside folder switcher');
    assert.equal(await page.getByRole('button', { name: '新建文件夹', exact: true }).count(), 1, 'new folder button moves inline in section header');
    assert.equal(await page.locator('.folder-switcher-trigger .ws-name').innerText(), 'notes');
    assert.equal(await page.locator('.folder-switcher-trigger .ws-count').innerText(), '3');
    assert.equal(await page.locator('.folder-navigation').count(), 0, 'root hides subfolder navigation row');

    // 2. Open dropdown and verify duplicate folder name disambiguation
    await page.locator('.folder-switcher-trigger').click();
    const popover = page.locator('.folder-switcher-popover');
    await popover.waitFor();
    const rows = popover.locator('.ws-pop-row');
    assert.equal(await rows.count(), 3);
    const subTexts = await popover.locator('.ws-pop-sub').allInnerTexts();
    assert.ok(subTexts.some(text => /work/i.test(text)), 'shows parent hint for work/notes');
    assert.ok(subTexts.some(text => /personal/i.test(text)), 'shows parent hint for personal/notes');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.folder-switcher-popover'));

    // 3. Open note in work/notes, enter subfolder, verify back button reveals and hides cleanly
    await page.locator('.file-row').filter({ hasText: 'alpha.md' }).click();
    await page.locator('.cm-content').waitFor();
    await page.locator('.file-row').filter({ hasText: /^sub$/ }).click();
    await page.locator('.folder-navigation').waitFor();
    await page.locator('.file-row').filter({ hasText: 'deep.md' }).waitFor();
    await page.locator('.folder-back').click();
    await page.locator('.file-row').filter({ hasText: 'alpha.md' }).waitFor();
    assert.equal(await page.locator('.folder-navigation').count(), 0, 'returning to root hides subfolder bar');
    // Re-enter sub so work/notes remembers sub
    await page.locator('.file-row').filter({ hasText: /^sub$/ }).click();
    await page.locator('.file-row').filter({ hasText: 'deep.md' }).waitFor();

    // 4. Switch to books: right-side alpha.md stays open!
    await page.locator('.folder-switcher-trigger').click();
    await page.locator('.folder-switcher-popover .ws-pop-select').filter({ hasText: 'books' }).click();
    await page.locator('.file-row').filter({ hasText: 'book-unique.md' }).waitFor();
    assert.equal(await page.locator('.folder-switcher-trigger .ws-name').innerText(), 'books');
    assert.equal(await page.locator('.document-tab.active').innerText(), 'alpha.md');

    // 5. Switch back to work/notes: restores remembered subfolder sub!
    await page.locator('.folder-switcher-trigger').click();
    await page.locator('.folder-switcher-popover .ws-pop-row').first().locator('.ws-pop-select').click();
    await page.locator('.file-row').filter({ hasText: 'deep.md' }).waitFor();
    assert.equal(await page.locator('.folder-navigation').count(), 1, 'restoring remembered subfolder shows navigation row');

    // 6. Search scope toggle: default current misses UniqueKeywordBeta; switching to 全部 finds it with books tag
    const searchInput = page.getByRole('textbox', { name: '搜索文件名或笔记内容' });
    await searchInput.fill('UniqueKeywordBeta');
    await searchInput.press('Enter');
    await page.locator('.search-status-empty').waitFor();
    await page.locator('.search-scope-switch button', { hasText: '全部' }).click();
    const hit = page.locator('.result-row').filter({ hasText: 'book-unique.md' });
    await hit.waitFor();
    assert.equal(await hit.locator('.result-root-tag').innerText(), 'books');
    await page.getByRole('button', { name: '清空搜索', exact: true }).click();

    // 7. Remove work/notes from switcher while alpha.md is still open -> falls back to personal/notes, disk stays intact, alpha.md still saves!
    await page.locator('.folder-switcher-trigger').click();
    await page.locator('.folder-switcher-popover .ws-pop-row').first().locator('.ws-pop-remove').click();
    await page.locator('.file-row').filter({ hasText: 'diary.md' }).waitFor();
    assert.equal(await page.locator('.folder-switcher-trigger .ws-count').innerText(), '2');
    // Edit and save alpha.md even though its root was removed from the switcher list
    const editor = page.locator('.cm-content');
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' SavedAfterRemoval');
    await page.keyboard.press('Control+s');
    await page.locator('.markdown-save-state.state-已保存').waitFor();
    const savedContent = await fs.readFile(noteA, 'utf8');
    assert.match(savedContent, /SavedAfterRemoval/, 'open note from removed root still saves cleanly');
    assert.equal(await fs.readFile(subNote, 'utf8'), '# Deep Note\n\nInside sub.\n', 'disk files are never deleted');

    // 8. Restart and confirm updated roots persist (2 roots remain)
    await app.close();
    app = null;
    started = await launch();
    app = started.app;
    page = started.page;
    await page.locator('.folder-switcher-trigger').waitFor();
    assert.equal(await page.locator('.folder-switcher-trigger .ws-count').innerText(), '2');
  } finally {
    if (app) await app.close().catch(() => {});
    await cleanupSmokeWorkspace(workspace);
  }
});
