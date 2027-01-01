import type { Book } from "@/types/library";

export interface OfflineProgressEntry {
  bookId: string;
  patch: Record<string, unknown>;
  queuedAt: number;
}

const QUEUE_KEY = "endpaper_offline_progress_queue_v1";

function getStorage(): Storage | null {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (
      storage &&
      typeof storage.getItem === "function" &&
      typeof storage.setItem === "function" &&
      typeof storage.removeItem === "function"
    ) {
      return storage;
    }
    return null;
  } catch {
    return null;
  }
}

export function readOfflineProgressQueue(): OfflineProgressEntry[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineProgressEntry =>
        Boolean(
          item &&
            typeof item === "object" &&
            typeof item.bookId === "string" &&
            item.bookId.length > 0 &&
            item.patch &&
            typeof item.patch === "object"
        )
    );
  } catch {
    return [];
  }
}

function writeQueue(entries: OfflineProgressEntry[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (entries.length === 0) {
      storage.removeItem(QUEUE_KEY);
    } else {
      storage.setItem(QUEUE_KEY, JSON.stringify(entries));
    }
  } catch {
    // storage full / private mode — best effort
  }
}

/**
 * Enqueues a book progress/bookmark patch for retry when connectivity returns.
 * Coalesces multiple updates for the same bookId so the newest position wins.
 */
export function enqueueOfflineProgress(
  bookId: string,
  patch: Record<string, unknown>,
  nowMs = Date.now()
): OfflineProgressEntry[] {
  const current = readOfflineProgressQueue();
  const idx = current.findIndex((e) => e.bookId === bookId);
  const mergedPatch =
    idx >= 0 ? { ...current[idx].patch, ...patch } : { ...patch };
  const nextEntry: OfflineProgressEntry = {
    bookId,
    patch: mergedPatch,
    queuedAt: nowMs
  };
  const next =
    idx >= 0
      ? [...current.slice(0, idx), nextEntry, ...current.slice(idx + 1)]
      : [...current, nextEntry];
  writeQueue(next);
  return next;
}

export interface FlushOfflineResult {
  syncedCount: number;
  remainingCount: number;
  updatedBooks: Book[];
}

/**
 * Flushes queued offline progress updates sequentially to /api/books/:id.
 * Drops permanently rejected 4xx entries (except 408/429) and retains entries
 * that still fail with network or 5xx errors for a future retry.
 */
export async function flushOfflineProgressQueue(
  fetchImpl: typeof fetch = fetch
): Promise<FlushOfflineResult> {
  const queue = readOfflineProgressQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, remainingCount: 0, updatedBooks: [] };
  }

  const remaining: OfflineProgressEntry[] = [];
  const updatedBooks: Book[] = [];
  let syncedCount = 0;

  for (const entry of queue) {
    try {
      const res = await fetchImpl(
        `/api/books/${encodeURIComponent(entry.bookId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry.patch)
        }
      );
      if (res.ok) {
        syncedCount += 1;
        const data = (await res.json().catch(() => null)) as {
          book?: Book;
        } | null;
        if (data?.book && typeof data.book.id === "string") {
          updatedBooks.push(data.book);
        }
      } else if (res.status >= 500 || res.status === 408 || res.status === 429) {
        remaining.push(entry);
      }
      // 400/401/403/404 are non-retryable — drop stale entry cleanly
    } catch {
      remaining.push(entry);
    }
  }

  writeQueue(remaining);
  return {
    syncedCount,
    remainingCount: remaining.length,
    updatedBooks
  };
}

/**
 * Estimates calm remaining reading time in minutes for the reader footer.
 * Uses ~1.4 minutes per page (~42 pages/hour) when user pace is unavailable.
 */
export function estimateRemainingReadingMinutes(opts: {
  pageCount?: number;
  currentPage?: number;
  percentComplete?: number;
  pagesPerHour?: number | null;
}): number | null {
  const totalPages =
    typeof opts.pageCount === "number" && opts.pageCount > 0
      ? opts.pageCount
      : 0;
  if (totalPages <= 0) return null;

  const pct =
    typeof opts.percentComplete === "number" &&
    Number.isFinite(opts.percentComplete)
      ? Math.max(0, Math.min(100, opts.percentComplete))
      : null;

  const current =
    typeof opts.currentPage === "number" && opts.currentPage > 0
      ? Math.min(totalPages, opts.currentPage)
      : pct !== null
        ? Math.round((pct / 100) * totalPages)
        : 0;

  const remainingPages = Math.max(0, totalPages - current);
  if (remainingPages === 0) return 0;

  const rate =
    typeof opts.pagesPerHour === "number" &&
    opts.pagesPerHour >= 15 &&
    opts.pagesPerHour <= 160
      ? opts.pagesPerHour
      : 42;

  return Math.max(1, Math.round((remainingPages / rate) * 60));
}

export function formatRemainingReadingTime(minutes: number | null): string | null {
  if (minutes === null) return null;
  if (minutes <= 0) return "Finished";
  if (minutes < 60) return `~${minutes}m left`;
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins === 0 ? `~${hrs}h left` : `~${hrs}h ${mins}m left`;
}
