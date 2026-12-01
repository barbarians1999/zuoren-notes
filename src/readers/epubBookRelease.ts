export type EpubQueue = {
  clear?: () => void;
  pause?: () => void;
  stop?: () => void;
};

export type EpubRenditionLike = {
  q?: EpubQueue;
  manager?: { q?: EpubQueue } | null;
  book?: unknown;
  destroy?: () => void;
};

export type EpubBookLike = {
  locations: unknown;
  rendition?: EpubRenditionLike | null;
  destroy: () => void;
};

function stopQueue(queue?: EpubQueue) {
  if (!queue) return;
  if (typeof queue.stop === 'function') {
    queue.stop();
    return;
  }
  queue.pause?.();
  queue.clear?.();
}

/**
 * Stop pending rendition/manager display queues before tearing down the view so
 * a mid-transition close never leaves queued callbacks reading a cleared book.
 */
export function disposeEpubRendition(rendition?: EpubRenditionLike | null) {
  if (!rendition) return;
  stopQueue(rendition.q);
  stopQueue(rendition.manager?.q);
  try {
    rendition.destroy?.();
  } catch {
    /* ignore mid-transition epub.js manager teardown error */
  } finally {
    rendition.book = undefined;
  }
}

// epub.js locations runs Section.load in a background queue. Clearing pending
// work does not cancel the active load: its hooks must live until it settles.
export async function releaseEpubBook(book: EpubBookLike, pending?: Promise<unknown>) {
  const locations = book.locations as { q?: EpubQueue } | undefined;
  locations?.q?.clear?.();
  if (book.rendition) {
    disposeEpubRendition(book.rendition);
    book.rendition = undefined;
  }
  if (pending) await pending.catch(() => undefined);
  book.destroy();
}
