import type { Book, ReadingSession } from "@/types/library";

function parseTimestamp(raw?: string): number {
  if (!raw) return 0;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Picks the single best "Continue Reading" book to resume in one click:
 * 1. Only considers standard Books with status === "reading"
 *    (excludes Personal Journal and Birthday Edition).
 * 2. Prefers the reading book with the most recent reading session.
 * 3. Falls back to the most recently updated reading book (preferring books
 *    with active reading progress or an attached ebook).
 */
export function selectContinueReadingBook(
  books: readonly Book[],
  sessions: readonly ReadingSession[] = []
): Book | null {
  const candidates = books.filter(
    (b) =>
      !b.isPersonalJournal &&
      !b.isBirthdayEdition &&
      b.status === "reading"
  );
  if (candidates.length === 0) return null;

  const latestSessionByBook = new Map<string, number>();
  for (const s of sessions) {
    const score = Math.max(
      parseTimestamp(s.createdAt),
      parseTimestamp(s.sessionDate ? `${s.sessionDate}T12:00:00Z` : undefined)
    );
    const prev = latestSessionByBook.get(s.bookId) ?? 0;
    if (score > prev) latestSessionByBook.set(s.bookId, score);
  }

  const sorted = [...candidates].sort((a, b) => {
    const sessDiff =
      (latestSessionByBook.get(b.id) ?? 0) -
      (latestSessionByBook.get(a.id) ?? 0);
    if (sessDiff !== 0) return sessDiff;

    const aHasSignal =
      Boolean(a.ebookFormat) || a.currentPage > 0 || a.percentComplete > 0
        ? 1
        : 0;
    const bHasSignal =
      Boolean(b.ebookFormat) || b.currentPage > 0 || b.percentComplete > 0
        ? 1
        : 0;
    if (bHasSignal !== aHasSignal) return bHasSignal - aHasSignal;

    const updatedDiff = parseTimestamp(b.updatedAt) - parseTimestamp(a.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;

    return a.title.localeCompare(b.title);
  });

  return sorted[0] ?? null;
}

export function formatContinueReadingProgress(
  book: Pick<
    Book,
    "progressMode" | "percentComplete" | "currentPage" | "pageCount" | "ebookFormat"
  >
): string {
  if (book.progressMode === "percent" && book.percentComplete > 0) {
    return `${Math.round(book.percentComplete)}%`;
  }
  if (book.pageCount && book.pageCount > 0 && book.currentPage > 0) {
    const pct = Math.min(100, Math.round((book.currentPage / book.pageCount) * 100));
    return `${pct}%`;
  }
  if (book.currentPage > 0) {
    return `p. ${book.currentPage}`;
  }
  if (book.ebookFormat) {
    return book.ebookFormat.toUpperCase();
  }
  return "Reading";
}
