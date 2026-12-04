import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ReducedMotionContext, motionNumber, motionText, usePanelMotion, useTopBarMotion } from '../uiMotion';
import { OutlinePanel } from '../OutlinePanel';
import { FileText, Search } from 'lucide-react';
import type { MarkdownScrollMemory, NoteRead, ReaderAnchor } from '../types';
import { reader, type NoteMode, type FindCommand } from '../readerContext';
import { isolateHistory } from '@codemirror/commands';
import { undoNoteView as cmUndo, redoNoteView as cmRedo, type NoteDocument, type NoteViewState } from '../workspace/noteDocument';
import { Transaction } from '@codemirror/state';
import { EditorView as CodeMirrorView } from '@codemirror/view';
import { MarkdownSourceEditor } from './MarkdownSourceEditor';
import { MarkdownPreview } from './MarkdownPreview';
import { formatSourceSelection, formatSourceBlock, markdownOutline, type MarkdownInlineFormat, type MarkdownBlockFormat } from './markdownCommands';
import { findSourceMatches, readDomText, selectDomMatch, type DomTextMap } from './domFind';
import { findLiteralMatches, stepMatchIndex } from '../findReplace';
import { countMarkdownUnits, countTextUnits } from '../wordCount';
import { resolveScrollTop } from '../sessionState.cjs';
import { MarkdownWorkspaceHeader } from '../markdownWorkspace';
import { createPortal } from 'react-dom';
import { ContextMenu } from '../ui/overlays';
import { taskToggleChange } from './markdownTasks';
import { cancelSourceOutlineMotion, OutlineScrollMotion, outlineTargetTop, scrollSourceOutline, sourceOutlineScrolling } from './outlineScrollMotion';
import { LiquidGlassSurface, useLiquidGlass } from '../ui/liquidGlass';
export function NotePane({ paneId, onActivate, findCommand, note, text, mode, setMode, onSave, onJump, revision, label, caption, scrollMemory, onScrollMemory, excerptRegister, hidden, sharedDocument, tab, unifiedHeader, headerTarget, headerControls }: { paneId: FindCommand['pane']; onActivate: (pane: FindCommand['pane']) => void; findCommand: FindCommand | null; note: NoteRead | null; text: string; mode: NoteMode; setMode: (mode: NoteMode) => void; onSave: () => void; onJump: (anchor: ReaderAnchor, fromNotePath?: string) => void; revision: number; label?: string; caption?: React.ReactNode; scrollMemory: MarkdownScrollMemory[]; onScrollMemory: (entry: MarkdownScrollMemory) => void; excerptRegister?: React.MutableRefObject<(block: string) => boolean>; hidden?: boolean; sharedDocument: NoteDocument | null; tab: NoteViewState | null; unifiedHeader?: boolean; headerTarget?: HTMLElement | null; headerControls?: React.ReactNode }) {
  const [outline, setOutline] = useState(false);
  const reducedMotion = useContext(ReducedMotionContext);
  const { active: liquidGlass } = useLiquidGlass();
  const [activeHeading, setActiveHeading] = useState<number | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [replacing, setReplacing] = useState(false);
  const [findJumpSeq, setFindJumpSeq] = useState(0);
  const lastAppliedJumpSeq = useRef(0);
  const lastFindCommandSeq = useRef(0);
  const findStateRef = useRef({ findOpen, replaceOpen, findText });
  findStateRef.current = { findOpen, replaceOpen, findText };
  const [sourceView, setSourceView] = useState<CodeMirrorView | null>(null);
  const [imageMessage, setImageMessage] = useState('');
  const [clipboardMenu, setClipboardMenu] = useState<{ x: number; y: number; selected: boolean } | null>(null);
  useEffect(() => setClipboardMenu(null), [hidden, mode, tab?.id]);
  const runClipboard = (action: 'cut' | 'copy' | 'paste') => {
    setClipboardMenu(null);
    if (!sourceView || hidden || mode !== 'edit' || (action !== 'copy' && sharedDocument?.editingBlocked())) return;
    sourceView.focus();
    void reader().editClipboard(action).catch(error => setImageMessage(error instanceof Error ? error.message : String(error)));
  };
  const openClipboardMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!sourceView || !(event.target instanceof Node) || !sourceView.dom.contains(event.target)) return;
    event.preventDefault();
    const { clientX: x, clientY: y } = event;
    if (event.button === 2) {
      const pos = sourceView.posAtCoords({ x, y });
      if (pos !== null && !sourceView.state.selection.ranges.some(range => !range.empty && pos >= range.from && pos <= range.to)) {
        sourceView.dispatch({ selection: { anchor: pos } });
      }
    }
    const caret = event.button === 2 ? null : sourceView.coordsAtPos(sourceView.state.selection.main.head);
    setClipboardMenu({ x: caret?.left ?? x, y: caret?.bottom ?? y, selected: sourceView.state.selection.ranges.some(range => !range.empty) });
  };
  useEffect(() => setImageMessage(''), [note?.path]);
  const pendingImage = sharedDocument?.pendingImagePastes[0];
  const liveNotePath = useRef(note?.path); liveNotePath.current = note?.path;
  const previousContent = useRef<{ path: string | null; mode: NoteMode }>({ path: note?.path || null, mode });
  const contentAnimation = useRef<Animation | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const editorSurfaceRef = useRef<HTMLDivElement>(null);
  const [exitingMode, setExitingMode] = useState<'edit' | 'preview' | null>(null);
  const modeEnterAnim = useRef<Animation | null>(null);
  const modeExitAnim = useRef<Animation | null>(null);
  const retiredExitAnim = useRef<Animation | null>(null);
  const pendingModeTransition = useRef<{ from: 'edit' | 'preview'; to: 'edit' | 'preview'; seq: number } | null>(null);
  const modeTransitionSeq = useRef(0);
  const outlineScroll = useRef<OutlineScrollMotion | null>(null);
  useLayoutEffect(() => () => {
    outlineScroll.current?.destroy(); outlineScroll.current = null;
    if (sourceView) cancelSourceOutlineMotion(sourceView);
  }, [note?.path, tab?.id, mode, hidden, sourceView, revision]);
  useLayoutEffect(() => { if (reducedMotion) outlineScroll.current?.finish(); }, [reducedMotion]);
  const openMarkdownLink = useCallback((href: string) => {
    const sourcePath = note?.path;
    if (!sourcePath) return;
    void reader().openMarkdownLink({ sourcePath, href }).catch(error => {
      if (liveNotePath.current === sourcePath) setImageMessage(error instanceof Error ? error.message : String(error));
    });
  }, [note?.path]);
  useEffect(() => {
    if (!excerptRegister) return;
    const insertExcerpt = (block: string) => {
      if (!sourceView || !note || !sharedDocument || sharedDocument.editingBlocked() || liveNotePath.current !== note.path || sourceView.dom.parentElement?.getAttribute('data-note-path') !== note.path) return false;
      const revision = sharedDocument.revision;
      const { doc, selection } = sourceView.state;
      const from = selection.main.head;
      const before = doc.sliceString(Math.max(0, from - 2), from);
      const prefix = from === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
      // A blank line keeps following prose out of the final blockquote.
      const suffix = from < doc.length && doc.sliceString(from, from + 1) !== '\n' ? '\n\n' : '\n';
      const insert = prefix + block + suffix;
      sourceView.dispatch({
        changes: { from, insert },
        selection: { anchor: from + insert.length },
        annotations: [Transaction.userEvent.of('input.excerpt'), isolateHistory.of('full')],
      });
      return sharedDocument.revision !== revision;
    };
    excerptRegister.current = insertExcerpt;
    return () => { if (excerptRegister.current === insertExcerpt) excerptRegister.current = () => false; };
  }, [excerptRegister, note?.path, sourceView, tab?.id, sharedDocument]);
  const [previewMap, setPreviewMap] = useState<DomTextMap>({ text: '', nodes: [] });
  const [selectedUnits, setSelectedUnits] = useState(0);
  const [paragraphUnits, setParagraphUnits] = useState(0);
  const [selectionToolbar, setSelectionToolbar] = useState<{ left: number; top: number } | null>(null);
  const lastSelectionToolbar = useRef<{ left: number; top: number } | null>(null);
  if (selectionToolbar) lastSelectionToolbar.current = selectionToolbar;
  const [sourceSelection, setSourceSelection] = useState<{ from: number; to: number; left: number; top: number; width: number; height: number } | null>(null);
  const pointerSelecting = useRef(false);
  const selectionCancelled = useRef(false);
  const selectionPointerId = useRef<number | null>(null);
  const selectionFrame = useRef<number | null>(null);
  const selectionGeneration = useRef(0);
  const handleSourceSelection = useCallback((selection: { from: number; to: number; left: number; top: number; width: number; height: number } | null) => {
    if (!pointerSelecting.current || !selection) setSourceSelection(selection);
  }, []);
  const shouldMeasureSelection = useCallback(() => !pointerSelecting.current, []);
  const onJumpRef = useRef(onJump); onJumpRef.current = onJump;
  const scrollMemoryRef = useRef(scrollMemory); scrollMemoryRef.current = scrollMemory;
  const onScrollMemoryRef = useRef(onScrollMemory); onScrollMemoryRef.current = onScrollMemory;
  const stableJump = useCallback((anchor: ReaderAnchor) => onJumpRef.current(anchor, note?.path), [note?.path]);
  const toggleTask = useCallback((position: number, checked: boolean, expectedSource: string) => {
    if (!sourceView || sourceView.state.readOnly || !note || hidden || sharedDocument?.editingBlocked() || label === '外部冲突' || liveNotePath.current !== note.path ||
        sourceView.dom.parentElement?.getAttribute('data-note-path') !== note.path) return false;
    // CodeMirror uses LF offsets; disk snapshots may retain CRLF.
    const expected = expectedSource.replace(/\r\n/g, '\n');
    const sourcePosition = expectedSource.slice(0, position).replace(/\r\n/g, '\n').length;
    const change = taskToggleChange(sourceView.state.doc.toString(), expected, sourcePosition, checked);
    if (!change) return false;
    sourceView.dispatch({ changes: change, annotations: [Transaction.userEvent.of('input.task'), isolateHistory.of('full')] });
    return true;
  }, [sourceView, note?.path, hidden, label, sharedDocument]);
  const host = useRef<HTMLDivElement>(null);
  const findMotion = useTopBarMotion(findOpen, reducedMotion, () =>
    headerTarget?.querySelector<HTMLElement>('[aria-label="查找"]') || host.current?.querySelector<HTMLElement>('.note-toolbar [aria-label="查找"]') || sourceView?.contentDOM || null);
  const selectionMotion = usePanelMotion(!!selectionToolbar && !clipboardMenu, reducedMotion, '8px', () =>
    mode === 'edit' ? sourceView?.contentDOM || null : headerTarget?.querySelector<HTMLElement>('[aria-label="切换到源码编辑"]') || null,
  'y', { enter: '--motion-feedback', exit: '--motion-exit', easing: '--motion-ease-drawer' });
  const clearModeMotion = () => {
    modeEnterAnim.current?.cancel();
    modeEnterAnim.current = null;
    modeExitAnim.current?.cancel();
    modeExitAnim.current = null;
    retiredExitAnim.current?.cancel();
    retiredExitAnim.current = null;
    delete contentRef.current?.dataset.modeTransition;
  };
  const switchMode = (nextMode: NoteMode) => {
    const currentView = mode === 'preview' ? 'preview' : 'edit';
    const targetView = nextMode === 'preview' ? 'preview' : 'edit';
    if (!reducedMotion && !hidden && note?.path && currentView !== targetView) {
      setExitingMode(currentView);
    }
    setMode(nextMode);
  };
  useLayoutEffect(() => {
    const path = note?.path || null, previous = previousContent.current;
    previousContent.current = { path, mode };
    if (!previous.path || !path || hidden || reducedMotion) {
      contentAnimation.current?.cancel(); contentAnimation.current = null;
      clearModeMotion();
      pendingModeTransition.current = null;
      setExitingMode(null);
      return;
    }
    if (previous.path !== path) {
      clearModeMotion();
      pendingModeTransition.current = null;
      setExitingMode(null);
      const node = contentRef.current; if (!node) return;
      const active = contentAnimation.current;
      const style = getComputedStyle(node);
      const from = active
        ? { transform: style.transform === 'none' ? 'translate3d(0px, 0, 0)' : style.transform, opacity: style.opacity }
        : { transform: 'translate3d(12px, 0, 0)', opacity: 0.45 };
      active?.cancel();
      const animation = node.animate([from, { transform: 'translate3d(0px, 0, 0)', opacity: 1 }], {
        duration: motionNumber(style, '--motion-content', 160), easing: motionText(style, '--motion-ease-enter', 'cubic-bezier(.22,1,.36,1)'),
      });
      if (!animation) return;
      contentAnimation.current = animation;
      animation.finished?.then(() => { if (contentAnimation.current === animation) contentAnimation.current = null; }).catch(() => {});
      return;
    }
    if (previous.mode === mode) return;
    contentAnimation.current?.cancel(); contentAnimation.current = null;
    const fromView = previous.mode === 'preview' ? 'preview' : 'edit';
    const toView = mode === 'preview' ? 'preview' : 'edit';
    if (fromView === toView) return;
    pendingModeTransition.current = { from: fromView, to: toView, seq: ++modeTransitionSeq.current };
    if (exitingMode !== fromView) setExitingMode(fromView);
  }, [note?.path, mode, hidden, reducedMotion]);
  useLayoutEffect(() => {
    const job = pendingModeTransition.current;
    if (!job || hidden || reducedMotion || exitingMode !== job.from) return;
    pendingModeTransition.current = null;
    const contentEl = contentRef.current;
    const editorEl = editorSurfaceRef.current;
    const previewEl = contentEl?.querySelector<HTMLElement>(':scope > .markdown-preview') || null;
    const incoming = job.to === 'preview' ? previewEl : editorEl;
    const outgoing = job.from === 'preview' ? previewEl : editorEl;

    const liveTransform = (el: HTMLElement | null) => {
      if (!el) return 'translate3d(0px, 0, 0) scale(1)';
      const t = getComputedStyle(el).transform;
      return !t || t === 'none' ? 'translate3d(0px, 0, 0) scale(1)' : t;
    };
    const liveOpacity = (el: HTMLElement | null, fallback: string) => el ? getComputedStyle(el).opacity : fallback;

    const hadEnter = !!modeEnterAnim.current;
    const hadExit = !!modeExitAnim.current;
    const incomingStart = (hadEnter || hadExit) && incoming
      ? { transform: liveTransform(incoming), opacity: liveOpacity(incoming, '0') }
      : null;
    const outgoingStart = (hadEnter || hadExit) && outgoing
      ? { transform: liveTransform(outgoing), opacity: liveOpacity(outgoing, '1') }
      : null;

    clearModeMotion();
    if (!contentEl || !incoming) {
      setExitingMode(null);
      return;
    }

    const direction = job.to === 'preview' ? 1 : -1;
    const style = getComputedStyle(contentEl);
    const enterDuration = motionNumber(style, '--motion-mode-enter', 300);
    const exitDuration = motionNumber(style, '--motion-mode-exit', 210);
    const easing = motionText(style, '--motion-ease-drawer', 'cubic-bezier(.32,.72,0,1)');

    contentEl.dataset.modeTransition = 'running';

    if (outgoing && outgoing !== incoming) {
      const fromFrame: Keyframe = outgoingStart ?? { transform: 'translate3d(0px, 0, 0) scale(1)', opacity: 1 };
      let exitAnim: Animation | null = null;
      try {
        exitAnim = outgoing.animate([
          fromFrame,
          { transform: `translate3d(${-direction * 24}px, 0, 0) scale(0.99)`, opacity: 0 },
        ], { duration: exitDuration, easing, fill: 'both' });
      } catch { exitAnim = null; }
      if (exitAnim) {
        modeExitAnim.current = exitAnim;
        exitAnim.finished?.then(() => {
          if (modeExitAnim.current !== exitAnim) return;
          modeExitAnim.current = null;
          retiredExitAnim.current = exitAnim;
          setExitingMode(null);
        }).catch(() => {});
      } else {
        setExitingMode(null);
      }
    } else {
      setExitingMode(null);
    }

    const enterFrom: Keyframe = incomingStart ?? { transform: `translate3d(${direction * 28}px, 0, 0) scale(0.992)`, opacity: 0 };
    let enterAnim: Animation | null = null;
    try {
      enterAnim = incoming.animate([
        enterFrom,
        { opacity: 1, offset: 0.62 },
        { transform: 'translate3d(0px, 0, 0) scale(1)', opacity: 1 },
      ], { duration: enterDuration, easing, fill: 'both' });
    } catch { enterAnim = null; }
    if (enterAnim) {
      modeEnterAnim.current = enterAnim;
      enterAnim.finished?.then(() => {
        if (modeEnterAnim.current !== enterAnim) return;
        modeEnterAnim.current = null;
        enterAnim?.cancel();
        delete contentEl.dataset.modeTransition;
      }).catch(() => {});
    } else {
      delete contentEl.dataset.modeTransition;
    }
  }, [mode, exitingMode, hidden, reducedMotion]);
  useLayoutEffect(() => {
    if (exitingMode === null && retiredExitAnim.current) {
      retiredExitAnim.current.cancel();
      retiredExitAnim.current = null;
    }
  }, [exitingMode]);
  useLayoutEffect(() => () => {
    contentAnimation.current?.cancel();
    clearModeMotion();
  }, []);
  const findInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const findFocusTarget = useRef<'find' | 'replace'>('find');
  const lastPath = useRef(note?.path);
  const [wordCount, setWordCount] = useState<{ path: string; units: number } | null>(null);
  const notePath = note?.path;
  // Defer only the display, never editing/recovery/save. A different document
  // must not inherit the previous one's count while its timer is pending.
  useEffect(() => {
    if (!notePath) return;
    const timer = window.setTimeout(() => setWordCount({ path: notePath, units: countMarkdownUnits(text) }), 300);
    return () => window.clearTimeout(timer);
  }, [notePath, text]);
  const totalUnits = wordCount?.path === notePath ? wordCount?.units : undefined;
  const matches = useMemo(() => !findOpen || hidden ? [] : mode === 'preview'
    ? findLiteralMatches(previewMap.text, findText, caseSensitive)
    : sourceView ? findSourceMatches(sourceView, findText, caseSensitive) : [],
  [mode, previewMap, findText, caseSensitive, sourceView, text, findOpen, hidden]);
  const activeMatch = currentIndex >= 0 && currentIndex < matches.length ? matches[currentIndex] : null;
  useEffect(() => {
    if (lastPath.current === note?.path) return;
    lastPath.current = note?.path;
    lastAppliedJumpSeq.current = findJumpSeq;
    setSourceSelection(null); setSelectionToolbar(null); setSelectedUnits(0);
    setFindOpen(false); setReplaceOpen(false); setFindText(''); setReplaceText(''); setCurrentIndex(-1);
  }, [note?.path]);
  useEffect(() => {
    const notePath = note?.path;
    if (!notePath || hidden) return;
    const memoryMode: MarkdownScrollMemory['mode'] = mode === 'preview' ? 'preview' : 'edit';
    let disposed = false;
    let frame = 0;
    let attempts = 0;
    let scrollTimer = 0;
    let scroller: HTMLElement | null = null;
    let observer: MutationObserver | null = null;
    const capture = () => {
      if (!scroller) return;
      const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      if (tab) tab.scroll[memoryMode] = scroller.scrollTop;
      onScrollMemoryRef.current({ pane: paneId, path: notePath, mode: memoryMode, scrollTop: scroller.scrollTop, ratio: maxScrollTop ? scroller.scrollTop / maxScrollTop : 0 });
    };
    const onScroll = () => {
      if (tab && scroller?.clientHeight) tab.scroll[memoryMode] = scroller.scrollTop;
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(capture, 140);
    };
    const stopWaiting = () => {
      cancelAnimationFrame(frame); frame = 0;
      observer?.disconnect(); observer = null;
    };
    const attach = () => {
      if (disposed || scroller) return;
      const found = host.current?.querySelector<HTMLElement>(memoryMode === 'preview' ? '.markdown-preview:not(.preview-loading)' : '.markdown-source-editor .cm-scroller') || null;
      if (!found) return;
      scroller = found;
      stopWaiting();
      const saved = scrollMemoryRef.current.find(entry => entry.pane === paneId && entry.path === notePath && entry.mode === memoryMode);
      const targetTop = tab
        ? Math.min(tab.scroll[memoryMode], Math.max(0, scroller.scrollHeight - scroller.clientHeight))
        : (saved ? resolveScrollTop(saved, Math.max(0, scroller.scrollHeight - scroller.clientHeight)) : scroller.scrollTop);
      // Do not overwrite user/script scroll if scroller already moved away from 0 before initial attach.
      if (targetTop > 0 || scroller.scrollTop === 0) scroller.scrollTop = targetTop;
      scroller.addEventListener('scroll', onScroll, { passive: true });
    };
    const poll = () => {
      attach();
      if (!scroller && !disposed && ++attempts < 600) frame = requestAnimationFrame(poll);
    };
    attach();
    if (!scroller && host.current) {
      observer = new MutationObserver(() => attach());
      observer.observe(host.current, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      frame = requestAnimationFrame(poll);
    }
    return () => {
      disposed = true;
      stopWaiting();
      window.clearTimeout(scrollTimer);
      if (scroller) { scroller.removeEventListener('scroll', onScroll); capture(); }
    };
  }, [note?.path, mode, paneId, tab?.id, hidden]);
  useLayoutEffect(() => {
    if (!findCommand || findCommand.pane !== paneId || findCommand.sequence === lastFindCommandSeq.current) return;
    lastFindCommandSeq.current = findCommand.sequence;
    const { findOpen: isOpen, replaceOpen: isReplace, findText: currentQuery } = findStateRef.current;
    if (isOpen && ((findCommand.mode === 'find' && !isReplace) || (findCommand.mode === 'replace' && isReplace))) {
      closeFind(true);
      return;
    }
    if (isOpen) {
      const openingReplace = findCommand.mode === 'replace';
      findFocusTarget.current = openingReplace && currentQuery ? 'replace' : 'find';
      setReplaceOpen(openingReplace);
      (findFocusTarget.current === 'replace' ? replaceInput.current : findInput.current)?.focus();
      return;
    }
    findFocusTarget.current = 'find';
    setFindText(''); setReplaceText(''); setCurrentIndex(-1);
    setFindOpen(true); setReplaceOpen(findCommand.mode === 'replace');
    findInput.current?.focus();
  }, [findCommand?.sequence, findCommand?.pane, paneId]);
  useLayoutEffect(() => {
    if (findOpen) (findFocusTarget.current === 'replace' ? replaceInput.current : findInput.current)?.focus();
  }, [findOpen, findMotion.present, replaceOpen]);
  useEffect(() => {
    if (findOpen) setCurrentIndex(matches.length ? 0 : -1);
  }, [findText, caseSensitive, note?.path, findOpen]);
  useEffect(() => {
    if (findOpen) setCurrentIndex(index => matches.length ? Math.max(0, Math.min(index, matches.length - 1)) : -1);
  }, [findOpen, matches.length]);
  useEffect(() => {
    if (mode !== 'preview' || !findOpen) { setPreviewMap({ text: '', nodes: [] }); return; }
    const root = host.current?.querySelector<HTMLElement>('.markdown-preview');
    if (!root) return;
    const update = () => setPreviewMap(readDomText(root));
    update();
    const observer = new MutationObserver(update); observer.observe(root, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [mode, findOpen, note?.path, text, revision]);
  useEffect(() => {
    if (!findOpen || findJumpSeq === lastAppliedJumpSeq.current) return;
    if (mode === 'preview') {
      const root = host.current?.querySelector<HTMLElement>('.markdown-preview');
      if (!root) return;
      if (findText && previewMap.nodes.length === 0 && text.trim().length > 0) return;
      lastAppliedJumpSeq.current = findJumpSeq;
      if (activeMatch) selectDomMatch(root, previewMap, activeMatch);
      return;
    }
    if (!sourceView) return;
    lastAppliedJumpSeq.current = findJumpSeq;
    if (activeMatch && activeMatch.to <= sourceView.state.doc.length) {
      sourceView.dispatch({ selection: { anchor: activeMatch.from, head: activeMatch.to }, effects: CodeMirrorView.scrollIntoView(activeMatch.from, { y: 'center' }) });
      // Keep keyboard focus in Find/Replace: Enter navigates matches instead
      // of replacing the selected document text with a newline.
    }
  }, [findOpen, findJumpSeq, mode, activeMatch?.from, activeMatch?.to, sourceView, previewMap, findText, text]);
  const outlineSource = sharedDocument || sourceView;
  const needHeadings = outline || mode === 'preview';
  const currentHeadings = useMemo(
    () => (needHeadings && note?.path && outlineSource ? markdownOutline(outlineSource) : []),
    [needHeadings, note?.path, outlineSource, revision, text],
  );
  const onCaretLine = useCallback((line: number) => {
    if (!outline || hidden || mode !== 'edit') return;
    let low = 0, high = currentHeadings.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (currentHeadings[mid].line <= line) low = mid + 1;
      else high = mid;
    }
    setActiveHeading(low > 0 ? currentHeadings[low - 1].line : null);
  }, [currentHeadings, hidden, mode, outline]);
  useEffect(() => {
    const container = host.current;
    if (!outline || hidden || !container || !currentHeadings.length) { setActiveHeading(null); return; }
    let frame = 0;
    const update = () => {
      frame = 0;
      if (mode === 'edit' && sourceView?.scrollDOM.clientHeight) {
        if (sourceOutlineScrolling(sourceView)) return;
        const box = sourceView.scrollDOM.getBoundingClientRect();
        const block = sourceView.lineBlockAtHeight(Math.max(0, box.top + Math.min(40, box.height * .2) - sourceView.documentTop));
        onCaretLine(sourceView.state.doc.lineAt(block.from).number - 1);
      } else if (mode === 'preview') {
        if (outlineScroll.current?.active) return;
        const preview = container.querySelector<HTMLElement>('.markdown-preview[data-preview-current="true"]');
        const nonce = preview?.dataset.headingNonce;
        if (!preview || !nonce) { setActiveHeading(null); return; }
        const box = preview.getBoundingClientRect();
        const probe = box.top + Math.min(40, box.height * .2);
        let low = 0, high = currentHeadings.length;
        while (low < high) {
          const mid = (low + high) >>> 1;
          const mark = preview.querySelector(`[data-zuoren-heading="${nonce}:${currentHeadings[mid].line}"]`);
          if (mark && mark.getBoundingClientRect().top <= probe) low = mid + 1;
          else high = mid;
        }
        setActiveHeading(low > 0 ? currentHeadings[low - 1].line : null);
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const scroll = (event: Event) => {
      if (event.target === sourceView?.scrollDOM || (event.target instanceof Element && event.target.matches('.markdown-preview'))) schedule();
    };
    container.addEventListener('scroll', scroll, true);
    const resize = new ResizeObserver(schedule); resize.observe(container);
    const preview = mode === 'preview' ? new MutationObserver(schedule) : null;
    preview?.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-preview-current', 'data-heading-nonce'] });
    schedule();
    return () => { cancelAnimationFrame(frame); container.removeEventListener('scroll', scroll, true); resize.disconnect(); preview?.disconnect(); };
  }, [currentHeadings, hidden, mode, note?.path, onCaretLine, outline, sourceView, tab?.id]);
  const refreshParagraphUnitsRef = useRef<() => void>(() => {});
  useEffect(() => {
    setSelectedUnits(0); setParagraphUnits(0);
    let raf = 0;
    let lastBlock: HTMLElement | null = null;
    let lastText = '';
    const updateSelection = () => {
      raf = 0;
      if (pointerSelecting.current) return;
      const selection = window.getSelection();
      const element = host.current;
      if (!selection || !element || !selection.anchorNode || !element.contains(selection.anchorNode)) {
        if (lastBlock !== null || lastText !== '') { lastBlock = null; lastText = ''; setParagraphUnits(0); }
        return;
      }
      const anchorElement = selection.anchorNode.nodeType === Node.ELEMENT_NODE ? selection.anchorNode as Element : selection.anchorNode.parentElement;
      const block = anchorElement?.closest<HTMLElement>('p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,td,th,.cm-line') || null;
      if (!block || !element.contains(block)) {
        if (lastBlock !== null || lastText !== '') { lastBlock = null; lastText = ''; setParagraphUnits(0); }
        return;
      }
      const blockText = block.textContent || '';
      if (block === lastBlock && blockText === lastText) return;
      lastBlock = block;
      lastText = blockText;
      setParagraphUnits(countTextUnits(blockText));
    };
    const scheduleUpdate = () => {
      if (pointerSelecting.current) return;
      if (!raf) raf = requestAnimationFrame(updateSelection);
    };
    refreshParagraphUnitsRef.current = scheduleUpdate;
    document.addEventListener('selectionchange', scheduleUpdate);
    return () => {
      cancelAnimationFrame(raf);
      if (refreshParagraphUnitsRef.current === scheduleUpdate) refreshParagraphUnitsRef.current = () => {};
      document.removeEventListener('selectionchange', scheduleUpdate);
    };
  }, [note?.path, mode]);
  useEffect(() => {
    if (mode !== 'edit' || hidden) setSourceSelection(null);
    if (mode !== 'edit' || hidden || !sourceSelection || !sourceView) {
      setSelectionToolbar(null);
      setSelectedUnits(0);
      return;
    }
    const toolbarWidth = Math.min(700, window.innerWidth - 20);
    const centered = sourceSelection.left + sourceSelection.width / 2 - toolbarWidth / 2;
    const maxLeft = Math.max(10, window.innerWidth - toolbarWidth - 10);
    setSelectedUnits(countTextUnits(sourceView.state.sliceDoc(sourceSelection.from, sourceSelection.to)));
    setSelectionToolbar({ left: Math.min(maxLeft, Math.max(10, centered)), top: Math.max(8, sourceSelection.top - 44) });
  }, [mode, hidden, sourceSelection, sourceView]);
  useEffect(() => {
    if (!sourceView) return;
    const cancelPointerSelection = () => {
      selectionGeneration.current++;
      selectionCancelled.current = true;
      if (selectionFrame.current !== null) cancelAnimationFrame(selectionFrame.current);
      selectionFrame.current = null;
      setSourceSelection(null);
      setSelectionToolbar(null);
      setSelectedUnits(0);
    };
    const startPointerSelection = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if (selectionFrame.current !== null) cancelAnimationFrame(selectionFrame.current);
      selectionFrame.current = null;
      selectionGeneration.current++;
      pointerSelecting.current = true;
      selectionCancelled.current = false;
      selectionPointerId.current = event.pointerId;
      setSelectionToolbar(null);
      setSelectedUnits(0);
    };
    const finishPointerSelection = (event: PointerEvent) => {
      if (!pointerSelecting.current || (selectionPointerId.current !== null && event.pointerId !== selectionPointerId.current)) return;
      if (selectionCancelled.current) {
        pointerSelecting.current = false;
        selectionCancelled.current = false;
        selectionPointerId.current = null;
        setSourceSelection(null);
        return;
      }
      const generation = selectionGeneration.current;
      selectionFrame.current = requestAnimationFrame(() => {
        selectionFrame.current = null;
        if (!pointerSelecting.current || generation !== selectionGeneration.current) return;
        pointerSelecting.current = false;
        selectionPointerId.current = null;
        refreshParagraphUnitsRef.current();
        const selection = sourceView.state.selection.main;
        if (!sourceView.hasFocus || selection.empty) { setSourceSelection(null); return; }
        const start = sourceView.coordsAtPos(selection.from), end = sourceView.coordsAtPos(selection.to);
        if (!start || !end) { setSourceSelection(null); return; }
        setSourceSelection({ from: selection.from, to: selection.to, left: Math.min(start.left, end.left), top: Math.min(start.top, end.top), width: Math.abs(end.left - start.left), height: Math.max(start.bottom, end.bottom) - Math.min(start.top, end.top) });
      });
    };
    const handlePointerCancel = (event: PointerEvent) => {
      if (event.pointerId === selectionPointerId.current) cancelPointerSelection();
    };
    const handleKeyDown = () => {
      if (pointerSelecting.current) {
        pointerSelecting.current = false;
        selectionCancelled.current = false;
        selectionPointerId.current = null;
      }
    };
    sourceView.dom.addEventListener('pointerdown', startPointerSelection);
    window.addEventListener('pointerup', finishPointerSelection);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('blur', cancelPointerSelection);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      sourceView.dom.removeEventListener('pointerdown', startPointerSelection);
      window.removeEventListener('pointerup', finishPointerSelection);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('blur', cancelPointerSelection);
      window.removeEventListener('keydown', handleKeyDown, true);
      cancelPointerSelection();
      pointerSelecting.current = false;
      selectionCancelled.current = false;
      selectionPointerId.current = null;
    };
  }, [sourceView, mode, note?.path, hidden]);

  function navigate(direction: 1 | -1) {
    setCurrentIndex(stepMatchIndex(matches.length, currentIndex, direction));
    setFindJumpSeq(seq => seq + 1);
  }
  function toggleReplace() {
    const opening = !replaceOpen;
    findFocusTarget.current = opening ? 'replace' : 'find';
    setReplaceOpen(opening);
  }
  function closeFind(restoreEditorFocus = false) {
    lastAppliedJumpSeq.current = findJumpSeq;
    setFindOpen(false);
    setReplaceOpen(false);
    setFindText('');
    setReplaceText('');
    setCurrentIndex(-1);
    const preview = host.current?.querySelector<HTMLElement>('.markdown-preview');
    const selection = window.getSelection();
    if (preview && selection?.anchorNode && preview.contains(selection.anchorNode)) selection.removeAllRanges();
    if (restoreEditorFocus) {
      if (mode === 'edit' && sourceView) sourceView.focus();
      else if (mode === 'preview') preview?.focus({ preventScroll: true });
    }
  }
  function onFindKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeFind(true); }
    else if (event.key === 'Enter') { event.preventDefault(); navigate(event.shiftKey ? -1 : 1); }
  }
  function onReplaceKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeFind(true); }
    else if (event.key === 'Enter') { event.preventDefault(); void replaceCurrent(); }
  }
  function replaceCurrent() {
    if (replacing || mode === 'preview' || !sourceView) return;
    if (sourceView) {
      const liveMatches = findSourceMatches(sourceView, findText, caseSensitive);
      const liveIndex = Math.min(Math.max(currentIndex, 0), liveMatches.length - 1);
      const liveMatch = liveMatches[liveIndex];
      if (!liveMatch) return;
      setReplacing(true);
      try {
        sourceView.dispatch({ changes: { from: liveMatch.from, to: liveMatch.to, insert: replaceText }, selection: { anchor: liveMatch.from + replaceText.length }, effects: CodeMirrorView.scrollIntoView(liveMatch.from, { y: 'center' }) });
        const nextMatches = findSourceMatches(sourceView, findText, caseSensitive);
        setCurrentIndex(nextMatches.length ? Math.min(liveIndex, nextMatches.length - 1) : -1);
        if (nextMatches.length) setFindJumpSeq(seq => seq + 1);
      } finally { queueMicrotask(() => setReplacing(false)); }
      return;
    }
  }
  function replaceAll() {
    if (replacing || mode === 'preview' || !sourceView) return;
    if (sourceView) {
      const liveMatches = findSourceMatches(sourceView, findText, caseSensitive);
      if (!liveMatches.length) return;
      setReplacing(true);
      try {
        sourceView.dispatch({ changes: liveMatches.slice().reverse().map(match => ({ from: match.from, to: match.to, insert: replaceText })) });
        setCurrentIndex(-1);
      } finally { queueMicrotask(() => setReplacing(false)); }
      return;
    }
  }
  function runInlineFormat(format: MarkdownInlineFormat) {
    if (sourceView) {
      formatSourceSelection(sourceView, format);
      setSelectionToolbar(null);
      return;
    }
  }
  function runBlockFormat(format: MarkdownBlockFormat) {
    if (sourceView) {
      formatSourceBlock(sourceView, format);
      setSelectionToolbar(null);
      return;
    }
  }
  function runUndo() {
    if (sourceView) { cmUndo(sourceView); sourceView.focus(); return; }

  }
  function runRedo() {
    if (sourceView) { cmRedo(sourceView); sourceView.focus(); return; }

  }
  return <section className="pane note-pane markdown-workspace" data-pane-id={paneId} style={hidden ? { display: 'none' } : undefined} onPointerDownCapture={() => onActivate(paneId)} onFocusCapture={() => onActivate(paneId)} onKeyDownCapture={event => {
    if (mode === 'preview' && sourceView && !hidden && label !== '外部冲突' && !event.nativeEvent.isComposing && event.keyCode !== 229 &&
        !event.defaultPrevented && (event.ctrlKey || event.metaKey) && !event.altKey && (event.target as Element).closest?.('.markdown-preview')) {
      const key = event.key.toLowerCase();
      if ((key === 'z' || (key === 'y' && !event.shiftKey)) && (key === 'y' || event.shiftKey ? cmRedo(sourceView) : cmUndo(sourceView))) {
        event.preventDefault(); event.stopPropagation(); return;
      }
    }
    if (sourceView && !hidden && !event.defaultPrevented && !event.nativeEvent.isComposing && event.keyCode !== 229
      && (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z'
      && !(event.target as Element | null)?.closest?.('input, textarea')) {
      event.preventDefault(); event.stopPropagation(); cmRedo(sourceView); sourceView.focus(); return;
    }
    if (!note || hidden || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 ||
        !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return;
    // Pane capture covers reading/Find too, with the current callback and
    // without rebuilding CodeMirror or its undo history.
    event.preventDefault(); event.stopPropagation(); onSave();
  }}>
    {(() => {
      const header = <MarkdownWorkspaceHeader path={note?.path || ''} caption={caption} label={label} onSave={onSave} canSave={!!note && (label === '编辑中' || label === '保存失败')} mode={mode === 'preview' ? 'preview' : 'edit'} outline={outline} onFind={() => {
        if (findOpen && !replaceOpen) { closeFind(true); return; }
        if (findOpen) { findFocusTarget.current = 'find'; setReplaceOpen(false); findInput.current?.focus(); return; }
        findFocusTarget.current = 'find'; setFindText(''); setReplaceText(''); setCurrentIndex(-1); setFindOpen(true); setReplaceOpen(false); findInput.current?.focus();
      }} onToggleMode={() => switchMode(mode === 'preview' ? 'edit' : 'preview')} onToggleOutline={() => setOutline(value => !value)} compact={unifiedHeader} enabled={!!note} controls={headerControls}/>;
      return unifiedHeader ? headerTarget && createPortal(<div data-note-controls={paneId}>{header}</div>, headerTarget) : header;
    })()}
    {findMotion.present && <div ref={findMotion.ref as React.RefObject<HTMLDivElement | null>} data-glass-host={liquidGlass ? '' : undefined} className="find-bar" role="search" aria-label={`查找当前${paneId === 'primary' ? '左' : '右'}栏笔记`} aria-hidden={!findOpen}>
      <LiquidGlassSurface variant="popover" blur={10} />
      <div className="search find-search"><Search size={16} aria-hidden="true"/><input ref={findInput} aria-label="查找文本" placeholder="查找" value={findText} onChange={event => { setFindText(event.target.value); setCurrentIndex(0); setFindJumpSeq(seq => seq + 1); }} onKeyDown={onFindKeyDown}/></div>
      <button type="button" className="find-replace-toggle" aria-label={replaceOpen ? '收起替换' : '展开替换'} title={replaceOpen ? '收起替换' : '展开替换'} aria-expanded={replaceOpen} onClick={toggleReplace}><span aria-hidden="true">替</span></button>
      {replaceOpen && <div className="search find-search find-replace-field"><input ref={replaceInput} aria-label="替换为" placeholder="替换为" value={replaceText} onChange={event => setReplaceText(event.target.value)} onKeyDown={onReplaceKeyDown}/></div>}
      <span className="find-count" aria-live="polite">{matches.length ? `${activeMatch ? currentIndex + 1 : 0} / ${matches.length}` : '0 / 0'}</span>
      <button type="button" className={caseSensitive ? 'selected' : ''} aria-label="区分大小写" aria-pressed={caseSensitive} title="区分大小写" onClick={() => { setCaseSensitive(value => !value); setCurrentIndex(0); setFindJumpSeq(seq => seq + 1); }}>Aa</button>
      <button type="button" aria-label="上一个匹配" title="上一个（Shift+Enter）" disabled={!matches.length} onClick={() => navigate(-1)}>↑</button>
      <button type="button" aria-label="下一个匹配" title="下一个（Enter）" disabled={!matches.length} onClick={() => navigate(1)}>↓</button>
      {replaceOpen && (mode === 'preview'
        ? <button type="button" className="find-replace-action" onClick={() => { switchMode('edit'); if (findText) setFindJumpSeq(seq => seq + 1); }}>切到编辑后替换</button>
        : <><button type="button" className="find-replace-action" disabled={!activeMatch || replacing} onClick={replaceCurrent}>替换</button><button type="button" className="find-replace-action" disabled={!matches.length || replacing} onClick={replaceAll}>全部替换</button></>)}
      <button type="button" aria-label="关闭查找" title="关闭（Esc）" onClick={() => closeFind(true)}>×</button>
    </div>}
    {(imageMessage || pendingImage?.error) && <div className="note-image-paste-status" role="status">
      {imageMessage && <span>{imageMessage}</span>}
      {pendingImage?.error && <span>{`${pendingImage.phase === 'body' ? '图片引用已插入，正文尚未保存' : pendingImage.savedPath ? '图片已保存，引用尚未插入' : '图片尚未插入'}：${pendingImage.error}`}</span>}
      {pendingImage?.savedPath && <code title={pendingImage.notePath}>{pendingImage.savedPath}</code>}
      {pendingImage?.error && <>{pendingImage.retryAllowed && <button onClick={() => sharedDocument?.retryImagePaste(pendingImage.id)}>重试</button>}<button onClick={() => sharedDocument?.cancelImagePaste(pendingImage.id)}>取消此项</button></>}
      {imageMessage && <button aria-label="关闭编辑提示" onClick={() => setImageMessage('')}>×</button>}
    </div>}
    <div className="note-body" ref={host} onContextMenu={mode === 'edit' ? openClipboardMenu : undefined}>
      {!note ? <div className="empty-state"><FileText size={28}/><p>打开或新建 Markdown 笔记</p><small>编辑后自动保存</small></div> : <div className="note-content" ref={contentRef}><div ref={editorSurfaceRef} className={'note-editor-surface' + (exitingMode === 'edit' ? ' is-mode-exiting' : '')} aria-hidden={exitingMode === 'edit' || undefined} inert={exitingMode === 'edit'} style={{ display: mode === 'preview' && exitingMode !== 'edit' ? 'none' : 'flex' }}><MarkdownSourceEditor notePath={note.path} onView={setSourceView} onSelectionChange={handleSourceSelection} shouldMeasureSelection={shouldMeasureSelection} onCaretLine={onCaretLine} onMessage={setImageMessage} sharedDocument={sharedDocument!} tab={tab!}/></div>{(mode === 'preview' || exitingMode === 'preview') && <MarkdownPreview notePath={note.path} text={text} headings={currentHeadings} onJump={stableJump} onToggleTask={toggleTask} onOpenLink={openMarkdownLink} exiting={exitingMode === 'preview'}/>}</div>}
      <OutlinePanel open={outline} label="Markdown 大纲" emptyText="使用标题组织笔记后，目录会出现在这里。"
        onClose={() => setOutline(false)}
        returnFocus={() => document.querySelector(`[data-note-controls="${paneId}"] [data-outline-toggle]`) || host.current?.querySelector('[data-outline-toggle]') || null}
        items={currentHeadings.map((item, index) => ({ id: String(index), label: item.text, depth: item.level - 1, indicator: String(item.level), active: item.line === activeHeading }))}
        onSelect={(entry, { keyboard }) => { const index = Number(entry.id), item = currentHeadings[index]; if (!item) return;
          if (mode === 'edit' && sourceView) { const line = sourceView.state.doc.line(Math.min(item.line + 1, sourceView.state.doc.lines)); if (scrollSourceOutline(sourceView, line.from, !keyboard)) setActiveHeading(item.line); return; }
          const preview = host.current?.querySelector<HTMLElement>('.markdown-preview'), nonce = preview?.dataset.headingNonce;
          if (preview?.dataset.previewCurrent === 'true' && nonce && item.line !== undefined) {
            const heading = preview.querySelector(`[data-zuoren-heading="${nonce}:${item.line}"]`); if (!heading) return;
            heading.scrollIntoView?.({ block: 'start', behavior: 'auto' });
            if (outlineScroll.current?.host !== preview) { outlineScroll.current?.destroy(); outlineScroll.current = new OutlineScrollMotion(preview); }
            if (outlineScroll.current.start(() => preview.dataset.previewCurrent === 'true' && preview.dataset.headingNonce === nonce ? outlineTargetTop(preview, heading) : null)) setActiveHeading(item.line);
          } }}/>
    </div>
    <ContextMenu open={!!clipboardMenu && !hidden && mode === 'edit'} x={clipboardMenu?.x ?? 0} y={clipboardMenu?.y ?? 0}
      label="编辑快捷菜单" onClose={() => setClipboardMenu(null)} returnFocus={sourceView?.contentDOM}>
      <button role="menuitem" disabled={!clipboardMenu?.selected} onClick={() => runClipboard('copy')}>复制</button>
      <button role="menuitem" disabled={!clipboardMenu?.selected || sharedDocument?.editingBlocked()} onClick={() => runClipboard('cut')}>剪切</button>
      <button role="menuitem" disabled={sharedDocument?.editingBlocked()} onClick={() => runClipboard('paste')}>粘贴</button>
    </ContextMenu>
    {selectionMotion.present && lastSelectionToolbar.current && <div ref={selectionMotion.ref as React.RefObject<HTMLDivElement | null>} data-glass-host={liquidGlass ? '' : undefined} className="selection-toolbar" role="toolbar" aria-label="选中文本格式" style={{ left: lastSelectionToolbar.current.left, top: lastSelectionToolbar.current.top }} aria-hidden={!selectionToolbar || !!clipboardMenu} onPointerDown={event => event.preventDefault()}>
      <LiquidGlassSurface variant="popover" blur={10} />
      <button title="复制（Ctrl+C）" onClick={() => runClipboard('copy')}>复制</button>
      <button title="剪切（Ctrl+X）" disabled={sharedDocument?.editingBlocked()} onClick={() => runClipboard('cut')}>剪切</button>
      <span className="format-divider" aria-hidden="true" />
      <button title="加粗（Ctrl+B）" onClick={() => runInlineFormat('bold')}>B</button>
      <button title="斜体（Ctrl+I）" onClick={() => runInlineFormat('italic')}><i>I</i></button>
      <button title="行内代码" onClick={() => runInlineFormat('code')}>`</button>
      <button title="高亮" onClick={() => runInlineFormat('highlight')}>高亮</button>
      <button title="删除线" onClick={() => runInlineFormat('strike')}>删除线</button>
      <button title="链接" onClick={() => runInlineFormat('link')}>链接</button>
      <span className="format-divider" aria-hidden="true" />
      <button title="二级标题" onClick={() => runBlockFormat('heading')}>H2</button>
      <button title="引用" onClick={() => runBlockFormat('quote')}>引用</button>
      <button title="无序列表" onClick={() => runBlockFormat('bullet')}>• 列表</button>
      <button title="有序列表" onClick={() => runBlockFormat('ordered')}>1. 列表</button>
      <button title="待办事项" onClick={() => runBlockFormat('task')}>待办</button>
      <button title="插入表格" onClick={() => runBlockFormat('table')}>表格</button>
      <span className="format-divider" aria-hidden="true" />
      <button title="撤销（Ctrl+Z）" onClick={runUndo}>撤销</button>
      <button title="重做（Ctrl+Y）" onClick={runRedo}>重做</button>
    </div>}
    {note && <footer data-glass-host={liquidGlass ? '' : undefined} className="note-foot" aria-label="字数统计" aria-live="polite"><LiquidGlassSurface variant="dock" blur={4} /><span className="word-stats"><span>{totalUnits === undefined ? '全文统计中…' : `全文 ${totalUnits.toLocaleString('zh-CN')} 字`}</span><span>本段 {paragraphUnits.toLocaleString('zh-CN')} 字</span><span className={selectedUnits ? 'has-selection' : ''}>已选 {selectedUnits.toLocaleString('zh-CN')} 字</span></span></footer>}
  </section>;
}
