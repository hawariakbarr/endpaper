import type { EbookFormat } from "@/types/library";

const DB_NAME = "ex-libris-ebooks-v1";
const STORE_NAME = "files";

interface CachedEbookRecord {
  bookId: string;
  fileName: string;
  sizeBytes: number;
  format: EbookFormat;
  data: ArrayBuffer;
  cachedAt: number;
}

function openEbookDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "bookId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function cacheKeyFor(bookId: string, format?: EbookFormat): string {
  return format ? `${bookId}:${format}` : bookId;
}

export async function getCachedEbook(
  bookId: string,
  expectedFileName?: string,
  expectedSizeBytes?: number,
  expectedFormat?: EbookFormat
): Promise<ArrayBuffer | null> {
  const db = await openEbookDb();
  if (!db) return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: ArrayBuffer | null) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(val);
    };
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(cacheKeyFor(bookId, expectedFormat));
      req.onsuccess = () => {
        const rec = req.result as CachedEbookRecord | undefined;
        if (!rec || !(rec.data instanceof ArrayBuffer)) {
          finish(null);
          return;
        }
        if (
          (expectedFormat && rec.format !== expectedFormat) ||
          (expectedSizeBytes && rec.sizeBytes !== expectedSizeBytes) ||
          (expectedFileName && rec.fileName !== expectedFileName)
        ) {
          finish(null);
          return;
        }
        finish(rec.data.slice(0));
      };
      req.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

export async function putCachedEbook(
  record: Omit<CachedEbookRecord, "cachedAt">
): Promise<void> {
  const db = await openEbookDb();
  if (!db) return;
  return new Promise((resolve) => {
    const finish = () => {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    };
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({
        ...record,
        bookId: cacheKeyFor(record.bookId, record.format),
        data: record.data.slice(0),
        cachedAt: Date.now()
      } satisfies CachedEbookRecord);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

export async function deleteCachedEbook(bookId: string): Promise<void> {
  const db = await openEbookDb();
  if (!db) return;
  return new Promise((resolve) => {
    const finish = () => {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    };
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.delete(bookId);
      store.delete(cacheKeyFor(bookId, "epub"));
      store.delete(cacheKeyFor(bookId, "pdf"));
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB chunks stay safely below proxy stream caps
const DEFAULT_RETRY_DELAYS_MS = [300, 900, 1500];

class NonRetryableHttpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NonRetryableHttpError";
  }
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return (
    err instanceof Error &&
    (err.name === "AbortError" || err.message === "Aborted")
  );
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseContentRange(
  header: string | null
): { start: number; end: number; total: number } | null {
  if (!header) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    !Number.isFinite(total) ||
    start < 0 ||
    end < start ||
    total <= 0 ||
    end >= total
  ) {
    return null;
  }
  return { start, end, total };
}

async function fetchWithRetry<T>(
  attemptFn: () => Promise<T>,
  retryDelaysMs: number[],
  signal?: AbortSignal
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    try {
      return await attemptFn();
    } catch (err) {
      if (err instanceof NonRetryableHttpError || isAbortError(err, signal)) {
        throw err;
      }
      lastError = err;
      if (attempt < retryDelaysMs.length) {
        await sleepWithAbort(retryDelaysMs[attempt], signal);
      }
    }
  }
  throw lastError;
}

async function readErrorMessage(
  res: Response,
  format: EbookFormat
): Promise<string> {
  const err = await res.json().catch(() => ({}));
  return (
    (err as { error?: string }).error ||
    `Could not load ${format.toUpperCase()} file (HTTP ${res.status}).`
  );
}

function isNonRetryableClientStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

async function readVerifiedArrayBuffer(res: Response): Promise<ArrayBuffer> {
  const declaredLen = Number(res.headers.get("content-length") || 0);
  const buffer = await res.arrayBuffer();
  if (
    Number.isFinite(declaredLen) &&
    declaredLen > 0 &&
    buffer.byteLength < declaredLen
  ) {
    throw new Error("Incomplete download received.");
  }
  return buffer;
}

async function fetchSingleResponseBuffer(
  url: string,
  format: EbookFormat,
  retryDelaysMs: number[],
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  return fetchWithRetry(
    async () => {
      const res = await fetch(url, { cache: "no-store", signal });
      if (!res.ok) {
        const message = await readErrorMessage(res, format);
        if (isNonRetryableClientStatus(res.status)) {
          throw new NonRetryableHttpError(message);
        }
        throw new Error(message);
      }
      return readVerifiedArrayBuffer(res);
    },
    retryDelaysMs.slice(0, 2),
    signal
  );
}

async function fetchRangeChunk(
  url: string,
  start: number,
  end: number,
  format: EbookFormat,
  retryDelaysMs: number[],
  signal?: AbortSignal
): Promise<
  | { kind: "full"; buffer: ArrayBuffer }
  | { kind: "partial"; buffer: ArrayBuffer; start: number; end: number; total: number }
> {
  return fetchWithRetry(
    async () => {
      const res = await fetch(url, {
        cache: "no-store",
        signal,
        headers: { Range: `bytes=${start}-${end}` }
      });

      if (res.status === 200) {
        return { kind: "full", buffer: await readVerifiedArrayBuffer(res) };
      }

      if (res.status === 206) {
        const parsed = parseContentRange(res.headers.get("content-range"));
        if (!parsed || parsed.start !== start) {
          throw new Error("Invalid Content-Range header from server.");
        }
        const expectedLen = parsed.end - parsed.start + 1;
        const buffer = await res.arrayBuffer();
        if (buffer.byteLength !== expectedLen) {
          throw new Error("Incomplete chunk received.");
        }
        return {
          kind: "partial",
          buffer,
          start: parsed.start,
          end: parsed.end,
          total: parsed.total
        };
      }

      const message = await readErrorMessage(res, format);
      if (isNonRetryableClientStatus(res.status)) {
        throw new NonRetryableHttpError(message);
      }
      throw new Error(message);
    },
    retryDelaysMs,
    signal
  );
}

/**
 * Loads an attached EPUB or PDF from iPad IndexedDB cache first for instant
 * offline reopening, falling back to the authenticated server endpoint (using
 * 2 MB RFC-7233 Range chunks with per-chunk retries for files > 2 MB) and
 * caching the verified binary locally.
 */
export async function loadEbookWithCache(opts: {
  bookId: string;
  format: EbookFormat;
  fileName?: string;
  sizeBytes?: number;
  onProgress?: (loadedBytes: number, totalBytes: number) => void;
  signal?: AbortSignal;
  retryDelaysMs?: number[];
}): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  if (opts.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const cached = await getCachedEbook(
    opts.bookId,
    opts.fileName,
    opts.sizeBytes,
    opts.format
  );
  if (cached) {
    return { buffer: cached, fromCache: true };
  }

  const url = `/api/books/${encodeURIComponent(opts.bookId)}/ebook?format=${encodeURIComponent(opts.format)}`;
  const retryDelays = opts.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  let buffer: ArrayBuffer;

  try {
    if (
      typeof opts.sizeBytes === "number" &&
      opts.sizeBytes > 0 &&
      opts.sizeBytes <= CHUNK_SIZE_BYTES
    ) {
      buffer = await fetchSingleResponseBuffer(
        url,
        opts.format,
        retryDelays,
        opts.signal
      );
      opts.onProgress?.(buffer.byteLength, buffer.byteLength);
    } else {
      const first = await fetchRangeChunk(
        url,
        0,
        CHUNK_SIZE_BYTES - 1,
        opts.format,
        retryDelays,
        opts.signal
      );

      if (first.kind === "full") {
        buffer = first.buffer;
        opts.onProgress?.(buffer.byteLength, buffer.byteLength);
      } else {
        const total = first.total;
        const assembled = new Uint8Array(total);
        assembled.set(new Uint8Array(first.buffer), first.start);
        let loaded = first.end + 1;
        opts.onProgress?.(loaded, total);

        while (loaded < total) {
          const rangeEnd = Math.min(total - 1, loaded + CHUNK_SIZE_BYTES - 1);
          const next = await fetchRangeChunk(
            url,
            loaded,
            rangeEnd,
            opts.format,
            retryDelays,
            opts.signal
          );
          if (next.kind === "full") {
            if (next.buffer.byteLength !== total) {
              throw new Error("Incomplete download received.");
            }
            assembled.set(new Uint8Array(next.buffer), 0);
            loaded = total;
            opts.onProgress?.(loaded, total);
            break;
          }
          if (next.total !== total) {
            throw new Error("File size changed during download.");
          }
          assembled.set(new Uint8Array(next.buffer), next.start);
          loaded = next.end + 1;
          opts.onProgress?.(loaded, total);
        }

        if (loaded !== total) {
          throw new Error("Incomplete download received.");
        }
        buffer = assembled.buffer;
      }
    }
  } catch (err) {
    if (err instanceof NonRetryableHttpError || isAbortError(err, opts.signal)) {
      throw err;
    }
    throw new Error(
      `Connection dropped while downloading ${opts.format.toUpperCase()} (incomplete transfer). Tap Retry to try again.`
    );
  }

  await putCachedEbook({
    bookId: opts.bookId,
    fileName: opts.fileName || `book.${opts.format}`,
    sizeBytes: buffer.byteLength,
    format: opts.format,
    data: buffer
  });
  return { buffer, fromCache: false };
}

/**
 * Lightweight IndexedDB presence check without reading/fetching from network.
 */
export async function hasCachedEbook(
  bookId: string,
  format: EbookFormat,
  expectedFileName?: string,
  expectedSizeBytes?: number
): Promise<boolean> {
  const existing = await getCachedEbook(
    bookId,
    expectedFileName,
    expectedSizeBytes,
    format
  );
  return existing !== null;
}

/**
 * Downloads and stores an attached EPUB/PDF into IndexedDB so it opens instantly offline.
 */
export async function prewarmEbookForOffline(opts: {
  bookId: string;
  format: EbookFormat;
  fileName?: string;
  sizeBytes?: number;
  signal?: AbortSignal;
}): Promise<{ fromCache: boolean }> {
  const res = await loadEbookWithCache(opts);
  return { fromCache: res.fromCache };
}
