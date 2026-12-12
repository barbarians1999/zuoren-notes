import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { ArrowLeftRight, Columns2, Plus, RefreshCw, X } from 'lucide-react';
import { EditorView } from '@codemirror/view';
import type { FindCommand } from '../readerContext';
import type { MarkdownScrollMemory, ReaderAnchor } from '../types';
import { NotePane } from '../editor/NotePane';
import { createPortal } from 'react-dom';
import type { NoteWorkspace, NoteGroupId } from './noteWorkspace';
import type { NoteViewState } from './noteDocument';
import { ContextMenu } from '../ui/overlays';
import { GlassButton, useLiquidGlass } from '../ui/liquidGlass';
import { clearTabDragState, computeTabReorderTarget, getAppPortalHost, getTabDragState, setTabDragState, subscribeTabDrag, type TabDragState } from './tabDrag';

type PendingFlip = { draggedId: string; oldSlotLeft: number; siblingLefts: Map<string, number> };
const TAB_DRAG_THRESHOLD = 5;
const STRIP_DETACH_DISTANCE = 44;

export function NoteGroupPane({ workspace, group, findCommand, onJump, insertRegister, scrollMemory, rememberScroll, onOpen, onNew, onRight, onSplit, split, showSplitButton = true, hidden = false, tabsTarget, tabAddTarget = null, controlsTarget, foreground = true, onFocus }: {
  workspace: NoteWorkspace; group: NoteGroupId; findCommand: FindCommand | null;
  onJump: (anchor: ReaderAnchor, path?: string) => void; insertRegister: MutableRefObject<(block: string) => boolean>;
  scrollMemory: MarkdownScrollMemory[]; rememberScroll: (entry: MarkdownScrollMemory) => void;
  onOpen: () => void; onNew: () => void; onRight: (path: string) => void; onSplit: () => void; split: boolean; showSplitButton?: boolean; hidden?: boolean;
  tabsTarget: HTMLElement | null; tabAddTarget?: HTMLElement | null; controlsTarget: HTMLElement | null;
  foreground?: boolean; onFocus?: () => void;
}) {
  const { active: liquidGlass, dark: liquidDark, reducedMotion, reducedTransparency } = useLiquidGlass();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; trigger: HTMLElement | null } | null>(null);
  const [tabDrag, setTabDrag] = useState<TabDragState | null>(() => getTabDragState());
  const value = workspace.groups[group], tab = workspace.current(group), doc = tab?.document || null;
  const host = useRef<HTMLDivElement>(null);
  const clusterRef = useRef<HTMLDivElement>(null);
  const dragSessionRef = useRef<{
    tabId: string;
    anchorX: number;
    slotLeft: number;
    dx: number;
    tabWidth: number;
    tabHeight: number;
    offsetX: number;
    offsetY: number;
    initialIds: string[];
    detached: boolean;
    dropGroup: NoteGroupId | null;
  } | null>(null);
  const pendingFlipRef = useRef<PendingFlip | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => subscribeTabDrag(setTabDrag), []);
  useEffect(() => () => { dragCleanupRef.current?.(); }, []);
  useEffect(() => {
    if (!tab || hidden || workspace.focusRequest !== tab.id) return;
    let frame = 0;
    const focusTarget = () => {
      const target = host.current?.querySelector<HTMLElement>(tab.mode === 'preview' ? '.markdown-preview' : '.cm-content');
      if (!target) return false;
      if (!workspace.consumeFocus(tab.id)) return true;
      // Apply the restored CodeMirror selection to the DOM when focusing a tab.
      const editor = tab.mode === 'edit' ? EditorView.findFromDOM(target) : null;
      if (editor) editor.focus();
      else target.focus({ preventScroll: true });
      return true;
    };
    if (!focusTarget()) frame = requestAnimationFrame(() => { focusTarget(); });
    return () => cancelAnimationFrame(frame);
  }, [tab?.id, hidden, workspace, workspace.focusRequest]);
  useEffect(() => {
    if (hidden || workspace.activeGroup !== group || !tabsTarget || dragSessionRef.current) return;
    let frame = 0;
    const reveal = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => tabsTarget.querySelector<HTMLElement>(`[data-view-id="${tab?.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })); };
    reveal();
    const observer = new ResizeObserver(reveal); observer.observe(tabsTarget);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [tab?.id, hidden, workspace.activeGroup, tabsTarget, group]);
  useEffect(() => { setMenu(null); }, [workspace.activeGroup, hidden]);

  const tabOrderKey = value.tabs.map(item => item.id).join('\0');
  useLayoutEffect(() => {
    const flip = pendingFlipRef.current;
    const cluster = clusterRef.current;
    if (!flip || !cluster) return;
    pendingFlipRef.current = null;
    const reduced = typeof document !== 'undefined' && (document.querySelector<HTMLElement>('.app')?.dataset.motion === 'reduced' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const tabs = [...cluster.querySelectorAll<HTMLElement>('.document-tab[data-view-id]')];
    const draggedEl = tabs.find(el => el.dataset.viewId === flip.draggedId);
    const session = dragSessionRef.current;
    if (draggedEl && session && session.tabId === flip.draggedId && !session.detached) {
      const prevTransform = draggedEl.style.transform;
      draggedEl.style.transform = 'none';
      const newSlotLeft = draggedEl.getBoundingClientRect().left;
      const shift = newSlotLeft - flip.oldSlotLeft;
      session.slotLeft = newSlotLeft;
      session.anchorX += shift;
      session.dx -= shift;
      draggedEl.style.transform = `translate3d(${session.dx}px, 0, 0)`;
      if (prevTransform !== draggedEl.style.transform) {
        const activeDrag = getTabDragState();
        if (activeDrag && activeDrag.tabId === flip.draggedId) {
          setTabDragState({ ...activeDrag, dx: session.dx });
        }
      }
    }
    if (reduced) return;
    for (const el of tabs) {
      const id = el.dataset.viewId;
      if (!id || id === flip.draggedId) continue;
      const oldLeft = flip.siblingLefts.get(id);
      if (oldLeft === undefined) continue;
      const delta = oldLeft - el.getBoundingClientRect().left;
      if (Math.abs(delta) < 1) continue;
      el.getAnimations?.().forEach(anim => anim.cancel());
      el.animate?.(
        [{ transform: `translate3d(${delta}px, 0, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
        { duration: 150, easing: 'cubic-bezier(.22, 1, .36, 1)' },
      );
    }
  }, [tabOrderKey]);

  const selected = menu && value.tabs.find(tab => tab.id === menu.id);
  const scroll = rememberScroll;
  const tabStatusMeta = (item: NoteViewState) => {
    const docItem = item.document;
    const hasStatus = !!docItem && (!!docItem.externalReadError || docItem.label !== '已保存' || docItem.pendingImagePastes.some(image => image.error));
    const isDanger = !!docItem && (!!docItem.externalReadError || docItem.label === '保存失败' || docItem.label === '外部冲突' || docItem.pendingImagePastes.some(image => image.error));
    return { hasStatus, statusText: isDanger ? ' !' : ' •', isDanger };
  };
  const findDropGroup = (clientX: number, clientY: number): NoteGroupId | null => {
    const otherGroup: NoteGroupId = group === 'primary' ? 'secondary' : 'primary';
    const otherCluster = document.querySelector<HTMLElement>(`[data-tabs-group="${otherGroup}"]`);
    if (otherCluster) {
      const r = otherCluster.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && clientX >= r.left && clientX <= r.right && clientY >= r.top - 12 && clientY <= r.bottom + 12) return otherGroup;
    }
    const otherPane = document.querySelector<HTMLElement>(`[data-note-group="${otherGroup}"]`);
    if (otherPane) {
      const r = otherPane.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return otherGroup;
    }
    return null;
  };
  const startTabPointerDrag = (event: React.PointerEvent<HTMLDivElement>, item: NoteViewState) => {
    if (event.button !== 0 || (event.target as Element).closest('button[aria-label^="关闭"]')) return;
    const tabEl = event.currentTarget;
    const cluster = clusterRef.current;
    if (!cluster) return;
    dragCleanupRef.current?.();
    const startX = event.clientX, startY = event.clientY;
    const rect = tabEl.getBoundingClientRect();
    const offsetX = Math.max(0, Math.min(rect.width, startX - rect.left));
    const offsetY = Math.max(0, Math.min(rect.height, startY - rect.top));
    const initialIds = workspace.groups[group].tabs.map(entry => entry.id);
    const label = item.document?.note.path.split(/[\\/]/).pop() || '新标签';
    const status = tabStatusMeta(item);
    let active = false;
    let finished = false;
    const suppressClickOnce = () => {
      const block = (clickEvent: MouseEvent) => {
        clickEvent.preventDefault();
        clickEvent.stopPropagation();
      };
      window.addEventListener('click', block, true);
      window.setTimeout(() => window.removeEventListener('click', block, true), 0);
    };
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('blur', onCancel);
      window.removeEventListener('keydown', onKeyDown, true);
      document.body?.classList?.remove('is-tab-dragging');
      dragSessionRef.current = null;
      pendingFlipRef.current = null;
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
      clearTabDragState();
      try { if (tabEl.hasPointerCapture?.(event.pointerId)) tabEl.releasePointerCapture(event.pointerId); } catch {}
    };
    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === 'Escape') {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        onCancel();
      }
    };
    const onCancel = () => {
      if (active) {
        const currentIds = workspace.groups[group].tabs.map(entry => entry.id);
        const origIndex = initialIds.indexOf(item.id);
        if (origIndex >= 0 && currentIds.includes(item.id) && currentIds.join('\0') !== initialIds.join('\0')) {
          const nextId = initialIds.slice(origIndex + 1).find(id => id !== item.id && currentIds.includes(id));
          workspace.move(group, item.id, group, nextId, false);
        }
        suppressClickOnce();
      }
      cleanup();
    };
    const onMove = (moveEvent: PointerEvent) => {
      if (finished) return;
      if (!active) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < TAB_DRAG_THRESHOLD) return;
        active = true;
        setMenu(null);
        if (workspace.activeGroup !== group || workspace.groups[group].activeId !== item.id) {
          workspace.activate(group, item.id);
        }
        dragSessionRef.current = {
          tabId: item.id, anchorX: startX, slotLeft: rect.left, dx: 0,
          tabWidth: rect.width, tabHeight: rect.height, offsetX, offsetY,
          initialIds, detached: false, dropGroup: null,
        };
        document.body?.classList?.add('is-tab-dragging');
        try { tabEl.setPointerCapture?.(event.pointerId); } catch {}
      }
      const session = dragSessionRef.current;
      if (!session) return;
      const dropGroup = findDropGroup(moveEvent.clientX, moveEvent.clientY);
      const stripEl = cluster.closest<HTMLElement>('.document-tab-strip') || cluster;
      const stripRect = stripEl.getBoundingClientRect();
      const inStrip = !dropGroup && Math.abs(moveEvent.clientY - (stripRect.top + stripRect.height / 2)) <= STRIP_DETACH_DISTANCE;
      if (inStrip) {
        if (session.detached) {
          const currentEl = cluster.querySelector<HTMLElement>(`.document-tab[data-view-id="${item.id}"]`);
          if (currentEl) {
            const prevTransform = currentEl.style.transform;
            currentEl.style.transform = 'none';
            session.slotLeft = currentEl.getBoundingClientRect().left;
            currentEl.style.transform = prevTransform;
          }
          session.anchorX = session.slotLeft + session.offsetX;
        }
        const slotContainer = cluster.closest<HTMLElement>('.note-doc-island, .note-header-slot') || stripEl;
        const slotRect = slotContainer.getBoundingClientRect();
        const rawDx = moveEvent.clientX - session.anchorX;
        const minDx = Math.min(0, slotRect.left - session.slotLeft - 6);
        const maxDx = Math.max(0, slotRect.right - (session.slotLeft + session.tabWidth) + 6);
        const dx = Math.max(minDx, Math.min(maxDx, rawDx));
        session.detached = false;
        session.dropGroup = null;
        session.dx = dx;

        const siblingEls = [...cluster.querySelectorAll<HTMLElement>('.document-tab[data-view-id]')];
        const siblings = siblingEls.map(el => {
          const id = el.dataset.viewId!;
          const box = el.getBoundingClientRect();
          return { id, left: id === item.id ? session.slotLeft : box.left, width: box.width };
        });
        const currentIndex = siblings.findIndex(sibling => sibling.id === item.id);
        const dragCenterX = session.slotLeft + dx + session.tabWidth / 2;
        const target = computeTabReorderTarget(dragCenterX, siblings, currentIndex);
        if (target) {
          const siblingLefts = new Map<string, number>();
          for (const sibling of siblings) if (sibling.id !== item.id) siblingLefts.set(sibling.id, sibling.left);
          pendingFlipRef.current = { draggedId: item.id, oldSlotLeft: session.slotLeft, siblingLefts };
          workspace.move(group, item.id, group, target.beforeId, target.after);
        }
        setTabDragState({
          sourceGroup: group, tabId: item.id, label, isPreview: !!item.preview,
          hasStatus: status.hasStatus, statusText: status.statusText, isDangerStatus: status.isDanger,
          clientX: moveEvent.clientX, clientY: moveEvent.clientY, offsetX: session.offsetX, offsetY: session.offsetY,
          tabWidth: session.tabWidth, tabHeight: session.tabHeight, dx: session.dx, detached: false, dropGroup: null,
        });
      } else {
        session.detached = true;
        session.dropGroup = dropGroup;
        session.dx = 0;
        setTabDragState({
          sourceGroup: group, tabId: item.id, label, isPreview: !!item.preview,
          hasStatus: status.hasStatus, statusText: status.statusText, isDangerStatus: status.isDanger,
          clientX: moveEvent.clientX, clientY: moveEvent.clientY, offsetX: session.offsetX, offsetY: session.offsetY,
          tabWidth: session.tabWidth, tabHeight: session.tabHeight, dx: 0, detached: true, dropGroup,
        });
      }
    };
    const onUp = (upEvent: PointerEvent) => {
      const session = dragSessionRef.current;
      const wasActive = active;
      const finalDx = session?.dx ?? 0;
      const wasDetached = session?.detached ?? false;
      const targetGroup = wasDetached ? findDropGroup(upEvent.clientX, upEvent.clientY) : null;
      cleanup();
      if (!wasActive) return;
      suppressClickOnce();
      if (targetGroup && targetGroup !== group) {
        const hitTab = typeof document.elementFromPoint === 'function'
          ? document.elementFromPoint(upEvent.clientX, upEvent.clientY)?.closest<HTMLElement>(`[data-tabs-group="${targetGroup}"] .document-tab[data-view-id]`)
          : null;
        const beforeId = hitTab?.dataset.viewId;
        const after = !!hitTab && upEvent.clientX > hitTab.getBoundingClientRect().left + hitTab.getBoundingClientRect().width / 2;
        workspace.move(group, item.id, targetGroup, beforeId, after);
        return;
      }
      const reduced = typeof document !== 'undefined' && (document.querySelector<HTMLElement>('.app')?.dataset.motion === 'reduced' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      if (!wasDetached && Math.abs(finalDx) >= 1 && !reduced) {
        const settledEl = cluster.querySelector<HTMLElement>(`.document-tab[data-view-id="${item.id}"]`);
        settledEl?.animate?.(
          [{ transform: `translate3d(${finalDx}px, 0, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
          { duration: 120, easing: 'cubic-bezier(.22, 1, .36, 1)' },
        );
      }
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('blur', onCancel);
    window.addEventListener('keydown', onKeyDown, true);
  };
  const portalHost = getAppPortalHost();
  const isTargetGroup = !!tabDrag && tabDrag.dropGroup === group && tabDrag.sourceGroup !== group;
  return <div ref={host} className={'note-group ' + (workspace.activeGroup === group ? 'active-group ' : '') + (isTargetGroup ? 'note-drop-target' : '')} data-note-group={group} style={hidden ? { display: 'none' } : undefined}
    onPointerDownCapture={() => { onFocus?.(); if (workspace.activeGroup !== group) workspace.activate(group); }} onFocusCapture={() => { onFocus?.(); if (workspace.activeGroup !== group) workspace.activate(group); }}>
    {tabsTarget && createPortal(<div ref={clusterRef} className="note-tab-cluster" data-tabs-group={group} role="tablist" aria-label={group === 'primary' ? '左栏笔记标签' : '右栏笔记标签'}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || !(event.target as Element).matches('[role="tab"]')) return;
        const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')], index = tabs.indexOf(event.target as HTMLButtonElement);
        const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
        if (next < 0 || !tabs[next]) return;
        event.preventDefault(); event.stopPropagation();
        const id = tabs[next].closest<HTMLElement>('[data-view-id]')!.dataset.viewId!;
        workspace.activate(group, id); workspace.consumeFocus(id); tabs[next].focus({ preventScroll: true });
      }}>
      {value.tabs.map(item => {
        const isDraggedHere = !!tabDrag && tabDrag.sourceGroup === group && tabDrag.tabId === item.id;
        const dragClass = isDraggedHere ? (tabDrag.detached ? 'tab-drag-source-hidden ' : 'tab-dragging ') : '';
        const dragStyle = isDraggedHere && !tabDrag.detached ? { transform: `translate3d(${tabDrag.dx}px, 0, 0)` } : undefined;
        return <div key={item.id} style={dragStyle} className={'document-tab ' + (value.activeId === item.id ? 'active ' : '') + (foreground && workspace.activeGroup === group && value.activeId === item.id ? 'foreground-tab ' : '') + (item.preview ? 'preview-tab ' : '') + dragClass} data-view-id={item.id}
        onPointerDown={event => startTabPointerDrag(event, item)}
        onContextMenu={event => { event.preventDefault(); const trigger = event.currentTarget.querySelector<HTMLElement>('[role="tab"]'), box = event.currentTarget.getBoundingClientRect(); setMenu({ id: item.id, x: event.clientX || box.left, y: event.clientY || box.bottom, trigger }); }}>
        <button role="tab" tabIndex={value.activeId === item.id ? 0 : -1} aria-selected={value.activeId === item.id} title={(item.document?.note.path || '空白标签') + (item.preview ? '\n临时标签：双击保留' : '')}
          onClick={() => workspace.activate(group, item.id)} onDoubleClick={() => workspace.pin(item)}><span className="tab-file-name">{item.document?.note.path.split(/[\\/]/).pop() || '新标签'}</span>{workspace.groups.secondary.tabs.length > 0 && <span className="tab-pane-hint" aria-hidden="true">{group === 'primary' ? '左' : '右'}</span>}{item.document && (item.document.externalReadError || item.document.label !== '已保存' || item.document.pendingImagePastes.some(image => image.error)) && <span className="tab-status" title={item.document.externalReadError || item.document.pendingImagePastes.find(image => image.error)?.error || item.document.label} aria-label={item.document.externalReadError || undefined}>{item.document.externalReadError || item.document.label === '保存失败' || item.document.label === '外部冲突' || item.document.pendingImagePastes.some(image => image.error) ? ' !' : ' •'}</span>}</button>
        <button tabIndex={-1} aria-label={'关闭 ' + (item.document?.note.path.split(/[\\/]/).pop() || '空白标签')} title="关闭标签（Ctrl+W）" onClick={() => void workspace.close(group, item)}><X size={13}/></button>
      </div>;
      })}
    </div>, tabsTarget)}
    {tabDrag && tabDrag.sourceGroup === group && tabDrag.detached && portalHost && createPortal(
      <div className={'document-tab active foreground-tab tab-drag-floating-pill' + (tabDrag.isPreview ? ' preview-tab' : '') + (tabDrag.dropGroup ? ' ready-to-drop' : '')}
        aria-hidden="true"
        style={{ width: tabDrag.tabWidth, height: tabDrag.tabHeight, transform: `translate3d(${tabDrag.clientX - tabDrag.offsetX}px, ${tabDrag.clientY - tabDrag.offsetY}px, 0)` }}>
        <span className="tab-drag-floating-label"><span className="tab-file-name">{tabDrag.label}</span>{tabDrag.hasStatus && <span className="tab-status">{tabDrag.statusText}</span>}</span>
      </div>,
      portalHost,
    )}
    {tabAddTarget && !hidden && workspace.activeGroup === group && createPortal(<span className="note-tab-add-group" data-tabs-group={group}><button className="workspace-icon-action" aria-label="新建空白标签" title="新建空白标签" onClick={() => workspace.blank(group)}><Plus size={16}/></button></span>, tabAddTarget)}
    <NotePane paneId={group} onActivate={id => workspace.activeGroup !== id && workspace.activate(id)} findCommand={findCommand}
      note={doc?.note || null} text={doc?.text || ''} label={doc?.label} mode={tab?.mode || 'edit'} setMode={mode => { if (tab) workspace.setMode(group, tab.id, mode === 'preview' ? 'preview' : 'edit'); }}
      onSave={() => { if (doc) void doc.save(); }} onJump={onJump} revision={doc?.revision || 0} excerptRegister={insertRegister}
      sharedDocument={doc} tab={tab} scrollMemory={scrollMemory} onScrollMemory={scroll} hidden={hidden}
      unifiedHeader headerTarget={!hidden && workspace.activeGroup === group ? controlsTarget : null}
      headerControls={<>{!tabAddTarget && <button className="workspace-icon-action" aria-label="新建空白标签" title="新标签" onClick={() => workspace.blank(group)}><Plus size={16}/></button>}
        {doc?.externalReadError && <button className="workspace-icon-action" aria-label="从磁盘刷新笔记" title={doc.externalReadError} disabled={doc.polling || doc.blocked() || workspace.committing} onClick={() => void doc.refresh()}><RefreshCw size={16}/></button>}
        <span className="note-controls-divider" aria-hidden="true" />
        {showSplitButton && <button className={'workspace-icon-action' + (split ? ' active' : '')} aria-label="左右分屏笔记" aria-pressed={split} title={split ? '恢复单栏（保留全部标签）' : '在右侧打开当前笔记'} onClick={onSplit}><Columns2 size={17}/></button>}</>}/>
    {!doc && <div className="empty-tab-actions">
      {liquidGlass && !reducedTransparency ? (
        <>
          <GlassButton material="clear" size="sm" pull={!reducedMotion} onClick={onOpen}>打开笔记</GlassButton>
          <GlassButton material="tinted" size="sm" pull={!reducedMotion} className={`text-white ${liquidDark ? '!bg-[#c94c3a]' : '!bg-[#b83728]'}`} onClick={onNew}>新建笔记</GlassButton>
        </>
      ) : (
        <><button onClick={onOpen}>打开笔记</button><button onClick={onNew}>新建笔记</button></>
      )}
    </div>}
    <ContextMenu open={!!(selected && menu)} x={menu?.x ?? 0} y={menu?.y ?? 0} returnFocus={menu?.trigger} label="标签操作" onClose={() => setMenu(null)}>
      {selected && menu && selected.document && <button role="menuitem" onClick={() => { setMenu(null); onRight(selected.document!.note.path); }}>在右侧打开</button>}
      {selected && menu && selected.document && <button role="menuitem" disabled={selected.document.polling || selected.document.blocked() || workspace.committing} onClick={() => { const targetDoc = selected.document; setMenu(null); if (targetDoc) void targetDoc.refresh(); }}><span>从磁盘刷新</span><kbd aria-hidden="true">F5</kbd></button>}
      {selected && menu && !!workspace.groups.secondary.tabs.length && <><button role="menuitem" aria-label="交换左右笔记" onClick={() => { setMenu(null); workspace.swap(); }}><ArrowLeftRight size={15}/>交换左右笔记</button>
        <button role="menuitem" aria-label="关闭笔记分屏" onClick={() => { setMenu(null); workspace.merge(); }}><Columns2 size={15}/>合并左右标签</button></>}
      {selected && menu && !!selected.document?.retainedRecoveryIds.length && <button role="menuitem" onClick={() => { setMenu(null); void workspace.copyRetainedRecovery(selected.document!).catch(workspace.report); }}>旧恢复稿副本</button>}
      {selected && menu && <button role="menuitem" onClick={() => { setMenu(null); void workspace.close(group, selected); }}><span>关闭</span>{value.activeId === selected.id && <kbd aria-hidden="true">Ctrl+W</kbd>}</button>}
    </ContextMenu>
  </div>;
}
