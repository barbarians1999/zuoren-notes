const { noteUI, focusNote, moreAction } = require('./noteUi.cjs');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const JSZip = require('jszip');
const { _electron } = require('./electronHarness.cjs');
const { THEMES, isLiquidGlassTheme } = require('../src/appearanceTheme.cjs');
const { createSmokeWorkspace, cleanupSmokeWorkspace } = require('./smokeWorkspace.cjs');
const { waitForFile } = require('./waitForFile.cjs');
const { assertGlyphActions } = require('./chromeAssertions.cjs');
const appRoot = path.resolve(__dirname, '..');
const labels = {
  constructivist: '极简纯白',
  'constructivist-paper': '温润宣纸',
  'constructivist-dark': '深墨夜读',
  'liquid-glass-light': '液态玻璃·浅',
  'liquid-glass-dark': '液态玻璃·暗',
};
const classicThemes = ['constructivist', 'constructivist-paper', 'constructivist-dark'];
const themePaperDark = name => THEMES[name]?.colorScheme === 'dark';
const custom = Object.keys(THEMES);
let workspace, application;
const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(value => Number.parseInt(value, 16)).join(', ') + ')';

async function stopApplication() {
  const app = application; application = undefined;
  if (!app) return;
  const child = app.process();
  try { await Promise.race([app.close(), new Promise(resolve => setTimeout(resolve, 5000))]); } catch {}
  if (child?.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
}
async function launchApplication() {
  const packaged = process.env.ZHAOYE_SMOKE_EXECUTABLE || process.env.ZHAOYE_EXE;
  application = await _electron.launch({
    executablePath: packaged || path.join(appRoot, 'node_modules/electron/dist/electron.exe'),
    args: packaged ? [workspace.fixture] : [appRoot, workspace.fixture],
    env: { ...process.env, ZHAOYE_TEST_USER_DATA: workspace.userData },
  });
  if (packaged) {
    const version = require('../package.json').version;
    assert.deepEqual(await application.evaluate(({ app }) => ({ packaged: app.isPackaged, version: app.getVersion() })), { packaged: true, version });
  }
  const page = await application.firstWindow(); page.setDefaultTimeout(12000);
  await page.locator('.topbar').waitFor();
  await page.waitForFunction(async () => (await window.reader.getWindowState()).maximized);
  await application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setBounds({ width: 1280, height: 900 });
  });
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
async function chooseTheme(page, name) {
  await openSettings(page);
  const button = page.getByRole('button', { name: labels[name], exact: true });
  await button.click();
  await page.waitForFunction(name => document.documentElement.dataset.theme === name && document.querySelector('.app')?.dataset.theme === name, name);
  assert.equal(await button.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => localStorage.getItem('zhaoye-theme')), name);
}
async function openEditor(page) {
  await closeSettings(page);
  await page.locator('.file-row').filter({ hasText: 'theme.md' }).click();
  const pane = noteUI(page, 'primary');
  if (await pane.locator('.markdown-preview').count()) await pane.getByRole('button', { name: '切换到源码编辑', exact: true }).click();
  await pane.locator('.cm-content').waitFor();
  return pane.locator('.cm-content');
}
async function screenshot(page, name) {
  if (!process.env.ZHAOYE_THEME_SCREENSHOTS) return;
  await fs.mkdir(process.env.ZHAOYE_THEME_SCREENSHOTS, { recursive: true });
  // Let the existing 140 ms button transitions finish before visual QA.
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(process.env.ZHAOYE_THEME_SCREENSHOTS, name + '.png') });
}
async function resizeWindow(page, width, height) {
  // Windows scaling can round outer bounds by a CSS pixel. Wait for the
  // actual Electron content size, not the requested outer window size.
  const contentSize = await application.evaluate(({ BrowserWindow }, bounds) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setBounds(bounds);
    return window.getContentSize();
  }, { width, height });
  await page.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, contentSize);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function fixtures() {
  workspace = await createSmokeWorkspace('themes-smoke');
  await fs.mkdir(workspace.fixture, { recursive: true });
  await fs.mkdir(workspace.userData, { recursive: true });
  await fs.mkdir(path.join(workspace.fixture, '资料夹'), { recursive: true });
  const original = '# 主题与阅读\n\n保留连续 Markdown 编辑和 Live Preview。\n\n## 编辑体验\n\n**粗体**、*斜体*、~~删除线~~、==高亮==和 [链接](https://example.com)。\n\n> 引用与正文都应清晰可读。\n\n1. 有序列表\n2. 编辑方式不变\n\n- [ ] 待办事项\n\n| 功能 | 状态 |\n| --- | --- |\n| 保存与撤销 | 保留 |\n\n```js\nconst theme = "可自由切换";\n```\n\n---\n\n末尾正文\n';
  await fs.writeFile(path.join(workspace.fixture, 'theme.md'), original, 'utf8');
  const document = await PDFDocument.create(), font = await document.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= 2; n++) document.addPage([595, 842]).drawText('Theme test - page ' + n, { font, x: 72, y: 750, size: 22 });
  await fs.writeFile(path.join(workspace.fixture, 'theme.pdf'), await document.save());
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file('OEBPS/book.opf', '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">theme-audit</dc:identifier><dc:title>Theme audit</dc:title><dc:language>zh-CN</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>');
  zip.file('OEBPS/nav.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol><li><a href="one.xhtml">第一章</a></li><li><a href="two.xhtml">第二章</a></li></ol></nav></body></html>');
  for (const [file, title] of [['one', '第一章'], ['two', '第二章']]) {
    zip.file('OEBPS/' + file + '.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>' + title + '</title><style>p { color: #000; } span { color: #000; }</style></head><body><h1>' + title + ' 阅读与主题</h1><p>EPUB 内页与软件界面采用一致的配色。<span>仿宋字体与阅读位置保持不变。</span></p><blockquote>不同配色不改变书籍内容。</blockquote><p><a href="one.xhtml">章节链接</a> 与 <code>代码</code>。</p></body></html>');
  }
  await fs.writeFile(path.join(workspace.fixture, 'theme.epub'), await zip.generateAsync({ type: 'nodebuffer' }));
  return original;
}

after(async () => { await stopApplication(); if (workspace) await cleanupSmokeWorkspace(workspace); });

test('themes persist, share reader colors and preserve editing history, PDF paper and EPUB position', { timeout: 240000 }, async () => {
  const original = await fixtures(), notePath = path.join(workspace.fixture, 'theme.md');
  let page = await launchApplication();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  let editor = await openEditor(page);
  await editor.evaluate(element => { window.__themeEditor = element; });
  const originalMetrics = await editor.evaluate(element => {
    const css = getComputedStyle(element); return { font: css.fontFamily, size: css.fontSize, leading: css.lineHeight, width: css.maxWidth };
  });
  await editor.click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText('\nTHEME-UNDO');
  for (const [name, theme] of Object.entries(THEMES)) {
    const liquid = isLiquidGlassTheme(name);
    await chooseTheme(page, name);
    assert.equal(await page.locator('.theme-options button').count(), 5);
    assert.equal(await page.getByRole('button', { name: '跟随系统', exact: true }).count(), 1);
    if (name === 'constructivist-dark') {
      assert.equal(await page.locator('.topbar').first().evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
      assert.equal(await page.locator('.sidebar').first().evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
      assert.equal(await page.locator('.cm-editor').first().evaluate(el => getComputedStyle(el).backgroundColor), rgb(theme.colors.surface));
    }
    const colors = await page.evaluate(() => {
      const css = selector => getComputedStyle(document.querySelector(selector));
      return { background: css('.cm-editor').backgroundColor, text: css('.cm-content').color,
        settingsBlur: css('.settings-popover').backdropFilter, settingsBg: css('.settings-popover').backgroundColor, sidebar: css('.sidebar').backgroundColor,
        scheme: getComputedStyle(document.documentElement).colorScheme, sameEditor: window.__themeEditor === document.querySelector('.cm-content') };
    });
    assert.equal(colors.background, rgb(theme.colors.surface), name);
    assert.equal(colors.text, rgb(theme.colors.text), name);
    if (!liquid) {
      assert.equal(colors.settingsBlur, 'none', name);
      assert.notEqual(colors.settingsBg, 'rgba(0, 0, 0, 0)', name);
    }
    assert.equal(colors.sidebar, 'rgba(0, 0, 0, 0)', name);
    assert.equal(colors.scheme, theme.colorScheme, name);
    assert.equal(colors.sameEditor, true, name);
    assert.deepEqual(await editor.evaluate(element => {
      const css = getComputedStyle(element); return { font: css.fontFamily, size: css.fontSize, leading: css.lineHeight, width: css.maxWidth };
    }), originalMetrics, 'theme does not alter document typography');
    if (liquid) {
      await page.waitForFunction(() => document.querySelectorAll('[data-glass-host][data-glass-ready]').length > 0);
      assert.ok(await page.locator('.settings-popover [role="slider"]').count() >= 1, name + ' renders liquid RangeSlider');
      assert.equal(await page.locator('.settings-popover [role="switch"]').count(), 0, name + ' removes legacy motion switches');
      assert.equal(await page.locator('.settings-popover .motion-preference').count(), 0, name + ' removes checkbox motion switches');
      for (const removed of ['减少动效', '输入光标动效', '删除淡出残影']) {
        assert.equal(await page.locator('.settings-popover').getByText(removed).count(), 0, name + ' omits ' + removed);
      }
      assert.ok(await page.locator('.settings-popover .lg-settings-card').count() >= 3, name + ' renders liquid settings cards');
      assert.equal(await page.locator('.settings-popover .lg-font-select').count(), 1, name + ' renders liquid font select');
      assert.equal(await page.locator('.settings-popover .lg-accordion').count(), 1, name + ' renders liquid accordion');
      const fontSelect = page.getByRole('combobox', { name: 'Markdown 正文字体' });
      assert.equal(await fontSelect.inputValue(), 'fangsong');
      await fontSelect.selectOption('songti');
      assert.equal(await fontSelect.inputValue(), 'songti');
      await fontSelect.selectOption('fangsong');
      assert.equal(await fontSelect.inputValue(), 'fangsong');
      const edgeLayout = await page.evaluate(() => {
        const css = selector => getComputedStyle(document.querySelector(selector));
        const body = css('.body'), noteGroup = css('.note-group'), sidebar = css('.sidebar');
        const folderIcon = document.querySelector('.folder-icon'), fileIcon = document.querySelector('.file-icon.md');
        const fileListRect = document.querySelector('.file-list').getBoundingClientRect();
        const settingsRect = document.querySelector('.floating-settings').getBoundingClientRect();
        const headerSlot = css('.note-header-slot'), spacer = document.querySelector('.note-header-spacer');
        const docIsland = document.querySelector('.note-doc-island'), controlsSlot = document.querySelector('.note-controls-slot');
        return {
          bodyPadding: [body.paddingTop, body.paddingRight, body.paddingBottom, body.paddingLeft],
          bodyGap: body.columnGap,
          noteRadius: noteGroup.borderTopLeftRadius,
          noteBorder: noteGroup.borderTopWidth,
          noteShadow: noteGroup.boxShadow,
          sidebarPaddingBottom: parseFloat(sidebar.paddingBottom),
          listAboveSettings: fileListRect.bottom <= settingsRect.top + 1,
          folderIconWidth: folderIcon ? folderIcon.getBoundingClientRect().width : null,
          folderIconBg: folderIcon ? getComputedStyle(folderIcon).backgroundColor : null,
          mdBadgeWidth: fileIcon ? fileIcon.getBoundingClientRect().width : null,
          mdBadgeRadius: fileIcon ? getComputedStyle(fileIcon).borderTopLeftRadius : null,
          noteHeaderBg: headerSlot.backgroundColor,
          noteSpacerBg: spacer ? getComputedStyle(spacer).backgroundColor : null,
          noteSpacerWidth: spacer ? spacer.getBoundingClientRect().width : 0,
          hasDocIsland: !!docIsland?.hasAttribute('data-glass-host'),
          hasControlsSlot: !!controlsSlot?.hasAttribute('data-glass-host'),
        };
      });
      assert.deepEqual(edgeLayout.bodyPadding, ['0px', '0px', '0px', '0px'], name + ' removes .body outer padding');
      assert.equal(edgeLayout.bodyGap, '0px', name + ' removes .body gap');
      assert.equal(edgeLayout.noteRadius, '0px', name + ' removes .note-group rounded frame');
      assert.equal(edgeLayout.noteBorder, '0px', name + ' removes .note-group border');
      assert.equal(edgeLayout.noteShadow, 'none', name + ' removes .note-group shadow');
      assert.ok(edgeLayout.sidebarPaddingBottom >= 60, name + ' reserves bottom sidebar clearance');
      assert.equal(edgeLayout.listAboveSettings, true, name + ' keeps .file-list above .floating-settings');
      assert.equal(edgeLayout.folderIconWidth, 36, name + ' aligns .folder-icon to 36px');
      assert.equal(edgeLayout.folderIconBg, 'rgba(0, 0, 0, 0)', name + ' keeps .folder-icon transparent');
      assert.ok(edgeLayout.mdBadgeWidth !== null && edgeLayout.mdBadgeWidth <= 37, name + ' uses compact .file-icon.md');
      assert.equal(edgeLayout.mdBadgeRadius, '7px', name + ' uses 7px badge corners');
      assert.equal(edgeLayout.noteHeaderBg, 'rgba(0, 0, 0, 0)', name + ' keeps .note-header-slot transparent');
      assert.equal(edgeLayout.noteSpacerBg, 'rgba(0, 0, 0, 0)', name + ' keeps middle topbar gap transparent');
      assert.ok(edgeLayout.noteSpacerWidth > 0, name + ' keeps non-zero transparent gap between islands');
      assert.equal(edgeLayout.hasDocIsland, true, name + ' hosts .note-doc-island on glass');
      assert.equal(edgeLayout.hasControlsSlot, true, name + ' hosts .note-controls-slot on glass');
    } else {
      // Matte themes use white text on a coral gradient thumb.
      const expectedModeColor = 'rgb(255, 255, 255)';
      const expectedControls = { color: expectedModeColor, buttonBg: 'rgba(0, 0, 0, 0)', thumbRadius: '999px', hasGradient: true, aligned: true };
      await page.waitForFunction(({ expectedColor, expectGradient }) => {
        const btn = document.querySelector('.layout-tabs button.active');
        const thumb = document.querySelector('.layout-tabs .mode-switch-thumb');
        if (!btn || !thumb) return false;
        const hasGradient = getComputedStyle(thumb).backgroundImage !== 'none';
        return getComputedStyle(btn).color === expectedColor && hasGradient === expectGradient;
      }, { expectedColor: expectedModeColor, expectGradient: true });
      const controls = await page.locator('.layout-tabs').evaluate(tabs => {
        const btn = tabs.querySelector('button.active'), thumb = tabs.querySelector('.mode-switch-thumb');
        const btnCss = getComputedStyle(btn), thumbCss = getComputedStyle(thumb);
        const bRect = btn.getBoundingClientRect(), tRect = thumb.getBoundingClientRect();
        return {
          color: btnCss.color,
          buttonBg: btnCss.backgroundColor,
          thumbRadius: thumbCss.borderTopLeftRadius,
          hasGradient: thumbCss.backgroundImage !== 'none',
          aligned: Math.abs(bRect.left - tRect.left) <= 1 && Math.abs(bRect.width - tRect.width) <= 1,
        };
      });
      assert.deepEqual(controls, expectedControls, 'selected mode pill matches theme thumb style: ' + name);
      await page.locator('.settings-menu > .quiet-action').hover();
      assert.equal(await page.locator('.settings-menu > .quiet-action').evaluate(el => getComputedStyle(el).transform), 'none');
      await page.mouse.move(1, 1);
      await page.waitForFunction(expected => {
        const css = selector => getComputedStyle(document.querySelector(selector));
        return css('.settings-menu > .quiet-action').color !== expected.accent
          && css('.file-row.selected').backgroundColor !== 'rgba(0, 0, 0, 0)';
      }, { accent: rgb(theme.colors.accent) });
      const visualRoles = await page.evaluate(() => {
        const style = selector => getComputedStyle(document.querySelector(selector));
        const md = style('.file-icon.md'), epub = style('.file-icon.epub');
        return {
          topbar: style('.topbar').backgroundColor,
          selectedFileBorder: style('.file-row.selected').borderTopWidth,
          selectedFileShadow: style('.file-row.selected').boxShadow,
          newNoteBackground: style('.folder-switcher .new-note-action').backgroundImage,
          newNoteColor: style('.folder-switcher .new-note-action').color,
          markdownIcon: { background: md.backgroundColor, color: md.color },
          epubIcon: { background: epub.backgroundColor, color: epub.color },
          headingDecoration: style('.cm-md-heading').textDecorationLine,
          quoteBackground: style('.cm-md-quote').backgroundColor,
          codeRadius: style('.cm-md-code-preview').borderTopLeftRadius,
        };
      });
      assert.equal(visualRoles.topbar, 'rgba(0, 0, 0, 0)');
      assert.equal(visualRoles.selectedFileBorder, '1px');
      assert.notEqual(visualRoles.selectedFileShadow, 'none');
      assert.notEqual(visualRoles.newNoteBackground, 'none');
      assert.equal(visualRoles.newNoteColor, 'rgb(255, 255, 255)');
      assert.equal(visualRoles.markdownIcon.color, rgb(theme.colors.accent));
      assert.deepEqual(visualRoles.epubIcon, { background: rgb(theme.colors['epub-icon-bg']), color: rgb(theme.colors['epub-icon-text']) });
      assert.equal(visualRoles.headingDecoration, 'none');
      assert.equal(visualRoles.quoteBackground, 'rgba(0, 0, 0, 0)');
      assert.equal(visualRoles.codeRadius, '6px');
    }
    const bounds = await page.locator('.settings-popover').boundingBox();
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width && bounds.y + bounds.height <= viewport.height, 'settings remain in view');
    if (custom.includes(name)) {
      await closeSettings(page);
      await page.locator('.cm-scroller').evaluate(element => { element.scrollTop = 0; });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      await screenshot(page, name + '-editor');
      if (custom.includes(name)) {
        await resizeWindow(page, 960, 640);
        await screenshot(page, name + '-editor-narrow');
        await resizeWindow(page, 1280, 900);
      }
    }
    await closeSettings(page);
    if (liquid) {
      await page.locator('.folder-switcher-trigger').click();
      const folderPopover = page.locator('.folder-switcher-popover[aria-hidden="false"]');
      await folderPopover.waitFor();
      await page.waitForFunction(() => {
        const pill = document.querySelector('.folder-switcher-popover .ws-pop-active-pill');
        return !!pill && !pill.hidden && pill.getBoundingClientRect().height > 0;
      });
      await page.keyboard.press('Escape');
      await page.locator('.folder-switcher-popover').waitFor({ state: 'detached' });
    } else {
      await assertGlyphActions(page, page.locator('.note-controls-slot .workspace-icon-action'));
    }
    await page.locator('.file-row').filter({ hasText: 'theme.md' }).click({ button: 'right' });
    const menu = page.getByRole('menu'); await menu.waitFor();
    const menuStyle = await menu.evaluate(element => ({ bg: getComputedStyle(element).backgroundColor, blur: getComputedStyle(element).backdropFilter }));
    if (!liquid) assert.equal(menuStyle.bg, rgb(theme.colors.surface));
    assert.equal(await menu.getByRole('menuitem').first().evaluate(element => getComputedStyle(element).color), rgb(theme.colors.text));
    if (classicThemes.includes(name)) {
      assert.equal(await menu.evaluate(element => getComputedStyle(element).borderTopLeftRadius), '9px');
    }
    if (custom.includes(name)) {
      await screenshot(page, name + '-menu');
      if (name === 'constructivist-dark') {
        // Force a fresh pointer entry after screenshots/native window resizing;
        // hovering the same coordinates can retain a stale Chromium hover path.
        await page.bringToFront(); await page.mouse.move(1, 1);
        const item = menu.getByRole('menuitem').first(); await item.hover();
        await page.waitForFunction(({ color, bg }) => {
          const css = getComputedStyle(document.querySelector('[role="menuitem"]'));
          return css.color === color && css.backgroundColor === bg;
        }, { color: rgb(theme.colors['hover-text']), bg: rgb(theme.colors.hover) });
        assert.notEqual(await item.evaluate(el => getComputedStyle(el).boxShadow), 'none', 'night hover has an explicit marker');
      }
    }
    await page.keyboard.press('Escape'); await page.locator('.file-context-menu').waitFor({ state: 'detached' });
  }
  await editor.click(); await page.keyboard.press('Control+z');
  assert.doesNotMatch(await editor.innerText(), /THEME-UNDO/, 'theme changes retain undo history');
  assert.equal(await waitForFile(notePath, text => text === original), original);
  const beforeStat = await fs.stat(notePath);
  await noteUI(page, 'primary').locator('[aria-label="切换到预览"]').click();
  const preview = page.locator('.note-pane[data-pane-id="primary"] .markdown-preview'); await preview.waitFor();
  for (const name of custom) {
    await chooseTheme(page, name); await closeSettings(page);
    assert.equal(await preview.evaluate(element => getComputedStyle(element).color), rgb(THEMES[name].colors.text));
    assert.equal(await preview.locator('h1').evaluate(element => getComputedStyle(element).color), rgb(THEMES[name].colors.heading));
    assert.equal(await preview.locator('a').evaluate(element => getComputedStyle(element).color), rgb(THEMES[name].colors.link));
    assert.equal(await preview.locator('mark').evaluate(element => getComputedStyle(element).color), rgb(THEMES[name].colors['mark-text']));
    if (custom.includes(name)) await screenshot(page, name + '-preview');
  }

  await page.locator('.file-row').filter({ hasText: 'theme.pdf' }).click();
  await page.waitForFunction(() => document.querySelector('[data-pdf-page="1"] canvas')?.width > 0);
  const pageNumber = page.getByRole('textbox', { name: '当前页码' });
  await pageNumber.fill('2'); await pageNumber.press('Enter');
  await page.waitForFunction(() => {
    const canvas = document.querySelector('[data-pdf-page="2"] canvas');
    return canvas?.width > 0 && canvas.getContext('2d').getImageData(0, 0, 1, 1).data[3] === 255
      && document.querySelector('[aria-label="当前页码"]')?.value === '2';
  });
  await page.evaluate(() => { window.__themePdfCanvas = document.querySelector('[data-pdf-page="2"] canvas'); });
  const beforePdf = await page.evaluate(() => {
    const canvas = window.__themePdfCanvas;
    return { width: canvas.width, height: canvas.height, paper: [...canvas.getContext('2d').getImageData(0, 0, 1, 1).data] };
  });
  for (const name of custom) {
    const liquid = isLiquidGlassTheme(name);
    await chooseTheme(page, name); await closeSettings(page);
    assert.equal(await pageNumber.inputValue(), '2');
    assert.equal(await page.evaluate(() => window.__themePdfCanvas === document.querySelector('[data-pdf-page="2"] canvas')), true);
    const pdf = await page.evaluate(() => {
      const canvas = window.__themePdfCanvas;
      return { width: canvas.width, height: canvas.height, paper: [...canvas.getContext('2d').getImageData(0, 0, 1, 1).data] };
    });
    assert.equal(pdf.width, beforePdf.width); assert.equal(pdf.height, beforePdf.height);
    assert.deepEqual(pdf.paper, themePaperDark(name) ? [0, 0, 0, 255] : [255, 255, 255, 255]);
    assert.equal(await page.locator('[data-pdf-page="2"] .canvas-holder').evaluate(element => getComputedStyle(element).backgroundColor), themePaperDark(name) ? 'rgb(27, 28, 32)' : 'rgb(255, 255, 255)');
    assert.equal(await page.locator('.pdf-navigation').evaluate(bar => bar.getBoundingClientRect().height), 44);
    if (liquid) {
      const pdfEdge = await page.evaluate(() => {
        const pane = getComputedStyle(document.querySelector('.pdf-pane'));
        const topBar = getComputedStyle(document.querySelector('.pdf-top-bar'));
        const spacer = document.querySelector('.pdf-top-bar .toolbar-spacer');
        return {
          paneRadius: pane.borderTopLeftRadius,
          paneBorder: pane.borderTopWidth,
          paneShadow: pane.boxShadow,
          topBarBg: topBar.backgroundColor,
          spacerBg: spacer ? getComputedStyle(spacer).backgroundColor : null,
          spacerWidth: spacer ? spacer.getBoundingClientRect().width : 0,
        };
      });
      assert.equal(pdfEdge.paneRadius, '0px', name + ' removes .pdf-pane rounded frame');
      assert.equal(pdfEdge.paneBorder, '0px', name + ' removes .pdf-pane border');
      assert.equal(pdfEdge.paneShadow, 'none', name + ' removes .pdf-pane shadow');
      assert.equal(pdfEdge.topBarBg, 'rgba(0, 0, 0, 0)', name + ' keeps .pdf-top-bar transparent');
      assert.equal(pdfEdge.spacerBg, 'rgba(0, 0, 0, 0)', name + ' keeps PDF topbar middle gap transparent');
      assert.ok(pdfEdge.spacerWidth > 0, name + ' keeps PDF middle gap width > 0');
    } else {
      await assertGlyphActions(page, page.locator('.pdf-page-navigation button, .zoom-control button, .pdf-top-actions button'));
    }
    await screenshot(page, name + '-pdf');
    await resizeWindow(page, 960, 640);
    await screenshot(page, name + '-pdf-narrow');
    await resizeWindow(page, 1280, 900);
  }
  await resizeWindow(page, 960, 640);
  await screenshot(page, 'constructivist-dark-pdf-narrow');
  assert.equal(await pageNumber.inputValue(), '2', 'restyling and narrow layout keep the selected PDF page');
  await resizeWindow(page, 1280, 900);

  await page.locator('.file-row').filter({ hasText: 'theme.epub' }).click();
  await page.getByRole('button', { name: '展开 EPUB 大纲', exact: true }).click();
  const toc = page.getByRole('complementary', { name: 'EPUB 大纲', exact: true });
  await toc.getByRole('button', { name: '第二章', exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.epub-viewer iframe')].some(frame => frame.contentDocument?.body?.textContent?.includes('第二章 阅读与主题')));
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    window.__themeFrame = [...document.querySelectorAll('.epub-viewer iframe')].find(frame => frame.contentDocument?.body?.textContent?.includes('第二章 阅读与主题'));
    window.__themeBookDocument = window.__themeFrame.contentDocument;
  });
  const beforeEpub = await page.evaluate(() => ({ chapter: document.querySelector('.epub-pane').dataset.currentChapter,
    font: window.__themeFrame.contentWindow.getComputedStyle(window.__themeBookDocument.body).fontFamily, text: window.__themeBookDocument.body.textContent }));
  const epubViewerSizes = {};
  for (const name of custom) {
    const liquid = isLiquidGlassTheme(name);
    await chooseTheme(page, name); await closeSettings(page);
    await page.waitForFunction(color => {
      const frame = window.__themeFrame;
      return frame.contentWindow.getComputedStyle(frame.contentDocument.body).backgroundColor === color;
    }, rgb(THEMES[name].colors.surface));
    epubViewerSizes[name] = await page.locator('.epub-viewer').evaluate(el => ({ width: el.clientWidth, height: el.clientHeight }));
    const book = await page.evaluate(() => {
      const doc = window.__themeFrame.contentDocument, css = element => window.__themeFrame.contentWindow.getComputedStyle(element);
      return { chapter: document.querySelector('.epub-pane').dataset.currentChapter, font: css(doc.body).fontFamily, text: doc.body.textContent,
        sameDocument: doc === window.__themeBookDocument, background: css(doc.body).backgroundColor, color: css(doc.querySelector('p')).color,
        span: css(doc.querySelector('p span')).color, heading: css(doc.querySelector('h1')).color, link: css(doc.querySelector('a')).color,
        styleCount: doc.querySelectorAll('#zuoren-notes-epub-theme').length };
    });
    assert.deepEqual(book, { ...beforeEpub, sameDocument: true, background: rgb(THEMES[name].colors.surface), color: rgb(THEMES[name].colors.text),
      span: rgb(THEMES[name].colors.text), heading: rgb(THEMES[name].colors.heading), link: rgb(THEMES[name].colors.link), styleCount: 1 }, name);
    assert.equal(await page.frameLocator('.epub-viewer iframe').first().locator('h1').evaluate(async heading => {
      await document.fonts.ready;
      const family = getComputedStyle(heading).fontFamily;
      return family === getComputedStyle(parent.document.querySelector('.markdown-preview h1')).fontFamily
        && [...document.fonts].some(font => font.family === 'Zhaoye Heading' && font.status === 'loaded');
    }), true, 'EPUB headings load the same bundled serif as Markdown, without changing the body font');
    const chrome = await page.locator('.epub-viewer').evaluate(viewer => ({ shadow: getComputedStyle(viewer).boxShadow,
      radius: getComputedStyle(viewer).borderTopLeftRadius, toolbar: document.querySelector('.epub-navigation').getBoundingClientRect().height }));
    assert.deepEqual(chrome, { shadow: 'none', radius: '0px', toolbar: 38 });
    if (liquid) {
      const epubEdge = await page.evaluate(() => {
        const pane = getComputedStyle(document.querySelector('.epub-pane'));
        const shell = getComputedStyle(document.querySelector('.epub-reader-shell'));
        const nav = getComputedStyle(document.querySelector('.epub-navigation'));
        const spacer = document.querySelector('.epub-header-spacer');
        return {
          paneRadius: pane.borderTopLeftRadius,
          paneBorder: pane.borderTopWidth,
          paneShadow: pane.boxShadow,
          shellRadius: shell.borderTopLeftRadius,
          shellBorder: shell.borderTopWidth,
          navBg: nav.backgroundColor,
          spacerBg: spacer ? getComputedStyle(spacer).backgroundColor : null,
          spacerWidth: spacer ? spacer.getBoundingClientRect().width : 0,
        };
      });
      assert.equal(epubEdge.paneRadius, '0px', name + ' removes .epub-pane rounded frame');
      assert.equal(epubEdge.paneBorder, '0px', name + ' removes .epub-pane border');
      assert.equal(epubEdge.paneShadow, 'none', name + ' removes .epub-pane shadow');
      assert.equal(epubEdge.shellRadius, '0px', name + ' removes .epub-reader-shell rounded frame');
      assert.equal(epubEdge.shellBorder, '0px', name + ' removes .epub-reader-shell border');
      assert.equal(epubEdge.navBg, 'rgba(0, 0, 0, 0)', name + ' keeps .epub-navigation transparent');
      assert.equal(epubEdge.spacerBg, 'rgba(0, 0, 0, 0)', name + ' keeps EPUB middle gap transparent');
      assert.ok(epubEdge.spacerWidth > 0, name + ' keeps EPUB middle gap width > 0');
    } else {
      assert.equal(await page.locator('.epub-reader-shell').evaluate(shell => {
        const css = getComputedStyle(shell), viewer = shell.querySelector('.epub-viewer'), inner = getComputedStyle(viewer);
        return css.padding === '0px' && css.backgroundColor === inner.backgroundColor && inner.borderTopWidth === '0px';
      }), true, 'EPUB reads on one surface without a gray mat or page frame');
      await assertGlyphActions(page, page.locator('.epub-header-actions button'));
    }
    if (custom.includes(name)) await screenshot(page, name + '-epub');

  }
  assert.deepEqual(epubViewerSizes['liquid-glass-light'], epubViewerSizes.constructivist, 'liquid-glass-light preserves exact .epub-viewer dimensions');
  assert.deepEqual(epubViewerSizes['liquid-glass-dark'], epubViewerSizes.constructivist, 'liquid-glass-dark preserves exact .epub-viewer dimensions');
  await resizeWindow(page, 960, 640);
  for (const name of custom) {
    await chooseTheme(page, name); await closeSettings(page);
    await screenshot(page, name + '-epub-narrow');
  }
  await resizeWindow(page, 1280, 900);
  assert.equal(await fs.readFile(notePath, 'utf8'), original);
  assert.equal((await fs.stat(notePath)).mtimeMs, beforeStat.mtimeMs, 'appearance changes do not rewrite notes');

  await chooseTheme(page, 'constructivist');
  await closeSettings(page);
  await toc.getByRole('button', { name: '第一章', exact: true }).click();
  await page.waitForFunction(color => [...document.querySelectorAll('.epub-viewer iframe')].some(frame => {
    const doc = frame.contentDocument;
    return doc?.body?.textContent?.includes('第一章 阅读与主题')
      && frame.contentWindow.getComputedStyle(doc.body).backgroundColor === color
      && frame.contentWindow.getComputedStyle(doc.querySelector('h1')).color === 'rgb(29, 29, 31)';
  }), rgb(THEMES.constructivist.colors.surface));
  await resizeWindow(page, 960, 640);
  await openSettings(page);
  const compactSettings = await page.locator('.settings-popover').boundingBox();
  const compactViewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  assert.ok(compactSettings.x >= 0 && compactSettings.x + compactSettings.width <= compactViewport.width
    && compactSettings.y + compactSettings.height <= compactViewport.height, 'all theme choices fit at the minimum window size');
  await page.emulateMedia({ colorScheme: 'dark' });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'constructivist', 'explicit palette ignores system changes');
  assert.equal(await page.getByRole('button', { name: '跟随系统', exact: true }).count(), 1);
  assert.equal(await page.locator('.theme-options button').count(), 5);
  await page.emulateMedia({ colorScheme: 'light' });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'constructivist');
  await page.getByRole('button', { name: '跟随系统', exact: true }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('zhaoye-theme')), 'system');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'constructivist-dark');
  assert.equal(await page.getByRole('button', { name: '跟随系统', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.reload(); await page.locator('.topbar').waitFor(); await openSettings(page);
  assert.equal(await page.evaluate(() => localStorage.getItem('zhaoye-theme')), 'system', 'system remains a preference across restart');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'constructivist');
  await chooseTheme(page, 'liquid-glass-light');
  await page.getByRole('button', { name: '跟随系统', exact: true }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('zhaoye-theme')), 'liquid-glass-system');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'liquid-glass-dark');
  assert.equal(await page.getByRole('button', { name: '跟随系统', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.reload(); await page.locator('.topbar').waitFor(); await openSettings(page);
  assert.equal(await page.evaluate(() => localStorage.getItem('zhaoye-theme')), 'liquid-glass-system', 'liquid-glass-system remains across restart');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'liquid-glass-light');

  const tileBoxes = await page.locator('.theme-options button').evaluateAll(buttons => buttons.map(button => {
    const rect = button.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }));
  assert.equal(tileBoxes.length, 5);
  assert.ok(Math.max(...tileBoxes.map(b => b.width)) - Math.min(...tileBoxes.map(b => b.width)) <= 2, 'all 5 theme cards share equal width');
  assert.ok(Math.max(...tileBoxes.map(b => b.height)) - Math.min(...tileBoxes.map(b => b.height)) <= 2, 'all 5 theme cards share equal height');

  await page.locator('.settings-system-pair').waitFor();
  const lightGroup = page.getByRole('radiogroup', { name: '日间模式主题' });
  const darkGroup = page.getByRole('radiogroup', { name: '夜间模式主题' });
  assert.equal(await lightGroup.getByRole('radio').count(), 3);
  assert.equal(await darkGroup.getByRole('radio').count(), 2);
  const pairBoxes = await page.locator('.system-pair-options button').evaluateAll(buttons => buttons.map(button => {
    const rect = button.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }));
  assert.equal(pairBoxes.length, 5);
  assert.ok(Math.max(...pairBoxes.map(b => b.width)) - Math.min(...pairBoxes.map(b => b.width)) <= 2, 'day/night theme pills share equal width');
  assert.ok(Math.max(...pairBoxes.map(b => b.height)) - Math.min(...pairBoxes.map(b => b.height)) <= 2, 'day/night theme pills share equal height');
  await lightGroup.getByRole('radio', { name: '温润宣纸', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'constructivist-paper');
  await darkGroup.getByRole('radio', { name: '液态玻璃·暗', exact: true }).click();
  const expandedSettingsDay = await page.locator('.settings-popover').boundingBox();
  assert.ok(expandedSettingsDay.x >= 0 && expandedSettingsDay.y >= 0 && expandedSettingsDay.y + expandedSettingsDay.height <= compactViewport.height, 'expanded Day/Night selector fits in 960x640');
  await screenshot(page, 'settings-system-day-paper');

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'liquid-glass-dark');
  const expandedSettingsNight = await page.locator('.settings-popover').boundingBox();
  assert.ok(expandedSettingsNight.x >= 0 && expandedSettingsNight.y >= 0 && expandedSettingsNight.y + expandedSettingsNight.height <= compactViewport.height, 'expanded Liquid Glass Day/Night selector fits in 960x640');
  await screenshot(page, 'settings-system-night-liquid-dark');

  await page.reload(); await page.locator('.topbar').waitFor(); await openSettings(page);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'liquid-glass-dark', 'custom night theme persists across restart');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'constructivist-paper');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'constructivist-paper', 'custom day theme persists across restart');
  await page.evaluate(() => {
    localStorage.removeItem('zhaoye-theme-system-light');
    localStorage.removeItem('zhaoye-theme-system-dark');
  });

  for (const name of custom) {
    await chooseTheme(page, name); await closeSettings(page);
    await page.reload(); await page.locator('.topbar').waitFor(); await openSettings(page);
    assert.equal(await page.getByRole('button', { name: labels[name], exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), name);
  }
  await stopApplication(); page = await launchApplication(); await openSettings(page);
  assert.equal(await page.getByRole('button', { name: labels[custom.at(-1)], exact: true }).getAttribute('aria-pressed'), 'true', 'cold start restores theme');
  await page.evaluate(() => localStorage.setItem('zhaoye-theme', 'invalid-theme'));
  await page.emulateMedia({ colorScheme: 'light' }); await page.reload(); await page.locator('.topbar').waitFor(); await openSettings(page);
  assert.equal(await page.getByRole('button', { name: '极简纯白', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'constructivist');

  for (const [saved, scheme, expected] of [
    ['light', 'dark', 'constructivist'], ['blue-white', 'dark', 'constructivist'], ['red-white', 'dark', 'constructivist'],
    ['dark', 'light', 'constructivist-dark'], ['red-black', 'light', 'constructivist-dark'],
    ['system', 'dark', 'constructivist-dark'], ['system', 'light', 'constructivist'],
    ['constructivist-paper', 'dark', 'constructivist-paper'],
    ['constructivist-glass-ice', 'dark', 'constructivist'],
    ['constructivist-glass-warm', 'dark', 'constructivist'],
  ]) {
    await page.evaluate(value => localStorage.setItem('zhaoye-theme', value), saved);
    await page.emulateMedia({ colorScheme: scheme }); await page.reload(); await page.locator('.topbar').waitFor();
    await page.waitForFunction(({ name, saved }) => document.documentElement.dataset.theme === name && localStorage.getItem('zhaoye-theme') === (saved === 'system' ? 'system' : name), { name: expected, saved });
    await page.emulateMedia({ colorScheme: scheme === 'dark' ? 'light' : 'dark' });
    const switched = saved === 'system' ? (scheme === 'dark' ? 'constructivist' : 'constructivist-dark') : expected;
    await page.waitForFunction(name => document.documentElement.dataset.theme === name, switched);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), switched, saved + ' respects the preference');
  }
  await chooseTheme(page, 'constructivist');
  const storageErrors = []; page.on('pageerror', error => storageErrors.push(error.message));
  await page.evaluate(() => {
    window.__themeSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'zhaoye-theme') throw new DOMException('test theme write fault', 'QuotaExceededError');
      return window.__themeSetItem.call(this, key, value);
    };
  });
  await page.getByRole('button', { name: '深墨夜读', exact: true }).click();
  await page.getByText('主题已更改，但无法保存；下次启动时可能恢复原设置。', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'constructivist-dark');
  await page.evaluate(() => { Storage.prototype.setItem = window.__themeSetItem; });
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function(key) {
      if (key === 'zhaoye-theme') throw new DOMException('test theme read fault', 'SecurityError');
      return get.call(this, key);
    };
  });
  await page.reload(); await page.locator('.topbar').waitFor(); await openSettings(page);
  assert.equal(await page.getByRole('button', { name: '极简纯白', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, []); assert.deepEqual(storageErrors, []);
});
