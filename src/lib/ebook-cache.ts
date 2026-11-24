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

export async function getCachedEbook(
  bookId: string,
  expectedFileName?: string,
  expectedSizeBytes?: number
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
      const req = store.get(bookId);
      req.onsuccess = () => {
        const rec = req.result as CachedEbookRecord | undefined;
        if (!rec || !(rec.data instanceof ArrayBuffer)) {
          finish(null);
          return;
        }
        if (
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
      tx.objectStore(STORE_NAME).delete(bookId);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

/**
 * Loads an attached EPUB or PDF from iPad IndexedDB cache first for instant
 * offline reopening, falling back to the authenticated server endpoint and
 * caching the binary locally.
 */
export async function loadEbookWithCache(opts: {
  bookId: string;
  format: EbookFormat;
  fileName?: string;
  sizeBytes?: number;
}): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  const cached = await getCachedEbook(
    opts.bookId,
    opts.fileName,
    opts.sizeBytes
  );
  if (cached) {
    return { buffer: cached, fromCache: true };
  }

  const res = await fetch(`/api/books/${encodeURIComponent(opts.bookId)}/ebook`, {
    cache: "no-store"
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { error?: string }).error || `Could not load ${opts.format.toUpperCase()} file.`
    );
  }
  const buffer = await res.arrayBuffer();
  await putCachedEbook({
    bookId: opts.bookId,
    fileName: opts.fileName || `book.${opts.format}`,
    sizeBytes: buffer.byteLength,
    format: opts.format,
    data: buffer
  });
  return { buffer, fromCache: false };
}
