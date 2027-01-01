"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CaretLeft,
  CaretRight,
  Check,
  DownloadSimple,
  Moon,
  Quotes,
  ShareNetwork,
  Star,
  Sun,
  X
} from "@phosphor-icons/react";
import type {
  Book,
  JournalPage,
  LibrarySettings,
  ReaderAnnotation,
  ReadingSession
} from "@/types/library";
import {
  computeReadingWrapUp,
  getAvailableWrapUpPeriods,
  type WrapUpActivityBucket,
  type WrapUpBookStat,
  type WrapUpPeriod,
  type WrapUpSummary
} from "@/lib/wrap-up";
import {
  exportWrapUpSlidePngBlob,
  loadCoverImagesForWrapUp,
  type WrapUpSlideId
} from "@/lib/wrap-up-canvas";

export interface ReadingWrapUpModalProps {
  open: boolean;
  books: Book[];
  journalPages: JournalPage[];
  sessions: ReadingSession[];
  readerAnnotations?: ReaderAnnotation[];
  settings: LibrarySettings;
  onClose: () => void;
  onUpdateGoal: (goal: number) => Promise<void>;
  onOpenBook: (book: Book) => void;
}

type WrapUpMode = "overview" | "story";
type EditorialCardTheme = "paper" | "night";

const SLIDE_META: Array<{ id: WrapUpSlideId; label: string }> = [
  { id: "opening", label: "Almanac Cover" },
  { id: "persona", label: "Genres & Taste" },
  { id: "mosaic", label: "Cover Collage" },
  { id: "rhythm", label: "Reading Rhythm" },
  { id: "lines", label: "Commonplace" },
  { id: "poster", label: "Colophon Poster" }
];

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
];

function formatMonthKeyLabel(monthKey: string): string {
  const year = monthKey.slice(0, 4);
  const monthIdx = Math.max(0, Math.min(11, Number(monthKey.slice(5, 7)) - 1));
  return `${MONTH_NAMES[monthIdx]} ${year}`;
}

function getPeriodHeaderTitle(
  period: WrapUpPeriod,
  summary: WrapUpSummary
): string {
  if (period.kind === "year") return `${period.year} Year in Review`;
  if (period.kind === "month") return summary.periodLabel;
  return "All-Time Shelf";
}

function getPeriodFileSlug(period: WrapUpPeriod): string {
  if (period.kind === "year") return String(period.year);
  if (period.kind === "month") {
    return `${period.year}-${String(period.month).padStart(2, "0")}`;
  }
  return "all-time";
}

function formatCount(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString("en-US");
}

function resolveRhythmSeries(buckets: WrapUpActivityBucket[]) {
  const maxPages = Math.max(0, ...buckets.map((b) => b.pages));
  if (maxPages > 0) {
    return {
      unitLabel: "PAGES",
      readValue: (b: WrapUpActivityBucket) => b.pages,
      formatValue: (v: number) => `${formatCount(v)}p`
    };
  }
  const maxMinutes = Math.max(0, ...buckets.map((b) => b.minutes));
  if (maxMinutes > 0) {
    return {
      unitLabel: "MINUTES",
      readValue: (b: WrapUpActivityBucket) => b.minutes,
      formatValue: (v: number) => `${formatCount(v)}m`
    };
  }
  return {
    unitLabel: "BOOKS",
    readValue: (b: WrapUpActivityBucket) => b.booksFinished,
    formatValue: (v: number) => String(v)
  };
}

function CoverTile({
  book,
  size = "md",
  onClick
}: {
  book: WrapUpBookStat;
  size?: "sm" | "md";
  onClick?: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const showImg = Boolean(book.coverUrl && !imgFailed);
  const inner = (
    <div
      className="cloth-texture isolate relative aspect-[2/3] w-full overflow-hidden rounded-[3px] border border-black/10 shadow-[0_6px_14px_-6px_rgba(35,31,27,0.32)] transition-transform duration-200 group-hover:-translate-y-1"
      style={{
        backgroundColor: book.spineColor,
        color: book.spineTextColor
      }}
    >
      <div
        className={`pointer-events-none absolute border opacity-35 ${
          size === "sm" ? "inset-1" : "inset-2"
        }`}
        style={{ borderColor: book.spineTextColor }}
      />
      <div
        className={`relative z-10 flex h-full flex-col justify-between ${
          size === "sm" ? "p-2" : "p-3"
        }`}
      >
        <span className="lbl truncate text-[7.5px] opacity-75">
          {book.genre || "EDITION"}
        </span>
        <span
          className={`serif line-clamp-4 text-left leading-[1.1] ${
            size === "sm" ? "text-[11px]" : "text-[13px] sm:text-[14px]"
          }`}
        >
          {book.title}
        </span>
        <span className="lbl truncate text-[7.5px] opacity-80">
          {book.authors[0] || ""}
        </span>
      </div>
      {showImg && (
        <img
          src={book.coverUrl}
          alt={book.title}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="absolute inset-0 z-20 h-full w-full object-cover"
        />
      )}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 z-30 w-[6px]"
        style={{
          background:
            "linear-gradient(90deg, rgba(0,0,0,0.24) 0%, rgba(255,255,255,0.12) 45%, transparent 100%)"
        }}
      />
    </div>
  );

  if (!onClick) return inner;
  return (
    <button
      type="button"
      onClick={onClick}
      className="group block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cobalt)]"
    >
      {inner}
      <span className="serif mt-2 block truncate text-[13px] leading-snug text-[var(--ink)]">
        {book.title}
      </span>
      <span className="mono block truncate text-[10px] text-[var(--muted)]">
        {book.authors[0] || "Unknown"}
        {book.pages > 0 ? ` · ${formatCount(book.pages)}p` : ""}
      </span>
    </button>
  );
}

export function ReadingWrapUpModal({
  open,
  books,
  journalPages,
  sessions,
  readerAnnotations = [],
  settings,
  onClose,
  onUpdateGoal,
  onOpenBook
}: ReadingWrapUpModalProps) {
  const availablePeriods = useMemo(
    () =>
      getAvailableWrapUpPeriods({
        books,
        readingSessions: sessions,
        journalPages,
        readerAnnotations
      }),
    [books, sessions, journalPages, readerAnnotations]
  );

  const currentYear = new Date().getFullYear();
  const [period, setPeriod] = useState<WrapUpPeriod>({
    kind: "year",
    year: currentYear
  });
  const [mode, setMode] = useState<WrapUpMode>("overview");
  const [cardTheme, setCardTheme] = useState<EditorialCardTheme>(
    settings.theme === "night" ? "night" : "paper"
  );
  const [slideIndex, setSlideIndex] = useState(0);
  const [keptLineIndex, setKeptLineIndex] = useState(0);
  const [goalDraft, setGoalDraft] = useState(String(settings.yearlyGoal || 24));
  const [savingGoal, setSavingGoal] = useState(false);
  const [goalSavedPulse, setGoalSavedPulse] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setGoalDraft(String(settings.yearlyGoal || 24));
    setCardTheme(settings.theme === "night" ? "night" : "paper");
    setMode("overview");
    setSlideIndex(0);
    setKeptLineIndex(0);
    setExportError(null);
  }, [open, settings.yearlyGoal, settings.theme]);

  const summary = useMemo(
    () =>
      computeReadingWrapUp({
        books,
        readingSessions: sessions,
        journalPages,
        readerAnnotations,
        yearlyGoal: settings.yearlyGoal,
        period
      }),
    [books, sessions, journalPages, readerAnnotations, settings.yearlyGoal, period]
  );

  const bookById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const activeSlide = SLIDE_META[slideIndex]?.id ?? "opening";
  const safeKeptLine =
    summary.keptLines.length > 0
      ? summary.keptLines[keptLineIndex % summary.keptLines.length]
      : null;

  const rhythmSeries = useMemo(
    () => resolveRhythmSeries(summary.activityBuckets),
    [summary.activityBuckets]
  );
  const rhythmMax = useMemo(
    () =>
      Math.max(
        1,
        ...summary.activityBuckets.map((b) => rhythmSeries.readValue(b))
      ),
    [summary.activityBuckets, rhythmSeries]
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (mode !== "story") return;
      if (e.key === "ArrowRight") {
        setSlideIndex((i) => Math.min(SLIDE_META.length - 1, i + 1));
      } else if (e.key === "ArrowLeft") {
        setSlideIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, mode, onClose]);

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Math.max(1, Math.min(500, Math.round(Number(goalDraft))));
    if (!Number.isFinite(parsed)) return;
    setSavingGoal(true);
    try {
      await onUpdateGoal(parsed);
      setGoalSavedPulse(true);
      window.setTimeout(() => setGoalSavedPulse(false), 1800);
    } finally {
      setSavingGoal(false);
    }
  };

  const handleExportPng = useCallback(
    async (share = false) => {
      setExporting(true);
      setExportError(null);
      try {
        const coverImages = await loadCoverImagesForWrapUp(summary.mosaicBooks);
        const blob = await exportWrapUpSlidePngBlob({
          summary,
          slide: activeSlide,
          theme: cardTheme,
          keptLineIndex,
          coverImages
        });
        const filename = `endpaper-almanac-${getPeriodFileSlug(period)}-${activeSlide}.png`;

        if (
          share &&
          typeof navigator !== "undefined" &&
          typeof navigator.share === "function"
        ) {
          const file = new File([blob], filename, { type: "image/png" });
          const nav = navigator as Navigator & {
            canShare?: (data: ShareData) => boolean;
          };
          if (!nav.canShare || nav.canShare({ files: [file] })) {
            await navigator.share({
              title: `Endpaper · ${getPeriodHeaderTitle(period, summary)}`,
              files: [file]
            });
            return;
          }
        }

        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (err) {
        setExportError(
          err instanceof Error ? err.message : "Could not export PNG."
        );
      } finally {
        setExporting(false);
      }
    },
    [summary, activeSlide, cardTheme, keptLineIndex, period]
  );

  const openBookFromStat = (stat: WrapUpBookStat) => {
    const full = bookById.get(stat.id);
    if (!full) return;
    onClose();
    onOpenBook(full);
  };

  if (!open) return null;

  const canShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";
  const periodTitle = getPeriodHeaderTitle(period, summary);

  return (
    <div
      data-modal="true"
      data-testid="wrap-up-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wrap-up-modal-heading"
      className="motion-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-2 backdrop-blur-xs sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="motion-sheet flex h-[min(92dvh,880px)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--rule)] bg-[var(--paper)] shadow-[var(--shadow-card)]">
        {/* Editorial Masthead Bar */}
        <header className="shrink-0 border-b border-[var(--rule)] bg-[var(--sheet)] px-4 py-3 sm:px-7 sm:py-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="lbl text-[10px] tracking-[0.14em] text-[var(--cobalt)]">
                ENDPAPER · READING ALMANAC
              </span>
              <h2
                id="wrap-up-modal-heading"
                className="serif truncate text-xl font-normal tracking-[-0.015em] text-[var(--ink)] sm:text-2xl"
              >
                {periodTitle}
              </h2>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close reading wrap-up"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--paper)] text-[var(--muted)] transition-colors hover:border-[var(--rule)] hover:text-[var(--ink)]"
            >
              <X size={16} weight="bold" />
            </button>
          </div>

          {/* Calm single-row controls: Period + Mode + Theme (when in Print Cards) */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Wrap-up period type"
                className="inline-flex rounded-full border border-[var(--hairline)] bg-[var(--paper)] p-0.5"
              >
                {(
                  [
                    { kind: "year", label: "Year" },
                    { kind: "month", label: "Month" },
                    { kind: "all", label: "All Time" }
                  ] as const
                ).map((opt) => {
                  const active = period.kind === opt.kind;
                  return (
                    <button
                      key={opt.kind}
                      type="button"
                      onClick={() => {
                        if (opt.kind === "year") {
                          setPeriod({
                            kind: "year",
                            year: availablePeriods.years[0] ?? currentYear
                          });
                        } else if (opt.kind === "month") {
                          const latest =
                            availablePeriods.months[0] ||
                            `${currentYear}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
                          setPeriod({
                            kind: "month",
                            year: Number(latest.slice(0, 4)),
                            month: Number(latest.slice(5, 7))
                          });
                        } else {
                          setPeriod({ kind: "all" });
                        }
                      }}
                      className={`lbl h-7 rounded-full px-3 text-[10.5px] transition-colors ${
                        active
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {period.kind === "year" && availablePeriods.years.length > 1 && (
                <select
                  aria-label="Select wrap-up year"
                  value={period.year}
                  onChange={(e) =>
                    setPeriod({ kind: "year", year: Number(e.target.value) })
                  }
                  className="mono h-8 rounded-full border border-[var(--hairline)] bg-[var(--paper)] px-3 text-xs text-[var(--ink)]"
                >
                  {availablePeriods.years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              )}

              {period.kind === "month" && availablePeriods.months.length > 0 && (
                <select
                  aria-label="Select wrap-up month"
                  value={`${period.year}-${String(period.month).padStart(2, "0")}`}
                  onChange={(e) => {
                    const v = e.target.value;
                    setPeriod({
                      kind: "month",
                      year: Number(v.slice(0, 4)),
                      month: Number(v.slice(5, 7))
                    });
                  }}
                  className="mono h-8 rounded-full border border-[var(--hairline)] bg-[var(--paper)] px-3 text-xs text-[var(--ink)]"
                >
                  {availablePeriods.months.map((mk) => (
                    <option key={mk} value={mk}>
                      {formatMonthKeyLabel(mk)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div
                role="tablist"
                aria-label="Wrap-up layout mode"
                className="inline-flex rounded-full border border-[var(--hairline)] bg-[var(--paper)] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "overview"}
                  data-testid="wrap-up-mode-overview"
                  onClick={() => setMode("overview")}
                  className={`lbl h-7 rounded-full px-3 text-[10.5px] transition-colors ${
                    mode === "overview"
                      ? "bg-[var(--ink)] text-[var(--sheet)]"
                      : "text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  Almanac
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "story"}
                  data-testid="wrap-up-mode-story"
                  onClick={() => setMode("story")}
                  className={`lbl h-7 rounded-full px-3 text-[10.5px] transition-colors ${
                    mode === "story"
                      ? "bg-[var(--ink)] text-[var(--sheet)]"
                      : "text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  Print Cards
                </button>
              </div>

              {mode === "story" && (
                <button
                  type="button"
                  data-testid="wrap-up-theme-toggle"
                  aria-label={`Switch print card theme (current: ${cardTheme === "paper" ? "Paper" : "Night"})`}
                  onClick={() =>
                    setCardTheme((t) => (t === "paper" ? "night" : "paper"))
                  }
                  className="lbl inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[var(--paper)] px-3 text-[10.5px] text-[var(--ink)] hover:border-[var(--rule)]"
                >
                  {cardTheme === "paper" ? (
                    <Sun size={13} />
                  ) : (
                    <Moon size={13} />
                  )}
                  <span>{cardTheme === "paper" ? "Paper" : "Night"}</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Main Content */}
        {mode === "overview" ? (
          <div
            data-testid="wrap-up-overview"
            className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-7 sm:py-7"
          >
            {/* 1. Editorial Colophon Metrics Row */}
            <section className="rounded-2xl border border-[var(--rule)] bg-[var(--sheet)]">
              <div className="grid grid-cols-2 divide-x divide-y divide-[var(--hairline)] sm:grid-cols-4 sm:divide-y-0">
                <div className="p-4 sm:p-5">
                  <span className="lbl block text-[9.5px] text-[var(--muted)]">
                    {summary.isEarlyReader
                      ? "IN PROGRESS"
                      : "BOOKS FINISHED"}
                  </span>
                  <div className="serif mt-1.5 text-3xl font-normal tracking-[-0.02em] text-[var(--ink)] sm:text-4xl">
                    {summary.isEarlyReader
                      ? summary.booksInProgress
                      : summary.booksFinished}
                  </div>
                  <span className="mono mt-1 block text-[10.5px] text-[var(--muted)]">
                    {summary.booksInProgress > 0 && !summary.isEarlyReader
                      ? `+${summary.booksInProgress} reading`
                      : summary.periodSubLabel}
                  </span>
                </div>

                <div className="p-4 sm:p-5">
                  <span className="lbl block text-[9.5px] text-[var(--muted)]">
                    PAGES TURNED
                  </span>
                  <div className="serif mt-1.5 text-3xl font-normal tracking-[-0.02em] text-[var(--ink)] sm:text-4xl">
                    {formatCount(summary.totalPagesRead)}
                  </div>
                  <span className="mono mt-1 block text-[10.5px] text-[var(--muted)]">
                    {summary.pagesPerHour
                      ? `${summary.pagesPerHour} p / hr`
                      : "logged pages"}
                  </span>
                </div>

                <div className="p-4 sm:p-5">
                  <span className="lbl block text-[9.5px] text-[var(--muted)]">
                    TIME READING
                  </span>
                  <div className="serif mt-1.5 text-3xl font-normal tracking-[-0.02em] text-[var(--ink)] sm:text-4xl">
                    {summary.totalHoursFormatted}
                  </div>
                  <span className="mono mt-1 block text-[10.5px] text-[var(--muted)]">
                    {summary.activeDaysCount}{" "}
                    {summary.activeDaysCount === 1 ? "active day" : "active days"}
                  </span>
                </div>

                <div className="p-4 sm:p-5">
                  <span className="lbl block text-[9.5px] text-[var(--muted)]">
                    LONGEST STREAK
                  </span>
                  <div className="serif mt-1.5 text-3xl font-normal tracking-[-0.02em] text-[var(--ink)] sm:text-4xl">
                    {summary.longestStreakDays}
                    <span className="ml-1 text-lg text-[var(--muted)]">d</span>
                  </div>
                  <span className="mono mt-1 block text-[10.5px] text-[var(--muted)]">
                    {summary.totalHighlightsCount + summary.totalNotesCount > 0
                      ? `${summary.totalHighlightsCount} highlights`
                      : "quiet cadence"}
                  </span>
                </div>
              </div>

              {/* Inline Yearly Reading Goal Ledger */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--hairline)] px-4 py-3.5 sm:px-5">
                <div className="min-w-[200px] flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="lbl text-[10px] text-[var(--muted)]">
                      YEARLY READING GOAL
                    </span>
                    <span className="mono text-xs text-[var(--ink)]">
                      {summary.booksFinished} of {summary.yearlyGoal} books (
                      {summary.goalPct}%)
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface)]">
                    <div
                      className="h-full rounded-full bg-[var(--cobalt)] transition-all duration-300"
                      style={{ width: `${Math.min(100, summary.goalPct)}%` }}
                    />
                  </div>
                </div>

                <form
                  onSubmit={(e) => void handleSaveGoal(e)}
                  className="flex shrink-0 items-center gap-2"
                >
                  <label
                    htmlFor="almanac-goal-input"
                    className="lbl text-[10px] text-[var(--muted)]"
                  >
                    Target
                  </label>
                  <input
                    id="almanac-goal-input"
                    data-testid="wrap-up-goal-input"
                    type="number"
                    min={1}
                    max={500}
                    value={goalDraft}
                    onChange={(e) => setGoalDraft(e.target.value)}
                    className="mono h-8 w-16 rounded-lg border border-[var(--rule)] bg-[var(--paper)] px-2 text-center text-xs text-[var(--ink)]"
                  />
                  <button
                    type="submit"
                    disabled={savingGoal}
                    className="lbl box-btn h-8 px-3 text-[10.5px]"
                  >
                    {goalSavedPulse ? (
                      <>
                        <Check size={12} weight="bold" />
                        Saved
                      </>
                    ) : savingGoal ? (
                      "Saving..."
                    ) : (
                      "Save Goal"
                    )}
                  </button>
                </form>
              </div>
            </section>

            {/* 2. Shelf Cover Collage (Literal.club / StoryGraph inspired) */}
            <section className="mt-7">
              <div className="flex items-baseline justify-between gap-2 border-b border-[var(--rule)] pb-2">
                <div>
                  <span className="lbl text-[10px] text-[var(--muted)]">
                    VOLUME INDEX
                  </span>
                  <h3 className="serif text-xl font-normal text-[var(--ink)]">
                    Books on the Table
                  </h3>
                </div>
                <span className="mono text-xs text-[var(--muted)]">
                  {summary.mosaicBooks.length}{" "}
                  {summary.mosaicBooks.length === 1 ? "volume" : "volumes"}
                </span>
              </div>

              {summary.mosaicBooks.length === 0 ? (
                <div className="mt-4 rounded-2xl border border-dashed border-[var(--rule)] bg-[var(--sheet)]/70 p-8 text-center">
                  <p className="serif text-base text-[var(--ink)]">
                    No finished or active books recorded in this period yet.
                  </p>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    Mark a book as Reading or Finished, or switch to All Time to
                    view your full library ledger.
                  </p>
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4 md:grid-cols-5">
                  {summary.mosaicBooks.slice(0, 15).map((book) => (
                    <CoverTile
                      key={book.id}
                      book={book}
                      onClick={() => openBookFromStat(book)}
                    />
                  ))}
                </div>
              )}

              {/* Standout Volumes strip */}
              {(summary.favoriteBook ||
                summary.longestBook ||
                summary.shortestBook) && (
                <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {[
                    summary.favoriteBook && {
                      label: "STANDOUT FAVORITE",
                      book: summary.favoriteBook,
                      meta: summary.favoriteBook.rating
                        ? `${summary.favoriteBook.rating} / 5`
                        : "Starred"
                    },
                    summary.longestBook && {
                      label: "LONGEST VOLUME",
                      book: summary.longestBook,
                      meta: `${formatCount(summary.longestBook.pages)} pages`
                    },
                    summary.shortestBook &&
                      summary.shortestBook.id !== summary.longestBook?.id && {
                        label: "SHORTEST VOLUME",
                        book: summary.shortestBook,
                        meta: `${formatCount(summary.shortestBook.pages)} pages`
                      }
                  ]
                    .filter(
                      (
                        item
                      ): item is {
                        label: string;
                        book: WrapUpBookStat;
                        meta: string;
                      } => Boolean(item)
                    )
                    .map(({ label, book, meta }) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => openBookFromStat(book)}
                        className="group flex items-center gap-3.5 rounded-xl border border-[var(--hairline)] bg-[var(--sheet)] p-3 text-left transition-colors hover:border-[var(--rule)]"
                      >
                        <div className="w-11 shrink-0">
                          <CoverTile book={book} size="sm" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <span className="lbl block text-[9px] text-[var(--cobalt)]">
                            {label}
                          </span>
                          <span className="serif mt-0.5 block truncate text-sm text-[var(--ink)]">
                            {book.title}
                          </span>
                          <span className="mono mt-0.5 flex items-center gap-1 text-[10.5px] text-[var(--muted)]">
                            {label === "STANDOUT FAVORITE" && (
                              <Star
                                size={10}
                                weight="fill"
                                className="text-[var(--cobalt)]"
                              />
                            )}
                            {meta}
                          </span>
                        </div>
                        <ArrowRight
                          size={13}
                          className="shrink-0 text-[var(--muted)] opacity-0 transition-opacity group-hover:opacity-100"
                        />
                      </button>
                    ))}
                </div>
              )}
            </section>

            {/* 3. Genre Ledger + Reading Rhythm (2-column print spread) */}
            <section className="mt-7 grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Genre Ledger */}
              <div className="rounded-2xl border border-[var(--rule)] bg-[var(--sheet)] p-5">
                <div className="flex items-baseline justify-between gap-2 border-b border-[var(--hairline)] pb-2.5">
                  <div>
                    <span className="lbl text-[9.5px] text-[var(--muted)]">
                      CURATED GENRES
                    </span>
                    <h3 className="serif text-lg font-normal text-[var(--ink)]">
                      {summary.persona.title}
                    </h3>
                  </div>
                  <span className="mono text-[11px] text-[var(--muted)]">
                    {summary.topGenres.length} genres
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">
                  {summary.persona.tagline}
                </p>

                {summary.topGenres.length === 0 ? (
                  <p className="mt-4 text-xs text-[var(--muted)]">
                    Genre breakdown appears once books are logged in this
                    period.
                  </p>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {summary.topGenres.slice(0, 6).map((g, idx) => (
                      <li key={g.genre}>
                        <div className="flex items-baseline justify-between gap-2 text-xs">
                          <span className="font-medium text-[var(--ink)]">
                            {g.genre}
                          </span>
                          <span className="mono text-[11px] text-[var(--muted)]">
                            {g.count} · {g.percentage}%
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface)]">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(6, g.percentage)}%`,
                              backgroundColor:
                                idx === 0
                                  ? "var(--cobalt)"
                                  : "var(--ink)",
                              opacity: idx === 0 ? 1 : Math.max(0.28, 0.72 - idx * 0.12)
                            }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Reading Rhythm Chart */}
              <div className="flex flex-col justify-between rounded-2xl border border-[var(--rule)] bg-[var(--sheet)] p-5">
                <div className="flex items-baseline justify-between gap-2 border-b border-[var(--hairline)] pb-2.5">
                  <div>
                    <span className="lbl text-[9.5px] text-[var(--muted)]">
                      READING CADENCE ({rhythmSeries.unitLabel})
                    </span>
                    <h3 className="serif text-lg font-normal text-[var(--ink)]">
                      {summary.peakBucket
                        ? `Peak in ${summary.peakBucket.label}`
                        : "Reading Rhythm"}
                    </h3>
                  </div>
                  {summary.peakBucket && (
                    <span className="mono text-xs text-[var(--cobalt)]">
                      {rhythmSeries.formatValue(
                        rhythmSeries.readValue(summary.peakBucket)
                      )}
                    </span>
                  )}
                </div>

                {summary.activityBuckets.length === 0 ? (
                  <p className="my-8 text-center text-xs text-[var(--muted)]">
                    Log reading sessions or finish books to plot your cadence.
                  </p>
                ) : (
                  <div className="mt-5 flex h-40 items-end gap-1.5 sm:gap-2">
                    {summary.activityBuckets.map((bucket) => {
                      const val = rhythmSeries.readValue(bucket);
                      const pct =
                        val > 0 ? Math.max(10, Math.round((val / rhythmMax) * 100)) : 4;
                      const isPeak = summary.peakBucket?.key === bucket.key && val > 0;
                      return (
                        <div
                          key={bucket.key}
                          className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
                          title={`${bucket.label}: ${rhythmSeries.formatValue(val)}`}
                        >
                          <div className="flex w-full flex-1 items-end">
                            <div
                              className="w-full rounded-t-[3px] transition-all duration-300"
                              style={{
                                height: `${pct}%`,
                                backgroundColor: isPeak
                                  ? "var(--cobalt)"
                                  : val > 0
                                    ? "var(--ink)"
                                    : "var(--hairline)",
                                opacity: isPeak ? 1 : val > 0 ? 0.45 : 0.7
                              }}
                            />
                          </div>
                          <span className="mono truncate text-[9.5px] text-[var(--muted)]">
                            {bucket.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] pt-3 text-[11px] text-[var(--muted)]">
                  <span className="mono">
                    Avg {summary.avgMinutesPerActiveDay}m / active day
                  </span>
                  <span className="mono">
                    {summary.pagesPerHour
                      ? `${summary.pagesPerHour} pages / hour`
                      : `${summary.activeDaysCount} reading days`}
                  </span>
                </div>
              </div>
            </section>

            {/* 4. Commonplace Book ("Lines You Kept") */}
            <section className="mt-7 rounded-2xl border border-[var(--rule)] bg-[var(--sheet)] p-5 sm:p-6">
              <div className="flex items-baseline justify-between gap-2 border-b border-[var(--hairline)] pb-2.5">
                <div>
                  <span className="lbl text-[9.5px] text-[var(--muted)]">
                    COMMONPLACE EXCERPTS
                  </span>
                  <h3 className="serif text-lg font-normal text-[var(--ink)]">
                    Lines You Kept
                  </h3>
                </div>
                <span className="mono text-[11px] text-[var(--muted)]">
                  {summary.keptLines.length}{" "}
                  {summary.keptLines.length === 1 ? "line" : "lines"}
                </span>
              </div>

              {summary.keptLines.length === 0 ? (
                <p className="mt-4 text-xs text-[var(--muted)]">
                  Highlight a passage in the reader or save a quote in a book
                  journal to collect lines here.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-[var(--hairline)]">
                  {summary.keptLines.slice(0, 5).map((line) => (
                    <blockquote
                      key={line.id}
                      className="py-3.5 first:pt-1 last:pb-0"
                    >
                      <div className="flex gap-3">
                        <Quotes
                          size={16}
                          weight="fill"
                          className="mt-1 shrink-0 text-[var(--cobalt)]/70"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="serif text-[16px] leading-relaxed italic text-[var(--ink)]">
                            &ldquo;{line.text}&rdquo;
                          </p>
                          {line.notePreview && (
                            <p className="mt-1.5 text-xs text-[var(--muted)]">
                              Note: {line.notePreview}
                            </p>
                          )}
                          <footer className="mono mt-2 text-[10.5px] text-[var(--muted)]">
                            — {line.bookTitle}
                            {line.bookAuthors[0]
                              ? `, ${line.bookAuthors[0]}`
                              : ""}
                            {line.location ? ` · ${line.location}` : ""}
                          </footer>
                        </div>
                      </div>
                    </blockquote>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : (
          /* Print Cards Mode: calm Ex Libris 9:16 editorial export cards (zero confetti, zero neon) */
          <div className="flex min-h-0 flex-1 flex-col items-center justify-between gap-3 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
            {/* Step indicator pills */}
            <div
              role="tablist"
              aria-label="Print cards"
              className="flex flex-wrap items-center justify-center gap-1.5"
            >
              {SLIDE_META.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === slideIndex}
                  onClick={() => setSlideIndex(idx)}
                  className={`lbl h-7 rounded-full border px-3 text-[10px] transition-colors ${
                    idx === slideIndex
                      ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--sheet)]"
                      : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  {idx + 1}. {item.label}
                </button>
              ))}
            </div>

            {/* 9:16 Editorial Print Card Preview */}
            <div className="flex w-full items-center justify-center gap-3">
              <button
                type="button"
                data-testid="wrap-up-prev-slide"
                aria-label="Previous card"
                disabled={slideIndex === 0}
                onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--rule)] bg-[var(--sheet)] text-[var(--ink)] transition-colors hover:bg-[var(--surface)] disabled:opacity-35"
              >
                <CaretLeft size={16} weight="bold" />
              </button>

              <article
                data-theme={cardTheme}
                data-testid={`wrap-up-slide-${activeSlide}`}
                className="relative flex aspect-[9/16] h-[min(54dvh,480px)] max-w-[82vw] flex-col justify-between overflow-hidden rounded-[18px] border border-[var(--rule)] bg-[var(--paper)] p-5 text-[var(--ink)] shadow-[var(--shadow-card)] sm:p-5"
              >
                {/* Archival inner hairline border */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-3 rounded-[10px] border border-[var(--rule)]/70"
                />

                <div className="relative z-10 flex items-center justify-between border-b border-[var(--hairline)] pb-2.5">
                  <span className="lbl text-[9px] tracking-[0.16em] text-[var(--cobalt)]">
                    ENDPAPER · ALMANAC
                  </span>
                  <span className="mono text-[10px] text-[var(--muted)]">
                    {summary.periodLabel}
                  </span>
                </div>

                <div className="relative z-10 flex min-h-0 flex-1 flex-col justify-center py-4">
                  {activeSlide === "opening" && (
                    <div className="space-y-4">
                      <span className="lbl block text-[9.5px] text-[var(--muted)]">
                        {summary.periodSubLabel.toUpperCase()}
                      </span>
                      <div>
                        <div className="serif text-6xl leading-none font-normal tracking-[-0.03em]">
                          {summary.isEarlyReader
                            ? summary.booksInProgress
                            : summary.booksFinished}
                        </div>
                        <div className="lbl mt-2 text-[10px] text-[var(--cobalt)]">
                          {summary.isEarlyReader
                            ? "BOOKS IN PROGRESS"
                            : summary.booksFinished === 1
                              ? "BOOK FINISHED"
                              : "BOOKS FINISHED"}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3 border-t border-[var(--hairline)] pt-4">
                        <div>
                          <span className="lbl block text-[8.5px] text-[var(--muted)]">
                            PAGES TURNED
                          </span>
                          <span className="serif text-2xl">
                            {formatCount(summary.totalPagesRead)}
                          </span>
                        </div>
                        <div>
                          <span className="lbl block text-[8.5px] text-[var(--muted)]">
                            TIME READ
                          </span>
                          <span className="serif text-2xl">
                            {summary.totalHoursFormatted}
                          </span>
                        </div>
                      </div>
                      {summary.yearlyGoal > 0 && (
                        <div className="border-t border-[var(--hairline)] pt-3">
                          <div className="flex justify-between text-[10px]">
                            <span className="lbl text-[var(--muted)]">
                              YEARLY GOAL
                            </span>
                            <span className="mono">
                              {summary.booksFinished}/{summary.yearlyGoal} (
                              {summary.goalPct}%)
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface)]">
                            <div
                              className="h-full rounded-full bg-[var(--cobalt)]"
                              style={{
                                width: `${Math.min(100, summary.goalPct)}%`
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {activeSlide === "persona" && (
                    <div className="space-y-4">
                      <span className="lbl block text-[9.5px] text-[var(--cobalt)]">
                        READING PROFILE
                      </span>
                      <h3 className="serif text-3xl leading-tight font-normal">
                        {summary.persona.title}
                      </h3>
                      <p className="text-xs leading-relaxed text-[var(--muted)]">
                        {summary.persona.tagline}
                      </p>
                      <div className="space-y-2.5 border-t border-[var(--hairline)] pt-3.5">
                        <span className="lbl block text-[9px] text-[var(--muted)]">
                          TOP GENRES
                        </span>
                        {summary.topGenres.slice(0, 4).map((g, idx) => (
                          <div key={g.genre}>
                            <div className="flex justify-between text-[11px]">
                              <span>{g.genre}</span>
                              <span className="mono text-[var(--muted)]">
                                {g.percentage}%
                              </span>
                            </div>
                            <div className="mt-1 h-1 w-full rounded-full bg-[var(--surface)]">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(8, g.percentage)}%`,
                                  backgroundColor:
                                    idx === 0 ? "var(--cobalt)" : "var(--ink)",
                                  opacity: idx === 0 ? 1 : 0.45
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeSlide === "mosaic" && (
                    <div className="space-y-3">
                      <span className="lbl block text-[9.5px] text-[var(--cobalt)]">
                        THE BOOKSHELF COLLAGE
                      </span>
                      <div className="grid grid-cols-3 gap-2">
                        {summary.mosaicBooks.slice(0, 6).map((book) => (
                          <CoverTile key={book.id} book={book} size="sm" />
                        ))}
                      </div>
                      {summary.favoriteBook && (
                        <div className="border-t border-[var(--hairline)] pt-2.5">
                          <span className="lbl block text-[8.5px] text-[var(--muted)]">
                            STANDOUT VOLUME
                          </span>
                          <span className="serif block truncate text-sm">
                            {summary.favoriteBook.title}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {activeSlide === "rhythm" && (
                    <div className="space-y-4">
                      <span className="lbl block text-[9.5px] text-[var(--cobalt)]">
                        READING RHYTHM
                      </span>
                      <div className="flex h-36 items-end gap-1">
                        {summary.activityBuckets.map((bucket) => {
                          const val = rhythmSeries.readValue(bucket);
                          const pct =
                            val > 0
                              ? Math.max(10, Math.round((val / rhythmMax) * 100))
                              : 5;
                          const isPeak =
                            summary.peakBucket?.key === bucket.key && val > 0;
                          return (
                            <div
                              key={bucket.key}
                              className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                            >
                              <div className="flex w-full flex-1 items-end">
                                <div
                                  className="w-full rounded-t-[2px]"
                                  style={{
                                    height: `${pct}%`,
                                    backgroundColor: isPeak
                                      ? "var(--cobalt)"
                                      : val > 0
                                        ? "var(--ink)"
                                        : "var(--hairline)",
                                    opacity: isPeak ? 1 : val > 0 ? 0.5 : 0.7
                                  }}
                                />
                              </div>
                              <span className="mono text-[7.5px] text-[var(--muted)]">
                                {bucket.label.slice(0, 1)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <div className="grid grid-cols-2 gap-3 border-t border-[var(--hairline)] pt-3">
                        <div>
                          <span className="lbl block text-[8.5px] text-[var(--muted)]">
                            STREAK
                          </span>
                          <span className="serif text-xl">
                            {summary.longestStreakDays} days
                          </span>
                        </div>
                        <div>
                          <span className="lbl block text-[8.5px] text-[var(--muted)]">
                            PACE
                          </span>
                          <span className="serif text-xl">
                            {summary.pagesPerHour
                              ? `${summary.pagesPerHour} p/h`
                              : `${summary.avgMinutesPerActiveDay}m/d`}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {activeSlide === "lines" && (
                    <div className="space-y-4">
                      <span className="lbl block text-[9.5px] text-[var(--cobalt)]">
                        LINES YOU KEPT
                      </span>
                      {safeKeptLine ? (
                        <>
                          <blockquote className="border-l-2 border-[var(--cobalt)] pl-3.5">
                            <p className="serif line-clamp-6 text-lg leading-relaxed italic">
                              &ldquo;{safeKeptLine.text}&rdquo;
                            </p>
                          </blockquote>
                          <div className="mono text-[10px] text-[var(--muted)]">
                            — {safeKeptLine.bookTitle}
                            {safeKeptLine.location
                              ? ` · ${safeKeptLine.location}`
                              : ""}
                          </div>
                          {summary.keptLines.length > 1 && (
                            <button
                              type="button"
                              data-testid="wrap-up-cycle-line"
                              onClick={() =>
                                setKeptLineIndex(
                                  (i) => (i + 1) % summary.keptLines.length
                                )
                              }
                              className="lbl box-btn h-7 px-3 text-[10px]"
                            >
                              Next line (
                              {(keptLineIndex % summary.keptLines.length) + 1}/
                              {summary.keptLines.length})
                            </button>
                          )}
                        </>
                      ) : (
                        <p className="serif text-sm text-[var(--muted)]">
                          No highlights or quotes saved in this period yet.
                        </p>
                      )}
                    </div>
                  )}

                  {activeSlide === "poster" && (
                    <div className="space-y-3.5">
                      <span className="lbl block text-[9.5px] text-[var(--cobalt)]">
                        COLOPHON POSTER
                      </span>
                      <h3 className="serif text-2xl leading-tight font-normal">
                        {periodTitle}
                      </h3>
                      <div className="grid grid-cols-3 gap-2 border-y border-[var(--hairline)] py-3 text-center">
                        <div>
                          <span className="serif block text-2xl">
                            {summary.booksFinished}
                          </span>
                          <span className="lbl text-[8px] text-[var(--muted)]">
                            BOOKS
                          </span>
                        </div>
                        <div>
                          <span className="serif block text-2xl">
                            {formatCount(summary.totalPagesRead)}
                          </span>
                          <span className="lbl text-[8px] text-[var(--muted)]">
                            PAGES
                          </span>
                        </div>
                        <div>
                          <span className="serif block text-2xl">
                            {summary.totalHoursFormatted}
                          </span>
                          <span className="lbl text-[8px] text-[var(--muted)]">
                            HOURS
                          </span>
                        </div>
                      </div>
                      <div className="space-y-1.5 text-xs">
                        <div className="flex justify-between gap-2">
                          <span className="lbl text-[9px] text-[var(--muted)]">
                            TOP GENRE
                          </span>
                          <span className="truncate font-medium">
                            {summary.topGenres[0]?.genre || "Eclectic"}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="lbl text-[9px] text-[var(--muted)]">
                            PROFILE
                          </span>
                          <span className="truncate font-medium">
                            {summary.persona.title}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="relative z-10 flex items-center justify-between border-t border-[var(--hairline)] pt-2 text-[9px] text-[var(--muted)]">
                  <span className="mono">EX LIBRIS · ENDPAPER</span>
                  <span className="mono">
                    {String(slideIndex + 1).padStart(2, "0")} / 06
                  </span>
                </div>
              </article>

              <button
                type="button"
                data-testid="wrap-up-next-slide"
                aria-label="Next card"
                disabled={slideIndex === SLIDE_META.length - 1}
                onClick={() =>
                  setSlideIndex((i) => Math.min(SLIDE_META.length - 1, i + 1))
                }
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--rule)] bg-[var(--sheet)] text-[var(--ink)] transition-colors hover:bg-[var(--surface)] disabled:opacity-35"
              >
                <CaretRight size={16} weight="bold" />
              </button>
            </div>

            {/* Export bar */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                data-testid="wrap-up-export-png"
                disabled={exporting}
                onClick={() => void handleExportPng(false)}
                className="lbl box-btn box-btn-solid h-9 px-4 text-[11px]"
              >
                <DownloadSimple size={14} weight="bold" />
                {exporting ? "Rendering..." : "Save PNG (1080×1920)"}
              </button>
              {canShare && (
                <button
                  type="button"
                  data-testid="wrap-up-share-png"
                  disabled={exporting}
                  onClick={() => void handleExportPng(true)}
                  className="lbl box-btn h-9 px-3.5 text-[11px]"
                >
                  <ShareNetwork size={14} />
                  Share
                </button>
              )}
              {exportError && (
                <span role="alert" className="text-xs text-[var(--danger)]">
                  {exportError}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
