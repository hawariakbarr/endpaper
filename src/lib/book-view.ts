import type { Book } from "@/types/library";

export type BookDetailView = "story" | "read" | "notes" | "journal" | "overview";

/**
 * Single source of truth for which tab opens when a user opens a Book sheet.
 * - Birthday Edition opens its dedicated "story" view.
 * - Personal Journal always opens "journal" (it has no Read tab).
 * - Every normal Book defaults to "read" so clicking a book starts reading immediately.
 * - Explicit initialView overrides the default unless "notes" has no ebook/annotations.
 */
export function resolveDefaultBookDetailView(
  book: Pick<Book, "isBirthdayEdition" | "isPersonalJournal" | "ebookFormat">,
  options?: {
    initialView?: BookDetailView;
    annotationsCount?: number;
  }
): BookDetailView {
  const defaultView: BookDetailView = book.isBirthdayEdition
    ? "story"
    : book.isPersonalJournal
      ? "journal"
      : "read";

  const requested = options?.initialView;
  if (!requested) return defaultView;

  if (book.isPersonalJournal && (requested === "read" || requested === "notes" || requested === "story")) {
    return "journal";
  }

  const canOpenNotes =
    Boolean(book.ebookFormat) || (options?.annotationsCount ?? 0) > 0;
  if (requested === "notes" && !canOpenNotes) {
    return defaultView;
  }

  if (requested === "story" && !book.isBirthdayEdition) {
    return defaultView;
  }

  return requested;
}
