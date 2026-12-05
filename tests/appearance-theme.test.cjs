const { test } = require('node:test');
const assert = require('node:assert/strict');
const { THEMES, LIGHT_THEMES, DARK_THEMES, isLiquidGlassTheme, isSystemThemePreference, parseSystemThemeChoice, resolveSystemThemePair, parseThemePreference, resolveTheme, themeVariables } = require('../src/appearanceTheme.cjs');

function luminance(hex) {
  const channels = hex.slice(1).match(/../g).map(value => Number.parseInt(value, 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

test('legacy, custom and invalid theme preferences resolve safely', () => {
  assert.deepEqual(Object.keys(THEMES), ['constructivist', 'constructivist-paper', 'constructivist-dark', 'liquid-glass-light', 'liquid-glass-dark']);
  assert.equal(isLiquidGlassTheme('liquid-glass-light'), true);
  assert.equal(isLiquidGlassTheme('liquid-glass-dark'), true);
  assert.equal(isLiquidGlassTheme('constructivist'), false);
  for (const name of Object.keys(THEMES)) assert.equal(parseThemePreference(name), name);
  for (const invalid of [null, undefined, '', 'unknown', '__proto__', 'constructor', {}, Object.create(null), 'constructivist-glass-ice', 'constructivist-glass-warm']) {
    assert.equal(parseThemePreference(invalid), 'constructivist');
  }
  for (const legacy of ['light', 'blue-white', 'red-white']) assert.equal(parseThemePreference(legacy), 'constructivist');
  for (const legacy of ['dark', 'red-black']) assert.equal(parseThemePreference(legacy), 'constructivist-dark');
  assert.equal(parseThemePreference('system'), 'system');
  assert.equal(parseThemePreference('liquid-glass-system'), 'liquid-glass-system');
  assert.equal(isSystemThemePreference('system'), true);
  assert.equal(isSystemThemePreference('liquid-glass-system'), true);
  assert.equal(isSystemThemePreference('liquid-glass-light'), false);
  assert.equal(resolveTheme('system', false), 'constructivist');
  assert.equal(resolveTheme('system', true), 'constructivist-dark');
  assert.equal(resolveTheme('liquid-glass-system', false), 'liquid-glass-light');
  assert.equal(resolveTheme('liquid-glass-system', true), 'liquid-glass-dark');
  for (const name of Object.keys(THEMES)) {
    assert.equal(resolveTheme(name), name);
  }
  assert.equal(THEMES['constructivist-dark'].colorScheme, 'dark');
  assert.equal(THEMES.constructivist.colorScheme, 'light');
  assert.equal(THEMES['constructivist-paper'].colorScheme, 'light');
  assert.equal(THEMES['liquid-glass-light'].colorScheme, 'light');
  assert.equal(THEMES['liquid-glass-dark'].colorScheme, 'dark');
  assert.equal(resolveTheme('constructivist-paper', true), 'constructivist-paper');
  assert.equal(resolveTheme('constructivist-glass-ice', true), 'constructivist');
  assert.equal(resolveTheme('constructivist-glass-warm', true), 'constructivist');
});

test('three themes keep mark highlight semantics and layered surfaces intact', () => {
  const structure = ['surface', 'surface-subtle', 'surface-muted', 'canvas', 'sidebar', 'chrome', 'hover', 'code-bg'];
  for (const key of structure) {
    assert.notEqual(THEMES.constructivist.colors[key], THEMES.constructivist.colors['brand-yellow'], key);
  }
  for (const theme of Object.values(THEMES)) {
    assert.equal(theme.colors['mark-bg'], '#efc94f');
    assert.equal(theme.colors['mark-text'], '#171717');
  }
  assert.equal(parseThemePreference(undefined), 'constructivist');
});

test('all palettes provide matching, opaque colors with readable text and controls', () => {
  const keys = Object.keys(THEMES.constructivist.colors).sort();
  for (const [name, theme] of Object.entries(THEMES)) {
    assert.deepEqual(Object.keys(theme.colors).sort(), keys, name);
    for (const color of Object.values(theme.colors)) assert.match(color, /^#[a-f0-9]{6}$/, name);
    const variables = themeVariables(name);
    for (const key of keys) assert.equal(variables['--' + key], theme.colors[key]);
    const c = theme.colors;
    for (const fg of ['text', 'text-muted', 'text-faint', 'heading', 'link']) {
      for (const bg of ['surface', 'surface-muted', 'sidebar']) {
        assert.ok(contrast(c[fg], c[bg]) >= 4.5, `${name}: ${fg} / ${bg} (${contrast(c[fg], c[bg]).toFixed(2)})`);
      }
    }
    for (const [fg, bg] of [['accent', 'accent-soft'], ['on-accent', 'accent'], ['mark-text', 'mark-bg'], ['toast-text', 'toast-bg'], ['on-action', 'action-bg'], ['on-action', 'action-hover'], ['on-mode', 'mode-bg']]) {
      assert.ok(contrast(c[fg], c[bg]) >= 4.5, `${name}: ${fg} / ${bg} (${contrast(c[fg], c[bg]).toFixed(2)})`);
    }
    for (const [fg, bg] of [['topbar-text', 'topbar-bg'], ['topbar-hover', 'topbar-bg'], ['text', 'selected-row-bg'], ['hover-text', 'surface']]) {
      assert.ok(contrast(c[fg], c[bg]) >= 4.5, `${name}: ${fg} / ${bg} (${contrast(c[fg], c[bg]).toFixed(2)})`);
    }
    assert.equal(Object.isFrozen(theme.colors), true);
  }
});

test('three themes expose distinct minimal white, warm stationery and layered dark palettes', () => {
  const c = THEMES.constructivist.colors;
  assert.equal(c.surface, '#ffffff');
  assert.equal(c.chrome, '#f4f4f2');
  assert.equal(c.accent, '#bc3c2b');
  const paper = THEMES['constructivist-paper'].colors;
  assert.equal(paper.surface, '#fefcf8');
  assert.equal(paper.chrome, '#f5f2eb');
  assert.equal(paper.accent, '#b33b2b');
  const n = THEMES['constructivist-dark'].colors;
  assert.equal(n.surface, '#1b1c20');
  assert.equal(n.chrome, '#141518');
  assert.equal(n.text, '#eae6dd');
  assert.equal(n.accent, '#e87461');
  assert.ok(contrast(n['brand-yellow'], n.surface) >= 4.5);
  assert.ok(contrast(n['line-strong'], n.surface) >= 3);
});

test('custom day/night follow-system pairs resolve cleanly with scheme validation', () => {
  assert.deepEqual(LIGHT_THEMES, ['constructivist', 'constructivist-paper', 'liquid-glass-light']);
  assert.deepEqual(DARK_THEMES, ['constructivist-dark', 'liquid-glass-dark']);
  for (const name of LIGHT_THEMES) assert.equal(THEMES[name].colorScheme, 'light');
  for (const name of DARK_THEMES) assert.equal(THEMES[name].colorScheme, 'dark');

  assert.equal(parseSystemThemeChoice('constructivist-paper', 'light'), 'constructivist-paper');
  assert.equal(parseSystemThemeChoice('liquid-glass-dark', 'dark'), 'liquid-glass-dark');
  assert.equal(parseSystemThemeChoice('constructivist-dark', 'light'), null);
  assert.equal(parseSystemThemeChoice('liquid-glass-light', 'dark'), null);
  assert.equal(parseSystemThemeChoice('unknown', 'light'), null);
  assert.equal(parseSystemThemeChoice(null, 'dark'), null);

  assert.deepEqual(resolveSystemThemePair('system'), { light: 'constructivist', dark: 'constructivist-dark' });
  assert.deepEqual(resolveSystemThemePair('liquid-glass-system'), { light: 'liquid-glass-light', dark: 'liquid-glass-dark' });
  assert.deepEqual(
    resolveSystemThemePair('system', { light: 'constructivist-paper', dark: 'liquid-glass-dark' }),
    { light: 'constructivist-paper', dark: 'liquid-glass-dark' },
  );
  assert.deepEqual(
    resolveSystemThemePair('liquid-glass-system', { light: 'constructivist-dark', dark: 'invalid' }),
    { light: 'liquid-glass-light', dark: 'liquid-glass-dark' },
  );

  assert.equal(resolveTheme('system', false, { light: 'constructivist-paper', dark: 'liquid-glass-dark' }), 'constructivist-paper');
  assert.equal(resolveTheme('system', true, { light: 'constructivist-paper', dark: 'liquid-glass-dark' }), 'liquid-glass-dark');
  assert.equal(resolveTheme('liquid-glass-system', false, { light: 'constructivist', dark: 'constructivist-dark' }), 'constructivist');
  assert.equal(resolveTheme('liquid-glass-system', true, { light: 'constructivist', dark: 'constructivist-dark' }), 'constructivist-dark');
  assert.equal(resolveTheme('constructivist', true, { light: 'constructivist-paper', dark: 'liquid-glass-dark' }), 'constructivist');
});
