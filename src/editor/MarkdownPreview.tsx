import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ReducedMotionContext, pulseControl } from '../uiMotion';
import type { ReaderAnchor } from '../types';
import { reader, resolveLocal } from '../readerContext';
import { renderMarkdown } from './markdownRendering';
import { decodeReaderAnchor } from '../readerAnchor.cjs';
import { findMarkdownTasks, markdownPreviewSource, taskToggleChange } from './markdownTasks';

function buildPreviewDom(text: string, headings: readonly { line: number; previewAt: number }[], canToggleTask: boolean) {
  const container = document.createElement('template');
  if (!('content' in container) || !container.content) return null;
  const tasks = findMarkdownTasks(text), taskNonce = crypto.randomUUID();
  container.innerHTML = renderMarkdown(markdownPreviewSource(text, tasks, taskNonce, headings) || '<p><br></p>');
  for (const heading of headings) {
    const identity = `${taskNonce}:${heading.line}`;
    const marker = container.content.querySelector(`[data-zuoren-heading="${identity}"]`);
    const element = marker?.closest('h1,h2,h3,h4,h5,h6');
    if (element) element.setAttribute('data-zuoren-heading', identity);
    marker?.remove();
  }
  for (const input of container.content.querySelectorAll<HTMLInputElement>('input')) input.disabled = true;
  for (const task of tasks) {
    const marker = container.content.querySelector(`[data-zuoren-task="${taskNonce}:${task.position}"]`);
    const input = marker?.previousElementSibling;
    // Only the generated checkbox beside our fresh nonce is writable.
    if (input instanceof HTMLInputElement && input.type === 'checkbox' && marker?.closest('li')) {
      input.disabled = !canToggleTask;
      input.dataset.taskNonce = taskNonce;
      input.dataset.taskPosition = String(task.position);
      input.dataset.taskChecked = String(task.checked);
      input.setAttribute('aria-label', `${task.checked ? '取消完成' : '完成任务'}：${marker.closest('li')?.textContent?.trim().slice(0, 100) || '待办事项'}`);
    }
    marker?.remove();
  }
  const hasLocalImages = Array.from(container.content.querySelectorAll('img[src]')).some(image => {
    const source = image.getAttribute('src') || '';
    return !/^(https?:|data:|blob:|reader-asset:)/i.test(source);
  });
  return { container, taskNonce, hasLocalImages };
}

export const MarkdownPreview = React.memo(function MarkdownPreview({ notePath, text, headings, onJump, onToggleTask, onOpenLink, exiting = false }: { notePath: string; text: string; headings: readonly { line: number; previewAt: number }[]; onJump: (anchor: ReaderAnchor) => void; onToggleTask?: (position: number, checked: boolean, expectedSource: string) => boolean; onOpenLink?: (href: string) => void; exiting?: boolean }) {
  const [rendered, setRendered] = useState<{ notePath: string; source: string; html: string; taskNonce: string | null } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const reduced = useContext(ReducedMotionContext);
  const pendingTask = useRef<{ path: string; after: string; position: number; checked: boolean } | null>(null);
  const taskPulse = useRef<(() => void) | null>(null);
  const restoreScroll = useRef<{ notePath: string; top: number } | null>(null);
  const lastScroll = useRef<{ notePath: string; top: number } | null>(null);
  const lastGood = useRef<{ notePath: string; source: string; html: string; taskNonce: string | null } | null>(null);
  const syncPreview = useMemo(() => {
    const built = buildPreviewDom(text, headings, !!onToggleTask);
    return !built || built.hasLocalImages ? null : { notePath, source: text, html: built.container.innerHTML, taskNonce: built.taskNonce };
  }, [notePath, text, headings, !!onToggleTask]);
  if (syncPreview) lastGood.current = syncPreview;
  const effectiveRendered = syncPreview ?? (lastGood.current?.notePath === notePath ? lastGood.current : rendered?.notePath === notePath ? rendered : null);
  const html = effectiveRendered?.notePath === notePath ? effectiveRendered.html : null;
  useLayoutEffect(() => {
    taskPulse.current?.(); taskPulse.current = null;
    const ticket = pendingTask.current;
    if (!ticket) return;
    if (ticket.path !== notePath || ticket.after !== text || reduced) { pendingTask.current = null; return; }
    // Async HTML/nonce replacement must finish before looking up the new input.
    if (effectiveRendered?.notePath !== notePath || effectiveRendered.source !== text) return;
    pendingTask.current = null;
    const input = root.current?.querySelector<HTMLInputElement>(`input[data-task-position="${ticket.position}"]`);
    if (input && input.dataset.taskNonce === effectiveRendered.taskNonce && input.dataset.taskChecked === String(ticket.checked)
      && input.checked === ticket.checked && !input.disabled) taskPulse.current = pulseControl(input, 'task');
    return () => { taskPulse.current?.(); taskPulse.current = null; };
  }, [effectiveRendered, notePath, text, reduced]);
  // Callback identity can change as the document label moves from “saved” to
  // “editing” after an accepted task write. That must not discard its pending
  // preview feedback; path changes and unmounts still invalidate the ticket.
  useLayoutEffect(() => () => { pendingTask.current = null; taskPulse.current?.(); taskPulse.current = null; }, [notePath]);
  useLayoutEffect(() => {
    if (onToggleTask) return;
    pendingTask.current = null; taskPulse.current?.(); taskPulse.current = null;
  }, [!!onToggleTask]);
  useLayoutEffect(() => {
    const saved = restoreScroll.current ?? (lastScroll.current?.notePath === notePath ? lastScroll.current : null);
    restoreScroll.current = null;
    if (saved?.notePath === notePath && effectiveRendered?.notePath === notePath && root.current) root.current.scrollTop = saved.top;
  }, [effectiveRendered, notePath]);
  useEffect(() => {
    if (syncPreview) return;
    let disposed = false;
    let timeout: number | undefined;
    const commit = (nextHtml: string, taskNonce: string | null = null) => {
      if (disposed) return;
      const element = root.current;
      restoreScroll.current = element?.dataset.notePath === notePath && !element.classList.contains('preview-loading')
        ? { notePath, top: element.scrollTop } : null;
      const next = { notePath, source: text, html: nextHtml, taskNonce };
      lastGood.current = next;
      setRendered(next);
    };
    const fallback = () => {
      const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>');
      return `<p>${escaped || '<br>'}</p>`;
    };
    const render = async () => {
      // Resolve actual rendered images, never image-looking text inside code.
      const built = buildPreviewDom(text, headings, !!onToggleTask);
      if (!built) throw new Error('preview template unavailable');
      const { container, taskNonce } = built;
      await Promise.all(Array.from(container.content.querySelectorAll('img[src]')).map(async image => {
        const source = image.getAttribute('src') || '';
        if (/^(https?:|data:|blob:|reader-asset:)/i.test(source)) return;
        try { image.setAttribute('src', await reader().assetUrl(resolveLocal(notePath, decodeURIComponent(source)))); }
        catch { /* Keep the broken image visible without stalling other images. */ }
      }));
      return { html: container.innerHTML, taskNonce };
    };
    void (async () => {
      try {
        const result = await Promise.race([
          render(),
          new Promise<never>((_, reject) => { timeout = window.setTimeout(() => reject(new Error('preview timeout')), 5000); }),
        ]);
        commit(result.html, result.taskNonce);
      } catch {
        // A broken attachment or a stalled renderer must not leave the pane
        // stuck on “正在排版…”.  Plain text is a safe and useful fallback.
        commit(fallback());
      } finally { if (timeout !== undefined) window.clearTimeout(timeout); }
    })();
    return () => { disposed = true; if (timeout !== undefined) window.clearTimeout(timeout); };
  }, [syncPreview, notePath, text, headings, !!onToggleTask]);
  return <div ref={root} data-note-path={notePath} data-heading-nonce={effectiveRendered?.taskNonce || undefined} data-preview-current={effectiveRendered?.notePath === notePath && effectiveRendered.source === text} className={'markdown-preview' + (html === null ? ' preview-loading' : '') + (exiting ? ' is-mode-exiting' : '')} tabIndex={0} aria-label="Markdown 预览" aria-busy={html === null} aria-hidden={exiting || undefined} inert={exiting} onScroll={event => {
    const element = event.currentTarget;
    if (!exiting && !element.classList.contains('preview-loading')) lastScroll.current = { notePath, top: element.scrollTop };
  }} onClick={event => {
    const input = event.target;
    if (input instanceof HTMLInputElement && input.type === 'checkbox') {
      event.preventDefault();
      if (!effectiveRendered || effectiveRendered.notePath !== notePath || effectiveRendered.source !== text || input.dataset.taskNonce !== effectiveRendered.taskNonce) return;
      const position = Number(input.dataset.taskPosition), checked = input.dataset.taskChecked !== 'true';
      const change = taskToggleChange(effectiveRendered.source, text, position, checked);
      if (change && onToggleTask?.(position, checked, effectiveRendered.source)) {
        taskPulse.current?.(); taskPulse.current = null;
        pendingTask.current = { path: notePath, after: text.slice(0, change.from) + change.insert + text.slice(change.to), position, checked };
        root.current?.focus({ preventScroll: true });
      }
      return;
    }
    const link = (event.target as Element).closest?.('a'), href = link?.getAttribute('href') || '';
    const anchor = link && decodeReaderAnchor(href);
    if (anchor) { event.preventDefault(); onJump(anchor); return; }
    if (link && !href.startsWith('#') && (event.ctrlKey || event.metaKey)) {
      event.preventDefault(); onOpenLink?.(href);
    }
  }} dangerouslySetInnerHTML={{ __html: html ?? (text.trim() ? '正在排版…' : '') }}/>;
});
