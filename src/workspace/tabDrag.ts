import type { NoteGroupId } from './noteWorkspace';

export type TabDragState = {
  sourceGroup: NoteGroupId;
  tabId: string;
  label: string;
  isPreview: boolean;
  hasStatus: boolean;
  statusText: string;
  isDangerStatus: boolean;
  clientX: number;
  clientY: number;
  offsetX: number;
  offsetY: number;
  tabWidth: number;
  tabHeight: number;
  dx: number;
  detached: boolean;
  dropGroup: NoteGroupId | null;
};

type Listener = (state: TabDragState | null) => void;

let current: TabDragState | null = null;
const listeners = new Set<Listener>();

export function getTabDragState(): TabDragState | null {
  return current;
}

export function setTabDragState(next: TabDragState | null) {
  current = next;
  for (const listener of listeners) listener(current);
}

export function clearTabDragState() {
  if (!current) return;
  current = null;
  for (const listener of listeners) listener(null);
}

export function subscribeTabDrag(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAppPortalHost(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector<HTMLElement>('.app') || document.body;
}

export function computeTabReorderTarget(
  dragCenterX: number,
  siblings: { id: string; left: number; width: number }[],
  currentIndex: number,
): { beforeId: string; after: boolean } | null {
  if (currentIndex < 0 || currentIndex >= siblings.length) return null;
  for (let index = siblings.length - 1; index > currentIndex; index--) {
    const sibling = siblings[index];
    if (dragCenterX > sibling.left + sibling.width / 2) {
      return { beforeId: sibling.id, after: true };
    }
  }
  for (let index = 0; index < currentIndex; index++) {
    const sibling = siblings[index];
    if (dragCenterX < sibling.left + sibling.width / 2) {
      return { beforeId: sibling.id, after: false };
    }
  }
  return null;
}
