const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { _electron } = require('./electronHarness.cjs');
const { createSmokeWorkspace, cleanupSmokeWorkspace } = require('./smokeWorkspace.cjs');

const root = path.resolve(__dirname, '..');

function buildLargeHistoryDoc() {
  const sections = ['# 长篇正文性能测试稿\n\n'];
  for (let i = 0; i < 900; i++) {
    sections.push(
      `## 第 ${i + 1} 章 历史脉络\n\n`,
      '这是一段十余万字级中文历史文稿测试正文，旨在真实模拟作者长时间编写、连续翻阅并在长文本中进行鼠标拖拽选择的交互过程，保证拖拽过程顺滑不滞后。'.repeat(2) + '\n\n',
      `本节附带 **重要史料${i}** 与 \`批注标记${i}\`。\n\n`,
    );
  }
  return sections.join('');
}

test('long 150k-char Markdown doc stays responsive during drag-selection, editing, undo, and save', { timeout: 60000 }, async () => {
  const workspace = await createSmokeWorkspace('long-doc-perf');
  let app;
  try {
    await fs.mkdir(workspace.fixture, { recursive: true });
    const file = path.join(workspace.fixture, 'long-history.md');
    const initialText = buildLargeHistoryDoc();
    assert.ok(initialText.length > 140_000);
    await fs.writeFile(file, initialText, 'utf8');

    const packaged = process.env.ZHAOYE_SMOKE_EXECUTABLE || process.env.ZHAOYE_EXE;
    app = await _electron.launch({
      executablePath: packaged || path.join(root, 'node_modules/electron/dist/electron.exe'),
      args: packaged ? [file] : [root, file],
      env: { ...process.env, ZHAOYE_TEST_USER_DATA: workspace.userData },
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(12000);
    await page.locator('.cm-content').waitFor();
    await page.waitForFunction(() => document.querySelector('.app')?.dataset.sessionReady === 'true');

    // Navigate to a paragraph deep inside the document using the editor view API cleanly.
    const coords = await page.evaluate(() => {
      const content = document.querySelector('.cm-content');
      const view = content?.cmTile?.root?.view;
      if (!view) throw Error('Editor view unavailable');
      const text = view.state.doc.toString();
      const target = text.indexOf('这是一段十余万字级中文历史文稿测试正文', Math.floor(text.length * 0.5));
      view.dispatch({ effects: view.constructor.scrollIntoView(target, { y: 'center' }) });
      return new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const fromCoords = view.coordsAtPos(target + 2);
          const toCoords = view.coordsAtPos(target + 48);
          resolve({
            target,
            startX: fromCoords.left,
            startY: (fromCoords.top + fromCoords.bottom) / 2,
            endX: toCoords.right,
            endY: (toCoords.top + toCoords.bottom) / 2,
          });
        }));
      });
    });

    // Perform real incremental pointer drag across 25 steps and measure total elapsed frame budget.
    const dragStart = performance.now();
    await page.mouse.move(coords.startX, coords.startY);
    await page.mouse.down();
    await page.mouse.move(coords.endX, coords.endY, { steps: 25 });
    // Toolbar must stay hidden while dragging
    assert.equal(await page.locator('.selection-toolbar').count(), 0, 'selection toolbar stays hidden during drag');
    await page.mouse.up();
    const dragDurationMs = performance.now() - dragStart;

    await page.locator('.cm-proseSelectionBackground').first().waitFor();
    await page.locator('.selection-toolbar[aria-hidden="false"]').waitFor();
    const selectedText = await page.locator('.word-stats .has-selection').innerText();
    assert.match(selectedText, /已选 [1-9]\d* 字/, `expected non-zero selected word count, got ${selectedText}`);
    assert.ok(dragDurationMs < 5000, `25-step mouse drag in 150k doc should complete smoothly, took ${dragDurationMs.toFixed(0)}ms`);

    // Edit at cursor, one-step undo, then persist to verify zero corruption
    await page.mouse.click(coords.startX, coords.startY);
    await page.keyboard.insertText('【性能测试】');
    await page.keyboard.press('Control+s');
    await page.locator('.markdown-save-state.state-已保存').waitFor();
    assert.ok((await fs.readFile(file, 'utf8')).includes('【性能测试】'));
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+s');
    await page.locator('.markdown-save-state.state-已保存').waitFor();
    assert.equal(await fs.readFile(file, 'utf8'), initialText);
  } finally {
    if (app) await app.close().catch(() => {});
    await cleanupSmokeWorkspace(workspace);
  }
});
