'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { atomicWrite } = require('./storage.cjs');

const VALID_ID = /^[a-f0-9]{16,128}$/i;
const VALID_ROTATIONS = new Set([0, 90, 180, 270]);

function normalizeQuery(input) {
  if (!input || typeof input !== 'object') return null;
  const id = typeof input.id === 'string' ? input.id.trim().toLowerCase() : '';
  const page = Number(input.page);
  const scale = Number(input.scale);
  const outputScale = Number(input.outputScale);
  const dark = Boolean(input.dark);
  if (!VALID_ID.test(id)) return null;
  if (!Number.isInteger(page) || page < 1 || page > 100000) return null;
  if (!Number.isFinite(scale) || scale < 0.25 || scale > 4) return null;
  if (!Number.isFinite(outputScale) || outputScale < 1 || outputScale > 3) return null;
  const key = `${id}_${page}_${scale.toFixed(3)}_${outputScale.toFixed(2)}_${dark ? 'd' : 'l'}`;
  return { key, file: `${key}.webp` };
}

class PdfPreviewCache {
  constructor({ maxEntries = 48, maxBytes = 6 * 1024 * 1024, maxEntryBytes = 1.5 * 1024 * 1024 } = {}) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.maxEntryBytes = maxEntryBytes;
    this.dir = null;
    this.indexPath = null;
    this.entries = new Map();
    this.totalBytes = 0;
    this.dirty = false;
    this.flushTimer = null;
    this.queue = Promise.resolve();
  }

  async init(cacheDir) {
    this.dir = cacheDir;
    this.indexPath = path.join(cacheDir, 'index.json');
    this.entries.clear();
    this.totalBytes = 0;
    try {
      const raw = JSON.parse(await fs.readFile(this.indexPath, 'utf8'));
      if (raw?.version !== 1 || !Array.isArray(raw.entries)) return;
      for (const item of raw.entries) {
        if (!item || typeof item !== 'object') continue;
        if (typeof item.key !== 'string' || typeof item.file !== 'string') continue;
        if (path.basename(item.file) !== item.file || !item.file.endsWith('.webp')) continue;
        const size = Number(item.bytes);
        const cssWidth = Number(item.cssWidth);
        const cssHeight = Number(item.cssHeight);
        const rotation = Number(item.rotation);
        if (!Number.isFinite(size) || size <= 0 || size > this.maxEntryBytes) continue;
        if (!Number.isFinite(cssWidth) || cssWidth <= 0 || !Number.isFinite(cssHeight) || cssHeight <= 0) continue;
        if (!VALID_ROTATIONS.has(rotation)) continue;
        this.entries.set(item.key, {
          key: item.key,
          file: item.file,
          bytes: size,
          cssWidth,
          cssHeight,
          rotation,
          usedAt: Number(item.usedAt) || 0,
        });
        this.totalBytes += size;
      }
      await this.evictExcess();
    } catch {
      this.entries.clear();
      this.totalBytes = 0;
    }
  }

  async read(query) {
    if (!this.dir) return null;
    const normalized = normalizeQuery(query);
    if (!normalized) return null;
    const entry = this.entries.get(normalized.key);
    if (!entry) return null;
    const filePath = path.join(this.dir, entry.file);
    try {
      const data = await fs.readFile(filePath);
      if (!data.byteLength || data.byteLength > this.maxEntryBytes) {
        this.removeEntry(normalized.key);
        return null;
      }
      entry.usedAt = Date.now();
      this.entries.delete(normalized.key);
      this.entries.set(normalized.key, entry);
      this.dirty = true;
      this.scheduleFlush();
      return {
        bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        cssWidth: entry.cssWidth,
        cssHeight: entry.cssHeight,
        rotation: entry.rotation,
      };
    } catch {
      this.removeEntry(normalized.key);
      this.scheduleFlush();
      return null;
    }
  }

  async write(input) {
    if (!this.dir) return false;
    const normalized = normalizeQuery(input);
    if (!normalized) return false;
    const cssWidth = Number(input.cssWidth);
    const cssHeight = Number(input.cssHeight);
    const rotation = Number(input.rotation);
    if (!Number.isFinite(cssWidth) || cssWidth <= 0 || cssWidth > 20000) return false;
    if (!Number.isFinite(cssHeight) || cssHeight <= 0 || cssHeight > 20000) return false;
    if (!VALID_ROTATIONS.has(rotation)) return false;
    const rawBytes = input.bytes;
    const bytes = rawBytes instanceof Uint8Array
      ? rawBytes
      : ArrayBuffer.isView(rawBytes)
        ? new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)
        : rawBytes instanceof ArrayBuffer
          ? new Uint8Array(rawBytes)
          : null;
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > this.maxEntryBytes) return false;

    const run = this.queue.then(async () => {
      await fs.mkdir(this.dir, { recursive: true });
      await atomicWrite(path.join(this.dir, normalized.file), bytes);
      const existing = this.entries.get(normalized.key);
      if (existing) {
        this.totalBytes -= existing.bytes;
        this.entries.delete(normalized.key);
      }
      const next = {
        key: normalized.key,
        file: normalized.file,
        bytes: bytes.byteLength,
        cssWidth,
        cssHeight,
        rotation,
        usedAt: Date.now(),
      };
      this.entries.set(normalized.key, next);
      this.totalBytes += next.bytes;
      await this.evictExcess();
      this.dirty = true;
      this.scheduleFlush();
      return true;
    }).catch(() => false);
    this.queue = run.then(() => {}, () => {});
    return run;
  }

  removeEntry(key) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
    this.dirty = true;
  }

  async evictExcess() {
    while ((this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) && this.entries.size > 0) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      this.totalBytes = Math.max(0, this.totalBytes - oldest.bytes);
      this.dirty = true;
      await fs.unlink(path.join(this.dir, oldest.file)).catch(() => {});
    }
  }

  scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush().catch(() => {});
    }, 800);
    this.flushTimer.unref?.();
  }

  async flush() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.dir || !this.indexPath || !this.dirty) return;
    this.dirty = false;
    const snapshot = JSON.stringify({ version: 1, entries: [...this.entries.values()] });
    const run = this.queue.then(async () => {
      await fs.mkdir(this.dir, { recursive: true });
      await atomicWrite(this.indexPath, snapshot);
    }).catch(() => {});
    this.queue = run;
    await run;
  }
}

module.exports = { PdfPreviewCache };
