"use client";

import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import type { Book } from "@/types/library";
import {
  estimateRemainingReadingMinutes,
  formatRemainingReadingTime
} from "@/lib/offline-sync";

export interface ReaderBottomBarProps {
  book: Book;
  activeKindleMode: boolean;
  loading: boolean;
  pdfPage: number;
  pdfNumPages: number;
  progressPct: number;
  onPrevPage: () => void;
  onNextPage: () => void;
}

export function ReaderBottomBar({
  book,
  activeKindleMode,
  loading,
  pdfPage,
  pdfNumPages,
  progressPct,
  onPrevPage,
  onNextPage
}: ReaderBottomBarProps) {
  const totalPages =
    book.ebookFormat === "pdf" && pdfNumPages > 0 ? pdfNumPages : book.pageCount;
  const eta = formatRemainingReadingTime(
    estimateRemainingReadingMinutes({
      pageCount: totalPages,
      currentPage:
        book.ebookFormat === "pdf" && pdfPage > 0 ? pdfPage : undefined,
      percentComplete: progressPct
    })
  );
  const etaSuffix = eta && eta !== "Finished" ? ` · ${eta}` : "";
  const statusLabel =
    book.ebookFormat === "pdf"
      ? pdfNumPages > 0
        ? `Page ${pdfPage} / ${pdfNumPages} · ${progressPct}%${etaSuffix}`
        : "Loading PDF..."
      : `${progressPct}% read${etaSuffix}`;

  return (
    <div
      data-testid="reader-bottom-bar"
      data-kindle-chrome="true"
      className={`flex items-center justify-between gap-2 border-t border-[var(--hairline)] px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:gap-3 sm:px-4 ${
        activeKindleMode
          ? "absolute right-0 bottom-0 left-0 z-40 bg-[var(--sheet)]/95 shadow-[0_-4px_16px_rgba(0,0,0,0.08)] backdrop-blur-md"
          : "shrink-0 bg-[var(--sheet)]"
      }`}
    >
      <button
        type="button"
        onClick={onPrevPage}
        disabled={
          loading ||
          (book.ebookFormat === "pdf" && (pdfNumPages === 0 || pdfPage <= 1))
        }
        className="lbl box-btn h-11 min-w-[78px] px-3 sm:min-w-[92px] sm:px-4"
        aria-label="Previous page"
      >
        <CaretLeft size={15} weight="bold" />
        Prev
      </button>

      <div className="flex min-w-0 flex-1 flex-col items-center gap-1">
        <div className="mono truncate text-xs text-[var(--muted)]">
          {statusLabel}
        </div>
        <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[var(--surface)]">
          <div
            className="h-full w-full origin-left rounded-full bg-[var(--cobalt)] transition-transform duration-150 ease-[var(--ease-out)]"
            style={{
              transform: `scaleX(${Math.max(0, Math.min(100, progressPct)) / 100})`
            }}
          />
        </div>
      </div>

      <button
        type="button"
        onClick={onNextPage}
        disabled={
          loading ||
          (book.ebookFormat === "pdf" &&
            (pdfNumPages === 0 || pdfPage >= pdfNumPages))
        }
        className="lbl box-btn h-11 min-w-[78px] px-3 sm:min-w-[92px] sm:px-4"
        aria-label="Next page"
      >
        Next
        <CaretRight size={15} weight="bold" />
      </button>
    </div>
  );
}
