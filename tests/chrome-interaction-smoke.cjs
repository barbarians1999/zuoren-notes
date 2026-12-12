const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const { _electron, settle } = require('./electronHarness.cjs');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { createSmokeWorkspace, cleanupSmokeWorkspace } = require('./smokeWorkspace.cjs');
const root = path.resolve(__dirname, '..');

test('shared chrome preserves focus, async failures and confirmed copy feedback', { timeout: 90000 }, async t => {
  const workspace = await createSmokeWorkspace('chrome-interaction'); let app;
  try {
    await fs.mkdir(workspace.fixture, { recursive: true });
    const original = '# Reading notes\n\nPreserve the editor and its undo history.\n';
    for (const name of ['a.md', 'b.md']) await fs.writeFile(path.join(workspace.fixture, name), original);
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
    pdf.addPage([440, 300]).drawText('Confirmed clipboard feedback', { font, size: 18, x: 32, y: 250 });
    const pdfBytes = Buffer.from(await pdf.save()); await fs.writeFile(path.join(workspace.fixture, 'paper.pdf'), pdfBytes);
    const packaged = process.env.ZHAOYE_SMOKE_EXECUTABLE || process.env.ZHAOYE_EXE;
    app = await _electron.launch({ executablePath: packaged || path.join(root, 'node_modules/electron/dist/electron.exe'), args: packaged ? [workspace.fixture] : [root, workspace.fixture], env: { ...process.env, ZHAOYE_TEST_USER_DATA: workspace.userData } });
    const page = await app.firstWindow(); page.setDefaultTimeout(10000);
    const screenshots = process.env.ZUOREN_SCREENSHOT_OUTPUT;
    if (screenshots) await fs.mkdir(screenshots, { recursive: true });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.bringToFront();
    const row = name => page.locator('.file-row').filter({ has: page.getByText(name, { exact: true }) });
    await row('a.md').dblclick(); await row('b.md').dblclick();
    await page.locator('.cm-content').waitFor();
    const composingEscape = () => page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })));

    await t.test('menus, tabs and settings keep keyboard focus and ignore composing Escape', async () => {
      await row('b.md').click({ button: 'right' });
      const menu = page.getByRole('menu', { name: '文件操作' }); await menu.waitFor();
      const menuSurface = page.locator('.file-context-menu[aria-label="文件操作"]');
      await page.waitForFunction(() => {
        const el = document.querySelector('.file-context-menu[aria-label="文件操作"]');
        return el?.getAttribute('aria-hidden') === 'false' && el.getAnimations().some(animation => animation.effect.getTiming().duration === 150);
      });
      assert.deepEqual(await menuSurface.evaluate(el => ({ open: el.getAttribute('aria-hidden'), inert: el.inert, duration: el.getAnimations()[0]?.effect.getTiming().duration })), { open: 'false', inert: false, duration: 150 });
      if (screenshots) await page.screenshot({ path: path.join(screenshots, 'chrome-file-menu.png') });
      await page.keyboard.press('End'); assert.match(await page.locator(':focus').innerText(), /移到回收站/);
      await page.keyboard.press('Home'); assert.equal(await page.locator(':focus').innerText(), '打开所在路径');
      await composingEscape(); assert.equal(await menu.isVisible(), true);
      await page.keyboard.press('Escape'); await page.waitForFunction(() => document.querySelector('.file-context-menu[aria-label="文件操作"]')?.inert === true);
      assert.equal(await row('b.md').evaluate(el => document.activeElement === el), true);
      assert.deepEqual(await menuSurface.evaluate(el => ({ hidden: el.getAttribute('aria-hidden'), duration: el.getAnimations()[0]?.effect.getTiming().duration, pointer: getComputedStyle(el).pointerEvents })), { hidden: 'true', duration: 110, pointer: 'none' });
      await menuSurface.waitFor({ state: 'detached' });
      const a = page.getByRole('tab', { name: 'a.md', exact: true }); await a.click(); await a.focus();
      await page.getByRole('tab', { name: 'b.md', exact: true }).waitFor();
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'tab' && document.activeElement.textContent.trim() === 'b.md');
      assert.equal(await page.locator('[role="tab"]:focus').getAttribute('aria-selected'), 'true');
      assert.equal(await page.locator('[role="tab"]:focus').innerText(), 'b.md');
      await page.keyboard.press('Home'); assert.equal(await page.locator('[role="tab"]:focus').innerText(), 'a.md');
      await a.click({ button: 'right' }); await page.getByRole('menu', { name: '标签操作' }).waitFor();
      await page.keyboard.press('End'); assert.match(await page.locator(':focus').innerText(), /^关闭/);
      await page.keyboard.press('Escape'); assert.equal(await a.evaluate(el => el === document.activeElement), true);
      const settings = page.getByRole('button', { name: '设置', exact: true });
      await settings.click(); await page.getByRole('dialog', { name: '阅读设置' }).waitFor();
      await page.waitForFunction(() => document.querySelector('.settings-popover')?.getAnimations().length > 0);
      assert.equal(await page.locator('.settings-popover').evaluate(el => el.getAnimations()[0]?.effect.getTiming().duration), 150);
      if (screenshots) await page.screenshot({ path: path.join(screenshots, 'chrome-settings.png') });
      await composingEscape(); assert.equal(await page.locator('.settings-popover').isVisible(), true);
      await page.keyboard.press('Escape'); assert.equal(await settings.evaluate(el => el === document.activeElement), true);
      await page.waitForFunction(() => document.querySelector('.settings-popover')?.inert === true);
      assert.deepEqual(await page.locator('.settings-popover').evaluate(el => ({ duration: el.getAnimations()[0]?.effect.getTiming().duration, pointer: getComputedStyle(el).pointerEvents })), { duration: 110, pointer: 'none' });
      await page.locator('.settings-popover').waitFor({ state: 'detached' });
      await settings.click(); await page.locator('.settings-popover').waitFor(); await settings.click();
      await page.locator('.settings-popover').waitFor({ state: 'detached' });
    });

    await t.test('recycle failure retains the dialog/file and prevents duplicate async submissions', async () => {
      await page.locator('.cm-content').evaluate(el => { window.__originalChromeEditor = el; });
      await app.evaluate(({ ipcMain }) => {
        globalThis.__chromeTrash = { calls: 0, release: null };
        const original = ipcMain._invokeHandlers.get('trash-entry');
        ipcMain.removeHandler('trash-entry');
        ipcMain.handle('trash-entry', async () => {
          globalThis.__chromeTrash.calls++;
          await new Promise(resolve => { globalThis.__chromeTrash.release = resolve; });
          throw Error('injected recycle failure');
        });
        globalThis.__restoreChromeTrash = () => { ipcMain.removeHandler('trash-entry'); ipcMain.handle('trash-entry', original); };
      });
      await row('b.md').click({ button: 'right' });
      const recycleItem = page.getByRole('menuitem', { name: '移到回收站', exact: true });
      await page.waitForFunction(() => {
        const menu = document.querySelector('.file-context-menu[aria-label="文件操作"]');
        return menu?.getAttribute('aria-hidden') === 'false' && !menu.inert && menu.getAnimations().length === 0;
      });
      try { await recycleItem.click(); } catch (error) {
        console.error('recycle menu diagnostic', await page.evaluate(() => ({ menus: [...document.querySelectorAll('[role="menu"]')].map(menu => ({ label: menu.getAttribute('aria-label'), connected: menu.isConnected, text: menu.innerText, bounds: menu.getBoundingClientRect().toJSON() })),
          fileRows: [...document.querySelectorAll('.file-row')].map(row => ({ text: row.innerText, bounds: row.getBoundingClientRect().toJSON() })),
          active: document.activeElement?.outerHTML.slice(0, 500), toast: document.querySelector('.toast')?.textContent,
          width: innerWidth, height: innerHeight, animations: document.getAnimations().map(animation => ({ state: animation.playState, time: animation.currentTime })) })));
        throw error;
      }
      const dialog = page.getByRole('dialog', { name: '移到回收站', exact: true }); await dialog.waitFor();
      await page.keyboard.press('Shift+Tab'); assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true);
      await dialog.getByRole('button', { name: '移到回收站', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.dialog')?.getAttribute('aria-busy') === 'true');
      await page.keyboard.press('Enter'); await page.keyboard.press('Escape');
      assert.equal(await dialog.isVisible(), true);
      assert.equal(await app.evaluate(() => globalThis.__chromeTrash.calls), 1);
      await app.evaluate(() => globalThis.__chromeTrash.release());
      await dialog.getByRole('alert').waitFor();
      assert.equal(await fs.readFile(path.join(workspace.fixture, 'b.md'), 'utf8'), original);
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.__originalChromeEditor === document.querySelector('.cm-content')), true);
      await app.evaluate(() => globalThis.__restoreChromeTrash());
    });

    await t.test('copy waits for confirmation, supports failure and compact PDF tools stay usable', async () => {
      await row('paper.pdf').click(); await page.locator('.layout-tabs').getByRole('button', { name: '阅读', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.textLayer')?.textContent.includes('Confirmed'));
      const pdfSearchTrigger = page.getByRole('button', { name: '在 PDF 中查找', exact: true });
      await pdfSearchTrigger.click(); const pdfFind = page.locator('.pdf-find-bar'); await pdfFind.waitFor();
      await page.waitForFunction(() => document.querySelector('.pdf-find-bar')?.getAnimations().length > 0);
      assert.equal(await pdfFind.evaluate(el => el.getAnimations()[0]?.effect.getTiming().duration), 220);
      const pdfSearchInput = pdfFind.getByRole('textbox', { name: 'PDF 查找文本', exact: true });
      await pdfSearchInput.focus();
      const pdfSearchStyle = await pdfFind.evaluate(bar => {
        const shell = bar.querySelector('.search.find-search'), input = bar.querySelector('input');
        const barStyle = getComputedStyle(bar), shellStyle = getComputedStyle(shell), inputStyle = getComputedStyle(input);
        return {
          barRadius: parseFloat(barStyle.borderRadius),
          shellRadius: parseFloat(shellStyle.borderRadius),
          inputBorderTop: inputStyle.borderTopWidth,
          inputOutline: inputStyle.outlineStyle,
        };
      });
      assert.ok(pdfSearchStyle.barRadius >= 16, `PDF find bar uses rounded Constructivist card corners (${pdfSearchStyle.barRadius}px)`);
      assert.ok(pdfSearchStyle.shellRadius >= 16, `PDF search field uses pill wrapper (${pdfSearchStyle.shellRadius}px)`);
      assert.equal(pdfSearchStyle.inputBorderTop, '0px');
      assert.equal(pdfSearchStyle.inputOutline, 'none');
      await pdfFind.getByRole('button', { name: '关闭 PDF 查找', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.pdf-find-bar')?.inert === true);
      const pdfFindExit = await pdfFind.evaluate(el => ({ hidden: el.getAttribute('aria-hidden'), duration: el.getAnimations()[0]?.effect.getTiming().duration }));
      assert.deepEqual(pdfFindExit, { hidden: 'true', duration: 160 });
      await pdfFind.waitFor({ state: 'detached' });
      await page.evaluate(() => {
        window.__chromeCopy = { calls: 0, fail: false };
        Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async text => {
          const state = window.__chromeCopy; state.calls++; state.text = text;
          if (state.fail) throw Error('injected clipboard failure');
          await new Promise(resolve => { state.release = resolve; });
        } });
      });
      const points = await page.locator('.textLayer').first().evaluate(layer => {
        const node = [...layer.querySelectorAll('span')].find(el => el.firstChild?.nodeType === 3).firstChild;
        const point = (at, end) => { const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + 1); const box = range.getBoundingClientRect(); return { x: end ? box.right - .5 : box.left + .5, y: box.top + box.height / 2 }; };
        return [point(0, false), point(8, true)];
      });
      await page.mouse.move(points[0].x, points[0].y); await page.mouse.down(); await page.mouse.move(points[1].x, points[1].y, { steps: 8 }); await page.mouse.up();
      const copy = page.getByRole('button', { name: '复制 PDF 选中文字', exact: true }); await copy.waitFor();
      await copy.click(); assert.equal(await copy.getAttribute('data-feedback'), 'busy');
      assert.equal(await copy.isDisabled(), true);
      await page.evaluate(() => window.__chromeCopy.release());
      await page.waitForFunction(() => document.querySelector('.action-feedback')?.dataset.feedback === 'done');
      assert.equal(await page.evaluate(() => window.__chromeCopy.calls), 1);
      await page.waitForFunction(() => document.querySelector('.action-feedback')?.dataset.feedback === 'ready');
      await page.evaluate(() => { window.__chromeCopy.fail = true; }); await copy.click();
      await page.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('复制失败'));
      assert.equal(await copy.getAttribute('data-feedback'), 'ready');
      await page.getByRole('button', { name: '取消 PDF 文字选区', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.pdf-text-actions')?.inert === true);
      assert.equal(await page.locator('.pdf-text-actions').evaluate(el => el.getAnimations()[0]?.effect.getTiming().duration), 110);
      await page.locator('.pdf-text-actions').waitFor({ state: 'detached' });
      await page.getByRole('button', { name: '关闭提示', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.toast')?.inert === true);
      const toastExit = await page.locator('.toast').evaluate(el => ({ hidden: el.getAttribute('aria-hidden'), duration: el.getAnimations()[0]?.effect.getTiming().duration }));
      assert.deepEqual(toastExit, { hidden: 'true', duration: 110 });
      await page.locator('.toast').waitFor({ state: 'detached' });
      const compactSize = await app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (win.isMaximized()) {
          const restored = new Promise(resolve => win.once('unmaximize', resolve));
          win.unmaximize(); await restored;
        }
        win.setSize(760, 650); return win.getContentSize();
      });
      await page.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, compactSize);
      await page.locator('.layout-tabs').getByRole('button', { name: '对照', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.pdf-pane')?.clientWidth < 480);
      const tools = page.getByRole('button', { name: 'PDF 标记工具', exact: true }); await tools.waitFor();
      await tools.click(); const menu = page.getByRole('menu', { name: 'PDF 标记工具', exact: true }); await menu.waitFor();
      assert.equal(await menu.getByRole('menuitemcheckbox').count(), 4);
      await page.keyboard.press('End'); assert.equal(await page.locator(':focus').getAttribute('aria-label'), '批注');
      await page.keyboard.press('Escape'); assert.equal(await tools.evaluate(el => el === document.activeElement), true);
      await menu.waitFor({ state: 'hidden' });
      await tools.click();
      try { await menu.getByRole('menuitemcheckbox', { name: '文字高亮', exact: true }).click(); }
      catch (error) { console.log(await page.evaluate(() => ({ menuOpen: !!document.querySelector('[role="menu"]'), expanded: document.querySelector('.toolbar-overflow button')?.getAttribute('aria-expanded'), focused: document.activeElement?.getAttribute('aria-label'), width: document.querySelector('.pdf-pane')?.clientWidth }))); throw error; }
      await menu.waitFor({ state: 'hidden' });
      assert.equal(await fs.readFile(path.join(workspace.fixture, 'paper.pdf')).then(bytes => bytes.equals(pdfBytes)), true);
    });
    await t.test('splitter measures its pane, ignores tiny drags and cancels cleanly', async () => {
      // The compact toolbar case deliberately leaves a 760px window. At that
      // width the 240px pane minimum can clamp a valid drag; use a known wide
      // viewport for the separate, unclamped distance assertion.
      const size = await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setSize(1200, 800); return win.getContentSize(); });
      await page.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, size);
      const splitter = page.getByRole('separator', { name: '调整阅读与笔记宽度', exact: true });
      const panes = page.locator('.panes');
      const ratio = () => panes.evaluate(el => parseFloat(el.style.getPropertyValue('--split-at')));
      const start = async delta => {
        const box = await splitter.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + 60); await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + delta, box.y + 60, { steps: 5 });
      };
      const initial = await ratio(), width = await panes.evaluate(el => el.getBoundingClientRect().width);
      await page.locator('.cm-content').evaluate(el => { window.__splitEditor = el; });
      await start(2); await page.mouse.up(); assert.equal(await ratio(), initial, 'micro movement does not resize');
      await start(55);
      const expected = initial + 55 / width * 100;
      await page.waitForFunction(value => Math.abs(parseFloat(document.querySelector('.panes').style.getPropertyValue('--split-at')) - value) < .05, expected);
      assert.ok(Math.abs(await ratio() - expected) < .05, 'drag distance uses the content width, excluding the sidebar');
      await page.mouse.up();
      await page.waitForFunction(value => Math.abs(parseFloat(document.querySelector('.panes').style.getPropertyValue('--split-at')) - value) < .05, expected);
      assert.equal(Number(await splitter.getAttribute('aria-valuenow')), Math.round(expected));
      const committed = await ratio();
      await start(-40); await page.keyboard.press('Escape'); await page.mouse.up();
      assert.ok(Math.abs(await ratio() - committed) < .05, 'Escape restores the committed ratio');
      assert.equal(await page.locator('.splitter-shield').count(), 0);
      await splitter.dblclick(); await page.waitForFunction(() => document.querySelector('[aria-label="调整阅读与笔记宽度"]').getAttribute('aria-valuenow') === '50');
      await splitter.focus(); await page.keyboard.press('ArrowRight'); assert.equal(await ratio(), 52);
      // Playwright enables focus emulation in coreBundle.js. A native window
      // switch cannot emit renderer blur until this test-only emulation is off.
      const focusSession = await page.context().newCDPSession(page);
      await focusSession.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.focus(); win.webContents.focus(); });
      await page.bringToFront(); await page.waitForFunction(() => document.hasFocus());
      await start(-35);
      await app.evaluate(async ({ BrowserWindow }) => {
        const other = new BrowserWindow({ width: 260, height: 160, show: true });
        globalThis.__splitFocusWindow = other;
        await other.loadURL('about:blank'); other.focus();
      });
      await page.waitForFunction(() => !document.querySelector('.panes').hasAttribute('data-pane-dragging'));
      await page.mouse.up(); await app.evaluate(({ BrowserWindow }) => { globalThis.__splitFocusWindow.close(); const main = BrowserWindow.getAllWindows()[0]; main.focus(); main.webContents.focus(); });
      assert.equal(await ratio(), 52, 'window blur cancels rather than committing a half-finished drag');
      assert.equal(await page.evaluate(() => window.__splitEditor === document.querySelector('.cm-content')), true);
      assert.equal(await page.locator('.cm-content').evaluate(el => getComputedStyle(el).userSelect === 'none'), false);
    });
    await t.test('file-list uses solid pointer drag card, highlights targets immediately and auto-scrolls near edges', async () => {
      const subDir = path.join(workspace.fixture, 'scroll-folder');
      const targetSub = path.join(subDir, 'drop-here');
      await fs.mkdir(targetSub, { recursive: true });
      for (let i = 1; i <= 26; i++) await fs.writeFile(path.join(subDir, `item-${String(i).padStart(2, '0')}.md`), `# Item ${i}\n`);
      await page.locator('.folder-switcher-trigger').click();
      await page.locator('.folder-switcher-popover .ws-pop-select[aria-selected="true"]').click();
      await row('scroll-folder').click();
      await page.locator('.file-row').filter({ hasText: 'item-26.md' }).waitFor();
      assert.equal(await page.locator('.file-row[draggable="true"]').count(), 0, 'file rows avoid native HTML5 drag ghost');
      const listRect = await page.locator('.file-list').boundingBox();
      const firstFile = page.locator('.file-row[data-file-draggable="true"]').first();
      const targetFolder = row('drop-here');
      await settle(firstFile);
      await settle(targetFolder);
      const firstRect = await firstFile.boundingBox();
      const folderRect = await targetFolder.boundingBox();
      assert.ok(listRect && firstRect && folderRect);
      await page.mouse.move(firstRect.x + 24, firstRect.y + firstRect.height / 2);
      await page.mouse.down();
      await page.mouse.move(folderRect.x + 24, folderRect.y + folderRect.height / 2, { steps: 6 });
      await page.locator('.file-drag-floating-card').waitFor({ state: 'visible' });
      assert.equal(await targetFolder.getAttribute('data-drop-state'), 'allowed', 'folder highlights immediately under live pointer');
      assert.match(await page.locator('.file-drag-floating-card').innerText(), /drop-here/);
      for (let step = 0; step < 5; step++) {
        await page.mouse.move(listRect.x + 24, listRect.y + listRect.height - 8);
        await page.waitForTimeout(45);
      }
      const afterDown = await page.locator('.file-list').evaluate(el => el.scrollTop);
      for (let step = 0; step < 5; step++) {
        await page.mouse.move(listRect.x + 24, listRect.y + 8);
        await page.waitForTimeout(45);
      }
      const afterUp = await page.locator('.file-list').evaluate(el => el.scrollTop);
      assert.ok(afterDown > 0, `expected drag near bottom to scroll down: ${afterDown}`);
      assert.ok(afterUp < afterDown, `expected drag near top to scroll back up: ${afterUp} < ${afterDown}`);
      await page.waitForFunction(() => document.querySelector('.file-list').scrollTop === 0);
      const dropFolderRect = await targetFolder.boundingBox();
      assert.ok(dropFolderRect && dropFolderRect.y >= listRect.y, 'drop-here is visible inside list');
      await page.mouse.move(dropFolderRect.x + 24, dropFolderRect.y + dropFolderRect.height / 2, { steps: 4 });
      assert.equal(await targetFolder.getAttribute('data-drop-state'), 'allowed');
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await page.locator('.file-drag-floating-card').waitFor({ state: 'detached' });
      assert.equal(await targetFolder.getAttribute('data-drop-state'), null, 'Escape cancels drag highlight cleanly');
      await app.evaluate(({ ipcMain }) => {
        const capOrig = ipcMain._invokeHandlers.get('file-move-capability');
        const moveOrig = ipcMain._invokeHandlers.get('move-file');
        const statusOrig = ipcMain._invokeHandlers.get('file-move-status');
        globalThis.__chromeDrop = null;
        ipcMain.removeHandler('file-move-capability');
        ipcMain.handle('file-move-capability', async () => ({ supported: true }));
        ipcMain.removeHandler('move-file');
        ipcMain.handle('move-file', async (_event, input) => {
          globalThis.__chromeDrop = { path: input.path, directory: input.directory };
          throw new Error('drop-dispatch-verified');
        });
        ipcMain.removeHandler('file-move-status');
        ipcMain.handle('file-move-status', async () => ({ status: 'failed', error: 'drop-dispatch-verified' }));
        globalThis.__restoreChromeDrop = () => {
          ipcMain.removeHandler('file-move-capability'); ipcMain.handle('file-move-capability', capOrig);
          ipcMain.removeHandler('move-file'); ipcMain.handle('move-file', moveOrig);
          ipcMain.removeHandler('file-move-status'); ipcMain.handle('file-move-status', statusOrig);
        };
      });
      try {
        const startRect = await firstFile.boundingBox();
        const targetRect = await targetFolder.boundingBox();
        assert.ok(startRect && targetRect);
        await page.mouse.move(startRect.x + 24, startRect.y + startRect.height / 2);
        await page.mouse.down();
        await page.mouse.move(targetRect.x + 24, targetRect.y + targetRect.height / 2, { steps: 6 });
        await page.locator('.file-drag-floating-card').waitFor({ state: 'visible' });
        assert.equal(await targetFolder.getAttribute('data-drop-state'), 'allowed');
        await page.mouse.up();
        await page.locator('.file-drag-floating-card').waitFor({ state: 'detached' });
        await page.locator('.toast').filter({ hasText: 'drop-dispatch-verified' }).waitFor({ state: 'visible' });
        const dropCall = await app.evaluate(() => globalThis.__chromeDrop);
        assert.equal(path.basename(dropCall?.path || ''), 'item-01.md');
        assert.equal(path.basename(dropCall?.directory || ''), 'drop-here');
        await page.getByRole('button', { name: '关闭提示', exact: true }).click();
        await page.locator('.toast').waitFor({ state: 'detached' });
      } finally {
        await app.evaluate(() => globalThis.__restoreChromeDrop?.());
      }
    });
    assert.deepEqual(errors, []);
    for (const name of ['a.md', 'b.md']) assert.equal(await fs.readFile(path.join(workspace.fixture, name), 'utf8'), original);
  } finally {
    const child = app?.process();
    try { await Promise.race([app?.close(), new Promise(resolve => setTimeout(resolve, 2000))]); } catch {}
    if (child?.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    await cleanupSmokeWorkspace(workspace);
  }
});
