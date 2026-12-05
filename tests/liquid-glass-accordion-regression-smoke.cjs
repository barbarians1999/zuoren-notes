const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const JSZip = require('jszip');
const { _electron } = require('./electronHarness.cjs');
const { createSmokeWorkspace, cleanupSmokeWorkspace } = require('./smokeWorkspace.cjs');
const { THEMES } = require('../src/appearanceTheme.cjs');

const appRoot = path.resolve(__dirname, '..');
const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(v => Number.parseInt(v, 16)).join(', ') + ')';

let workspace, application;

async function stopApplication() {
  const app = application;
  application = undefined;
  if (!app) return;
  const child = app.process();
  try { await Promise.race([app.close(), new Promise(resolve => setTimeout(resolve, 5000))]); } catch {}
  if (child?.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
}

after(async () => {
  await stopApplication();
  if (workspace) await cleanupSmokeWorkspace(workspace);
});

async function launchApplication() {
  const packaged = process.env.ZHAOYE_SMOKE_EXECUTABLE || process.env.ZHAOYE_EXE;
  application = await _electron.launch({
    executablePath: packaged || path.join(appRoot, 'node_modules/electron/dist/electron.exe'),
    args: packaged ? [] : [appRoot],
    env: { ...process.env, ZHAOYE_TEST_USER_DATA: workspace.userData },
  });
  const page = await application.firstWindow();
  page.setDefaultTimeout(12000);
  await page.locator('.topbar').waitFor();
  await page.waitForFunction(() => document.querySelector('.app')?.dataset.sessionReady === 'true');
  await application.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isMaximized()) win.unmaximize();
    win.setBounds({ width: 1280, height: 900 });
  });
  await page.waitForFunction(() => innerWidth >= 1200 && innerHeight >= 800);
  return page;
}

async function openSettings(page) {
  const trigger = page.getByRole('button', { name: '设置', exact: true });
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  await page.locator('.settings-popover[aria-hidden="false"]').waitFor();
}

async function closeSettings(page) {
  const trigger = page.getByRole('button', { name: '设置', exact: true });
  if (await trigger.getAttribute('aria-expanded') === 'true') await page.keyboard.press('Escape');
  await page.locator('.settings-popover').waitFor({ state: 'detached' });
}

const themeLabels = {
  constructivist: '极简纯白',
  'liquid-glass-light': '液态玻璃·浅',
  'liquid-glass-dark': '液态玻璃·暗',
};

async function chooseTheme(page, name) {
  await openSettings(page);
  await page.getByRole('button', { name: themeLabels[name], exact: true }).click();
  await page.waitForFunction(n => document.documentElement.dataset.theme === n && document.querySelector('.app')?.dataset.theme === n, name);
}

test('liquid-glass accordion collapse animates height instead of snapping hidden, and interactive overlays hold', { timeout: 120000 }, async t => {
  workspace = await createSmokeWorkspace('lg-accordion-regression');
  await fs.mkdir(workspace.userData, { recursive: true });
  const roots = [];
  for (let i = 1; i <= 10; i++) {
    const dir = path.join(workspace.fixture, `folder-${String(i).padStart(2, '0')}`);
    await fs.mkdir(dir, { recursive: true });
    roots.push(dir);
    await fs.writeFile(path.join(dir, `note-${i}.md`), `# Folder ${i}\n`, 'utf8');
  }
  const mainRoot = roots[0];
  await fs.writeFile(path.join(mainRoot, 'alpha.md'), '# Alpha\n', 'utf8');
  await fs.writeFile(path.join(mainRoot, 'beta.md'), '# Beta\n', 'utf8');
  for (let i = 1; i <= 24; i++) {
    await fs.writeFile(path.join(mainRoot, `zz-item-${String(i).padStart(2, '0')}.md`), `# Item ${i}\n`, 'utf8');
  }
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  pdfDoc.addPage([595, 842]).drawText('Regression PDF', { font, x: 72, y: 750, size: 20 });
  await fs.writeFile(path.join(mainRoot, 'sample.pdf'), await pdfDoc.save());

  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file('OEBPS/book.opf', '<package xmlns="http://www.idpf.org/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">reg-epub</dc:identifier><dc:title>Regression EPUB</dc:title><dc:language>zh-CN</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/></spine></package>');
  zip.file('OEBPS/nav.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol><li><a href="one.xhtml">第一章</a></li></ol></nav></body></html>');
  zip.file('OEBPS/one.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章</title></head><body><h1>第一章</h1><p>Regression check.</p></body></html>');
  await fs.writeFile(path.join(mainRoot, 'sample.epub'), await zip.generateAsync({ type: 'nodebuffer' }));

  await fs.writeFile(path.join(workspace.userData, 'settings.json'), JSON.stringify({ roots, recentFiles: [], session: null }, null, 2));

  const page = await launchApplication();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));

  await t.test('LiquidGlassFontSelect toggle, keyboard navigation, z-index & focus restoration', async () => {
    await chooseTheme(page, 'liquid-glass-light');
    await page.waitForTimeout(320);

    const selectWrap = page.locator('.lg-font-select');
    const proxy = page.getByRole('combobox', { name: 'Markdown 正文字体' });
    await selectWrap.click();
    const fontMenu = page.locator('.lg-font-menu[aria-hidden="false"]');
    await fontMenu.waitFor();
    assert.equal(await page.locator('.settings-popover[aria-hidden="false"]').count(), 1);
    assert.ok(await fontMenu.evaluate(el => Number(getComputedStyle(el).zIndex) >= 48));

    // Second click on trigger toggles closed cleanly without double-toggle
    await selectWrap.click();
    await page.locator('.lg-font-menu').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.settings-popover[aria-hidden="false"]').count(), 1);

    // Keyboard open + ArrowDown + Escape restores focus to proxy
    await proxy.focus();
    await page.keyboard.press('ArrowDown');
    await fontMenu.waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.lg-font-menu').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('lg-font-select-proxy')), true);
  });

  await t.test('LiquidGlassSettingsAccordion expands and collapses with spring height animation', async () => {
    await chooseTheme(page, 'liquid-glass-light');
    await page.waitForTimeout(320);

    const shortcutsBtn = page.locator('.lg-accordion-trigger', { hasText: '快捷键' });
    await shortcutsBtn.click();
    await page.waitForFunction(() => {
      const item = document.querySelectorAll('.lg-accordion-item')[0];
      const panel = item?.querySelector('.lg-accordion-panel');
      return item?.hasAttribute('data-open') && panel && !panel.hidden && panel.style.height === '';
    }, null, { timeout: 1500 });

    const expandedHeight = await page.locator('.lg-accordion-panel').first().evaluate(el => el.getBoundingClientRect().height);
    assert.ok(expandedHeight > 80, 'expanded panel has full height');

    // Regression assertion: collapsing an expanded tile MUST animate height down via spring
    // instead of React's `hidden={!isOpen}` immediately hiding the panel before useLayoutEffect reads offsetHeight.
    await shortcutsBtn.click();
    const firstFrame = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => {
      const panel = document.querySelectorAll('.lg-accordion-item')[0]?.querySelector('.lg-accordion-panel');
      resolve({
        hidden: panel?.hidden,
        height: panel?.getBoundingClientRect().height ?? 0,
        styleHeight: panel?.style.height ?? '',
      });
    })));
    assert.equal(firstFrame.hidden, false, 'collapsing accordion panel must remain visible during spring shrink');
    assert.ok(firstFrame.height > 10, `collapsing accordion panel must animate from expanded height, got ${firstFrame.height}px on first frame`);

    await page.waitForFunction(() => {
      const item = document.querySelectorAll('.lg-accordion-item')[0];
      const panel = item?.querySelector('.lg-accordion-panel');
      return !item?.hasAttribute('data-open') && panel?.hidden === true;
    }, null, { timeout: 1500 });
    await closeSettings(page);
  });

  await t.test('Dual-note 1+1 split omits data-single-tab and EPUB split preserves sameDocument', async () => {
    await page.locator('.file-row').filter({ hasText: 'alpha.md' }).click();
    await page.locator('.cm-content').waitFor();
    assert.equal(await page.locator('.note-doc-island').getAttribute('data-single-tab'), 'true');

    await page.locator('.file-row').filter({ hasText: 'beta.md' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: '在右侧打开', exact: true }).click();
    await page.locator('[data-note-group="secondary"]').waitFor();
    assert.equal(await page.locator('.note-doc-island').getAttribute('data-single-tab'), null);

    await page.locator('[data-note-group="secondary"] .cm-content').click();
    await page.keyboard.press('Control+w');
    await page.locator('[data-note-group="secondary"]').waitFor({ state: 'hidden' });

    await page.locator('.file-row').filter({ hasText: 'sample.epub' }).click();
    await page.waitForFunction(() => !document.querySelector('.epub-loading') && document.querySelector('.epub-viewer iframe')?.contentDocument?.body?.textContent?.includes('Regression check'));
    await page.getByRole('radio', { name: '对照', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.panes')?.classList.contains('split'));
    await page.evaluate(() => { window.__regEpubDoc = document.querySelector('.epub-viewer iframe').contentDocument; });
    for (const name of ['constructivist', 'liquid-glass-dark', 'liquid-glass-light']) {
      await chooseTheme(page, name);
      await closeSettings(page);
      await page.waitForFunction(color => {
        const doc = document.querySelector('.epub-viewer iframe')?.contentDocument;
        return doc && getComputedStyle(doc.body).backgroundColor === color;
      }, rgb(THEMES[name].colors.surface));
      assert.equal(await page.evaluate(() => document.querySelector('.epub-viewer iframe')?.contentDocument === window.__regEpubDoc), true, `${name} split preserves EPUB document`);
    }
  });

  assert.deepEqual(errors, []);
});
