const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const { _electron } = require('./electronHarness.cjs');
const { createSmokeWorkspace, cleanupSmokeWorkspace } = require('./smokeWorkspace.cjs');
const { waitForFile } = require('./waitForFile.cjs');
const { noteUI } = require('./noteUi.cjs');
const root = path.resolve(__dirname, '..');
const source = 'cursor\n\n> ```js\n> first\n>\n>   第二行😀\n> ```\n\n> | A | B |\n> | :--- | ---: |\n> | **加粗** | target😀 |\n\n> outer *explicit emphasis*\n> > inner\n> > > deepest\n\n#### Heading four\n\n##### Heading five\n\n###### Heading six\n\n## **Outline** `code` &amp; ##\n\n\\*literal\\* &amp; &#x1F600;\n\ncontrol A&#10;B\n\n```text\n\\*literal\\* &amp;\n```\n';

test('nested Markdown presentation maps clicks to source and preserves paste, outline, undo and saved content', { timeout: 90000 }, async t => {
  const workspace = await createSmokeWorkspace('markdown-presentation'); let app;
  const errors = [];
  try {
    await fs.mkdir(workspace.fixture, { recursive: true });
    const note = path.join(workspace.fixture, 'structure.md'), pasteNote = path.join(workspace.fixture, 'paste.md'), outlineNote = path.join(workspace.fixture, 'outline.md'), guidesNote = path.join(workspace.fixture, 'guides.md'), prefixesNote = path.join(workspace.fixture, 'prefixes.md');
    const guidesSource = 'cursor\n\n  - Parent\n    Continued ' + 'wrapped words '.repeat(18) + '\n\n    Second paragraph\n    - Child\n      Child continuation\n      - Grandchild\n        Deep continuation\n  - Sibling\n\n> - Quoted parent\n>   - Quoted child\n>     Quoted continuation\n\n  - Block parent\n\n    ```text\n    literal code\n    ```\n\n    | A | B |\n    | --- | --- |\n    | x | y |\n\n  Ordinary prose\n';
    const spacer = 'This paragraph keeps the headings on separate screens.\n\n'.repeat(34);
    const outlineSource = '<h2 data-zuoren-heading="fake:2">HTML heading</h2>\n\n## <span id="first-md"></span>Same heading\n\n' + spacer + '<h2>Another HTML heading</h2>\n\n<span id="second-md"></span>Same heading\n---\n\n' + spacer + '> ## Quoted heading\n\n' + spacer + '~~~md\n## Code only\n~~~\n';
    const pasteBase = '# Paste base\n';
    const prefixesSource = '# \n\n- bullet body\n\n12. ordered body\n';
    await fs.writeFile(note, source); await fs.writeFile(pasteNote, pasteBase);
    await fs.writeFile(outlineNote, outlineSource);
    await fs.writeFile(guidesNote, guidesSource);
    await fs.writeFile(prefixesNote, prefixesSource);
    const packaged = process.env.ZHAOYE_SMOKE_EXECUTABLE || process.env.ZHAOYE_EXE;
    const launch = async file => {
      app = await _electron.launch({ executablePath: packaged || path.join(root, 'node_modules/electron/dist/electron.exe'),
        args: packaged ? [file] : [root, file], env: { ...process.env, ZHAOYE_TEST_USER_DATA: workspace.userData } });
      assert.equal(await app.evaluate(({ app }) => app.getVersion()), require('../package.json').version);
      const page = await app.firstWindow(); page.setDefaultTimeout(12000);
      page.on('pageerror', error => errors.push(error.message));
      return page;
    };
    let page = await launch(workspace.fixture);
    const row = name => page.locator('.file-row').filter({ has: page.getByText(name, { exact: true }) });
    await row('structure.md').dblclick();
    let pane = noteUI(page, 'primary'), content = pane.locator('.cm-content'); await content.waitFor();
    const quotedCode = () => pane.locator('.cm-md-block-wrapper[data-quote-depth="1"] .cm-md-code-preview code');
    const table = () => pane.locator('.cm-md-table table');
    const sourceText = async () => {
      await content.focus(); await page.keyboard.press('Control+a');
      const value = await content.evaluate(el => { const data = new DataTransfer(); el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })); return data.getData('text/markdown'); });
      await page.keyboard.press('Control+Home'); return value;
    };
    const point = (locator, needle) => locator.evaluate((el, needle) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node;
      while (node = walker.nextNode()) {
        const offset = node.textContent.indexOf(needle); if (offset < 0) continue;
        const range = document.createRange(); range.setStart(node, offset); range.setEnd(node, offset + 1);
        const rect = range.getBoundingClientRect(); return { x: rect.left + Math.min(1, rect.width / 10), y: rect.top + rect.height / 2 };
      }
      throw Error('Pointer text not found: ' + needle);
    }, needle);
    const toPreview = async () => { await pane.getByRole('button', { name: '切换到预览', exact: true }).click(); await pane.locator('.markdown-preview:not(.preview-loading)').waitFor(); };
    const toEdit = async () => { await pane.getByRole('button', { name: '切换到源码编辑', exact: true }).click(); await content.waitFor(); };

    await t.test('inactive code/table retain all content, while quote depths and literal display follow their source context', async () => {
      assert.equal(await quotedCode().textContent(), 'first\n\n  第二行😀');
      assert.equal(await table().count(), 1);
      assert.equal(await table().locator('td').first().innerText(), '加粗');
      assert.match(await table().locator('td').last().evaluate(el => getComputedStyle(el).textAlign), /(?:^|-)right$/);
      const depths = await content.locator('.cm-md-quote').evaluateAll(lines => lines.filter(line => /outer|inner|deepest/.test(line.textContent)).map(line => ({ depth: Number(line.dataset.quoteDepth), padding: parseFloat(getComputedStyle(line).paddingLeft) })));
      assert.deepEqual(depths.map(line => line.depth), [1, 2, 3]);
      assert.ok(depths[2].padding > depths[1].padding && depths[1].padding > depths[0].padding);
      assert.equal(await content.locator('.cm-md-code-preview code').filter({ hasText: '&amp;' }).textContent(), '\\*literal\\* &amp;', 'code is never entity-decoded or reformatted');
      assert.ok((await content.innerText()).includes('*literal* & 😀'), 'inactive prose decodes escapes and entities');
      const quotedLine = content.locator('.cm-md-quote').filter({ hasText: 'explicit emphasis' });
      const fontStyle = locator => locator.evaluate(element => getComputedStyle(element).fontStyle);
      assert.equal(await fontStyle(quotedLine), 'normal');
      assert.equal(await fontStyle(quotedLine.locator('.cm-md-emphasis')), 'italic');
      await toPreview();
      const quotedParagraph = pane.locator('.markdown-preview blockquote p').filter({ hasText: 'explicit emphasis' });
      assert.equal(await fontStyle(quotedParagraph), 'normal');
      assert.equal(await fontStyle(quotedParagraph.locator('em')), 'italic');
      await toEdit();
      const control = await content.locator('.cm-line').filter({ hasText: 'control A' }).evaluate(el => ({ height: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight) }));
      assert.ok(control.height < control.line * 1.5, 'decoded newline entities do not introduce untracked CodeMirror line breaks');
      assert.equal(await content.locator('.cm-line.cm-md-quote').filter({ hasText: /^\s*$/ }).count(), 0, 'rendered blocks do not leave an orphan quote line');
      assert.equal(await sourceText(), source);
    });

    await t.test('real second-line code clicks and formatted table-cell clicks edit the correct original UTF-16 position', async () => {
      for (let cycle = 0; cycle < 2; cycle++) for (const [target, needle, offset] of [[quotedCode(), '二', source.indexOf('第二行') + 1], [table().locator('td').first().locator('strong'), '粗', source.indexOf('加粗') + 1]]) {
        await target.scrollIntoViewIfNeeded(); const at = await point(target, needle);
        await page.mouse.click(at.x, at.y); await page.keyboard.insertText('X');
        const expected = source.slice(0, offset) + 'X' + source.slice(offset);
        await waitForFile(note, value => value === expected);
        await content.focus();
        assert.equal(await content.evaluate(el => el === document.activeElement), true, 'undo is sent to this exact note editor');
        await page.keyboard.press('Control+z'); await waitForFile(note, value => value === source);
        await content.focus(); await page.keyboard.press('Control+Home');
      }
      assert.equal(await sourceText(), source);
      for (const target of [quotedCode(), table().locator('td').first()]) {
        await target.scrollIntoViewIfNeeded(); const box = await target.boundingBox();
        await page.mouse.move(box.x + 3, box.y + 8); await page.mouse.down(); await page.mouse.move(box.x + Math.min(65, box.width - 3), box.y + 8, { steps: 5 }); await page.mouse.up();
        assert.equal(await pane.getByRole('toolbar', { name: '选中文本格式' }).count(), 0, 'dragging a rendered block does not select its entire Markdown source');
      }
      const entity = content.locator('.cm-md-literal').filter({ hasText: /^&$/ }).last();
      await entity.scrollIntoViewIfNeeded(); await entity.click();
      assert.equal(await page.evaluate(() => window.getSelection()?.isCollapsed), true, 'a decoded entity click places a caret rather than selecting its paragraph');
      await page.keyboard.insertText('Z');
      const inserted = await waitForFile(note, text => text.length === source.length + 1 && text.replace('Z', '') === source);
      const entityPosition = source.indexOf('&amp;', source.indexOf('\\*literal\\*'));
      assert.ok([entityPosition, entityPosition + 5].includes(inserted.indexOf('Z')), 'the caret maps to a source entity boundary');
      await content.focus(); await page.keyboard.press('Control+z');
      assert.equal(await sourceText(), source, 'entering decoded prose never rewrites its escape/entity syntax');
    });

    await t.test('heading metrics and outline labels agree across modes and remain usable in a narrow dark window', async () => {
      const metrics = () => content.locator('.cm-md-heading').evaluateAll(headings => headings.filter(el => /Heading (four|five|six)/.test(el.textContent)).map(el => ({ text: el.textContent.trim(), size: getComputedStyle(el).fontSize, weight: getComputedStyle(el).fontWeight, line: getComputedStyle(el).lineHeight })));
      const edit = await metrics();
      await pane.getByRole('button', { name: '展开大纲', exact: true }).click();
      const outline = pane.getByRole('complementary', { name: 'Markdown 大纲', exact: true });
      await outline.getByRole('button', { name: /Outline code &/ }).waitFor();
      const labels = await outline.locator('button > span').allTextContents();
      assert.ok(labels.includes('Outline code &')); assert.equal(labels.some(text => /\*\*|##|&amp;/.test(text)), false);
      await toPreview();
      const read = await pane.locator('.markdown-preview :is(h4,h5,h6)').evaluateAll(headings => headings.map(el => ({ text: el.textContent.trim(), size: getComputedStyle(el).fontSize, weight: getComputedStyle(el).fontWeight, line: getComputedStyle(el).lineHeight })));
      assert.deepEqual(read, edit);
      assert.deepEqual(await outline.locator('button > span').allTextContents(), labels);
      await outline.getByRole('button', { name: /Outline code &/ }).click();
      await toEdit();
      await pane.getByRole('button', { name: '收起大纲', exact: true }).click();
      await content.focus(); await page.keyboard.press('Control+Home');
      const screenshots = process.env.ZUOREN_SCREENSHOT_OUTPUT;
      if (screenshots) { await fs.mkdir(screenshots, { recursive: true }); await page.screenshot({ path: path.join(screenshots, 'nested-markdown-light.png') }); }
      await page.getByRole('button', { name: '设置', exact: true }).click(); await page.getByRole('button', { name: '深墨夜读', exact: true }).click(); await page.keyboard.press('Escape');
      const size = await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setSize(Math.max(900, window.getMinimumSize()[0]), 760); return window.getContentSize(); });
      try {
        await page.waitForFunction(([width, height]) => window.innerWidth === width && window.innerHeight === height, size);
      } catch (error) {
        const renderer = await page.evaluate(() => {
          const rect = element => {
            if (!element) return null;
            const box = element.getBoundingClientRect();
            return { x: box.x, y: box.y, width: box.width, height: box.height };
          };
          return { innerWidth, innerHeight, outerWidth, outerHeight, devicePixelRatio,
            documentElement: rect(document.documentElement), app: rect(document.querySelector('.app')) };
        }).catch(diagnosticError => ({ diagnosticError: String(diagnosticError) }));
        const native = await app.evaluate(({ BrowserWindow }) => {
          const window = BrowserWindow.getAllWindows()[0];
          return window ? { size: window.getSize(), contentSize: window.getContentSize(), bounds: window.getBounds(),
            maximized: window.isMaximized(), fullScreen: window.isFullScreen() } : null;
        }).catch(diagnosticError => ({ diagnosticError: String(diagnosticError) }));
        if (error && typeof error === 'object' && 'message' in error) error.message += `\nWindow size diagnostics: ${JSON.stringify({ expectedContentSize: size, renderer, native })}`;
        throw error;
      }
      await quotedCode().waitFor(); assert.equal(await quotedCode().textContent(), 'first\n\n  第二行😀');
      assert.equal(await table().count(), 1);
      if (screenshots) await page.locator('.app').screenshot({ path: path.join(screenshots, 'nested-markdown-dark-narrow.png') });
      assert.equal(await sourceText(), source);
    });

    await t.test('HTML ordered-list paste retains nested tasks, quotes/code, zero and multi-digit numbering; one undo restores the note', async () => {
      await row('paste.md').dblclick(); await content.waitFor();
      for (const start of [0, 1, 9, 10]) {
        const html = '<ol start="' + start + '"><li><p>parent</p><ul><li><input type="checkbox" checked>nested task</li></ul></li><li><p>next</p><pre><code>a\n\nb</code></pre><blockquote><p>quoted</p></blockquote></li></ol>';
        await content.focus(); await page.keyboard.press('Control+a');
        await content.evaluate((el, html) => { const data = new DataTransfer(); data.setData('text/html', html); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); }, html);
        await toPreview();
        const list = pane.locator('.markdown-preview > ol'); await list.waitFor();
        assert.equal(await list.locator(':scope > li').count(), 2);
        assert.equal(Number(await list.getAttribute('start') ?? 1), start);
        assert.equal(await list.locator(':scope > li > ul input[type="checkbox"]').count(), 1);
        assert.equal(await list.locator(':scope > li:nth-child(2) pre code').textContent(), 'a\n\nb\n');
        assert.equal(await list.locator(':scope > li:nth-child(2) blockquote').count(), 1);
        await toEdit(); await content.focus(); await page.keyboard.press('Control+z');
        await waitForFile(pasteNote, text => text === pasteBase);
        assert.equal(await sourceText(), pasteBase, 'the entire rich paste is one undo transaction');
      }
    });
    await t.test('mixed HTML/Markdown outline jumps target source headings, including duplicate labels', async () => {
      await row('outline.md').dblclick(); await content.waitFor(); await toPreview();
      await pane.getByRole('button', { name: '展开大纲', exact: true }).click();
      const outline = pane.getByRole('complementary', { name: 'Markdown 大纲', exact: true });
      const entries = outline.locator('button:not(.outline-close)');
      await entries.nth(2).waitFor();
      assert.equal(await entries.count(), 3, 'raw HTML and code headings do not enter the source outline');
      const preview = pane.locator('.markdown-preview');
      await outline.evaluate(element => {
        element.addEventListener('transitionrun', event => {
          if (event.target.matches('.outline-location-marker') && event.propertyName === 'transform') element.dataset.testLocationMoved = 'true';
        });
      });
      await preview.evaluate(element => {
        window.__outlineScroll = [];
        for (const heading of element.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
          const original = heading.scrollIntoView;
          heading.scrollIntoView = function (options) { window.__outlineScroll.push({ id: this.querySelector('[id]')?.id, text: this.textContent }); original.call(this, options); };
        }
      });
      for (const [index, id] of ['first-md', 'second-md'].entries()) {
        await entries.nth(index).click();
        assert.equal(await page.evaluate(() => window.__outlineScroll.at(-1)?.id), id, 'outline clicks must not land on HTML or another same-named heading');
        await page.waitForFunction(i => document.querySelectorAll('.note-outline button:not(.outline-close)')[i]?.getAttribute('aria-current') === 'location', index);
      }
      if (await page.locator('.app').getAttribute('data-motion') === 'full') {
        await page.waitForFunction(() => document.querySelector('.note-outline')?.dataset.testLocationMoved === 'true');
      }
      await preview.evaluate(element => { element.scrollTop = element.scrollHeight; });
      await outline.locator('button[aria-current="location"]').filter({ hasText: 'Quoted heading' }).waitFor();
      await entries.nth(2).click();
      assert.equal(await page.evaluate(() => window.__outlineScroll.at(-1)?.text.trim()), 'Quoted heading');
      await toEdit(); await entries.nth(1).click();
      assert.ok((await content.locator('.cm-activeLine').innerText()).includes('second-md'), 'editing jumps to the same source heading');
      await entries.nth(1).and(outline.locator('[aria-current="location"]')).waitFor();
      await content.press('Control+End');
      await outline.locator('button[aria-current="location"]').filter({ hasText: 'Quoted heading' }).waitFor();
      await pane.locator('.cm-scroller').evaluate(element => { element.scrollTop = element.scrollHeight / 2; });
      await entries.nth(1).and(outline.locator('[aria-current="location"]')).waitFor();
      assert.equal(await sourceText(), outlineSource);
      assert.equal(await fs.readFile(outlineNote, 'utf8'), outlineSource, 'outline navigation never changes stored Markdown');
    });
    await t.test('structural list guides stay continuous, use one stroke per level and preserve source in both themes', async () => {
      await row('guides.md').dblclick(); await content.waitFor();
      await page.waitForFunction(() => !document.querySelector('.note-body')?.getAnimations().some(animation => animation.playState === 'running'));
      const line = text => content.locator('.cm-line').filter({ hasText: text });
      await line('Child continuation').click();
      for (const text of ['Parent', 'Continued', 'Second paragraph']) {
        const item = line(text).filter({ hasNotText: /Child|Block|Quoted/ });
        assert.equal(await item.getAttribute('data-list-guides'), '1');
      }
      assert.equal(await line('Child continuation').getAttribute('data-list-guides'), '1,3');
      assert.equal(await line('Child continuation').getAttribute('data-list-guide-active'), '3');
      assert.equal(await line('Deep continuation').getAttribute('data-list-guides'), '1,3,5');
      assert.equal(await line('Sibling').getAttribute('data-list-guide-active'), '');
      assert.equal(await line('Ordinary prose').getAttribute('data-list-guides'), null);
      assert.equal(await line('Quoted continuation').getAttribute('data-list-guides'), '1');
      assert.equal(await line('Quoted continuation').getAttribute('data-quote-depth'), '1');
      const parentMarker = await line('Parent').filter({ hasNotText: /Block|Quoted/ }).locator('.cm-md-list-marker').boundingBox();
      const childMarker = await line('Child').filter({ hasNotText: /continuation|Grandchild|Quoted/ }).locator('.cm-md-list-marker').boundingBox();
      assert.ok(childMarker.x > parentMarker.x, 'hanging indentation must not pull a nested bullet back to the parent column');
      const firstInk = locator => locator.evaluate(el => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node;
        while ((node = walker.nextNode())) if (node.textContent.trim() && !node.parentElement.closest('.cm-md-list-marker')) {
          const range = document.createRange(); range.setStart(node, node.textContent.search(/\S/)); range.setEnd(node, node.textContent.search(/\S/) + 1);
          return range.getBoundingClientRect().left;
        }
      });
      assert.ok(Math.abs(await firstInk(line('Parent').filter({ hasNotText: /Block|Quoted/ })) - await firstInk(line('Continued'))) < 1.5, 'bullet body and continuation share one left edge');
      assert.ok(Math.abs(await firstInk(line('Child').filter({ hasNotText: /continuation|Grandchild|Quoted/ })) - await firstInk(line('Child continuation'))) < 1.5, 'nested bullet body and continuation share one left edge');
      const bulletEnd = await line('Child').filter({ hasNotText: /continuation|Grandchild|Quoted/ }).locator('.cm-md-list-marker').evaluate(el => {
        const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect().right;
      });
      assert.ok(await firstInk(line('Child continuation')) > bulletEnd + .5, 'the compact bullet still leaves a visible gap before text');
      for (const block of ['.cm-md-code-preview', '.cm-md-table']) {
        assert.equal(await content.locator(block).evaluate(el => el.parentElement.dataset.listGuides), '1', 'a rendered block keeps its outer list guide');
      }
      const wrapped = await line('Continued').evaluate(el => ({ height: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight) }));
      assert.ok(wrapped.height > wrapped.line * 1.5, 'the fixture exercises a wrapped physical line');
      const clearance = await line('Continued').evaluate(el => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node;
        while ((node = walker.nextNode())) if (node.textContent.trim()) break;
        const range = document.createRange(); range.setStart(node, node.textContent.search(/\S/)); range.setEnd(node, node.textContent.length);
        const space = parseFloat(getComputedStyle(el.closest('.cm-editor')).getPropertyValue('--md-list-space-width'));
        return { space, guide: el.getBoundingClientRect().left + space, text: [...range.getClientRects()].map(rect => rect.left) };
      });
      assert.ok(clearance.space > 0 && clearance.text.every(left => left > clearance.guide + 1), 'the measured font-space gutter keeps every wrapped row clear of the guide');
      for (const theme of ['温润宣纸', '深墨夜读']) {
        await page.getByRole('button', { name: '设置', exact: true }).click();
        await page.getByRole('button', { name: theme, exact: true }).click(); await page.keyboard.press('Escape');
        await line('Child continuation').click();
        const paint = await line('Child continuation').evaluate(el => ({ image: getComputedStyle(el).backgroundImage, repeat: getComputedStyle(el).backgroundRepeat, sizes: getComputedStyle(el).backgroundSize.split(',').map(value => value.trim()) }));
        assert.notEqual(paint.image, 'none'); assert.ok(!paint.repeat.includes('repeat-x'), 'guides are explicit levels, never a repeating pattern per space');
        assert.deepEqual(paint.sizes, ['auto', 'auto', '0px 100%'], 'each list stroke has its own layer; the quote pattern is clipped away outside quotes');
        if (process.env.ZUOREN_SCREENSHOT_OUTPUT) {
          await content.focus(); await page.keyboard.press('Control+Home'); await line('Child continuation').click();
          await page.locator('.app').screenshot({ path: path.join(process.env.ZUOREN_SCREENSHOT_OUTPUT, theme === '深墨夜读' ? 'list-guides-dark.png' : 'list-guides-light.png') });
        }
      }
      await line('Deep continuation').click(); await page.keyboard.press('End'); await page.keyboard.insertText('Z');
      await waitForFile(guidesNote, text => text === guidesSource.replace('Deep continuation', 'Deep continuationZ'));
      await content.focus(); await page.keyboard.press('Control+z'); await waitForFile(guidesNote, text => text === guidesSource);
      await toPreview(); await pane.locator('.markdown-preview li').first().waitFor(); await toEdit();
      assert.equal(await sourceText(), guidesSource, 'guides never rewrite spaces, containers or code');
    });
    await t.test('unfinished heading/list prefixes do not overlap their rendered marker while editing', async () => {
      await row('prefixes.md').dblclick();
      await pane.getByRole('tab', { name: 'prefixes.md', exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector('.cm-content')?.textContent.includes('ordered body'));
      const line = text => content.locator('.cm-line').filter({ hasText: text });
      await content.click(); await page.keyboard.press('Control+Home'); await page.keyboard.press('End');
      assert.ok((await line('#').locator('.cm-md-heading').textContent()).includes('#'), 'the end caret keeps the unfinished ATX marker editable');
      for (const [body, prefix] of [['bullet body', '- '], ['ordered body', '12. ']]) {
        const item = line(body), marker = item.locator('.cm-md-list-marker');
        assert.equal(await marker.count(), 1, `${prefix} has one rendered marker while inactive`);
        assert.equal(await item.locator('.cm-md-list-prefix').count(), 0, `${prefix} has no overlapping red source marker while inactive`);
        const geometry = await item.evaluate(el => {
          const marker = el.querySelector('.cm-md-list-marker'), walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node;
          while ((node = walker.nextNode())) if (node.textContent.trim() && !node.parentElement.closest('.cm-md-list-marker')) break;
          const markerRange = document.createRange(); markerRange.selectNodeContents(marker);
          const range = document.createRange(); range.setStart(node, node.textContent.search(/\S/)); range.setEnd(node, node.textContent.search(/\S/) + 1);
          return { markerRight: markerRange.getBoundingClientRect().right, bodyLeft: range.getBoundingClientRect().left };
        });
        assert.ok(geometry.bodyLeft > geometry.markerRight, `${prefix} marker and body text do not overlap: ${JSON.stringify(geometry)}`);
      }
      await line('bullet body').click();
      assert.equal(await line('bullet body').locator('.cm-md-list-marker').count(), 1, 'moving the caret into list text retains a single marker');
      assert.equal(await line('bullet body').locator('.cm-md-list-prefix').count(), 0, 'raw list syntax never overlays the live marker');
      await content.focus(); await page.keyboard.press('Control+End');
      assert.equal(await fs.readFile(prefixesNote, 'utf8'), prefixesSource, 'live preview never changes Markdown source');
    });
    await row('structure.md').dblclick(); assert.equal(await sourceText(), source); await waitForFile(note, value => value === source);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await app.waitForEvent('close'); app = undefined;
    page = await launch(note); pane = noteUI(page, 'primary'); content = pane.locator('.cm-content'); await content.waitFor();
    assert.equal(await sourceText(), source, 'cold reopen retains exact original Markdown');
    assert.deepEqual(errors, []);
  } finally {
    const child = app?.process();
    try { await Promise.race([app?.close(), new Promise(resolve => setTimeout(resolve, 3000))]); } catch {}
    if (child?.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    await cleanupSmokeWorkspace(workspace);
  }
});
