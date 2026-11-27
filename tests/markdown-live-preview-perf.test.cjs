require('./typescript-loader.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');

function collectDecorations(set, length) {
  const list = [];
  set.between(0, length, (from, to, value) => {
    list.push({
      from,
      to,
      cls: value.spec.class || '',
      widget: value.spec.widget ? value.spec.widget.constructor.name : '',
      block: !!value.spec.block,
    });
  });
  return list;
}

function makeLongDoc() {
  const blocks = ['# 长篇史料正文\n\n'];
  for (let i = 0; i < 580; i++) {
    blocks.push(
      `## 第 ${i + 1} 节\n\n`,
      '这是关于历史事件与社会变迁的连续中文正文段落，里面刻意不包含复杂的行内格式，用来模拟十多万字手稿中绝大多数纯文字段落，检查鼠标拖拽选择时的刷新开销与流畅程度。'.repeat(2) + '\n\n',
      `这一段包含 **加粗强调${i}**、*斜体术语* 和 \`行内代码${i}\`，以及一个 [参考链接](note-${i}.md)。\n\n`,
      `- 列表条目甲 ${i}\n- [ ] 待核对史料 ${i}\n\n`,
    );
  }
  blocks.push('| 栏目 | 内容 |\n| --- | --- |\n| 史料一 | 完整记录 |\n\n```md\n示例代码块\n```\n');
  return blocks.join('');
}

test('plain-prose drag selection in 150k+ doc reuses livePreview decorations in O(1)', async () => {
  const { EditorState } = await import('@codemirror/state');
  const { ensureSyntaxTree } = await import('@codemirror/language');
  const { markdownSyntax } = await import('../src/editor/markdownLanguage.ts');
  const { livePreview } = await import('../src/editor/markdownLivePreview.ts');

  const doc = makeLongDoc();
  assert.ok(doc.length > 140_000, `expected >140k chars, got ${doc.length}`);
  let state = EditorState.create({
    doc,
    selection: { anchor: 0 },
    extensions: [markdownSyntax(), livePreview],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);

  // Move selection into a plain-prose paragraph near the middle of the 150k doc.
  const targetOffset = doc.indexOf('这是关于历史事件与社会变迁的连续中文正文段落', Math.floor(doc.length / 2));
  assert.ok(targetOffset > 50_000);
  state = state.update({ selection: { anchor: targetOffset, head: targetOffset + 1 } }).state;
  const baseline = state.field(livePreview);

  const started = performance.now();
  for (let step = 2; step <= 51; step++) {
    const tr = state.update({ selection: { anchor: targetOffset, head: targetOffset + step } });
    state = tr.state;
    assert.equal(state.field(livePreview), baseline, `drag step ${step} across plain prose must reuse DecorationSet`);
  }
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 80, `50 plain-prose drag updates should stay fast, took ${elapsed.toFixed(1)}ms`);
});

test('incremental livePreview patching across formatted selections and prose edits matches full rebuild', async () => {
  const { EditorState } = await import('@codemirror/state');
  const { ensureSyntaxTree } = await import('@codemirror/language');
  const { markdownSyntax } = await import('../src/editor/markdownLanguage.ts');
  const { livePreview, buildMarkdownLivePreview } = await import('../src/editor/markdownLivePreview.ts');

  const doc = makeLongDoc();
  let state = EditorState.create({
    doc,
    selection: { anchor: 0 },
    extensions: [markdownSyntax(), livePreview],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);

  // 1. Drag from plain prose into formatted **加粗强调** and across heading/list
  const formattedAnchor = doc.indexOf('这一段包含 **加粗强调120**');
  const formattedHead = doc.indexOf('列表条目甲 120') + 6;
  assert.ok(formattedAnchor > 0 && formattedHead > formattedAnchor);
  state = state.update({ selection: { anchor: formattedAnchor, head: formattedHead } }).state;
  const patchedSel = state.field(livePreview);
  const fullSel = buildMarkdownLivePreview(state, 5000);
  // Ignore cm-md-motion-run helper spans which are intentionally skipped on selection drags when idle.
  const normalize = list => list.filter(item => !item.cls.split(/\s+/).includes('cm-md-motion-run'));
  assert.deepEqual(
    normalize(collectDecorations(patchedSel, state.doc.length)),
    normalize(collectDecorations(fullSel, state.doc.length)),
    'incremental formatted-selection patch matches full build',
  );

  // 2. Typing in a plain paragraph of a >140k doc matches full rebuild
  const plainPos = doc.indexOf('检查鼠标拖拽选择时的刷新开销', Math.floor(doc.length * 0.7));
  assert.ok(plainPos > 50_000);
  state = state.update({ selection: { anchor: plainPos } }).state;
  const typedStart = performance.now();
  for (let k = 0; k < 20; k++) {
    state = state.update({
      changes: { from: plainPos + k, insert: '字' },
      selection: { anchor: plainPos + k + 1 },
    }).state;
  }
  const typedMs = performance.now() - typedStart;
  ensureSyntaxTree(state, state.doc.length, 5000);
  const patchedEdit = state.field(livePreview);
  const fullEdit = buildMarkdownLivePreview(state, 5000);
  assert.deepEqual(
    normalize(collectDecorations(patchedEdit, state.doc.length)),
    normalize(collectDecorations(fullEdit, state.doc.length)),
    'incremental single-paragraph edit patch matches full build',
  );
  assert.ok(typedMs < 400, `20 prose keystrokes in 150k doc took ${typedMs.toFixed(1)}ms`);
});

test('streaming countTextUnits matches legacy semantics and handles 150k chars quickly', async () => {
  const { countTextUnits, countMarkdownUnits } = await import('../src/wordCount.ts');
  assert.equal(countTextUnits('我的 analysis 2026，PDF。'), 5);
  assert.equal(countTextUnits("中文it's well-known字"), 5);
  assert.equal(countTextUnits('中-国 abc中def'), 5);
  assert.equal(countMarkdownUnits('[原文摘录](#reader-anchor-ABC123) 和 ![图表说明](attachments/a.png)'), 9);

  const sample = makeLongDoc();
  const t0 = performance.now();
  const total = countTextUnits(sample);
  const elapsed = performance.now() - t0;
  assert.ok(total > 100_000, `expected >100k counted units, got ${total}`);
  assert.ok(elapsed < 120, `150k word count took ${elapsed.toFixed(1)}ms`);
});
