// Refined themes: classic matte stationery (constructivist, constructivist-paper, constructivist-dark)
// and immersive WebGL2 Liquid Glass (liquid-glass-light, liquid-glass-dark).
// Preserves document contents, typography, editor history, and reader instance identity.
const makeTheme = (colorScheme, colors) => Object.freeze({ colorScheme, colors: Object.freeze(colors) });

// 1. 极简纯白 — Crisp architectural porcelain white & warm alabaster chrome
const day = {
  line: '#e4e4e0', 'line-strong': '#b8b8b2',
  surface: '#ffffff', 'surface-subtle': '#fafafa', 'surface-muted': '#f1f1ef',
  canvas: '#f1f2f0', sidebar: '#f8f8f7', chrome: '#f4f4f2', hover: '#e9e9e6',
  scrollbar: '#989892', 'code-bg': '#f1f1ef',
  accent: '#bc3c2b', 'accent-hover': '#a23021', 'accent-soft': '#faecea', 'accent-softer': '#fdf5f4', 'on-accent': '#ffffff',
  'action-bg': '#bc3c2b', 'action-hover': '#a23021', 'on-action': '#ffffff',
  'mode-bg': '#ffffff', 'on-mode': '#bc3c2b', 'brand-yellow': '#efc94f',
  danger: '#b62b2b', 'danger-soft': '#f9eae7',
  text: '#1d1d1f', 'text-muted': '#5c5c62', 'text-faint': '#616167',
  heading: '#1d1d1f', link: '#b53524', quote: '#5c5c62', 'quote-line': '#989892',
  'mark-bg': '#efc94f', 'mark-text': '#171717', 'toast-bg': '#1d1d1f', 'toast-text': '#ffffff',
  'pdf-icon-bg': '#f2eae2', 'pdf-icon-text': '#8d531d', 'epub-icon-bg': '#e7f2ed', 'epub-icon-text': '#25644d',
  'topbar-bg': '#f4f4f2', 'topbar-text': '#1d1d1f', 'topbar-hover': '#bc3c2b',
  'selected-row-bg': '#ffffff', 'hover-text': '#bc3c2b',
};

// 2. 温润宣纸 — Subtle warm-white paper stationery & soft alabaster desk
const paperDay = {
  ...day,
  line: '#e6e1d6', 'line-strong': '#b5ada0',
  surface: '#fefcf8', 'surface-subtle': '#faf7f1', 'surface-muted': '#f2eee6',
  canvas: '#f2efe8', sidebar: '#f8f6f1', chrome: '#f5f2eb', hover: '#ece8df',
  scrollbar: '#948b7e', 'code-bg': '#f2eee6',
  accent: '#b33b2b', 'accent-hover': '#992e20', 'accent-soft': '#f6ebe7', 'accent-softer': '#fbf5f3', 'on-accent': '#ffffff',
  'action-bg': '#b33b2b', 'action-hover': '#992e20', 'on-action': '#ffffff',
  'mode-bg': '#fefcf8', 'on-mode': '#b33b2b',
  text: '#2b2520', 'text-muted': '#5e5349', 'text-faint': '#62574d',
  heading: '#2b2520', link: '#a3241d', quote: '#5e5349', 'quote-line': '#a3998b',
  'toast-bg': '#2b2520', 'toast-text': '#fefcf8',
  'pdf-icon-bg': '#f3ebe0', 'pdf-icon-text': '#844e1d', 'epub-icon-bg': '#e5efe9', 'epub-icon-text': '#265f4a',
  'topbar-bg': '#f5f2eb', 'topbar-text': '#2b2520', 'topbar-hover': '#b33b2b',
  'selected-row-bg': '#ffffff', 'hover-text': '#b33b2b',
};

// 3. 深墨夜读 — Layered dark obsidian ink studio, warm bone text & terracotta highlight
const night = {
  line: '#2c2f36', 'line-strong': '#6a6e78',
  surface: '#1b1c20', 'surface-subtle': '#202227', 'surface-muted': '#25272d',
  canvas: '#121316', sidebar: '#17181c', chrome: '#141518', hover: '#2c2f36',
  scrollbar: '#6a6e78', 'code-bg': '#23252b',
  accent: '#e87461', 'accent-hover': '#f28c7b', 'accent-soft': '#2f1d1b', 'accent-softer': '#251816', 'on-accent': '#141518',
  'action-bg': '#c94c3a', 'action-hover': '#b33b2b', 'on-action': '#ffffff',
  'mode-bg': '#24262d', 'on-mode': '#f28c7b', 'brand-yellow': '#efc94f',
  danger: '#ff8d7f', 'danger-soft': '#341e1c',
  text: '#eae6dd', 'text-muted': '#b5b0a6', 'text-faint': '#a09b92',
  heading: '#f2eee6', link: '#e87461', quote: '#b5b0a6', 'quote-line': '#5a5d66',
  'mark-bg': '#efc94f', 'mark-text': '#171717', 'toast-bg': '#282a31', 'toast-text': '#eae6dd',
  'pdf-icon-bg': '#2c241d', 'pdf-icon-text': '#e2a366', 'epub-icon-bg': '#1b2b25', 'epub-icon-text': '#7bc4a8',
  'topbar-bg': '#141518', 'topbar-text': '#eae6dd', 'topbar-hover': '#f28c7b',
  'selected-row-bg': '#24262d', 'hover-text': '#f28c7b',
};

// 4. 液态玻璃·浅 — Luminous daylight optical glass desk & crisp porcelain reading sheets
const liquidLight = {
  ...day,
  line: '#dce3ee', 'line-strong': '#aeb9ca',
  surface: '#ffffff', 'surface-subtle': '#f7f9fc', 'surface-muted': '#eef2f7',
  canvas: '#e9eff7', sidebar: '#f1f5fb', chrome: '#eef3fa', hover: '#e3eaf4',
  scrollbar: '#8d99ab', 'code-bg': '#eef2f7',
  accent: '#b83728', 'accent-hover': '#9c2b1e', 'accent-soft': '#fbeae7', 'accent-softer': '#fdf4f2', 'on-accent': '#ffffff',
  'action-bg': '#b83728', 'action-hover': '#9c2b1e', 'on-action': '#ffffff',
  'mode-bg': '#ffffff', 'on-mode': '#b83728', 'brand-yellow': '#efc94f',
  danger: '#c41e3a', 'danger-soft': '#f9eae7',
  text: '#14171f', 'text-muted': '#4d5565', 'text-faint': '#596171',
  heading: '#0f1218', link: '#b03224', quote: '#4d5565', 'quote-line': '#9aa6b8',
  'mark-bg': '#efc94f', 'mark-text': '#171717', 'toast-bg': '#ffffff', 'toast-text': '#14171f',
  'pdf-icon-bg': '#f4eae0', 'pdf-icon-text': '#8a4f1b', 'epub-icon-bg': '#e4f1eb', 'epub-icon-text': '#226149',
  'topbar-bg': '#eef3fa', 'topbar-text': '#14171f', 'topbar-hover': '#b83728',
  'selected-row-bg': '#ffffff', 'hover-text': '#b83728',
};

// 5. 液态玻璃·暗 — Deep obsidian-indigo optical glass studio & warm bone reading sheets
const liquidDark = {
  ...night,
  line: '#283040', 'line-strong': '#636e82',
  surface: '#14171f', 'surface-subtle': '#191d27', 'surface-muted': '#202533',
  canvas: '#0c0f16', sidebar: '#11151e', chrome: '#0f131b', hover: '#262c3b',
  scrollbar: '#697488', 'code-bg': '#1e2330',
  accent: '#f07c67', 'accent-hover': '#f79583', 'accent-soft': '#321e1e', 'accent-softer': '#261718', 'on-accent': '#12151c',
  'action-bg': '#c94c3a', 'action-hover': '#b33b2b', 'on-action': '#ffffff',
  'mode-bg': '#252b3b', 'on-mode': '#f79583', 'brand-yellow': '#efc94f',
  danger: '#ff6b81', 'danger-soft': '#341e1c',
  text: '#edf0f5', 'text-muted': '#b2bac8', 'text-faint': '#99a3b5',
  heading: '#f6f8fb', link: '#f07c67', quote: '#b2bac8', 'quote-line': '#5c6678',
  'mark-bg': '#efc94f', 'mark-text': '#171717', 'toast-bg': '#1d222e', 'toast-text': '#edf0f5',
  'pdf-icon-bg': '#2e241d', 'pdf-icon-text': '#e6a86c', 'epub-icon-bg': '#182b24', 'epub-icon-text': '#7bc4a8',
  'topbar-bg': '#0f131b', 'topbar-text': '#edf0f5', 'topbar-hover': '#f79583',
  'selected-row-bg': '#222836', 'hover-text': '#f79583',
};

const THEMES = Object.freeze({
  constructivist: makeTheme('light', day),
  'constructivist-paper': makeTheme('light', paperDay),
  'constructivist-dark': makeTheme('dark', night),
  'liquid-glass-light': makeTheme('light', liquidLight),
  'liquid-glass-dark': makeTheme('dark', liquidDark),
});

const LIGHT_THEMES = Object.freeze(['constructivist', 'constructivist-paper', 'liquid-glass-light']);
const DARK_THEMES = Object.freeze(['constructivist-dark', 'liquid-glass-dark']);

function isLiquidGlassTheme(theme) {
  return theme === 'liquid-glass-light' || theme === 'liquid-glass-dark';
}
function isSystemThemePreference(preference) {
  return preference === 'system' || preference === 'liquid-glass-system';
}

function parseSystemThemeChoice(saved, scheme) {
  if (typeof saved !== 'string' || !Object.hasOwn(THEMES, saved)) return null;
  if (THEMES[saved].colorScheme !== scheme) return null;
  return saved;
}

function resolveSystemThemePair(preference, overrides = null) {
  const isLiquidGlassSystem = preference === 'liquid-glass-system';
  const defaultLight = isLiquidGlassSystem ? 'liquid-glass-light' : 'constructivist';
  const defaultDark = isLiquidGlassSystem ? 'liquid-glass-dark' : 'constructivist-dark';
  const light = parseSystemThemeChoice(overrides && overrides.light, 'light') || defaultLight;
  const dark = parseSystemThemeChoice(overrides && overrides.dark, 'dark') || defaultDark;
  return { light, dark };
}

function parseThemePreference(saved) {
  if (typeof saved !== 'string') return 'constructivist';
  if (saved === 'system' || saved === 'liquid-glass-system') return saved;
  if (Object.hasOwn(THEMES, saved)) return saved;
  if (saved === 'dark' || saved === 'red-black') return 'constructivist-dark';
  return 'constructivist';
}
function resolveTheme(preference, systemDark = false, systemPair = null) {
  const parsed = parseThemePreference(preference);
  if (isSystemThemePreference(parsed)) {
    const pair = resolveSystemThemePair(parsed, systemPair);
    return systemDark ? pair.dark : pair.light;
  }
  return parsed;
}
function themeVariables(theme) {
  return Object.fromEntries(Object.entries(THEMES[theme].colors).map(([key, color]) => ['--' + key, color]));
}

module.exports = { THEMES, LIGHT_THEMES, DARK_THEMES, isLiquidGlassTheme, isSystemThemePreference, parseSystemThemeChoice, resolveSystemThemePair, parseThemePreference, resolveTheme, themeVariables };
