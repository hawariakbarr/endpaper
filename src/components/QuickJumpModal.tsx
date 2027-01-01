"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpenText,
  HighlighterCircle,
  MagnifyingGlass,
  NotePencil,
  Quotes,
  Sparkle,
  X
} from "@phosphor-icons/react";
import type {
  Book,
  Collection,
  JournalPage,
  ReaderAnnotation
} from "@/types/library";
import { searchLocalLibrary } from "@/lib/search/local-search";

interface QuickJumpModalProps {
  open: boolean;
  books: Book[];
  collections: Collection[];
  journalPages: JournalPage[];
  readerAnnotations?: ReaderAnnotation[];
  onClose: () => void;
  onJumpToShelf: (book: Book) => void;
  onOpenCommonplace?: () => void;
  onOpenBook: (
    book: Book,
    initialPageId?: string,
    initialView?: "notes" | "read"
  ) => void;
}

export function QuickJumpModal({
  open,
  books,
  collections,
  journalPages,
  readerAnnotations = [],
  onClose,
  onJumpToShelf,
  onOpenCommonplace,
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

  const { hits, totalMatches } = useMemo(
    () =>
      searchLocalLibrary(
        query,
        { books, collections, journalPages, readerAnnotations },
        { limit: 12 }
      ),
    [books, collections, journalPages, readerAnnotations, query]
  );

  if (!open) return null;

  const hasQuery = query.trim().length > 0;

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
            placeholder="Jump to a book, author, ISBN, highlight, note, journal, or quote..."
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

        {onOpenCommonplace && !hasQuery && (
          <div className="border-b border-[var(--hairline)] bg-[var(--paper)]/60 px-4 py-2">
            <button
              type="button"
              data-testid="quick-jump-commonplace-btn"
              onClick={() => {
                onClose();
                onOpenCommonplace();
              }}
              className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface)]"
            >
              <span className="flex items-center gap-2 text-xs text-[var(--ink)]">
                <Sparkle size={14} weight="fill" className="text-[var(--cobalt)]" />
                <span className="font-medium">
                  Commonplace Book, Markdown Export & Library AI
                </span>
              </span>
              <span className="lbl text-[10px] text-[var(--cobalt)]">Open</span>
            </button>
          </div>
        )}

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

        {hasQuery && totalMatches > hits.length && (
          <div
            data-testid="quick-jump-overflow"
            className="border-t border-[var(--hairline)] bg-[var(--surface)] px-4 py-2 text-center text-[11px] text-[var(--muted)]"
          >
            Showing {hits.length} of {totalMatches} matches. Type more words to narrow results.
          </div>
        )}
      </div>
    </div>
  );
}
