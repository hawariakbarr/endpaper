"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type TouchEvent
} from "react";
import {
  ArrowsClockwise,
  CaretLeft,
  CaretRight,
  Check,
  DownloadSimple,
  Moon,
  Pause,
  Play,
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
  getWrappedSlideVisual,
  loadCoverImagesForWrapUp,
  type WrapUpCardTheme,
  type WrapUpSlideId,
  type WrappedSlideVisual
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

const AUTO_PLAY_DURATION_MS = 7500;

const SLIDE_META: Array<{ id: WrapUpSlideId; label: string }> = [
  { id: "opening", label: "Opening" },
  { id: "persona", label: "Persona & Genres" },
  { id: "mosaic", label: "Bookshelf Mosaic" },
  { id: "rhythm", label: "Rhythm & Peak" },
  { id: "lines", label: "Lines You Kept" },
  { id: "poster", label: "Summary Poster" }
];

const THEME_CYCLE_ORDER: WrapUpCardTheme[] = ["wrapped", "paper", "night"];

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

interface ConfettiSpec {
  leftPct: number;
  topPct: number;
  width: number;
  height: number;
  shape: "rect" | "circle" | "spark";
  colorIndex: number;
  delaySec: number;
  durationSec: number;
  driftPx: number;
  rotDeg: number;
}

const CONFETTI_PIECES: ConfettiSpec[] = [
  { leftPct: 8, topPct: 4, width: 7, height: 11, shape: "rect", colorIndex: 0, delaySec: 0.02, durationSec: 3.2, driftPx: 18, rotDeg: 220 },
  { leftPct: 16, topPct: 8, width: 6, height: 6, shape: "circle", colorIndex: 1, delaySec: 0.14, durationSec: 3.5, driftPx: -14, rotDeg: 180 },
  { leftPct: 24, topPct: 2, width: 8, height: 8, shape: "spark", colorIndex: 2, delaySec: 0.08, durationSec: 3.1, driftPx: 12, rotDeg: 280 },
  { leftPct: 33, topPct: 6, width: 6, height: 10, shape: "rect", colorIndex: 3, delaySec: 0.22, durationSec: 3.7, driftPx: -18, rotDeg: -240 },
  { leftPct: 42, topPct: 3, width: 5, height: 5, shape: "circle", colorIndex: 0, delaySec: 0.11, durationSec: 3.3, driftPx: 16, rotDeg: 190 },
  { leftPct: 51, topPct: 5, width: 7, height: 11, shape: "rect", colorIndex: 2, delaySec: 0.28, durationSec: 3.6, driftPx: -12, rotDeg: 260 },
  { leftPct: 60, topPct: 2, width: 9, height: 9, shape: "spark", colorIndex: 1, delaySec: 0.06, durationSec: 3.4, driftPx: 20, rotDeg: -210 },
  { leftPct: 69, topPct: 7, width: 6, height: 10, shape: "rect", colorIndex: 3, delaySec: 0.19, durationSec: 3.8, driftPx: -16, rotDeg: 250 },
  { leftPct: 78, topPct: 4, width: 6, height: 6, shape: "circle", colorIndex: 0, delaySec: 0.25, durationSec: 3.2, driftPx: 14, rotDeg: 170 },
  { leftPct: 86, topPct: 6, width: 7, height: 11, shape: "rect", colorIndex: 2, delaySec: 0.1, durationSec: 3.5, driftPx: -20, rotDeg: -260 },
  { leftPct: 92, topPct: 3, width: 8, height: 8, shape: "spark", colorIndex: 1, delaySec: 0.31, durationSec: 3.4, driftPx: -10, rotDeg: 210 },
  { leftPct: 12, topPct: 16, width: 5, height: 9, shape: "rect", colorIndex: 2, delaySec: 0.35, durationSec: 3.9, driftPx: 22, rotDeg: 300 },
  { leftPct: 28, topPct: 14, width: 6, height: 6, shape: "circle", colorIndex: 3, delaySec: 0.42, durationSec: 3.6, driftPx: -14, rotDeg: 190 },
  { leftPct: 47, topPct: 12, width: 8, height: 8, shape: "spark", colorIndex: 0, delaySec: 0.38, durationSec: 3.3, driftPx: 10, rotDeg: -220 },
  { leftPct: 65, topPct: 15, width: 6, height: 10, shape: "rect", colorIndex: 1, delaySec: 0.45, durationSec: 3.7, driftPx: -18, rotDeg: 240 },
  { leftPct: 82, topPct: 13, width: 5, height: 5, shape: "circle", colorIndex: 3, delaySec: 0.29, durationSec: 3.5, driftPx: 15, rotDeg: 160 }
];

function nextTheme(current: WrapUpCardTheme): WrapUpCardTheme {
  const idx = THEME_CYCLE_ORDER.indexOf(current);
  return THEME_CYCLE_ORDER[(idx + 1) % THEME_CYCLE_ORDER.length];
}

function getThemeLabel(theme: WrapUpCardTheme): string {
  if (theme === "wrapped") return "Wrapped";
  if (theme === "paper") return "Paper";
  return "Night";
}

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

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return `rgba(245, 158, 11, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(245, 158, 11, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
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

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return reduced;
}

function useCountUp(
  target: number,
  resetKey: string,
  reducedMotion: boolean,
  durationMs = 650
): number {
  const [display, setDisplay] = useState(target);

  useEffect(() => {
    if (reducedMotion || target <= 0) {
      setDisplay(target);
      return;
    }

    let frameId = 0;
    let startTime: number | null = null;
    setDisplay(0);

    const tick = (now: number) => {
      if (startTime === null) startTime = now;
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = progress >= 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      setDisplay(Math.round(target * eased));
      if (progress < 1) {
        frameId = window.requestAnimationFrame(tick);
      } else {
        setDisplay(target);
      }
    };

    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [target, resetKey, reducedMotion, durationMs]);

  return reducedMotion ? target : display;
}

function staggerStyle(delayMs: number): CSSProperties {
  return { "--stagger-delay": `${delayMs}ms` } as CSSProperties;
}

function barDelayStyle(delayMs: number): CSSProperties {
  return { "--bar-delay": `${delayMs}ms` } as CSSProperties;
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
      className={`relative aspect-[2/3] w-full overflow-hidden rounded-[6px] shadow-[0_6px_16px_rgba(24,18,12,0.22)] transition-transform duration-200 ${
        onClick ? "group-hover:-translate-y-0.5" : ""
      } ${className}`}
      style={{
        backgroundColor: book.spineColor || "#2B4C7E",
        color: textColor,
        boxShadow:
          "inset 6px 0 10px rgba(0,0,0,0.24), 0 6px 14px rgba(12,8,20,0.26)"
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
            className={`serif relative z-10 line-clamp-3 w-full text-left leading-[1.1] italic [overflow-wrap:anywhere] ${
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

function WrappedCardDecorations({
  visual,
  confettiKey
}: {
  visual: WrappedSlideVisual;
  confettiKey: string;
}) {
  const confettiColors = [
    visual.accent,
    visual.orbColors[0],
    visual.orbColors[1],
    "#FFFDF9"
  ];

  return (
    <>
      {/* Animated Glowing Aura Orbs */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div
          className="wrap-up-aura-orb absolute -top-16 -right-14 h-56 w-56 rounded-full opacity-55 blur-3xl"
          style={
            {
              background: `radial-gradient(circle, ${visual.orbColors[0]} 0%, transparent 72%)`,
              "--orb-duration": "12s",
              "--orb-delay": "0s"
            } as CSSProperties
          }
        />
        <div
          className="wrap-up-aura-orb absolute -bottom-20 -left-16 h-64 w-64 rounded-full opacity-50 blur-3xl"
          style={
            {
              background: `radial-gradient(circle, ${visual.orbColors[1]} 0%, transparent 72%)`,
              "--orb-duration": "14s",
              "--orb-delay": "-3s"
            } as CSSProperties
          }
        />
        <div
          className="wrap-up-aura-orb absolute top-1/2 left-1/2 h-44 w-44 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-35 blur-3xl"
          style={
            {
              background: `radial-gradient(circle, ${visual.orbColors[2]} 0%, transparent 70%)`,
              "--orb-duration": "10s",
              "--orb-delay": "-5s"
            } as CSSProperties
          }
        />
      </div>

      {/* Sweeping Decorative SVG Ribbon Curves */}
      {visual.hasRibbons && (
        <svg
          aria-hidden="true"
          viewBox="0 0 360 640"
          fill="none"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-25"
        >
          <path
            d="M-30 110 C 75 50, 175 190, 390 125"
            stroke={visual.accent}
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.7"
          />
          <path
            d="M-40 135 C 90 85, 195 225, 395 160"
            stroke="#FFFDF9"
            strokeWidth="1.2"
            strokeLinecap="round"
            opacity="0.45"
          />
          <path
            d="M-35 510 C 110 445, 220 580, 400 495"
            stroke={visual.orbColors[1]}
            strokeWidth="2.4"
            strokeLinecap="round"
            opacity="0.6"
          />
          <path
            d="M-25 538 C 120 480, 235 602, 395 528"
            stroke="#FFFDF9"
            strokeWidth="1"
            strokeLinecap="round"
            opacity="0.35"
          />
        </svg>
      )}

      {/* Celebratory Confetti / Sparkle Burst on Slide 1 & Slide 6 */}
      {visual.hasConfetti && (
        <div
          key={confettiKey}
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-56 overflow-hidden"
        >
          {CONFETTI_PIECES.map((piece, idx) => {
            const color = confettiColors[piece.colorIndex % confettiColors.length];
            const pieceStyle = {
              left: `${piece.leftPct}%`,
              top: `${piece.topPct}%`,
              width: `${piece.width}px`,
              height: `${piece.height}px`,
              "--confetti-delay": `${piece.delaySec}s`,
              "--confetti-duration": `${piece.durationSec}s`,
              "--confetti-drift": `${piece.driftPx}px`,
              "--confetti-rot": `${piece.rotDeg}deg`
            } as CSSProperties;

            if (piece.shape === "spark") {
              return (
                <svg
                  key={idx}
                  viewBox="0 0 12 12"
                  className="wrap-up-confetti-piece absolute"
                  style={pieceStyle}
                >
                  <path
                    d="M6 0 L7.4 4.6 L12 6 L7.4 7.4 L6 12 L4.6 7.4 L0 6 L4.6 4.6 Z"
                    fill={color}
                  />
                </svg>
              );
            }

            return (
              <span
                key={idx}
                className={`wrap-up-confetti-piece absolute ${
                  piece.shape === "circle" ? "rounded-full" : "rounded-[2px]"
                }`}
                style={{
                  ...pieceStyle,
                  backgroundColor: color
                }}
              />
            );
          })}
        </div>
      )}
    </>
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
  const prefersReducedMotion = usePrefersReducedMotion();

  const [period, setPeriod] = useState<WrapUpPeriod>(() => ({
    kind: "year",
    year: currentYear
  }));
  const [mode, setMode] = useState<WrapUpMode>("story");
  const [cardTheme, setCardTheme] = useState<WrapUpCardTheme>("wrapped");
  const [slideIndex, setSlideIndex] = useState(0);
  const [keptLineIndex, setKeptLineIndex] = useState(0);

  const [isAutoPlaying, setIsAutoPlaying] = useState(true);
  const [isHoldPaused, setIsHoldPaused] = useState(false);
  const [slideProgress, setSlideProgress] = useState(0);

  const [goalDraft, setGoalDraft] = useState(String(settings.yearlyGoal));
  const [savingGoal, setSavingGoal] = useState(false);
  const [goalNotice, setGoalNotice] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const pointerDownAtRef = useRef<number>(0);
  const elapsedMsRef = useRef<number>(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setGoalDraft(String(settings.yearlyGoal));
  }, [settings.yearlyGoal]);

  useEffect(() => {
    if (prefersReducedMotion) {
      setIsAutoPlaying(false);
    }
  }, [prefersReducedMotion]);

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
  const periodSlug = getPeriodFileSlug(period);
  const palette = useMemo(() => getWrapUpPalette(cardTheme), [cardTheme]);
  const wrappedVisual = useMemo(
    () => getWrappedSlideVisual(activeSlide, summary.readingAura),
    [activeSlide, summary.readingAura]
  );

  const effectiveSlidePalette = useMemo(() => {
    if (cardTheme !== "wrapped") return palette;
    return {
      ...palette,
      bg: wrappedVisual.gradientStops[0],
      sheet: wrappedVisual.surface,
      surface: "rgba(255, 255, 255, 0.16)",
      ink: wrappedVisual.ink,
      muted: wrappedVisual.muted,
      accent: wrappedVisual.accent,
      accentSoft: wrappedVisual.accentSoft,
      cobalt: summary.readingAura.primaryHex,
      cobaltSoft: hexToRgba(summary.readingAura.primaryHex, 0.24),
      terracotta: wrappedVisual.accent,
      terracottaSoft: wrappedVisual.accentSoft,
      sage: summary.readingAura.secondaryHex,
      sageSoft: hexToRgba(summary.readingAura.secondaryHex, 0.24),
      amber: "#FDE047",
      hairline: wrappedVisual.surfaceBorder,
      ruleStrong: "rgba(255, 255, 255, 0.34)"
    };
  }, [cardTheme, palette, wrappedVisual, summary.readingAura]);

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

  // Reset auto-play progress whenever slide, period, mode, or open changes
  useEffect(() => {
    elapsedMsRef.current = 0;
    setSlideProgress(0);
  }, [slideIndex, periodSlug, mode, open]);

  // Smooth 7.5s/slide Auto-Play loop (pauses on hold, toggle, reduced motion, or final Slide 6)
  const isFinalSlide = slideIndex >= SLIDE_META.length - 1;
  const shouldTickAutoPlay =
    open &&
    mode === "story" &&
    isAutoPlaying &&
    !isHoldPaused &&
    !prefersReducedMotion &&
    !isFinalSlide;

  useEffect(() => {
    if (!shouldTickAutoPlay) return;
    let rafId = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(120, Math.max(0, now - lastTime));
      lastTime = now;
      elapsedMsRef.current += dt;
      const ratio = Math.min(1, elapsedMsRef.current / AUTO_PLAY_DURATION_MS);
      setSlideProgress(ratio);

      if (elapsedMsRef.current >= AUTO_PLAY_DURATION_MS) {
        elapsedMsRef.current = 0;
        setSlideProgress(0);
        setSlideIndex((idx) => Math.min(SLIDE_META.length - 1, idx + 1));
        return;
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [shouldTickAutoPlay]);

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
      } else if (e.key === " ") {
        e.preventDefault();
        setIsAutoPlaying((playing) => !playing);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, mode, goPrevSlide, goNextSlide]);

  if (!open) return null;

  const headerTitle = getPeriodHeaderTitle(period, summary);
  const canWebShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";
  const isStoryMode = mode === "story";
  const isWrappedCard = cardTheme === "wrapped";
  const slideAnimKey = `${activeSlide}-${periodSlug}-${cardTheme}`;
  const isActivelyAutoPlaying = isAutoPlaying && !isFinalSlide && !prefersReducedMotion;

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

  const handleToggleAutoPlay = () => {
    if (isFinalSlide && !isAutoPlaying) {
      setSlideIndex(0);
      setIsAutoPlaying(true);
      return;
    }
    if (isFinalSlide && isAutoPlaying) {
      setSlideIndex(0);
      elapsedMsRef.current = 0;
      setSlideProgress(0);
      return;
    }
    setIsAutoPlaying((playing) => !playing);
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

  const handleCardPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, [data-interactive]")) {
      return;
    }
    pointerDownAtRef.current = Date.now();
    setIsHoldPaused(true);
  };

  const handleCardPointerRelease = () => {
    setIsHoldPaused(false);
  };

  const handleCardEdgeClick = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, [data-interactive]")) {
      return;
    }
    if (
      pointerDownAtRef.current > 0 &&
      Date.now() - pointerDownAtRef.current > 260
    ) {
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

  const stageAmbientBg = isStoryMode
    ? {
        backgroundImage: `radial-gradient(circle at 18% 12%, ${hexToRgba(
          wrappedVisual.orbColors[0],
          isWrappedCard ? 0.36 : 0.16
        )}, transparent 48%), radial-gradient(circle at 82% 85%, ${hexToRgba(
          wrappedVisual.orbColors[1],
          isWrappedCard ? 0.34 : 0.14
        )}, transparent 52%), linear-gradient(165deg, #09070F 0%, #110C1B 52%, #07060B 100%)`
      }
    : undefined;

  const cardSurfaceStyle: CSSProperties = isWrappedCard
    ? {
        backgroundImage: `linear-gradient(150deg, ${wrappedVisual.gradientStops[0]} 0%, ${wrappedVisual.gradientStops[1]} 52%, ${wrappedVisual.gradientStops[2]} 100%)`,
        color: wrappedVisual.ink,
        borderColor: wrappedVisual.surfaceBorder,
        boxShadow: `0 24px 56px rgba(0, 0, 0, 0.52), 0 0 0 1px ${wrappedVisual.surfaceBorder}`
      }
    : {
        backgroundColor: palette.bg,
        color: palette.ink,
        borderColor: palette.hairline,
        boxShadow: "0 20px 48px rgba(0, 0, 0, 0.38)"
      };

  const renderThemeIcon = () => {
    if (cardTheme === "wrapped") return <Sparkle size={13} weight="fill" />;
    if (cardTheme === "paper") return <Sun size={13} />;
    return <Moon size={13} />;
  };

  return (
    <div
      data-modal="true"
      data-testid="wrap-up-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wrap-up-modal-heading"
      className={`fixed inset-0 z-[78] flex items-center justify-center backdrop-blur-sm ${
        isStoryMode ? "bg-black/80 p-0 sm:p-4" : "bg-black/45 p-2 sm:p-4"
      }`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-theme={cardTheme}
        style={stageAmbientBg}
        className={
          isStoryMode
            ? "relative flex h-[100dvh] w-full max-w-full flex-col overflow-hidden text-white shadow-[0_24px_80px_rgba(0,0,0,0.65)] sm:h-auto sm:max-h-[95dvh] sm:max-w-4xl sm:rounded-3xl sm:border sm:border-white/15"
            : "stationery-card flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden bg-[var(--paper)] text-[var(--ink)]"
        }
      >
        {/* Top Bar & Controls */}
        <header
          className={
            isStoryMode
              ? "wrap-up-modal-header relative z-20 shrink-0 border-b border-white/10 bg-black/25 px-3 py-2.5 backdrop-blur-md sm:px-5 sm:py-3.5"
              : "wrap-up-modal-header shrink-0 border-b border-[var(--hairline)] bg-[var(--sheet)] px-3.5 py-3 sm:px-6 sm:py-4"
          }
        >
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0">
              <span
                className={`lbl inline-flex items-center gap-1.5 ${
                  isStoryMode ? "text-amber-300" : "text-[var(--accent)]"
                }`}
              >
                <Sparkle size={12} weight="fill" />
                READING WRAP-UP
              </span>
              <h2
                id="wrap-up-modal-heading"
                className="serif mt-0.5 truncate text-lg font-normal tracking-[-0.02em] sm:text-2xl"
              >
                {headerTitle}
              </h2>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {isStoryMode && (
                <button
                  type="button"
                  data-testid="wrap-up-autoplay-toggle"
                  onClick={handleToggleAutoPlay}
                  aria-pressed={isActivelyAutoPlaying}
                  aria-label={
                    isActivelyAutoPlaying
                      ? "Pause story auto-play"
                      : isFinalSlide
                        ? "Replay story auto-play"
                        : "Play story auto-play"
                  }
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-white/20 bg-white/10 px-2.5 text-[11px] font-medium text-white backdrop-blur-md transition-colors hover:bg-white/20"
                >
                  {isActivelyAutoPlaying ? (
                    <Pause size={12} weight="fill" />
                  ) : (
                    <Play size={12} weight="fill" />
                  )}
                  <span className="hidden sm:inline">
                    {isActivelyAutoPlaying ? "Pause" : isFinalSlide ? "Replay" : "Play"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                className={
                  isStoryMode
                    ? "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white backdrop-blur-md transition-colors hover:bg-white/20"
                    : "box-btn h-8 w-8 shrink-0 px-0"
                }
                aria-label="Close reading wrap-up"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Controls Bar */}
          <div className="wrap-up-modal-controls mt-2.5 flex min-w-0 flex-wrap items-center justify-between gap-2">
            {/* Period Switcher + Sub-selector */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="Wrap-up period type"
                className={
                  isStoryMode
                    ? "inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-full border border-white/15 bg-white/10 p-0.5 backdrop-blur-md"
                    : "inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                }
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
                        isStoryMode
                          ? active
                            ? "bg-white text-neutral-950 shadow-xs"
                            : "text-white/75 hover:text-white"
                          : active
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
                  className={
                    isStoryMode
                      ? "mono h-7 max-w-full min-w-0 rounded-full border border-white/20 bg-white/10 px-2.5 text-xs text-white backdrop-blur-md focus:border-white/50 sm:h-8"
                      : "stationery-input mono h-8 max-w-full min-w-0 rounded-full px-3 text-xs"
                  }
                >
                  {yearOptions.map((y) => (
                    <option
                      key={y}
                      value={y}
                      className={isStoryMode ? "bg-[#14111C] text-white" : undefined}
                    >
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
                  className={
                    isStoryMode
                      ? "h-7 max-w-[160px] min-w-0 rounded-full border border-white/20 bg-white/10 px-2.5 text-xs text-white backdrop-blur-md focus:border-white/50 sm:h-8"
                      : "stationery-input h-8 max-w-[175px] min-w-0 rounded-full px-3 text-xs"
                  }
                >
                  {monthOptions.map((m) => (
                    <option
                      key={m}
                      value={m}
                      className={isStoryMode ? "bg-[#14111C] text-white" : undefined}
                    >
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
                className={
                  isStoryMode
                    ? "inline-flex items-center gap-0.5 rounded-full border border-white/15 bg-white/10 p-0.5 backdrop-blur-md"
                    : "inline-flex items-center gap-0.5 rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                }
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "story"}
                  data-testid="wrap-up-mode-story"
                  onClick={() => setMode("story")}
                  className={`lbl rounded-full px-2.5 py-1 text-[11px] transition-colors ${
                    isStoryMode
                      ? "bg-white text-neutral-950"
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
                    isStoryMode
                      ? "text-white/75 hover:text-white"
                      : "bg-[var(--ink)] text-[var(--sheet)]"
                  }`}
                >
                  Overview
                </button>
              </div>

              <button
                type="button"
                data-testid="wrap-up-theme-toggle"
                onClick={() => setCardTheme((t) => nextTheme(t))}
                aria-label={`Switch wrap-up card theme (current: ${getThemeLabel(cardTheme)})`}
                className={
                  isStoryMode
                    ? "lbl inline-flex h-7 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 text-[11px] text-white backdrop-blur-md transition-colors hover:bg-white/20 sm:h-8"
                    : "box-btn lbl h-8 min-h-0 px-2.5 text-[11px]"
                }
              >
                {renderThemeIcon()}
                <span>{getThemeLabel(cardTheme)}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Scrollable Body */}
        <div
          className={`min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain ${
            isStoryMode ? "px-2.5 py-3 sm:px-6 sm:py-5" : "p-3 sm:p-6"
          }`}
        >
          {exportNotice && (
            <div
              role="status"
              className={
                isStoryMode
                  ? "mx-auto mb-3 flex max-w-xl items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-medium text-white backdrop-blur-md"
                  : "mx-auto mb-3 flex max-w-xl items-center gap-2 rounded-xl border border-[var(--hairline)] bg-[var(--cobalt-soft)] px-3.5 py-2 text-xs font-medium text-[var(--cobalt)]"
              }
            >
              <Check size={13} weight="bold" />
              <span className="min-w-0 break-words">{exportNotice}</span>
            </div>
          )}

          {isStoryMode ? (
            <div className="mx-auto flex w-full max-w-2xl min-w-0 flex-col items-center gap-2.5 sm:gap-3">
              {/* Segmented Top Progress Bar with Live Auto-Play Fill */}
              <div
                className="grid w-full max-w-[390px] grid-cols-6 gap-1.5"
                role="tablist"
                aria-label="Story slides"
              >
                {SLIDE_META.map((item, idx) => {
                  const isActive = idx === slideIndex;
                  const isVisited = idx < slideIndex;
                  const fillWidth = isVisited
                    ? "100%"
                    : isActive
                      ? isFinalSlide || !isAutoPlaying || prefersReducedMotion
                        ? "100%"
                        : `${Math.round(slideProgress * 1000) / 10}%`
                      : "0%";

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
                      <span className="relative block h-1.5 w-full overflow-hidden rounded-full bg-white/20 transition-colors group-hover:bg-white/30">
                        <span
                          className="block h-full rounded-full"
                          style={{
                            width: fillWidth,
                            backgroundColor: isActive
                              ? isWrappedCard
                                ? wrappedVisual.accent
                                : "#FFFDF9"
                              : "rgba(255, 253, 249, 0.72)"
                          }}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Stage: Prev button + 9:16 Live Story Card + Next button */}
              <div className="flex w-full min-w-0 flex-wrap items-center justify-center gap-2 sm:flex-nowrap sm:gap-4">
                {/* Live 9:16 Story Card */}
                <div className="order-1 flex w-full min-w-0 justify-center sm:order-2 sm:w-auto sm:flex-1 sm:max-w-[390px]">
                  <div
                    data-testid={`wrap-up-slide-${activeSlide}`}
                    onClick={handleCardEdgeClick}
                    onPointerDown={handleCardPointerDown}
                    onPointerUp={handleCardPointerRelease}
                    onPointerCancel={handleCardPointerRelease}
                    onPointerLeave={handleCardPointerRelease}
                    onTouchStart={handleTouchStart}
                    onTouchEnd={handleTouchEnd}
                    style={cardSurfaceStyle}
                    className="wrap-up-story-card relative flex aspect-[9/16] w-full max-w-[390px] min-w-0 flex-col justify-between overflow-hidden rounded-[22px] border p-4 select-none sm:p-5"
                  >
                    {isWrappedCard ? (
                      <WrappedCardDecorations
                        visual={wrappedVisual}
                        confettiKey={`${activeSlide}-${periodSlug}`}
                      />
                    ) : (
                      /* Subtle inner double press rule for Paper & Night */
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-2.5 rounded-xl border"
                        style={{ borderColor: palette.hairline }}
                      />
                    )}

                    {/* Card Header */}
                    <div
                      className="relative z-10 flex min-w-0 items-center justify-between gap-2 border-b pb-2.5"
                      style={{ borderColor: effectiveSlidePalette.hairline }}
                    >
                      <span
                        className="mono truncate text-[9px] font-semibold tracking-[0.16em] uppercase"
                        style={{ color: effectiveSlidePalette.muted }}
                      >
                        ENDPAPER · READING WRAP-UP
                      </span>
                      <span
                        className="mono shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-semibold tracking-[0.1em] uppercase"
                        style={{
                          backgroundColor: effectiveSlidePalette.accentSoft,
                          borderColor: effectiveSlidePalette.accent,
                          color: effectiveSlidePalette.accent
                        }}
                      >
                        {summary.periodLabel}
                      </span>
                    </div>

                    {/* Active Slide Content (keyed to replay kinetic stagger & bars cleanly) */}
                    <div
                      key={slideAnimKey}
                      className="wrap-up-story-card-body relative z-10 flex min-h-0 min-w-0 flex-1 flex-col justify-center py-2"
                    >
                      <StorySlideContent
                        slide={activeSlide}
                        summary={summary}
                        palette={effectiveSlidePalette}
                        isWrapped={isWrappedCard}
                        animKey={slideAnimKey}
                        reducedMotion={prefersReducedMotion}
                        keptLineIndex={safeKeptLineIndex}
                        onCycleLine={() => setKeptLineIndex((i) => i + 1)}
                        onOpenBook={openBookById}
                      />
                    </div>

                    {/* Card Footer */}
                    <div
                      className="relative z-10 flex items-center justify-between gap-2 border-t pt-2"
                      style={{ borderColor: effectiveSlidePalette.hairline }}
                    >
                      <span
                        className="mono truncate text-[8.5px] tracking-[0.18em] uppercase"
                        style={{ color: effectiveSlidePalette.muted }}
                      >
                        {isHoldPaused
                          ? "PAUSED · RELEASE TO CONTINUE"
                          : isWrappedCard
                            ? `ENDPAPER · ${wrappedVisual.vibeLabel.toUpperCase()}`
                            : "ENDPAPER · QUIET PAGES"}
                      </span>
                      <span
                        className="mono shrink-0 text-[9px]"
                        style={{ color: effectiveSlidePalette.muted }}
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
                  className="order-2 inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full border border-white/20 bg-white/10 px-3 text-white backdrop-blur-md transition-colors hover:bg-white/20 disabled:opacity-30 sm:order-1 sm:h-10 sm:w-10 sm:px-0"
                >
                  <CaretLeft size={16} weight="bold" />
                  <span className="lbl text-[11px] sm:hidden">Prev</span>
                </button>

                <span className="lbl order-3 px-1 text-[11px] text-white/75 sm:hidden">
                  {SLIDE_META[slideIndex]?.label}
                </span>

                <button
                  type="button"
                  data-testid="wrap-up-next-slide"
                  onClick={goNextSlide}
                  disabled={isFinalSlide}
                  aria-label="Next slide"
                  className="order-4 inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full border border-white/20 bg-white/10 px-3 text-white backdrop-blur-md transition-colors hover:bg-white/20 disabled:opacity-30 sm:order-3 sm:h-10 sm:w-10 sm:px-0"
                >
                  <span className="lbl text-[11px] sm:hidden">Next</span>
                  <CaretRight size={16} weight="bold" />
                </button>
              </div>

              {/* Bottom Export Bar */}
              <div className="flex w-full max-w-[390px] min-w-0 flex-wrap items-center justify-center gap-2 pt-0.5 pb-2 sm:pb-0">
                <button
                  type="button"
                  data-testid="wrap-up-export-png"
                  disabled={exporting}
                  onClick={() => void handleExportPng(activeSlide)}
                  className="lbl inline-flex min-h-[38px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-white px-4 py-2 text-[11px] font-semibold text-neutral-950 shadow-[0_10px_24px_rgba(0,0,0,0.32)] transition-transform hover:bg-white/92 disabled:opacity-50"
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
                    className="lbl inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3.5 py-2 text-[11px] text-white backdrop-blur-md transition-colors hover:bg-white/20 disabled:opacity-50"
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
  isWrapped,
  animKey,
  reducedMotion,
  keptLineIndex,
  onCycleLine,
  onOpenBook
}: {
  slide: WrapUpSlideId;
  summary: WrapUpSummary;
  palette: ReturnType<typeof getWrapUpPalette>;
  isWrapped: boolean;
  animKey: string;
  reducedMotion: boolean;
  keptLineIndex: number;
  onCycleLine: () => void;
  onOpenBook: (bookId: string) => void;
}) {
  const useInProgress =
    summary.booksFinished === 0 && summary.booksInProgress > 0;
  const heroBooksTarget = useInProgress
    ? summary.booksInProgress
    : summary.booksFinished;

  const animatedHeroBooks = useCountUp(heroBooksTarget, animKey, reducedMotion);
  const animatedPages = useCountUp(
    summary.totalPagesRead,
    animKey,
    reducedMotion
  );
  const animatedStreak = useCountUp(
    summary.longestStreakDays,
    animKey,
    reducedMotion
  );

  const glassClass = isWrapped ? "backdrop-blur-md" : "";

  if (slide === "opening") {
    const heroUnit = useInProgress
      ? heroBooksTarget === 1
        ? "BOOK IN PROGRESS"
        : "BOOKS IN PROGRESS"
      : heroBooksTarget === 1
        ? "BOOK FINISHED"
        : "BOOKS FINISHED";
    const pagesLabel = summary.isEarlyReader
      ? "Pages turned so far"
      : "Pages turned";

    return (
      <div className="flex min-w-0 flex-col items-center justify-center gap-2.5 text-center">
        <span
          className="wrap-up-stagger mono rounded-full border px-2.5 py-0.5 text-[9.5px] font-semibold tracking-[0.14em] uppercase"
          style={{
            ...staggerStyle(40),
            backgroundColor: palette.accentSoft,
            borderColor: palette.accent,
            color: palette.accent
          }}
        >
          {summary.periodSubLabel}
        </span>

        <div className="wrap-up-stagger min-w-0" style={staggerStyle(110)}>
          <p
            className="serif text-sm italic sm:text-base"
            style={{ color: palette.muted }}
          >
            {summary.funFacts.headlineHook}
          </p>
          <p className="serif mt-1 text-6xl leading-none font-normal tracking-tight sm:text-7xl">
            {animatedHeroBooks}
          </p>
          <p
            className="mono mt-1.5 text-[10px] font-semibold tracking-[0.2em] uppercase"
            style={{ color: palette.accent }}
          >
            {heroUnit}
          </p>
          <p
            className="serif mt-0.5 text-xs italic sm:text-sm"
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
          className={`wrap-up-stagger grid w-full grid-cols-2 divide-x rounded-xl border p-2.5 ${glassClass}`}
          style={{
            ...staggerStyle(190),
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
            <p className="serif mt-0.5 text-2xl leading-tight">
              {formatCount(animatedPages)}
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
            <p className="serif mt-0.5 text-2xl leading-tight">
              {summary.totalHoursFormatted}
            </p>
          </div>
        </div>

        {/* Playful Stack Comparison Callout */}
        <div
          className={`wrap-up-stagger w-full rounded-xl border px-3 py-2 text-center ${glassClass}`}
          style={{
            ...staggerStyle(250),
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <p className="serif text-xs leading-snug italic">
            {summary.funFacts.stackComparison}
          </p>
        </div>

        {/* Yearly Goal Bar */}
        {summary.yearlyGoal > 0 && (
          <div
            className={`wrap-up-stagger w-full rounded-xl border p-2.5 text-left ${glassClass}`}
            style={{
              ...staggerStyle(310),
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
              className="mt-1.5 h-2 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: palette.surface }}
            >
              <div
                className="wrap-up-bar-grow h-full rounded-full"
                style={{
                  ...barDelayStyle(280),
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
    const personaColor = isWrapped
      ? palette.accent
      : summary.persona.accent === "cobalt"
        ? palette.cobalt
        : summary.persona.accent === "sage"
          ? palette.sage
          : palette.terracotta;
    const personaSoft = isWrapped
      ? palette.accentSoft
      : summary.persona.accent === "cobalt"
        ? palette.cobaltSoft
        : summary.persona.accent === "sage"
          ? palette.sageSoft
          : palette.terracottaSoft;
    const barColors = isWrapped
      ? [
          summary.readingAura.tertiaryHex,
          "#FFFDF9",
          summary.readingAura.secondaryHex,
          "#FDE047"
        ]
      : [personaColor, palette.sage, palette.cobalt, palette.amber];

    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="wrap-up-stagger text-center" style={staggerStyle(40)}>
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
          <h3 className="serif mt-1.5 text-2xl leading-tight font-normal italic sm:text-[26px]">
            {summary.persona.title}
          </h3>
          <p
            className="serif mt-1 text-xs leading-snug sm:text-sm"
            style={{ color: palette.muted }}
          >
            {summary.persona.tagline}
          </p>
        </div>

        {/* Dynamic Reading Aura Pill */}
        <div
          className={`wrap-up-stagger flex items-center gap-2.5 rounded-xl border px-3 py-2.5 ${glassClass}`}
          style={{
            ...staggerStyle(120),
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <span
            aria-hidden="true"
            className="h-8 w-8 shrink-0 rounded-full border border-white/30 shadow-sm"
            style={{
              background: `radial-gradient(circle at 30% 30%, ${summary.readingAura.tertiaryHex} 0%, ${summary.readingAura.primaryHex} 52%, ${summary.readingAura.secondaryHex} 100%)`
            }}
          />
          <div className="min-w-0 text-left">
            <span
              className="mono block text-[8.5px] font-semibold tracking-[0.14em] uppercase"
              style={{ color: palette.accent }}
            >
              READING AURA · {summary.readingAura.label}
            </span>
            <p
              className="serif line-clamp-2 text-xs leading-snug"
              style={{ color: palette.muted }}
            >
              {summary.readingAura.moodDescription}
            </p>
          </div>
        </div>

        {/* Top Genres with Growing Bars */}
        <div
          className={`wrap-up-stagger rounded-xl border p-3 ${glassClass}`}
          style={{
            ...staggerStyle(200),
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <div
            className="flex items-center justify-between border-b pb-1.5"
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
              className="serif py-5 text-center text-sm italic"
              style={{ color: palette.muted }}
            >
              Genres will appear here as books join your shelf.
            </p>
          ) : (
            <div className="mt-2.5 flex flex-col gap-2">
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
                      className="wrap-up-bar-grow h-full rounded-full"
                      style={{
                        ...barDelayStyle(180 + idx * 80),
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
        <div className="wrap-up-stagger text-center" style={staggerStyle(40)}>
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
            className={`wrap-up-stagger rounded-xl border border-dashed px-4 py-8 text-center ${glassClass}`}
            style={{
              ...staggerStyle(120),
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
            className={`wrap-up-stagger mx-auto grid w-full max-w-[270px] ${gridCols} gap-2 sm:gap-2.5`}
            style={staggerStyle(120)}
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
          className={`wrap-up-stagger grid grid-cols-3 divide-x rounded-xl border p-2.5 text-center ${glassClass}`}
          style={{
            ...staggerStyle(220),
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
      <div className="flex min-w-0 flex-col gap-2.5">
        <div className="wrap-up-stagger text-center" style={staggerStyle(40)}>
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
          className={`wrap-up-stagger rounded-xl border p-3 ${glassClass}`}
          style={{
            ...staggerStyle(110),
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
              className="serif py-8 text-center text-sm italic"
              style={{ color: palette.muted }}
            >
              Log a reading session to chart your rhythm.
            </p>
          ) : (
            <div className="mt-3 flex h-32 items-end justify-between gap-1">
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
                        className="wrap-up-bar-grow-y w-full max-w-[18px] rounded-t-sm"
                        style={{
                          ...barDelayStyle(120 + idx * 35),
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
          className={`wrap-up-stagger grid grid-cols-3 divide-x rounded-xl border p-2.5 text-center ${glassClass}`}
          style={{
            ...staggerStyle(200),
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
            <p className="serif mt-0.5 text-lg">{animatedStreak}d</p>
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
              {summary.pagesPerHour !== null
                ? `${summary.pagesPerHour} p/h`
                : "—"}
            </p>
          </div>
        </div>

        {/* Playful Time Comparison Pill */}
        <div
          className={`wrap-up-stagger rounded-xl border px-3 py-2 text-center ${glassClass}`}
          style={{
            ...staggerStyle(270),
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <p className="serif text-xs leading-snug italic">
            {summary.funFacts.timeComparison}
          </p>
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
        <div className="wrap-up-stagger text-center" style={staggerStyle(40)}>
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
              {summary.totalHighlightsCount} highlights ·{" "}
              {summary.totalNotesCount} notes
            </span>
          </div>
        </div>

        <div
          className={`wrap-up-stagger flex min-h-[245px] flex-col justify-between rounded-xl border p-4 ${glassClass}`}
          style={{
            ...staggerStyle(130),
            backgroundColor: palette.sheet,
            borderColor: palette.hairline
          }}
        >
          <div
            className="flex items-center justify-between gap-2 border-b pb-2"
            style={{ borderColor: palette.hairline }}
          >
            <span
              className="mono shrink-0 text-[9px] font-semibold tracking-[0.14em] uppercase"
              style={{ color: palette.muted }}
            >
              {kindLabel}
            </span>
            {line?.location && (
              <span
                className="mono max-w-[55%] truncate text-[9px] tracking-[0.1em] uppercase"
                style={{ color: palette.muted }}
              >
                {line.location}
              </span>
            )}
          </div>

          {line ? (
            <div className="my-auto min-w-0 py-3">
              <p className="serif line-clamp-6 text-base leading-relaxed italic [overflow-wrap:anywhere] sm:text-[17px]">
                “{line.text}”
              </p>
              {line.notePreview && (
                <p
                  className="serif mt-2.5 line-clamp-2 rounded-lg border-l-2 px-2.5 py-1.5 text-xs [overflow-wrap:anywhere]"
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
                {summary.funFacts.highlightTagline}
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
  const posterBookLabel = useInProgress ? "In progress" : "Books finished";
  const posterPagesLabel = summary.isEarlyReader
    ? "Pages turned so far"
    : "Pages turned";

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="wrap-up-stagger text-center" style={staggerStyle(40)}>
        <span
          className="mono text-[9px] font-semibold tracking-[0.16em] uppercase"
          style={{ color: palette.accent }}
        >
          {summary.periodSubLabel} · KEEPSAKE POSTER
        </span>
        <h3 className="serif mt-0.5 text-xl italic">{summary.periodLabel}</h3>
      </div>

      {stripBooks.length > 0 && (
        <div
          className="wrap-up-stagger mx-auto grid w-full max-w-[270px] grid-cols-5 gap-1.5"
          style={staggerStyle(100)}
        >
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
        className={`wrap-up-stagger grid grid-cols-2 gap-px overflow-hidden rounded-xl border ${glassClass}`}
        style={{
          ...staggerStyle(160),
          backgroundColor: palette.hairline,
          borderColor: palette.hairline
        }}
      >
        {[
          { label: posterBookLabel, value: String(animatedHeroBooks) },
          {
            label: posterPagesLabel,
            value: formatCount(animatedPages)
          },
          { label: "Time in pages", value: summary.totalHoursFormatted },
          {
            label: "Longest streak",
            value: `${animatedStreak}d`
          }
        ].map((cell) => (
          <div
            key={cell.label}
            className="min-w-0 p-2 text-center"
            style={{
              backgroundColor: isWrapped ? "rgba(12, 11, 18, 0.56)" : palette.sheet
            }}
          >
            <span
              className="mono block truncate text-[8.5px] tracking-[0.12em] uppercase"
              style={{ color: palette.muted }}
            >
              {cell.label}
            </span>
            <span className="serif mt-0.5 block text-lg sm:text-xl">
              {cell.value}
            </span>
          </div>
        ))}
      </div>

      {/* Top Genre + Lines Kept */}
      <div
        className="wrap-up-stagger grid grid-cols-2 gap-2"
        style={staggerStyle(220)}
      >
        <div
          className={`min-w-0 rounded-xl border p-2 text-center ${glassClass}`}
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
          className={`min-w-0 rounded-xl border p-2 text-center ${glassClass}`}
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

      {/* Persona + Reading Aura Pill */}
      <div
        className={`wrap-up-stagger rounded-xl border px-3 py-2 ${glassClass}`}
        style={{
          ...staggerStyle(280),
          backgroundColor: palette.sheet,
          borderColor: palette.accent
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="mono text-[8.5px] font-semibold tracking-[0.14em] uppercase"
            style={{ color: palette.accent }}
          >
            READING PERSONA
          </span>
          <span className="inline-flex min-w-0 items-center gap-1 rounded-full border border-white/20 px-2 py-0.5">
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full"
              style={{
                background: `linear-gradient(135deg, ${summary.readingAura.primaryHex}, ${summary.readingAura.secondaryHex})`
              }}
            />
            <span
              className="mono truncate text-[8px] font-medium uppercase"
              style={{ color: palette.muted }}
            >
              {summary.readingAura.label}
            </span>
          </span>
        </div>
        <p className="serif mt-0.5 truncate text-base italic">
          {summary.persona.title}
        </p>
        <p
          className="serif line-clamp-1 text-xs"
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
      {/* 0. Vibrant Reading Aura Hero Banner */}
      <section
        data-testid="wrap-up-aura-banner"
        className="relative overflow-hidden rounded-2xl border border-white/15 p-4 text-[#FFFDF9] shadow-[0_14px_34px_rgba(12,8,20,0.22)] sm:p-5"
        style={{
          backgroundImage: `linear-gradient(135deg, #120D1D 0%, ${summary.readingAura.primaryHex} 58%, ${summary.readingAura.secondaryHex} 100%)`
        }}
      >
        <div
          aria-hidden="true"
          className="wrap-up-aura-orb pointer-events-none absolute -top-12 -right-10 h-44 w-44 rounded-full opacity-45 blur-3xl"
          style={{
            background: `radial-gradient(circle, ${summary.readingAura.tertiaryHex} 0%, transparent 72%)`
          }}
        />
        <div className="relative z-10 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="mono inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/12 px-2.5 py-0.5 text-[10px] font-semibold tracking-[0.14em] uppercase backdrop-blur-md">
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-full"
                style={{
                  background: `linear-gradient(135deg, ${summary.readingAura.tertiaryHex}, ${summary.readingAura.secondaryHex})`
                }}
              />
              READING AURA · {summary.readingAura.label}
            </span>
            <span className="mono text-[10px] tracking-[0.12em] text-white/80 uppercase">
              {summary.periodLabel}
            </span>
          </div>

          <div className="min-w-0">
            <h3 className="serif text-xl leading-snug font-normal italic sm:text-2xl">
              {summary.funFacts.headlineHook}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-white/85 sm:text-sm">
              {summary.readingAura.moodDescription}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <span className="rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 text-xs text-white/95 backdrop-blur-md">
              {summary.funFacts.stackComparison}
            </span>
            <span className="rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 text-xs text-white/95 backdrop-blur-md">
              {summary.funFacts.timeComparison}
            </span>
          </div>
        </div>
      </section>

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
                <div className="min-w-0">
                  <p className="serif line-clamp-4 text-sm leading-relaxed italic [overflow-wrap:anywhere]">
                    “{line.text}”
                  </p>
                  {line.notePreview && (
                    <p className="mt-2 line-clamp-3 border-l-2 border-[var(--accent)] pl-2 text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
                      {line.notePreview}
                    </p>
                  )}
                </div>
                <div className="mt-3 flex min-w-0 items-center justify-between gap-2 border-t border-[var(--hairline)] pt-2">
                  <button
                    type="button"
                    onClick={() => onOpenBook(line.bookId)}
                    className="serif min-w-0 flex-1 truncate text-left text-xs hover:text-[var(--accent)]"
                  >
                    {line.bookTitle}
                  </button>
                  {line.location && (
                    <span className="mono max-w-[45%] shrink-0 truncate text-[10px] text-[var(--muted)]">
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
