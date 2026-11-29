import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState, type HTMLAttributes, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { ArrowLeft, Folder, FolderOpen, MoveRight, Undo2 } from 'lucide-react';
import { DialogFrame } from '../ui/overlays';
import { reader } from '../readerContext';
import type { DirectoryListing, WorkspaceDirectoryEntry, WorkspaceFile } from '../types';
import type { NoteWorkspace } from './noteWorkspace';
import type { ReaderSession } from '../readers/readerSession';
import type { MutationBarrier } from '../fileOperations.cjs';
import { sameOrDescendantPath } from '../fileOperations.cjs';
import { filePathKey } from '../pathIdentity.cjs';
import { FileMoveCoordinator, fileDropPermission, fileMoveParent as parentPath, type MoveIssue, type MoveOutcome } from './fileMove';

const FILE_DRAG_THRESHOLD = 5;
const UNDO_RECEIPT_MS = 6000;
type TargetProps = HTMLAttributes<HTMLElement> & {
  'data-file-drop-target'?: string;
  'data-drop-state'?: string;
  'data-file-draggable'?: string;
  'data-file-dragging-source'?: string;
  'data-move-received'?: boolean;
};
type ListProps = HTMLAttributes<HTMLDivElement> & { ref: RefObject<HTMLDivElement | null> };
type Options = { root: string; directory: DirectoryListing | null; workspace: NoteWorkspace; readers: ReaderSession; barrier: MutationBarrier;
  blocked: boolean; remap(previous: string, next: string): void; persistSession(): Promise<boolean>; reload(): Promise<void>; message(text: string): void };

export function computeDragScrollVelocity(clientY: number, rect: { top: number; bottom: number; height: number }): number {
  if (!rect || rect.height <= 0) return 0;
  const edge = Math.min(56, Math.max(28, rect.height * 0.22));
  if (clientY >= rect.top - 28 && clientY < rect.top + edge) {
    const t = Math.min(1, Math.max(0.15, (rect.top + edge - clientY) / edge));
    return -Math.round(180 + t * 540);
  }
  if (clientY > rect.bottom - edge && clientY <= rect.bottom + 28) {
    const t = Math.min(1, Math.max(0.15, (clientY - (rect.bottom - edge)) / edge));
    return Math.round(180 + t * 540);
  }
  return 0;
}

export function useFileMoveUi(options: Options) {
  const current = useRef(options); current.current = options;
  const coordinator = useRef(new FileMoveCoordinator());
  const drag = useRef<{ id: string; source: WorkspaceFile; root: string } | null>(null);
  const hover = useRef(''), timer = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const autoScrollFrame = useRef(0);
  const autoScrollVelocity = useRef(0);
  const autoScrollLastTime = useRef(0);
  const openRequest = useRef(0);
  const pendingRequest = useRef(0);
  const pointerPos = useRef({ x: 0, y: 0 });
  const floatingCardRef = useRef<HTMLDivElement | null>(null);
  const dragCleanup = useRef<(() => void) | null>(null);
  const [dragging, setDragging] = useState(false), [hovered, setHovered] = useState<{ path: string; allowed: boolean; reason: string } | null>(null);
  const [preview, setPreview] = useState<DirectoryListing | null>(null);
  const previewRef = useRef<DirectoryListing | null>(null); previewRef.current = preview;
  const [proposal, setProposal] = useState<{ source: WorkspaceFile; directory: string; id: number } | null>(null);
  const [busy, setBusy] = useState(false), [issue, setIssue] = useState<MoveIssue | null>(null);
  const [checkingPending, setCheckingPending] = useState(true), [pendingError, setPendingError] = useState('');
  const [undo, setUndo] = useState<{ root: string; source: WorkspaceFile; directory: string; token: string } | null>(null);
  const [undoPaused, setUndoPaused] = useState(false);
  const [received, setReceived] = useState('');
  const returnFocus = useRef<HTMLElement | null>(null);
  function stopAutoScroll() {
    if (autoScrollFrame.current && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(autoScrollFrame.current);
    }
    autoScrollFrame.current = 0;
    autoScrollVelocity.current = 0;
    autoScrollLastTime.current = 0;
  }
  function updateAutoScroll(element: HTMLElement, clientY: number) {
    const rect = element.getBoundingClientRect?.();
    if (!rect || !rect.height) { stopAutoScroll(); return; }
    const velocity = computeDragScrollVelocity(clientY, rect);
    const maxScroll = Math.max(0, element.scrollHeight - element.clientHeight);
    const canScroll = (velocity < 0 && element.scrollTop > 0) || (velocity > 0 && element.scrollTop < maxScroll);
    if (!velocity || !canScroll) { stopAutoScroll(); return; }
    window.clearTimeout(timer.current);
    autoScrollVelocity.current = velocity;
    if (autoScrollFrame.current) return;
    const step = (now: number) => {
      autoScrollFrame.current = 0;
      const currentElement = listRef.current;
      const currentVelocity = autoScrollVelocity.current;
      if (!drag.current || !currentElement || !currentVelocity) { stopAutoScroll(); return; }
      const dt = autoScrollLastTime.current ? Math.min(50, Math.max(8, now - autoScrollLastTime.current)) : 16;
      autoScrollLastTime.current = now;
      const limit = Math.max(0, currentElement.scrollHeight - currentElement.clientHeight);
      const next = Math.min(limit, Math.max(0, currentElement.scrollTop + currentVelocity * dt / 1000));
      if (next === currentElement.scrollTop) { stopAutoScroll(); return; }
      currentElement.scrollTop = next;
      if ((currentVelocity < 0 && next > 0) || (currentVelocity > 0 && next < limit)) {
        autoScrollFrame.current = window.requestAnimationFrame(step);
      } else {
        stopAutoScroll();
      }
    };
    if (typeof window.requestAnimationFrame === 'function') {
      autoScrollLastTime.current = 0;
      autoScrollFrame.current = window.requestAnimationFrame(step);
    } else {
      element.scrollTop = Math.min(maxScroll, Math.max(0, element.scrollTop + velocity * 0.016));
    }
  }
  function clearDrag() {
    stopAutoScroll();
    dragCleanup.current?.();
    drag.current = null;
    hover.current = '';
    window.clearTimeout(timer.current);
    if (typeof document !== 'undefined') document.body?.classList?.remove('is-file-dragging');
    setDragging(false);
    setHovered(null);
    setPreview(null);
  }
  useEffect(() => { openRequest.current++; clearDrag(); setProposal(null); setUndo(null); }, [options.root]);
  useEffect(() => { setUndoPaused(false); }, [undo?.token]);
  useEffect(() => {
    if (!undo || busy || undoPaused) return;
    const token = undo.token;
    const id = window.setTimeout(() => setUndo(current => current?.token === token ? null : current), UNDO_RECEIPT_MS);
    return () => window.clearTimeout(id);
  }, [undo, busy, undoPaused]);
  useEffect(() => { if (!received) return; const id = window.setTimeout(() => setReceived(''), 1000); return () => window.clearTimeout(id); }, [received]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { openRequest.current++; clearDrag(); } };
    window.addEventListener('keydown', escape);
    return () => {
      openRequest.current++;
      dragCleanup.current?.();
      stopAutoScroll();
      if (typeof document !== 'undefined') document.body?.classList?.remove('is-file-dragging');
      window.removeEventListener('keydown', escape);
      window.clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => { void checkPending(); return () => { pendingRequest.current++; }; }, []);
  function context() { const value = current.current; return { workspace: value.workspace, readers: value.readers, barrier: value.barrier, api: reader(), remap: value.remap, persistSession: value.persistSession,
    valid: () => current.current.root === value.root && !current.current.blocked }; }
  async function checkPending() {
    const id = ++pendingRequest.current; setCheckingPending(true); setPendingError('');
    const outcome = await coordinator.current.restorePending(context());
    if (id !== pendingRequest.current) return;
    setCheckingPending(false); setPendingError(coordinator.current.pendingError || '');
    if (outcome?.status === 'uncertain') { setIssue(outcome.issue); setProposal(null); setUndo(null); current.current.message(outcome.issue.message); }
    else if (outcome?.status === 'blocked') current.current.message(outcome.message);
  }
  function available() { const value = current.current; return !!value.root && !value.blocked && !value.workspace.committing && !checkingPending && !coordinator.current.pendingError && coordinator.current.pendingReady && !coordinator.current.issue && !coordinator.current.busy; }
  async function open(source: WorkspaceFile, directory = parentPath(source.path), refreshSource = false) {
    const id = ++openRequest.current;
    if (!available() || !sameOrDescendantPath(source.path, current.current.root) || !sameOrDescendantPath(directory, current.current.root)) return;
    const root = current.current.root;
    if (!source.moveVersion || refreshSource) {
      try {
        const listing = await reader().listDirectory({ root, directory: parentPath(source.path) });
        const actual = listing.entries.find(item => item.kind === 'file' && filePathKey(item.path) === filePathKey(source.path));
        if (!actual || actual.kind !== 'file' || !actual.moveVersion) throw new Error('源文件已变化或不再可用，请刷新资料目录');
        source = actual;
      } catch (error) { if (id === openRequest.current) current.current.message(String(error)); return; }
    }
    if (id !== openRequest.current || root !== current.current.root || !available()) return;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setProposal({ source, directory, id });
  }
  async function accept(outcome: MoveOutcome, root: string, wasUndo = false) {
    const movedHere = outcome.status === 'moved' && root === current.current.root
      && sameOrDescendantPath(outcome.result.oldPath, root) && sameOrDescendantPath(outcome.result.entry.path, root);
    if (outcome.status === 'moved') {
      setIssue(null); setProposal(null);
      if (movedHere) {
        if (outcome.result.restored || wasUndo || !outcome.result.undoToken) setUndo(null);
        else setUndo({ root, source: outcome.result.entry, directory: parentPath(outcome.result.oldPath), token: outcome.result.undoToken });
        setReceived(outcome.result.restored || wasUndo ? outcome.result.entry.path : parentPath(outcome.result.entry.path));
      }
      const message = movedHere
        ? outcome.result.recovered ? `已核对；上次未能打开的标签可从目标目录重新打开，恢复引用仍保留。${outcome.result.warning ? ` ${outcome.result.warning}` : ''}`
          : outcome.result.warning || (outcome.result.restored ? '已恢复原位置。' : wasUndo ? '已撤销文件移动。' : '文件已移动，可撤销。')
        : `原目录文件位置已更新：${outcome.result.oldPath} → ${outcome.result.entry.path}。当前资料目录已切换，此处不提供撤销。${outcome.result.recovered ? '上次未能打开的标签可从目标目录重新打开，恢复引用仍保留。' : ''}${outcome.result.warning ? ` ${outcome.result.warning}` : ''}`;
      current.current.message(message);
    } else if (outcome.status === 'uncertain') { setIssue(outcome.issue); setProposal(null); setUndo(null); current.current.message(outcome.issue.message); }
    else { setIssue(coordinator.current.issue); current.current.message(outcome.message); if (outcome.status === 'blocked') setProposal(null); }
    if (outcome.status === 'moved' ? movedHere : root === current.current.root) await current.current.reload().catch(error => current.current.message(`文件状态已保留，但目录刷新失败：${String(error)}`));
    return outcome.status === 'moved';
  }
  async function execute(source: WorkspaceFile, directory: string, undoToken?: string) {
    if (undoToken && (undo?.root !== current.current.root || undo.token !== undoToken)) { current.current.message('资料目录已变化，请回到原目录后重新选择移动。'); return false; }
    openRequest.current++;
    setBusy(true); clearDrag(); const root = current.current.root;
    try { return await accept(await coordinator.current.run(context(), { root, source, directory, undoToken }), root, !!undoToken); }
    finally { setBusy(false); }
  }
  function cardTransform(x: number, y: number) {
    const maxW = typeof window !== 'undefined' && typeof window.innerWidth === 'number' ? window.innerWidth - 220 : x + 14;
    const maxH = typeof window !== 'undefined' && typeof window.innerHeight === 'number' ? window.innerHeight - 64 : y + 14;
    const left = Math.max(8, Math.min(x + 14, maxW));
    const top = Math.max(8, Math.min(y + 14, maxH));
    return `translate3d(${left}px, ${top}px, 0)`;
  }
  function targetProps(directory: string): TargetProps {
    return {
      'data-file-drop-target': directory,
      'data-drop-state': dragging && hovered?.path === directory ? hovered.allowed ? 'allowed' : 'blocked' : undefined,
      'data-move-received': received === directory || undefined,
    };
  }
  const listProps: ListProps = { ref: listRef };
  function entryProps(entry: WorkspaceDirectoryEntry): TargetProps {
    if (entry.kind === 'folder') return targetProps(entry.path);
    return {
      'data-file-draggable': available() ? 'true' : 'false',
      'data-file-dragging-source': dragging && drag.current?.source.path === entry.path ? 'true' : undefined,
      'data-move-received': received === entry.path || undefined,
      onPointerDown(event: ReactPointerEvent<HTMLElement>) {
        if (event.button !== 0 || !available()) return;
        dragCleanup.current?.();
        const startX = event.clientX, startY = event.clientY;
        const startRoot = current.current.root;
        let listenersActive = true;
        const detach = () => {
          if (!listenersActive) return;
          listenersActive = false;
          window.removeEventListener('pointermove', onMove, true);
          window.removeEventListener('pointerup', onUp, true);
          window.removeEventListener('pointercancel', onCancel, true);
          window.removeEventListener('blur', onCancel);
          if (dragCleanup.current === detach) dragCleanup.current = null;
        };
        const suppressClickOnce = () => {
          const block = (clickEvent: MouseEvent) => {
            clickEvent.preventDefault();
            clickEvent.stopPropagation();
          };
          window.addEventListener('click', block, true);
          window.setTimeout(() => window.removeEventListener('click', block, true), 0);
        };
        const resolveHit = (clientX: number, clientY: number) => {
          const hitEl = typeof document !== 'undefined' && typeof document.elementFromPoint === 'function'
            ? document.elementFromPoint(clientX, clientY)
            : null;
          const targetEl = hitEl?.closest?.('[data-file-drop-target]') as HTMLElement | null;
          const targetDir = targetEl?.getAttribute?.('data-file-drop-target') || '';
          return { hitEl, targetDir };
        };
        const onMove = (moveEvent: PointerEvent) => {
          if (!listenersActive) return;
          if (!drag.current) {
            if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < FILE_DRAG_THRESHOLD) return;
            if (!available() || current.current.root !== startRoot) { detach(); return; }
            drag.current = { id: crypto.randomUUID(), source: entry, root: startRoot };
            pointerPos.current = { x: moveEvent.clientX, y: moveEvent.clientY };
            if (typeof document !== 'undefined') document.body?.classList?.add('is-file-dragging');
            setDragging(true);
          }
          const session = drag.current;
          if (!session) return;
          pointerPos.current = { x: moveEvent.clientX, y: moveEvent.clientY };
          if (floatingCardRef.current) floatingCardRef.current.style.transform = cardTransform(moveEvent.clientX, moveEvent.clientY);
          const { hitEl, targetDir } = resolveHit(moveEvent.clientX, moveEvent.clientY);
          const listEl = listRef.current;
          if (listEl) {
            const inOverlayNav = !!hitEl?.closest?.('.folder-navigation, .file-drop-preview');
            const rect = listEl.getBoundingClientRect?.();
            if (inOverlayNav || !rect || moveEvent.clientX < rect.left - 12 || moveEvent.clientX > rect.right + 12) {
              stopAutoScroll();
            } else {
              updateAutoScroll(listEl, moveEvent.clientY);
            }
          }
          if (!targetDir) {
            if (hover.current) {
              hover.current = '';
              window.clearTimeout(timer.current);
              setHovered(null);
            }
          } else {
            const allowed = fileDropPermission(session.source, current.current.root, targetDir, !available());
            setHovered(previous => previous?.path === targetDir && previous.allowed === allowed.allowed ? previous : { path: targetDir, ...allowed });
            if (hover.current !== targetDir) {
              hover.current = targetDir;
              window.clearTimeout(timer.current);
              if (allowed.allowed && previewRef.current?.directory !== targetDir) {
                timer.current = window.setTimeout(() => {
                  void reader().listDirectory({ root: session.root, directory: targetDir }).then(listing => {
                    if (drag.current?.id === session.id && current.current.root === session.root && hover.current === targetDir) setPreview(listing);
                  }).catch(() => {});
                }, 550);
              }
            }
          }
        };
        const onCancel = () => {
          const wasDragging = !!drag.current;
          clearDrag();
          if (wasDragging) suppressClickOnce();
        };
        const onUp = (upEvent: PointerEvent) => {
          const session = drag.current;
          if (!session) { detach(); return; }
          const hit = resolveHit(upEvent.clientX, upEvent.clientY);
          const targetDir = hit.targetDir || hover.current || '';
          const canDrop = !!targetDir
            && session.root === current.current.root
            && fileDropPermission(session.source, current.current.root, targetDir, !available()).allowed;
          clearDrag();
          suppressClickOnce();
          if (canDrop) void execute(session.source, targetDir);
        };
        dragCleanup.current = detach;
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onCancel, true);
        window.addEventListener('blur', onCancel);
      },
    };
  }
  const floatingHost = typeof document !== 'undefined' ? (document.querySelector?.('.app') || document.body) : null;
  const panel = <>
    {checkingPending && <div className="file-move-receipt" role="status">正在核对上次文件移动，新的移动暂不可用。</div>}
    {pendingError && <div className="file-move-receipt" role="alert"><span>{pendingError}</span><button disabled={busy || checkingPending} onClick={() => void checkPending()}>重试核对移动记录</button></div>}
    {dragging && <div className="file-drag-status" role="status" aria-live="polite">{hovered?.reason || '拖到文件夹、上一级或地址栏，松开后移动，可撤销。'}</div>}
    {dragging && preview && <div className="file-drop-preview" role="group" aria-label="拖放子文件夹预览">
      <div><FolderOpen size={14}/><span>{preview.directory}</span></div>
      <button {...targetProps(preview.directory)} tabIndex={-1}>放到此文件夹</button>
      {preview.parent && <button {...targetProps(preview.parent)} tabIndex={-1}><ArrowLeft size={13}/>上一级</button>}
      {preview.entries.filter(item => item.kind === 'folder').map(item => <button key={item.path} {...targetProps(item.path)} tabIndex={-1}><Folder size={13}/>{item.name}</button>)}
      {!preview.entries.some(item => item.kind === 'folder') && <small>没有下级文件夹，松开后移动到此处。</small>}
    </div>}
    {dragging && drag.current && typeof createPortal === 'function' && floatingHost && createPortal(
      <div ref={floatingCardRef} className={'file-drag-floating-card' + (hovered ? (hovered.allowed ? ' is-allowed' : ' is-blocked') : '')}
        aria-hidden="true"
        style={{ transform: cardTransform(pointerPos.current.x, pointerPos.current.y) }}>
        <span className={'file-icon ' + drag.current.source.type}>
          {drag.current.source.type === 'pdf' ? 'PDF' : drag.current.source.type === 'epub' ? 'EPUB' : 'MD'}
        </span>
        <span className="file-drag-floating-name">{drag.current.source.name}</span>
        {hovered && <span className={'file-drag-target-badge' + (hovered.allowed ? ' allowed' : ' blocked')}>
          {hovered.allowed ? `→ ${hovered.path.split(/[\\/]/).pop() || hovered.path}` : '不可放这里'}
        </span>}
      </div>,
      floatingHost,
    )}
    {undo && <div className="file-move-receipt" role="status" onMouseEnter={() => setUndoPaused(true)} onMouseLeave={() => setUndoPaused(false)} onFocus={() => setUndoPaused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setUndoPaused(false); }}><span>已移动“{undo.source.name}”</span><div className="file-move-receipt-actions"><button type="button" disabled={busy || !available()} onClick={() => void execute(undo.source, undo.directory, undo.token)}><Undo2 size={13}/>撤销移动</button><button type="button" className="file-move-receipt-close" aria-label="关闭移动提示" title="关闭" disabled={busy} onClick={() => setUndo(null)}>×</button></div></div>}
  </>;
  const dialogs = <>
    {proposal && !options.blocked && <FileMoveDialog root={options.root} source={proposal.source} initialDirectory={proposal.directory} refreshKey={proposal.id} busy={busy}
      onCancel={() => { openRequest.current++; setProposal(null); }} returnFocus={() => returnFocus.current?.isConnected ? returnFocus.current : document.querySelector('.file-list button')}
      onRefresh={() => void open(proposal.source, proposal.directory, true)} onConfirm={directory => execute(proposal.source, directory)}/>}
    {issue && <MoveRecoveryDialog issue={issue} busy={busy} onCheck={async recover => {
      setBusy(true); try { await accept(recover ? await coordinator.current.recover(context()) : await coordinator.current.recheck(context()), options.root); } finally { setBusy(false); }
    }}/>}
  </>;
  return { entryProps, targetProps, listProps, open, panel, dialogs, busy };
}

function FileMoveDialog({ root, source, initialDirectory, refreshKey, onCancel, onConfirm, onRefresh, busy, returnFocus }: {
  root: string; source: WorkspaceFile; initialDirectory: string; refreshKey: number; onCancel(): void; onConfirm(directory: string): Promise<boolean>; onRefresh(): void; busy: boolean; returnFocus(): HTMLElement | null;
}) {
  const title = useId(), description = useId(), [directory, setDirectory] = useState(initialDirectory);
  const [listing, setListing] = useState<DirectoryListing | null>(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const request = useRef(0), submitted = useRef(false);
  useEffect(() => { const id = ++request.current; setLoading(true); setListing(null); setError('');
    void reader().listDirectory({ root, directory }).then(value => { if (id === request.current) setListing(value); }).catch(value => { if (id === request.current) setError(String(value)); }).finally(() => { if (id === request.current) setLoading(false); });
    return () => { request.current++; };
  }, [root, directory, source.moveVersion, refreshKey]);
  const permission = fileDropPermission(source, root, directory, busy || loading || !!error || listing?.directory !== directory);
  const collision = listing?.entries.some(item => item.name.toLocaleLowerCase() === source.name.toLocaleLowerCase());
  return <DialogFrame labelledBy={title} describedBy={description} onCancel={onCancel} busy={busy} returnFocus={returnFocus} className="file-move-dialog">
    <div className="dialog-head"><h2 id={title}><MoveRight size={19}/>移动“{source.name}”</h2></div>
    <p id={description}>源位置：{source.path}<br/>目标文件夹：{directory}</p>
    <nav className="move-folder-address" aria-label="移动目标地址">{listing?.breadcrumbs.map(item => <button key={item.path} disabled={busy || loading} aria-current={item.path === directory ? 'location' : undefined} onClick={() => setDirectory(item.path)}>{item.name}</button>)}</nav>
    <div className="move-folder-rows" aria-label="选择目标文件夹" aria-busy={loading}>
      {listing?.parent && <button disabled={busy || loading} onClick={() => setDirectory(listing.parent!)}><ArrowLeft size={15}/>上一级文件夹</button>}
      {listing?.entries.filter(item => item.kind === 'folder').map(item => <button key={item.path} disabled={busy || loading} onClick={() => setDirectory(item.path)}><Folder size={15}/>{item.name}</button>)}
      {loading ? <p role="status">正在读取文件夹…</p> : !listing?.entries.some(item => item.kind === 'folder') && <p>没有下级文件夹，可选择当前文件夹。</p>}
    </div>
    <p className="move-file-guidance">确认后会先保存已打开的笔记和阅读进度。只移动所选文件，不改写正文；Markdown 相对链接将按新位置解析，附件仍留在原处。</p>
    {(error || collision) && <p className="dialog-error" role="alert">{error || '此文件夹已有同名文件或目录，请选择其他位置；不会覆盖。'}</p>}
    <div className="dialog-actions"><button data-dialog-default disabled={busy} onClick={onCancel}>取消</button><button disabled={busy} onClick={onRefresh}>重新检查源文件</button><button className="primary" disabled={!permission.allowed || collision} title={permission.reason} onClick={() => {
      if (submitted.current) return; submitted.current = true; void onConfirm(directory).then(ok => { if (!ok) setError('移动尚未完成，请处理保存提示或重新检查源文件。'); }).finally(() => { submitted.current = false; });
    }}>{busy ? '正在移动…' : '移动到此文件夹'}</button></div>
  </DialogFrame>;
}
function MoveRecoveryDialog({ issue, busy, onCheck }: { issue: MoveIssue; busy: boolean; onCheck(recover: boolean): Promise<void> }) {
  const title = useId();
  return <DialogFrame labelledBy={title} busy={busy} className="file-move-dialog">
    <h2 id={title}>移动结果需要核对</h2><p role="alert">{issue.message}</p>
    <p>当前内容保持保护，暂不接受下一轮移动。不会自动重试、回滚正文或覆盖同名文件；请先在资料目录核对。</p>
    <div className="dialog-actions"><button disabled={busy} onClick={() => void reader().showItemInFolder(issue.recoveryPath || parentPath(issue.oldPath)).catch(() => {})}>打开资料位置</button>
      <button disabled={busy} onClick={() => void onCheck(false)}>重新核对结果</button>{issue.recoveryPath && <button disabled={busy} onClick={() => void onCheck(true)}>将暂存文件恢复原位</button>}</div>
  </DialogFrame>;
}
