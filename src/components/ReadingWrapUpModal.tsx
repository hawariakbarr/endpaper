"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type TouchEvent
} from "react";
import {
  ArrowsClockwise,
  CaretLeft,
  CaretRight,
  Check,
  DownloadSimple,
  Moon,
  ShareNetwork,
  Sparkle,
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
  getWrapUpPalette,
  loadCoverImagesForWrapUp,
  type WrapUpCardTheme,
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

type WrapUpMode = "story" | "overview";

const SLIDE_META: Array<{ id: WrapUpSlideId; label: string }> = [
  { id: "opening", label: "Opening" },
  { id: "persona", label: "Persona & Genres" },
  { id: "mosaic", label: "Bookshelf Mosaic" },
  { id: "rhythm", label: "Rhythm & Peak" },
  { id: "lines", label: "Lines You Kept" },
  { id: "poster", label: "Summary Poster" }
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

function getPeriodHeaderTitle(period: WrapUpPeriod, summary: WrapUpSummary): string {
  if (period.kind === "year") {
    return `${period.year} Year in Review`;
  }
  if (period.kind === "month") {
    return summary.periodLabel;
  }
  return "All-Time Shelf";
}

function getPeriodFileSlug(period: WrapUpPeriod): string {
  if (period.kind === "year") return String(period.year);
  if (period.kind === "month") {
    return `${period.year}-${String(period.month).padStart(2, "0")}`;
  }
  return "all-time";
}

function isLightColor(hex: string): boolean {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
}

function formatCount(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString("en-US");
}

function resolveRhythmSeries(buckets: WrapUpActivityBucket[]) {
  const maxPages = Math.max(0, ...buckets.map((b) => b.pages));
  if (maxPages > 0) {
    return {
      unitLabel: "PAGES READ",
      readValue: (b: WrapUpActivityBucket) => b.pages,
      formatValue: (v: number) => `${formatCount(v)}p`
    };
  }
  const maxMinutes = Math.max(0, ...buckets.map((b) => b.minutes));
  if (maxMinutes > 0) {
    return {
      unitLabel: "MINUTES READ",
      readValue: (b: WrapUpActivityBucket) => b.minutes,
      formatValue: (v: number) => `${formatCount(v)}m`
    };
  }
  return {
    unitLabel: "BOOKS FINISHED",
    readValue: (b: WrapUpActivityBucket) => b.booksFinished,
    formatValue: (v: number) => String(v)
  };
}

function WrapUpBookThumb({
  book,
  onClick,
  compact = false,
  className = ""
}: {
  book: WrapUpBookStat;
  onClick?: () => void;
  compact?: boolean;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [book.coverUrl]);

  const showImg = Boolean(book.coverUrl && !imgFailed);
  const lightCloth = isLightColor(book.spineColor || "#2B4C7E");
  const textColor = lightCloth ? "#231F1B" : book.spineTextColor || "#FAF8F3";

  const body = (
    <div
      className={`relative aspect-[2/3] w-full overflow-hidden rounded-[6px] shadow-[0_6px_16px_rgba(24,18,12,0.18)] transition-transform duration-200 ${
        onClick ? "group-hover:-translate-y-0.5" : ""
      } ${className}`}
      style={{
        backgroundColor: book.spineColor || "#2B4C7E",
        color: textColor,
        boxShadow:
          "inset 6px 0 10px rgba(0,0,0,0.22), 0 6px 14px rgba(24,18,12,0.16)"
      }}
    >
      {showImg ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={book.coverUrl}
          alt={book.title}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full flex-col justify-between p-1.5 sm:p-2">
          <div
            className="pointer-events-none absolute inset-1 border opacity-30"
            style={{ borderColor: textColor }}
          />
          <span className="mono relative z-10 text-[7px] tracking-wider uppercase opacity-70">
            ENDPAPER
          </span>
          <p
            className={`serif relative z-10 line-clamp-3 text-left leading-[1.1] italic ${
              compact ? "text-[9px]" : "text-[10.5px] sm:text-xs"
            }`}
          >
            {book.title}
          </p>
          <span className="relative z-10 truncate text-[7px] tracking-wider uppercase opacity-75">
            {book.authors[0] || ""}
          </span>
        </div>
      )}
      {/* Left book hinge shadow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-2 bg-gradient-to-r from-black/30 via-black/10 to-transparent"
      />
    </div>
  );

  if (!onClick) return body;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={`Open ${book.title}`}
      title={book.title}
      className="group block w-full min-w-0 text-left focus-visible:outline-none"
    >
      {body}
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
  const currentYear = new Date().getFullYear();

  const [period, setPeriod] = useState<WrapUpPeriod>(() => ({
    kind: "year",
    year: currentYear
  }));
  const [mode, setMode] = useState<WrapUpMode>("story");
  const [cardTheme, setCardTheme] = useState<WrapUpCardTheme>(settings.theme);
  const [slideIndex, setSlideIndex] = useState(0);
  const [keptLineIndex, setKeptLineIndex] = useState(0);

  const [goalDraft, setGoalDraft] = useState(String(settings.yearlyGoal));
  const [savingGoal, setSavingGoal] = useState(false);
  const [goalNotice, setGoalNotice] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setCardTheme(settings.theme);
  }, [settings.theme]);

  useEffect(() => {
    setGoalDraft(String(settings.yearlyGoal));
  }, [settings.yearlyGoal]);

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
    [
      books,
      sessions,
      journalPages,
      readerAnnotations,
      settings.yearlyGoal,
      period
    ]
  );

  const bookMap = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);

  const activeSlide = SLIDE_META[slideIndex]?.id ?? "opening";
  const palette = useMemo(() => getWrapUpPalette(cardTheme), [cardTheme]);

  const safeKeptLineIndex =
    summary.keptLines.length > 0
      ? keptLineIndex % summary.keptLines.length
      : 0;

  useEffect(() => {
    setKeptLineIndex(0);
  }, [period]);

  const goPrevSlide = useCallback(() => {
    setSlideIndex((idx) => Math.max(0, idx - 1));
  }, []);

  const goNextSlide = useCallback(() => {
    setSlideIndex((idx) => Math.min(SLIDE_META.length - 1, idx + 1));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (mode !== "story") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "SELECT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrevSlide();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNextSlide();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, mode, goPrevSlide, goNextSlide]);

  if (!open) return null;

  const headerTitle = getPeriodHeaderTitle(period, summary);
  const periodSlug = getPeriodFileSlug(period);
  const canWebShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const flashNotice = (msg: string) => {
    setExportNotice(msg);
    window.setTimeout(() => {
      setExportNotice((cur) => (cur === msg ? null : cur));
    }, 3200);
  };

  const openBookById = (bookId: string) => {
    const target = bookMap.get(bookId);
    if (!target) return;
    onOpenBook(target);
    onClose();
  };

  const handleSelectPeriodKind = (kind: WrapUpPeriod["kind"]) => {
    if (kind === period.kind) return;
    if (kind === "year") {
      const targetYear =
        period.kind === "month"
          ? period.year
          : (availablePeriods.years[0] ?? currentYear);
      setPeriod({ kind: "year", year: targetYear });
      return;
    }
    if (kind === "month") {
      const yearPrefix =
        period.kind === "year" ? `${period.year}-` : "";
      const matchingMonth =
        (yearPrefix &&
          availablePeriods.months.find((m) => m.startsWith(yearPrefix))) ||
        availablePeriods.months[0] ||
        `${currentYear}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
      setPeriod({
        kind: "month",
        year: Number(matchingMonth.slice(0, 4)),
        month: Number(matchingMonth.slice(5, 7))
      });
      return;
    }
    setPeriod({ kind: "all" });
  };

  const buildSlideBlob = async (slideToRender: WrapUpSlideId): Promise<Blob> => {
    const booksForCovers = [
      ...summary.mosaicBooks,
      ...(summary.longestBook ? [summary.longestBook] : []),
      ...(summary.shortestBook ? [summary.shortestBook] : []),
      ...(summary.favoriteBook ? [summary.favoriteBook] : [])
    ];
    const coverImages = await loadCoverImagesForWrapUp(booksForCovers);
    return exportWrapUpSlidePngBlob({
      summary,
      slide: slideToRender,
      theme: cardTheme,
      keptLineIndex: safeKeptLineIndex,
      coverImages
    });
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleExportPng = async (slideToRender: WrapUpSlideId) => {
    setExporting(true);
    try {
      const blob = await buildSlideBlob(slideToRender);
      const filename = `endpaper-wrap-up-${periodSlug}-${slideToRender}.png`;
      triggerDownload(blob, filename);
      flashNotice(`Saved ${filename} (1080×1920).`);
    } catch {
      flashNotice("Could not export Story PNG.");
    } finally {
      setExporting(false);
    }
  };

  const handleSharePng = async () => {
    setExporting(true);
    try {
      const blob = await buildSlideBlob(activeSlide);
      const filename = `endpaper-wrap-up-${periodSlug}-${activeSlide}.png`;
      const file = new File([blob], filename, { type: "image/png" });
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          files: [file],
          title: `${headerTitle} — Reading Wrap-Up`
        });
        flashNotice("Shared Story card.");
        return;
      }
      triggerDownload(blob, filename);
      flashNotice(`Saved ${filename} (1080×1920).`);
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        await handleExportPng(activeSlide);
      }
    } finally {
      setExporting(false);
    }
  };

  const handleGoalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(goalDraft, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 500) {
      setGoalNotice("Enter a goal between 1 and 500 books.");
      return;
    }
    setSavingGoal(true);
    setGoalNotice(null);
    try {
      await onUpdateGoal(parsed);
      setGoalNotice("Goal updated.");
      window.setTimeout(() => {
        setGoalNotice((cur) => (cur === "Goal updated." ? null : cur));
      }, 2400);
    } catch {
      setGoalNotice("Could not save goal.");
    } finally {
      setSavingGoal(false);
    }
  };

  const handleCardEdgeClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, [data-interactive]")) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (e.clientX - rect.left) / rect.width;
    if (ratio <= 0.28) {
      goPrevSlide();
    } else if (ratio >= 0.72) {
      goNextSlide();
    }
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const touch = e.changedTouches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = e.changedTouches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) goNextSlide();
      else goPrevSlide();
    }
  };

  const selectedMonthValue =
    period.kind === "month"
      ? `${period.year}-${String(period.month).padStart(2, "0")}`
      : availablePeriods.months[0] ||
        `${currentYear}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;

  const yearOptions =
    period.kind === "year" && !availablePeriods.years.includes(period.year)
      ? [period.year, ...availablePeriods.years]
      : availablePeriods.years;

  const monthOptions =
    period.kind === "month" &&
    !availablePeriods.months.includes(selectedMonthValue)
      ? [selectedMonthValue, ...availablePeriods.months]
      : availablePeriods.months;

  return (
    <div
      data-modal="true"
      data-testid="wrap-up-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wrap-up-modal-heading"
      className="fixed inset-0 z-[78] flex items-center justify-center bg-black/35 p-2 backdrop-blur-xs sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-theme={cardTheme}
        className="stationery-card flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden bg-[var(--paper)] text-[var(--ink)]"
      >
        {/* Top Bar & Controls */}
        <header className="shrink-0 border-b border-[var(--hairline)] bg-[var(--sheet)] px-3.5 py-3 sm:px-6 sm:py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="lbl inline-flex items-center gap-1.5 text-[var(--accent)]">
                <Sparkle size={12} weight="fill" />
                READING WRAP-UP
              </span>
              <h2
                id="wrap-up-modal-heading"
                className="serif mt-0.5 truncate text-xl font-normal tracking-[-0.02em] sm:text-2xl"
              >
                {headerTitle}
              </h2>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="box-btn h-8 w-8 shrink-0 px-0"
              aria-label="Close reading wrap-up"
            >
              <X size={15} />
            </button>
          </div>

          {/* Controls Bar */}
          <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
            {/* Period Switcher + Sub-selector */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="Wrap-up period type"
                className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
              >
                {(
                  [
                    { kind: "year", label: "Year" },
                    { kind: "month", label: "Month" },
                    { kind: "all", label: "All Time" }
                  ] as const
                ).map((item) => {
                  const active = period.kind === item.kind;
                  return (
                    <button
                      key={item.kind}
                      type="button"
                      onClick={() => handleSelectPeriodKind(item.kind)}
                      aria-pressed={active}
                      className={`lbl rounded-full px-2.5 py-1 text-[11px] transition-colors ${
                        active
                          ? "bg-[var(--sheet)] text-[var(--ink)] shadow-xs"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {period.kind === "year" && (
                <select
                  aria-label="Select wrap-up year"
                  value={period.year}
                  onChange={(e) =>
                    setPeriod({ kind: "year", year: Number(e.target.value) })
                  }
                  className="stationery-input mono h-8 max-w-full min-w-0 rounded-full px-3 text-xs"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              )}

              {period.kind === "month" && (
                <select
                  aria-label="Select wrap-up month"
                  value={selectedMonthValue}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPeriod({
                      kind: "month",
                      year: Number(val.slice(0, 4)),
                      month: Number(val.slice(5, 7))
                    });
                  }}
                  className="stationery-input h-8 max-w-[175px] min-w-0 rounded-full px-3 text-xs"
                >
                  {monthOptions.map((m) => (
                    <option key={m} value={m}>
                      {formatMonthKeyLabel(m)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Mode + Theme Toggles */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <div
                role="tablist"
                aria-label="Wrap-up display mode"
                className="inline-flex items-center gap-0.5 rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "story"}
                  data-testid="wrap-up-mode-story"
                  onClick={() => setMode("story")}
                  className={`lbl rounded-full px-2.5 py-1 text-[11px] transition-colors ${
                    mode === "story"
                      ? "bg-[var(--ink)] text-[var(--sheet)]"
                      : "text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  Story
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "overview"}
                  data-testid="wrap-up-mode-overview"
                  onClick={() => setMode("overview")}
                  className={`lbl rounded-full px-2.5 py-1 text-[11px] transition-colors ${
                    mode === "overview"
                      ? "bg-[var(--ink)] text-[var(--sheet)]"
                      : "text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  Overview
                </button>
              </div>

              <button
                type="button"
                data-testid="wrap-up-theme-toggle"
                onClick={() =>
                  setCardTheme((t) => (t === "paper" ? "night" : "paper"))
                }
                aria-label={`Switch wrap-up card theme (current: ${
                  cardTheme === "paper" ? "Paper" : "Night"
                })`}
                className="box-btn lbl h-8 min-h-0 px-2.5 text-[11px]"
              >
                {cardTheme === "paper" ? <Sun size={13} /> : <Moon size={13} />}
                <span>{cardTheme === "paper" ? "Paper" : "Night"}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-3 sm:p-6">
          {exportNotice && (
            <div
              role="status"
              className="mx-auto mb-3 flex max-w-xl items-center gap-2 rounded-xl border border-[var(--hairline)] bg-[var(--cobalt-soft)] px-3.5 py-2 text-xs font-medium text-[var(--cobalt)]"
            >
              <Check size={13} weight="bold" />
              <span className="min-w-0 break-words">{exportNotice}</span>
            </div>
          )}

          {mode === "story" ? (
            <div className="mx-auto flex w-full max-w-xl min-w-0 flex-col items-center gap-3">
              {/* Segmented Top Progress Bar */}
              <div
                className="grid w-full max-w-[380px] grid-cols-6 gap-1.5"
                role="tablist"
                aria-label="Story slides"
              >
                {SLIDE_META.map((item, idx) => {
                  const isActive = idx === slideIndex;
                  const isVisited = idx < slideIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-label={`Slide ${idx + 1}: ${item.label}`}
                      onClick={() => setSlideIndex(idx)}
                      className="group py-1.5"
                    >
                      <span
                        className={`block h-1.5 w-full rounded-full transition-colors ${
                          isActive
                            ? "bg-[var(--accent)]"
                            : isVisited
                              ? "bg-[var(--ink)]/45"
                              : "bg-[var(--rule)] group-hover:bg-[var(--muted)]"
                        }`}
                      />
                    </button>
                  );
                })}
              </div>

              {/* Stage: Prev button + 9:16 Live Editorial Story Card + Next button */}
              <div className="flex w-full min-w-0 flex-wrap items-center justify-center gap-2 sm:flex-nowrap sm:gap-4">
                {/* Live 9:16 Fine-Press Card */}
                <div className="order-1 flex w-full min-w-0 justify-center sm:order-2 sm:w-auto sm:flex-1 sm:max-w-[380px]">
                  <div
                    data-testid={`wrap-up-slide-${activeSlide}`}
                    onClick={handleCardEdgeClick}
                    onTouchStart={handleTouchStart}
                    onTouchEnd={handleTouchEnd}
                    style={{
                      backgroundColor: palette.bg,
                      color: palette.ink,
                      borderColor: palette.hairline
                    }}
                    className="relative flex aspect-[9/16] w-full max-w-[360px] min-w-0 flex-col justify-between overflow-hidden rounded-2xl border p-4 shadow-[0_18px_40px_rgba(0,0,0,0.20)] select-none sm:max-w-[380px] sm:p-5"
                  >
                    {/* Subtle inner double press rule */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-2.5 rounded-xl border"
                      style={{ borderColor: palette.hairline }}
                    />

                    {/* Card Header */}
                    <div
                      className="relative z-10 flex min-w-0 items-center justify-between gap-2 border-b pb-2.5"
                      style={{ borderColor: palette.hairline }}
                    >
                      <span
                        className="mono truncate text-[9px] font-semibold tracking-[0.16em] uppercase"
                        style={{ color: palette.muted }}
                      >
                        ENDPAPER · READING WRAP-UP
                      </span>
                      <span
                        className="mono shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-semibold tracking-[0.1em] uppercase"
                        style={{
                          backgroundColor: palette.accentSoft,
                          borderColor: palette.accent,
                          color: palette.accent
                        }}
                      >
                        {summary.periodLabel}
                      </span>
                    </div>

                    {/* Active Slide Content */}
                    <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col justify-center py-2.5">
                      <StorySlideContent
                        slide={activeSlide}
                        summary={summary}
                        palette={palette}
                        keptLineIndex={safeKeptLineIndex}
                        onCycleLine={() =>
                          setKeptLineIndex((i) => i + 1)
                        }
                        onOpenBook={openBookById}
                      />
                    </div>

                    {/* Card Footer */}
                    <div
                      className="relative z-10 flex items-center justify-between gap-2 border-t pt-2"
                      style={{ borderColor: palette.hairline }}
                    >
                      <span
                        className="mono truncate text-[8.5px] tracking-[0.18em] uppercase"
                        style={{ color: palette.muted }}
                      >
                        ENDPAPER · QUIET PAGES
                      </span>
                      <span
                        className="mono shrink-0 text-[9px]"
                        style={{ color: palette.muted }}
                      >
                        {slideIndex + 1} / {SLIDE_META.length}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="wrap-up-prev-slide"
                  onClick={goPrevSlide}
                  disabled={slideIndex === 0}
                  aria-label="Previous slide"
                  className="box-btn order-2 h-8 min-h-0 shrink-0 px-3 disabled:opacity-35 sm:order-1 sm:h-10 sm:w-10 sm:px-0"
                >
                  <CaretLeft size={16} weight="bold" />
                  <span className="lbl text-[11px] sm:hidden">Prev</span>
                </button>

                <span className="lbl order-3 px-1 text-[11px] text-[var(--muted)] sm:hidden">
                  {SLIDE_META[slideIndex]?.label}
                </span>

                <button
                  type="button"
                  data-testid="wrap-up-next-slide"
                  onClick={goNextSlide}
                  disabled={slideIndex === SLIDE_META.length - 1}
                  aria-label="Next slide"
                  className="box-btn order-4 h-8 min-h-0 shrink-0 px-3 disabled:opacity-35 sm:order-3 sm:h-10 sm:w-10 sm:px-0"
                >
                  <span className="lbl text-[11px] sm:hidden">Next</span>
                  <CaretRight size={16} weight="bold" />
                </button>
              </div>

              {/* Bottom Export Bar */}
              <div className="flex w-full max-w-[380px] min-w-0 flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  data-testid="wrap-up-export-png"
                  disabled={exporting}
                  onClick={() => void handleExportPng(activeSlide)}
                  className="box-btn box-btn-solid lbl min-w-0 flex-1 justify-center px-4 py-2 text-[11px]"
                >
                  <DownloadSimple size={14} weight="bold" />
                  {exporting ? "Exporting PNG..." : "Save Story PNG"}
                </button>
                {canWebShare && (
                  <button
                    type="button"
                    data-testid="wrap-up-share-png"
                    disabled={exporting}
                    onClick={() => void handleSharePng()}
                    className="box-btn lbl px-3.5 py-2 text-[11px]"
                  >
                    <ShareNetwork size={14} />
                    Share
                  </button>
                )}
              </div>
            </div>
          ) : (
            <OverviewReport
              summary={summary}
              period={period}
              goalDraft={goalDraft}
              savingGoal={savingGoal}
              goalNotice={goalNotice}
              exporting={exporting}
              onGoalDraftChange={setGoalDraft}
              onGoalSubmit={handleGoalSubmit}
              onOpenBook={openBookById}
              onExportPoster={() => void handleExportPng("poster")}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function StorySlideContent({
  slide,
  summary,
  palette,
  keptLineIndex,
  onCycleLine,
  onOpenBook
}: {
  slide: WrapUpSlideId;
  summary: WrapUpSummary;
  palette: ReturnType<typeof getWrapUpPalette>;
  keptLineIndex: number;
  onCycleLine: () => void;
  onOpenBook: (bookId: string) => void;
}) {
  if (slide === "opening") {
    const useInProgress =
      summary.booksFinished === 0 && summary.booksInProgress > 0;
    const heroValue = useInProgress
      ? summary.booksInProgress
      : summary.booksFinished;
    const heroUnit = useInProgress
      ? heroValue === 1
        ? "BOOK IN PROGRESS"
        : "BOOKS IN PROGRESS"
      : heroValue === 1
        ? "BOOK FINISHED"
        : "BOOKS FINISHED";
    const pagesLabel = summary.isEarlyReader
      ? "Pages turned so far"
      : "Pages turned";

    return (
      <div className="flex min-w-0 flex-col items-center justify-center gap-3.5 text-center">
        <span
          className="mono rounded-full border px-2.5 py-0.5 text-[9.5px] font-semibold tracking-[0.14em] uppercase"
          style={{
            backgroundColor: palette.accentSoft,
            borderColor: palette.accent,
            color: palette.accent
          }}
        >
          {summary.periodSubLabel}
        </span>

        <div className="min-w-0">
          <p
            className="serif text-base italic"
            style={{ color: palette.muted }}
          >
            {summary.period.kind === "year"
              ? "Your reading year,"
              : summary.period.kind === "month"
                ? "Pages lived inside,"
                : "Your library at a glance,"}
          </p>
          <p className="serif mt-1 text-6xl leading-none font-normal tracking-tight sm:text-7xl">
            {heroValue}
          </p>
          <p
            className="mono mt-2 text-[10px] font-semibold tracking-[0.2em] uppercase"
            style={{ color: palette.accent }}
          >
            {heroUnit}
          </p>
          <p
            className="serif mt-1 text-sm italic"
            style={{ color: palette.muted }}
          >
            {summary.booksFinished > 0 && summary.booksInProgress > 0
              ? `+ ${summary.booksInProgress} currently in progress`
              : useInProgress
                ? "Mid-chapter and moving forward"
                : summary.booksFinished === 0 && summary.booksInProgress === 0
                  ? "Fresh pages waiting for your first sitting"
                  : "Every cover closed with care"}
          </p>
        </div>

        {/* Pages + Hours */}
        <div
          className="grid w-full grid-cols-2 divide-x rounded-xl border p-3"
          style={{
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <div className="min-w-0 pr-2 text-center">
            <span
              className="mono block text-[9px] tracking-[0.14em] uppercase"
              style={{ color: palette.muted }}
            >
              {pagesLabel}
            </span>
            <p className="serif mt-1 text-2xl leading-tight">
              {formatCount(summary.totalPagesRead)}
            </p>
          </div>
          <div
            className="min-w-0 pl-2 text-center"
            style={{ borderColor: palette.hairline }}
          >
            <span
              className="mono block text-[9px] tracking-[0.14em] uppercase"
              style={{ color: palette.muted }}
            >
              Hours read
            </span>
            <p className="serif mt-1 text-2xl leading-tight">
              {summary.totalHoursFormatted}
            </p>
          </div>
        </div>

        {/* Yearly Goal Bar */}
        {summary.yearlyGoal > 0 && (
          <div
            className="w-full rounded-xl border p-3 text-left"
            style={{
              backgroundColor: palette.sheet,
              borderColor: palette.hairline
            }}
          >
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span
                className="mono tracking-[0.14em] uppercase"
                style={{ color: palette.muted }}
              >
                YEARLY GOAL
              </span>
              <span
                className="mono font-semibold"
                style={{ color: palette.accent }}
              >
                {summary.booksFinished}/{summary.yearlyGoal} · {summary.goalPct}%
              </span>
            </div>
            <div
              className="mt-2 h-2 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: palette.surface }}
            >
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.max(0, Math.min(100, summary.goalPct))}%`,
                  backgroundColor: palette.accent
                }}
              />
            </div>
          </div>
        )}
      </div>
    );
  }

  if (slide === "persona") {
    const personaColor =
      summary.persona.accent === "cobalt"
        ? palette.cobalt
        : summary.persona.accent === "sage"
          ? palette.sage
          : palette.terracotta;
    const personaSoft =
      summary.persona.accent === "cobalt"
        ? palette.cobaltSoft
        : summary.persona.accent === "sage"
          ? palette.sageSoft
          : palette.terracottaSoft;
    const barColors = [personaColor, palette.sage, palette.cobalt, palette.amber];

    return (
      <div className="flex min-w-0 flex-col gap-3.5">
        <div className="text-center">
          <span
            className="mono inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[9.5px] font-semibold tracking-[0.15em] uppercase"
            style={{
              backgroundColor: personaSoft,
              borderColor: personaColor,
              color: personaColor
            }}
          >
            <Sparkle size={10} weight="fill" />
            READING PERSONA
          </span>
          <h3 className="serif mt-2 text-2xl leading-tight font-normal italic sm:text-[26px]">
            {summary.persona.title}
          </h3>
          <p
            className="serif mt-1.5 text-sm leading-snug"
            style={{ color: palette.muted }}
          >
            {summary.persona.tagline}
          </p>
        </div>

        <div
          className="rounded-xl border p-3.5"
          style={{
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <div
            className="flex items-center justify-between border-b pb-2"
            style={{ borderColor: palette.hairline }}
          >
            <span
              className="mono text-[9.5px] font-semibold tracking-[0.15em] uppercase"
              style={{ color: palette.muted }}
            >
              TOP GENRES
            </span>
            <span
              className="mono text-[9px] tracking-[0.12em] uppercase"
              style={{ color: palette.muted }}
            >
              SHARE OF SHELF
            </span>
          </div>

          {summary.topGenres.length === 0 ? (
            <p
              className="serif py-6 text-center text-sm italic"
              style={{ color: palette.muted }}
            >
              Genres will appear here as books join your shelf.
            </p>
          ) : (
            <div className="mt-3 flex flex-col gap-2.5">
              {summary.topGenres.slice(0, 4).map((g, idx) => (
                <div key={g.genre} className="min-w-0">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="serif truncate text-sm">{g.genre}</span>
                    <span className="mono shrink-0 text-[11px]">
                      {g.percentage}%{" "}
                      <span style={{ color: palette.muted }}>
                        ({g.count})
                      </span>
                    </span>
                  </div>
                  <div
                    className="mt-1 h-2 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: palette.surface }}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max(4, Math.min(100, g.percentage))}%`,
                        backgroundColor: barColors[idx % barColors.length]
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (slide === "mosaic") {
    const mosaicBooks = summary.mosaicBooks.slice(0, 9);
    const gridCols = mosaicBooks.length <= 2 ? "grid-cols-2" : "grid-cols-3";

    return (
      <div className="flex min-w-0 flex-col justify-between gap-3">
        <div className="text-center">
          <span
            className="mono text-[9.5px] font-semibold tracking-[0.16em] uppercase"
            style={{ color: palette.accent }}
          >
            THE BOOKSHELF MOSAIC
          </span>
          <p className="serif mt-0.5 text-lg italic">
            {mosaicBooks.length > 0
              ? `Volumes from ${summary.periodLabel}`
              : "A shelf awaiting its first spine"}
          </p>
        </div>

        {mosaicBooks.length === 0 ? (
          <div
            className="rounded-xl border border-dashed px-4 py-8 text-center"
            style={{
              backgroundColor: palette.sheet,
              borderColor: palette.ruleStrong
            }}
          >
            <p className="serif text-sm italic" style={{ color: palette.muted }}>
              Start or finish a book to see its cover on this shelf.
            </p>
          </div>
        ) : (
          <div
            className={`mx-auto grid w-full max-w-[270px] ${gridCols} gap-2 sm:gap-2.5`}
          >
            {mosaicBooks.map((book) => (
              <WrapUpBookThumb
                key={book.id}
                book={book}
                compact
                onClick={() => onOpenBook(book.id)}
              />
            ))}
          </div>
        )}

        {/* Standouts Strip */}
        <div
          className="grid grid-cols-3 divide-x rounded-xl border p-2.5 text-center"
          style={{
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          {[
            {
              label: "Longest",
              book: summary.longestBook,
              detail: summary.longestBook
                ? `${formatCount(summary.longestBook.pages)}p`
                : "—"
            },
            {
              label: "Shortest",
              book: summary.shortestBook,
              detail: summary.shortestBook
                ? `${formatCount(summary.shortestBook.pages)}p`
                : "—"
            },
            {
              label: "Favorite",
              book: summary.favoriteBook,
              detail: summary.favoriteBook?.rating
                ? `${summary.favoriteBook.rating}/5 ★`
                : summary.favoriteBook
                  ? "Favorite"
                  : "—"
            }
          ].map((item) => (
            <div
              key={item.label}
              className="min-w-0 px-1.5"
              style={{ borderColor: palette.hairline }}
            >
              <span
                className="mono block text-[8.5px] font-semibold tracking-[0.12em] uppercase"
                style={{ color: palette.accent }}
              >
                {item.label}
              </span>
              {item.book ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenBook(item.book!.id);
                  }}
                  className="serif mt-0.5 block w-full truncate text-xs italic hover:underline"
                  title={item.book.title}
                >
                  {item.book.title}
                </button>
              ) : (
                <p className="serif mt-0.5 text-xs italic">—</p>
              )}
              <span
                className="mono block text-[10px]"
                style={{ color: palette.muted }}
              >
                {item.detail}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (slide === "rhythm") {
    const buckets =
      summary.activityBuckets.length > 12
        ? summary.activityBuckets.slice(-12)
        : summary.activityBuckets;
    const series = resolveRhythmSeries(buckets);
    const values = buckets.map(series.readValue);
    const maxVal = Math.max(1, ...values);
    const scopeUnit =
      summary.period.kind === "year"
        ? "MONTH BY MONTH"
        : summary.period.kind === "month"
          ? "WEEK BY WEEK"
          : "YEAR BY YEAR";

    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="text-center">
          <span
            className="mono text-[9.5px] font-semibold tracking-[0.16em] uppercase"
            style={{ color: palette.accent }}
          >
            READING RHYTHM & PEAK
          </span>
          <p className="serif mt-0.5 text-lg italic">
            {summary.peakBucket
              ? `Peak momentum in ${summary.peakBucket.label}`
              : "Every sitting builds momentum"}
          </p>
        </div>

        {/* Bar Chart */}
        <div
          className="rounded-xl border p-3"
          style={{
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <div className="flex items-center justify-between gap-2 text-[9px]">
            <span
              className="mono tracking-[0.12em] uppercase"
              style={{ color: palette.muted }}
            >
              {scopeUnit}
            </span>
            <span
              className="mono tracking-[0.12em] uppercase"
              style={{ color: palette.muted }}
            >
              {series.unitLabel}
            </span>
          </div>

          {buckets.length === 0 ? (
            <p
              className="serif py-10 text-center text-sm italic"
              style={{ color: palette.muted }}
            >
              Log a reading session to chart your rhythm.
            </p>
          ) : (
            <div className="mt-4 flex h-36 items-end justify-between gap-1">
              {buckets.map((bucket, idx) => {
                const val = values[idx];
                const isPeak =
                  summary.peakBucket !== null &&
                  bucket.key === summary.peakBucket.key;
                const heightPct =
                  val > 0 ? Math.max(10, Math.round((val / maxVal) * 100)) : 4;
                return (
                  <div
                    key={bucket.key}
                    className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                  >
                    <div className="flex w-full flex-1 items-end justify-center">
                      <div
                        className="w-full max-w-[18px] rounded-t-sm transition-all"
                        style={{
                          height: `${heightPct}%`,
                          backgroundColor:
                            val === 0
                              ? palette.surface
                              : isPeak
                                ? palette.accent
                                : palette.ruleStrong
                        }}
                        title={`${bucket.label}: ${series.formatValue(val)}`}
                      />
                    </div>
                    <span
                      className="mono truncate text-[8px] font-medium"
                      style={{ color: isPeak ? palette.ink : palette.muted }}
                    >
                      {bucket.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 3-stat Strip */}
        <div
          className="grid grid-cols-3 divide-x rounded-xl border p-2.5 text-center"
          style={{
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <div className="min-w-0 px-1">
            <span
              className="mono block text-[8.5px] tracking-[0.12em] uppercase"
              style={{ color: palette.muted }}
            >
              PEAK
            </span>
            <p
              className="serif mt-0.5 truncate text-lg"
              style={{
                color: summary.peakBucket ? palette.accent : palette.ink
              }}
            >
              {summary.peakBucket ? summary.peakBucket.label : "—"}
            </p>
          </div>
          <div
            className="min-w-0 px-1"
            style={{ borderColor: palette.hairline }}
          >
            <span
              className="mono block text-[8.5px] tracking-[0.12em] uppercase"
              style={{ color: palette.muted }}
            >
              STREAK
            </span>
            <p className="serif mt-0.5 text-lg">{summary.longestStreakDays}d</p>
          </div>
          <div
            className="min-w-0 px-1"
            style={{ borderColor: palette.hairline }}
          >
            <span
              className="mono block text-[8.5px] tracking-[0.12em] uppercase"
              style={{ color: palette.muted }}
            >
              PACE
            </span>
            <p className="serif mt-0.5 truncate text-lg">
              {summary.pagesPerHour !== null ? `${summary.pagesPerHour} p/h` : "—"}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (slide === "lines") {
    const line =
      summary.keptLines.length > 0 ? summary.keptLines[keptLineIndex] : null;
    const kindLabel = line
      ? line.kind === "quote"
        ? "KEPT QUOTE"
        : line.kind === "underline"
          ? "UNDERLINED PASSAGE"
          : "MARGIN HIGHLIGHT"
      : "MARGINALIA";

    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="text-center">
          <span
            className="mono text-[9.5px] font-semibold tracking-[0.16em] uppercase"
            style={{ color: palette.accent }}
          >
            LINES YOU KEPT
          </span>
          <div className="mt-1.5 flex justify-center">
            <span
              className="mono rounded-full border px-2.5 py-0.5 text-[9px] font-semibold tracking-[0.12em] uppercase"
              style={{
                backgroundColor: palette.accentSoft,
                borderColor: palette.accent,
                color: palette.accent
              }}
            >
              {summary.totalHighlightsCount} highlights · {summary.totalNotesCount}{" "}
              notes
            </span>
          </div>
        </div>

        <div
          className="flex min-h-[250px] flex-col justify-between rounded-xl border p-4"
          style={{
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <div
            className="flex items-center justify-between gap-2 border-b pb-2"
            style={{ borderColor: palette.hairline }}
          >
            <span
              className="mono text-[9px] font-semibold tracking-[0.14em] uppercase"
              style={{ color: palette.muted }}
            >
              {kindLabel}
            </span>
            {line?.location && (
              <span
                className="mono truncate text-[9px] tracking-[0.1em] uppercase"
                style={{ color: palette.muted }}
              >
                {line.location}
              </span>
            )}
          </div>

          {line ? (
            <div className="my-auto py-3">
              <p className="serif line-clamp-6 text-base leading-relaxed italic sm:text-[17px]">
                “{line.text}”
              </p>
              {line.notePreview && (
                <p
                  className="serif mt-2.5 line-clamp-2 rounded-lg border-l-2 px-2.5 py-1.5 text-xs"
                  style={{
                    backgroundColor: palette.surface,
                    borderColor: palette.accent,
                    color: palette.muted
                  }}
                >
                  Note: {line.notePreview}
                </p>
              )}
            </div>
          ) : (
            <p
              className="serif my-auto py-6 text-sm leading-relaxed italic"
              style={{ color: palette.muted }}
            >
              Highlight a passage or save a margin note as you read, and the
              lines you keep will gather here.
            </p>
          )}

          <div
            className="flex items-end justify-between gap-2 border-t pt-2.5"
            style={{ borderColor: palette.hairline }}
          >
            {line ? (
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenBook(line.bookId);
                  }}
                  className="serif block max-w-full truncate text-left text-sm hover:underline"
                >
                  {line.bookTitle}
                </button>
                <span
                  className="mono block truncate text-[9px] tracking-[0.12em] uppercase"
                  style={{ color: palette.muted }}
                >
                  {line.bookAuthors.join(", ") || "From your shelf"}
                </span>
              </div>
            ) : (
              <span
                className="mono text-[9px] tracking-[0.14em] uppercase"
                style={{ color: palette.muted }}
              >
                QUIET THOUGHTS WAITING FOR INK
              </span>
            )}

            {summary.keptLines.length > 1 && (
              <button
                type="button"
                data-testid="wrap-up-cycle-line"
                onClick={(e) => {
                  e.stopPropagation();
                  onCycleLine();
                }}
                className="mono inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-medium transition-opacity hover:opacity-80"
                style={{
                  backgroundColor: palette.surface,
                  borderColor: palette.hairline,
                  color: palette.ink
                }}
              >
                <ArrowsClockwise size={11} />
                Next line ({keptLineIndex + 1}/{summary.keptLines.length})
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Slide 6: Final Summary Poster
  const stripBooks = summary.mosaicBooks.slice(0, 5);
  const useInProgress =
    summary.booksFinished === 0 && summary.booksInProgress > 0;
  const posterBookCount = useInProgress
    ? summary.booksInProgress
    : summary.booksFinished;
  const posterBookLabel = useInProgress ? "In progress" : "Books finished";
  const posterPagesLabel = summary.isEarlyReader
    ? "Pages turned so far"
    : "Pages turned";

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="text-center">
        <span
          className="mono text-[9px] font-semibold tracking-[0.16em] uppercase"
          style={{ color: palette.accent }}
        >
          {summary.periodSubLabel} · KEEPSAKE POSTER
        </span>
        <h3 className="serif mt-0.5 text-xl italic">{summary.periodLabel}</h3>
      </div>

      {stripBooks.length > 0 && (
        <div className="mx-auto grid w-full max-w-[280px] grid-cols-5 gap-1.5">
          {stripBooks.map((book) => (
            <WrapUpBookThumb
              key={book.id}
              book={book}
              compact
              onClick={() => onOpenBook(book.id)}
            />
          ))}
        </div>
      )}

      {/* 2x2 Summary Stats */}
      <div
        className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border"
        style={{
          backgroundColor: palette.hairline,
          borderColor: palette.hairline
        }}
      >
        {[
          { label: posterBookLabel, value: String(posterBookCount) },
          {
            label: posterPagesLabel,
            value: formatCount(summary.totalPagesRead)
          },
          { label: "Time in pages", value: summary.totalHoursFormatted },
          {
            label: "Longest streak",
            value: `${summary.longestStreakDays}d`
          }
        ].map((cell) => (
          <div
            key={cell.label}
            className="min-w-0 p-2.5 text-center"
            style={{ backgroundColor: palette.sheet }}
          >
            <span
              className="mono block truncate text-[8.5px] tracking-[0.12em] uppercase"
              style={{ color: palette.muted }}
            >
              {cell.label}
            </span>
            <span className="serif mt-0.5 block text-xl">{cell.value}</span>
          </div>
        ))}
      </div>

      {/* Top Genre + Persona Badge */}
      <div className="grid grid-cols-2 gap-2">
        <div
          className="min-w-0 rounded-xl border p-2.5 text-center"
          style={{
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <span
            className="mono block text-[8.5px] tracking-[0.12em] uppercase"
            style={{ color: palette.muted }}
          >
            TOP GENRE
          </span>
          <span className="serif mt-0.5 block truncate text-xs italic">
            {summary.topGenres[0]
              ? `${summary.topGenres[0].genre} (${summary.topGenres[0].percentage}%)`
              : "Mixed Shelf"}
          </span>
        </div>
        <div
          className="min-w-0 rounded-xl border p-2.5 text-center"
          style={{
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <span
            className="mono block text-[8.5px] tracking-[0.12em] uppercase"
            style={{ color: palette.muted }}
          >
            LINES KEPT
          </span>
          <span className="serif mt-0.5 block truncate text-xs italic">
            {summary.totalHighlightsCount} quotes · {summary.totalNotesCount}{" "}
            notes
          </span>
        </div>
      </div>

      <div
        className="rounded-xl border px-3 py-2.5"
        style={{
          backgroundColor: palette.sheet,
          borderColor: palette.accent
        }}
      >
        <span
          className="mono block text-[8.5px] font-semibold tracking-[0.14em] uppercase"
          style={{ color: palette.accent }}
        >
          READING PERSONA
        </span>
        <p className="serif mt-0.5 truncate text-base italic">
          {summary.persona.title}
        </p>
        <p
          className="serif line-clamp-2 text-xs"
          style={{ color: palette.muted }}
        >
          {summary.persona.tagline}
        </p>
      </div>
    </div>
  );
}

function OverviewReport({
  summary,
  period,
  goalDraft,
  savingGoal,
  goalNotice,
  exporting,
  onGoalDraftChange,
  onGoalSubmit,
  onOpenBook,
  onExportPoster
}: {
  summary: WrapUpSummary;
  period: WrapUpPeriod;
  goalDraft: string;
  savingGoal: boolean;
  goalNotice: string | null;
  exporting: boolean;
  onGoalDraftChange: (value: string) => void;
  onGoalSubmit: (e: React.FormEvent) => Promise<void>;
  onOpenBook: (bookId: string) => void;
  onExportPoster: () => void;
}) {
  const buckets =
    summary.activityBuckets.length > 12
      ? summary.activityBuckets.slice(-12)
      : summary.activityBuckets;
  const rhythmSeries = resolveRhythmSeries(buckets);
  const rhythmValues = buckets.map(rhythmSeries.readValue);
  const rhythmMax = Math.max(1, ...rhythmValues);

  const pagesLabel = summary.isEarlyReader
    ? "Pages turned so far"
    : "Pages turned";

  return (
    <div
      data-testid="wrap-up-overview"
      className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5"
    >
      {/* 1. Headline Metrics + Yearly Goal */}
      <section className="rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="lbl text-[var(--accent)]">
              {summary.periodSubLabel}
            </span>
            <h3 className="serif mt-0.5 text-xl font-normal">
              {summary.isEarlyReader && summary.booksInProgress > 0
                ? `${summary.booksInProgress} ${summary.booksInProgress === 1 ? "book" : "books"} in progress`
                : `${summary.booksFinished} ${summary.booksFinished === 1 ? "book" : "books"} finished`}
            </h3>
          </div>
          <button
            type="button"
            data-testid="wrap-up-overview-export-poster"
            disabled={exporting}
            onClick={onExportPoster}
            className="box-btn box-btn-solid lbl h-8 min-h-0 px-3 text-[11px]"
          >
            <DownloadSimple size={13} weight="bold" />
            {exporting ? "Exporting..." : "Export Summary Poster PNG"}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {[
            {
              label:
                summary.booksFinished === 0 && summary.booksInProgress > 0
                  ? "In Progress"
                  : "Books Finished",
              value: String(
                summary.booksFinished === 0 && summary.booksInProgress > 0
                  ? summary.booksInProgress
                  : summary.booksFinished
              ),
              sub:
                summary.booksFinished > 0 && summary.booksInProgress > 0
                  ? `+${summary.booksInProgress} reading`
                  : summary.isEarlyReader
                    ? "Early chapter"
                    : "Completed"
            },
            {
              label: pagesLabel,
              value: formatCount(summary.totalPagesRead),
              sub: `${summary.activeDaysCount} active ${summary.activeDaysCount === 1 ? "day" : "days"}`
            },
            {
              label: "Hours Read",
              value: summary.totalHoursFormatted,
              sub:
                summary.pagesPerHour !== null
                  ? `${summary.pagesPerHour} pages/hr`
                  : "Timed sittings"
            },
            {
              label: "Longest Streak",
              value: `${summary.longestStreakDays}d`,
              sub:
                summary.avgMinutesPerActiveDay > 0
                  ? `${summary.avgMinutesPerActiveDay}m / day`
                  : "Consecutive days"
            }
          ].map((card) => (
            <div
              key={card.label}
              className="min-w-0 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3"
            >
              <span className="lbl block truncate text-[10px] text-[var(--muted)]">
                {card.label}
              </span>
              <p className="serif mt-1 text-2xl leading-none sm:text-3xl">
                {card.value}
              </p>
              <span className="mt-1 block truncate text-[11px] text-[var(--muted)]">
                {card.sub}
              </span>
            </div>
          ))}
        </div>

        {/* Yearly Goal Editor (shown on Year view) */}
        {period.kind === "year" && (
          <div className="mt-4 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="lbl text-[var(--muted)]">
                {period.year} Yearly Reading Goal
              </span>
              <span className="mono text-xs font-semibold text-[var(--accent)]">
                {summary.booksFinished} of {summary.yearlyGoal} books (
                {summary.goalPct}%)
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--sheet)]">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all"
                style={{
                  width: `${Math.max(0, Math.min(100, summary.goalPct))}%`
                }}
              />
            </div>

            <form
              onSubmit={(e) => void onGoalSubmit(e)}
              className="mt-3 flex flex-wrap items-center gap-2"
            >
              <label
                htmlFor="wrap-up-goal-input"
                className="lbl text-[11px] text-[var(--muted)]"
              >
                Update goal:
              </label>
              <input
                id="wrap-up-goal-input"
                data-testid="wrap-up-goal-input"
                type="number"
                min={1}
                max={500}
                value={goalDraft}
                onChange={(e) => onGoalDraftChange(e.target.value)}
                className="stationery-input mono h-8 w-20 px-2.5 text-xs"
              />
              <button
                type="submit"
                disabled={savingGoal}
                className="box-btn box-btn-cobalt lbl h-8 min-h-0 px-3 text-[11px]"
              >
                {savingGoal ? "Saving..." : "Save Goal"}
              </button>
              {goalNotice && (
                <span className="text-xs text-[var(--muted)]">
                  {goalNotice}
                </span>
              )}
            </form>
          </div>
        )}
      </section>

      {/* 2. Reading Persona & Top Genres */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="min-w-0 rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4 sm:p-5">
          <span className="lbl inline-flex items-center gap-1.5 text-[var(--accent)]">
            <Sparkle size={12} weight="fill" />
            Reading Persona
          </span>
          <h3 className="serif mt-2 text-2xl font-normal italic">
            {summary.persona.title}
          </h3>
          <p className="serif mt-2 text-sm leading-relaxed text-[var(--muted)]">
            {summary.persona.tagline}
          </p>
        </div>

        <div className="min-w-0 rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="lbl text-[var(--muted)]">Top Genres</span>
            <span className="lbl text-[10px] text-[var(--muted)]">
              Share of shelf
            </span>
          </div>

          {summary.topGenres.length === 0 ? (
            <p className="serif mt-4 text-sm italic text-[var(--muted)]">
              Genres will appear here once books are read in this period.
            </p>
          ) : (
            <div className="mt-3 flex flex-col gap-2.5">
              {summary.topGenres.slice(0, 4).map((g) => (
                <div key={g.genre} className="min-w-0">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="serif truncate text-sm">{g.genre}</span>
                    <span className="mono shrink-0 text-[11px] text-[var(--muted)]">
                      {g.percentage}% · {g.count}{" "}
                      {g.count === 1 ? "book" : "books"}
                    </span>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-[var(--surface)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)]"
                      style={{
                        width: `${Math.max(4, Math.min(100, g.percentage))}%`
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 3. Activity Rhythm */}
      <section className="min-w-0 rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="lbl text-[var(--muted)]">Activity Rhythm</span>
            <h3 className="serif mt-0.5 text-lg font-normal italic">
              {summary.peakBucket
                ? `Peak momentum in ${summary.peakBucket.label}`
                : "Every sitting builds momentum"}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
            <span>
              Peak:{" "}
              <strong className="font-semibold text-[var(--ink)]">
                {summary.peakBucket ? summary.peakBucket.label : "—"}
              </strong>
            </span>
            <span>
              Streak:{" "}
              <strong className="font-semibold text-[var(--ink)]">
                {summary.longestStreakDays}d
              </strong>
            </span>
            <span>
              Pace:{" "}
              <strong className="font-semibold text-[var(--ink)]">
                {summary.pagesPerHour !== null
                  ? `${summary.pagesPerHour} p/h`
                  : "—"}
              </strong>
            </span>
          </div>
        </div>

        {buckets.length === 0 ? (
          <p className="serif mt-4 text-sm italic text-[var(--muted)]">
            Log a reading session to chart your rhythm.
          </p>
        ) : (
          <div className="mt-4 flex h-36 items-end justify-between gap-1.5 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 pt-4 pb-2.5">
            {buckets.map((bucket, idx) => {
              const val = rhythmValues[idx];
              const isPeak =
                summary.peakBucket !== null &&
                bucket.key === summary.peakBucket.key;
              const heightPct =
                val > 0 ? Math.max(10, Math.round((val / rhythmMax) * 100)) : 4;
              return (
                <div
                  key={bucket.key}
                  className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                >
                  <div className="flex w-full flex-1 items-end justify-center">
                    <div
                      className={`w-full max-w-[26px] rounded-t-sm transition-all ${
                        val === 0
                          ? "bg-[var(--sheet)]"
                          : isPeak
                            ? "bg-[var(--accent)]"
                            : "bg-[var(--rule)]"
                      }`}
                      style={{ height: `${heightPct}%` }}
                      title={`${bucket.label}: ${rhythmSeries.formatValue(val)}`}
                    />
                  </div>
                  <span
                    className={`mono truncate text-[9px] ${
                      isPeak ? "font-semibold text-[var(--ink)]" : "text-[var(--muted)]"
                    }`}
                  >
                    {bucket.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Bookshelf Mosaic & Standouts */}
      <section className="min-w-0 rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="lbl text-[var(--muted)]">Bookshelf Mosaic</span>
          <span className="mono text-[11px] text-[var(--muted)]">
            {summary.mosaicBooks.length}{" "}
            {summary.mosaicBooks.length === 1 ? "volume" : "volumes"}
          </span>
        </div>

        {summary.mosaicBooks.length === 0 ? (
          <p className="serif mt-3 text-sm italic text-[var(--muted)]">
            Start or finish a book to see its cover on this shelf.
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-6">
            {summary.mosaicBooks.map((book) => (
              <div key={book.id} className="min-w-0">
                <WrapUpBookThumb
                  book={book}
                  onClick={() => onOpenBook(book.id)}
                />
                <p className="serif mt-1 truncate text-xs" title={book.title}>
                  {book.title}
                </p>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {[
            {
              label: "Longest Book",
              book: summary.longestBook,
              detail: summary.longestBook
                ? `${formatCount(summary.longestBook.pages)} pages`
                : "No page count yet"
            },
            {
              label: "Shortest Book",
              book: summary.shortestBook,
              detail: summary.shortestBook
                ? `${formatCount(summary.shortestBook.pages)} pages`
                : "Single volume logged"
            },
            {
              label: "Favorite / Top Rated",
              book: summary.favoriteBook,
              detail: summary.favoriteBook?.rating
                ? `${summary.favoriteBook.rating}/5 ★`
                : summary.favoriteBook
                  ? "Marked favorite"
                  : "Rate a book to highlight"
            }
          ].map((item) => (
            <div
              key={item.label}
              className="min-w-0 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3"
            >
              <span className="lbl block text-[10px] text-[var(--accent)]">
                {item.label}
              </span>
              {item.book ? (
                <button
                  type="button"
                  onClick={() => onOpenBook(item.book!.id)}
                  className="serif mt-1 block max-w-full truncate text-left text-base italic hover:text-[var(--accent)]"
                >
                  {item.book.title}
                </button>
              ) : (
                <p className="serif mt-1 text-base italic text-[var(--muted)]">
                  —
                </p>
              )}
              <span className="mono text-[11px] text-[var(--muted)]">
                {item.detail}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 5. Lines You Kept */}
      <section className="min-w-0 rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="lbl text-[var(--muted)]">Lines You Kept</span>
          <span className="mono text-[11px] text-[var(--muted)]">
            {summary.totalHighlightsCount} highlights ·{" "}
            {summary.totalNotesCount} notes
          </span>
        </div>

        {summary.keptLines.length === 0 ? (
          <p className="serif mt-3 text-sm italic text-[var(--muted)]">
            Highlight a passage or save a margin note while reading to revisit
            your favorite lines here.
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {summary.keptLines.slice(0, 6).map((line) => (
              <div
                key={line.id}
                className="flex min-w-0 flex-col justify-between rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3.5"
              >
                <div>
                  <p className="serif line-clamp-4 text-sm leading-relaxed italic">
                    “{line.text}”
                  </p>
                  {line.notePreview && (
                    <p className="mt-2 border-l-2 border-[var(--accent)] pl-2 text-xs text-[var(--muted)]">
                      {line.notePreview}
                    </p>
                  )}
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--hairline)] pt-2">
                  <button
                    type="button"
                    onClick={() => onOpenBook(line.bookId)}
                    className="serif min-w-0 truncate text-left text-xs hover:text-[var(--accent)]"
                  >
                    {line.bookTitle}
                  </button>
                  {line.location && (
                    <span className="mono shrink-0 text-[10px] text-[var(--muted)]">
                      {line.location}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
