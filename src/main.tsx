import { EmptyReaderPane } from './readers/EmptyReaderPane';
import { createPdfTextAction, type PdfTextActionHandler } from './readers/pdfTextAction';
import { ReaderSession, type ReaderSaveFailure } from './readers/readerSession';
import { createExcerptFlow, type ExcerptFlowFailure, type ExcerptFlowResult } from './readers/excerptFlow';
import type { PdfExcerptContext } from './readers/pdfRegionAction';
import { NoteWorkspace, type NoteGroupId } from './workspace/noteWorkspace';
import { requestNoteRefresh } from './workspace/noteRefresh';
import { useFileMoveUi } from './workspace/fileMoveUi';
import { FolderSwitcher } from './workspace/FolderSwitcher';
import { folderBaseName, mergeFolderRoot, removeFolderRoot, rememberRootDirectory, resolveRootDirectory, remapFolderRoots } from './workspace/folderRoots.cjs';
import { NoteGroupPane } from './workspace/NoteGroupPane';
import { ConflictDialog, UnsavedDialog, ReaderUnsavedDialog, TrashConfirmation } from './workspace/DocumentDialogs';
import { reader, NOTE_BODY_FONTS, type Layout, type ThemePreference, type NoteBodyFont, type ActivePdf, type ActiveEpub, type FileContextMenu, type InlineEntryEdit, type FindCommand } from './readerContext';
import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronRight, Copy, Folder, FolderOpen, FolderPlus, Maximize2, Minimize2, Minus, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Search, Settings2, Square, Sun, Trash2, X } from 'lucide-react';
import { diagnostics } from './diagnostics.cjs';
import { LatestRequest } from './asyncRequest.cjs';
import { SessionWriter } from './sessionWriter.cjs';
import { SessionRecovery } from './sessionRecovery';
import type { AppUpdateCheckResult, AppUpdateProgress, DirectoryListing, EpubAnchor, EpubAnnotation, MarkdownScrollMemory, PdfAnchor, PdfMeta, ReaderAnchor, ReaderSessionV3, SearchResult, WorkspaceDirectoryEntry, WorkspaceFile } from './types';
import { encodeReaderAnchor, formatEpubAnchor, isEpubAnchor } from './readerAnchor.cjs';
import { upsertScrollMemory } from './sessionState.cjs';
import { MutationBarrier, remapDescendantPath, sameOrDescendantPath } from './fileOperations.cjs';
import { filePathKey } from './pathIdentity.cjs';

import { THEMES, isLiquidGlassTheme, isSystemThemePreference, parseSystemThemeChoice, parseThemePreference, resolveSystemThemePair, resolveTheme, themeVariables, type ThemeName } from './appearanceTheme.cjs';
import './ui/tailwind-liquid.css';
import './styles.css';
import { useFullscreenChrome } from './useFullscreenChrome';
import { ReducedMotionContext, useDrawerMotion, useLayoutMotion, usePanelMotion, useTabMotion, useControlFeedback, useSegmentedPillMotion } from './uiMotion';
import { ContextMenu, ToastMessage, useOverlayFocus } from './ui/overlays';
import { PaneSplitter } from './ui/PaneSplitter';
import './ui/chrome.css';
import './ui/desk-glass.css';
import './ui/liquid-glass-theme.css';
import {
  GlassButton,
  LiquidGlassContext,
  LiquidGlassFontSelect,
  LiquidGlassSettingsAccordion,
  LiquidGlassSlider,
  LiquidGlassSurface,
  LiquidGlassTabs,
  syncLiquidGlassTempo,
} from './ui/liquidGlass';
import { NOTE_FONT_FACES_CSS } from './noteFonts';

Object.defineProperty(window, 'readerDiagnostics', { configurable: true, value: Object.freeze({ snapshot: () => diagnostics.snapshot() }) });

let pdfPaneModulePromise: Promise<typeof import('./readers/PdfPane')> | null = null;
function loadPdfPane() {
  if (!pdfPaneModulePromise) {
    pdfPaneModulePromise = import('./readers/PdfPane')
      .then(mod => {
        mod.warmPdfWorker();
        return mod;
      })
      .catch(error => {
        pdfPaneModulePromise = null;
        throw error;
      });
  }
  return pdfPaneModulePromise;
}

let epubPaneModulePromise: Promise<typeof import('./readers/EpubPane')> | null = null;
function loadEpubPane() {
  if (!epubPaneModulePromise) {
    epubPaneModulePromise = import('./readers/EpubPane').catch(error => {
      epubPaneModulePromise = null;
      throw error;
    });
  }
  return epubPaneModulePromise;
}

const LazyPdfPane = React.lazy(() => loadPdfPane().then(mod => ({ default: mod.PdfPane })));
const LazyEpubPane = React.lazy(() => loadEpubPane().then(mod => ({ default: mod.EpubPane })));

const SYSTEM_LIGHT_THEME_KEY = 'zhaoye-theme-system-light';
const SYSTEM_DARK_THEME_KEY = 'zhaoye-theme-system-dark';
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const modKey = isMac ? '⌘' : 'Ctrl+';

const readThemePreference = (): ThemePreference => {
  try {
    const saved = window.localStorage.getItem('zhaoye-theme');
    return parseThemePreference(saved);
  } catch { return 'constructivist'; }
};
const readSystemThemeChoice = (key: string, scheme: 'light' | 'dark'): ThemeName | null => {
  try {
    return parseSystemThemeChoice(window.localStorage.getItem(key), scheme);
  } catch { return null; }
};
function applyTheme(theme: ThemeName) {
  const root = document.documentElement;
  const colorScheme = THEMES[theme].colorScheme;
  root.dataset.theme = theme;
  root.dataset.colorScheme = colorScheme;
  root.dataset.surfaceStyle = isLiquidGlassTheme(theme) ? 'liquid-glass' : 'stationery';
  root.style.colorScheme = colorScheme;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', colorScheme);
  for (const [property, value] of Object.entries(themeVariables(theme))) root.style.setProperty(property, value);
}
const readNoteBodyFont = (): NoteBodyFont => {
  try {
    const saved = window.localStorage.getItem('zhaoye-note-font');
    if (saved === 'source-han-serif') return 'songti';
    return saved === 'default' || saved === 'fangsong' || saved === 'songti' || saved === 'hanyi-shufang-55w' ? saved : 'fangsong';
  } catch { return 'fangsong'; }
};
const initialThemePreference = readThemePreference();
const initialSystemLightTheme = readSystemThemeChoice(SYSTEM_LIGHT_THEME_KEY, 'light');
const initialSystemDarkTheme = readSystemThemeChoice(SYSTEM_DARK_THEME_KEY, 'dark');
applyTheme(resolveTheme(
  initialThemePreference,
  window.matchMedia('(prefers-color-scheme: dark)').matches,
  { light: initialSystemLightTheme, dark: initialSystemDarkTheme },
));

const NOTE_BODY_FONT_OPTIONS: ReadonlyArray<{ value: NoteBodyFont; label: string }> = [
  { value: 'default', label: '默认' },
  { value: 'fangsong', label: '字体管家仿宋' },
  { value: 'songti', label: '宋体' },
  { value: 'hanyi-shufang-55w', label: '汉仪书仿55W' },
];

const THEME_TILE_OPTIONS: ReadonlyArray<{ value: ThemeName; label: string; swatchStyle: React.CSSProperties }> = [
  { value: 'constructivist', label: '极简纯白', swatchStyle: { background: 'linear-gradient(135deg, #ffffff 55%, #f4f4f2 55%)', borderColor: '#d0d0ca' } },
  { value: 'constructivist-paper', label: '温润宣纸', swatchStyle: { background: 'linear-gradient(135deg, #fefcf8 55%, #f5f2eb 55%)', borderColor: '#d8d2c6' } },
  { value: 'constructivist-dark', label: '深墨夜读', swatchStyle: { background: 'linear-gradient(135deg, #1b1c20 55%, #141518 55%)', borderColor: '#5a5d66' } },
  { value: 'liquid-glass-light', label: '液态玻璃·浅', swatchStyle: { background: 'linear-gradient(135deg, #ffffff 0%, #dce8fa 52%, #f9e9e5 100%)', borderColor: '#8fb4e8' } },
  { value: 'liquid-glass-dark', label: '液态玻璃·暗', swatchStyle: { background: 'linear-gradient(135deg, #27324b 0%, #101521 62%, #3a2324 100%)', borderColor: '#5c729b' } },
];

const SYSTEM_LIGHT_THEME_OPTIONS: ReadonlyArray<{ value: ThemeName; label: string }> = [
  { value: 'constructivist', label: '极简纯白' },
  { value: 'constructivist-paper', label: '温润宣纸' },
  { value: 'liquid-glass-light', label: '液态玻璃·浅' },
];

const SYSTEM_DARK_THEME_OPTIONS: ReadonlyArray<{ value: ThemeName; label: string }> = [
  { value: 'constructivist-dark', label: '深墨夜读' },
  { value: 'liquid-glass-dark', label: '液态玻璃·暗' },
];

function App() {
  const appMotionRef = useRef<HTMLDivElement>(null);
  const [noteTabsTarget, setNoteTabsTarget] = useState<HTMLDivElement | null>(null);
  const [noteTabAddTarget, setNoteTabAddTarget] = useState<HTMLDivElement | null>(null);
  const [noteControlsTarget, setNoteControlsTarget] = useState<HTMLDivElement | null>(null);
  const [readerHeaderTarget, setReaderHeaderTarget] = useState<HTMLDivElement | null>(null);
  const [activeSurface, setActiveSurfaceState] = useState<'reader' | 'note'>('note');
  const activeSurfaceRef = useRef<'reader' | 'note'>('note');
  const setActiveSurface = useCallback((value: 'reader' | 'note') => {
    activeSurfaceRef.current = value; setActiveSurfaceState(value);
  }, []);
  const [readerClosing, setReaderClosing] = useState(false);
  const readerCloseFlight = useRef(false);
  const [layout, setLayout] = useState<Layout>('split');
  const [sessionReady, setSessionReady] = useState(false);
  const [sidebar, setSidebar] = useState(true);
  const [systemReduced, setSystemReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [reducedTransparency, setReducedTransparency] = useState(() => matchMedia('(prefers-reduced-transparency: reduce)').matches);
  const [highContrast, setHighContrast] = useState(() => matchMedia('(prefers-contrast: more)').matches);
  const motionReduced = systemReduced;
  const sidebarMotion = useDrawerMotion(sidebar, motionReduced || !sessionReady, 'left', () => document.querySelector('.sidebar-toggle'));
  useTabMotion(noteTabsTarget, motionReduced);
  useEffect(() => {
    const motionMedia = matchMedia('(prefers-reduced-motion: reduce)');
    const transparencyMedia = matchMedia('(prefers-reduced-transparency: reduce)');
    const contrastMedia = matchMedia('(prefers-contrast: more)');
    const onMotion = () => setSystemReduced(motionMedia.matches);
    const onTransparency = () => setReducedTransparency(transparencyMedia.matches);
    const onContrast = () => setHighContrast(contrastMedia.matches);
    motionMedia.addEventListener('change', onMotion);
    transparencyMedia.addEventListener('change', onTransparency);
    contrastMedia.addEventListener('change', onContrast);
    return () => {
      motionMedia.removeEventListener('change', onMotion);
      transparencyMedia.removeEventListener('change', onTransparency);
      contrastMedia.removeEventListener('change', onContrast);
    };
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appInfo, setAppInfo] = useState<{ name: string; version: string; platform?: string; arch?: string; isPackaged?: boolean } | null>(null);
  useEffect(() => { void reader().getAppInfo().then(setAppInfo).catch(() => setMessage('无法读取应用版本，请重新打开软件。')); }, []);
  const [updateState, setUpdateState] = useState<'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'manual' | 'error'>('idle');
  const [updateInfo, setUpdateInfo] = useState<AppUpdateCheckResult | null>(null);
  const [updateProgress, setUpdateProgress] = useState<AppUpdateProgress>({ receivedBytes: 0, totalBytes: 0, percent: 0 });
  const [updateAssetKind, setUpdateAssetKind] = useState<'win-installer' | 'mac-zip' | 'mac-dmg' | null>(null);
  const [updateNote, setUpdateNote] = useState('');
  useEffect(() => reader().onUpdateProgress?.(progress => {
    setUpdateProgress(progress);
  }), []);
  const handleCheckUpdates = async () => {
    const check = reader().checkForUpdates;
    if (!check) return;
    setUpdateState('checking');
    setUpdateNote('');
    try {
      const result = await check();
      setUpdateInfo(result);
      if (result.status === 'available') {
        setUpdateState('available');
        setUpdateAssetKind(result.asset?.kind ?? null);
      } else if (result.status === 'up-to-date') {
        setUpdateState('up-to-date');
      } else {
        setUpdateState('error');
        setUpdateNote(result.message || '检查更新失败，请稍后重试。');
      }
    } catch {
      setUpdateState('error');
      setUpdateNote('检查更新失败，请检查网络连接。');
    }
  };
  const handleDownloadUpdate = async () => {
    const download = reader().downloadUpdate;
    if (!download) return;
    setUpdateState('downloading');
    setUpdateProgress({ receivedBytes: 0, totalBytes: updateInfo?.asset?.size || 0, percent: 0 });
    setUpdateNote('');
    try {
      const result = await download();
      if (result.status === 'downloaded') {
        setUpdateState('downloaded');
        setUpdateAssetKind(result.assetKind ?? updateInfo?.asset?.kind ?? null);
      } else if (result.status === 'cancelled') {
        setUpdateState(updateInfo?.status === 'available' ? 'available' : 'idle');
      } else {
        setUpdateState('error');
        setUpdateNote(result.message || '下载更新失败，请重试。');
      }
    } catch {
      setUpdateState('error');
      setUpdateNote('下载更新失败，请重试。');
    }
  };
  const handleCancelUpdateDownload = async () => {
    await reader().cancelUpdateDownload?.();
  };
  const handleInstallUpdate = async () => {
    const install = reader().installUpdate;
    if (!install) return;
    const hasUnsaved = [...workspace.documents.values()].some(
      doc => doc.revision !== doc.committedRevision || doc.label === '编辑中' || doc.label === '保存中' || doc.label === '保存失败',
    );
    if (hasUnsaved) {
      setUpdateNote('有未保存的笔记，请先保存后再安装更新。');
      return;
    }
    setUpdateState('installing');
    setUpdateNote('');
    try {
      const result = await install();
      if (result.status === 'launching-installer' || result.status === 'installing-relaunch') {
        setUpdateNote('正在准备安装并重启…');
      } else if (result.status === 'manual-required' || result.status === 'opened-dmg') {
        setUpdateState('manual');
        setUpdateNote(result.message || '已打开更新包，请按提示完成替换。');
      } else {
        setUpdateState('error');
        setUpdateNote(result.message || '安装更新失败，请重试。');
      }
    } catch {
      setUpdateState('error');
      setUpdateNote('安装更新失败，请重试。');
    }
  };
  const [windowState, setWindowState] = useState({ maximized: false, fullscreen: false });
  useFullscreenChrome(windowState.fullscreen);
  const [themePreference, setThemePreference] = useState<ThemePreference>(initialThemePreference);
  const [systemLightTheme, setSystemLightTheme] = useState<ThemeName | null>(initialSystemLightTheme);
  const [systemDarkTheme, setSystemDarkTheme] = useState<ThemeName | null>(initialSystemDarkTheme);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const systemThemePair = useMemo(
    () => ({ light: systemLightTheme, dark: systemDarkTheme }),
    [systemLightTheme, systemDarkTheme],
  );
  const resolvedTheme = resolveTheme(themePreference, systemDark, systemThemePair);
  const resolvedThemeRef = useRef<ThemeName>(resolvedTheme);
  resolvedThemeRef.current = resolvedTheme;
  const effectiveSystemPair = resolveSystemThemePair(themePreference, systemThemePair);
  const isLiquidGlass = isLiquidGlassTheme(resolvedTheme);
  const followSystem = isSystemThemePreference(themePreference);
  const toggleFollowSystem = () => {
    setThemePreference(followSystem ? resolvedTheme : (isLiquidGlass ? 'liquid-glass-system' : 'system'));
  };
  const liquidDark = THEMES[resolvedTheme].colorScheme === 'dark';
  useEffect(() => { syncLiquidGlassTempo(motionReduced); }, [motionReduced]);
  const liquidGlassState = useMemo(
    () => ({ active: isLiquidGlass, dark: liquidDark, reducedMotion: motionReduced, reducedTransparency }),
    [isLiquidGlass, liquidDark, motionReduced, reducedTransparency],
  );
  useLayoutEffect(() => { applyTheme(resolvedTheme); }, [resolvedTheme]);
  useEffect(() => {
    if (settingsLoadedRef.current) void reader().updateSettings?.({ appearanceTheme: resolvedTheme }).catch(() => {});
  }, [resolvedTheme]);
  const [readingSize, setReadingSize] = useState(() => {
    const saved = Number(window.localStorage.getItem('zhaoye-reading-size'));
    return Number.isFinite(saved) && saved >= 14 && saved <= 28 ? saved : 18;
  });
  const [noteBodyFont, setNoteBodyFont] = useState<NoteBodyFont>(readNoteBodyFont);
  const [splitAt, setSplitAt] = useState(52);
  const panesRef = useRef<HTMLDivElement>(null);
  const layoutTabsRef = useRef<HTMLElement>(null);
  const splitHeaderRef = useRef<HTMLDivElement>(null);
  const layoutMotionRequested = useRef(false);
  useLayoutMotion(panesRef, layout, sessionReady, motionReduced, layoutMotionRequested);
  useSegmentedPillMotion(layoutTabsRef, layout, sessionReady, motionReduced, isLiquidGlass);
  const [root, setRootState] = useState('');
  const [roots, setRoots] = useState<string[]>([]);
  const [rootDirectories, setRootDirectories] = useState<Record<string, string>>({});
  const rootDirectoriesRef = useRef<Record<string, string>>({});
  const settingsLoadedRef = useRef(false);
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [directory, setDirectory] = useState<DirectoryListing | null>(null);
  const [directoryMotion, setDirectoryMotion] = useState<{ sequence: number; direction: 'enter' | 'exit' | 'switch'; active: boolean } | null>(null);
  const directoryMotionSequence = useRef(0);
  const [query, setQueryState] = useState('');
  const [searchScope, setSearchScope] = useState<'current' | 'all'>('current');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState('');
  const secondInsertExcerpt = useRef<(block: string) => boolean>(() => false);
  const primaryInsertExcerpt = useRef<(block: string) => boolean>(() => false);
  const [message, setMessage] = useState('');
  const [target, setTarget] = useState<ReaderAnchor | null>(null);
  const [closing, setClosing] = useState(false);
  const [pendingReaderSave, setPendingReaderSave] = useState<{ actionLabel: string; failure: ReaderSaveFailure; retry: () => Promise<void>; discard: () => Promise<void> } | null>(null);
  const [scrollMemory, setScrollMemory] = useState<MarkdownScrollMemory[]>([]);
  const [findCommand, setFindCommand] = useState<FindCommand | null>(null);
  const [fileContextMenu, setFileContextMenu] = useState<FileContextMenu | null>(null);
  const [trashCandidate, setTrashCandidate] = useState<WorkspaceDirectoryEntry | null>(null);
  const [inlineEntryEdit, setInlineEntryEdit] = useState<InlineEntryEdit | null>(null);
  const findCommandSequence = useRef(0);
  // Shared layout intent only; NoteWorkspace owns independent per-group opens.
  const openSequence = useRef(0);
  const directoryRequest = useRef(new LatestRequest()), searchRequest = useRef(new LatestRequest());
  const searchTimerRef = useRef<number | null>(null);
  const setRoot = useCallback((value: string) => { directoryRequest.current.invalidate(); searchRequest.current.invalidate(); setRootState(value); }, []);
  const setQuery = useCallback((value: string) => {
    if (searchTimerRef.current !== null) { window.clearTimeout(searchTimerRef.current); searchTimerRef.current = null; }
    searchRequest.current.invalidate();
    setQueryState(value);
    setResults([]);
    setSearchLoading(false);
    setSearchedQuery('');
  }, []);
  const sessionWriter = useRef(new SessionWriter());
  const sessionRecovery = useRef(new SessionRecovery());
  const settingsRef = useRef<HTMLDivElement>(null);
  const fileMenuTrigger = useRef<HTMLElement | null>(null);
  const settingsMotion = usePanelMotion(
    settingsOpen,
    motionReduced,
    '.975',
    () => settingsRef.current?.querySelector('button') || null,
    'scale',
    {
      enter: '--motion-overlay',
      exit: '--motion-exit',
      variant: isLiquidGlass ? 'liquid-morph' : 'default',
      origin: 'bottom-left',
    },
  );
  useOverlayFocus(settingsOpen && settingsMotion.present, settingsMotion.ref, { kind: 'popover', onDismiss: () => setSettingsOpen(false),
    returnFocus: () => settingsRef.current?.querySelector('button') || null });
  const inlineEntryInputRef = useRef<HTMLInputElement>(null);
  const newNoteGroup = useRef<NoteGroupId>('primary');
  const mutationBarrier = useRef(new MutationBarrier());
  const workspaceRef = useRef<NoteWorkspace | null>(null);
  if (!workspaceRef.current) workspaceRef.current = new NoteWorkspace(reader, mutationBarrier.current, setMessage);
  const workspace = workspaceRef.current;
  const workspaceVersion = useSyncExternalStore(workspace.subscribe, workspace.getSnapshot);
  const readerSessionRef = useRef<ReaderSession | null>(null);
  if (!readerSessionRef.current) readerSessionRef.current = new ReaderSession({
    openPdf: async path => {
      const [loaded] = await Promise.all([reader().openPdf(path), loadPdfPane()]);
      return loaded;
    },
    openEpub: async path => {
      const [loaded] = await Promise.all([reader().openEpub(path), loadEpubPane()]);
      return loaded;
    },
    savePdfMeta: input => reader().savePdfMeta(input), saveEpubMeta: input => reader().saveEpubMeta(input),
  }, setMessage);
  const readerSession = readerSessionRef.current;
  const readerSnapshot = useSyncExternalStore(readerSession.subscribe, readerSession.getSnapshot);
  const activePdf = readerSnapshot.pdf, activeEpub = readerSnapshot.epub;
  const page = readerSnapshot.page, scale = readerSnapshot.scale;
  const activeDoc = workspace.currentDocument();
  const noteSplit = layout === 'note' && workspace.groups.secondary.tabs.length > 0;
  const epubVisible = !!activeEpub && layout !== 'note';

  const secondNote = workspace.currentDocument('secondary')?.note || null;
  const noteRef = { current: activeDoc?.note || null };
  const activeNotePane = workspace.activeGroup;
  const setActiveNotePane = (pane: NoteGroupId) => workspace.activate(pane);
  const conflictDoc = [workspace.blockingDocument, activeDoc, ...[...workspace.documents.values()].filter(doc => doc.recoveryConflict)].find(doc => doc?.conflict || doc?.recoveryConflict) || null;
  const modalConflict = conflictDoc?.recoveryConflict?.note || conflictDoc?.conflict;
  useEffect(() => { if (modalConflict || workspace.pendingClose) setTrashCandidate(null); }, [modalConflict, workspace.pendingClose]);
  const openEntryRef = useRef<(file: WorkspaceFile, options?: { replaceCurrentNote?: boolean; skipUnsavedPrompt?: boolean; group?: NoteGroupId; pinned?: boolean; recoveryId?: string; discardReaderChanges?: boolean }) => Promise<void>>(async () => {});
  useEffect(() => workspace.subscribe(() => { sessionRecovery.current.capture(workspace.documents.values()); }), [workspace]);
  useEffect(() => {
    workspace.ready = sessionReady;
    const timer = window.setInterval(() => workspace.tick(), 250);
    return () => window.clearInterval(timer);
  }, [workspace, sessionReady]);
  useEffect(() => reader().onRefreshNote(() => {
    void requestNoteRefresh(workspace, { ready: sessionReady, blocked: closing || readerClosing || settingsOpen || !!pendingReaderSave || !!document.querySelector('[role="dialog"]'), layout, activeSurface: activeSurfaceRef.current }, setMessage);
  }), [workspace, sessionReady, layout, activeSurface, closing, readerClosing, settingsOpen, pendingReaderSave]);

  // A successful rename/delete leaves a short-lived barrier so delayed work
  // for the old document cannot recreate it. Once a path is explicitly
  // opened again, it belongs to a new document instance and the old barrier
  // must no longer apply.
  function releaseMutationBarrier(path: string) { mutationBarrier.current.release(path); }

  useEffect(() => {
    window.localStorage.setItem('zhaoye-reading-size', String(readingSize));
  }, [readingSize]);

  useEffect(() => {
    try { window.localStorage.setItem('zhaoye-note-font', noteBodyFont); }
    catch { setMessage('正文字体已更改，但无法保存；下次启动时可能恢复原设置。'); }
  }, [noteBodyFont]);

  useEffect(() => {
    if (!isSystemThemePreference(themePreference)) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    update(); media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [themePreference]);

  useEffect(() => {
    try { window.localStorage.setItem('zhaoye-theme', themePreference); }
    catch { setMessage('主题已更改，但无法保存；下次启动时可能恢复原设置。'); }
  }, [themePreference]);

  useEffect(() => {
    if (!systemLightTheme) return;
    try { window.localStorage.setItem(SYSTEM_LIGHT_THEME_KEY, systemLightTheme); }
    catch { setMessage('日间主题已更改，但无法保存；下次启动时可能恢复原设置。'); }
  }, [systemLightTheme]);

  useEffect(() => {
    if (!systemDarkTheme) return;
    try { window.localStorage.setItem(SYSTEM_DARK_THEME_KEY, systemDarkTheme); }
    catch { setMessage('夜间主题已更改，但无法保存；下次启动时可能恢复原设置。'); }
  }, [systemDarkTheme]);

  useEffect(() => {
    const unsubscribe = reader().onWindowState(setWindowState);
    void reader().getWindowState().then(setWindowState);
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (layout === 'note' || !activePdf || !!activeEpub) {
      delete appMotionRef.current?.dataset.pdfImmersive;
    }
  }, [layout, activePdf, activeEpub]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || !event.ctrlKey || event.metaKey || event.altKey) return;
      const mode = event.key.toLowerCase() === 'f' ? 'find' : event.key.toLowerCase() === 'h' ? 'replace' : null;
      if (!mode) return;
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('.note-pane[data-pane-id], [data-note-controls], [data-tabs-group]') : null;
      const pane = target?.dataset.paneId || target?.dataset.noteControls || target?.dataset.tabsGroup;
      if (pane !== 'primary' && pane !== 'secondary') return;
      event.preventDefault();
      event.stopPropagation();
      setActiveNotePane(pane);
      setFindCommand({ pane, mode, sequence: ++findCommandSequence.current });
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeNotePane]);

  useEffect(() => {
    if (!inlineEntryEdit) return;
    const frame = window.requestAnimationFrame(() => {
      inlineEntryInputRef.current?.focus();
      inlineEntryInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [inlineEntryEdit?.kind, inlineEntryEdit?.entry?.path, inlineEntryEdit?.error]);

  const loadDirectory = useCallback(async (workspaceRoot: string, path: string, motionDirection?: 'enter' | 'exit' | 'switch') => {
    const current = directoryRequest.current.begin();
    setFileContextMenu(null);
    setInlineEntryEdit(null);
    try {
      const listing = await reader().listDirectory({ root: workspaceRoot, directory: path });
      if (current()) {
        if (motionDirection) setDirectoryMotion({ sequence: ++directoryMotionSequence.current, direction: motionDirection, active: true });
        else setDirectoryMotion(current => current ? { ...current, active: false } : null);
        setDirectory(listing);
        const nextDirs = rememberRootDirectory(rootDirectoriesRef.current, workspaceRoot, listing.directory);
        if (resolveRootDirectory(rootDirectoriesRef.current, workspaceRoot) !== resolveRootDirectory(nextDirs, workspaceRoot)
          || Object.keys(nextDirs).length !== Object.keys(rootDirectoriesRef.current).length) {
          rootDirectoriesRef.current = nextDirs;
          setRootDirectories(nextDirs);
          if (settingsLoadedRef.current) void reader().updateSettings({ rootDirectories: nextDirs }).catch(() => {});
        }
        return true;
      }
      return false;
    } catch (error) { if (current()) throw error; return false; }
  }, []);

  useEffect(() => {
    if (!directoryMotion?.active) return;
    const sequence = directoryMotion.sequence;
    const timer = window.setTimeout(() => setDirectoryMotion(current => current?.sequence === sequence ? { ...current, active: false } : current), 380);
    return () => window.clearTimeout(timer);
  }, [directoryMotion]);

  const sessionSnapshot = useCallback((): ReaderSessionV3 => ({
    version: 3,
    root: root || null,
    currentDirectory: directory?.directory || null,
    layout,
    sidebar,
    splitAt,
    pendingNoteDocuments: sessionRecovery.current.snapshot(workspace.documents.values()),
    ...workspace.sessionFields(),
    ...readerSession.sessionFields(),
    scrollMemory,
  }), [root, directory, layout, sidebar, splitAt, workspaceVersion, readerSnapshot, scrollMemory]);

  const rememberScroll = useCallback((entry: MarkdownScrollMemory) => {
    if (mutationBarrier.current.has(entry.path)) return;
    setScrollMemory(current => upsertScrollMemory(current, entry));
  }, []);

  const saveSessionNow = useCallback(async (force = false) => {
    if (!sessionRecovery.current.initialized) { setMessage('尚未读取上次工作现场，已暂停覆盖恢复记录；请重新打开软件后重试。'); return false; }
    try { await sessionWriter.current.write(sessionSnapshot(), snapshot => reader().saveSession(snapshot), force); return true; }
    catch (error) { setMessage(`工作现场保存失败：${error instanceof Error ? error.message : String(error)}`); return false; }
  }, [sessionSnapshot]);

  useEffect(() => {
    void (async () => {
      const fromPath = (path: string): WorkspaceFile => ({ path, name: path.split(/[\\/]/).pop() || path, relative: path, type: /\.pdf$/i.test(path) ? 'pdf' : /\.epub$/i.test(path) ? 'epub' : 'md' });
      const warn = (text: string) => setMessage(previous => previous ? `${previous}；${text}` : text);
      try {
        const [launch, settings] = await Promise.all([reader().getLaunchItems(), reader().getSettings()]);
        if (settings.settingsReadFailed === true) throw new Error(settings.warning || '无法读取上次工作现场，已保留原恢复记录。');
        sessionRecovery.current.seed(settings.session);
        if (settings.warning) warn(settings.warning);
        const session = !launch.root && !launch.files.length ? settings.session : null;
        const initialRoots = launch.root ? mergeFolderRoot(settings.roots || [], launch.root) : (settings.roots || []);
        const initialRootDirs = settings.rootDirectories || {};
        setRoots(initialRoots);
        rootDirectoriesRef.current = initialRootDirs;
        setRootDirectories(initialRootDirs);
        settingsLoadedRef.current = true;
        if (settings.appearanceTheme !== resolvedThemeRef.current) {
          void reader().updateSettings?.({ appearanceTheme: resolvedThemeRef.current }).catch(() => {});
        }
        const savedRoot = session?.root || settings.roots?.[0] || '';
        const shouldWarmPdf = launch.files[0]?.type === 'pdf' || (!launch.root && !launch.files.length && !!settings.session?.activePdf);
        const shouldWarmEpub = launch.files[0]?.type === 'epub' || (!launch.root && !launch.files.length && !!settings.session?.activeEpub);
        if (shouldWarmPdf) void loadPdfPane().catch(() => {});
        if (shouldWarmEpub) void loadEpubPane().catch(() => {});
        const loadSavedRoot = async () => {
          if (!savedRoot) return false;
          const currentDirectory = session?.currentDirectory || resolveRootDirectory(initialRootDirs, savedRoot);
          try {
            await loadDirectory(savedRoot, currentDirectory);
            setRootState(savedRoot);
            return true;
          } catch {
            try {
              await loadDirectory(savedRoot, savedRoot);
              setRootState(savedRoot);
              if (currentDirectory !== savedRoot) warn('上次打开的文件夹已失效，已回到资料根目录');
              return true;
            } catch {
              warn('上次资料文件夹不可用，已跳过');
              return false;
            }
          }
        };
        if (launch.files.length) {
          setFiles(previous => [...launch.files, ...previous.filter(old => !launch.files.some(item => item.path === old.path))]);
          const directoryTask = launch.root
            ? (setRoot(launch.root), setFiles(launch.files), loadDirectory(launch.root, launch.root))
            : loadSavedRoot();
          const openLaunchFilesTask = (async () => {
            // One initial request only: a second automatic open could override
            // a sidebar choice made while the first recovery check was pending.
            const opening = openSequence.current + 1;
            await openEntry(launch.files[0], { replaceCurrentNote: !!launch.root });
            if (!launch.root) {
              for (const file of launch.files.slice(1).filter(file => file.type === 'md')) {
                if (openSequence.current !== opening) break;
                try { await sessionRecovery.current.open(workspace, file.path, 'primary', true); }
                catch { warn(`笔记不可用，恢复记录已保留：${file.name}`); }
              }
              if (openSequence.current === opening && launch.files[0].type === 'md') {
                const first = workspace.groups.primary.tabs.find(tab => tab.document?.note.path === launch.files[0].path);
                if (first) workspace.activate('primary', first.id);
              }
            }
          })();
          await Promise.all([directoryTask, openLaunchFilesTask]);
        } else if (launch.root) {
          setRoot(launch.root); setFiles(launch.files); await loadDirectory(launch.root, launch.root);
        } else if (session) {
          setSidebar(session.sidebar); setSplitAt(session.splitAt);
          setScrollMemory(session.version !== 1 ? session.scrollMemory : []);
          const restoring = openSequence.current;
          const openReaderTask = (async () => {
            if (openSequence.current !== restoring) return;
            if (session.activePdf) {
              try {
                const result = await readerSession.open(session.activePdf.path, 'pdf', { name: fromPath(session.activePdf.path).name, page: session.activePdf.page, scale: session.activePdf.scale });
                if (result.status === 'save-failed') warn('上次阅读状态尚未保存，已保留当前会话');
              } catch { warn(`上次 PDF 不可用，已跳过：${fromPath(session.activePdf.path).name}`); }
            } else if (session.activeEpub) {
              try {
                const result = await readerSession.open(session.activeEpub, 'epub', { name: fromPath(session.activeEpub).name });
                if (result.status === 'opened' && result.warnings?.length) warn(result.warnings.join('；'));
              } catch { warn(`上次 EPUB 不可用，已跳过：${fromPath(session.activeEpub).name}`); }
            }
          })();
          const restoreWorkspaceTask = (async () => {
            await workspace.restore(session);
            sessionRecovery.current.snapshot(workspace.documents.values());
          })();
          const [rootLoaded] = await Promise.all([loadSavedRoot(), restoreWorkspaceTask, openReaderTask]);
          if (!rootLoaded && settings.recentFiles?.length) setFiles(settings.recentFiles.map(fromPath));
          if (openSequence.current === restoring) { setLayout(session.layout); setActiveSurface(session.layout === 'read' ? 'reader' : 'note'); }
        } else {
          const rootLoaded = await loadSavedRoot();
          if (!rootLoaded && settings.recentFiles?.length) setFiles(settings.recentFiles.map(fromPath));
        }
      } catch (error) { setMessage(`恢复上次位置失败：${error instanceof Error ? error.message : String(error)}`); }
      finally { setSessionReady(true); }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadDirectory]);

  useEffect(() => {
    let opening = Promise.resolve();
    return reader().onOpenLaunchItems(items => {
      opening = opening.then(async () => {
        if (items.root) {
          setRoots(previous => mergeFolderRoot(previous, items.root!));
          setRoot(items.root); setFiles(items.files); setResults([]); setQuery('');
          await loadDirectory(items.root, items.root);
        } else if (items.files.length) {
          setFiles(previous => [...items.files, ...previous.filter(old => !items.files.some(item => item.path === old.path))]);
        }
        if (items.files[0]) {
          const opening = openSequence.current + 1, group = workspace.activeGroup;
          await openEntryRef.current(items.files[0], { skipUnsavedPrompt: true, group });
          if (!items.root) {
            for (const file of items.files.slice(1).filter(file => file.type === 'md')) {
              if (openSequence.current !== opening) break;
              try { await sessionRecovery.current.open(workspace, file.path, group, true); }
              catch { setMessage(`笔记不可用，恢复记录已保留：${file.name}`); }
            }
            if (openSequence.current === opening && items.files[0].type === 'md') {
              const first = workspace.groups[group].tabs.find(tab => tab.document?.note.path === items.files[0].path);
              if (first) workspace.activate(group, first.id);
            }
          }
        }
      }).catch(error => setMessage(`无法打开：${error instanceof Error ? error.message : String(error)}`));
    });
  }, [loadDirectory]);

  useEffect(() => {
    if (!sessionReady) return;
    const timeout = window.setTimeout(() => void saveSessionNow(), 300);
    return () => window.clearTimeout(timeout);
  }, [sessionReady, saveSessionNow]);

  useEffect(() => {
    if (!sessionReady) return;
    const timer = window.setTimeout(() => {
      void import('./readers/PdfPane').then(mod => mod.warmPdfWorker()).catch(() => {});
    }, 400);
    return () => window.clearTimeout(timer);
  }, [sessionReady]);

  const promptReaderSaveFailure = useCallback((actionLabel: string, retry: () => Promise<void>, discard: () => Promise<void>) => {
    const activeReader = readerSession.currentPdf() || readerSession.currentEpub();
    const failure: ReaderSaveFailure = readerSession.lastSaveFailure() || {
      kind: readerSession.currentEpub() ? 'epub' : 'pdf',
      name: activeReader?.name || '当前资料',
      path: activeReader?.path || '',
      reason: '阅读进度或标注尚未写入原文件所在位置。',
    };
    setPendingReaderSave({ actionLabel, failure, retry, discard });
  }, [readerSession]);

  const finishClosing = useCallback(async (options: { discardReaderChanges?: boolean } = {}) => {
    const release = workspace.beginCommit();
    if (!release) { setMessage('正在执行文件操作或保存，请稍候再试关闭。'); return; }
    setClosing(true);
    let confirmed = false;
    let keepClosingForConflict = false;
    try {
      if (!(await workspace.saveAll())) {
        keepClosingForConflict = !!(workspace.blockingDocument?.conflict || workspace.blockingDocument?.recoveryConflict);
        return;
      }
      if (options.discardReaderChanges) {
        readerSession.discardFailedWrites();
      } else if (!(await readerSession.flush())) {
        promptReaderSaveFailure('关闭软件', async () => { await finishClosing(); }, async () => { await finishClosing({ discardReaderChanges: true }); });
        return;
      }
      setPendingReaderSave(null);
      if (sessionRecovery.current.initialized && !(await saveSessionNow(true))) return;
      // Keep input frozen through the actual OS close, not just until saves return.
      reader().confirmClose(); confirmed = true;
    } catch (error) { setMessage(`关闭前保存失败，内容仍保留：${String(error)}`); }
    finally { if (!confirmed) { release(); if (!keepClosingForConflict) setClosing(false); } }
  }, [workspace, readerSession, saveSessionNow, promptReaderSaveFailure]);
  useEffect(() => reader().onAppClosing(() => void finishClosing()), [finishClosing]);

  async function openEntry(file: WorkspaceFile, options: { replaceCurrentNote?: boolean; skipUnsavedPrompt?: boolean; group?: NoteGroupId; pinned?: boolean; recoveryId?: string; discardReaderChanges?: boolean } = {}) {
    if (workspace.committing) return;
    const group = options.group || workspace.activeGroup;
    const request = ++openSequence.current;
    if (file.type === 'md') {
      try {
        const tab = await sessionRecovery.current.open(workspace, file.path, group, options.pinned ?? !options.replaceCurrentNote, options.recoveryId, async () => {
          if (options.discardReaderChanges) readerSession.discardFailedWrites();
          else if (!(await readerSession.flush())) {
            promptReaderSaveFailure('切换资料', async () => { await openEntry(file, options); }, async () => { await openEntry(file, { ...options, discardReaderChanges: true }); });
            return false;
          }
          releaseMutationBarrier(file.path); return true;
        });
        if (tab && request === openSequence.current) { setPendingReaderSave(null); setLayout('note'); setActiveSurface('note'); }
      }
      catch (error) { setMessage(`无法打开：${String(error)}`); }
      return;
    }
    try {
      if (request !== openSequence.current) return;
      const result = await readerSession.open(file.path, file.type, { name: file.name, discardPreviousChanges: options.discardReaderChanges });
      if (request !== openSequence.current || result.status === 'superseded') return;
      if (result.status === 'save-failed') {
        promptReaderSaveFailure('切换资料', async () => { await openEntry(file, options); }, async () => { await openEntry(file, { ...options, discardReaderChanges: true }); });
        return;
      }
      setPendingReaderSave(null);
      if (result.status === 'opened' && result.warnings?.length) setMessage(result.warnings.join('；'));
      setLayout(workspace.currentDocument() ? 'split' : 'read');
      setActiveSurface('reader');
    } catch (error) { setMessage(`无法打开：${String(error)}`); }
  }
  openEntryRef.current = openEntry;
  async function closeEpub() {
    const epub = readerSession.currentEpub();
    if (!epub || readerCloseFlight.current || workspace.committing) return;
    readerCloseFlight.current = true; setReaderClosing(true);
    const request = ++openSequence.current;
    try {
      if (!(await readerSession.close(epub, () => {
        if (request === openSequence.current) { setTarget(null); setLayout('note'); setActiveSurface('note'); }
      }))) {
        if (request === openSequence.current) setMessage('阅读进度或标注尚未保存成功，资料仍保留，请重试关闭。');
        return;
      }
    } catch (error) { setMessage(`关闭资料前保存失败，资料仍保留：${String(error)}`); }
    finally { readerCloseFlight.current = false; setReaderClosing(false); }
  }
  async function changeLayout(next: Layout, options?: { discardReaderChanges?: boolean }) {
    if (next === layout) return;
    const request = ++openSequence.current;
    if (options?.discardReaderChanges) {
      readerSession.discardFailedWrites();
    } else if (next === 'note' && !(await readerSession.flush())) {
      promptReaderSaveFailure('切换视图', async () => { await changeLayout(next); }, async () => { await changeLayout(next, { discardReaderChanges: true }); });
      return;
    }
    if (request === openSequence.current) { setPendingReaderSave(null); layoutMotionRequested.current = true; setLayout(next); setActiveSurface(next === 'read' ? 'reader' : 'note'); }
  }
  async function switchWorkspaceRoot(nextRoot: string) {
    if (!nextRoot) return;
    if (filePathKey(nextRoot) === filePathKey(root)) {
      try { await loadDirectory(root, directory?.directory || root); }
      catch (error) { setMessage(`刷新目录失败：${error instanceof Error ? error.message : String(error)}`); }
      return;
    }
    const targetDir = resolveRootDirectory(rootDirectoriesRef.current, nextRoot);
    try {
      const applied = await loadDirectory(nextRoot, targetDir, 'switch');
      if (!applied) return;
      setRootState(nextRoot);
      searchRequest.current.invalidate();
      if (searchScope === 'current') { setResults([]); setSearchedQuery(''); }
    } catch {
      if (targetDir !== nextRoot) {
        try {
          const applied = await loadDirectory(nextRoot, nextRoot, 'switch');
          if (!applied) return;
          setRootState(nextRoot);
          searchRequest.current.invalidate();
          if (searchScope === 'current') { setResults([]); setSearchedQuery(''); }
          setMessage('上次浏览的子文件夹已失效，已回到根目录');
          return;
        } catch { /* fall through */ }
      }
      setMessage('无法打开该文件夹，可能已被移动或删除');
    }
  }
  async function openWorkspace() {
    const selected = await reader().chooseWorkspace();
    if (!selected) return;
    setRoots(previous => selected.roots?.length ? selected.roots : mergeFolderRoot(previous, selected.path));
    setFiles(selected.files);
    setResults([]);
    setQuery('');
    const targetDir = resolveRootDirectory(rootDirectoriesRef.current, selected.path);
    try {
      const applied = await loadDirectory(selected.path, targetDir, 'switch');
      if (applied) setRootState(selected.path);
    } catch {
      const applied = await loadDirectory(selected.path, selected.path, 'switch');
      if (applied) setRootState(selected.path);
    }
  }
  async function removeWorkspaceRoot(targetRoot: string) {
    const preserveFiles = [...new Set([
      ...[...workspace.documents.values()].map(doc => doc.note.path),
      activePdf?.path,
      activeEpub?.path,
    ].filter((item): item is string => typeof item === 'string' && item.length > 0))];
    try {
      const updated = await reader().removeWorkspaceRoot({ root: targetRoot, preserveFiles });
      const { nextActiveRoot } = removeFolderRoot(roots, root, targetRoot);
      const nextRoots = updated.roots || [];
      const nextDirs = updated.rootDirectories || {};
      setRoots(nextRoots);
      rootDirectoriesRef.current = nextDirs;
      setRootDirectories(nextDirs);
      if (nextRoots.length < 2) setSearchScope('current');
      if (filePathKey(targetRoot) === filePathKey(root)) {
        const fallback = nextActiveRoot && nextRoots.some(item => filePathKey(item) === filePathKey(nextActiveRoot))
          ? nextActiveRoot
          : (nextRoots[0] || '');
        if (fallback) {
          await switchWorkspaceRoot(fallback);
        } else {
          setRoot('');
          setDirectory(null);
          setResults([]);
          setSearchedQuery('');
          const latest = await reader().getSettings().catch(() => null);
          if (latest?.recentFiles?.length) {
            setFiles(latest.recentFiles.map(file => ({ path: file, name: file.split(/[\\/]/).pop() || file, relative: file, type: /\.pdf$/i.test(file) ? 'pdf' : /\.epub$/i.test(file) ? 'epub' : 'md' })));
          } else {
            setFiles([]);
          }
        }
      }
      setMessage(`已从列表移除“${folderBaseName(targetRoot)}”（硬盘原文件未删除）`);
    } catch (error) {
      setMessage(`移除文件夹失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  function beginInline(kind: 'note' | 'folder', parentPath = directory?.directory || root) {
    if (kind === 'note') newNoteGroup.current = workspace.activeGroup;
    if (!parentPath) { setMessage('请先打开资料文件夹'); return; }
    setSidebar(true); setFileContextMenu(null); setInlineEntryEdit({ kind, parentPath, value: kind === 'note' ? '新笔记.md' : '新建文件夹' });
  }
  function beginRename(entry: WorkspaceDirectoryEntry) {
    setFileContextMenu(null); setInlineEntryEdit({ kind: 'rename', entry, parentPath: pathDir(entry.path), value: entry.kind === 'file' ? entry.name.replace(/\.(md|markdown|pdf|epub)$/i, '') : entry.name });
  }
  function remapWorkspacePath(oldPath: string, newPath: string) {
    const remap = (value: string) => remapDescendantPath(value, oldPath, newPath);
    sessionRecovery.current.remap(oldPath, newPath, () => workspace.remap(oldPath, newPath));
    readerSession.remapPath(oldPath, newPath);
    setFiles(items => items.map(item => {
      const next = remap(item.path);
      if (next === item.path) return item;
      return { ...item, path: next, name: next.split(/[\\/]/).pop() || item.name,
        relative: sameOrDescendantPath(next, root) ? next.slice(root.length).replace(/^[\\/]+/, '') : next };
    }));
    setDirectory(value => value && sameOrDescendantPath(value.directory, oldPath) ? { ...value, directory: remap(value.directory), parent: value.parent ? remap(value.parent) : null, breadcrumbs: value.breadcrumbs.map(item => ({ ...item, path: remap(item.path) })) } : value);
    const remapped = remapFolderRoots(roots, rootDirectoriesRef.current, oldPath, newPath);
    rootDirectoriesRef.current = remapped.rootDirectories;
    setRootDirectories(remapped.rootDirectories);
    setScrollMemory(items => items.map(item => sameOrDescendantPath(item.path, oldPath) ? { ...item, path: remap(item.path) } : item));
  }
  async function commitInline() {
    const edit = inlineEntryEdit; if (!edit || edit.busy) return;
    const targetGroup = newNoteGroup.current;
    const parentPath = edit.parentPath || directory?.directory || root; if (!parentPath) return;
    const release = edit.kind === 'rename' ? workspace.beginCommit() : undefined;
    if (release === null) return;
    setInlineEntryEdit({ ...edit, busy: true, error: undefined });
    try {
      if (edit.kind === 'rename' && edit.entry) {
        const oldPath = edit.entry.path, startDirectory = directory?.directory || root;
        if (!(await workspace.saveAll())) { setInlineEntryEdit({ ...edit, busy: false }); return; }
        if (!(await readerSession.flush())) { setMessage('阅读进度或标注尚未保存成功，请重试后重命名。'); setInlineEntryEdit({ ...edit, busy: false }); return; }
        mutationBarrier.current.block(oldPath);
        const renamed = await reader().renameEntry({ path: edit.entry.path, name: edit.value });
        const newPath = renamed.path;
        const remap = (value: string) => remapDescendantPath(value, oldPath, newPath);
        remapWorkspacePath(oldPath, newPath);
        if (sameOrDescendantPath(oldPath, newPath)) releaseMutationBarrier(newPath);
        else mutationBarrier.current.releaseExact(newPath);
        setInlineEntryEdit(null); try { await loadDirectory(root, sameOrDescendantPath(startDirectory, oldPath) ? remap(startDirectory) : startDirectory); } catch (error) { setMessage(`刷新目录失败：${error instanceof Error ? error.message : String(error)}`); }
      } else if (edit.kind === 'note') {
        const loaded = await reader().createNoteAt({ directory: parentPath, name: edit.value, initialContent: '# 新笔记\n\n' });
        setInlineEntryEdit(null); await loadDirectory(root, parentPath); await openEntry({ path: loaded.path, name: loaded.path.split(/[\\/]/).pop() || edit.value, relative: loaded.path, type: 'md' }, { group: targetGroup });
      } else {
        await reader().createFolderAt({ directory: parentPath, name: edit.value }); setInlineEntryEdit(null); await loadDirectory(root, parentPath);
      }
    } catch (error) { if (edit.entry) releaseMutationBarrier(edit.entry.path); setInlineEntryEdit({ ...edit, busy: false, error: error instanceof Error ? error.message : String(error) }); }
    finally { release?.(); }
  }
  function pathDir(value: string) { return value.replace(/[\\/][^\\/]*$/, '') || value; }
  async function deleteEntry(entry: WorkspaceDirectoryEntry) {
    const release = workspace.beginCommit(); if (!release) return false;
    const oldPath = entry.path, startDirectory = directory?.directory || root;
    try {
      if (!(await workspace.saveAll())) return false;
      if (!(await readerSession.flush())) { setMessage('阅读进度或标注尚未保存成功，请重试后移入回收站。'); return false; }
      mutationBarrier.current.block(oldPath);
      await reader().trashEntry(oldPath); const affected = (value: string) => sameOrDescendantPath(value, oldPath); workspace.forget(oldPath); readerSession.forgetPath(oldPath); setFiles(items => items.filter(item => !affected(item.path))); setScrollMemory(items => items.filter(item => !affected(item.path))); try { await loadDirectory(root, startDirectory); } catch (error) { setMessage(`刷新目录失败：${error instanceof Error ? error.message : String(error)}`); }
      return true;
    }
    catch (error) { releaseMutationBarrier(oldPath); setMessage(`删除失败：${error instanceof Error ? error.message : String(error)}`); return false; }
    finally { release(); /* retain successful tombstone; remove only on backend failure */ }
  }
  async function openFiles(group = workspace.activeGroup) {
    const selected = await reader().chooseFiles();
    if (!selected.length) return;
    setFiles(previous => [...selected, ...previous.filter(old => !selected.some(item => item.path === old.path))]);
    for (const file of selected.filter(file => file.type === 'md')) {
      try { await sessionRecovery.current.open(workspace, file.path, group, true); }
      catch { setMessage(`笔记不可用，恢复记录已保留：${file.name}`); }
    }
    await openEntry(selected[0], { group });
  }
  async function openBrowserEntry(entry: WorkspaceDirectoryEntry, pinned = false) {
    if (entry.kind === 'folder') {
      try { await loadDirectory(root, entry.path, 'enter'); setResults([]); } catch (error) { setMessage(`无法打开文件夹：${String(error)}`); }
      return;
    }
    await openEntry(entry, { replaceCurrentNote: !pinned, pinned });
  }
  async function openNoteInSecondary(file: WorkspaceFile) {
    if (file.type !== 'md') return;
    const request = ++openSequence.current;
    const alongsideReader = !!(activePdf || activeEpub) && layout !== 'note';
    const group = alongsideReader ? workspace.activeGroup : 'secondary';
    try { releaseMutationBarrier(file.path); const tab = await sessionRecovery.current.open(workspace, file.path, group, true); if (tab && request === openSequence.current) setLayout(alongsideReader ? 'split' : 'note'); }
    catch (error) { setMessage(`无法在右栏打开：${String(error)}`); }
  }
  async function runSearch(searchTerm = query, scope = searchScope) {
    if (searchTimerRef.current !== null) { window.clearTimeout(searchTimerRef.current); searchTimerRef.current = null; }
    const trimmed = searchTerm.trim();
    const current = searchRequest.current.begin();
    const searchAll = scope === 'all' && roots.length >= 2;
    if ((!root && !searchAll) || !trimmed) { setResults([]); setSearchLoading(false); setSearchedQuery(''); return; }
    setSearchLoading(true);
    try {
      const nextResults = searchAll
        ? await reader().search({ roots, query: searchTerm })
        : await reader().search({ root, query: searchTerm });
      if (current()) { setResults(nextResults); setSearchedQuery(trimmed); }
    } catch (error) {
      if (current()) setMessage(`搜索失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (current()) setSearchLoading(false);
    }
  }
  async function persistPdfChange(active: ActivePdf, change: (current: PdfMeta) => PdfMeta) {
    return readerSession.updatePdf(change, active);
  }
  function excerptTarget() {
    const target = workspace.captureExcerptTarget();
    if (!target) { setMessage('请先打开笔记并处理保存或恢复冲突。'); return null; }
    const insertRef = target.group === 'primary' ? primaryInsertExcerpt : secondInsertExcerpt;
    return { ...target, insert: (block: string) => target.valid() && insertRef.current(block) };
  }
  const runSearchRef = useRef(runSearch);
  runSearchRef.current = runSearch;
  useEffect(() => {
    const searchAll = searchScope === 'all' && roots.length >= 2;
    if ((!root && !searchAll) || !query.trim()) return;
    searchTimerRef.current = window.setTimeout(() => {
      searchTimerRef.current = null;
      void runSearchRef.current(query, searchScope);
    }, 240);
    return () => {
      if (searchTimerRef.current !== null) { window.clearTimeout(searchTimerRef.current); searchTimerRef.current = null; }
    };
  }, [root, query, searchScope, roots]);
  const onPdfTextAction: PdfTextActionHandler = async (selection, action) => {
    const pdf = readerSession.currentPdf();
    const sessionGeneration = readerSession.currentGeneration();
    const current = () => readerSession.currentGeneration() === sessionGeneration && !!pdf && readerSession.isCurrentPdf(pdf) && pdf.data === selection.documentKey && pdf.meta.id === selection.pdfId && pdf.path === selection.path;
    if (!current() || !pdf) return { done: false, saved: false, inserted: false, error: 'PDF 已切换，未处理过期选区。' };
    const target = action === 'highlight' ? null : excerptTarget();
    if (action !== 'highlight' && !target) return { done: false, saved: false, inserted: false, error: '请先打开可写入的笔记。' };
    return createPdfTextAction(selection, action, {
      sourceCurrent: current, targetCurrent: () => !!target?.valid(),
      save: annotations => persistPdfChange(pdf, meta => ({ ...meta, page: readerSession.getSnapshot().page, annotations: [...meta.annotations, ...annotations.filter(item => !meta.annotations.some(old => old.id === item.id))] })),
      insert: async parts => {
        if (!target || !target.valid() || !current()) return false;
        const source = await reader().makeAnchorPath({ fromFile: target.path, toFile: pdf.path });
        if (!target.valid() || !current()) return false;
        const block = parts.map(part => {
          const anchor: PdfAnchor = { pdfId: pdf.meta.id, page: part.page, rotation: part.rotation, rects: part.rects, quote: part.quote, source };
          const link = `#reader-anchor-${encodeReaderAnchor(anchor)}`;
          return `> ${part.quote.replace(/\n/g, '\n> ')}\n\n> 来源：《${pdf.name}》 · 第 ${part.page} 页 · [回到原文](${link})`;
        }).join('\n\n');
        if (!target.insert(block)) return false;
        workspace.pin(target.tab!); workspace.activate(target.group); setLayout('split');
        return true;
      },
    })();
  };
  const epubExcerptFailure = (failure: ExcerptFlowFailure, error?: unknown, saved = false) => {
    const detail = error instanceof Error ? error.message : String(error);
    if (failure === 'source-changed') return saved ? 'EPUB 标注已保存，但来源已切换；请返回原书后重试摘录。' : 'EPUB 已切换，未处理过期摘录。';
    if (failure === 'target-changed') return saved ? 'EPUB 标注已保存，但目标笔记已切换；请返回原笔记后重试摘录。' : '目标笔记已切换或暂不可写入，未插入摘录。';
    if (failure === 'save-failed') return 'EPUB 标注保存失败，请重试。';
    if (failure === 'insert-failed') return saved ? 'EPUB 标注已保存，摘录未插入；可以仅重试摘录。' : 'EPUB 摘录未插入，请重试。';
    return `${saved ? 'EPUB 标注已保存，摘录未完成：' : failure === 'save-error' ? 'EPUB 标注保存失败：' : 'EPUB 摘录插入失败：'}${detail}`;
  };
  function createEpubExcerptFlow(anchor: EpubAnchor, quote: string, comment: string, save?: (book: ActiveEpub) => Promise<boolean>) {
    const book = readerSession.currentEpub();
    const sessionGeneration = readerSession.currentGeneration();
    const sourceCurrent = () => readerSession.currentGeneration() === sessionGeneration && !!book && readerSession.isCurrentEpub(book) && book.meta.id === anchor.epubId;
    const target = excerptTarget();
    const insert = async () => {
      if (!book || !target || !sourceCurrent() || !target.valid()) return false;
      const source = await reader().makeAnchorPath({ fromFile: target.path, toFile: book.path });
      if (!sourceCurrent() || !target.valid()) return false;
      const link = `#reader-anchor-${encodeReaderAnchor({ ...anchor, source })}`;
      const quotation = quote ? `> ${quote.replace(/\n+/g, '\n> ')}\n\n` : '';
      const commentLine = comment.trim() ? `> 批注：${comment.trim().replace(/\n+/g, ' ')}\n\n` : '';
      const block = `${quotation}${commentLine}> 来源：《${formatEpubAnchor(anchor, book.name)}》 · [回到原文](${link})`;
      if (!target.insert(block)) return false;
      workspace.pin(target.tab!); workspace.activate(target.group); setLayout('split');
      return true;
    };
    return createExcerptFlow({
      sourceCurrent,
      targetCurrent: () => !!target?.valid(),
      save: save && book ? () => save(book) : undefined,
      insert,
      message: epubExcerptFailure,
    });
  }
  async function saveEpubSelection(annotation: EpubAnnotation, excerpt: boolean): Promise<ExcerptFlowResult> {
    const book = readerSession.currentEpub();
    const anchor: EpubAnchor = { epubId: book?.meta.id || '', cfiRange: annotation.cfiRange,
      quote: annotation.quote, annotationId: annotation.id, chapterHref: annotation.chapterHref, chapterLabel: annotation.chapterLabel };
    const persistAnnotation = (source: ActiveEpub) => readerSession.updateEpub(current => current.annotations.some(item => item.id === annotation.id)
      ? current : { ...current, annotations: [...current.annotations, annotation] }, source);
    const run = excerpt
      ? createEpubExcerptFlow(anchor, annotation.quote, annotation.comment || '', persistAnnotation)
      : createExcerptFlow({
        sourceCurrent: () => !!book && readerSession.isCurrentEpub(book),
        save: () => book ? persistAnnotation(book) : Promise.resolve(false),
        message: epubExcerptFailure,
      });
    return run();
  }
  function capturePdfExcerpt(expected: ActivePdf): PdfExcerptContext | null {
    const pdf = readerSession.currentPdf();
    if (!pdf || !readerSession.isCurrentPdf(expected)) return null;
    const sessionGeneration = readerSession.currentGeneration();
    const target = workspace.currentDocument() ? excerptTarget() : null;
    if (workspace.currentDocument() && !target) return null;
    const sourceCurrent = () => readerSession.currentGeneration() === sessionGeneration && readerSession.isCurrentPdf(pdf);
    return { sourcePath: pdf.path, sourceCurrent, target: target ? {
      path: target.path, valid: target.valid,
      insert: async (asset, anchor, quote) => {
        if (!sourceCurrent() || !target.valid() || anchor.pdfId !== pdf.meta.id) return false;
        const source = await reader().makeAnchorPath({ fromFile: target.path, toFile: pdf.path });
        if (!sourceCurrent() || !target.valid()) return false;
        const link = `#reader-anchor-${encodeReaderAnchor({ ...anchor, source })}`;
        const image = asset ? `![PDF 第 ${anchor.page} 页摘录](${asset})\n\n` : '';
        const quotation = quote ? `> ${quote.replace(/\n+/g, '\n> ')}\n\n` : '';
        if (!target.insert(`${image}${quotation}> 来源：《${pdf.name}》 · 第 ${anchor.page} 页 · [回到原文](${link})`)) return false;
        workspace.pin(target.tab); workspace.activate(target.group); setLayout('split');
        return true;
      },
    } : null };
  }
  async function insertEpubExcerpt(anchor: EpubAnchor, quote: string, comment: string): Promise<ExcerptFlowResult> {
    const run = createEpubExcerptFlow(anchor, quote, comment);
    return run();
  }
  async function jumpTo(anchor: ReaderAnchor, fromNotePath = noteRef.current?.path) {
    const request = ++openSequence.current;
    const isCurrentRequest = () => request === openSequence.current;
    try {
      if (isEpubAnchor(anchor)) {
        let epub = readerSession.currentEpub();
        if (!epub || epub.meta.id !== anchor.epubId) {
          let path = anchor.source && fromNotePath ? await reader().resolveAnchorPath({ fromFile: fromNotePath, storedPath: anchor.source, epubId: anchor.epubId }) : null;
          if (!isCurrentRequest()) return;
          if (!path) path = await reader().chooseEpubRelocation({ epubId: anchor.epubId });
          if (!path) { setMessage('没有找到原 EPUB。请选择内容相同的电子书重新定位。'); return; }
          if (!isCurrentRequest()) return;
          const result = await readerSession.open(path, 'epub', { expectedId: anchor.epubId });
          if (!isCurrentRequest() || result.status === 'superseded') return;
          if (result.status === 'save-failed') { setMessage('阅读进度或标注尚未保存成功，请重试后跳转。'); return; }
          if (result.status === 'identity-mismatch') { setMessage('所选 EPUB 与摘录时的文件内容不同，未跳转。'); return; }
          if (result.status === 'opened' && result.warnings?.length) setMessage(result.warnings.join('；'));
          epub = readerSession.currentEpub();
        }
        if (!isCurrentRequest()) return;
        setTarget(anchor); setLayout(noteRef.current || secondNote ? 'split' : 'read'); setActiveSurface('reader');
        window.setTimeout(() => setTarget(current => current === anchor ? null : current), 8000);
        return;
      }
      const pdfAnchor = anchor as PdfAnchor;
      let pdf = activePdf;
      if (!pdf || pdf.meta.id !== pdfAnchor.pdfId) {
        let path = pdfAnchor.source && fromNotePath ? await reader().resolveAnchorPath({ fromFile: fromNotePath, storedPath: pdfAnchor.source, pdfId: pdfAnchor.pdfId }) : null;
        if (!isCurrentRequest()) return;
        if (!path) path = await reader().chooseRelocation({ pdfId: pdfAnchor.pdfId });
        if (!path) { setMessage('没有找到原 PDF。请选择内容相同的文件重新定位。'); return; }
        if (!isCurrentRequest()) return;
        const result = await readerSession.open(path, 'pdf', { expectedId: pdfAnchor.pdfId, page: pdfAnchor.page });
        if (!isCurrentRequest() || result.status === 'superseded') return;
        if (result.status === 'save-failed') { setMessage('阅读进度或标注尚未保存成功，请重试后跳转。'); return; }
        if (result.status === 'identity-mismatch') { setMessage('所选 PDF 与摘录时的文件内容不同，未跳转。'); return; }
        pdf = readerSession.currentPdf();
      }
      if (!isCurrentRequest()) return;
      readerSession.setPage(pdfAnchor.page); setTarget(pdfAnchor); setLayout('split');
      window.setTimeout(() => setTarget(current => current === pdfAnchor ? null : current), 8000);
    } catch (error) { setMessage(`无法回到原文：${error instanceof Error ? error.message : String(error)}`); }
  }
  async function resolveConflict(choice: 'mine' | 'disk' | 'copy') {
    const doc = conflictDoc; if (!doc) return;
    try {
      const okay = choice === 'mine' ? await doc.keepMine() : choice === 'disk' ? (await doc.useDisk(), true) : await workspace.saveAs(doc);
      if (okay) { workspace.blockingDocument = null; if (workspace.pendingClose) await workspace.finishPendingClose(); if (closing) await finishClosing(); workspace.notify(); }
      else { workspace.blockingDocument = doc; workspace.notify(); }
    } catch (error) { setMessage(`处理冲突失败：${String(error)}`); }
  }
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (workspace.committing) return;
      if (event.isComposing || event.keyCode === 229 || !event.ctrlKey || event.altKey || event.metaKey || document.querySelector('[role="dialog"]') || settingsOpen) return;
      if (layout === 'read') return;
      if (activeSurface === 'reader' && activeEpub && layout === 'split') {
        if (event.key.toLowerCase() === 'w' && !event.shiftKey) { event.preventDefault(); event.stopPropagation(); void closeEpub(); }
        return;
      }
      if (event.key.toLowerCase() === 's' && !event.shiftKey && !event.defaultPrevented && (event.target as Element)?.closest?.('.note-workspace-bar')) {
        const doc = workspace.currentDocument(); if (doc) { event.preventDefault(); void doc.save(); }
      }
      if (event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); workspace.cycle(workspace.activeGroup, event.shiftKey ? -1 : 1); }
      if (event.key.toLowerCase() === 'w' && !event.shiftKey) { const tab = workspace.current(); if (tab) { event.preventDefault(); event.stopPropagation(); void workspace.close(workspace.activeGroup, tab); } }
    };
    window.addEventListener('keydown', keys, true); return () => window.removeEventListener('keydown', keys, true);
  }, [workspace, layout, settingsOpen, activeSurface, activeEpub]);

  const appCommandRef = useRef<(command: string) => void>(() => {});
  appCommandRef.current = (command: string) => {
    if (workspace.committing) return;
    if (command === 'toggle-settings') {
      if (!document.querySelector('[role="dialog"]:not(.settings-popover)')) setSettingsOpen(value => !value);
      return;
    }
    if (command === 'open-files') { void openFiles(); return; }
    if (command === 'open-workspace') { void openWorkspace(); return; }
    if (command === 'new-note') { beginInline('note'); return; }
    if (command === 'save-note') { const doc = workspace.currentDocument(); if (doc) void doc.save(); return; }
    if (command === 'close-tab') {
      if (activeSurfaceRef.current === 'reader' && activeEpub && layout === 'split') void closeEpub();
      else { const tab = workspace.current(); if (tab) void workspace.close(workspace.activeGroup, tab); }
      return;
    }
    if (command === 'toggle-sidebar') { setSidebar(value => !value); return; }
    if (command === 'layout-read') { layoutMotionRequested.current = true; setLayout('read'); return; }
    if (command === 'layout-note') { layoutMotionRequested.current = true; setLayout('note'); return; }
    if (command === 'layout-split') { layoutMotionRequested.current = true; setLayout('split'); return; }
  };

  useEffect(() => {
    const onSettingsShortcut = (event: KeyboardEvent) => {
      if (workspace.committing || event.isComposing || event.keyCode === 229) return;
      const hasPrimaryMod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!hasPrimaryMod || event.altKey || event.shiftKey || event.key !== ',') return;
      if (document.querySelector('[role="dialog"]:not(.settings-popover)')) return;
      event.preventDefault();
      event.stopPropagation();
      setSettingsOpen(value => !value);
    };
    window.addEventListener('keydown', onSettingsShortcut, true);
    const unsubscribeCommand = reader().onAppCommand?.(command => appCommandRef.current(command));
    return () => {
      window.removeEventListener('keydown', onSettingsShortcut, true);
      unsubscribeCommand?.();
    };
  }, [workspace]);

  const fileMoveUi = useFileMoveUi({ root, directory, workspace, readers: readerSession, barrier: mutationBarrier.current,
    blocked: settingsOpen || !!modalConflict || !!workspace.pendingClose || !!pendingReaderSave || !!inlineEntryEdit || closing || readerClosing,
    persistSession: () => saveSessionNow(true), remap: remapWorkspacePath, reload: async () => { await loadDirectory(root, directory?.directory || root); }, message: setMessage });
  const visibleRecent = useMemo(() => query ? files.filter(file => file.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) : files, [files, query]);
  const visibleDirectory = useMemo(() => {
    const entries = directory?.entries || [];
    return query ? entries.filter(entry => entry.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) : entries;
  }, [directory, query]);
  const showContext = (event: React.MouseEvent, entry: WorkspaceDirectoryEntry) => {
    event.preventDefault(); event.stopPropagation(); fileMenuTrigger.current = event.currentTarget as HTMLElement;
    const box = event.currentTarget.getBoundingClientRect();
    setFileContextMenu({ entry, x: event.clientX || box.left, y: event.clientY || box.bottom });
  };
  const layoutTabs = isLiquidGlass ? (
    <div data-glass-host="" className="layout-tabs-island">
      <LiquidGlassSurface variant="bar" />
      <LiquidGlassTabs
        ariaLabel="工作模式"
        value={layout}
        onValueChange={next => void changeLayout(next)}
        className="layout-tabs lg-layout-tabs"
        options={[
          { value: 'read', label: '阅读' },
          { value: 'note', label: '笔记' },
          { value: 'split', label: '对照' },
        ]}
      />
    </div>
  ) : (
    <nav ref={layoutTabsRef} className="layout-tabs" aria-label="工作模式">{([['read', '阅读'], ['note', '笔记'], ['split', '对照']] as const).map(([id, label]) => <button aria-pressed={layout === id} className={layout === id ? 'active' : ''} onClick={() => void changeLayout(id)} key={id}><span>{label}</span></button>)}</nav>
  );
  const totalNoteTabs = workspace.groups.primary.tabs.length + workspace.groups.secondary.tabs.length;
  useControlFeedback(appMotionRef, motionReduced, `${layout}:${root}:${workspace.currentDocument()?.note.path || activePdf?.path || activeEpub?.path || ''}`);
  const aboutUpdateSection = (
    <div className="about-update">
      <div className="about-update-actions">
        {updateState === 'available' && (
          <>
            <button type="button" className="about-update-btn primary" onClick={() => void handleDownloadUpdate()}>
              下载 v{updateInfo?.latestVersion}
            </button>
            <button type="button" className="about-update-btn" onClick={() => void handleCheckUpdates()}>
              重新检查
            </button>
          </>
        )}
        {updateState === 'downloading' && (
          <button type="button" className="about-update-btn" onClick={() => void handleCancelUpdateDownload()}>
            取消下载（{updateProgress.percent}%）
          </button>
        )}
        {(updateState === 'downloaded' || updateState === 'installing') && (
          <button
            type="button"
            className="about-update-btn primary"
            disabled={updateState === 'installing'}
            onClick={() => void handleInstallUpdate()}
          >
            {updateState === 'installing'
              ? '正在准备…'
              : updateAssetKind === 'mac-dmg'
                ? '打开安装包'
                : '安装并重启'}
          </button>
        )}
        {(updateState === 'idle' || updateState === 'checking' || updateState === 'up-to-date' || updateState === 'manual' || updateState === 'error') && (
          <button
            type="button"
            className="about-update-btn"
            disabled={updateState === 'checking'}
            onClick={() => void handleCheckUpdates()}
          >
            {updateState === 'checking' ? '正在检查…' : '检查更新'}
          </button>
        )}
        {updateState === 'up-to-date' && <span className="about-update-status">已是最新版本</span>}
      </div>
      {updateState === 'downloading' && (
        <div className="about-update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={updateProgress.percent}>
          <div className="about-update-bar" style={{ width: `${updateProgress.percent}%` }} />
        </div>
      )}
      {updateState === 'available' && updateInfo?.releaseNotes && (
        <div className="about-update-notes">{updateInfo.releaseNotes}</div>
      )}
      {updateNote && (
        <div className={'about-update-status' + (updateState === 'error' ? ' is-error' : '')}>{updateNote}</div>
      )}
    </div>
  );

  const appearanceSettingsControls = (
    <>
      <span className="settings-section-title">外观</span>
      <div className="theme-options" role="group" aria-label="外观主题">
        {THEME_TILE_OPTIONS.map(({ value, label, swatchStyle }) => (
          <button
            key={value}
            className={themePreference === value ? 'active' : ''}
            aria-pressed={themePreference === value}
            data-resolved-active={followSystem && resolvedTheme === value ? 'true' : undefined}
            onClick={() => setThemePreference(value)}
          >
            <span className="theme-swatch" style={swatchStyle} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className={'settings-follow-system' + (followSystem ? ' active' : '')}
        aria-label="跟随系统"
        aria-pressed={followSystem}
        title="随系统外观自动切换日间与夜间主题"
        onClick={toggleFollowSystem}
      >
        <Monitor size={14} aria-hidden="true" />
        <span className="follow-system-label">跟随系统</span>
        <small className="follow-system-hint">{followSystem ? (liquidDark ? '当前：夜间' : '当前：日间') : '自动切换'}</small>
        <span className="follow-system-track" aria-hidden="true"><span className="follow-system-thumb" /></span>
      </button>
      {followSystem && (
        <div className="settings-system-pair">
          <div className="system-pair-row">
            <span className="system-pair-label"><Sun size={12} aria-hidden="true" /><span>日间</span></span>
            <div className="system-pair-options system-pair-options-light" role="radiogroup" aria-label="日间模式主题">
              {SYSTEM_LIGHT_THEME_OPTIONS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={effectiveSystemPair.light === value}
                  className={effectiveSystemPair.light === value ? 'active' : ''}
                  onClick={() => setSystemLightTheme(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="system-pair-row">
            <span className="system-pair-label"><Moon size={12} aria-hidden="true" /><span>夜间</span></span>
            <div className="system-pair-options system-pair-options-dark" role="radiogroup" aria-label="夜间模式主题">
              {SYSTEM_DARK_THEME_OPTIONS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={effectiveSystemPair.dark === value}
                  className={effectiveSystemPair.dark === value ? 'active' : ''}
                  onClick={() => setSystemDarkTheme(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );

  return <LiquidGlassContext.Provider value={liquidGlassState}><ReducedMotionContext.Provider value={motionReduced}><div ref={appMotionRef} className="app" inert={!sessionReady || workspace.committing} aria-busy={!sessionReady || workspace.committing} data-session-ready={sessionReady} data-motion={motionReduced ? 'reduced' : 'full'} data-reduced-transparency={reducedTransparency ? 'true' : undefined} data-high-contrast={highContrast ? 'true' : undefined} data-edit-motion="off" data-delete-echo="off" data-theme={resolvedTheme} data-fullscreen={windowState.fullscreen} data-layout={layout} data-sidebar={sidebar ? 'open' : 'closed'} style={{ '--reading-size': `${readingSize}px`, '--note-body-font': NOTE_BODY_FONTS[noteBodyFont], '--note-source-font': NOTE_BODY_FONTS[noteBodyFont] } as React.CSSProperties}>
    <style>{NOTE_FONT_FACES_CSS}</style>
    {windowState.fullscreen && <div className="fullscreen-reveal-edge" aria-hidden="true"/>}
    <div className="app-shell-right">
      <header className="topbar">
        <div className="topbar-mode-cap">
          {isLiquidGlass && !reducedTransparency ? (
            <GlassButton material="clear" size="sm" pull={!motionReduced} className={'icon-button sidebar-toggle w-[38px] !h-[38px] !px-0' + (sidebar ? ' active' : '')} aria-label={sidebar ? '收起资料栏' : '展开资料栏'} aria-pressed={sidebar} title={sidebar ? '收起资料栏' : '展开资料栏'} onClick={() => setSidebar(value => !value)}>{sidebar ? <PanelLeftClose size={17}/> : <PanelLeftOpen size={17}/>}</GlassButton>
          ) : (
            <button className={'icon-button sidebar-toggle' + (sidebar ? ' active' : '')} aria-label={sidebar ? '收起资料栏' : '展开资料栏'} aria-pressed={sidebar} title={sidebar ? '收起资料栏' : '展开资料栏'} onClick={() => setSidebar(value => !value)}>{sidebar ? <PanelLeftClose size={17}/> : <PanelLeftOpen size={17}/>}</button>
          )}
          {layoutTabs}
        </div>
        <div ref={splitHeaderRef} className={'note-workspace-bar' + (epubVisible ? ' with-epub' : '') + (layout === 'split' ? ' reader-note-row' : '')} aria-label="资料标签与操作" style={{ '--split-at': `${splitAt}%`, '--split-ratio': splitAt / 100 } as React.CSSProperties}>
          <div className="reader-header-slot" ref={setReaderHeaderTarget} style={epubVisible || layout === 'split' || layout === 'read' ? undefined : { display: 'none' }}/>
          {isLiquidGlass ? (
            <div key="lg-note-header" className="note-header-slot" style={layout === 'read' ? { display: 'none' } : undefined}>
              <div
                data-glass-host=""
                data-single-tab={totalNoteTabs <= 1 ? 'true' : undefined}
                className="note-doc-island"
              >
                <LiquidGlassSurface variant="bar" />
                <div className="document-tab-strip" ref={setNoteTabsTarget}/>
                <div className="note-tab-add-slot" ref={setNoteTabAddTarget}/>
              </div>
              <span className="note-header-spacer" aria-hidden="true"/>
              <div data-glass-host="" className="note-controls-slot" ref={setNoteControlsTarget}>
                <LiquidGlassSurface variant="bar" />
              </div>
            </div>
          ) : (
            <div key="classic-note-header" className="note-header-slot" style={layout === 'read' ? { display: 'none' } : undefined}>
              <div className="document-tab-strip" ref={setNoteTabsTarget}/>
              <div className="note-tab-add-slot" ref={setNoteTabAddTarget}/>
              <span className="note-header-spacer" aria-hidden="true"/>
              <div className="note-controls-slot" ref={setNoteControlsTarget}/>
            </div>
          )}
        </div>
        {isLiquidGlass ? (
          <div data-glass-host="" className="window-controls lg-window-controls" role="group" aria-label="窗口控制">
            <LiquidGlassSurface variant="bar" />
            <button type="button" aria-label="最小化窗口" title="最小化" onClick={() => void reader().windowControl('minimize')}><Minus size={15}/></button>
            {windowState.fullscreen ? <button type="button" aria-label="退出全屏" title="退出全屏（F11）" onClick={() => void reader().windowControl('fullscreen')}><Minimize2 size={14}/></button> : <button type="button" aria-label={windowState.maximized ? '还原窗口' : '最大化窗口'} title={windowState.maximized ? '还原' : '最大化'} onClick={() => void reader().windowControl('maximize').then(setWindowState)}>{windowState.maximized ? <Copy size={12}/> : <Square size={12}/>}</button>}
            <button type="button" className="window-close" aria-label="关闭窗口" title="关闭" onClick={() => void reader().windowControl('close')}><X size={16}/></button>
          </div>
        ) : (
          <div className="window-controls" aria-label="窗口控制">
            <button aria-label="最小化窗口" title="最小化" onClick={() => void reader().windowControl('minimize')}><Minus size={16}/></button>
            {windowState.fullscreen ? <button aria-label="退出全屏" title="退出全屏（F11）" onClick={() => void reader().windowControl('fullscreen')}><Minimize2 size={15}/></button> : <button aria-label={windowState.maximized ? '还原窗口' : '最大化窗口'} title={windowState.maximized ? '还原' : '最大化'} onClick={() => void reader().windowControl('maximize').then(setWindowState)}>{windowState.maximized ? <Copy size={13}/> : <Square size={13}/>}</button>}
            <button className="window-close" aria-label="关闭窗口" title="关闭" onClick={() => void reader().windowControl('close')}><X size={17}/></button>
          </div>
        )}
      </header>
    <div className={sidebarMotion.present ? 'body' : 'body sidebar-hidden'}>
      {sidebarMotion.present && <aside ref={sidebarMotion.ref} className="sidebar" aria-hidden={!sidebar}>
        <div className="search"><Search size={16}/><input value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => event.key === 'Enter' && void runSearch()} placeholder="搜索文件名或笔记内容" aria-label="搜索文件名或笔记内容"/>{query && <button aria-label="清空搜索" title="清空搜索" onClick={() => setQuery('')}><X size={14}/></button>}</div>
        {!!root && !!query.trim() && (searchLoading || searchedQuery === query.trim() || results.length > 0) && <div className="sidebar-search-results" aria-live="polite">
          <div className="section-title search-results-head">
            <span>搜索结果</span>
            <div className="search-results-meta">
              {roots.length >= 2 && <div className="search-scope-switch" role="group" aria-label="搜索范围">
                <button type="button" className={searchScope === 'current' ? 'active' : ''} aria-pressed={searchScope === 'current'} onClick={() => { setSearchScope('current'); void runSearch(query, 'current'); }}>当前</button>
                <button type="button" className={searchScope === 'all' ? 'active' : ''} aria-pressed={searchScope === 'all'} onClick={() => { setSearchScope('all'); void runSearch(query, 'all'); }}>全部</button>
              </div>}
              <span>{searchLoading ? '搜索中…' : `${results.length} 项`}</span>
            </div>
          </div>
          {results.map(result => <button className="result-row" key={result.path} onContextMenu={event => showContext(event, { ...result, kind: 'file' })} onClick={event => void openEntry(result, { replaceCurrentNote: !event.ctrlKey })} onDoubleClick={() => void openEntry(result)}><div className="result-row-head"><b>{result.name}</b>{searchScope === 'all' && result.rootName && <span className="result-root-tag">{result.rootName}</span>}</div><small>{result.snippet || '文件名匹配'}</small></button>)}
          {!searchLoading && !results.length && <div className="search-status-empty">没有找到包含“{query.trim()}”的笔记</div>}
        </div>}
        <FolderSwitcher
          roots={roots}
          activeRoot={root}
          directory={directory}
          rootDirectories={rootDirectories}
          disabled={workspace.committing}
          onSelectRoot={nextRoot => void switchWorkspaceRoot(nextRoot)}
          onAddRoot={() => void openWorkspace()}
          onNewNote={() => beginInline('note')}
          onRemoveRoot={targetRoot => void removeWorkspaceRoot(targetRoot)}
          onNavigate={(targetDir, motion) => void loadDirectory(root, targetDir, motion)}
          fileMoveTargetProps={fileMoveUi.targetProps}
        />
        <div className={'section-title ' + (root ? 'after-address' : '')}>
          <span>{root ? '当前文件夹' : '最近文件'}</span>
          <span className="section-title-actions">
            <span>{root ? visibleDirectory.length : visibleRecent.length}</span>
            {root && <button type="button" className="section-inline-action" aria-label="新建文件夹" title="新建文件夹" disabled={workspace.committing} onClick={() => beginInline('folder')}><FolderPlus size={14}/></button>}
          </span>
        </div>
        {fileMoveUi.panel}
        <div key={directoryMotion?.sequence ?? 0} {...fileMoveUi.listProps} className="file-list" data-folder-motion={directoryMotion?.active ? directoryMotion.direction : undefined}>
          {inlineEntryEdit && inlineEntryEdit.kind !== 'rename' && <div className="file-row inline-entry-row"><span className={inlineEntryEdit.kind === 'folder' ? 'folder-icon' : 'file-icon md'}>{inlineEntryEdit.kind === 'folder' ? <Folder size={isLiquidGlass ? 16 : 17} strokeWidth={isLiquidGlass ? 1.65 : 2}/> : 'MD'}</span><input ref={inlineEntryInputRef} className="inline-entry-input" aria-label={inlineEntryEdit.kind === 'folder' ? '新文件夹名称' : '新笔记名称'} value={inlineEntryEdit.value} disabled={inlineEntryEdit.busy} onChange={event => setInlineEntryEdit(value => value && ({ ...value, value: event.target.value }))} onKeyDown={event => { if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return; if (event.key === 'Enter') void commitInline(); if (event.key === 'Escape') setInlineEntryEdit(null); }} />{inlineEntryEdit.error && <small className="inline-entry-error">{inlineEntryEdit.error}</small>}</div>}{root ? visibleDirectory.map((entry, index) => {
          const activePath = entry.kind === 'file' ? entry.type === 'pdf' ? activePdf?.path : entry.type === 'epub' ? activeEpub?.path : workspace.currentDocument()?.note.path : null;
          const renaming = inlineEntryEdit?.kind === 'rename' && inlineEntryEdit.entry?.path === entry.path;
          const body = renaming ? <><input ref={inlineEntryInputRef} className="inline-entry-input" aria-label={'重命名 ' + entry.name} value={inlineEntryEdit!.value} disabled={inlineEntryEdit!.busy} onChange={event => setInlineEntryEdit(value => value && ({ ...value, value: event.target.value }))} onKeyDown={event => { event.stopPropagation(); if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return; if (event.key === 'Enter') void commitInline(); if (event.key === 'Escape') setInlineEntryEdit(null); }} />{inlineEntryEdit?.error && <small className="inline-entry-error">{inlineEntryEdit.error}</small>}</> : <><span className={entry.kind === 'folder' ? 'folder-icon' : 'file-icon ' + entry.type}>{entry.kind === 'folder' ? <Folder size={isLiquidGlass ? 16 : 17} strokeWidth={isLiquidGlass ? 1.65 : 2}/> : entry.type === 'pdf' ? 'PDF' : entry.type === 'epub' ? 'EPUB' : 'MD'}</span><span className="file-name">{entry.name}</span></>;
          return renaming ? <div className="file-row inline-entry-row" key={entry.path}>{body}</div> : <button {...fileMoveUi.entryProps(entry)} data-entry-path={entry.path} title={entry.path} className={'file-row ' + (activePath === entry.path ? 'selected' : '')} data-pane-focus={activePath === entry.path && entry.kind === 'file' ? ((entry.type === 'md' ? (layout === 'note' || activeSurface === 'note') : (layout === 'read' || activeSurface === 'reader')) ? 'primary' : 'companion') : undefined} key={entry.path} style={{ '--folder-row-delay': `${isLiquidGlass ? Math.min(index, 8) * 14 : Math.min(index, 6) * 16}ms` } as React.CSSProperties} onContextMenu={event => showContext(event, entry)} onClick={event => void openBrowserEntry(entry, event.ctrlKey)} onDoubleClick={() => void openBrowserEntry(entry, true)}>{body}{entry.kind === 'folder' && <ChevronRight size={14} className="folder-enter"/>}</button>;
        }) : visibleRecent.map(file => { const activePath = file.type === 'pdf' ? activePdf?.path : file.type === 'epub' ? activeEpub?.path : workspace.currentDocument()?.note.path; return <button title={file.path} className={'file-row ' + (activePath === file.path ? 'selected' : '')} data-pane-focus={activePath === file.path ? ((file.type === 'md' ? (layout === 'note' || activeSurface === 'note') : (layout === 'read' || activeSurface === 'reader')) ? 'primary' : 'companion') : undefined} key={file.path} onContextMenu={event => showContext(event, { ...file, kind: 'file' })} onClick={event => void openEntry(file, { replaceCurrentNote: !event.ctrlKey })} onDoubleClick={() => void openEntry(file)}><span className={'file-icon ' + file.type}>{file.type === 'pdf' ? 'PDF' : file.type === 'epub' ? 'EPUB' : 'MD'}</span><span className="file-name">{file.name}</span></button>; })}{!(root ? visibleDirectory.length : visibleRecent.length) && <div className="empty-small"><FolderOpen size={20}/><span>{root ? '这个文件夹里没有可阅读的文件' : '打开文件夹后，资料会显示在这里'}</span></div>}
        </div>
      </aside>}
      <main className="main">
        <div ref={panesRef} className={'panes ' + layout + (noteSplit ? ' dual-notes' : '')} style={{ '--split-at': `${splitAt}%`, '--split-ratio': splitAt / 100 } as React.CSSProperties}>
          {(layout === 'read' || layout === 'split') && (activeEpub
            ? <Suspense fallback={<section className="pane epub-pane"><div className="empty-state">正在载入电子书…</div></section>}><LazyEpubPane key={activeEpub.path} epub={activeEpub} theme={resolvedTheme} noteBodyFont={noteBodyFont} readingSize={readingSize} headerTarget={readerHeaderTarget} active={activeSurface === 'reader'} closing={readerClosing} onActivate={() => setActiveSurface('reader')} onClose={() => void closeEpub()} onMeta={change => readerSession.updateEpub(change, activeEpub)} onMessage={setMessage} onExcerpt={insertEpubExcerpt} onSelectionAction={saveEpubSelection} excerptTarget={activeDoc ? (workspace.activeGroup === 'secondary' ? '摘录到右栏' : '摘录到当前笔记') : null} target={isEpubAnchor(target) ? target : null}/></Suspense>
            : activePdf
              ? <Suspense fallback={<section className="pane pdf-pane"><div className="empty-state">正在载入 PDF…</div></section>}><LazyPdfPane onActivate={() => setActiveSurface('reader')} dark={THEMES[resolvedTheme].colorScheme === 'dark'} pdf={activePdf} page={page} setPage={value => readerSession.setPage(value)} scale={scale} setScale={value => readerSession.setScale(value)} fullscreen={windowState.fullscreen} onToggleFullscreen={() => { void reader().windowControl('fullscreen'); }} onMeta={change => activePdf ? readerSession.updatePdf(change, activePdf) : Promise.resolve(false)} captureExcerpt={capturePdfExcerpt} onTextAction={onPdfTextAction} canExcerpt={!!activeDoc && !activeDoc.blocked()} target={target && 'pdfId' in target ? target : null} onMessage={setMessage} headerTarget={layout === 'split' || layout === 'read' ? readerHeaderTarget : null}/></Suspense>
              : <EmptyReaderPane fullscreen={windowState.fullscreen} onToggleFullscreen={() => { void reader().windowControl('fullscreen'); }} onActivate={() => setActiveSurface('reader')} onOpenFiles={() => void openFiles()} onOpenWorkspace={openWorkspace} headerTarget={layout === 'split' || layout === 'read' ? readerHeaderTarget : null}/>)}
          {(layout === 'split' || noteSplit) && <PaneSplitter key={'splitter:' + (noteSplit ? 'notes' : activeEpub?.path || activePdf?.path || 'reader')} container={panesRef} header={layout === 'split' ? splitHeaderRef : undefined} ratio={splitAt} onChange={setSplitAt} label={noteSplit ? '调整左右笔记宽度' : '调整阅读与笔记宽度'} deferred={!!activeEpub}/>}
          {(['primary', 'secondary'] as const).map(group => <NoteGroupPane key={group} workspace={workspace} group={group}
            split={noteSplit}
            showSplitButton={layout !== 'split'}
            tabsTarget={noteTabsTarget} tabAddTarget={noteTabAddTarget} controlsTarget={noteControlsTarget}
            foreground={!epubVisible || activeSurface === 'note'} onFocus={() => setActiveSurface('note')}
            hidden={layout === 'read' || (layout === 'split' ? workspace.activeGroup !== group : group === 'secondary' && !workspace.groups.secondary.tabs.length)}
            findCommand={findCommand?.pane === group ? findCommand : null} onJump={jumpTo}
            insertRegister={group === 'primary' ? primaryInsertExcerpt : secondInsertExcerpt}
            scrollMemory={scrollMemory} rememberScroll={rememberScroll} onOpen={() => void openFiles(group)}
            onNew={() => { workspace.activate(group); beginInline('note'); }}
            onRight={path => void openNoteInSecondary({ path, name: path.split(/[\\/]/).pop() || path, relative: path, type: 'md' })}
            onSplit={() => {
              if (noteSplit) {
                const primary = workspace.current('primary');
                if (primary) workspace.activate('primary', primary.id);
                workspace.merge(); return;
              }
              const doc = workspace.currentDocument(group);
              if (doc) void openNoteInSecondary({ path: doc.note.path, name: '', relative: '', type: 'md' }); else workspace.blank('secondary');
            }}/>)}
        </div>
      </main>
    </div>
    </div>
    <div className="settings-menu floating-settings" ref={settingsRef}>
      {isLiquidGlass && !reducedTransparency ? (
        <GlassButton material="clear" size="sm" pull={!motionReduced} className="quiet-action w-[38px] !h-[38px] !px-0" aria-label="设置" aria-expanded={settingsOpen} aria-haspopup="dialog" title={`设置（${isMac ? '⌘,' : 'Ctrl+,'}）`} onClick={() => setSettingsOpen(value => !value)}><Settings2 size={16}/></GlassButton>
      ) : (
        <button className="quiet-action" aria-label="设置" aria-expanded={settingsOpen} aria-haspopup="dialog" title={`设置（${isMac ? '⌘,' : 'Ctrl+,'}）`} onClick={() => setSettingsOpen(value => !value)}><Settings2 size={16}/></button>
      )}
      {settingsMotion.present && <div ref={settingsMotion.ref as React.RefObject<HTMLDivElement | null>} data-glass-host={isLiquidGlass ? '' : undefined} className="settings-popover" role="dialog" aria-label="阅读设置" tabIndex={-1} aria-hidden={!settingsOpen}>
        <LiquidGlassSurface variant="popover" blur={14} tint={0.97} />
        <div className="settings-popover-body">
          {isLiquidGlass ? (
            <>
              <div className="lg-settings-card lg-settings-card-typography">
                <div className="settings-heading"><div><b>正文大小</b></div><strong>{readingSize}px</strong></div>
                <div className="font-size-control">
                  <button aria-label="减小正文字体" title="减小" disabled={readingSize <= 14} onClick={() => setReadingSize(size => Math.max(14, size - 1))}>A−</button>
                  <LiquidGlassSlider min={14} max={28} step={1} value={readingSize} onChange={setReadingSize} />
                  <button aria-label="增大正文字体" title="增大" disabled={readingSize >= 28} onClick={() => setReadingSize(size => Math.min(28, size + 1))}>A＋</button>
                </div>
                <button className="reset-reading-size" disabled={readingSize === 18} onClick={() => setReadingSize(18)}>恢复默认 18px</button>
                <div className="note-font-control">
                  <span>正文字体</span>
                  <LiquidGlassFontSelect
                    value={noteBodyFont}
                    onChange={setNoteBodyFont}
                    options={NOTE_BODY_FONT_OPTIONS}
                    reducedMotion={motionReduced}
                  />
                </div>
              </div>
              <div className="lg-settings-card lg-settings-card-appearance">
                {appearanceSettingsControls}
              </div>
              <div className="lg-settings-card lg-settings-card-fullscreen">
                <button className="settings-row" title="F11 切换全屏；全屏时移到顶边显示工具栏，F6 聚焦工具栏" onClick={() => { setSettingsOpen(false); void reader().windowControl('fullscreen'); }}>{windowState.fullscreen ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}<span>全屏阅读</span><small>{windowState.fullscreen ? '退出' : '进入'} · F11</small></button>
              </div>
              <LiquidGlassSettingsAccordion
                reducedMotion={motionReduced}
                items={[
                  {
                    id: 'shortcuts',
                    title: '快捷键',
                    className: 'settings-shortcuts',
                    content: (
                      <dl className="shortcut-list">
                        <div className="shortcut-row"><dt>保存笔记</dt><dd><kbd>{`${modKey}S`}</kbd></dd></div>
                        <div className="shortcut-row"><dt>查找 / 替换</dt><dd><kbd>{`${modKey}F`}</kbd> / <kbd>{`${modKey}H`}</kbd></dd></div>
                        <div className="shortcut-row"><dt>切换 / 关闭标签</dt><dd><kbd>Ctrl+Tab</kbd> / <kbd>{`${modKey}W`}</kbd></dd></div>
                        <div className="shortcut-row"><dt>打开设置</dt><dd><kbd>{isMac ? '⌘,' : 'Ctrl+,'}</kbd></dd></div>
                        <div className="shortcut-row"><dt>从磁盘刷新</dt><dd><kbd>F5</kbd></dd></div>
                        <div className="shortcut-row"><dt>全屏阅读</dt><dd><kbd>{isMac ? '⌃⌘F' : 'F11'}</kbd></dd></div>
                      </dl>
                    ),
                  },
                  {
                    id: 'about',
                    title: '关于',
                    className: 'settings-about',
                    content: (
                      <div className="about-content">
                        <b>{appInfo?.name || '左人笔记'}</b>
                        <div className="about-version">
                          <span>版本 {appInfo?.version || '读取中…'}</span>
                          <a href="https://github.com/barbarians1999/zuoren-notes" target="_blank" rel="noopener noreferrer">GitHub 仓库</a>
                        </div>
                        {aboutUpdateSection}
                      </div>
                    ),
                  },
                ]}
              />
            </>
          ) : (
            <>
              <div className="settings-heading"><div><b>正文大小</b></div><strong>{readingSize}px</strong></div>
              <div className="font-size-control">
                <button aria-label="减小正文字体" title="减小" disabled={readingSize <= 14} onClick={() => setReadingSize(size => Math.max(14, size - 1))}>A−</button>
                <input aria-label="正文字体大小" type="range" min="14" max="28" step="1" value={readingSize} onChange={event => setReadingSize(Number(event.target.value))}/>
                <button aria-label="增大正文字体" title="增大" disabled={readingSize >= 28} onClick={() => setReadingSize(size => Math.min(28, size + 1))}>A＋</button>
              </div>
              <button className="reset-reading-size" disabled={readingSize === 18} onClick={() => setReadingSize(18)}>恢复默认 18px</button>
              <label className="note-font-control">
                <span>正文字体</span>
                <select aria-label="Markdown 正文字体" value={noteBodyFont} onChange={event => setNoteBodyFont(event.target.value as NoteBodyFont)}>
                  <option value="default">默认</option>
                  <option value="fangsong">字体管家仿宋</option>
                  <option value="songti">宋体</option>
                  <option value="hanyi-shufang-55w">汉仪书仿55W</option>
                </select>
              </label>
              <div className="settings-section">
                {appearanceSettingsControls}
              </div>
              <div className="settings-section">
                <button className="settings-row" title="F11 切换全屏；全屏时移到顶边显示工具栏，F6 聚焦工具栏" onClick={() => { setSettingsOpen(false); void reader().windowControl('fullscreen'); }}>{windowState.fullscreen ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}<span>全屏阅读</span><small>{windowState.fullscreen ? '退出' : '进入'} · F11</small></button>
              </div>
              <details className="settings-section settings-shortcuts">
                <summary>快捷键</summary>
                <dl className="shortcut-list">
                  <div className="shortcut-row"><dt>保存笔记</dt><dd><kbd>{`${modKey}S`}</kbd></dd></div>
                  <div className="shortcut-row"><dt>查找 / 替换</dt><dd><kbd>{`${modKey}F`}</kbd> / <kbd>{`${modKey}H`}</kbd></dd></div>
                  <div className="shortcut-row"><dt>切换 / 关闭标签</dt><dd><kbd>Ctrl+Tab</kbd> / <kbd>{`${modKey}W`}</kbd></dd></div>
                  <div className="shortcut-row"><dt>打开设置</dt><dd><kbd>{isMac ? '⌘,' : 'Ctrl+,'}</kbd></dd></div>
                  <div className="shortcut-row"><dt>从磁盘刷新</dt><dd><kbd>F5</kbd></dd></div>
                  <div className="shortcut-row"><dt>全屏阅读</dt><dd><kbd>{isMac ? '⌃⌘F' : 'F11'}</kbd></dd></div>
                </dl>
              </details>
              <details className="settings-section settings-about">
                <summary>关于</summary>
                <div className="about-content">
                  <b>{appInfo?.name || '左人笔记'}</b>
                  <div className="about-version">
                    <span>版本 {appInfo?.version || '读取中…'}</span>
                    <a href="https://github.com/barbarians1999/zuoren-notes" target="_blank" rel="noopener noreferrer">GitHub 仓库</a>
                  </div>
                  {aboutUpdateSection}
                </div>
              </details>
            </>
          )}
        </div>
      </div>}
    </div>
    <ContextMenu open={!!fileContextMenu} x={fileContextMenu?.x ?? 0} y={fileContextMenu?.y ?? 0} returnFocus={fileMenuTrigger.current} label="文件操作" onClose={() => setFileContextMenu(null)}>
      {fileContextMenu && <>
        <button role="menuitem" onClick={() => { setFileContextMenu(null); void reader().showItemInFolder(fileContextMenu.entry.path); }}>打开所在路径</button>
        {fileContextMenu.entry.kind === 'file' && fileContextMenu.entry.type === 'md' && <button role="menuitem" onClick={() => { const entry = fileContextMenu.entry as WorkspaceFile; setFileContextMenu(null); void openEntry(entry); }}>在新标签页中打开</button>}
        {fileContextMenu.entry.kind === 'file' && fileContextMenu.entry.type === 'md' && <button role="menuitem" onClick={() => { const entry = fileContextMenu.entry as WorkspaceFile; setFileContextMenu(null); void openNoteInSecondary(entry); }}>在右侧打开</button>}
        {fileContextMenu.entry.kind === 'file' && root && <button role="menuitem" onClick={() => { const entry = fileContextMenu.entry; setFileContextMenu(null); if (entry.kind === 'file') void fileMoveUi.open(entry); }}>移动到…</button>}
        <button role="menuitem" onClick={() => beginRename(fileContextMenu.entry)}>重命名</button>
        <div className="menu-divider" role="separator" />
        <button role="menuitem" className="menu-item-danger" onClick={() => { setTrashCandidate(fileContextMenu.entry); setFileContextMenu(null); }}><Trash2 size={14} aria-hidden="true" />移到回收站</button>
      </>}
    </ContextMenu>
    {fileMoveUi.dialogs}
    <TrashConfirmation open={!!trashCandidate} superseded={!!modalConflict || !!workspace.pendingClose || !!pendingReaderSave} name={trashCandidate?.name || ''} onCancel={() => setTrashCandidate(null)} onConfirm={async () => { const entry = trashCandidate; if (!entry) return false; const okay = await deleteEntry(entry); if (okay) setTrashCandidate(current => current?.path === entry.path ? null : current); return okay; }}/>
    <ToastMessage open={!!message} message={message} onDismiss={() => setMessage('')}/>
    {workspace.pendingClose && !modalConflict && <UnsavedDialog description="关闭这份未能保存的笔记" onCancel={() => { workspace.pendingClose = null; workspace.blockingDocument = null; setClosing(false); workspace.notify(); }}
      onDiscard={async () => { await workspace.finishPendingClose(true).catch(error => setMessage(String(error))); }}
      onSave={async () => { await workspace.finishPendingClose().catch(error => setMessage(String(error))); }}/>}
    {pendingReaderSave && !modalConflict && !workspace.pendingClose && <ReaderUnsavedDialog
      actionLabel={pendingReaderSave.actionLabel}
      documentName={pendingReaderSave.failure.name}
      documentPath={pendingReaderSave.failure.path}
      reason={pendingReaderSave.failure.reason}
      onCancel={() => setPendingReaderSave(null)}
      onDiscard={pendingReaderSave.discard}
      onRetry={pendingReaderSave.retry}/>}
    {modalConflict && conflictDoc && <ConflictDialog conflict={{ ...modalConflict, conflict: true }} mine={conflictDoc.recoveryConflict?.recovery.content || conflictDoc.text}
      closing={closing} onMine={() => resolveConflict('mine')} onDisk={() => resolveConflict('disk')} onSaveAs={() => resolveConflict('copy')}/>}
  </div></ReducedMotionContext.Provider></LiquidGlassContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<App/>);
