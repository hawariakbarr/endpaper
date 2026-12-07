"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpenText,
  HighlighterCircle,
  MagnifyingGlass,
  NotePencil,
  Quotes,
  X
} from "@phosphor-icons/react";
import type {
  Book,
  Collection,
  JournalPage,
  ReaderAnnotation
} from "@/types/library";
import { getBookCollectionIds, normalizeBookGenre } from "@/lib/categorization";

interface QuickJumpModalProps {
  open: boolean;
  books: Book[];
  collections: Collection[];
  journalPages: JournalPage[];
  readerAnnotations?: ReaderAnnotation[];
  onClose: () => void;
  onJumpToShelf: (book: Book) => void;
  onOpenBook: (
    book: Book,
    initialPageId?: string,
    initialView?: "notes" | "read"
  ) => void;
}

interface SearchHit {
  key: string;
  book: Book;
  kind: "book" | "journal" | "pen_note" | "quote" | "highlight" | "note";
  snippet: string;
  pageId?: string;
  initialView?: "notes" | "read";
}

export function QuickJumpModal({
  open,
  books,
  collections,
  journalPages,
  readerAnnotations = [],
  onClose,
  onJumpToShelf,
  onOpenBook
}: QuickJumpModalProps) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const bookMap = useMemo(
    () => new Map(books.map((b) => [b.id, b])),
    [books]
  );

  const collectionNameMap = useMemo(
    () => new Map(collections.map((c) => [c.id, c.name])),
    [collections]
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
      const genre = normalizeBookGenre(book) || "";
      const colNames = getBookCollectionIds(book)
        .map((cid) => collectionNameMap.get(cid) || "")
        .filter(Boolean);
      if (
        book.title.toLowerCase().includes(q) ||
        book.authors.join(" ").toLowerCase().includes(q) ||
        book.categories.join(" ").toLowerCase().includes(q) ||
        genre.toLowerCase().includes(q) ||
        colNames.join(" ").toLowerCase().includes(q)
      ) {
        const metaParts = [
          book.authors.join(", "),
          genre || book.status.replace(/_/g, " "),
          ...colNames.slice(0, 2)
        ].filter(Boolean);
        results.push({
          key: `book-${book.id}`,
          book,
          kind: "book",
          snippet: metaParts.join(" · ")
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

    for (const ann of readerAnnotations) {
      const book = bookMap.get(ann.bookId);
      if (!book) continue;

      if (ann.text.toLowerCase().includes(q)) {
        results.push({
          key: `ann-${ann.id}`,
          book,
          kind: "highlight",
          initialView: "notes",
          snippet: ann.text
        });
      }

      if (ann.notes && ann.notes.length > 0) {
        for (const note of ann.notes) {
          if (note.text.toLowerCase().includes(q)) {
            results.push({
              key: `ann-note-${note.id}`,
              book,
              kind: "note",
              initialView: "notes",
              snippet: note.text
            });
          }
        }
      } else if (ann.note && ann.note.toLowerCase().includes(q)) {
        results.push({
          key: `ann-note-${ann.id}`,
          book,
          kind: "note",
          initialView: "notes",
          snippet: ann.note
        });
      }
    }

    return results.slice(0, 12);
  }, [books, journalPages, readerAnnotations, bookMap, collectionNameMap, query]);

  if (!open) return null;

  return (
    <div
      data-modal="true"
      role="dialog"
      aria-modal="true"
      aria-label="Quick search library and journal notes"
      className="fixed inset-0 z-[85] flex items-start justify-center bg-black/25 px-3 pt-[8dvh] backdrop-blur-xs sm:px-4 sm:pt-[12vh]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="stationery-card w-full max-w-xl overflow-hidden">
        <div className="flex items-center gap-2.5 border-b border-[var(--hairline)] px-4 py-3 sm:gap-3 sm:px-5 sm:py-3.5">
          <MagnifyingGlass size={16} className="shrink-0 text-[var(--cobalt)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a book, highlight, note, journal, or quote..."
            data-testid="quick-jump-input"
            className="h-9 min-w-0 flex-1 bg-transparent text-sm text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
          />
          <kbd className="mono hidden rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-2 py-0.5 text-[10px] text-[var(--muted)] sm:inline">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick search"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)] sm:hidden"
          >
            <X size={14} weight="bold" />
          </button>
        </div>

        <ul className="max-h-[60dvh] divide-y divide-[var(--hairline)] overflow-y-auto">
          {hits.length === 0 ? (
            <li className="px-5 py-8 text-center text-sm text-[var(--muted)] [overflow-wrap:anywhere]">
              No books, highlights, or journal entries match &ldquo;{query}&rdquo;.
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
                    onOpenBook(hit.book, hit.pageId, hit.initialView);
                    onClose();
                  }}
                  className="flex min-w-0 flex-1 items-start gap-3 text-left"
                >
                  <span className="mt-1 shrink-0 text-[var(--cobalt)]">
                    {hit.kind === "pen_note" || hit.kind === "note" ? (
                      <NotePencil size={15} />
                    ) : hit.kind === "highlight" ? (
                      <HighlighterCircle size={15} />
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
                      <span className="lbl shrink-0 text-[9px] text-[var(--muted)]">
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
