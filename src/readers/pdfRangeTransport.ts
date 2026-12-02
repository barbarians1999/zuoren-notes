import type * as PdfjsLib from 'pdfjs-dist';

// Matches electron/storage.cjs readPdfRange single-call cap so oversized PDF
// object requests (>16 MiB embedded fonts/streams) are reassembled cleanly.
export const DEFAULT_PDF_RANGE_MAX_CHUNK_BYTES = 16 * 1024 * 1024;

export interface PdfRangeTransportOptions {
  length: number;
  readRange: (begin: number, end: number) => Promise<Uint8Array>;
  onError: (error: unknown) => void;
  maxChunkBytes?: number;
}

export function createPdfRangeTransport(
  pdfjsLib: typeof PdfjsLib,
  { length, readRange, onError, maxChunkBytes = DEFAULT_PDF_RANGE_MAX_CHUNK_BYTES }: PdfRangeTransportOptions,
): PdfjsLib.PDFDataRangeTransport {
  const chunkLimit = Math.max(1, Math.floor(maxChunkBytes));

  class IpcPdfRangeTransport extends pdfjsLib.PDFDataRangeTransport {
    private aborted = false;

    constructor() {
      super(length, null);
    }

    requestDataRange(begin: number, end: number): void {
      if (this.aborted) return;
      const start = Math.max(0, Math.min(Math.floor(begin), length));
      const targetEnd = Math.max(start, Math.min(Math.floor(end), length));
      const expectedLength = targetEnd - start;

      void (async () => {
        try {
          if (expectedLength <= 0) {
            await Promise.resolve();
            if (this.aborted) return;
            this.onDataRange(begin, new Uint8Array(0));
            return;
          }
          if (expectedLength <= chunkLimit) {
            const raw = await readRange(start, targetEnd);
            if (this.aborted) return;
            const chunk = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
            this.onDataRange(begin, chunk);
            return;
          }
          const assembled = new Uint8Array(expectedLength);
          let offset = 0;
          while (offset < expectedLength) {
            const sliceStart = start + offset;
            const sliceEnd = Math.min(sliceStart + chunkLimit, targetEnd);
            const raw = await readRange(sliceStart, sliceEnd);
            if (this.aborted) return;
            const chunk = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
            if (chunk.byteLength === 0) throw new Error('PDF 区间读取提前结束');
            const copyLength = Math.min(chunk.byteLength, expectedLength - offset);
            assembled.set(chunk.subarray(0, copyLength), offset);
            offset += copyLength;
          }
          if (this.aborted) return;
          this.onDataRange(begin, assembled);
        } catch (error) {
          if (this.aborted) return;
          this.aborted = true;
          onError(error);
        }
      })();
    }

    abort(): void {
      this.aborted = true;
    }
  }

  return new IpcPdfRangeTransport();
}
