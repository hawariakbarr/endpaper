"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Book, ShelfStyle } from "@/types/library";
import { normalizeBookGenre } from "@/lib/categorization";
import {
  BOOKCASE_ROW_GAP_PX,
  BOOKCASE_ROW_PADDING_X_PX,
  bookcaseBaseSpineWidthPx,
  bookcaseSpineWidthPx,
  chunkBookcaseRows,
  chunkIntoRows,
  chunkIntoStacks,
  deterministicBookHeightRatio,
  deterministicStackOffsetPx
} from "@/lib/shelf-styles";
import { spineThicknessScale } from "@/lib/spine";
import { BookCoverGraphic, BookSpineGraphic } from "@/components/BookArtwork";

interface ShelfGalleryViewsProps {
  style: Exclude<ShelfStyle, "carousel">;
  books: Book[];
  jumpTargetBookId: string | null;
  onJumpConsumed: () => void;
  onOpenBook: (book: Book) => void;
}

function useViewportWidth(): number {
  const [width, setWidth] = useState<number>(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth
  );

  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return width;
}

function formatCompactMeta(book: Book): string {
  if (book.isPersonalJournal) return "Personal Journal";
  if (book.isBirthdayEdition) return "Dec 01 · Birthday Edition";
  if (book.status === "finished") return "Finished";
  if (book.status === "want_to_read") return "Want to Read";
  if (book.status === "paused") return "Paused";
  if (book.progressMode === "percent") return `${book.percentComplete}%`;
  if (book.pageCount) return `p. ${book.currentPage}/${book.pageCount}`;
  return "Reading";
}

export function ShelfGalleryViews({
  style,
  books,
  jumpTargetBookId,
  onJumpConsumed,
  onOpenBook
}: ShelfGalleryViewsProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const bookcaseBoardRef = useRef<HTMLDivElement>(null);
  const viewportWidth = useViewportWidth();
  const [measuredBoardWidth, setMeasuredBoardWidth] = useState<number | null>(
    null
  );
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [hoveredBook, setHoveredBook] = useState<Book | null>(null);

  // Measure the real shelf-board width (accounting for container padding and OS scrollbars)
  useEffect(() => {
    if (style !== "bookcase") return;
    const el = bookcaseBoardRef.current;
    if (!el) return;
    const update = () => {
      const next = Math.floor(el.clientWidth);
      if (next > 0) setMeasuredBoardWidth(next);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [style]);

  // Smooth-scroll & 1.5s cobalt focus pulse on QuickJump ("SHELF" button)
  useEffect(() => {
    if (!jumpTargetBookId) return;
    const root = containerRef.current;
    if (root) {
      const targetEl = Array.from(
        root.querySelectorAll<HTMLElement>("[data-shelf-book-id]")
      ).find((el) => el.dataset.shelfBookId === jumpTargetBookId);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
        setHighlightedId(jumpTargetBookId);
      }
    }
    onJumpConsumed();

    const timer = window.setTimeout(() => {
      setHighlightedId((curr) => (curr === jumpTargetBookId ? null : curr));
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [jumpTargetBookId, onJumpConsumed, style]);

  // Clear stale hover caption when switching style or books
  useEffect(() => {
    setHoveredBook(null);
  }, [style, books]);

  const ledgePerRow =
    viewportWidth >= 1120 ? 5 : viewportWidth >= 680 ? 3 : 2;

  const bookcaseBaseSpineW = useMemo(
    () => bookcaseBaseSpineWidthPx(viewportWidth),
    [viewportWidth]
  );

  const bookcaseRows = useMemo(() => {
    if (style !== "bookcase") return [];
    const fallbackBoardWidth = Math.min(
      1088,
      Math.max(240, viewportWidth - (viewportWidth >= 640 ? 80 : 48))
    );
    const boardWidth = measuredBoardWidth ?? fallbackBoardWidth;
    const usableRowWidth = Math.max(
      120,
      boardWidth - BOOKCASE_ROW_PADDING_X_PX * 2
    );
    return chunkBookcaseRows(
      books,
      (book) => bookcaseSpineWidthPx(book.pageCount, bookcaseBaseSpineW),
      usableRowWidth,
      BOOKCASE_ROW_GAP_PX
    );
  }, [style, books, viewportWidth, measuredBoardWidth, bookcaseBaseSpineW]);

  const ledgeRows = useMemo(
    () => (style === "ledge" ? chunkIntoRows(books, ledgePerRow) : []),
    [style, books, ledgePerRow]
  );

  const readingStacks = useMemo(
    () => (style === "stacks" ? chunkIntoStacks(books, 5) : []),
    [style, books]
  );

  return (
    <section
      ref={containerRef}
      data-testid={`bookshelf-${style}`}
      aria-label={`Library shelf in ${style} style`}
      className="shelf-gallery-stage"
    >
      <div className="shelf-gallery-scrim" aria-hidden="true" />
      <div className="relative z-[1] mx-auto w-full max-w-6xl px-4 sm:px-8">
        {style === "bookcase" && (
          <div className="space-y-2">
            {/* Subtle live hover preview strip on pointer devices */}
            <div
              aria-live="polite"
              className="hidden min-h-[24px] items-center justify-between border-b border-[var(--hairline)] pb-2 text-xs text-[var(--muted)] sm:flex"
            >
              {hoveredBook ? (
                <div className="flex min-w-0 items-baseline gap-2.5">
                  <span className="serif truncate text-sm text-[var(--ink)]">
                    {hoveredBook.title}
                  </span>
                  <span className="lbl truncate text-[10.5px] text-[var(--cobalt)]">
                    {hoveredBook.authors.join(", ")}
                  </span>
                  <span className="lbl shrink-0 text-[10px] text-[var(--muted)]">
                    {formatCompactMeta(hoveredBook)}
                    {!hoveredBook.isPersonalJournal &&
                    normalizeBookGenre(hoveredBook)
                      ? ` · ${normalizeBookGenre(hoveredBook)}`
                      : ""}
                  </span>
                </div>
              ) : (
                <span className="lbl text-[10.5px] text-[var(--muted)]">
                  Hover any spine to inspect · click to open book and journal
                </span>
              )}
              <span className="mono shrink-0 text-[10.5px] text-[var(--muted)]">
                {books.length} {books.length === 1 ? "book" : "books"}
              </span>
            </div>

            <div ref={bookcaseBoardRef} className="space-y-8 pt-2">
              {bookcaseRows.map((row, rowIdx) => (
                <div key={`tier-${rowIdx}`} className="bookcase-tier">
                  <div className="bookcase-row">
                    {row.map((book) => {
                      const heightRatio = deterministicBookHeightRatio(book);
                      const spineWidthPx = bookcaseSpineWidthPx(
                        book.pageCount,
                        bookcaseBaseSpineW
                      );
                      const isHighlighted = highlightedId === book.id;
                      return (
                        <button
                          key={book.id}
                          type="button"
                          data-shelf-book-id={book.id}
                          aria-label={`${book.title} by ${book.authors.join(", ")} (${formatCompactMeta(book)})`}
                          title={`${book.title} — ${book.authors.join(", ")}`}
                          onClick={() => onOpenBook(book)}
                          onPointerEnter={(e) => {
                            if (e.pointerType !== "touch") setHoveredBook(book);
                          }}
                          onPointerLeave={() => {
                            setHoveredBook((curr) =>
                              curr?.id === book.id ? null : curr
                            );
                          }}
                          onFocus={() => setHoveredBook(book)}
                          style={
                            {
                              width: `${spineWidthPx}px`,
                              "--spine-h-ratio": heightRatio
                            } as React.CSSProperties
                          }
                          className={`bookcase-spine-btn ${
                            isHighlighted ? "shelf-jump-pulse" : ""
                          }`}
                        >
                          <span className="bookcase-spine-shell">
                            <BookSpineGraphic book={book} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="arch-shelf-ledge" aria-hidden="true" />
                </div>
              ))}
            </div>
          </div>
        )}

        {style === "ledge" && (
          <div className="space-y-10 pt-2">
            {ledgeRows.map((row, rowIdx) => (
              <div key={`ledge-${rowIdx}`} className="ledge-tier">
                <div
                  className="ledge-row"
                  style={
                    {
                      "--ledge-cols": ledgePerRow
                    } as React.CSSProperties
                  }
                >
                  {row.map((book) => {
                    const isHighlighted = highlightedId === book.id;
                    return (
                      <button
                        key={book.id}
                        type="button"
                        data-shelf-book-id={book.id}
                        aria-label={`${book.title} by ${book.authors.join(", ")}`}
                        onClick={() => onOpenBook(book)}
                        className={`ledge-book-btn group ${
                          isHighlighted ? "shelf-jump-pulse" : ""
                        }`}
                      >
                        <div className="ledge-book-frame">
                          <div className="ledge-book-cover">
                            <BookCoverGraphic book={book} />
                          </div>
                          <span
                            className="ledge-book-pages"
                            aria-hidden="true"
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="arch-shelf-ledge" aria-hidden="true" />
                <div
                  className="ledge-captions-row"
                  style={
                    {
                      "--ledge-cols": ledgePerRow
                    } as React.CSSProperties
                  }
                >
                  {row.map((book) => (
                    <button
                      key={`cap-${book.id}`}
                      type="button"
                      onClick={() => onOpenBook(book)}
                      className="min-w-0 text-left hover:text-[var(--cobalt)]"
                    >
                      <span
                        title={book.title}
                        className="serif block truncate text-sm leading-snug text-[var(--ink)]"
                      >
                        {book.title}
                      </span>
                      <span className="lbl mt-0.5 block truncate text-[10px] text-[var(--muted)]">
                        {book.authors[0] || "Unknown Author"} ·{" "}
                        {formatCompactMeta(book)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {style === "stacks" && (
          <div className="stacks-grid pt-3">
            {readingStacks.map((stack, stackIdx) => {
              // Render top-to-bottom so stack[0] (Personal Journal in Stack 1) rests proudly on top
              const topBook = stack[0];
              return (
                <div key={`stack-${stackIdx}`} className="reading-stack-unit">
                  <div className="mb-2 flex items-baseline justify-between gap-2 px-1">
                    <span className="lbl text-[10px] text-[var(--muted)]">
                      STACK {String(stackIdx + 1).padStart(2, "0")}
                    </span>
                    <span className="mono text-[10px] text-[var(--muted)]">
                      {stack.length} {stack.length === 1 ? "book" : "books"}
                    </span>
                  </div>

                  {/* Subtle top-book preview card with crisp monogram or photo cover */}
                  {topBook && (
                    <button
                      type="button"
                      onClick={() => onOpenBook(topBook)}
                      className="mb-3 flex w-full items-center gap-3 rounded-xl border border-[var(--hairline)] bg-[var(--sheet)]/85 p-2 text-left transition-colors hover:border-[var(--rule)]"
                    >
                      <div
                        className="cloth-texture relative flex h-12 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[3px] shadow-xs"
                        style={{
                          backgroundColor: topBook.spineColor,
                          color: topBook.spineTextColor
                        }}
                      >
                        <span
                          className="pointer-events-none absolute inset-1 border opacity-35"
                          style={{ borderColor: topBook.spineTextColor }}
                        />
                        <span className="serif text-base leading-none font-normal">
                          {(topBook.title.trim()[0] || "B").toUpperCase()}
                        </span>
                        {topBook.coverUrl && (
                          <img
                            src={topBook.coverUrl}
                            alt=""
                            loading="lazy"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                            className="absolute inset-0 h-full w-full object-cover"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="serif block truncate text-sm text-[var(--ink)]">
                          {topBook.title}
                        </span>
                        <span className="lbl block truncate text-[10px] text-[var(--muted)]">
                          {topBook.authors.join(", ")} ·{" "}
                          {formatCompactMeta(topBook)}
                        </span>
                      </div>
                    </button>
                  )}

                  <div className="reading-stack-pile">
                    {stack.map((book) => {
                      const thickness = spineThicknessScale(book.pageCount);
                      const offsetPx = deterministicStackOffsetPx(book.id);
                      const isHighlighted = highlightedId === book.id;
                      return (
                        <button
                          key={book.id}
                          type="button"
                          data-shelf-book-id={book.id}
                          aria-label={`${book.title} by ${book.authors.join(", ")} (${formatCompactMeta(book)})`}
                          onClick={() => onOpenBook(book)}
                          style={
                            {
                              "--stack-h-scale": thickness.toFixed(2),
                              "--stack-offset-x": `${offsetPx}px`
                            } as React.CSSProperties
                          }
                          className={`stack-book-btn ${
                            isHighlighted ? "shelf-jump-pulse" : ""
                          }`}
                        >
                          <span className="stack-book-spine">
                            <BookSpineGraphic
                              book={book}
                              orientation="horizontal"
                            />
                          </span>
                          <span
                            className="stack-book-pages"
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })}
                  </div>
                  <div className="arch-shelf-ledge stack-plinth" aria-hidden="true" />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
