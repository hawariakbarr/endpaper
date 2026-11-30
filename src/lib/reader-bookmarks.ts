export interface ReaderBookmark {
  id: string;
  label: string;
  cfi?: string;
  pageNumber?: number;
  createdAt: string;
}

const KEY_PREFIX = "exlibris_reader_bookmarks:";
const MAX_BOOKMARKS = 100;

function keyFor(bookId: string): string {
  return `${KEY_PREFIX}${bookId}`;
}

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

function saveList(bookId: string, list: ReaderBookmark[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(keyFor(bookId), JSON.stringify(list.slice(0, MAX_BOOKMARKS)));
  } catch {
    // best effort
  }
}

export function loadReaderBookmarks(bookId: string): ReaderBookmark[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(keyFor(bookId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ReaderBookmark =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.label === "string" &&
        typeof item.createdAt === "string" &&
        (typeof item.cfi === "string" || typeof item.pageNumber === "number")
    );
  } catch {
    return [];
  }
}

export function addReaderBookmark(
  bookId: string,
  input: { label: string; cfi?: string; pageNumber?: number }
): ReaderBookmark[] {
  const storage = getStorage();
  if (!storage) return [];
  if (!input.cfi && typeof input.pageNumber !== "number") {
    return loadReaderBookmarks(bookId);
  }
  const existing = loadReaderBookmarks(bookId);
  const already = existing.find((b) =>
    input.cfi ? b.cfi === input.cfi : b.pageNumber === input.pageNumber
  );
  if (already) return existing;

  const entry: ReaderBookmark = {
    id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    label: input.label.trim() || "Bookmark",
    ...(input.cfi ? { cfi: input.cfi } : {}),
    ...(typeof input.pageNumber === "number"
      ? { pageNumber: input.pageNumber }
      : {}),
    createdAt: new Date().toISOString()
  };
  const next = [entry, ...existing].slice(0, MAX_BOOKMARKS);
  saveList(bookId, next);
  return next;
}

export function removeReaderBookmark(
  bookId: string,
  bookmarkId: string
): ReaderBookmark[] {
  const next = loadReaderBookmarks(bookId).filter((b) => b.id !== bookmarkId);
  saveList(bookId, next);
  return next;
}

export function clearReaderBookmarks(bookId: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(keyFor(bookId));
  } catch {
    // best effort
  }
}
