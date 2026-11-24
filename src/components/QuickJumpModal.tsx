"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpenText,
  MagnifyingGlass,
  NotePencil,
  Quotes
} from "@phosphor-icons/react";
import type { Book, JournalPage } from "@/types/library";

interface QuickJumpModalProps {
  open: boolean;
  books: Book[];
  journalPages: JournalPage[];
  onClose: () => void;
  onJumpToShelf: (book: Book) => void;
  onOpenBook: (book: Book, initialPageId?: string) => void;
}

interface SearchHit {
  key: string;
  book: Book;
  kind: "book" | "journal" | "pen_note" | "quote";
  snippet: string;
  pageId?: string;
}

export function QuickJumpModal({
  open,
  books,
  journalPages,
  onClose,
  onJumpToShelf,
  onOpenBook
}: QuickJumpModalProps) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const bookMap = useMemo(
    () => new Map(books.map((b) => [b.id, b])),
    [books]
  );

  const hits = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return books.slice(0, 8).map((book) => ({
        key: `book-${book.id}`,
        book,
        kind: "book",
        snippet: book.authors.join(", ")
      }));
    }

    const results: SearchHit[] = [];

    for (const book of books) {
      if (
        book.title.toLowerCase().includes(q) ||
        book.authors.join(" ").toLowerCase().includes(q) ||
        book.categories.join(" ").toLowerCase().includes(q)
      ) {
        results.push({
          key: `book-${book.id}`,
          book,
          kind: "book",
          snippet: `${book.authors.join(", ")} · ${book.status.replace(/_/g, " ")}`
        });
      }
    }

    for (const page of journalPages) {
      const book = bookMap.get(page.bookId);
      if (!book) continue;

      if (
        page.title.toLowerCase().includes(q) ||
        page.bodyText.toLowerCase().includes(q)
      ) {
        results.push({
          key: `page-${page.id}`,
          book,
          kind: "journal",
          pageId: page.id,
          snippet: page.bodyText.slice(0, 120) || page.title
        });
      }

      for (const note of page.spatialNotes) {
        if (note.text.toLowerCase().includes(q)) {
          results.push({
            key: `note-${note.id}`,
            book,
            kind: "pen_note",
            pageId: page.id,
            snippet: note.text
          });
        }
      }

      for (const quote of page.quotes) {
        if (quote.text.toLowerCase().includes(q)) {
          results.push({
            key: `quote-${quote.id}`,
            book,
            kind: "quote",
            pageId: page.id,
            snippet: quote.text
          });
        }
      }
    }

    return results.slice(0, 12);
  }, [books, journalPages, bookMap, query]);

  if (!open) return null;

  return (
    <div
      data-modal="true"
      role="dialog"
      aria-modal="true"
      aria-label="Quick search library and journal notes"
      className="fixed inset-0 z-[85] flex items-start justify-center bg-black/25 px-4 pt-[12vh] backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="stationery-card w-full max-w-xl overflow-hidden">
        <div className="flex items-center gap-3 border-b border-[var(--hairline)] px-5 py-3.5">
          <MagnifyingGlass size={16} className="text-[var(--cobalt)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a book, typed review, pen margin note, or quote..."
            className="h-9 flex-1 bg-transparent text-sm text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
          />
          <kbd className="mono rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-2 py-0.5 text-[10px] text-[var(--muted)]">
            ESC
          </kbd>
        </div>

        <ul className="max-h-[55vh] divide-y divide-[var(--hairline)] overflow-y-auto">
          {hits.length === 0 ? (
            <li className="px-5 py-8 text-center text-sm text-[var(--muted)]">
              No books or journal entries match &ldquo;{query}&rdquo;.
            </li>
          ) : (
            hits.map((hit) => (
              <li
                key={hit.key}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--surface)]"
              >
                <button
                  type="button"
                  onClick={() => {
                    onOpenBook(hit.book, hit.pageId);
                    onClose();
                  }}
                  className="flex min-w-0 flex-1 items-start gap-3 text-left"
                >
                  <span className="mt-1 text-[var(--cobalt)]">
                    {hit.kind === "pen_note" ? (
                      <NotePencil size={15} />
                    ) : hit.kind === "quote" ? (
                      <Quotes size={15} />
                    ) : (
                      <BookOpenText size={15} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="serif truncate text-base text-[var(--ink)]">
                        {hit.book.title}
                      </span>
                      <span className="lbl text-[9px] text-[var(--muted)]">
                        {hit.kind.replace("_", " ")}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                      {hit.snippet}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onJumpToShelf(hit.book);
                    onClose();
                  }}
                  className="lbl box-btn shrink-0"
                  title="Spin 3D shelf to this book"
                >
                  SHELF
                  <ArrowRight size={11} />
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
