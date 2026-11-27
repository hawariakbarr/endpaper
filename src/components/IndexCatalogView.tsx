"use client";

import { useMemo, useState } from "react";
import {
  BookOpenText,
  MagnifyingGlass,
  Plus,
  Star
} from "@phosphor-icons/react";
import type { Book, JournalPage, ShelfTabId } from "@/types/library";
import { BookCoverGraphic } from "@/components/BookArtwork";

interface IndexCatalogViewProps {
  books: Book[];
  journalPages: JournalPage[];
  activeTab: ShelfTabId;
  onSelectTab: (tab: ShelfTabId) => void;
  onOpenBook: (book: Book) => void;
  onJumpToShelf: (book: Book) => void;
  onOpenAddModal: () => void;
}

const FILTER_TABS: Array<{ id: ShelfTabId; label: string }> = [
  { id: "all", label: "All" },
  { id: "reading", label: "Reading" },
  { id: "finished", label: "Finished" },
  { id: "want_to_read", label: "Want to Read" },
  { id: "paused", label: "Paused" },
  { id: "favorites", label: "Favorites" }
];

export function IndexCatalogView({
  books,
  journalPages,
  activeTab,
  onSelectTab,
  onOpenBook,
  onJumpToShelf,
  onOpenAddModal
}: IndexCatalogViewProps) {
  const [query, setQuery] = useState("");
  const [formatFilter, setFormatFilter] = useState<"all" | "physical" | "kindle">("all");

  const pagesByBook = useMemo(() => {
    const map = new Map<string, JournalPage[]>();
    for (const p of journalPages) {
      const list = map.get(p.bookId) || [];
      list.push(p);
      map.set(p.bookId, list);
    }
    return map;
  }, [journalPages]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return books.filter((book) => {
      if (activeTab === "favorites" && !book.isFavorite) return false;
      if (
        activeTab !== "all" &&
        activeTab !== "favorites" &&
        book.status !== activeTab
      ) {
        return false;
      }
      if (formatFilter === "physical" && book.format === "kindle") return false;
      if (formatFilter === "kindle" && book.format === "physical") return false;

      if (!q) return true;
      const pages = pagesByBook.get(book.id) || [];
      const journalMatch = pages.some(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.bodyText.toLowerCase().includes(q) ||
          p.spatialNotes.some((n) => n.text.toLowerCase().includes(q)) ||
          p.quotes.some((qt) => qt.text.toLowerCase().includes(q))
      );
      return (
        book.title.toLowerCase().includes(q) ||
        book.authors.join(" ").toLowerCase().includes(q) ||
        book.categories.join(" ").toLowerCase().includes(q) ||
        journalMatch
      );
    });
  }, [books, activeTab, formatFilter, query, pagesByBook]);

  return (
    <main className="mx-auto min-h-[100dvh] w-full max-w-5xl px-4 pt-[calc(5rem+env(safe-area-inset-top))] pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-[calc(7rem+env(safe-area-inset-top))] sm:pb-24">
      <div className="stationery-card flex flex-col gap-5 p-4 sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="lbl text-[var(--cobalt)]">Catalog Index</p>
            <h1 className="serif mt-1.5 text-3xl font-normal tracking-[-0.02em] sm:text-4xl">
              Every book & handwritten note
            </h1>
          </div>
          <button
            type="button"
            className="lbl box-btn box-btn-solid h-10 px-5"
            onClick={onOpenAddModal}
          >
            <Plus size={13} weight="bold" />
            Add book
          </button>
        </div>

        {/* Search & filters */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <MagnifyingGlass
              size={15}
              className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[var(--muted)]"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles, authors, typed reviews, pen notes, or Kindle quotes..."
              className="stationery-input h-11 w-full pr-4 pl-10 text-sm placeholder:text-[var(--muted)]"
            />
          </div>

          <div className="flex items-center gap-1.5">
            {(["all", "physical", "kindle"] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setFormatFilter(fmt)}
                className={`lbl h-10 rounded-full border px-3.5 capitalize transition-colors ${
                  formatFilter === fmt
                    ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                    : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>
        </div>

        {/* Shelf status tabs */}
        <div className="flex flex-wrap gap-1.5">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className={`lbl h-8 rounded-full border px-3.5 transition-colors ${
                activeTab === tab.id
                  ? "border-transparent bg-[var(--cobalt)] text-white"
                  : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Results list */}
      {filtered.length === 0 ? (
        <div className="stationery-card mt-5 py-16 text-center">
          <p className="lbl text-[var(--muted)]">No matches</p>
          <p className="serif mt-2 text-xl">
            No books or journal notes match &ldquo;{query}&rdquo;.
          </p>
          <button
            type="button"
            className="lbl box-btn mt-5 h-10 px-5"
            onClick={() => {
              setQuery("");
              setFormatFilter("all");
              onSelectTab("all");
            }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <ul className="mt-5 space-y-3">
          {filtered.map((book) => {
            const pages = pagesByBook.get(book.id) || [];
            const noteCount = pages.reduce(
              (acc, p) => acc + p.spatialNotes.length,
              0
            );
            const quoteCount = pages.reduce(
              (acc, p) => acc + p.quotes.length,
              0
            );
            const pct =
              book.progressMode === "percent"
                ? book.percentComplete
                : book.pageCount
                  ? Math.min(
                      100,
                      Math.round((book.currentPage / book.pageCount) * 100)
                    )
                  : 0;

            return (
              <li
                key={book.id}
                className="stationery-card group flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
              >
                <div className="flex min-w-0 items-center gap-4">
                  <button
                    type="button"
                    onClick={() => onOpenBook(book)}
                    className="h-20 w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--hairline)] shadow-xs"
                    aria-label={`Open ${book.title}`}
                  >
                    <BookCoverGraphic book={book} compact />
                  </button>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenBook(book)}
                        className="serif truncate text-left text-xl font-normal tracking-[-0.015em] hover:text-[var(--cobalt)]"
                      >
                        {book.title}
                      </button>
                      {book.isFavorite && (
                        <Star
                          size={13}
                          weight="fill"
                          className="shrink-0 text-[var(--cobalt)]"
                        />
                      )}
                      {book.ebookFormat && (
                        <span className="lbl rounded-full bg-[var(--sage-soft)] px-2.5 py-1 text-[10px] text-[var(--sage)]">
                          {book.ebookFormat.toUpperCase()} ready
                        </span>
                      )}
                    </div>
                    <p className="lbl mt-1 whitespace-normal text-[var(--muted)]">
                      {book.authors.join(", ")}
                      {book.publishedYear ? ` / ${book.publishedYear}` : ""}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted)]">
                      <span className="lbl text-[var(--ink)]">
                        {book.isPersonalJournal
                          ? "PERSONAL JOURNAL"
                          : book.status.replace(/_/g, " ")}
                      </span>
                      <span className="mono">{book.format}</span>
                      {!book.isPersonalJournal && (
                        <span className="mono">{pct}%</span>
                      )}
                      <span className="mono">
                        {pages.length} {pages.length === 1 ? "page" : "pages"}
                      </span>
                      {noteCount > 0 && (
                        <span className="mono">{noteCount} pen notes</span>
                      )}
                      {quoteCount > 0 && (
                        <span className="mono">{quoteCount} quotes</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onJumpToShelf(book)}
                    className="lbl box-btn"
                  >
                    ON SHELF
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenBook(book)}
                    className="lbl box-btn box-btn-cobalt"
                  >
                    <BookOpenText size={13} />
                    OPEN JOURNAL
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
