import React, { useContext, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, ChevronDown, ChevronRight, Folder, FolderOpen, Plus, X } from 'lucide-react';
import type { DirectoryListing } from '../types';
import { filePathKey } from '../pathIdentity.cjs';
import { buildFolderItems, folderBaseName } from './folderRoots.cjs';
import { ReducedMotionContext, usePanelMotion } from '../uiMotion';
import { useOverlayFocus } from '../ui/overlays';
import { GlassButton, LiquidGlassSurface, useLiquidGlass } from '../ui/liquidGlass';

export interface FolderSwitcherProps {
  roots: string[];
  activeRoot: string;
  directory: DirectoryListing | null;
  rootDirectories: Record<string, string>;
  disabled?: boolean;
  onSelectRoot: (rootPath: string) => void;
  onAddRoot: () => void;
  onNewNote: () => void;
  onRemoveRoot: (rootPath: string) => void;
  onNavigate: (directoryPath: string, motion?: 'enter' | 'exit') => void;
  fileMoveTargetProps: (targetDirectory: string) => HTMLAttributes<HTMLElement>;
}

export function FolderSwitcher({
  roots,
  activeRoot,
  directory,
  rootDirectories,
  disabled = false,
  onSelectRoot,
  onAddRoot,
  onNewNote,
  onRemoveRoot,
  onNavigate,
  fileMoveTargetProps,
}: FolderSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 16, top: 108, maxHeight: 360 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const reducedMotion = useContext(ReducedMotionContext);
  const { active: liquidGlass, dark: liquidDark } = useLiquidGlass();
  const [highlightedPath, setHighlightedPath] = useState<string | null>(null);
  const motion = usePanelMotion(open, reducedMotion, 'down', () => triggerRef.current, 'scale', {
    enter: '--motion-overlay',
    exit: '--motion-exit',
    variant: liquidGlass ? 'liquid-morph' : 'default',
    origin: 'top-left',
  });
  const popoverRef = motion.ref as RefObject<HTMLDivElement | null>;
  const listRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const pillAnimRef = useRef<Animation | null>(null);
  const pillLastRectRef = useRef<{ top: number; height: number } | null>(null);
  const pillReadyRef = useRef(false);

  useOverlayFocus(open && motion.present, popoverRef, {
    kind: 'popover',
    onDismiss: () => setOpen(false),
    returnFocus: () => triggerRef.current,
  });

  const effectiveRoots = useMemo(() => {
    if (!activeRoot) return roots;
    const activeKey = filePathKey(activeRoot);
    return roots.some(item => filePathKey(item) === activeKey) ? roots : [activeRoot, ...roots];
  }, [roots, activeRoot]);

  const items = useMemo(() => buildFolderItems(effectiveRoots, rootDirectories), [effectiveRoots, rootDirectories]);
  const activeKey = filePathKey(activeRoot);
  const activeItem = items.find(item => filePathKey(item.path) === activeKey) || items[0] || null;

  useLayoutEffect(() => {
    if (!open || !motion.present) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = 248;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const top = Math.min(rect.bottom + 6, Math.max(8, window.innerHeight - 160));
      const maxHeight = Math.max(140, Math.min(380, window.innerHeight - top - 16));
      setPosition({ left, top, maxHeight });
    };
    updatePosition();
    const close = () => setOpen(false);
    const wheel = (event: WheelEvent) => {
      if (event.target instanceof Node && !popoverRef.current?.contains(event.target)) setOpen(false);
    };
    window.addEventListener('resize', updatePosition);
    window.addEventListener('blur', close);
    window.addEventListener('wheel', wheel, { capture: true, passive: true });
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('blur', close);
      window.removeEventListener('wheel', wheel, true);
    };
  }, [open, motion.present, popoverRef]);

  useLayoutEffect(() => {
    if (!open) setHighlightedPath(null);
  }, [open]);

  useLayoutEffect(() => {
    const pillEl = pillRef.current;
    const listEl = listRef.current;
    if (!open || !motion.present || !liquidGlass || !listEl || !pillEl) {
      pillAnimRef.current?.cancel();
      pillAnimRef.current = null;
      pillLastRectRef.current = null;
      pillReadyRef.current = false;
      if (pillEl) pillEl.hidden = true;
      return;
    }
    const rows = [...listEl.querySelectorAll<HTMLElement>('.ws-pop-row')];
    const targetKey = filePathKey(highlightedPath || activeRoot || '');
    const rowEl = rows.find(row => filePathKey(row.dataset.rootPath || '') === targetKey)
      || listEl.querySelector<HTMLElement>('.ws-pop-row.active')
      || rows[0];
    if (!rowEl) {
      pillAnimRef.current?.cancel();
      pillAnimRef.current = null;
      pillEl.hidden = true;
      pillLastRectRef.current = null;
      return;
    }
    const nextTop = rowEl.offsetTop;
    const nextHeight = rowEl.offsetHeight;
    if (nextHeight <= 0) {
      pillEl.hidden = true;
      return;
    }
    const canAnimate = !reducedMotion && pillReadyRef.current && pillLastRectRef.current !== null;
    let fromTop = pillLastRectRef.current?.top ?? nextTop;
    let fromHeight = pillLastRectRef.current?.height ?? nextHeight;
    if (canAnimate && pillAnimRef.current?.playState === 'running') {
      try {
        const style = getComputedStyle(pillEl);
        const matrix = new DOMMatrixReadOnly(style.transform);
        if (Number.isFinite(matrix.m42)) {
          const baseH = parseFloat(pillEl.style.height) || nextHeight;
          fromTop = matrix.m42;
          fromHeight = baseH * (matrix.d || 1);
        }
      } catch {}
    }
    pillAnimRef.current?.cancel();
    pillAnimRef.current = null;
    pillEl.hidden = false;
    pillEl.style.height = `${nextHeight}px`;
    pillEl.style.transform = `translate3d(0, ${nextTop}px, 0) scaleY(1)`;
    pillLastRectRef.current = { top: nextTop, height: nextHeight };
    pillReadyRef.current = true;
    if (!canAnimate) return;
    if (Math.abs(nextTop - fromTop) < 0.5 && Math.abs(nextHeight - fromHeight) < 0.5) return;
    const sy = Math.max(0.5, fromHeight / nextHeight);
    let nextAnim: Animation | null = null;
    try {
      nextAnim = pillEl.animate([
        { transform: `translate3d(0, ${fromTop}px, 0) scaleY(${sy})` },
        { transform: `translate3d(0, ${nextTop}px, 0) scaleY(1)` },
      ], {
        duration: 240,
        easing: 'cubic-bezier(0.22, 1.15, 0.36, 1)',
      });
    } catch {
      nextAnim = null;
    }
    if (!nextAnim) return;
    pillAnimRef.current = nextAnim;
    nextAnim.onfinish = () => { if (pillAnimRef.current === nextAnim) pillAnimRef.current = null; };
    nextAnim.oncancel = () => { if (pillAnimRef.current === nextAnim) pillAnimRef.current = null; };
  }, [open, motion.present, liquidGlass, reducedMotion, highlightedPath, activeRoot, items.length]);

  useLayoutEffect(() => () => { pillAnimRef.current?.cancel(); }, []);

  if (!activeRoot && !items.length) {
    return (
      <div className="folder-switcher">
        <div className="folder-switcher-row">
          <button
            type="button"
            data-glass-host={liquidGlass ? '' : undefined}
            className="folder-switcher-trigger empty-root-trigger"
            aria-label="添加文件夹"
            title="添加文件夹"
            disabled={disabled}
            onClick={() => onAddRoot()}
          >
            <LiquidGlassSurface variant="bar" pull />
            <FolderOpen size={14} strokeWidth={liquidGlass ? 1.65 : 2} className="ws-folder-icon" />
            <span className="ws-name">添加文件夹…</span>
          </button>
          {liquidGlass ? (
            <GlassButton
              material="tinted"
              size="sm"
              pull={!reducedMotion}
              className={`new-note-action folder-switcher-new-note w-[34px] !h-[34px] !px-0 text-white ${liquidDark ? '!bg-[#c94c3a]' : '!bg-[#b83728]'}`}
              aria-label="新笔记"
              title="新笔记"
              disabled={disabled}
              onClick={() => onNewNote()}
            >
              <Plus size={16} />
            </GlassButton>
          ) : (
            <button
              type="button"
              className="new-note-action folder-switcher-new-note"
              aria-label="新笔记"
              title="新笔记"
              disabled={disabled}
              onClick={() => onNewNote()}
            >
              <Plus size={16} />
            </button>
          )}
        </div>
      </div>
    );
  }

  const displayName = activeItem?.name || folderBaseName(activeRoot);
  const showSubfolderNav = !!(activeRoot && directory && directory.parent);

  return (
    <div className="folder-switcher">
      <div className="folder-switcher-row">
        <button
          ref={triggerRef}
          type="button"
          data-glass-host={liquidGlass ? '' : undefined}
          className={'folder-switcher-trigger' + (open ? ' open' : '')}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="切换资料文件夹"
          title={activeRoot || displayName}
          disabled={disabled}
          onClick={() => setOpen(value => !value)}
        >
          <LiquidGlassSurface variant="bar" pull />
          <FolderOpen size={14} strokeWidth={liquidGlass ? 1.65 : 2} className="ws-folder-icon" />
          <span className="ws-name">{displayName}</span>
          {items.length > 1 && <span className="ws-count" aria-label={`共 ${items.length} 个文件夹`}>{items.length}</span>}
          <ChevronDown size={13} className="ws-chevron" />
        </button>
        {liquidGlass ? (
          <GlassButton
            material="tinted"
            size="sm"
            pull={!reducedMotion}
            className={`new-note-action folder-switcher-new-note w-[34px] !h-[34px] !px-0 text-white ${liquidDark ? '!bg-[#c94c3a]' : '!bg-[#b83728]'}`}
            aria-label="新笔记"
            title="新笔记"
            disabled={disabled}
            onClick={() => { setOpen(false); onNewNote(); }}
          >
            <Plus size={16} />
          </GlassButton>
        ) : (
          <button
            type="button"
            className="new-note-action folder-switcher-new-note"
            aria-label="新笔记"
            title="新笔记"
            disabled={disabled}
            onClick={() => { setOpen(false); onNewNote(); }}
          >
            <Plus size={16} />
          </button>
        )}
      </div>

      {showSubfolderNav && directory && (
        <div className="folder-navigation">
          <button
            {...(directory.parent ? fileMoveTargetProps(directory.parent) : {})}
            data-glass-host={liquidGlass ? '' : undefined}
            type="button"
            className="folder-back"
            aria-label="返回上一级文件夹"
            title="返回上一级"
            onClick={() => directory.parent && onNavigate(directory.parent, 'exit')}
          >
            <LiquidGlassSurface variant="bar" blur={4} />
            <ArrowLeft size={15} />
          </button>
          <div data-glass-host={liquidGlass ? '' : undefined} className="folder-address" aria-label="当前文件夹地址" title={directory.directory}>
            <LiquidGlassSurface variant="bar" blur={4} />
            <div className="folder-crumbs">
              {directory.breadcrumbs.map((crumb, index) => (
                <React.Fragment key={crumb.path}>
                  {index > 0 && <ChevronRight size={11} className="crumb-separator" />}
                  <button
                    {...fileMoveTargetProps(crumb.path)}
                    type="button"
                    title={crumb.path}
                    aria-current={index === directory.breadcrumbs.length - 1 ? 'location' : undefined}
                    onClick={() => onNavigate(crumb.path, index < directory.breadcrumbs.length - 1 ? 'exit' : undefined)}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
        </div>
      )}

      {motion.present && createPortal(
        <div
          ref={popoverRef}
          data-glass-host={liquidGlass ? '' : undefined}
          className="folder-switcher-popover"
          aria-label="已添加文件夹"
          aria-hidden={!open}
          tabIndex={-1}
          style={{ left: position.left, top: position.top, maxHeight: position.maxHeight }}
        >
          <LiquidGlassSurface variant="popover" tint={0.97} />
          <div
            className="ws-pop-content"
            style={{
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
              maxHeight: '100%',
              flex: '1 1 auto',
              position: 'relative',
              zIndex: 1,
            }}
          >
            <div className="ws-pop-header">
              <span>已添加文件夹</span>
              <span>{items.length} 个</span>
            </div>
            <div
              ref={listRef}
              className="ws-pop-list"
              role="listbox"
              aria-label="文件夹列表"
              style={liquidGlass ? { position: 'relative' } : undefined}
              onMouseLeave={() => { if (liquidGlass) setHighlightedPath(null); }}
              onBlur={event => {
                if (liquidGlass && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setHighlightedPath(null);
                }
              }}
            >
              {liquidGlass && (
                <span
                  ref={pillRef}
                  className="ws-pop-active-pill"
                  aria-hidden="true"
                  hidden
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: 0,
                    zIndex: 0,
                    pointerEvents: 'none',
                  }}
                />
              )}
              {items.map(item => {
                const isActive = filePathKey(item.path) === activeKey;
                const isHighlighted = liquidGlass && filePathKey(item.path) === filePathKey(highlightedPath || activeRoot || '');
                const subtitle = item.duplicate
                  ? (item.lastSubfolderName ? `${item.parentHint} · ${item.lastSubfolderName}` : item.parentHint)
                  : (item.lastSubfolderName ? `上次停在：${item.lastSubfolderName}` : item.parentHint);
                return (
                  <div
                    key={item.path}
                    className={'ws-pop-row' + (isActive ? ' active' : '')}
                    data-root-path={item.path}
                    data-highlighted={isHighlighted ? 'true' : undefined}
                    style={liquidGlass ? { position: 'relative', zIndex: 1 } : undefined}
                    onMouseEnter={() => { if (liquidGlass) setHighlightedPath(item.path); }}
                    onFocus={() => { if (liquidGlass) setHighlightedPath(item.path); }}
                  >
                    <button
                      type="button"
                      className="ws-pop-select"
                      role="option"
                      aria-selected={isActive}
                      title={item.path}
                      onClick={() => {
                        setOpen(false);
                        onSelectRoot(item.path);
                      }}
                    >
                      <span className="ws-pop-icon" aria-hidden="true">
                        {isActive ? <Check size={14} strokeWidth={liquidGlass ? 1.85 : 2} /> : <Folder size={14} strokeWidth={liquidGlass ? 1.65 : 2} />}
                      </span>
                      <span className="ws-pop-meta">
                        <span className="ws-pop-title">{item.name}</span>
                        {subtitle && <span className="ws-pop-sub" dir="rtl" title={subtitle}><bdi dir="ltr">{subtitle}</bdi></span>}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ws-pop-remove"
                      aria-label={`从列表移除 ${item.name}`}
                      title="从列表移除（不删除硬盘文件）"
                      onClick={event => {
                        event.stopPropagation();
                        if (items.length <= 1 || isActive) setOpen(false);
                        onRemoveRoot(item.path);
                      }}
                    >
                      <X size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="ws-pop-sep" role="separator" />
            <button
              type="button"
              className="ws-pop-add"
              onClick={() => {
                setOpen(false);
                onAddRoot();
              }}
            >
              <Plus size={14} />
              <span>添加文件夹…</span>
            </button>
          </div>
        </div>,
        document.querySelector('.app') || document.body,
      )}
    </div>
  );
}
