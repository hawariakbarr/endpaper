"use client";

import type { CSSProperties } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowsIn,
  ArrowsOut,
  BookmarkSimple,
  BookOpenText,
  CaretLeft,
  CaretRight,
  Columns,
  Eye,
  EyeSlash,
  HighlighterCircle,
  List,
  MagnifyingGlass,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Note,
  NotePencil,
  PencilSimple,
  Plus,
  Quotes,
  SlidersHorizontal,
  SpeakerHigh,
  TextUnderline,
  Timer,
  Translate,
  Trash,
  UploadSimple,
  X
} from "@phosphor-icons/react";
import type {
  AnnotationColor,
  AnnotationStyle,
  Book,
  BookQuote,
  EbookAttachJobSnapshot,
  EbookFormat,
  PdfConversionJobSnapshot,
  PdfConversionMode,
  PdfNormalizedRect,
  ReaderAnnotation
} from "@/types/library";
import { DownloadProgressBar } from "@/components/DownloadProgressBar";
import { deleteCachedEbook, loadEbookWithCache } from "@/lib/ebook-cache";
import { sanitizeEpubBuffer } from "@/lib/epub-sanitize";
import {
  getAnnotationNotes,
  getAnnotationStyleKind,
  groupAnnotationsByLocation
} from "@/lib/reader-annotations";
import {
  PDF_ZOOM_DEFAULT,
  PDF_ZOOM_MAX,
  PDF_ZOOM_MIN,
  PDF_ZOOM_STEP,
  clampPdfZoomMultiplier,
  computePdfFitScale,
  computePinchScrollOffsets,
  computeSafePdfRenderDpr,
  isHorizontalSwipePageTurn,
  normalizePdfClientRects
} from "@/lib/pdf-zoom";
import {
  classifyKindleTapZone,
  loadReaderPrefs,
  READER_COMFORT_PRESETS,
  resolveIframeViewportX,
  saveReaderPrefs,
  type ReaderFontFamily,
  type ReaderLineHeight,
  type ReaderMargins,
  type ReaderPrefs,
  type ReaderTheme
} from "@/lib/reader-prefs";
import {
  estimateRemainingReadingMinutes,
  formatRemainingReadingTime
} from "@/lib/offline-sync";
import {
  addReaderBookmark,
  loadReaderBookmarks,
  removeReaderBookmark,
  type ReaderBookmark
} from "@/lib/reader-bookmarks";
import {
  MAX_IN_BOOK_SEARCH_HITS,
  findTextOccurrencesInPage,
  splitExcerptForQuery,
  stepSearchMatchIndex,
  type InBookSearchHit
} from "@/lib/in-book-search";
import type { DictionaryLookupResult } from "@/lib/dictionary";
import {
  isUploadAbortError,
  uploadFormDataWithProgress,
  type UploadProgressSnapshot
} from "@/lib/upload-xhr";
import {
  formatDownloadMetricsLine,
  formatStageLabel
} from "@/lib/download-format";
import {
  formatAttachJobStatus,
  isTerminalAttachStatus
} from "@/lib/ebook-attach-poll";
import { UploadProgressCard } from "@/components/UploadProgressCard";

type ReaderDrawerTab =
  | "chapters"
  | "highlights"
  | "bookmarks"
  | "quotes"
  | "search"
  | "dictionary";

const ANNOTATION_PALETTE: Array<{
  id: AnnotationColor;
  label: string;
  swatch: string;
  lightFill: string;
  lightOpacity: string;
  darkFill: string;
  darkOpacity: string;
  border: string;
}> = [
  {
    id: "amber",
    label: "Amber",
    swatch: "#E0A82E",
    lightFill: "#F2C14E",
    lightOpacity: "0.34",
    darkFill: "#F2C14E",
    darkOpacity: "0.28",
    border: "#B7791F"
  },
  {
    id: "sage",
    label: "Sage",
    swatch: "#5F8D6B",
    lightFill: "#6EA37B",
    lightOpacity: "0.30",
    darkFill: "#7EA48A",
    darkOpacity: "0.28",
    border: "#4D6B57"
  },
  {
    id: "terracotta",
    label: "Terracotta",
    swatch: "#C66B49",
    lightFill: "#D47753",
    lightOpacity: "0.28",
    darkFill: "#DC8868",
    darkOpacity: "0.28",
    border: "#B85D3B"
  },
  {
    id: "cobalt",
    label: "Cobalt",
    swatch: "#4F74A8",
    lightFill: "#5C85BE",
    lightOpacity: "0.28",
    darkFill: "#729BD4",
    darkOpacity: "0.28",
    border: "#34598F"
  },
  {
    id: "rose",
    label: "Rose",
    swatch: "#C56B82",
    lightFill: "#D97F96",
    lightOpacity: "0.30",
    darkFill: "#E08CA2",
    darkOpacity: "0.28",
    border: "#9E465E"
  }
];

function hexToRgba(hex: string, alpha: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function getAnnotationStyle(color: AnnotationColor, theme: ReaderTheme) {
  const entry =
    ANNOTATION_PALETTE.find((c) => c.id === color) || ANNOTATION_PALETTE[0];
  const isNight = theme === "night";
  const fill = isNight ? entry.darkFill : entry.lightFill;
  const opacity = isNight ? entry.darkOpacity : entry.lightOpacity;
  return {
    ...entry,
    fill,
    opacity,
    fillRgba: hexToRgba(fill, opacity),
    mixBlendMode: isNight ? "screen" : "multiply"
  };
}

interface TocItem {
  label: string;
  href: string;
}

export interface ReaderProgressUpdate {
  bookmark: string;
  percent: number;
  currentPage?: number;
  pageCount?: number;
  format?: EbookFormat;
}

interface EbookReaderPaneProps {
  book: Book;
  defaultTheme: "paper" | "night";
  splitView: boolean;
  focusMode: boolean;
  timerRunning: boolean;
  onToggleSplitView: () => void;
  onToggleFocusMode: () => void;
  onKindleModeChange?: (active: boolean) => void;
  onCloseSheet?: () => void;
  onStartTimer: () => void;
  onBookUpdated: (book: Book) => void;
  onProgressSync: (update: ReaderProgressUpdate) => void;
  onSaveQuote: (quote: {
    text: string;
    location?: string;
    cfi?: string;
    pageNumber?: number;
  }) => void;
  savedQuotes?: BookQuote[];
  annotations?: ReaderAnnotation[];
  onUpsertAnnotation?: (
    bookId: string,
    input: {
      format: "epub" | "pdf";
      color: AnnotationColor;
      style?: AnnotationStyle;
      text: string;
      note?: string;
      location?: string;
      cfiRange?: string;
      pageNumber?: number;
      rects?: PdfNormalizedRect[];
    }
  ) => Promise<ReaderAnnotation>;
  onUpdateAnnotation?: (
    bookId: string,
    annotationId: string,
    patch: {
      color?: AnnotationColor;
      style?: AnnotationStyle;
      note?: string;
      addNoteText?: string;
      updateNote?: { id: string; text: string };
      deleteNoteId?: string;
    }
  ) => Promise<ReaderAnnotation>;
  onDeleteAnnotation?: (bookId: string, annotationId: string) => Promise<void>;
  pendingJumpAnnotation?: {
    annotationId: string;
    cfiRange?: string;
    pageNumber?: number;
    nonce: number;
  } | null;
  onJumpAnnotationHandled?: () => void;
  activeDownloadJob?: EbookAttachJobSnapshot | null;
  downloadClockNow?: number;
  onCancelDownloadJob?: (job: EbookAttachJobSnapshot) => void;
  cancellingDownloadJob?: boolean;
  hasSourcePdf?: boolean;
  viewingFormat?: EbookFormat;
  onSwitchFormat?: (format: EbookFormat) => void;
  pdfConversionEnabled?: boolean;
  activeConversionJob?: PdfConversionJobSnapshot | null;
  onStartConversion?: (mode: PdfConversionMode) => void;
  onCancelConversion?: () => void;
}

const READER_THEMES: Record<
  ReaderTheme,
  { bg: string; fg: string; muted: string; label: string }
> = {
  paper: {
    bg: "#FAF8F3",
    fg: "#231F1B",
    muted: "#787168",
    label: "Paper"
  },
  sepia: {
    bg: "#F3E9D2",
    fg: "#382B1E",
    muted: "#7D684E",
    label: "Sepia"
  },
  night: {
    bg: "#1A1715",
    fg: "#EFE9DF",
    muted: "#A49B8F",
    label: "Night"
  }
};

const SEPIA_CHROME_STYLE: CSSProperties = {
  "--paper": "#EADEC2",
  "--sheet": "#F3E9D2",
  "--surface": "#EBDFC4",
  "--ink": "#382B1E",
  "--muted": "#7D684E",
  "--hairline": "rgba(56, 43, 30, 0.11)",
  "--rule": "rgba(56, 43, 30, 0.16)"
} as CSSProperties;

function formatFileSize(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Reference-counted shim redirecting epubjs's legacy `window.addEventListener("unload")`
// onto modern `pagehide` so Chromium Permissions-Policy stays clean, Safari BFCache works,
// and React StrictMode concurrent mounts never clobber each other or leak listeners.
let unloadShimDepth = 0;
let savedWindowAddEventListener: typeof window.addEventListener | null = null;
const capturedPagehideBuckets: Array<
  Array<{
    listener: EventListenerOrEventListenerObject;
    options?: boolean | AddEventListenerOptions;
  }>
> = [];

function acquireUnloadShim(): {
  release: () => void;
  cleanupCapturedListeners: () => void;
} {
  const bucket: Array<{
    listener: EventListenerOrEventListenerObject;
    options?: boolean | AddEventListenerOptions;
  }> = [];
  capturedPagehideBuckets.push(bucket);

  if (unloadShimDepth === 0) {
    savedWindowAddEventListener = window.addEventListener.bind(window);
    window.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions
    ) => {
      if (type === "unload") {
        const activeBucket =
          capturedPagehideBuckets[capturedPagehideBuckets.length - 1];
        activeBucket?.push({ listener, options });
        return savedWindowAddEventListener!("pagehide", listener, options);
      }
      return savedWindowAddEventListener!(type, listener, options);
    }) as typeof window.addEventListener;
  }
  unloadShimDepth++;

  let released = false;
  return {
    release: () => {
      if (released) return;
      released = true;
      const idx = capturedPagehideBuckets.indexOf(bucket);
      if (idx >= 0) capturedPagehideBuckets.splice(idx, 1);
      unloadShimDepth = Math.max(0, unloadShimDepth - 1);
      if (unloadShimDepth === 0 && savedWindowAddEventListener) {
        window.addEventListener = savedWindowAddEventListener;
        savedWindowAddEventListener = null;
      }
    },
    cleanupCapturedListeners: () => {
      for (const entry of bucket) {
        window.removeEventListener("pagehide", entry.listener, entry.options);
      }
      bucket.length = 0;
    }
  };
}

export function EbookReaderPane({
  book,
  defaultTheme,
  splitView,
  focusMode,
  timerRunning,
  onToggleSplitView,
  onToggleFocusMode,
  onKindleModeChange,
  onCloseSheet,
  onStartTimer,
  onBookUpdated,
  onProgressSync,
  onSaveQuote,
  savedQuotes = [],
  annotations = [],
  onUpsertAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  pendingJumpAnnotation,
  onJumpAnnotationHandled,
  activeDownloadJob,
  downloadClockNow,
  onCancelDownloadJob,
  cancellingDownloadJob,
  hasSourcePdf = false,
  viewingFormat,
  onSwitchFormat,
  pdfConversionEnabled = false,
  activeConversionJob = null,
  onStartConversion,
  onCancelConversion
}: EbookReaderPaneProps) {
  const [readerPrefs, setReaderPrefs] = useState<ReaderPrefs>(() =>
    loadReaderPrefs(book.id, defaultTheme)
  );
  const readerPrefsRef = useRef(readerPrefs);
  readerPrefsRef.current = readerPrefs;
  const readerTheme = readerPrefs.theme;
  const fontSizePct = readerPrefs.fontSizePct;
  const kindleMode = readerPrefs.distractFree;
  const activeKindleMode = Boolean(book.ebookFormat) && kindleMode;
  const [showKindleUi, setShowKindleUi] = useState(false);
  const [showKindleAa, setShowKindleAa] = useState(false);

  useEffect(() => {
    setReaderPrefs(loadReaderPrefs(book.id, defaultTheme));
  }, [book.id, defaultTheme]);

  useEffect(() => {
    setBookmarks(loadReaderBookmarks(book.id));
    setCurrentEpubCfi(
      book.ebookFormat === "epub" && book.ebookBookmark ? book.ebookBookmark : ""
    );
    searchAbortRef.current?.abort();
    searchRunIdRef.current += 1;
    if (searchHighlightTimerRef.current !== null) {
      window.clearTimeout(searchHighlightTimerRef.current);
      searchHighlightTimerRef.current = null;
    }
    epubSearchHighlightCfiRef.current = null;
    setInBookSearchQuery("");
    setInBookSearchHits([]);
    setInBookSearching(false);
    setInBookSearchDone(false);
    setActiveSearchMatchIndex(-1);
    setPdfSearchHighlight(null);
    setShowKindleUi(false);
    setShowKindleAa(false);
    setMobileSettingsOpen(false);
  }, [book.id, book.ebookFormat]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    onKindleModeChange?.(activeKindleMode);
    return () => onKindleModeChange?.(false);
  }, [activeKindleMode, onKindleModeChange]);

  const updatePrefs = useCallback(
    (patch: Partial<ReaderPrefs>) => {
      setReaderPrefs((prev) => {
        const next = { ...prev, ...patch };
        saveReaderPrefs(book.id, next);
        return next;
      });
    },
    [book.id]
  );

  const toggleKindleMode = useCallback(() => {
    const next = !readerPrefsRef.current.distractFree;
    updatePrefs({ distractFree: next });
    setShowKindleUi(false);
    setShowKindleAa(false);
    setMobileSettingsOpen(false);
  }, [updatePrefs]);
  const [pdfZoomMultiplier, setPdfZoomMultiplier] = useState(PDF_ZOOM_DEFAULT);
  const [pdfContainerWidth, setPdfContainerWidth] = useState(0);
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadProgress, setLoadProgress] = useState<{
    loaded: number;
    total: number;
  } | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    fileName: string;
    progress: UploadProgressSnapshot;
  } | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<ReaderDrawerTab>("chapters");
  const [tocItems, setTocItems] = useState<TocItem[]>([]);
  const [currentEpubCfi, setCurrentEpubCfi] = useState<string>(
    book.ebookFormat === "epub" && book.ebookBookmark ? book.ebookBookmark : ""
  );
  const [bookmarks, setBookmarks] = useState<ReaderBookmark[]>(() =>
    loadReaderBookmarks(book.id)
  );
  const [inBookSearchQuery, setInBookSearchQuery] = useState("");
  const [inBookSearchHits, setInBookSearchHits] = useState<InBookSearchHit[]>([]);
  const [inBookSearching, setInBookSearching] = useState(false);
  const [inBookSearchDone, setInBookSearchDone] = useState(false);
  const [activeSearchMatchIndex, setActiveSearchMatchIndex] = useState<number>(-1);
  const [pdfSearchHighlight, setPdfSearchHighlight] = useState<{
    query: string;
    pageNumber: number;
    nonce: number;
  } | null>(null);
  const inBookSearchInputRef = useRef<HTMLInputElement | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchRunIdRef = useRef(0);
  const searchHighlightTimerRef = useRef<number | null>(null);
  const epubSearchHighlightCfiRef = useRef<string | null>(null);
  const [dictionaryQuery, setDictionaryQuery] = useState("");
  const [dictionaryTranslateToId, setDictionaryTranslateToId] = useState(false);
  const [dictionaryLoading, setDictionaryLoading] = useState(false);
  const [dictionaryError, setDictionaryError] = useState<string | null>(null);
  const [dictionaryResult, setDictionaryResult] =
    useState<DictionaryLookupResult | null>(null);
  const [dictionaryTargetPassage, setDictionaryTargetPassage] = useState<{
    text: string;
    location?: string;
    cfiRange?: string;
    rects?: PdfNormalizedRect[];
    pageNumber?: number;
  } | null>(null);
  const [dictionarySavingNote, setDictionarySavingNote] = useState(false);
  const dictionaryInputRef = useRef<HTMLInputElement | null>(null);
  const dictionaryAbortRef = useRef<AbortController | null>(null);
  const dictionaryAudioRef = useRef<HTMLAudioElement | null>(null);
  const [chapterLabel, setChapterLabel] = useState<string>("");
  const [progressPct, setProgressPct] = useState<number>(book.percentComplete || 0);
  const [pdfPage, setPdfPage] = useState<number>(() => {
    const parsed = Number(book.ebookBookmark);
    return Number.isFinite(parsed) && parsed >= 1 ? Math.round(parsed) : 1;
  });
  const [pdfNumPages, setPdfNumPages] = useState<number>(0);
  const [pdfPageText, setPdfPageText] = useState<string>("");
  const [selectedPassage, setSelectedPassage] = useState<{
    text: string;
    location?: string;
    cfiRange?: string;
    rects?: PdfNormalizedRect[];
    pageNumber?: number;
  } | null>(null);
  const [selectionMenuExpanded, setSelectionMenuExpanded] = useState(false);
  const [isTouchDraggingSelection, setIsTouchDraggingSelection] = useState(false);
  const [pendingNoteDraft, setPendingNoteDraft] = useState(false);
  const [activeAnnotation, setActiveAnnotation] = useState<{
    annotation: ReaderAnnotation;
    composerMode: "add" | string | null;
  } | null>(null);
  const [annotationNoteInput, setAnnotationNoteInput] = useState("");
  const [savingAnnotation, setSavingAnnotation] = useState(false);
  const [epubNoteBadges, setEpubNoteBadges] = useState<
    Array<{
      annotation: ReaderAnnotation;
      noteCount: number;
      left: number;
      top: number;
    }>
  >([]);
  const [highlightFilterColor, setHighlightFilterColor] = useState<
    AnnotationColor | "all"
  >("all");
  const [highlightNotesOnly, setHighlightNotesOnly] = useState(false);
  const [drawerShowNotes, setDrawerShowNotes] = useState(true);
  const [quoteToast, setQuoteToast] = useState<string | null>(null);
  const [autoTimerEnabled, setAutoTimerEnabled] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const readerSurfaceRef = useRef<HTMLDivElement>(null);
  const epubContainerRef = useRef<HTMLDivElement>(null);
  const pdfScrollContainerRef = useRef<HTMLDivElement>(null);
  const pdfPinchWrapperRef = useRef<HTMLDivElement>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
  const pdfTextLayerRef = useRef<HTMLDivElement>(null);
  const pdfTextContainerRef = useRef<HTMLParagraphElement>(null);
  const quoteToastTimerRef = useRef<number | null>(null);
  const pdfZoomMultiplierRef = useRef(pdfZoomMultiplier);
  pdfZoomMultiplierRef.current = pdfZoomMultiplier;
  const pdfPinchRef = useRef<{
    startDist: number;
    startMultiplier: number;
    focalX: number;
    focalY: number;
    prevScrollLeft: number;
    prevScrollTop: number;
    prevOffsetX: number;
    prevOffsetY: number;
    latestRatio: number;
  } | null>(null);
  const pdfSwipeRef = useRef<{
    startX: number;
    startY: number;
    maxTouches: number;
  } | null>(null);
  const pendingPinchScrollRef = useRef<{
    prevScrollLeft: number;
    prevScrollTop: number;
    focalViewportX: number;
    focalViewportY: number;
    scaleRatio: number;
    prevOffsetX: number;
    prevOffsetY: number;
  } | null>(null);
  const epubTouchRef = useRef<{
    startX: number;
    startY: number;
    maxTouches: number;
  } | null>(null);
  const pdfjsModuleRef = useRef<typeof import("pdfjs-dist") | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const pendingProgressRef = useRef<ReaderProgressUpdate | null>(null);
  const lastSyncedBookmarkRef = useRef<string | undefined>(book.ebookBookmark);
  const onProgressSyncRef = useRef(onProgressSync);
  onProgressSyncRef.current = onProgressSync;

  // Live refs so epubjs event callbacks never read stale React closures
  const chapterLabelRef = useRef(chapterLabel);
  chapterLabelRef.current = chapterLabel;
  const progressPctRef = useRef(progressPct);
  progressPctRef.current = progressPct;
  const bookPageCountRef = useRef(book.pageCount);
  bookPageCountRef.current = book.pageCount;
  const currentEpubCfiRef = useRef(currentEpubCfi);
  currentEpubCfiRef.current = currentEpubCfi;
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const errorRef = useRef(error);
  errorRef.current = error;
  const showKindleUiRef = useRef(showKindleUi);
  showKindleUiRef.current = showKindleUi;
  const showKindleAaRef = useRef(showKindleAa);
  showKindleAaRef.current = showKindleAa;
  const tocOpenRef = useRef(tocOpen);
  tocOpenRef.current = tocOpen;
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const activeAnnotationRef = useRef(activeAnnotation);
  activeAnnotationRef.current = activeAnnotation;
  const savingAnnotationRef = useRef(savingAnnotation);
  savingAnnotationRef.current = savingAnnotation;
  const selectedPassageRef = useRef(selectedPassage);
  selectedPassageRef.current = selectedPassage;
  const lastHighlightClickAtRef = useRef<number>(0);
  const epubRenderedMarksRef = useRef<Map<string, "highlight" | "underline">>(
    new Map()
  );
  const handledJumpNonceRef = useRef<number>(0);
  const epubReadyNonceState = useState(0);
  const epubReadyNonce = epubReadyNonceState[0];
  const bumpEpubReadyNonce = epubReadyNonceState[1];
  const lastSwipeAtRef = useRef<number>(0);
  const surfacePointerRef = useRef<{
    x: number;
    y: number;
    t: number;
  } | null>(null);
  const appliedTypographySigRef = useRef<string>("");
  const dispatchKindleTapRef = useRef<(viewportX: number) => void>(() => {});
  const readerKeyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  const recomputeEpubNoteBadgesRef = useRef<() => void>(() => {});

  useEffect(() => {
    lastSyncedBookmarkRef.current = book.ebookBookmark;
  }, [book.id, book.ebookBookmark]);

  // Dynamic engine handles (kept in refs to avoid React re-render overhead)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const epubRenditionRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const epubBookRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDocRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfLoadingTaskRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfRenderTaskRef = useRef<any>(null);

  const cancelPendingProgress = useCallback(() => {
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    pendingProgressRef.current = null;
  }, []);

  const flushPendingProgress = useCallback(() => {
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    const pending = pendingProgressRef.current;
    if (pending) {
      pendingProgressRef.current = null;
      lastSyncedBookmarkRef.current = pending.bookmark;
      onProgressSyncRef.current(pending);
    }
  }, []);

  const activeBookFormatRef = useRef<EbookFormat | undefined>(book.ebookFormat);
  activeBookFormatRef.current = book.ebookFormat;

  const emitProgressDebounced = useCallback((update: ReaderProgressUpdate) => {
    if (update.bookmark === lastSyncedBookmarkRef.current) return;
    pendingProgressRef.current = {
      ...update,
      format: update.format ?? activeBookFormatRef.current
    };
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
    }
    progressTimerRef.current = window.setTimeout(() => {
      progressTimerRef.current = null;
      const latest = pendingProgressRef.current;
      if (latest) {
        pendingProgressRef.current = null;
        lastSyncedBookmarkRef.current = latest.bookmark;
        onProgressSyncRef.current(latest);
      }
    }, 450);
  }, []);

  useEffect(() => {
    const onPageHide = () => flushPendingProgress();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      if (quoteToastTimerRef.current !== null) {
        window.clearTimeout(quoteToastTimerRef.current);
        quoteToastTimerRef.current = null;
      }
      flushPendingProgress();
    };
  }, [flushPendingProgress]);

  // Auto-start timer when enabled and book is open
  useEffect(() => {
    if (autoTimerEnabled && book.ebookFormat && !timerRunning) {
      onStartTimer();
    }
  }, [autoTimerEnabled, book.ebookFormat, timerRunning, onStartTimer]);

  // Apply EPUB theme & typography live, re-expanding multi-column chapter width when text metrics change
  const applyEpubStyle = useCallback((prefs: ReaderPrefs) => {
    const rendition = epubRenditionRef.current;
    if (!rendition) return;
    const t = READER_THEMES[prefs.theme];
    const lineHeight =
      prefs.lineHeight === "compact"
        ? 1.5
        : prefs.lineHeight === "relaxed"
          ? 2.0
          : 1.75;
    // Vertical-only padding on body; horizontal margins live on the outer epub-viewport wrapper
    // so epub.js contents.columns() inline padding-left/right never overrides user margins.
    const verticalPadding =
      prefs.margins === "narrow"
        ? "12px 0"
        : prefs.margins === "wide"
          ? "22px 0"
          : "16px 0";
    const fontFamily =
      prefs.fontFamily === "sans"
        ? '"Inter Tight", "Inter", system-ui, sans-serif'
        : '"Newsreader", Georgia, serif';
    const linkColor = prefs.theme === "night" ? "#DC8868" : "#B85D3B";
    rendition.themes.default({
      body: {
        background: `${t.bg} !important`,
        color: `${t.fg} !important`,
        "font-family": `${fontFamily} !important`,
        "line-height": `${lineHeight} !important`,
        padding: `${verticalPadding} !important`,
        "user-select": "text",
        "-webkit-user-select": "text",
        "-webkit-touch-callout": "none"
      },
      "p, div, li, blockquote": {
        color: `${t.fg} !important`,
        "font-family": `${fontFamily} !important`,
        "line-height": `${lineHeight} !important`
      },
      span: {
        color: `${t.fg} !important`
      },
      a: {
        color: `${linkColor} !important`
      }
    });
    if (typeof rendition.themes.override === "function") {
      rendition.themes.override("font-size", `${prefs.fontSizePct}%`, true);
    } else {
      rendition.themes.fontSize(`${prefs.fontSizePct}%`);
    }

    const nextSig = `${prefs.fontSizePct}:${prefs.lineHeight}:${prefs.fontFamily}:${prefs.margins}`;
    if (
      appliedTypographySigRef.current &&
      appliedTypographySigRef.current !== nextSig
    ) {
      requestAnimationFrame(() => {
        const activeRendition = epubRenditionRef.current;
        if (!activeRendition) return;
        try {
          const views = activeRendition.views?.() as
            | {
                forEach?: (
                  fn: (v: {
                    expand?: (force?: boolean) => void;
                    pane?: { render?: () => void };
                  }) => void
                ) => void;
              }
            | undefined;
          views?.forEach?.((v) => {
            v.expand?.(true);
            v.pane?.render?.();
          });
          const targetCfi: string | undefined =
            activeRendition.location?.start?.cfi || currentEpubCfiRef.current || undefined;
          if (targetCfi) {
            void activeRendition.display?.(targetCfi);
          } else {
            void activeRendition.reportLocation?.();
          }
        } catch {
          // ignore if rendition is mid-destroy
        }
      });
    }
    appliedTypographySigRef.current = nextSig;
  }, []);

  useEffect(() => {
    applyEpubStyle(readerPrefsRef.current);
  }, [
    readerPrefs.theme,
    readerPrefs.fontSizePct,
    readerPrefs.lineHeight,
    readerPrefs.fontFamily,
    readerPrefs.margins,
    applyEpubStyle
  ]);

  // Resize EPUB spread smoothly whenever margins, Split-View, Focus mode, or device orientation changes container dimensions
  useEffect(() => {
    if (book.ebookFormat !== "epub" || !epubContainerRef.current) return;
    let resizeTimer: number | null = null;
    const el = epubContainerRef.current;
    let lastW = el.clientWidth;
    let lastH = el.clientHeight;
    const scheduleEpubResize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w < 100 || h < 100) return;
      if (Math.abs(w - lastW) < 2 && Math.abs(h - lastH) < 2) return;
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        const nextW = el.clientWidth;
        const nextH = el.clientHeight;
        if (nextW < 100 || nextH < 100) return;
        if (Math.abs(nextW - lastW) < 2 && Math.abs(nextH - lastH) < 2) return;
        lastW = nextW;
        lastH = nextH;
        try {
          epubRenditionRef.current?.resize?.(nextW, nextH);
          const cfi =
            epubRenditionRef.current?.location?.start?.cfi ||
            currentEpubCfiRef.current ||
            undefined;
          if (cfi) {
            void epubRenditionRef.current?.display?.(cfi);
          }
          requestAnimationFrame(() => recomputeEpubNoteBadgesRef.current());
        } catch {
          // ignore if rendition is mid-destroy
        }
      }, 140);
    };
    const observer = new ResizeObserver(scheduleEpubResize);
    observer.observe(el);
    window.addEventListener("orientationchange", scheduleEpubResize);
    window.visualViewport?.addEventListener("resize", scheduleEpubResize);
    return () => {
      observer.disconnect();
      window.removeEventListener("orientationchange", scheduleEpubResize);
      window.visualViewport?.removeEventListener("resize", scheduleEpubResize);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    };
  }, [book.ebookFormat]);

  // Observe non-scrolling reader surface width for dynamic Fit-to-Width (avoids classic scrollbar oscillation)
  useEffect(() => {
    if (book.ebookFormat !== "pdf") return;
    const el = readerSurfaceRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.floor(el.clientWidth);
      if (next >= 120) {
        setPdfContainerWidth((prev) => (Math.abs(prev - next) >= 2 ? next : prev));
      }
    };
    updateWidth();
    const observer = new ResizeObserver(() => updateWidth());
    observer.observe(el);
    window.addEventListener("orientationchange", updateWidth);
    window.visualViewport?.addEventListener("resize", updateWidth);
    return () => {
      observer.disconnect();
      window.removeEventListener("orientationchange", updateWidth);
      window.visualViewport?.removeEventListener("resize", updateWidth);
    };
  }, [book.ebookFormat, splitView, focusMode]);

  // Load attached EPUB or PDF binary (from IndexedDB cache or authenticated server route)
  useEffect(() => {
    setProgressPct(book.percentComplete || 0);
    setChapterLabel("");
    setPdfPageText("");
    setSelectedPassage(null);
    setTocOpen(false);
    setMobileSettingsOpen(false);
    setPdfZoomMultiplier(PDF_ZOOM_DEFAULT);
    pendingPinchScrollRef.current = null;
    if (pdfPinchWrapperRef.current) {
      pdfPinchWrapperRef.current.style.transform = "";
    }
    setTocItems([]);
    setPdfNumPages(0);

    if (!book.ebookFormat) return;
    let cancelled = false;
    const abortController = new AbortController();
    setLoading(true);
    setLoadProgress(null);
    setError(null);

    let shimHandle: ReturnType<typeof acquireUnloadShim> | null = null;

    const cleanupEngines = () => {
      shimHandle?.release();
      shimHandle?.cleanupCapturedListeners();
      shimHandle = null;

      try {
        epubRenditionRef.current?.destroy?.();
      } catch {
        // ignore
      }
      try {
        epubBookRef.current?.destroy?.();
      } catch {
        // ignore
      }
      epubRenditionRef.current = null;
      epubBookRef.current = null;

      try {
        pdfRenderTaskRef.current?.cancel?.();
      } catch {
        // ignore
      }
      try {
        void pdfLoadingTaskRef.current?.destroy?.();
      } catch {
        // ignore
      }
      try {
        void pdfDocRef.current?.destroy?.();
      } catch {
        // ignore
      }
      pdfRenderTaskRef.current = null;
      pdfLoadingTaskRef.current = null;
      pdfDocRef.current = null;
    };

    const load = async () => {
      try {
        const loaded = await loadEbookWithCache({
          bookId: book.id,
          format: book.ebookFormat!,
          fileName: book.ebookFileName,
          sizeBytes: book.ebookSizeBytes,
          signal: abortController.signal,
          onProgress: (loadedBytes, totalBytes) => {
            if (!cancelled) {
              setLoadProgress({ loaded: loadedBytes, total: totalBytes });
            }
          }
        });
        if (cancelled) return;
        setFromCache(loaded.fromCache);

        if (book.ebookFormat === "epub") {
          const [epubMod, safeBuffer] = await Promise.all([
            import("epubjs"),
            sanitizeEpubBuffer(loaded.buffer)
          ]);
          const ePub = epubMod.default;
          if (cancelled || !epubContainerRef.current) return;

          epubContainerRef.current.innerHTML = "";
          appliedTypographySigRef.current = "";
          const epubBook = ePub(safeBuffer);
          epubBookRef.current = epubBook;

          shimHandle = acquireUnloadShim();
          const rendition = epubBook.renderTo(epubContainerRef.current, {
            width: "100%",
            height: "100%",
            flow: "paginated",
            manager: "default",
            allowScriptedContent: true
          });
          epubRenditionRef.current = rendition;
          applyEpubStyle(readerPrefsRef.current);

          // Register all event listeners BEFORE initial display so initial chapter/progress never drop
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          rendition.on("relocated", (location: any) => {
            if (cancelled) return;
            const cfi: string | undefined = location?.start?.cfi;
            if (cfi) setCurrentEpubCfi(cfi);
            const pctRaw: number | undefined = location?.start?.percentage;
            const href: string | undefined = location?.start?.href;

            let pct =
              typeof pctRaw === "number" && Number.isFinite(pctRaw) && pctRaw > 0
                ? Math.min(100, Math.max(1, Math.round(pctRaw * 100)))
                : progressPctRef.current;

            const spineLen =
              (epubBook.spine as unknown as { items?: unknown[] })?.items
                ?.length || 0;
            if (
              (!pctRaw || pctRaw === 0) &&
              spineLen > 0 &&
              location?.start?.index >= 0
            ) {
              pct = Math.min(
                100,
                Math.round(
                  ((location.start.index + 1) / Math.max(1, spineLen)) * 100
                )
              );
            }

            progressPctRef.current = pct;
            setProgressPct(pct);

            if (href && epubBook.navigation?.toc) {
              const found = epubBook.navigation.toc.find(
                (t: { href: string }) =>
                  href.includes(t.href.split("#")[0]) ||
                  t.href.includes(href.split("#")[0])
              );
              if (found?.label) {
                const label = found.label.trim();
                chapterLabelRef.current = label;
                setChapterLabel(label);
              }
            }

            if (cfi) {
              const pageCount = bookPageCountRef.current;
              emitProgressDebounced({
                bookmark: cfi,
                percent: pct,
                currentPage: pageCount
                  ? Math.round((pct / 100) * pageCount)
                  : undefined
              });
            }
          });

          let epubSelectTimer: number | null = null;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          rendition.on("selected", (cfiRange: string, contents: any) => {
            if (cancelled) return;
            if (epubSelectTimer !== null) window.clearTimeout(epubSelectTimer);
            epubSelectTimer = window.setTimeout(() => {
              epubSelectTimer = null;
              if (cancelled) return;
              const sel = contents?.window?.getSelection?.()?.toString?.().trim();
              if (sel && sel.length >= 2) {
                const ch = chapterLabelRef.current;
                const pct = progressPctRef.current;
                setActiveAnnotation(null);
                setPendingNoteDraft(false);
                setAnnotationNoteInput("");
                setSelectionMenuExpanded(false);
                setSelectedPassage({
                  text: sel,
                  location: ch ? `${ch} (${pct}%)` : `EPUB ${pct}%`,
                  cfiRange
                });
              }
            }, 220);
          });

          // Support single-finger horizontal swipe inside EPUB iframe across mobile browsers
          rendition.on("touchstart", (e: TouchEvent) => {
            const iframeWin = (e.target as Node | null)?.ownerDocument?.defaultView;
            const existingSel = iframeWin?.getSelection?.();
            const hasActiveSelection = Boolean(
              existingSel &&
                !existingSel.isCollapsed &&
                existingSel.toString().trim().length > 0
            );
            if (hasActiveSelection) {
              epubTouchRef.current = null;
              setIsTouchDraggingSelection(true);
              return;
            }
            if (e.touches.length !== 1) {
              if (epubTouchRef.current) {
                epubTouchRef.current.maxTouches = Math.max(
                  epubTouchRef.current.maxTouches,
                  e.touches.length
                );
              }
              return;
            }
            epubTouchRef.current = {
              startX: e.touches[0].clientX,
              startY: e.touches[0].clientY,
              maxTouches: 1
            };
          });
          rendition.on("touchend", (e: TouchEvent) => {
            setIsTouchDraggingSelection(false);
            const touch = epubTouchRef.current;
            const changed = e.changedTouches[0];
            epubTouchRef.current = null;
            if (!touch || !changed) return;
            const iframeWin = (e.target as Node | null)?.ownerDocument?.defaultView;
            const sel = iframeWin?.getSelection?.();
            if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
              return;
            }
            const turn = isHorizontalSwipePageTurn({
              dx: changed.clientX - touch.startX,
              dy: changed.clientY - touch.startY,
              touchCount: touch.maxTouches,
              zoomMultiplier: 1
            });
            if (turn === "prev") {
              lastSwipeAtRef.current = Date.now();
              setSelectedPassage(null);
              setActiveAnnotation(null);
              setPendingNoteDraft(false);
              void rendition.prev();
            } else if (turn === "next") {
              lastSwipeAtRef.current = Date.now();
              setSelectedPassage(null);
              setActiveAnnotation(null);
              setPendingNoteDraft(false);
              void rendition.next();
            }
          });

          // Native Kindle tap zones & normal-mode card dismissal inside EPUB iframe (preserving swipes, links, and text selection)
          rendition.on("click", (e: MouseEvent) => {
            if (cancelled) return;
            const targetEl =
              e.target instanceof Element
                ? e.target
                : (e.target as Node | null)?.parentElement;
            if (
              targetEl?.closest(
                "a[href], button, input, select, textarea, summary, audio, video"
              )
            ) {
              return;
            }
            const iframeWin = (e.target as Node | null)?.ownerDocument
              ?.defaultView;
            const sel = iframeWin?.getSelection?.();
            if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
              return;
            }
            if (!readerPrefsRef.current.distractFree) {
              if (Date.now() - lastHighlightClickAtRef.current < 320) return;
              if (
                activeAnnotationRef.current &&
                !activeAnnotationRef.current.composerMode
              ) {
                setActiveAnnotation(null);
              }
              if (selectedPassageRef.current) {
                setSelectedPassage(null);
                setPendingNoteDraft(false);
              }
              return;
            }
            const iframeEl = iframeWin?.frameElement as HTMLElement | null;
            const iframeRect = iframeEl?.getBoundingClientRect();
            const viewportX = resolveIframeViewportX(
              e.clientX,
              iframeRect?.left
            );
            dispatchKindleTapRef.current(viewportX);
          });

          rendition.on("keydown", (e: KeyboardEvent) => {
            if (cancelled) return;
            readerKeyHandlerRef.current(e);
          });

          const startTarget =
            book.ebookBookmark && book.ebookBookmark.startsWith("epubcfi(")
              ? book.ebookBookmark
              : undefined;
          try {
            await rendition.display(startTarget);
          } finally {
            shimHandle?.release();
          }
          if (cancelled) return;
          bumpEpubReadyNonce((n) => n + 1);

          // Load navigation TOC
          epubBook.loaded.navigation
            .then((nav: { toc?: Array<{ label: string; href: string }> }) => {
              if (cancelled || !nav?.toc) return;
              setTocItems(
                nav.toc.map((item) => ({
                  label: item.label.trim(),
                  href: item.href
                }))
              );
            })
            .catch(() => undefined);

          // Generate locations asynchronously for accurate percentage tracking and refresh initial coarse %
          epubBook.ready
            .then(() => epubBook.locations.generate(1200))
            .then(() => {
              if (!cancelled) {
                void epubRenditionRef.current?.reportLocation?.();
              }
            })
            .catch(() => undefined);

          setLoading(false);
        } else {
          // PDF mode via local offline pdfjs-dist worker + WASM/CMap/font/ICC decoders
          const pdfjs = await import("pdfjs-dist");
          pdfjsModuleRef.current = pdfjs;
          const assetBase = `${window.location.origin}/pdfjs/`;
          pdfjs.GlobalWorkerOptions.workerSrc = `${window.location.origin}/pdf.worker.min.mjs`;
          const loadingTask = pdfjs.getDocument({
            data: new Uint8Array(loaded.buffer),
            wasmUrl: `${assetBase}wasm/`,
            cMapUrl: `${assetBase}cmaps/`,
            cMapPacked: true,
            standardFontDataUrl: `${assetBase}standard_fonts/`,
            iccUrl: `${assetBase}iccs/`
          });
          pdfLoadingTaskRef.current = loadingTask;
          const doc = await loadingTask.promise;
          if (pdfLoadingTaskRef.current === loadingTask) {
            pdfLoadingTaskRef.current = null;
          }
          if (cancelled) {
            void (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
            return;
          }
          pdfDocRef.current = doc;
          setPdfNumPages(doc.numPages);
          const initialPage = Math.min(
            doc.numPages,
            Math.max(1, Number(book.ebookBookmark) || 1)
          );
          setPdfPage(initialPage);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Could not open ebook file."
          );
          setLoading(false);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
      abortController.abort();
      cleanupEngines();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, book.ebookFormat, book.ebookFileName, book.ebookSizeBytes, reloadNonce]);

  // Render active PDF page onto Retina canvas + extract text for selection/quotes
  useEffect(() => {
    if (book.ebookFormat !== "pdf" || !pdfDocRef.current || !pdfCanvasRef.current) {
      return;
    }
    let cancelled = false;
    const renderPage = async () => {
      let currentTask: { cancel?: () => void; promise: Promise<unknown> } | null =
        null;
      setError(null);
      try {
        while (pdfRenderTaskRef.current) {
          const prevTask = pdfRenderTaskRef.current;
          try {
            prevTask.cancel();
          } catch {
            // ignore
          }
          await Promise.resolve(prevTask.promise).catch(() => undefined);
          if (pdfRenderTaskRef.current === prevTask) {
            pdfRenderTaskRef.current = null;
          }
          if (cancelled) return;
        }

        if (cancelled || !pdfDocRef.current || !pdfCanvasRef.current) return;

        const doc = pdfDocRef.current;
        const page = await doc.getPage(pdfPage);
        if (cancelled || !pdfCanvasRef.current) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const containerW =
          readerSurfaceRef.current?.clientWidth ||
          pdfContainerWidth ||
          window.innerWidth;
        const horizontalPad = containerW < 640 ? 20 : 32;
        const fitScale = computePdfFitScale(
          containerW,
          baseViewport.width,
          horizontalPad
        );
        const effectiveScale = fitScale * pdfZoomMultiplier;
        const viewport = page.getViewport({ scale: effectiveScale });
        const dpr = computeSafePdfRenderDpr(
          viewport.width,
          viewport.height,
          window.devicePixelRatio || 1
        );
        const canvas = pdfCanvasRef.current;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const cssWidth = Math.max(1, Math.floor(viewport.width));
        const cssHeight = Math.max(1, Math.floor(viewport.height));
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;

        const renderContext = {
          canvasContext: ctx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined
        };
        const task = page.render(renderContext);
        currentTask = task;
        pdfRenderTaskRef.current = task;
        await task.promise;
        if (pdfRenderTaskRef.current === task) {
          pdfRenderTaskRef.current = null;
        }
        if (cancelled) return;

        if (pdfPinchWrapperRef.current) {
          pdfPinchWrapperRef.current.style.transform = "";
        }
        if (pendingPinchScrollRef.current && pdfScrollContainerRef.current) {
          const pending = pendingPinchScrollRef.current;
          pendingPinchScrollRef.current = null;
          const scrollerEl = pdfScrollContainerRef.current;
          const scrollerRect = scrollerEl.getBoundingClientRect();
          const canvasRect = canvas.getBoundingClientRect();
          const nextOffsetX =
            canvasRect.left - scrollerRect.left + scrollerEl.scrollLeft;
          const nextOffsetY =
            canvasRect.top - scrollerRect.top + scrollerEl.scrollTop;
          const targetScroll = computePinchScrollOffsets({
            ...pending,
            nextOffsetX,
            nextOffsetY
          });
          scrollerEl.scrollTo({
            left: targetScroll.scrollLeft,
            top: targetScroll.scrollTop,
            behavior: "auto"
          });
        }

        const textContent = await page.getTextContent();
        if (cancelled) return;
        const extracted = (textContent.items as Array<{ str?: string }>)
          .map((item) => item.str || "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        setPdfPageText(extracted);

        const textLayerEl = pdfTextLayerRef.current;
        if (textLayerEl) {
          textLayerEl.innerHTML = "";
          textLayerEl.style.width = `${cssWidth}px`;
          textLayerEl.style.height = `${cssHeight}px`;
          textLayerEl.style.setProperty("--scale-factor", String(viewport.scale));
          const pdfjsMod = pdfjsModuleRef.current;
          if (extracted.length > 0 && pdfjsMod && typeof pdfjsMod.TextLayer === "function") {
            try {
              const tl = new pdfjsMod.TextLayer({
                textContentSource: textContent,
                container: textLayerEl,
                viewport
              });
              await tl.render();
            } catch {
              // fallback selectable box below remains available if TextLayer fails
            }
          }
        }
        if (cancelled) return;

        const pct = Math.min(
          100,
          Math.max(1, Math.round((pdfPage / Math.max(1, doc.numPages)) * 100))
        );
        progressPctRef.current = pct;
        setProgressPct(pct);
        emitProgressDebounced({
          bookmark: String(pdfPage),
          percent: pct,
          currentPage: pdfPage,
          pageCount: doc.numPages
        });
      } catch (err) {
        if (pdfRenderTaskRef.current === currentTask) {
          pdfRenderTaskRef.current = null;
        }
        if (
          !cancelled &&
          (err as { name?: string })?.name !== "RenderingCancelledException"
        ) {
          setError("Could not render this PDF page.");
        }
      }
    };

    void renderPage();
    return () => {
      cancelled = true;
      try {
        pdfRenderTaskRef.current?.cancel?.();
      } catch {
        // ignore
      }
    };
  }, [
    book.ebookFormat,
    pdfPage,
    pdfZoomMultiplier,
    pdfContainerWidth,
    pdfNumPages,
    emitProgressDebounced
  ]);

  const recomputeEpubNoteBadges = useCallback(() => {
    if (
      book.ebookFormat !== "epub" ||
      !readerPrefsRef.current.showAnnotations ||
      !epubContainerRef.current
    ) {
      setEpubNoteBadges([]);
      return;
    }
    const container = epubContainerRef.current;
    const vp = container.getBoundingClientRect();
    if (vp.width <= 0 || vp.height <= 0) {
      setEpubNoteBadges([]);
      return;
    }
    const annById = new Map(annotationsRef.current.map((a) => [a.id, a]));
    const next: Array<{
      annotation: ReaderAnnotation;
      noteCount: number;
      left: number;
      top: number;
    }> = [];
    const seen = new Set<string>();
    const groups = container.querySelectorAll("svg g[data-id]");
    groups.forEach((g) => {
      const id = g.getAttribute("data-id");
      if (!id || seen.has(id)) return;
      const ann = annById.get(id);
      if (!ann) return;
      const noteCount = getAnnotationNotes(ann).length;
      if (noteCount === 0) return;
      const rects = g.querySelectorAll("rect");
      if (rects.length === 0) return;
      const lastRect = rects[rects.length - 1].getBoundingClientRect();
      if (
        lastRect.width <= 0 ||
        lastRect.height <= 0 ||
        lastRect.right < vp.left + 2 ||
        lastRect.left > vp.right - 2 ||
        lastRect.bottom < vp.top + 2 ||
        lastRect.top > vp.bottom - 2
      ) {
        return;
      }
      seen.add(id);
      const badgeW = noteCount > 1 ? 30 : 22;
      const left = Math.max(
        4,
        Math.min(vp.width - badgeW - 4, lastRect.right - vp.left - 2)
      );
      const top = Math.max(
        4,
        Math.min(vp.height - 24, lastRect.top - vp.top - 8)
      );
      next.push({ annotation: ann, noteCount, left, top });
    });
    setEpubNoteBadges(next);
  }, [book.ebookFormat]);
  recomputeEpubNoteBadgesRef.current = recomputeEpubNoteBadges;

  // Sync persistent EPUB highlights & underlines onto epub.js rendition (respecting showAnnotations & light/dark theme)
  useEffect(() => {
    if (book.ebookFormat !== "epub") return;
    const rendition = epubRenditionRef.current;
    if (!rendition?.annotations) return;

    for (const [oldCfi, oldKind] of epubRenderedMarksRef.current.entries()) {
      try {
        rendition.annotations.remove(oldCfi, oldKind);
      } catch {
        // ignore if view detached
      }
    }
    // Prune any dangling hashes left by epubjs when remove() runs while views[] is empty
    const bySection = (
      rendition.annotations as unknown as {
        _annotations?: Record<string, unknown>;
        _annotationsBySectionIndex?: Record<string, string[]>;
      }
    )._annotationsBySectionIndex;
    const annStore = (
      rendition.annotations as unknown as {
        _annotations?: Record<string, unknown>;
      }
    )._annotations;
    if (bySection && annStore) {
      for (const secKey of Object.keys(bySection)) {
        bySection[secKey] = Array.from(
          new Set(bySection[secKey].filter((h) => h in annStore))
        );
      }
    }
    epubRenderedMarksRef.current.clear();

    if (!readerPrefs.showAnnotations) {
      setEpubNoteBadges([]);
      return;
    }

    const epubAnns = annotations.filter(
      (a) => a.format === "epub" && a.cfiRange
    );
    for (const ann of epubAnns) {
      if (!ann.cfiRange) continue;
      const palette = getAnnotationStyle(ann.color, readerTheme);
      const styleKind = getAnnotationStyleKind(ann);
      const notes = getAnnotationNotes(ann);
      const hasNote = notes.length > 0;
      const onMarkClick = (evt?: Event) => {
        if (evt?.type === "touchstart") return;
        lastHighlightClickAtRef.current = Date.now();
        setSelectedPassage(null);
        setPendingNoteDraft(false);
        setAnnotationNoteInput("");
        setActiveAnnotation({ annotation: ann, composerMode: null });
      };
      try {
        if (styleKind === "underline") {
          rendition.annotations.underline(
            ann.cfiRange,
            { id: ann.id, color: ann.color },
            onMarkClick,
            // marks-pane passes className directly to classList.add() — MUST be a single token with no spaces
            hasNote ? "endpaper-ul-noted" : "endpaper-ul",
            {
              "mix-blend-mode": palette.mixBlendMode
            }
          );
        } else {
          rendition.annotations.highlight(
            ann.cfiRange,
            { id: ann.id, color: ann.color },
            onMarkClick,
            hasNote ? "endpaper-hl-noted" : "endpaper-hl",
            {
              fill: palette.fill,
              "fill-opacity": palette.opacity,
              "mix-blend-mode": palette.mixBlendMode,
              ...(hasNote
                ? {
                    stroke: palette.border,
                    "stroke-width": "1.5",
                    "stroke-opacity": "0.95"
                  }
                : {})
            }
          );
        }
        epubRenderedMarksRef.current.set(ann.cfiRange, styleKind);
      } catch {
        // ignore invalid CFI
      }
    }
    const raf = requestAnimationFrame(() => recomputeEpubNoteBadges());
    return () => cancelAnimationFrame(raf);
  }, [
    book.ebookFormat,
    annotations,
    readerPrefs.showAnnotations,
    readerTheme,
    epubReadyNonce,
    recomputeEpubNoteBadges
  ]);

  // Reposition EPUB clickable note badges after page turns, typography reflows, or viewport resizes
  useEffect(() => {
    if (book.ebookFormat !== "epub") return;
    const raf = requestAnimationFrame(() => recomputeEpubNoteBadges());
    const timer = window.setTimeout(() => recomputeEpubNoteBadges(), 180);
    const onWinResize = () => recomputeEpubNoteBadges();
    window.addEventListener("resize", onWinResize);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener("resize", onWinResize);
    };
  }, [
    book.ebookFormat,
    currentEpubCfi,
    readerPrefs.fontSizePct,
    readerPrefs.lineHeight,
    readerPrefs.fontFamily,
    readerPrefs.margins,
    readerPrefs.showAnnotations,
    recomputeEpubNoteBadges
  ]);

  // Keep activeAnnotation synchronized with latest annotations prop (e.g. edits from Notes tab or Drawer)
  useEffect(() => {
    setActiveAnnotation((prev) => {
      if (!prev) return null;
      const fresh = annotations.find((a) => a.id === prev.annotation.id);
      if (!fresh) return null;
      if (fresh === prev.annotation) return prev;
      return { ...prev, annotation: fresh };
    });
  }, [annotations]);

  // Handle cross-tab "Jump to word" requests from BookDetailSheet's Notes tab (including cold mounts)
  useEffect(() => {
    if (!pendingJumpAnnotation) return;
    if (handledJumpNonceRef.current === pendingJumpAnnotation.nonce) return;

    const isEpubReady =
      book.ebookFormat === "epub" &&
      epubReadyNonce > 0 &&
      Boolean(epubRenditionRef.current);
    const isPdfReady = book.ebookFormat === "pdf" && pdfNumPages > 0;
    if (!isEpubReady && !isPdfReady) return;

    handledJumpNonceRef.current = pendingJumpAnnotation.nonce;
    if (!readerPrefsRef.current.showAnnotations) {
      updatePrefs({ showAnnotations: true });
    }
    if (
      book.ebookFormat === "epub" &&
      pendingJumpAnnotation.cfiRange &&
      epubRenditionRef.current?.display
    ) {
      void epubRenditionRef.current.display(pendingJumpAnnotation.cfiRange);
    } else if (
      book.ebookFormat === "pdf" &&
      typeof pendingJumpAnnotation.pageNumber === "number"
    ) {
      const clamped = Math.max(
        1,
        Math.min(pdfNumPages, pendingJumpAnnotation.pageNumber)
      );
      setPdfPage(clamped);
    }
    const targetAnn = annotations.find(
      (a) => a.id === pendingJumpAnnotation.annotationId
    );
    if (targetAnn) {
      setSelectedPassage(null);
      setPendingNoteDraft(false);
      setAnnotationNoteInput("");
      setActiveAnnotation({ annotation: targetAnn, composerMode: null });
    }
    onJumpAnnotationHandled?.();
  }, [
    pendingJumpAnnotation,
    book.ebookFormat,
    epubReadyNonce,
    pdfNumPages,
    annotations,
    updatePrefs,
    onJumpAnnotationHandled
  ]);

  // Listen to iOS Safari / desktop selectionchange inside PDF transparent TextLayer or fallback text box
  useEffect(() => {
    if (book.ebookFormat !== "pdf") return;
    let selTimer: number | null = null;
    const capturePdfSelection = () => {
      if (
        savingAnnotationRef.current ||
        activeAnnotationRef.current?.composerMode
      ) {
        return;
      }
      const sel = window.getSelection();
      const layer = pdfTextLayerRef.current;
      const fallback = pdfTextContainerRef.current;
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
      const inLayer =
        Boolean(layer) &&
        (layer!.contains(sel.anchorNode) || layer!.contains(sel.focusNode));
      const inFallback =
        Boolean(fallback) &&
        (fallback!.contains(sel.anchorNode) || fallback!.contains(sel.focusNode));
      if (!inLayer && !inFallback) return;

      const text = sel.toString().trim();
      if (text.length < 2) return;

      let rects: PdfNormalizedRect[] | undefined;
      if (inLayer && pdfCanvasRef.current) {
        const canvasRect = pdfCanvasRef.current.getBoundingClientRect();
        const range = sel.getRangeAt(0);
        const rawRects = Array.from(range.getClientRects()).map((r) => ({
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height
        }));
        const normalized = normalizePdfClientRects(rawRects, {
          left: canvasRect.left,
          top: canvasRect.top,
          width: canvasRect.width,
          height: canvasRect.height
        });
        if (normalized.length > 0) rects = normalized;
      }

      setActiveAnnotation(null);
      setPendingNoteDraft(false);
      setAnnotationNoteInput("");
      setSelectionMenuExpanded(false);
      setSelectedPassage({
        text,
        location: `PDF p. ${pdfPage} / ${pdfNumPages}`,
        pageNumber: pdfPage,
        rects
      });
    };

    const onSelectionChange = () => {
      if (selTimer !== null) window.clearTimeout(selTimer);
      selTimer = window.setTimeout(() => {
        selTimer = null;
        capturePdfSelection();
      }, 220);
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      if (selTimer !== null) window.clearTimeout(selTimer);
    };
  }, [book.ebookFormat, pdfPage, pdfNumPages]);

  const handlePrevPage = useCallback(() => {
    setSelectedPassage(null);
    setActiveAnnotation(null);
    setPendingNoteDraft(false);
    pendingPinchScrollRef.current = null;
    if (book.ebookFormat === "epub") {
      void epubRenditionRef.current?.prev?.();
    } else if (book.ebookFormat === "pdf") {
      setPdfPage((p) => Math.max(1, p - 1));
    }
  }, [book.ebookFormat]);

  const handleNextPage = useCallback(() => {
    setSelectedPassage(null);
    setActiveAnnotation(null);
    setPendingNoteDraft(false);
    pendingPinchScrollRef.current = null;
    if (book.ebookFormat === "epub") {
      void epubRenditionRef.current?.next?.();
    } else if (book.ebookFormat === "pdf") {
      setPdfPage((p) => Math.min(Math.max(1, pdfNumPages), p + 1));
    }
  }, [book.ebookFormat, pdfNumPages]);

  const dispatchKindleTap = useCallback(
    (viewportX: number) => {
      if (
        !readerPrefsRef.current.distractFree ||
        !book.ebookFormat ||
        loadingRef.current ||
        errorRef.current
      ) {
        return;
      }
      if (Date.now() - lastSwipeAtRef.current < 380) return;
      if (Date.now() - lastHighlightClickAtRef.current < 320) return;
      if (activeAnnotationRef.current) {
        setActiveAnnotation(null);
        return;
      }
      if (selectedPassageRef.current) {
        setSelectedPassage(null);
        setPendingNoteDraft(false);
        return;
      }
      if (showKindleAaRef.current) {
        setShowKindleAa(false);
        return;
      }
      if (tocOpenRef.current) {
        setTocOpen(false);
        return;
      }
      const rect = readerSurfaceRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const zone = classifyKindleTapZone(viewportX, rect.left, rect.width);
      if (zone === "prev") {
        handlePrevPage();
      } else if (zone === "next") {
        handleNextPage();
      } else {
        setShowKindleUi((prev) => {
          const next = !prev;
          if (!next) setMobileSettingsOpen(false);
          return next;
        });
        setShowKindleAa(false);
      }
    },
    [book.ebookFormat, handlePrevPage, handleNextPage]
  );
  dispatchKindleTapRef.current = dispatchKindleTap;

  const handleReaderSurfacePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      surfacePointerRef.current = {
        x: e.clientX,
        y: e.clientY,
        t: Date.now()
      };
    },
    []
  );

  const handleReaderSurfaceClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (loading || error) return;
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl?.closest(
          '[data-kindle-chrome="true"], a[href], button, input, select, textarea, summary'
        )
      ) {
        return;
      }
      const down = surfacePointerRef.current;
      if (
        down &&
        (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10 ||
          Date.now() - down.t > 600)
      ) {
        return;
      }
      const sel = window.getSelection?.();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        return;
      }
      if (!activeKindleMode) {
        if (Date.now() - lastHighlightClickAtRef.current < 320) return;
        if (
          activeAnnotationRef.current &&
          !activeAnnotationRef.current.composerMode
        ) {
          setActiveAnnotation(null);
        }
        if (selectedPassageRef.current) {
          setSelectedPassage(null);
          setPendingNoteDraft(false);
        }
        return;
      }
      const scroller = pdfScrollContainerRef.current;
      if (scroller && book.ebookFormat === "pdf") {
        const sr = scroller.getBoundingClientRect();
        const hitVerticalScrollbar =
          scroller.scrollHeight > scroller.clientHeight &&
          e.clientX > sr.right - 18;
        const hitHorizontalScrollbar =
          scroller.scrollWidth > scroller.clientWidth &&
          e.clientY > sr.bottom - 18;
        if (hitVerticalScrollbar || hitHorizontalScrollbar) return;
      }
      dispatchKindleTap(e.clientX);
    },
    [activeKindleMode, loading, error, book.ebookFormat, dispatchKindleTap]
  );

  // Keyboard arrow navigation & layered Escape dismissal (works in outer window and inside EPUB iframe)
  const handleReaderKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "f"
      ) {
        e.preventDefault();
        e.stopImmediatePropagation?.();
        setDrawerTab("search");
        setTocOpen(true);
        window.setTimeout(() => {
          inBookSearchInputRef.current?.focus();
          inBookSearchInputRef.current?.select();
        }, 0);
        return;
      }

      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (e.key === "Escape") {
        if (activeAnnotationRef.current) {
          e.preventDefault();
          e.stopImmediatePropagation?.();
          setActiveAnnotation(null);
          return;
        }
        if (selectedPassageRef.current) {
          e.preventDefault();
          e.stopImmediatePropagation?.();
          setSelectedPassage(null);
          setPendingNoteDraft(false);
          return;
        }
        if (showKindleAaRef.current) {
          e.preventDefault();
          e.stopImmediatePropagation?.();
          setShowKindleAa(false);
          return;
        }
        if (tocOpenRef.current) {
          e.preventDefault();
          e.stopImmediatePropagation?.();
          setTocOpen(false);
          return;
        }
        if (activeKindleMode && showKindleUiRef.current) {
          e.preventDefault();
          e.stopImmediatePropagation?.();
          setShowKindleUi(false);
          setMobileSettingsOpen(false);
          return;
        }
        if (activeKindleMode) {
          e.preventDefault();
          e.stopImmediatePropagation?.();
          toggleKindleMode();
          return;
        }
        if (focusModeRef.current) {
          e.preventDefault();
          e.stopImmediatePropagation?.();
          onToggleFocusMode();
          return;
        }
        return;
      }

      if (inEditable) return;
      if (e.key === "ArrowLeft") handlePrevPage();
      if (e.key === "ArrowRight") handleNextPage();
    },
    [
      activeKindleMode,
      handlePrevPage,
      handleNextPage,
      toggleKindleMode,
      onToggleFocusMode
    ]
  );
  readerKeyHandlerRef.current = handleReaderKeyDown;

  useEffect(() => {
    if (!book.ebookFormat) return;
    const onKey = (e: KeyboardEvent) => readerKeyHandlerRef.current(e);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [book.ebookFormat]);

  // Native two-finger pinch-to-zoom & single-finger swipe navigation on PDF scroll container
  useEffect(() => {
    if (book.ebookFormat !== "pdf") return;
    const scroller = pdfScrollContainerRef.current;
    if (!scroller) return;

    const getTouchDist = (t0: Touch, t1: Touch) =>
      Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pdfSwipeRef.current = null;
        const rect = scroller.getBoundingClientRect();
        const canvasRect = pdfCanvasRef.current?.getBoundingClientRect();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        pdfPinchRef.current = {
          startDist: Math.max(10, getTouchDist(t0, t1)),
          startMultiplier: pdfZoomMultiplierRef.current,
          focalX: (t0.clientX + t1.clientX) / 2 - rect.left,
          focalY: (t0.clientY + t1.clientY) / 2 - rect.top,
          prevScrollLeft: scroller.scrollLeft,
          prevScrollTop: scroller.scrollTop,
          prevOffsetX: canvasRect
            ? canvasRect.left - rect.left + scroller.scrollLeft
            : 0,
          prevOffsetY: canvasRect
            ? canvasRect.top - rect.top + scroller.scrollTop
            : 0,
          latestRatio: 1
        };
        return;
      }

      if (e.touches.length > 2 && pdfSwipeRef.current) {
        pdfSwipeRef.current.maxTouches = Math.max(
          pdfSwipeRef.current.maxTouches,
          e.touches.length
        );
        return;
      }

      if (
        e.touches.length === 1 &&
        !(e.target as HTMLElement | null)?.closest("details")
      ) {
        pdfSwipeRef.current = {
          startX: e.touches[0].clientX,
          startY: e.touches[0].clientY,
          maxTouches: 1
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pdfPinchRef.current) {
        e.preventDefault();
        const pinch = pdfPinchRef.current;
        const dist = getTouchDist(e.touches[0], e.touches[1]);
        const nextMult = clampPdfZoomMultiplier(
          pinch.startMultiplier * (dist / pinch.startDist)
        );
        const clampedRatio = nextMult / pinch.startMultiplier;
        pinch.latestRatio = clampedRatio;
        if (pdfPinchWrapperRef.current) {
          const originX = Math.max(
            0,
            pinch.prevScrollLeft + pinch.focalX - pinch.prevOffsetX
          );
          const originY = Math.max(
            0,
            pinch.prevScrollTop + pinch.focalY - pinch.prevOffsetY
          );
          pdfPinchWrapperRef.current.style.transformOrigin = `${originX.toFixed(1)}px ${originY.toFixed(1)}px`;
          pdfPinchWrapperRef.current.style.transform = `scale(${clampedRatio.toFixed(4)})`;
        }
      }
    };

    const finishTouch = (e: TouchEvent) => {
      if (pdfPinchRef.current && e.touches.length < 2) {
        const pinch = pdfPinchRef.current;
        pdfPinchRef.current = null;
        const finalMult = clampPdfZoomMultiplier(
          pinch.startMultiplier * pinch.latestRatio
        );
        if (Math.abs(finalMult - pinch.startMultiplier) >= 0.02) {
          lastSwipeAtRef.current = Date.now();
          pendingPinchScrollRef.current = {
            prevScrollLeft: pinch.prevScrollLeft,
            prevScrollTop: pinch.prevScrollTop,
            focalViewportX: pinch.focalX,
            focalViewportY: pinch.focalY,
            scaleRatio: finalMult / pinch.startMultiplier,
            prevOffsetX: pinch.prevOffsetX,
            prevOffsetY: pinch.prevOffsetY
          };
          setPdfZoomMultiplier(finalMult);
        } else if (pdfPinchWrapperRef.current) {
          pdfPinchWrapperRef.current.style.transform = "";
        }
        return;
      }

      if (pdfSwipeRef.current && e.touches.length === 0) {
        const swipe = pdfSwipeRef.current;
        pdfSwipeRef.current = null;
        const changed = e.changedTouches[0];
        if (!changed) return;
        const turn = isHorizontalSwipePageTurn({
          dx: changed.clientX - swipe.startX,
          dy: changed.clientY - swipe.startY,
          touchCount: swipe.maxTouches,
          zoomMultiplier: pdfZoomMultiplierRef.current
        });
        if (turn === "prev") {
          lastSwipeAtRef.current = Date.now();
          handlePrevPage();
        } else if (turn === "next") {
          lastSwipeAtRef.current = Date.now();
          handleNextPage();
        }
      }
    };

    const onTouchCancel = () => {
      pdfPinchRef.current = null;
      pdfSwipeRef.current = null;
      if (pdfPinchWrapperRef.current) {
        pdfPinchWrapperRef.current.style.transform = "";
      }
    };

    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("touchend", finishTouch, { passive: true });
    scroller.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchmove", onTouchMove);
      scroller.removeEventListener("touchend", finishTouch);
      scroller.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [book.ebookFormat, handlePrevPage, handleNextPage]);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
      uploadAbortRef.current = null;
    };
  }, [book.id]);

  const handleUploadEbook = async (file: File) => {
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setError(null);
    setUploading(true);
    setUploadProgress({
      fileName: file.name,
      progress: {
        loadedBytes: 0,
        totalBytes: file.size > 0 ? file.size : null,
        percent: file.size > 0 ? 0 : null,
        speedBytesPerSec: null
      }
    });
    cancelPendingProgress();
    try {
      const form = new FormData();
      form.append("file", file);
      const data = await uploadFormDataWithProgress<{
        book?: Book;
        error?: string;
      }>({
        url: `/api/books/${encodeURIComponent(book.id)}/ebook`,
        formData: form,
        signal: controller.signal,
        onProgress: (progress) => {
          setUploadProgress((prev) => (prev ? { ...prev, progress } : prev));
        }
      });
      await deleteCachedEbook(book.id);
      if (data.book) {
        onBookUpdated(data.book);
      }
    } catch (err) {
      if (isUploadAbortError(err)) {
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : "Upload failed.");
      }
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
      }
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleRemoveEbook = async () => {
    setError(null);
    setUploading(true);
    cancelPendingProgress();
    try {
      const res = await fetch(
        `/api/books/${encodeURIComponent(book.id)}/ebook`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          (data as { error?: string }).error || "Could not remove ebook."
        );
      }
      await deleteCachedEbook(book.id);
      if (data.book) {
        onBookUpdated(data.book);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove ebook.");
    } finally {
      setUploading(false);
    }
  };

  const clearReaderSelection = useCallback(() => {
    try {
      window.getSelection?.()?.removeAllRanges?.();
      const contents = epubRenditionRef.current?.getContents?.() as
        | Array<{ window?: Window }>
        | undefined;
      contents?.forEach((c) => c.window?.getSelection?.()?.removeAllRanges?.());
    } catch {
      // ignore
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setQuoteToast(msg);
    if (quoteToastTimerRef.current !== null) {
      window.clearTimeout(quoteToastTimerRef.current);
    }
    quoteToastTimerRef.current = window.setTimeout(() => {
      quoteToastTimerRef.current = null;
      setQuoteToast(null);
    }, 2600);
  }, []);

  const handleSaveSelectedQuote = () => {
    if (!selectedPassage) return;
    onSaveQuote({
      text: selectedPassage.text,
      location: selectedPassage.location,
      ...(selectedPassage.cfiRange ? { cfi: selectedPassage.cfiRange } : {}),
      ...(book.ebookFormat === "pdf" ? { pageNumber: pdfPage } : {})
    });
    setSelectedPassage(null);
    setPendingNoteDraft(false);
    clearReaderSelection();
    showToast("Saved passage to your Quotes.");
  };

  const handleCreateHighlightFromSelection = async (
    color: AnnotationColor,
    openNoteEditor = false,
    styleOverride?: AnnotationStyle
  ) => {
    if (!selectedPassage || !onUpsertAnnotation || !book.ebookFormat) return;
    const style = styleOverride ?? readerPrefs.defaultAnnotationStyle;
    const passage = selectedPassage;
    clearReaderSelection();
    savingAnnotationRef.current = true;
    setSavingAnnotation(true);
    try {
      updatePrefs({
        defaultHighlightColor: color,
        defaultAnnotationStyle: style,
        showAnnotations: true
      });
      const saved = await onUpsertAnnotation(book.id, {
        format: book.ebookFormat,
        color,
        style,
        text: passage.text,
        location: passage.location,
        ...(passage.cfiRange ? { cfiRange: passage.cfiRange } : {}),
        ...(book.ebookFormat === "pdf"
          ? {
              pageNumber: passage.pageNumber ?? pdfPage,
              rects: passage.rects
            }
          : {})
      });
      setSelectedPassage(null);
      setPendingNoteDraft(false);
      if (openNoteEditor) {
        setAnnotationNoteInput("");
        setActiveAnnotation({ annotation: saved, composerMode: "add" });
      } else {
        showToast(
          style === "underline" ? "Underlined passage." : "Highlighted passage."
        );
      }
    } catch {
      showToast("Could not save highlight.");
    } finally {
      savingAnnotationRef.current = false;
      setSavingAnnotation(false);
    }
  };

  const handleUpdateActiveAnnotation = async (patch: {
    color?: AnnotationColor;
    style?: AnnotationStyle;
    note?: string;
    addNoteText?: string;
    updateNote?: { id: string; text: string };
    deleteNoteId?: string;
    closeAfter?: boolean;
  }) => {
    if (!activeAnnotation || !onUpdateAnnotation) return;
    setSavingAnnotation(true);
    try {
      const updated = await onUpdateAnnotation(
        book.id,
        activeAnnotation.annotation.id,
        {
          ...(patch.color ? { color: patch.color } : {}),
          ...(patch.style ? { style: patch.style } : {}),
          ...(patch.note !== undefined ? { note: patch.note } : {}),
          ...(patch.addNoteText !== undefined
            ? { addNoteText: patch.addNoteText }
            : {}),
          ...(patch.updateNote ? { updateNote: patch.updateNote } : {}),
          ...(patch.deleteNoteId ? { deleteNoteId: patch.deleteNoteId } : {})
        }
      );
      if (patch.color || patch.style) {
        updatePrefs({
          ...(patch.color ? { defaultHighlightColor: patch.color } : {}),
          ...(patch.style ? { defaultAnnotationStyle: patch.style } : {}),
          showAnnotations: true
        });
      }
      const isNoteSave =
        patch.note !== undefined ||
        patch.addNoteText !== undefined ||
        patch.updateNote !== undefined;
      if (patch.closeAfter) {
        setActiveAnnotation(null);
      } else {
        if (isNoteSave) {
          setAnnotationNoteInput("");
        }
        setActiveAnnotation((prev) =>
          prev
            ? {
                annotation: updated,
                composerMode: isNoteSave ? null : prev.composerMode
              }
            : { annotation: updated, composerMode: null }
        );
      }
    } catch {
      showToast("Could not update highlight.");
    } finally {
      setSavingAnnotation(false);
    }
  };

  const handleDeleteActiveAnnotation = async () => {
    if (!activeAnnotation || !onDeleteAnnotation) return;
    setSavingAnnotation(true);
    try {
      await onDeleteAnnotation(book.id, activeAnnotation.annotation.id);
      setActiveAnnotation(null);
      showToast("Highlight removed.");
    } catch {
      showToast("Could not delete highlight.");
    } finally {
      setSavingAnnotation(false);
    }
  };

  const handlePromoteAnnotationToQuote = (ann: ReaderAnnotation) => {
    onSaveQuote({
      text: ann.text,
      location: ann.location,
      ...(ann.cfiRange ? { cfi: ann.cfiRange } : {}),
      ...(typeof ann.pageNumber === "number" ? { pageNumber: ann.pageNumber } : {})
    });
    showToast("Saved highlight to your Quotes.");
  };

  const handlePdfTextSelection = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const text = sel.toString().trim();
    if (text.length < 2) return;
    const layer = pdfTextLayerRef.current;
    const inLayer =
      Boolean(layer) &&
      (layer!.contains(sel.anchorNode) || layer!.contains(sel.focusNode));
    let rects: PdfNormalizedRect[] | undefined;
    if (inLayer && pdfCanvasRef.current) {
      const canvasRect = pdfCanvasRef.current.getBoundingClientRect();
      const rawRects = Array.from(sel.getRangeAt(0).getClientRects()).map(
        (r) => ({
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height
        })
      );
      const normalized = normalizePdfClientRects(rawRects, {
        left: canvasRect.left,
        top: canvasRect.top,
        width: canvasRect.width,
        height: canvasRect.height
      });
      if (normalized.length > 0) rects = normalized;
    }
    setActiveAnnotation(null);
    setPendingNoteDraft(false);
    setAnnotationNoteInput("");
    setSelectedPassage({
      text,
      location: `PDF p. ${pdfPage} / ${pdfNumPages}`,
      pageNumber: pdfPage,
      rects
    });
  };

  const currentBookmarkMatch = bookmarks.find((b) =>
    book.ebookFormat === "pdf"
      ? b.pageNumber === pdfPage
      : Boolean(currentEpubCfi && b.cfi === currentEpubCfi)
  );

  const handleToggleCurrentBookmark = () => {
    if (currentBookmarkMatch) {
      setBookmarks(removeReaderBookmark(book.id, currentBookmarkMatch.id));
      return;
    }
    if (book.ebookFormat === "pdf") {
      const label =
        pdfNumPages > 0 ? `Page ${pdfPage} / ${pdfNumPages}` : `Page ${pdfPage}`;
      setBookmarks(addReaderBookmark(book.id, { label, pageNumber: pdfPage }));
    } else if (currentEpubCfi) {
      const label = chapterLabel
        ? `${chapterLabel} (${progressPct}%)`
        : `${progressPct}% read`;
      setBookmarks(
        addReaderBookmark(book.id, { label, cfi: currentEpubCfi })
      );
    }
  };

  const handleJumpToLocation = (target: {
    cfi?: string;
    pageNumber?: number;
  }) => {
    if (book.ebookFormat === "pdf" && typeof target.pageNumber === "number") {
      const clamped =
        pdfNumPages > 0
          ? Math.max(1, Math.min(pdfNumPages, target.pageNumber))
          : Math.max(1, target.pageNumber);
      setPdfPage(clamped);
      setTocOpen(false);
    } else if (book.ebookFormat === "epub" && target.cfi) {
      void epubRenditionRef.current?.display?.(target.cfi);
      setTocOpen(false);
    }
  };

  const clearTemporarySearchHighlight = useCallback(() => {
    if (searchHighlightTimerRef.current !== null) {
      window.clearTimeout(searchHighlightTimerRef.current);
      searchHighlightTimerRef.current = null;
    }
    setPdfSearchHighlight(null);

    const textLayerEl = pdfTextLayerRef.current;
    if (textLayerEl) {
      const spans = textLayerEl.querySelectorAll("span.pdf-search-match");
      spans.forEach((span) => span.classList.remove("pdf-search-match"));
    }

    const prevEpubCfi = epubSearchHighlightCfiRef.current;
    if (prevEpubCfi) {
      epubSearchHighlightCfiRef.current = null;
      if (!epubRenderedMarksRef.current.has(prevEpubCfi)) {
        try {
          epubRenditionRef.current?.annotations?.remove(
            prevEpubCfi,
            "highlight"
          );
        } catch {
          // ignore if rendition is detached
        }
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      searchRunIdRef.current += 1;
      if (searchHighlightTimerRef.current !== null) {
        window.clearTimeout(searchHighlightTimerRef.current);
        searchHighlightTimerRef.current = null;
      }
    };
  }, []);

  const applyPdfTextLayerHighlight = useCallback(
    (query: string, targetPage: number) => {
      const textLayerEl = pdfTextLayerRef.current;
      if (!textLayerEl) return;
      const spans = Array.from(textLayerEl.querySelectorAll("span"));
      for (const span of spans) {
        span.classList.remove("pdf-search-match");
      }

      const needle = query.trim().toLowerCase();
      if (!needle || targetPage !== pdfPage || spans.length === 0) return;

      const matchedSpans: HTMLSpanElement[] = [];
      for (const span of spans) {
        if ((span.textContent || "").toLowerCase().includes(needle)) {
          matchedSpans.push(span);
        }
      }

      // Fallback when a multi-word phrase spans adjacent pdf.js TextLayer spans
      if (matchedSpans.length === 0) {
        let combined = "";
        const ranges: Array<{ span: HTMLSpanElement; start: number; end: number }> = [];
        for (const span of spans) {
          const text = span.textContent || "";
          if (!text) continue;
          const start = combined.length;
          combined += (combined ? " " : "") + text;
          ranges.push({ span, start, end: combined.length });
        }
        const idx = combined.toLowerCase().indexOf(needle);
        if (idx !== -1) {
          const matchEnd = idx + needle.length;
          for (const r of ranges) {
            if (r.end > idx && r.start < matchEnd) {
              matchedSpans.push(r.span);
            }
          }
        }
      }

      for (const span of matchedSpans) {
        span.classList.add("pdf-search-match");
      }
      if (matchedSpans[0]) {
        matchedSpans[0].scrollIntoView({ block: "center", behavior: "smooth" });
      }
    },
    [pdfPage]
  );

  useEffect(() => {
    if (!pdfSearchHighlight) {
      const textLayerEl = pdfTextLayerRef.current;
      if (textLayerEl) {
        textLayerEl
          .querySelectorAll("span.pdf-search-match")
          .forEach((span) => span.classList.remove("pdf-search-match"));
      }
      return;
    }
    if (pdfSearchHighlight.pageNumber !== pdfPage) return;
    const raf = requestAnimationFrame(() => {
      applyPdfTextLayerHighlight(
        pdfSearchHighlight.query,
        pdfSearchHighlight.pageNumber
      );
    });
    return () => cancelAnimationFrame(raf);
  }, [pdfSearchHighlight, pdfPage, pdfPageText, applyPdfTextLayerHighlight]);

  const runInBookSearch = useCallback(
    async (rawQuery: string) => {
      const q = rawQuery.trim();
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      const runId = ++searchRunIdRef.current;
      clearTemporarySearchHighlight();

      if (!q) {
        setInBookSearchHits([]);
        setActiveSearchMatchIndex(-1);
        setInBookSearching(false);
        setInBookSearchDone(false);
        return;
      }

      setInBookSearching(true);
      setInBookSearchDone(false);
      setActiveSearchMatchIndex(-1);
      const hits: InBookSearchHit[] = [];

      try {
        if (book.ebookFormat === "pdf") {
          const doc = pdfDocRef.current;
          if (!doc) return;
          const totalPages = doc.numPages || pdfNumPages || 0;
          for (let p = 1; p <= totalPages; p += 1) {
            if (controller.signal.aborted || searchRunIdRef.current !== runId) {
              return;
            }
            if (hits.length >= MAX_IN_BOOK_SEARCH_HITS) break;
            try {
              const page = await doc.getPage(p);
              if (controller.signal.aborted || searchRunIdRef.current !== runId) {
                return;
              }
              const textContent = await page.getTextContent();
              if (controller.signal.aborted || searchRunIdRef.current !== runId) {
                return;
              }
              const extracted = (
                textContent.items as Array<{ str?: string }>
              )
                .map((item) => item.str || "")
                .join(" ")
                .replace(/\s+/g, " ")
                .trim();

              const pageHits = findTextOccurrencesInPage(
                extracted,
                q,
                p,
                MAX_IN_BOOK_SEARCH_HITS - hits.length
              );
              for (const ph of pageHits) {
                hits.push({
                  id: ph.id,
                  index: hits.length,
                  format: "pdf",
                  pageNumber: ph.pageNumber,
                  locationLabel: `Page ${ph.pageNumber}`,
                  excerpt: ph.excerpt,
                  before: ph.before,
                  match: ph.match,
                  after: ph.after
                });
              }
            } catch {
              // skip unreadable page
            }
          }
        } else if (book.ebookFormat === "epub") {
          const epubBook = epubBookRef.current;
          if (!epubBook) return;
          const tocLabelByHref = new Map<string, string>();
          for (const item of tocItems) {
            const baseHref = item.href.split("#")[0];
            if (baseHref && !tocLabelByHref.has(baseHref)) {
              tocLabelByHref.set(baseHref, item.label);
            }
          }
          const spineItems: Array<{
            href?: string;
            load: (loader: unknown) => Promise<unknown>;
            find: (query: string) => Array<{ cfi?: string; excerpt?: string }>;
            unload: () => void;
          }> = [];
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          epubBook.spine?.each?.((item: any) => spineItems.push(item));

          for (let sIdx = 0; sIdx < spineItems.length; sIdx += 1) {
            if (controller.signal.aborted || searchRunIdRef.current !== runId) {
              return;
            }
            if (hits.length >= MAX_IN_BOOK_SEARCH_HITS) break;
            const section = spineItems[sIdx];
            try {
              await section.load(epubBook.load.bind(epubBook));
              if (controller.signal.aborted || searchRunIdRef.current !== runId) {
                return;
              }
              const found = section.find(q) || [];
              const baseHref = section.href?.split("#")[0] || "";
              const sectionLabel =
                (baseHref && tocLabelByHref.get(baseHref)) ||
                `Section ${sIdx + 1}`;
              for (const f of found) {
                if (f?.cfi && f?.excerpt) {
                  const snippet = splitExcerptForQuery(f.excerpt, q);
                  hits.push({
                    id: `epub-${sIdx}-${hits.length}`,
                    index: hits.length,
                    format: "epub",
                    cfi: f.cfi,
                    locationLabel: sectionLabel,
                    excerpt: snippet.excerpt,
                    before: snippet.before,
                    match: snippet.match,
                    after: snippet.after
                  });
                  if (hits.length >= MAX_IN_BOOK_SEARCH_HITS) break;
                }
              }
            } catch {
              // skip unreadable spine section
            } finally {
              try {
                section.unload();
              } catch {
                // ignore
              }
            }
          }
        }

        if (!controller.signal.aborted && searchRunIdRef.current === runId) {
          setInBookSearchHits(hits);
          setActiveSearchMatchIndex(hits.length > 0 ? 0 : -1);
          const firstHit = hits[0];
          if (firstHit) {
            if (firstHit.format === "pdf" && typeof firstHit.pageNumber === "number") {
              const clamped =
                pdfNumPages > 0
                  ? Math.max(1, Math.min(pdfNumPages, firstHit.pageNumber))
                  : Math.max(1, firstHit.pageNumber);
              if (clamped !== pdfPage) {
                setPdfPage(clamped);
              }
              setPdfSearchHighlight({
                query: q,
                pageNumber: clamped,
                nonce: Date.now()
              });
              searchHighlightTimerRef.current = window.setTimeout(() => {
                setPdfSearchHighlight(null);
              }, 3000);
            } else if (firstHit.format === "epub" && firstHit.cfi) {
              void epubRenditionRef.current?.display?.(firstHit.cfi);
            }
          }
        }
      } finally {
        if (!controller.signal.aborted && searchRunIdRef.current === runId) {
          setInBookSearching(false);
          setInBookSearchDone(true);
        }
      }
    },
    [book.ebookFormat, clearTemporarySearchHighlight, pdfNumPages, tocItems]
  );

  const handleRunInBookSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void runInBookSearch(inBookSearchQuery);
  };

  const jumpToSearchHit = useCallback(
    async (index: number) => {
      const hit = inBookSearchHits[index];
      if (!hit) return;
      setActiveSearchMatchIndex(index);
      clearTemporarySearchHighlight();

      if (hit.format === "pdf" && typeof hit.pageNumber === "number") {
        const clamped =
          pdfNumPages > 0
            ? Math.max(1, Math.min(pdfNumPages, hit.pageNumber))
            : Math.max(1, hit.pageNumber);
        if (clamped !== pdfPage) {
          setPdfPage(clamped);
        }
        setPdfSearchHighlight({
          query: inBookSearchQuery.trim(),
          pageNumber: clamped,
          nonce: Date.now()
        });
        searchHighlightTimerRef.current = window.setTimeout(() => {
          setPdfSearchHighlight(null);
        }, 3000);
      } else if (hit.format === "epub" && hit.cfi) {
        const rendition = epubRenditionRef.current;
        if (!rendition) return;
        try {
          await rendition.display?.(hit.cfi);
        } catch {
          // ignore display error
        }
        if (
          rendition.annotations &&
          !epubRenderedMarksRef.current.has(hit.cfi)
        ) {
          try {
            rendition.annotations.highlight(
              hit.cfi,
              { searchMatch: true },
              undefined,
              "endpaper-search-hl",
              {
                fill: "#F2C14E",
                "fill-opacity": "0.48",
                "mix-blend-mode": readerTheme === "night" ? "screen" : "multiply"
              }
            );
            epubSearchHighlightCfiRef.current = hit.cfi;
            searchHighlightTimerRef.current = window.setTimeout(() => {
              const cfiToClear = epubSearchHighlightCfiRef.current;
              if (cfiToClear && !epubRenderedMarksRef.current.has(cfiToClear)) {
                try {
                  epubRenditionRef.current?.annotations?.remove(
                    cfiToClear,
                    "highlight"
                  );
                } catch {
                  // ignore
                }
              }
              epubSearchHighlightCfiRef.current = null;
            }, 3000);
          } catch {
            // ignore invalid CFI
          }
        }
      }
    },
    [
      clearTemporarySearchHighlight,
      inBookSearchHits,
      inBookSearchQuery,
      pdfNumPages,
      pdfPage,
      readerTheme
    ]
  );

  const handleStepSearchMatch = useCallback(
    (delta: 1 | -1) => {
      const nextIdx = stepSearchMatchIndex(
        activeSearchMatchIndex,
        delta,
        inBookSearchHits.length
      );
      if (nextIdx >= 0) {
        void jumpToSearchHit(nextIdx);
      }
    },
    [activeSearchMatchIndex, inBookSearchHits.length, jumpToSearchHit]
  );

  const handleFindInBookFromSelection = useCallback(
    (text: string) => {
      const q = text.trim();
      if (!q) return;
      setSelectedPassage(null);
      setPendingNoteDraft(false);
      clearReaderSelection();
      setDrawerTab("search");
      setTocOpen(true);
      setInBookSearchQuery(q);
      void runInBookSearch(q);
      window.setTimeout(() => {
        inBookSearchInputRef.current?.focus();
      }, 0);
    },
    [clearReaderSelection, runInBookSearch]
  );

  const lookupDictionary = useCallback(
    async (rawQuery: string, translateIdOverride?: boolean) => {
      const normalized = rawQuery.trim().replace(/\s+/g, " ");
      if (!normalized) {
        dictionaryAbortRef.current?.abort();
        setDictionaryResult(null);
        setDictionaryError(null);
        setDictionaryLoading(false);
        return;
      }
      const useIndonesian = translateIdOverride ?? dictionaryTranslateToId;
      dictionaryAbortRef.current?.abort();
      const controller = new AbortController();
      dictionaryAbortRef.current = controller;
      setDictionaryLoading(true);
      setDictionaryError(null);
      try {
        const params = new URLSearchParams({
          word: normalized,
          translate: useIndonesian ? "id" : "none"
        });
        if (book.title) {
          params.set("bookTitle", book.title);
        }
        if (book.authors?.[0]) {
          params.set("bookAuthor", book.authors[0]);
        }
        const res = await fetch(`/api/dictionary?${params.toString()}`, {
          signal: controller.signal
        });
        const data = (await res.json().catch(() => null)) as
          | (DictionaryLookupResult & { error?: string })
          | null;
        if (controller.signal.aborted) return;
        if (!res.ok || !data) {
          setDictionaryResult(null);
          setDictionaryError(data?.error || "Could not look up word.");
          return;
        }
        setDictionaryResult(data);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setDictionaryResult(null);
        setDictionaryError("Could not reach dictionary service.");
      } finally {
        if (!controller.signal.aborted) {
          setDictionaryLoading(false);
        }
      }
    },
    [book.authors, book.title, dictionaryTranslateToId]
  );

  const handleDefineFromSelection = useCallback(
    (passageOverride?: {
      text: string;
      location?: string;
      cfiRange?: string;
      rects?: PdfNormalizedRect[];
      pageNumber?: number;
    }) => {
      const target = passageOverride || selectedPassage;
      if (!target) return;
      const rawTrimmed = target.text.trim().replace(/\s+/g, " ");
      if (!rawTrimmed) return;
      const trimmed =
        rawTrimmed.length > 500 ? rawTrimmed.slice(0, 500).trim() : rawTrimmed;
      setDictionaryTargetPassage(target);
      setSelectedPassage(null);
      setSelectionMenuExpanded(false);
      setActiveAnnotation(null);
      setPendingNoteDraft(false);
      clearReaderSelection();
      setDrawerTab("dictionary");
      setTocOpen(true);
      setDictionaryQuery(trimmed);
      void lookupDictionary(trimmed);
    },
    [clearReaderSelection, lookupDictionary, selectedPassage]
  );

  const handleToggleDictionaryTranslate = useCallback(() => {
    const next = !dictionaryTranslateToId;
    setDictionaryTranslateToId(next);
    if (dictionaryQuery.trim()) {
      void lookupDictionary(dictionaryQuery, next);
    }
  }, [dictionaryQuery, dictionaryTranslateToId, lookupDictionary]);

  const handlePlayDictionaryAudio = useCallback(() => {
    if (!dictionaryResult?.audioUrl) return;
    try {
      dictionaryAudioRef.current?.pause();
      const audio = new Audio(dictionaryResult.audioUrl);
      dictionaryAudioRef.current = audio;
      void audio.play().catch(() => {
        showToast("Audio playback unavailable.");
      });
    } catch {
      showToast("Audio playback unavailable.");
    }
  }, [dictionaryResult?.audioUrl, showToast]);

  const dictionarySavePassage = selectedPassage ?? dictionaryTargetPassage;
  const canSaveDictionaryNote = Boolean(
    dictionaryResult?.found &&
      (activeAnnotation ||
        (dictionarySavePassage &&
          book.ebookFormat &&
          (onUpsertAnnotation || onUpdateAnnotation)))
  );

  const handleSaveDictionaryNote = useCallback(async () => {
    if (!dictionaryResult?.found || dictionarySavingNote) return;
    let formattedNote: string;
    if (
      dictionaryResult.mode === "sentence" &&
      dictionaryResult.sentenceExplanation
    ) {
      const { plainMeaning, indonesianTranslation: sentenceIdTrans } =
        dictionaryResult.sentenceExplanation;
      const idTrans = dictionaryTranslateToId
        ? (sentenceIdTrans ?? dictionaryResult.indonesianTranslation)
        : null;
      const detailParts = [
        plainMeaning,
        idTrans ? `ID: ${idTrans}` : null
      ].filter(Boolean);
      formattedNote =
        detailParts.length > 0
          ? detailParts.join(" · ")
          : dictionaryResult.query;
    } else {
      const firstDef = dictionaryResult.meanings[0]?.definitions[0]?.definition;
      const idTrans = dictionaryTranslateToId
        ? dictionaryResult.indonesianTranslation
        : null;
      const detailParts = [
        firstDef,
        idTrans && firstDef ? `ID: ${idTrans}` : idTrans
      ].filter(Boolean);
      formattedNote =
        detailParts.length > 0
          ? `${dictionaryResult.word} — ${detailParts.join(" · ")}`
          : dictionaryResult.word;
    }

    setDictionarySavingNote(true);
    try {
      if (activeAnnotation && onUpdateAnnotation) {
        await onUpdateAnnotation(book.id, activeAnnotation.annotation.id, {
          addNoteText: formattedNote
        });
        showToast("Saved word note.");
        return;
      }

      const passage = selectedPassage ?? dictionaryTargetPassage;
      if (!passage || !book.ebookFormat) return;

      const existing = annotations.find((ann) => {
        if (book.ebookFormat === "epub") {
          return Boolean(
            passage.cfiRange && ann.cfiRange && ann.cfiRange === passage.cfiRange
          );
        }
        const targetPage = passage.pageNumber ?? pdfPage;
        return (
          ann.pageNumber === targetPage &&
          ann.text.trim().toLowerCase() === passage.text.trim().toLowerCase()
        );
      });

      if (existing && onUpdateAnnotation) {
        await onUpdateAnnotation(book.id, existing.id, {
          addNoteText: formattedNote
        });
        showToast("Saved word note.");
        return;
      }

      if (onUpsertAnnotation) {
        updatePrefs({ showAnnotations: true });
        await onUpsertAnnotation(book.id, {
          format: book.ebookFormat,
          color: readerPrefs.defaultHighlightColor,
          style: readerPrefs.defaultAnnotationStyle,
          text: passage.text,
          note: formattedNote,
          location: passage.location,
          ...(passage.cfiRange ? { cfiRange: passage.cfiRange } : {}),
          ...(book.ebookFormat === "pdf"
            ? {
                pageNumber: passage.pageNumber ?? pdfPage,
                rects: passage.rects
              }
            : {})
        });
        if (selectedPassage) {
          setSelectedPassage(null);
          setPendingNoteDraft(false);
          clearReaderSelection();
        }
        showToast("Saved word note.");
      }
    } catch {
      showToast("Could not save word note.");
    } finally {
      setDictionarySavingNote(false);
    }
  }, [
    activeAnnotation,
    annotations,
    book.ebookFormat,
    book.id,
    clearReaderSelection,
    dictionaryResult,
    dictionarySavingNote,
    dictionaryTargetPassage,
    dictionaryTranslateToId,
    onUpdateAnnotation,
    onUpsertAnnotation,
    pdfPage,
    readerPrefs.defaultAnnotationStyle,
    readerPrefs.defaultHighlightColor,
    selectedPassage,
    showToast,
    updatePrefs
  ]);

  const activePalette = READER_THEMES[readerTheme];

  return (
    <div
      data-testid="ebook-reader-pane"
      data-reader-theme={readerTheme}
      className={`flex h-full flex-col ${
        focusMode ? "bg-[var(--paper)]" : ""
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".epub,.pdf,application/epub+zip,application/pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void handleUploadEbook(f);
        }}
      />

      {!book.ebookFormat ? (
        /* Warm Tactile Empty State: Active Remote Download Progress OR Attach EPUB/PDF */
        <div className="flex h-full w-full flex-1 overflow-y-auto overscroll-contain px-4 py-8">
          <div className="stationery-card m-auto flex w-full max-w-2xl flex-col items-center p-6 text-center sm:p-10">
            {(() => {
              const isRemoteDownloading = Boolean(
                activeDownloadJob &&
                  !isTerminalAttachStatus(activeDownloadJob.status)
              );

              if (uploading && uploadProgress) {
                return (
                  <>
                    <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--sage-soft)] text-[var(--sage)]">
                      <BookOpenText size={26} />
                    </div>
                    <h3 className="serif mt-5 max-w-full text-2xl font-normal text-[var(--ink)] [overflow-wrap:anywhere]">
                      Read {book.title} in your built-in reader
                    </h3>
                    <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--muted)]">
                      Attach your own EPUB or PDF file (up to 150 MB). It stays
                      private in your library, caches offline in your browser,
                      syncs your page bookmark automatically, and saves
                      highlights straight into your Quotes.
                    </p>
                    {error && (
                      <p
                        role="alert"
                        className="mt-4 max-w-full rounded-xl bg-[var(--danger-soft)] px-4 py-2 text-xs text-[var(--danger)] [overflow-wrap:anywhere]"
                      >
                        {error}
                      </p>
                    )}
                    <div className="mt-5 w-full">
                      <UploadProgressCard
                        fileName={uploadProgress.fileName}
                        progress={uploadProgress.progress}
                        ariaLabel={`Ebook upload progress for ${book.title}`}
                        statusMessage={
                          uploadProgress.progress.percent === 100
                            ? "Validating and saving ebook..."
                            : "Uploading file to your private library..."
                        }
                        onCancel={() => uploadAbortRef.current?.abort()}
                        testId="reader-upload-progress"
                      />
                    </div>
                  </>
                );
              }

              if (isRemoteDownloading && activeDownloadJob) {
                const metricsLine = formatDownloadMetricsLine({
                  receivedBytes: activeDownloadJob.receivedBytes,
                  totalBytes: activeDownloadJob.totalBytes,
                  percent: activeDownloadJob.percent,
                  speedBytesPerSec: activeDownloadJob.speedBytesPerSec
                });

                return (
                  <>
                    <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--cobalt-soft,rgba(79,116,168,0.12))] text-[var(--cobalt)]">
                      <BookOpenText size={26} />
                    </div>
                    <h3 className="serif mt-5 max-w-full text-2xl font-normal text-[var(--ink)] [overflow-wrap:anywhere]">
                      Downloading {book.title}
                    </h3>
                    <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--muted)]">
                      Fetching your ebook to your private library. The reader
                      will open automatically once the file finishes saving.
                    </p>

                    <div
                      data-testid="reader-download-progress"
                      className="mt-6 w-full max-w-md space-y-2.5 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4 text-left"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          data-testid="reader-download-stage"
                          className="lbl rounded-full border border-[var(--hairline)] bg-[var(--sheet)] px-2.5 py-0.5 text-[10px] text-[var(--cobalt)]"
                        >
                          {formatStageLabel(activeDownloadJob.status)}
                        </span>
                        {metricsLine && (
                          <span
                            data-testid="reader-download-metrics"
                            className="mono text-[11px] text-[var(--muted)]"
                          >
                            {metricsLine}
                          </span>
                        )}
                      </div>

                      <DownloadProgressBar
                        ariaLabel={`Ebook download progress for ${book.title}`}
                        totalBytes={activeDownloadJob.totalBytes}
                        percent={activeDownloadJob.percent}
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <p
                          data-testid="reader-download-status"
                          className="min-w-0 flex-1 text-xs text-[var(--muted)] [overflow-wrap:anywhere]"
                        >
                          {formatAttachJobStatus(
                            activeDownloadJob,
                            downloadClockNow
                          )}
                        </p>
                        {onCancelDownloadJob && (
                          <button
                            type="button"
                            disabled={cancellingDownloadJob}
                            onClick={() => onCancelDownloadJob(activeDownloadJob)}
                            data-testid="reader-download-cancel"
                            className="lbl box-btn h-8 shrink-0 border-[var(--danger)]/40 px-3 text-[10.5px] text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-50"
                          >
                            <X size={12} weight="bold" />
                            {cancellingDownloadJob ? "Cancelling..." : "Cancel"}
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                );
              }

              return (
                <>
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--sage-soft)] text-[var(--sage)]">
                    <BookOpenText size={26} />
                  </div>
                  <h3 className="serif mt-5 max-w-full text-2xl font-normal text-[var(--ink)] [overflow-wrap:anywhere]">
                    Read {book.title} in your built-in reader
                  </h3>
                  <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--muted)]">
                    Attach your own EPUB or PDF file (up to 150 MB). It stays
                    private in your library, caches offline in your browser,
                    syncs your page bookmark automatically, and saves highlights
                    straight into your Quotes.
                  </p>

                  {error && (
                    <p
                      role="alert"
                      className="mt-4 max-w-full rounded-xl bg-[var(--danger-soft)] px-4 py-2 text-xs text-[var(--danger)] [overflow-wrap:anywhere]"
                    >
                      {error}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="lbl box-btn box-btn-solid mt-6 h-11 px-6"
                  >
                    <UploadSimple size={15} weight="bold" />
                    Attach EPUB or PDF
                  </button>
                </>
              );
            })()}
          </div>
        </div>
      ) : (
        /* Active Built-in EPUB / PDF Reader */
        <div
          data-testid="reader-active-shell"
          data-theme={readerTheme === "night" ? "night" : "paper"}
          className="relative flex h-full min-h-0 flex-col overflow-hidden"
          style={{
            ...(readerTheme === "sepia" ? SEPIA_CHROME_STYLE : {}),
            backgroundColor: activePalette.bg
          }}
        >
          <div
            className={
              activeKindleMode
                ? "pointer-events-none absolute top-0 right-0 left-0 z-40 flex flex-col [&>*]:pointer-events-auto"
                : "flex shrink-0 flex-col"
            }
          >
          {/* Reader Control Toolbar (container-responsive single row: zero overlap from 320px phones to desktop) */}
          {(!activeKindleMode || showKindleUi) && (
          <div
            data-testid="reader-toolbar"
            data-kindle-chrome="true"
            className={`@container relative shrink-0 border-b border-[var(--hairline)] px-2 sm:px-4 ${
              activeKindleMode
                ? "bg-[var(--sheet)]/95 shadow-md backdrop-blur-md"
                : "bg-[var(--sheet)]"
            } ${
              focusMode || activeKindleMode
                ? "pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:pt-[max(0.625rem,env(safe-area-inset-top))] sm:pb-2.5"
                : "py-2 sm:py-2.5"
            }`}
          >
            <div className="tabs-scroll flex min-w-0 items-center justify-between gap-1.5 overflow-x-auto @min-[480px]:gap-2">
              <div className="flex shrink-0 items-center gap-1 @min-[480px]:gap-2">
                {onCloseSheet && (focusMode || activeKindleMode) && (
                  <button
                    type="button"
                    data-testid="reader-close-sheet"
                    onClick={onCloseSheet}
                    className="lbl box-btn h-8 w-8 shrink-0 px-0 @min-[480px]:w-auto @min-[480px]:px-2.5"
                    aria-label="Return to shelf"
                  >
                    <CaretLeft size={13} weight="bold" />
                    <span className="hidden @min-[480px]:inline">Shelf</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="reader-drawer-toggle"
                  onClick={() => {
                    if (!tocOpen) {
                      setDrawerTab(
                        book.ebookFormat === "epub" && tocItems.length > 0
                          ? "chapters"
                          : "bookmarks"
                      );
                    }
                    setTocOpen((v) => !v);
                  }}
                  className="lbl box-btn h-8 w-8 shrink-0 px-0 @min-[480px]:w-auto @min-[480px]:px-3"
                  aria-label="Toggle reader drawer"
                  aria-expanded={tocOpen}
                >
                  <List size={14} />
                  <span className="hidden @min-[480px]:inline">
                    {book.ebookFormat === "epub" ? "Contents" : "Notes"}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="reader-bookmark-toggle"
                  onClick={handleToggleCurrentBookmark}
                  disabled={book.ebookFormat === "epub" && !currentEpubCfi}
                  aria-pressed={Boolean(currentBookmarkMatch)}
                  aria-label={
                    currentBookmarkMatch
                      ? "Remove bookmark on this page"
                      : "Bookmark this page"
                  }
                  title={
                    currentBookmarkMatch
                      ? "Remove bookmark"
                      : "Bookmark this page"
                  }
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    currentBookmarkMatch
                      ? "border-transparent bg-[var(--cobalt)] text-white"
                      : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--cobalt)]"
                  }`}
                >
                  <BookmarkSimple
                    size={15}
                    weight={currentBookmarkMatch ? "fill" : "regular"}
                  />
                </button>

                <span className="lbl hidden shrink-0 rounded-full bg-[var(--sage-soft)] px-2.5 py-1 text-[10.5px] text-[var(--sage)] @min-[720px]:inline-flex">
                  {book.ebookFormat.toUpperCase()}
                  {book.ebookSizeBytes
                    ? ` · ${formatFileSize(book.ebookSizeBytes)}`
                    : ""}
                  <span className="hidden @min-[1160px]:inline">
                    {fromCache ? " · Offline ready" : ""}
                  </span>
                </span>

                {hasSourcePdf && onSwitchFormat && (
                  <div
                    role="group"
                    aria-label="Switch reading format"
                    className="inline-flex shrink-0 items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        flushPendingProgress();
                        onSwitchFormat("epub");
                      }}
                      className={`lbl rounded-full px-2 py-0.5 text-[10px] transition-colors ${
                        (viewingFormat ?? book.ebookFormat) === "epub"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      EPUB
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        flushPendingProgress();
                        onSwitchFormat("pdf");
                      }}
                      className={`lbl rounded-full px-2 py-0.5 text-[10px] transition-colors ${
                        (viewingFormat ?? book.ebookFormat) === "pdf"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Source PDF
                    </button>
                  </div>
                )}

                {!hasSourcePdf &&
                  book.ebookFormat === "pdf" &&
                  pdfConversionEnabled &&
                  onStartConversion &&
                  (!activeConversionJob ||
                    activeConversionJob.status === "failed" ||
                    activeConversionJob.status === "canceled") && (
                    <button
                      type="button"
                      onClick={() =>
                        onStartConversion(
                          book.genre === "Manga and Comics" ? "image" : "auto"
                        )
                      }
                      className="lbl hidden shrink-0 rounded-full border border-[var(--sage)]/40 bg-[var(--sage-soft)] px-2.5 py-1 text-[10.5px] text-[var(--sage)] hover:bg-[var(--sage)] hover:text-white @min-[640px]:inline-flex"
                    >
                      {book.genre === "Manga and Comics"
                        ? "Convert to Image EPUB"
                        : "Convert to EPUB"}
                    </button>
                  )}

                {chapterLabel && (
                  <span className="hidden max-w-[180px] truncate text-xs text-[var(--muted)] @min-[1320px]:inline">
                    {chapterLabel}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1 @min-[480px]:gap-1.5">
                {/* Typography / Zoom controls */}
                {book.ebookFormat === "epub" ? (
                  <div className="flex shrink-0 items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-0.5 @min-[480px]:px-1">
                    <button
                      type="button"
                      onClick={() =>
                        updatePrefs({
                          fontSizePct: Math.max(85, fontSizePct - 10)
                        })
                      }
                      className="h-8 px-2 text-xs text-[var(--ink)] @min-[480px]:px-2.5"
                      aria-label="Decrease font size"
                    >
                      A-
                    </button>
                    <span className="mono px-0.5 text-[10px] text-[var(--muted)] @min-[480px]:px-1">
                      {fontSizePct}%
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updatePrefs({
                          fontSizePct: Math.min(155, fontSizePct + 10)
                        })
                      }
                      className="h-8 px-2 text-xs text-[var(--ink)] @min-[480px]:px-2.5"
                      aria-label="Increase font size"
                    >
                      A+
                    </button>
                  </div>
                ) : (
                  <div className="flex shrink-0 items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-0.5 @min-[480px]:px-1">
                    <button
                      type="button"
                      disabled={pdfZoomMultiplier <= PDF_ZOOM_MIN}
                      onClick={() => {
                        pendingPinchScrollRef.current = null;
                        setPdfZoomMultiplier((z) =>
                          clampPdfZoomMultiplier(z - PDF_ZOOM_STEP)
                        );
                      }}
                      className="flex h-8 w-6 items-center justify-center text-[var(--ink)] disabled:opacity-35 @min-[480px]:w-8"
                      aria-label="Zoom out PDF"
                    >
                      <MagnifyingGlassMinus size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        pendingPinchScrollRef.current = null;
                        setPdfZoomMultiplier(PDF_ZOOM_DEFAULT);
                      }}
                      className="mono flex h-8 items-center gap-1 px-1 text-[10.5px] text-[var(--ink)] hover:text-[var(--cobalt)] @min-[480px]:px-1.5"
                      aria-label="Reset PDF zoom to fit width"
                      title="Reset zoom to Fit Width"
                    >
                      <span>{Math.round(pdfZoomMultiplier * 100)}%</span>
                      {Math.abs(pdfZoomMultiplier - PDF_ZOOM_DEFAULT) > 0.02 && (
                        <span className="lbl hidden rounded-full bg-[var(--cobalt-soft)] px-1.5 py-0.5 text-[9px] text-[var(--cobalt)] @min-[480px]:inline">
                          Fit
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={pdfZoomMultiplier >= PDF_ZOOM_MAX}
                      onClick={() => {
                        pendingPinchScrollRef.current = null;
                        setPdfZoomMultiplier((z) =>
                          clampPdfZoomMultiplier(z + PDF_ZOOM_STEP)
                        );
                      }}
                      className="flex h-8 w-6 items-center justify-center text-[var(--ink)] disabled:opacity-35 @min-[480px]:w-8"
                      aria-label="Zoom in PDF"
                    >
                      <MagnifyingGlassPlus size={14} />
                    </button>
                  </div>
                )}

                {/* Container-Responsive Inline Controls (progressive disclosure based on actual toolbar width) */}
                <div className="hidden shrink-0 items-center gap-1.5 @min-[680px]:flex">
                  {book.ebookFormat === "epub" && (
                    <>
                      <div
                        className="hidden items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5 @min-[1200px]:flex"
                        role="group"
                        aria-label="Font family"
                      >
                        {(["serif", "sans"] as ReaderFontFamily[]).map((f) => (
                          <button
                            key={f}
                            type="button"
                            aria-pressed={readerPrefs.fontFamily === f}
                            onClick={() => updatePrefs({ fontFamily: f })}
                            className={`lbl h-7 rounded-full px-2 text-[10px] transition-colors ${
                              readerPrefs.fontFamily === f
                                ? "bg-[var(--ink)] text-[var(--sheet)]"
                                : "text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                          >
                            {f === "serif" ? "Serif" : "Sans"}
                          </button>
                        ))}
                      </div>

                      <div
                        className="hidden items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5 @min-[1200px]:flex"
                        role="group"
                        aria-label="Line spacing"
                      >
                        {(
                          [
                            ["compact", "1.5"],
                            ["normal", "1.75"],
                            ["relaxed", "2.0"]
                          ] as [ReaderLineHeight, string][]
                        ).map(([lh, label]) => (
                          <button
                            key={lh}
                            type="button"
                            aria-pressed={readerPrefs.lineHeight === lh}
                            onClick={() => updatePrefs({ lineHeight: lh })}
                            className={`lbl h-7 rounded-full px-2 text-[10px] transition-colors ${
                              readerPrefs.lineHeight === lh
                                ? "bg-[var(--ink)] text-[var(--sheet)]"
                                : "text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div
                        className="hidden items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5 @min-[1200px]:flex"
                        role="group"
                        aria-label="Page margins"
                      >
                        {(
                          [
                            ["narrow", "Narrow"],
                            ["medium", "Medium"],
                            ["wide", "Wide"]
                          ] as [ReaderMargins, string][]
                        ).map(([m, label]) => (
                          <button
                            key={m}
                            type="button"
                            aria-pressed={readerPrefs.margins === m}
                            onClick={() => updatePrefs({ margins: m })}
                            className={`lbl h-7 rounded-full px-2 text-[10px] transition-colors ${
                              readerPrefs.margins === m
                                ? "bg-[var(--ink)] text-[var(--sheet)]"
                                : "text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5">
                    {(["paper", "sepia", "night"] as ReaderTheme[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={readerTheme === t}
                        onClick={() => updatePrefs({ theme: t })}
                        className={`lbl h-7 rounded-full px-2.5 text-[10.5px] transition-colors ${
                          readerTheme === t
                            ? "bg-[var(--ink)] text-[var(--sheet)]"
                            : "text-[var(--muted)] hover:text-[var(--ink)]"
                        }`}
                      >
                        {READER_THEMES[t].label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    aria-pressed={autoTimerEnabled || timerRunning}
                    onClick={() => {
                      const next = !autoTimerEnabled;
                      setAutoTimerEnabled(next);
                      if (next && !timerRunning) onStartTimer();
                    }}
                    className={`lbl hidden h-8 rounded-full border px-3 text-[10.5px] transition-colors @min-[920px]:inline-flex items-center ${
                      autoTimerEnabled || timerRunning
                        ? "border-transparent bg-[var(--cobalt-soft)] text-[var(--cobalt)]"
                        : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                    }`}
                    title="Automatically track reading time while reading"
                  >
                    <span className="inline-flex items-center gap-1">
                      <Timer size={12} />
                      {timerRunning ? "Timer on" : "Auto-timer"}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={splitView}
                    onClick={() => {
                      if (activeKindleMode) {
                        updatePrefs({ distractFree: false });
                        setShowKindleUi(false);
                        setShowKindleAa(false);
                      }
                      onToggleSplitView();
                    }}
                    className={`lbl hidden h-8 items-center gap-1.5 rounded-full border px-3 text-[10.5px] transition-colors lg:@min-[880px]:inline-flex ${
                      splitView
                        ? "border-transparent bg-[var(--sage)] text-white"
                        : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)]"
                    }`}
                    aria-label="Toggle split view with journal"
                    title="Read side-by-side with your journal"
                  >
                    <Columns size={13} />
                    Split Journal
                  </button>

                  {hasSourcePdf &&
                    pdfConversionEnabled &&
                    onStartConversion &&
                    (!activeConversionJob ||
                      activeConversionJob.status === "completed" ||
                      activeConversionJob.status === "failed" ||
                      activeConversionJob.status === "canceled") && (
                      <button
                        type="button"
                        data-testid="reconvert-epub-button"
                        onClick={() =>
                          onStartConversion(
                            book.genre === "Manga and Comics" ? "image" : "auto"
                          )
                        }
                        className="lbl box-btn hidden h-8 px-2.5 text-[10.5px] @min-[1200px]:inline-flex"
                        title="Re-convert EPUB from the saved Source PDF"
                        aria-label="Re-convert EPUB from Source PDF"
                      >
                        Re-convert
                      </button>
                    )}

                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="lbl box-btn hidden h-8 px-2.5 @min-[1200px]:inline-flex"
                    title="Replace attached EPUB or PDF"
                    aria-label="Replace attached ebook"
                  >
                    <UploadSimple size={13} />
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => void handleRemoveEbook()}
                    className="hidden h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)] @min-[1200px]:flex"
                    title="Remove attached ebook file"
                    aria-label="Remove attached ebook"
                  >
                    <Trash size={13} />
                  </button>
                </div>

                {/* Mobile, Tablet & Split-View Collapsible Reader Settings Toggle (<1200px container) */}
                <button
                  type="button"
                  data-testid="reader-settings-toggle"
                  onClick={() => setMobileSettingsOpen((v) => !v)}
                  aria-label="Reader settings"
                  aria-expanded={mobileSettingsOpen}
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors @min-[1200px]:hidden ${
                    mobileSettingsOpen
                      ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                      : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)]"
                  }`}
                >
                  <SlidersHorizontal size={15} />
                </button>

                {/* Kindle distraction-free mode toggle */}
                <button
                  type="button"
                  data-testid="kindle-mode-toggle"
                  aria-pressed={kindleMode}
                  onClick={toggleKindleMode}
                  className={`lbl h-8 shrink-0 rounded-full border px-2 text-[10.5px] transition-colors @min-[480px]:px-2.5 ${
                    kindleMode
                      ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                      : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--ink)]/40"
                  }`}
                  title={
                    kindleMode
                      ? "Exit Kindle distraction-free mode"
                      : "Kindle distraction-free mode (tap edges to turn pages)"
                  }
                >
                  {kindleMode ? (
                    <>
                      <span className="@min-[480px]:hidden">Exit</span>
                      <span className="hidden @min-[480px]:inline">
                        Exit Kindle
                      </span>
                    </>
                  ) : (
                    "Kindle"
                  )}
                </button>

                {/* Full-screen focus toggle */}
                <button
                  type="button"
                  onClick={onToggleFocusMode}
                  className="lbl box-btn h-8 w-8 shrink-0 px-0 @min-[480px]:w-auto @min-[480px]:px-2.5"
                  aria-label={
                    focusMode
                      ? "Exit focus reading mode"
                      : "Enter focus reading mode"
                  }
                  title={focusMode ? "Exit focus mode" : "Focus reading mode"}
                >
                  {focusMode ? <ArrowsIn size={14} /> : <ArrowsOut size={14} />}
                </button>
              </div>
            </div>

            {/* Mobile, Tablet & Split-View Collapsible Settings Panel (<1200px container) */}
            {mobileSettingsOpen && (
              <div
                data-testid="reader-settings-panel"
                className="mt-2.5 flex flex-col gap-2.5 border-t border-[var(--hairline)] pt-2.5 @min-[1200px]:hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="lbl rounded-full bg-[var(--sage-soft)] px-2.5 py-1 text-[10px] text-[var(--sage)]">
                    {book.ebookFormat.toUpperCase()}
                    {book.ebookSizeBytes
                      ? ` · ${formatFileSize(book.ebookSizeBytes)}`
                      : ""}
                    {fromCache ? " · Offline ready" : ""}
                  </span>

                  <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5">
                    {(["paper", "sepia", "night"] as ReaderTheme[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={readerTheme === t}
                        onClick={() => updatePrefs({ theme: t })}
                        className={`lbl h-8 rounded-full px-2.5 text-[10.5px] transition-colors ${
                          readerTheme === t
                            ? "bg-[var(--ink)] text-[var(--sheet)]"
                            : "text-[var(--muted)] hover:text-[var(--ink)]"
                        }`}
                      >
                        {READER_THEMES[t].label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 1-click Comfort Presets */}
                {book.ebookFormat === "epub" && (
                  <div
                    role="group"
                    aria-label="Reading comfort presets"
                    data-testid="reader-comfort-presets"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {READER_COMFORT_PRESETS.map((preset) => {
                      const active =
                        readerPrefs.theme === preset.patch.theme &&
                        readerPrefs.fontFamily === preset.patch.fontFamily &&
                        readerPrefs.fontSizePct === preset.patch.fontSizePct &&
                        readerPrefs.lineHeight === preset.patch.lineHeight &&
                        readerPrefs.margins === preset.patch.margins;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updatePrefs(preset.patch)}
                          className={`lbl h-7 rounded-full border px-2.5 text-[10px] transition-colors ${
                            active
                              ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] text-[var(--cobalt)]"
                              : "border-[var(--hairline)] bg-[var(--paper)] text-[var(--muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {book.ebookFormat === "epub" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                      role="group"
                      aria-label="Font family"
                    >
                      {(["serif", "sans"] as ReaderFontFamily[]).map((f) => (
                        <button
                          key={f}
                          type="button"
                          aria-pressed={readerPrefs.fontFamily === f}
                          onClick={() => updatePrefs({ fontFamily: f })}
                          className={`lbl h-8 rounded-full px-2.5 text-[10px] transition-colors ${
                            readerPrefs.fontFamily === f
                              ? "bg-[var(--ink)] text-[var(--sheet)]"
                              : "text-[var(--muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          {f === "serif" ? "Serif" : "Sans"}
                        </button>
                      ))}
                    </div>

                    <div
                      className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                      role="group"
                      aria-label="Line spacing"
                    >
                      {(
                        [
                          ["compact", "1.5"],
                          ["normal", "1.75"],
                          ["relaxed", "2.0"]
                        ] as [ReaderLineHeight, string][]
                      ).map(([lh, label]) => (
                        <button
                          key={lh}
                          type="button"
                          aria-pressed={readerPrefs.lineHeight === lh}
                          onClick={() => updatePrefs({ lineHeight: lh })}
                          className={`lbl h-8 rounded-full px-2.5 text-[10px] transition-colors ${
                            readerPrefs.lineHeight === lh
                              ? "bg-[var(--ink)] text-[var(--sheet)]"
                              : "text-[var(--muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div
                      className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                      role="group"
                      aria-label="Page margins"
                    >
                      {(
                        [
                          ["narrow", "Narrow"],
                          ["medium", "Medium"],
                          ["wide", "Wide"]
                        ] as [ReaderMargins, string][]
                      ).map(([m, label]) => (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={readerPrefs.margins === m}
                          onClick={() => updatePrefs({ margins: m })}
                          className={`lbl h-8 rounded-full px-2.5 text-[10px] transition-colors ${
                            readerPrefs.margins === m
                              ? "bg-[var(--ink)] text-[var(--sheet)]"
                              : "text-[var(--muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="toggle-annotations-visibility"
                      aria-pressed={readerPrefs.showAnnotations}
                      onClick={() =>
                        updatePrefs({
                          showAnnotations: !readerPrefs.showAnnotations
                        })
                      }
                      className={`lbl h-9 rounded-full border px-3 text-[10.5px] transition-colors ${
                        readerPrefs.showAnnotations
                          ? "border-transparent bg-[var(--sage-soft)] text-[var(--sage)]"
                          : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1">
                        {readerPrefs.showAnnotations ? (
                          <Eye size={13} />
                        ) : (
                          <EyeSlash size={13} />
                        )}
                        {readerPrefs.showAnnotations
                          ? "Highlights on"
                          : "Highlights hidden"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = !autoTimerEnabled;
                        setAutoTimerEnabled(next);
                        if (next && !timerRunning) onStartTimer();
                      }}
                      className={`lbl h-9 rounded-full border px-3 text-[10.5px] transition-colors ${
                        autoTimerEnabled || timerRunning
                          ? "border-transparent bg-[var(--cobalt-soft)] text-[var(--cobalt)]"
                          : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1">
                        <Timer size={12} />
                        {timerRunning ? "Timer on" : "Auto-timer"}
                      </span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {!hasSourcePdf &&
                      book.ebookFormat === "pdf" &&
                      pdfConversionEnabled &&
                      onStartConversion &&
                      (!activeConversionJob ||
                        activeConversionJob.status === "failed" ||
                        activeConversionJob.status === "canceled") && (
                        <button
                          type="button"
                          onClick={() => {
                            setMobileSettingsOpen(false);
                            onStartConversion(
                              book.genre === "Manga and Comics" ? "image" : "auto"
                            );
                          }}
                          className="lbl box-btn h-9 px-3 text-[10.5px]"
                        >
                          {book.genre === "Manga and Comics"
                            ? "Convert to Image EPUB"
                            : "Convert to EPUB"}
                        </button>
                      )}
                    {hasSourcePdf &&
                      pdfConversionEnabled &&
                      onStartConversion &&
                      (!activeConversionJob ||
                        activeConversionJob.status === "completed" ||
                        activeConversionJob.status === "failed" ||
                        activeConversionJob.status === "canceled") && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setMobileSettingsOpen(false);
                              onStartConversion(
                                book.genre === "Manga and Comics" ? "image" : "auto"
                              );
                            }}
                            className="lbl box-btn h-9 px-3 text-[10.5px]"
                          >
                            Re-convert EPUB
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMobileSettingsOpen(false);
                              onStartConversion("image");
                            }}
                            className="lbl box-btn h-9 px-3 text-[10.5px]"
                          >
                            Image EPUB
                          </button>
                        </>
                      )}
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => {
                        setMobileSettingsOpen(false);
                        fileInputRef.current?.click();
                      }}
                      className="lbl box-btn h-9 px-3 text-[10.5px]"
                      aria-label="Replace attached ebook"
                    >
                      <UploadSimple size={13} />
                      Replace
                    </button>
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => {
                        setMobileSettingsOpen(false);
                        void handleRemoveEbook();
                      }}
                      className="lbl flex h-9 items-center gap-1 rounded-full border border-[var(--hairline)] px-3 text-[10.5px] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                      aria-label="Remove attached ebook"
                    >
                      <Trash size={13} />
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
          )}
          {activeConversionJob &&
            activeConversionJob.status !== "completed" &&
            activeConversionJob.status !== "canceled" && (
              <div
                data-testid="pdf-conversion-banner"
                className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink)]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="lbl shrink-0 rounded-full bg-[var(--sage-soft)] px-2 py-0.5 text-[10px] text-[var(--sage)]">
                    PDF → EPUB
                  </span>
                  <span className="truncate text-[11.5px]">
                    {activeConversionJob.message}
                  </span>
                  {activeConversionJob.progressTotal > 0 &&
                    activeConversionJob.status !== "failed" && (
                      <span className="lbl shrink-0 text-[10.5px] text-[var(--muted)]">
                        {Math.min(
                          100,
                          Math.round(
                            (activeConversionJob.progressCurrent /
                              activeConversionJob.progressTotal) *
                              100
                          )
                        )}
                        %
                      </span>
                    )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {activeConversionJob.status === "failed" &&
                    onStartConversion && (
                      <button
                        type="button"
                        onClick={() =>
                          onStartConversion(activeConversionJob.mode)
                        }
                        className="lbl rounded-full border border-[var(--sage)] px-2.5 py-0.5 text-[10px] text-[var(--sage)] hover:bg-[var(--sage)] hover:text-white"
                      >
                        Retry
                      </button>
                    )}
                  {activeConversionJob.status !== "failed" &&
                    onCancelConversion && (
                      <button
                        type="button"
                        onClick={onCancelConversion}
                        className="lbl rounded-full border border-[var(--hairline)] px-2.5 py-0.5 text-[10px] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                      >
                        Cancel
                      </button>
                    )}
                </div>
              </div>
            )}
          </div>

          {/* Reader Viewport */}
          <div
            ref={readerSurfaceRef}
            data-testid="reader-surface"
            onPointerDown={handleReaderSurfacePointerDown}
            onClick={handleReaderSurfaceClick}
            className="relative flex min-h-0 flex-1 overflow-hidden"
            style={{
              backgroundColor: activePalette.bg,
              color: activePalette.fg
            }}
          >
            {/* Unified Reader Slide-over Drawer (Chapters, Bookmarks, Quotes, Search) */}
            {tocOpen && (
              <aside
                data-testid="reader-drawer"
                data-kindle-chrome="true"
                className="absolute top-0 bottom-0 left-0 z-30 flex w-[min(21rem,88vw)] flex-col border-r border-[var(--hairline)] bg-[var(--sheet)] shadow-xl"
              >
                <div className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-3">
                  <div className="tabs-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                    {book.ebookFormat === "epub" && tocItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setDrawerTab("chapters")}
                        className={`lbl shrink-0 rounded-full px-2.5 py-1 text-[10px] transition-colors ${
                          drawerTab === "chapters"
                            ? "bg-[var(--ink)] text-[var(--sheet)]"
                            : "text-[var(--muted)] hover:text-[var(--ink)]"
                        }`}
                      >
                        Chapters
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDrawerTab("highlights")}
                      className={`lbl shrink-0 rounded-full px-2.5 py-1 text-[10px] transition-colors ${
                        drawerTab === "highlights"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Highlights ({annotations.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrawerTab("bookmarks")}
                      className={`lbl shrink-0 rounded-full px-2.5 py-1 text-[10px] transition-colors ${
                        drawerTab === "bookmarks"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Marks ({bookmarks.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrawerTab("quotes")}
                      className={`lbl shrink-0 rounded-full px-2.5 py-1 text-[10px] transition-colors ${
                        drawerTab === "quotes"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Quotes ({savedQuotes.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDrawerTab("search")}
                      className={`lbl shrink-0 rounded-full px-2.5 py-1 text-[10px] transition-colors ${
                        drawerTab === "search"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Search
                    </button>
                    <button
                      type="button"
                      data-testid="drawer-tab-dictionary"
                      onClick={() => setDrawerTab("dictionary")}
                      className={`lbl shrink-0 rounded-full px-2.5 py-1 text-[10px] transition-colors ${
                        drawerTab === "dictionary"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Dictionary
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTocOpen(false)}
                    className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center text-[var(--muted)] hover:text-[var(--ink)]"
                    aria-label="Close reader drawer"
                  >
                    <X size={14} />
                  </button>
                </div>

                <div className="flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-3.5">
                  {drawerTab === "chapters" && tocItems.length > 0 && (
                    <ul className="space-y-1">
                      {tocItems.map((item, idx) => (
                        <li key={`${item.href}-${idx}`}>
                          <button
                            type="button"
                            onClick={() => {
                              void epubRenditionRef.current?.display?.(item.href);
                              setTocOpen(false);
                            }}
                            className="serif w-full rounded-lg px-2.5 py-2 text-left text-sm text-[var(--ink)] [overflow-wrap:anywhere] hover:bg-[var(--surface)]"
                          >
                            {item.label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  {drawerTab === "highlights" && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            updatePrefs({
                              showAnnotations: !readerPrefs.showAnnotations
                            })
                          }
                          aria-pressed={readerPrefs.showAnnotations}
                          className={`lbl flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[10px] transition-colors ${
                            readerPrefs.showAnnotations
                              ? "border-transparent bg-[var(--sage-soft)] text-[var(--sage)]"
                              : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                          }`}
                        >
                          {readerPrefs.showAnnotations ? (
                            <Eye size={12} />
                          ) : (
                            <EyeSlash size={12} />
                          )}
                          {readerPrefs.showAnnotations
                            ? "Shown on page"
                            : "Hidden on page"}
                        </button>

                        {annotations.some((a) => getAnnotationNotes(a).length > 0) && (
                          <button
                            type="button"
                            onClick={() => setDrawerShowNotes((v) => !v)}
                            className="lbl h-8 rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[10px] text-[var(--ink)]"
                          >
                            {drawerShowNotes ? "Hide notes" : "Show notes"}
                          </button>
                        )}
                      </div>

                      {annotations.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setHighlightFilterColor("all");
                              setHighlightNotesOnly(false);
                            }}
                            className={`lbl h-7 rounded-full border px-2.5 text-[10px] ${
                              highlightFilterColor === "all" && !highlightNotesOnly
                                ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                                : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                            }`}
                          >
                            All
                          </button>
                          <button
                            type="button"
                            onClick={() => setHighlightNotesOnly((v) => !v)}
                            className={`lbl h-7 rounded-full border px-2.5 text-[10px] ${
                              highlightNotesOnly
                                ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                                : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                            }`}
                          >
                            With Notes
                          </button>
                          {ANNOTATION_PALETTE.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              aria-label={`Filter ${c.label}`}
                              onClick={() =>
                                setHighlightFilterColor((prev) =>
                                  prev === c.id ? "all" : c.id
                                )
                              }
                              className={`flex h-7 w-7 items-center justify-center rounded-full border ${
                                highlightFilterColor === c.id
                                  ? "border-[var(--ink)] ring-1 ring-[var(--ink)]"
                                  : "border-[var(--hairline)]"
                              }`}
                            >
                              <span
                                className="h-3.5 w-3.5 rounded-full"
                                style={{ backgroundColor: c.swatch }}
                              />
                            </button>
                          ))}
                        </div>
                      )}

                      {annotations.length === 0 ? (
                        <p className="py-6 text-center text-xs text-[var(--muted)]">
                          No highlights yet. Select any passage in the book to highlight in color or add a hidden reading note.
                        </p>
                      ) : (() => {
                        const drawerFiltered = annotations.filter((a) => {
                          if (
                            highlightFilterColor !== "all" &&
                            a.color !== highlightFilterColor
                          ) {
                            return false;
                          }
                          if (
                            highlightNotesOnly &&
                            getAnnotationNotes(a).length === 0
                          ) {
                            return false;
                          }
                          return true;
                        });
                        const drawerGroups =
                          groupAnnotationsByLocation(drawerFiltered);
                        if (drawerGroups.length === 0) {
                          return (
                            <p className="py-6 text-center text-xs text-[var(--muted)]">
                              No highlights match the current filter.
                            </p>
                          );
                        }
                        return (
                          <div className="space-y-4">
                            {drawerGroups.map((group) => (
                              <div key={group.key}>
                                <p className="lbl mb-1.5 max-w-full truncate text-[9.5px] text-[var(--muted)]">
                                  {group.label}
                                </p>
                                <ul className="space-y-2">
                                  {group.items.map((ann) => {
                                    const pal = getAnnotationStyle(
                                      ann.color,
                                      readerTheme
                                    );
                                    const styleKind = getAnnotationStyleKind(ann);
                                    const annNotes = getAnnotationNotes(ann);
                                    return (
                                      <li
                                        key={ann.id}
                                        className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3"
                                        style={{
                                          borderLeft: `3px solid ${pal.swatch}`
                                        }}
                                      >
                                        <p className="serif text-sm leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]">
                                          &ldquo;{ann.text}&rdquo;
                                        </p>
                                        {drawerShowNotes && annNotes.length > 0 && (
                                          <ul className="mt-2 space-y-1.5">
                                            {annNotes.map((n) => (
                                              <li
                                                key={n.id}
                                                className="rounded-lg border border-[var(--hairline)] bg-[var(--sheet)] px-2.5 py-2 text-xs leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]"
                                              >
                                                {n.text}
                                              </li>
                                            ))}
                                          </ul>
                                        )}
                                        <div className="mt-2 flex items-center justify-between gap-2">
                                          <span className="mono truncate text-[10px] text-[var(--muted)]">
                                            {ann.location ||
                                              (ann.pageNumber
                                                ? `Page ${ann.pageNumber}`
                                                : "Highlight")}
                                            {styleKind === "underline"
                                              ? " · Underline"
                                              : ""}
                                            {annNotes.length > 0
                                              ? ` · ${annNotes.length} ${annNotes.length === 1 ? "note" : "notes"}`
                                              : ""}
                                          </span>
                                          <div className="flex shrink-0 items-center gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                if (!readerPrefs.showAnnotations) {
                                                  updatePrefs({
                                                    showAnnotations: true
                                                  });
                                                }
                                                handleJumpToLocation({
                                                  cfi: ann.cfiRange,
                                                  pageNumber: ann.pageNumber
                                                });
                                                setAnnotationNoteInput("");
                                                setActiveAnnotation({
                                                  annotation: ann,
                                                  composerMode: null
                                                });
                                              }}
                                              className="lbl rounded-full bg-[var(--cobalt-soft)] px-2.5 py-0.5 text-[10px] text-[var(--cobalt)] hover:bg-[var(--cobalt)] hover:text-white"
                                            >
                                              Jump
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handlePromoteAnnotationToQuote(ann)
                                              }
                                              className="lbl rounded-full border border-[var(--hairline)] px-2 py-0.5 text-[10px] text-[var(--ink)] hover:border-[var(--cobalt)]"
                                              title="Save to Quotes"
                                            >
                                              Quote
                                            </button>
                                            {onDeleteAnnotation && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  if (
                                                    activeAnnotation?.annotation
                                                      .id === ann.id
                                                  ) {
                                                    setActiveAnnotation(null);
                                                  }
                                                  void onDeleteAnnotation(
                                                    book.id,
                                                    ann.id
                                                  );
                                                }}
                                                aria-label="Delete highlight"
                                                className="flex h-6 w-6 items-center justify-center text-[var(--muted)] hover:text-[var(--danger)]"
                                              >
                                                <Trash size={12} />
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      </li>
                                    );
                                  })}
                                </ul>
                              </div>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {drawerTab === "bookmarks" && (
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={handleToggleCurrentBookmark}
                        disabled={book.ebookFormat === "epub" && !currentEpubCfi}
                        className="lbl box-btn w-full justify-center py-2 text-[10.5px]"
                      >
                        <BookmarkSimple
                          size={13}
                          weight={currentBookmarkMatch ? "fill" : "regular"}
                        />
                        {currentBookmarkMatch
                          ? "Remove current page bookmark"
                          : "Bookmark current page"}
                      </button>

                      {(() => {
                        const formatBookmarks = bookmarks.filter((bm) =>
                          book.ebookFormat === "pdf"
                            ? bm.pageNumber !== undefined
                            : Boolean(bm.cfi)
                        );
                        if (formatBookmarks.length === 0) {
                          return (
                            <p className="py-6 text-center text-xs text-[var(--muted)]">
                              No bookmarks yet. Tap the bookmark icon on any page to save your place.
                            </p>
                          );
                        }
                        return (
                          <ul className="space-y-1.5">
                            {formatBookmarks.map((bm) => (
                            <li
                              key={bm.id}
                              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  handleJumpToLocation({
                                    cfi: bm.cfi,
                                    pageNumber: bm.pageNumber
                                  })
                                }
                                className="min-w-0 flex-1 text-left"
                              >
                                <span className="serif block truncate text-sm text-[var(--ink)]">
                                  {bm.label}
                                </span>
                                <span className="mono text-[10px] text-[var(--muted)]">
                                  {bm.createdAt.slice(0, 10)}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setBookmarks(
                                    removeReaderBookmark(book.id, bm.id)
                                  )
                                }
                                aria-label={`Delete bookmark ${bm.label}`}
                                className="flex h-7 w-7 shrink-0 items-center justify-center text-[var(--muted)] hover:text-[var(--danger)]"
                              >
                                <Trash size={13} />
                              </button>
                            </li>
                          ))}
                        </ul>
                        );
                      })()}
                    </div>
                  )}

                  {drawerTab === "quotes" && (
                    <div className="space-y-2.5">
                      {savedQuotes.length === 0 ? (
                        <p className="py-6 text-center text-xs text-[var(--muted)]">
                          No saved quotes yet. Highlight any passage in the reader to save it here and in your journal.
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {savedQuotes.map((q) => {
                            const canJump = Boolean(
                              (book.ebookFormat === "epub" && q.cfi) ||
                                (book.ebookFormat === "pdf" &&
                                  typeof q.pageNumber === "number")
                            );
                            return (
                              <li
                                key={q.id}
                                className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3"
                              >
                                <p className="serif text-sm leading-relaxed italic text-[var(--ink)] [overflow-wrap:anywhere]">
                                  &ldquo;{q.text}&rdquo;
                                </p>
                                <div className="mt-2 flex items-center justify-between gap-2">
                                  <span className="mono truncate text-[10px] text-[var(--muted)]">
                                    {q.location || q.source}
                                  </span>
                                  {canJump && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleJumpToLocation({
                                          cfi: q.cfi,
                                          pageNumber: q.pageNumber
                                        })
                                      }
                                      className="lbl shrink-0 rounded-full bg-[var(--cobalt-soft)] px-2.5 py-0.5 text-[10px] text-[var(--cobalt)] hover:bg-[var(--cobalt)] hover:text-white"
                                    >
                                      Jump
                                    </button>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}

                  {drawerTab === "search" && (
                    <div className="space-y-3">
                      <form
                        onSubmit={handleRunInBookSearch}
                        className="flex gap-1.5"
                      >
                        <input
                          ref={inBookSearchInputRef}
                          type="search"
                          value={inBookSearchQuery}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setInBookSearchQuery(nextVal);
                            searchAbortRef.current?.abort();
                            searchRunIdRef.current += 1;
                            setInBookSearching(false);
                            clearTemporarySearchHighlight();
                            if (!nextVal.trim()) {
                              setInBookSearchHits([]);
                              setInBookSearchDone(false);
                              setActiveSearchMatchIndex(-1);
                            }
                          }}
                          placeholder="Search in this book..."
                          data-testid="in-book-search-input"
                          className="stationery-input h-9 min-w-0 flex-1 px-3 text-xs"
                        />
                        <button
                          type="submit"
                          disabled={inBookSearching || !inBookSearchQuery.trim()}
                          className="lbl box-btn box-btn-solid h-9 shrink-0 px-3 text-[10px]"
                        >
                          <MagnifyingGlass size={13} />
                          {inBookSearching ? "..." : "Find"}
                        </button>
                      </form>

                      {inBookSearching && (
                        <p className="py-4 text-center text-xs text-[var(--muted)]">
                          {book.ebookFormat === "pdf"
                            ? "Searching pages..."
                            : "Searching chapters..."}
                        </p>
                      )}

                      {!inBookSearching &&
                        inBookSearchDone &&
                        inBookSearchHits.length === 0 && (
                          <p className="py-4 text-center text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
                            No passages matched &ldquo;{inBookSearchQuery.trim()}&rdquo;.
                          </p>
                        )}

                      {inBookSearchHits.length > 0 && (
                        <>
                          <div
                            data-testid="search-match-bar"
                            className="flex items-center justify-between rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-1.5"
                          >
                            <span className="mono text-[11px] text-[var(--muted)]">
                              Match{" "}
                              {activeSearchMatchIndex >= 0
                                ? activeSearchMatchIndex + 1
                                : 0}{" "}
                              of {inBookSearchHits.length}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                data-testid="search-prev-match"
                                aria-label="Previous match"
                                onClick={() => handleStepSearchMatch(-1)}
                                className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--hairline)] text-[var(--ink)] hover:border-[var(--cobalt)]"
                              >
                                <CaretLeft size={13} />
                              </button>
                              <button
                                type="button"
                                data-testid="search-next-match"
                                aria-label="Next match"
                                onClick={() => handleStepSearchMatch(1)}
                                className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--hairline)] text-[var(--ink)] hover:border-[var(--cobalt)]"
                              >
                                <CaretRight size={13} />
                              </button>
                            </div>
                          </div>

                          <ul className="space-y-1.5">
                            {inBookSearchHits.map((hit, idx) => {
                              const isActive = idx === activeSearchMatchIndex;
                              return (
                                <li key={hit.id}>
                                  <button
                                    type="button"
                                    onClick={() => void jumpToSearchHit(idx)}
                                    className={`serif w-full rounded-xl border p-2.5 text-left text-xs leading-relaxed text-[var(--ink)] transition-colors ${
                                      isActive
                                        ? "border-[var(--cobalt)] bg-[var(--surface)] ring-1 ring-[var(--cobalt)]"
                                        : "border-[var(--hairline)] bg-[var(--surface)] hover:border-[var(--cobalt)]"
                                    }`}
                                  >
                                    <span className="lbl mb-1 block max-w-full truncate text-[9.5px] text-[var(--muted)]">
                                      {hit.locationLabel}
                                    </span>
                                    <span className="[overflow-wrap:anywhere]">
                                      {hit.before}
                                      {hit.match && (
                                        <mark className="rounded bg-[#F2C14E]/45 px-0.5 text-[var(--ink)]">
                                          {hit.match}
                                        </mark>
                                      )}
                                      {hit.after}
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </>
                      )}
                    </div>
                  )}

                  {drawerTab === "dictionary" && (
                    <div className="space-y-3" data-testid="dictionary-panel">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void lookupDictionary(dictionaryQuery);
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          ref={dictionaryInputRef}
                          type="search"
                          maxLength={500}
                          value={dictionaryQuery}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setDictionaryQuery(nextVal);
                            if (!nextVal.trim()) {
                              dictionaryAbortRef.current?.abort();
                              setDictionaryResult(null);
                              setDictionaryError(null);
                              setDictionaryLoading(false);
                            }
                          }}
                          placeholder="Look up a word or sentence..."
                          data-testid="dictionary-search-input"
                          className="stationery-input h-9 min-w-0 flex-1 px-3 text-xs"
                        />
                        <button
                          type="button"
                          data-testid="dictionary-translate-toggle"
                          aria-pressed={dictionaryTranslateToId}
                          aria-label="Toggle Indonesian translation"
                          title="Include Indonesian translation"
                          onClick={handleToggleDictionaryTranslate}
                          className={`lbl flex h-9 shrink-0 items-center gap-1 rounded-lg border px-2 text-[10px] transition-colors ${
                            dictionaryTranslateToId
                              ? "border-[var(--cobalt)] bg-[var(--cobalt)]/10 text-[var(--cobalt)]"
                              : "border-[var(--hairline)] text-[var(--muted)] hover:text-[var(--ink)]"
                          }`}
                        >
                          <Translate size={12} />
                          ID
                        </button>
                        <button
                          type="submit"
                          disabled={dictionaryLoading || !dictionaryQuery.trim()}
                          className="lbl box-btn box-btn-solid h-9 shrink-0 px-2.5 text-[10px]"
                        >
                          <MagnifyingGlass size={13} />
                          {dictionaryLoading ? "..." : "Look up"}
                        </button>
                      </form>

                      {dictionaryLoading && (
                        <p className="py-4 text-center text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
                          Looking up &ldquo;{dictionaryQuery.trim()}&rdquo;...
                        </p>
                      )}

                      {!dictionaryLoading && dictionaryError && (
                        <p className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2.5 text-xs text-[var(--terracotta)] [overflow-wrap:anywhere]">
                          {dictionaryError}
                        </p>
                      )}

                      {!dictionaryLoading &&
                        !dictionaryError &&
                        dictionaryResult &&
                        !dictionaryResult.found && (
                          <p className="py-4 text-center text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
                            No definition found for &ldquo;{dictionaryResult.query}&rdquo;.
                          </p>
                        )}

                      {!dictionaryLoading &&
                        !dictionaryError &&
                        dictionaryResult?.found &&
                        dictionaryResult.mode === "sentence" &&
                        dictionaryResult.sentenceExplanation && (
                          <div className="space-y-3">
                            <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3">
                              <span className="lbl text-[9.5px] text-[var(--muted)]">
                                Plain Meaning
                              </span>
                              <p className="serif mt-1 text-xs leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]">
                                {dictionaryResult.sentenceExplanation.plainMeaning}
                              </p>

                              {dictionaryResult.sentenceExplanation
                                .indonesianTranslation && (
                                <div className="mt-2.5 rounded-lg border border-[var(--cobalt)]/30 bg-[var(--cobalt)]/8 px-2.5 py-1.5 [overflow-wrap:anywhere]">
                                  <span className="lbl mr-1.5 text-[9px] text-[var(--cobalt)]">
                                    Indonesian
                                  </span>
                                  <span className="serif text-xs font-medium text-[var(--ink)] [overflow-wrap:anywhere]">
                                    {
                                      dictionaryResult.sentenceExplanation
                                        .indonesianTranslation
                                    }
                                  </span>
                                </div>
                              )}

                              <div className="mt-2.5 flex flex-col gap-1">
                                <button
                                  type="button"
                                  data-testid="dictionary-save-note-btn"
                                  disabled={
                                    !canSaveDictionaryNote ||
                                    dictionarySavingNote
                                  }
                                  onClick={() => void handleSaveDictionaryNote()}
                                  className="lbl box-btn h-8 w-full justify-center text-[10px] disabled:opacity-50"
                                >
                                  <NotePencil size={13} />
                                  {dictionarySavingNote
                                    ? "Saving..."
                                    : "Save to Notes"}
                                </button>
                                {!canSaveDictionaryNote && (
                                  <p className="text-[10px] text-[var(--muted)]">
                                    Select a word or passage in the book to save
                                    this note.
                                  </p>
                                )}
                              </div>
                            </div>

                            {dictionaryResult.sentenceExplanation.keyWords
                              .length > 0 && (
                              <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3">
                                <span className="lbl text-[9.5px] text-[var(--muted)]">
                                  Key Words
                                </span>
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {dictionaryResult.sentenceExplanation.keyWords.map(
                                    (kw, idx) => (
                                      <button
                                        key={`${kw.word}-${idx}`}
                                        type="button"
                                        data-testid="dictionary-keyword-chip"
                                        title={kw.meaning}
                                        onClick={() => {
                                          setDictionaryQuery(kw.word);
                                          void lookupDictionary(
                                            kw.word,
                                            dictionaryTranslateToId
                                          );
                                        }}
                                        className="inline-flex max-w-full flex-col items-start rounded-lg border border-[var(--hairline)] bg-[var(--paper)] px-2.5 py-1.5 text-left transition-colors hover:border-[var(--cobalt)]"
                                      >
                                        <span className="serif max-w-full text-xs font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
                                          {kw.word}
                                        </span>
                                        {kw.meaning && (
                                          <span className="line-clamp-2 max-w-full text-[10.5px] leading-snug text-[var(--muted)] [overflow-wrap:anywhere]">
                                            {kw.meaning}
                                          </span>
                                        )}
                                      </button>
                                    )
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                      {!dictionaryLoading &&
                        !dictionaryError &&
                        dictionaryResult?.found &&
                        !(
                          dictionaryResult.mode === "sentence" &&
                          dictionaryResult.sentenceExplanation
                        ) && (
                          <div className="space-y-3">
                            <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-baseline gap-2">
                                    <h3 className="serif text-base font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
                                      {dictionaryResult.word}
                                    </h3>
                                    {dictionaryResult.phonetic && (
                                      <span className="mono text-[11px] text-[var(--muted)] [overflow-wrap:anywhere]">
                                        {dictionaryResult.phonetic}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                {dictionaryResult.audioUrl && (
                                  <button
                                    type="button"
                                    onClick={handlePlayDictionaryAudio}
                                    aria-label={`Play pronunciation for ${dictionaryResult.word}`}
                                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--ink)] hover:border-[var(--cobalt)]"
                                  >
                                    <SpeakerHigh size={13} />
                                  </button>
                                )}
                              </div>

                              {dictionaryTranslateToId &&
                                dictionaryResult.indonesianTranslation && (
                                  <div className="mt-2 rounded-lg border border-[var(--cobalt)]/30 bg-[var(--cobalt)]/8 px-2.5 py-1.5">
                                    <span className="lbl mr-1.5 text-[9px] text-[var(--cobalt)]">
                                      ID
                                    </span>
                                    <span className="serif text-xs font-medium text-[var(--ink)] [overflow-wrap:anywhere]">
                                      {dictionaryResult.indonesianTranslation}
                                    </span>
                                  </div>
                                )}

                              <div className="mt-2.5 flex flex-col gap-1">
                                <button
                                  type="button"
                                  data-testid="dictionary-save-note-btn"
                                  disabled={!canSaveDictionaryNote || dictionarySavingNote}
                                  onClick={() => void handleSaveDictionaryNote()}
                                  className="lbl box-btn h-8 w-full justify-center text-[10px] disabled:opacity-50"
                                >
                                  <NotePencil size={13} />
                                  {dictionarySavingNote ? "Saving..." : "Save to Notes"}
                                </button>
                                {!canSaveDictionaryNote && (
                                  <p className="text-[10px] text-[var(--muted)]">
                                    Select a word or passage in the book to save this note.
                                  </p>
                                )}
                              </div>
                            </div>

                            {dictionaryResult.meanings.length > 0 && (
                              <div className="space-y-2.5">
                                {dictionaryResult.meanings.map((meaning, mIdx) => (
                                  <div
                                    key={`${meaning.partOfSpeech}-${mIdx}`}
                                    className="space-y-1.5 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3"
                                  >
                                    <span className="lbl inline-block rounded-full border border-[var(--hairline)] px-2 py-0.5 text-[9.5px] text-[var(--muted)]">
                                      {meaning.partOfSpeech}
                                    </span>
                                    <ol className="list-decimal space-y-2 pl-4">
                                      {meaning.definitions.map((def, dIdx) => (
                                        <li
                                          key={dIdx}
                                          className="serif text-xs leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]"
                                        >
                                          <p>{def.definition}</p>
                                          {def.example && (
                                            <p className="mt-0.5 italic text-[var(--muted)]">
                                              &ldquo;{def.example}&rdquo;
                                            </p>
                                          )}
                                          {def.synonyms.length > 0 && (
                                            <p className="mt-1 text-[10.5px] text-[var(--muted)]">
                                              <span className="lbl mr-1 text-[9px]">
                                                Synonyms:
                                              </span>
                                              {def.synonyms.slice(0, 5).join(", ")}
                                            </p>
                                          )}
                                        </li>
                                      ))}
                                    </ol>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                      {!dictionaryLoading && !dictionaryError && !dictionaryResult && (
                        <p className="py-4 text-center text-xs text-[var(--muted)]">
                          Select a word or sentence in the book and tap Define or Explain, or type above.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </aside>
            )}

            {uploading && uploadProgress && (
              <div
                data-testid="reader-replace-upload-overlay"
                className="absolute inset-0 z-20 flex flex-col overflow-y-auto overscroll-contain bg-[var(--sheet)]/90 p-3 backdrop-blur-xs sm:p-6"
              >
                <div className="m-auto w-full max-w-md space-y-2.5 text-center">
                  <span className="lbl text-[var(--cobalt)]">
                    REPLACING ATTACHED EBOOK
                  </span>
                  <UploadProgressCard
                    fileName={uploadProgress.fileName}
                    progress={uploadProgress.progress}
                    ariaLabel={`Ebook upload progress for ${book.title}`}
                    statusMessage={
                      uploadProgress.progress.percent === 100
                        ? "Validating and saving replacement file..."
                        : "Uploading replacement file..."
                    }
                    onCancel={() => uploadAbortRef.current?.abort()}
                    testId="reader-upload-progress"
                  />
                </div>
              </div>
            )}

            {loading && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-[var(--sheet)]/85 px-6 text-center">
                <p className="serif max-w-full text-base text-[var(--muted)] [overflow-wrap:anywhere]">
                  Opening {book.ebookFileName || book.title}...
                </p>
                {loadProgress && loadProgress.total > 0 && (
                  <p className="mono text-xs text-[var(--muted)]">
                    Downloading {formatFileSize(loadProgress.loaded)} /{" "}
                    {formatFileSize(loadProgress.total)} (
                    {Math.min(
                      100,
                      Math.round((loadProgress.loaded / loadProgress.total) * 100)
                    )}
                    %)
                  </p>
                )}
              </div>
            )}

            {error && (
              <div className="m-auto max-w-md rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-6 text-center">
                <p className="text-sm text-[var(--danger)]">{error}</p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setReloadNonce((n) => n + 1)}
                    className="lbl box-btn box-btn-solid"
                  >
                    Retry download
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="lbl box-btn"
                  >
                    Attach another file
                  </button>
                </div>
              </div>
            )}

            {book.ebookFormat === "epub" ? (
              <div
                data-testid="epub-margin-frame"
                className={`flex h-full w-full min-w-0 flex-1 ${
                  readerPrefs.margins === "narrow"
                    ? "px-2 sm:px-4"
                    : readerPrefs.margins === "wide"
                      ? "px-7 sm:px-16 md:px-24 lg:px-32"
                      : "px-4 sm:px-9 md:px-12"
                } ${
                  activeKindleMode || focusMode
                    ? "pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))]"
                    : "py-1"
                }`}
              >
                <div className="relative h-full w-full">
                  <div
                    ref={epubContainerRef}
                    data-testid="epub-viewport"
                    className="h-full w-full"
                  />
                  {readerPrefs.showAnnotations && epubNoteBadges.length > 0 && (
                    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
                      {epubNoteBadges.map((b) => {
                        const pal = getAnnotationStyle(
                          b.annotation.color,
                          readerTheme
                        );
                        return (
                          <button
                            key={b.annotation.id}
                            type="button"
                            data-testid="epub-note-badge"
                            data-annotation-id={b.annotation.id}
                            data-kindle-chrome="true"
                            aria-label={`Open ${b.noteCount} ${b.noteCount === 1 ? "note" : "notes"} for ${b.annotation.text.slice(0, 32)}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              lastHighlightClickAtRef.current = Date.now();
                              setSelectedPassage(null);
                              setPendingNoteDraft(false);
                              setAnnotationNoteInput("");
                              setActiveAnnotation({
                                annotation: b.annotation,
                                composerMode: null
                              });
                            }}
                            style={{
                              left: `${b.left}px`,
                              top: `${b.top}px`,
                              backgroundColor: pal.swatch
                            }}
                            className="pointer-events-auto absolute flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full px-1 text-[9.5px] font-semibold text-white shadow-sm ring-1 ring-white/80 transition-opacity duration-150 hover:opacity-85"
                          >
                            <Note size={10} weight="fill" />
                            {b.noteCount > 1 && <span>{b.noteCount}</span>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div
                ref={pdfScrollContainerRef}
                data-testid="pdf-scroll-container"
                className="h-full w-full overflow-auto [container-type:inline-size]"
                style={{
                  touchAction:
                    pdfZoomMultiplier > 1.02 ? "pan-x pan-y" : "pan-y"
                }}
              >
                <div className="flex min-h-full w-fit min-w-full flex-col items-center px-2.5 py-4 sm:px-4 sm:py-6">
                  <div
                    ref={pdfPinchWrapperRef}
                    className="relative will-change-transform"
                  >
                    <canvas
                      ref={pdfCanvasRef}
                      data-testid="pdf-canvas"
                      data-zoom-multiplier={pdfZoomMultiplier.toFixed(2)}
                      className="block shrink-0 rounded-lg shadow-md"
                    />
                    {/* Persistent normalized PDF highlights, underlines & clickable note badges */}
                    {readerPrefs.showAnnotations && (
                      <div
                        data-testid="pdf-highlights-layer"
                        className="pointer-events-none absolute inset-0 z-30 overflow-hidden rounded-lg"
                      >
                        {annotations
                          .filter(
                            (a) =>
                              a.format === "pdf" &&
                              a.pageNumber === pdfPage &&
                              Array.isArray(a.rects) &&
                              a.rects.length > 0
                          )
                          .map((ann) => {
                            const pal = getAnnotationStyle(ann.color, readerTheme);
                            const styleKind = getAnnotationStyleKind(ann);
                            const annNotes = getAnnotationNotes(ann);
                            const hasNote = annNotes.length > 0;
                            const lastRect = ann.rects![ann.rects!.length - 1];
                            const openPdfInspector = (
                              e: React.MouseEvent<HTMLButtonElement>
                            ) => {
                              e.stopPropagation();
                              lastHighlightClickAtRef.current = Date.now();
                              setSelectedPassage(null);
                              setPendingNoteDraft(false);
                              setAnnotationNoteInput("");
                              setActiveAnnotation({
                                annotation: ann,
                                composerMode: null
                              });
                            };
                            return (
                              <div key={ann.id}>
                                {ann.rects!.map((rect, idx) => (
                                  <button
                                    key={`${ann.id}-${idx}`}
                                    type="button"
                                    data-testid="pdf-highlight-rect"
                                    data-annotation-style={styleKind}
                                    data-kindle-chrome="true"
                                    aria-label={
                                      hasNote
                                        ? `${styleKind === "underline" ? "Underline" : "Highlight"} with ${annNotes.length} ${annNotes.length === 1 ? "note" : "notes"}: ${ann.text.slice(0, 40)}`
                                        : `${styleKind === "underline" ? "Underline" : "Highlight"}: ${ann.text.slice(0, 40)}`
                                    }
                                    onClick={openPdfInspector}
                                    style={{
                                      left: `${rect.x * 100}%`,
                                      top: `${rect.y * 100}%`,
                                      width: `${rect.w * 100}%`,
                                      height: `${rect.h * 100}%`,
                                      backgroundColor:
                                        styleKind === "underline"
                                          ? "transparent"
                                          : pal.fillRgba,
                                      borderBottom:
                                        styleKind === "underline" || hasNote
                                          ? `2px solid ${pal.border}`
                                          : undefined
                                    }}
                                    className="pointer-events-auto absolute rounded-[2px] transition-opacity hover:opacity-75"
                                  />
                                ))}
                                {hasNote && lastRect && (
                                  <button
                                    type="button"
                                    data-testid="pdf-note-badge"
                                    data-annotation-id={ann.id}
                                    data-kindle-chrome="true"
                                    aria-label={`Open ${annNotes.length} ${annNotes.length === 1 ? "note" : "notes"} for ${ann.text.slice(0, 32)}`}
                                    onClick={openPdfInspector}
                                    style={{
                                      left: `${Math.max(1.5, Math.min(89, (lastRect.x + lastRect.w) * 100))}%`,
                                      top: `${Math.max(1.5, Math.min(93, lastRect.y * 100 - 0.8))}%`,
                                      backgroundColor: pal.swatch
                                    }}
                                    className="pointer-events-auto absolute flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full px-1 text-[9.5px] font-semibold text-white shadow-sm ring-1 ring-white/80 transition-opacity duration-150 hover:opacity-85"
                                  >
                                    <Note size={10} weight="fill" />
                                    {annNotes.length > 1 && (
                                      <span>{annNotes.length}</span>
                                    )}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    )}
                    {/* Transparent pdf.js selectable text layer aligned 1:1 with pdf-canvas */}
                    <div
                      ref={pdfTextLayerRef}
                      data-testid="pdf-text-layer"
                      onMouseUp={handlePdfTextSelection}
                      onTouchEnd={handlePdfTextSelection}
                      className="pdf-text-layer z-20"
                    />
                  </div>
                  {pdfPageText && (
                    <details className="mt-5 w-[min(42rem,calc(100cqw-1.5rem))] rounded-xl border border-[var(--hairline)] bg-[var(--sheet)] p-3.5 text-left text-[var(--ink)]">
                      <summary className="lbl cursor-pointer text-[var(--muted)]">
                        Selectable page text (highlight to save quote)
                      </summary>
                      <p
                        ref={pdfTextContainerRef}
                        data-testid="pdf-selectable-text"
                        onMouseUp={handlePdfTextSelection}
                        onTouchEnd={handlePdfTextSelection}
                        className="serif mt-2.5 select-text text-sm leading-relaxed [overflow-wrap:anywhere]"
                      >
                        {pdfPageText}
                      </p>
                    </details>
                  )}
                </div>
              </div>
            )}

            {/* Kindle Floating Appearance ("Aa") Button & Popover (hidden when top/bottom chrome, drawer, loading, or error is active) */}
            {activeKindleMode &&
              !loading &&
              !error &&
              !tocOpen &&
              !showKindleUi && (
                <>
                  <button
                    type="button"
                    data-testid="kindle-aa-toggle"
                    data-kindle-chrome="true"
                    aria-label="Reading appearance"
                    aria-expanded={showKindleAa}
                    onClick={() => setShowKindleAa((v) => !v)}
                    className="lbl absolute right-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--sheet)]/90 text-xs font-medium text-[var(--ink)] shadow-md backdrop-blur-sm transition-colors hover:bg-[var(--sheet)]"
                  >
                    Aa
                  </button>

                  {showKindleAa && (
                    <div
                      data-testid="kindle-aa-panel"
                      data-kindle-chrome="true"
                      className="absolute right-3 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+3rem)] z-40 flex max-h-[min(26rem,calc(100%-4.5rem))] w-[min(21rem,calc(100%-1.5rem))] flex-col gap-2.5 overflow-y-auto overscroll-contain rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-3.5 shadow-xl"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="lbl text-[10px] text-[var(--muted)]">
                          Reading Appearance
                        </span>
                        <button
                          type="button"
                          onClick={toggleKindleMode}
                          className="lbl rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-1 text-[10px] text-[var(--ink)] hover:border-[var(--ink)]/40"
                        >
                          Exit Kindle
                        </button>
                      </div>

                      {book.ebookFormat === "epub" && (
                        <div
                          role="group"
                          aria-label="Kindle reading comfort presets"
                          className="flex flex-wrap items-center gap-1.5"
                        >
                          {READER_COMFORT_PRESETS.map((preset) => {
                            const active =
                              readerPrefs.theme === preset.patch.theme &&
                              readerPrefs.fontFamily === preset.patch.fontFamily &&
                              readerPrefs.fontSizePct === preset.patch.fontSizePct &&
                              readerPrefs.lineHeight === preset.patch.lineHeight &&
                              readerPrefs.margins === preset.patch.margins;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => updatePrefs(preset.patch)}
                                className={`lbl h-7 rounded-full border px-2.5 text-[10px] transition-colors ${
                                  active
                                    ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] text-[var(--cobalt)]"
                                    : "border-[var(--hairline)] bg-[var(--paper)] text-[var(--muted)] hover:text-[var(--ink)]"
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5">
                          {(["paper", "sepia", "night"] as ReaderTheme[]).map(
                            (t) => (
                              <button
                                key={t}
                                type="button"
                                aria-pressed={readerTheme === t}
                                onClick={() => updatePrefs({ theme: t })}
                                className={`lbl h-7 rounded-full px-2.5 text-[10px] transition-colors ${
                                  readerTheme === t
                                    ? "bg-[var(--ink)] text-[var(--sheet)]"
                                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                                }`}
                              >
                                {READER_THEMES[t].label}
                              </button>
                            )
                          )}
                        </div>

                        {book.ebookFormat === "epub" ? (
                          <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-1">
                            <button
                              type="button"
                              onClick={() =>
                                updatePrefs({
                                  fontSizePct: Math.max(85, fontSizePct - 10)
                                })
                              }
                              className="h-7 px-2 text-xs text-[var(--ink)]"
                              aria-label="Decrease font size"
                            >
                              A-
                            </button>
                            <span className="mono px-1 text-[10px] text-[var(--muted)]">
                              {fontSizePct}%
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updatePrefs({
                                  fontSizePct: Math.min(155, fontSizePct + 10)
                                })
                              }
                              className="h-7 px-2 text-xs text-[var(--ink)]"
                              aria-label="Increase font size"
                            >
                              A+
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-1">
                            <button
                              type="button"
                              disabled={pdfZoomMultiplier <= PDF_ZOOM_MIN}
                              onClick={() => {
                                pendingPinchScrollRef.current = null;
                                setPdfZoomMultiplier((z) =>
                                  clampPdfZoomMultiplier(z - PDF_ZOOM_STEP)
                                );
                              }}
                              className="flex h-7 w-7 items-center justify-center text-[var(--ink)] disabled:opacity-35"
                              aria-label="Zoom out PDF"
                            >
                              <MagnifyingGlassMinus size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                pendingPinchScrollRef.current = null;
                                setPdfZoomMultiplier(PDF_ZOOM_DEFAULT);
                              }}
                              className="mono flex h-7 items-center gap-1 px-1.5 text-[10px] text-[var(--ink)] hover:text-[var(--cobalt)]"
                              aria-label="Reset PDF zoom to fit width"
                            >
                              <span>{Math.round(pdfZoomMultiplier * 100)}%</span>
                              {Math.abs(pdfZoomMultiplier - PDF_ZOOM_DEFAULT) >
                                0.02 && (
                                <span className="lbl rounded-full bg-[var(--cobalt-soft)] px-1.5 py-0.5 text-[9px] text-[var(--cobalt)]">
                                  Fit
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={pdfZoomMultiplier >= PDF_ZOOM_MAX}
                              onClick={() => {
                                pendingPinchScrollRef.current = null;
                                setPdfZoomMultiplier((z) =>
                                  clampPdfZoomMultiplier(z + PDF_ZOOM_STEP)
                                );
                              }}
                              className="flex h-7 w-7 items-center justify-center text-[var(--ink)] disabled:opacity-35"
                              aria-label="Zoom in PDF"
                            >
                              <MagnifyingGlassPlus size={14} />
                            </button>
                          </div>
                        )}
                      </div>

                      {book.ebookFormat === "epub" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <div
                            className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                            role="group"
                            aria-label="Font family"
                          >
                            {(["serif", "sans"] as ReaderFontFamily[]).map(
                              (f) => (
                                <button
                                  key={f}
                                  type="button"
                                  aria-pressed={readerPrefs.fontFamily === f}
                                  onClick={() => updatePrefs({ fontFamily: f })}
                                  className={`lbl h-7 rounded-full px-2.5 text-[10px] transition-colors ${
                                    readerPrefs.fontFamily === f
                                      ? "bg-[var(--ink)] text-[var(--sheet)]"
                                      : "text-[var(--muted)] hover:text-[var(--ink)]"
                                  }`}
                                >
                                  {f === "serif" ? "Serif" : "Sans"}
                                </button>
                              )
                            )}
                          </div>

                          <div
                            className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                            role="group"
                            aria-label="Line spacing"
                          >
                            {(
                              [
                                ["compact", "1.5"],
                                ["normal", "1.75"],
                                ["relaxed", "2.0"]
                              ] as [ReaderLineHeight, string][]
                            ).map(([lh, label]) => (
                              <button
                                key={lh}
                                type="button"
                                aria-pressed={readerPrefs.lineHeight === lh}
                                onClick={() => updatePrefs({ lineHeight: lh })}
                                className={`lbl h-7 rounded-full px-2 text-[10px] transition-colors ${
                                  readerPrefs.lineHeight === lh
                                    ? "bg-[var(--ink)] text-[var(--sheet)]"
                                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>

                          <div
                            className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                            role="group"
                            aria-label="Page margins"
                          >
                            {(
                              [
                                ["narrow", "Narrow"],
                                ["medium", "Medium"],
                                ["wide", "Wide"]
                              ] as [ReaderMargins, string][]
                            ).map(([m, label]) => (
                              <button
                                key={m}
                                type="button"
                                aria-pressed={readerPrefs.margins === m}
                                onClick={() => updatePrefs({ margins: m })}
                                className={`lbl h-7 rounded-full px-2 text-[10px] transition-colors ${
                                  readerPrefs.margins === m
                                    ? "bg-[var(--ink)] text-[var(--sheet)]"
                                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        data-testid="kindle-aa-toggle-annotations"
                        aria-pressed={readerPrefs.showAnnotations}
                        onClick={() =>
                          updatePrefs({
                            showAnnotations: !readerPrefs.showAnnotations
                          })
                        }
                        className={`lbl flex h-8 items-center justify-between gap-2 rounded-xl border px-3 text-[10.5px] transition-colors ${
                          readerPrefs.showAnnotations
                            ? "border-transparent bg-[var(--sage-soft)] text-[var(--sage)]"
                            : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {readerPrefs.showAnnotations ? (
                            <Eye size={13} />
                          ) : (
                            <EyeSlash size={13} />
                          )}
                          Highlights &amp; Notes
                        </span>
                        <span>
                          {readerPrefs.showAnnotations ? "Shown" : "Hidden"}
                        </span>
                      </button>
                    </div>
                  )}
                </>
              )}

            {/* Step 1: Compact floating mini-pill on text selection so handles stay unobstructed */}
            {selectedPassage &&
              !selectionMenuExpanded &&
              !activeAnnotation &&
              !quoteToast &&
              !isTouchDraggingSelection && (
                <div
                  data-testid="selection-mini-trigger"
                  data-kindle-chrome="true"
                  className={`pointer-events-auto absolute right-3 z-40 flex items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[var(--sheet)]/96 py-1 pl-2.5 pr-1.5 shadow-lg backdrop-blur-md sm:right-5 ${
                    activeKindleMode && showKindleUi
                      ? "bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.5rem)]"
                      : "bottom-[max(0.75rem,env(safe-area-inset-bottom))]"
                  }`}
                >
                  <button
                    type="button"
                    data-testid="selection-mini-define-btn"
                    onClick={() => handleDefineFromSelection()}
                    className="lbl flex items-center gap-1 rounded-full bg-[var(--surface)] px-2 py-1 text-[11px] font-medium text-[var(--cobalt)] hover:bg-[var(--ink)] hover:text-[var(--sheet)]"
                  >
                    <BookOpenText size={13} />
                    <span>
                      {selectedPassage.text
                        .trim()
                        .split(/\s+/)
                        .filter(Boolean).length <= 3
                        ? "Define"
                        : "Explain"}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="selection-mini-open-btn"
                    onClick={() => setSelectionMenuExpanded(true)}
                    className="lbl flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-[var(--ink)] hover:text-[var(--cobalt)]"
                  >
                    <span>
                      Tools &middot;{" "}
                      {
                        selectedPassage.text
                          .trim()
                          .split(/\s+/)
                          .filter(Boolean).length
                      }
                      w
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPassage(null);
                      setSelectionMenuExpanded(false);
                      setPendingNoteDraft(false);
                      clearReaderSelection();
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
                    aria-label="Dismiss passage selection"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}

            {/* Step 2: Expanded Docked Selection & Annotation Card (0px layout reflow, non-colliding with OS Copy bubble) */}
            {((selectedPassage && selectionMenuExpanded) ||
              activeAnnotation ||
              quoteToast) && (
              <div
                data-testid="selection-action-card"
                data-kindle-chrome="true"
                className={`motion-toast pointer-events-auto absolute left-1/2 z-40 w-[min(32rem,calc(100%-1rem))] -translate-x-1/2 rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)]/96 p-2.5 shadow-xl backdrop-blur-md sm:w-[min(32rem,calc(100%-1.5rem))] sm:p-3 ${
                  activeKindleMode && showKindleUi
                    ? "bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+4.5rem)]"
                    : "bottom-[max(0.5rem,env(safe-area-inset-bottom))]"
                }`}
              >
                {selectedPassage ? (
                  <div className="flex flex-col gap-2 sm:gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="serif line-clamp-1 min-w-0 flex-1 text-xs italic text-[var(--ink)] [overflow-wrap:anywhere] sm:line-clamp-2">
                        &ldquo;{selectedPassage.text}&rdquo;
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPassage(null);
                          setPendingNoteDraft(false);
                          clearReaderSelection();
                        }}
                        className="flex h-6 w-6 shrink-0 items-center justify-center text-[var(--muted)] hover:text-[var(--ink)] sm:h-7 sm:w-7"
                        aria-label="Dismiss passage selection"
                      >
                        <X size={14} />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div
                          className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                          role="group"
                          aria-label="Annotation style"
                        >
                          <button
                            type="button"
                            aria-label="Highlight style"
                            aria-pressed={
                              readerPrefs.defaultAnnotationStyle === "highlight"
                            }
                            onClick={() =>
                              updatePrefs({ defaultAnnotationStyle: "highlight" })
                            }
                            className={`flex h-6 w-7 items-center justify-center rounded-full transition-colors ${
                              readerPrefs.defaultAnnotationStyle === "highlight"
                                ? "bg-[var(--ink)] text-[var(--sheet)]"
                                : "text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                            title="Highlight fill"
                          >
                            <HighlighterCircle size={13} />
                          </button>
                          <button
                            type="button"
                            aria-label="Underline style"
                            aria-pressed={
                              readerPrefs.defaultAnnotationStyle === "underline"
                            }
                            onClick={() =>
                              updatePrefs({ defaultAnnotationStyle: "underline" })
                            }
                            className={`flex h-6 w-7 items-center justify-center rounded-full transition-colors ${
                              readerPrefs.defaultAnnotationStyle === "underline"
                                ? "bg-[var(--ink)] text-[var(--sheet)]"
                                : "text-[var(--muted)] hover:text-[var(--ink)]"
                            }`}
                            title="Underline"
                          >
                            <TextUnderline size={13} />
                          </button>
                        </div>

                        <div
                          className="flex items-center gap-1.5"
                          role="group"
                          aria-label="Highlight color"
                        >
                          {ANNOTATION_PALETTE.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              disabled={savingAnnotation}
                              aria-label={`Highlight ${c.label}`}
                              onClick={() =>
                                void handleCreateHighlightFromSelection(
                                  c.id,
                                  false
                                )
                              }
                              className={`flex h-7 w-7 items-center justify-center rounded-full border transition-colors duration-150 hover:border-[var(--ink)] ${
                                readerPrefs.defaultHighlightColor === c.id
                                  ? "border-[var(--ink)] ring-1 ring-[var(--ink)]"
                                  : "border-[var(--hairline)]"
                              }`}
                            >
                              {readerPrefs.defaultAnnotationStyle ===
                              "underline" ? (
                                <span
                                  className="serif text-xs font-semibold leading-none"
                                  style={{
                                    color: "var(--ink)",
                                    borderBottom: `2.5px solid ${c.swatch}`
                                  }}
                                >
                                  A
                                </span>
                              ) : (
                                <span
                                  className="h-4 w-4 rounded-full"
                                  style={{ backgroundColor: c.swatch }}
                                />
                              )}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {selectedPassage.text.trim().length > 0 && (
                          <button
                            type="button"
                            data-testid="selection-define-btn"
                            onClick={() => handleDefineFromSelection()}
                            className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                          >
                            <BookOpenText size={13} />
                            {selectedPassage.text.trim().split(/\s+/).filter(Boolean).length <= 3
                              ? "Define"
                              : "Explain"}
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="selection-find-in-book-btn"
                          onClick={() =>
                            handleFindInBookFromSelection(selectedPassage.text)
                          }
                          className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                        >
                          <MagnifyingGlass size={13} />
                          Find in book
                        </button>
                        <button
                          type="button"
                          disabled={savingAnnotation}
                          onClick={() =>
                            void handleCreateHighlightFromSelection(
                              readerPrefs.defaultHighlightColor,
                              true
                            )
                          }
                          className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                        >
                          <NotePencil size={13} />
                          + Note
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveSelectedQuote}
                          className="lbl box-btn box-btn-solid h-8 px-3 text-[10.5px]"
                        >
                          <Quotes size={12} weight="fill" />
                          Save Quote
                        </button>
                      </div>
                    </div>
                    {pendingNoteDraft && (
                      <p className="text-[11px] text-[var(--muted)]">
                        Saving highlight to attach your note...
                      </p>
                    )}
                  </div>
                ) : activeAnnotation ? (
                  (() => {
                    const activeNotes = getAnnotationNotes(
                      activeAnnotation.annotation
                    );
                    const activeStyleKind = getAnnotationStyleKind(
                      activeAnnotation.annotation
                    );
                    const isComposing = activeAnnotation.composerMode !== null;
                    return (
                      <div
                        data-testid="annotation-inspector-card"
                        className="flex flex-col gap-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="serif line-clamp-2 text-xs italic text-[var(--muted)] [overflow-wrap:anywhere]">
                              &ldquo;{activeAnnotation.annotation.text}&rdquo;
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setActiveAnnotation(null)}
                            className="lbl shrink-0 rounded-full border border-[var(--hairline)] px-2.5 py-1 text-[10px] text-[var(--ink)]"
                            aria-label="Hide note"
                          >
                            Hide
                          </button>
                        </div>

                        {activeNotes.length > 0 && (
                          <ul
                            data-testid="annotation-notes-thread"
                            className="max-h-36 space-y-1.5 overflow-y-auto pr-0.5"
                          >
                            {activeNotes.map((noteItem) => {
                              const isEditingThis =
                                activeAnnotation.composerMode === noteItem.id;
                              return (
                                <li
                                  key={noteItem.id}
                                  data-testid="annotation-note-item"
                                  className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink)]"
                                >
                                  {isEditingThis ? (
                                    <div className="flex flex-col gap-2">
                                      <textarea
                                        autoFocus
                                        rows={2}
                                        value={annotationNoteInput}
                                        onChange={(e) =>
                                          setAnnotationNoteInput(e.target.value)
                                        }
                                        placeholder="Edit your note..."
                                        data-testid="annotation-note-input"
                                        className="stationery-input serif w-full p-2 text-base leading-snug sm:text-sm"
                                      />
                                      <div className="flex items-center justify-end gap-2">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setActiveAnnotation((prev) =>
                                              prev
                                                ? { ...prev, composerMode: null }
                                                : null
                                            )
                                          }
                                          className="lbl box-btn h-7 px-2.5 text-[10px]"
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          type="button"
                                          disabled={savingAnnotation}
                                          onClick={() =>
                                            void handleUpdateActiveAnnotation({
                                              updateNote: {
                                                id: noteItem.id,
                                                text: annotationNoteInput
                                              }
                                            })
                                          }
                                          className="lbl box-btn box-btn-solid h-7 px-3 text-[10px]"
                                        >
                                          Save Note
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="min-w-0 flex-1">
                                        <p className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">
                                          {noteItem.text}
                                        </p>
                                        <p className="mono mt-1 text-[9.5px] text-[var(--muted)]">
                                          {new Date(
                                            noteItem.updatedAt ||
                                              noteItem.createdAt
                                          ).toLocaleString(undefined, {
                                            month: "short",
                                            day: "numeric",
                                            hour: "numeric",
                                            minute: "2-digit"
                                          })}
                                        </p>
                                      </div>
                                      <div className="flex shrink-0 items-center gap-1">
                                        <button
                                          type="button"
                                          aria-label="Edit note entry"
                                          onClick={() => {
                                            setAnnotationNoteInput(noteItem.text);
                                            setActiveAnnotation((prev) =>
                                              prev
                                                ? {
                                                    ...prev,
                                                    composerMode: noteItem.id
                                                  }
                                                : null
                                            );
                                          }}
                                          className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--sheet)] hover:text-[var(--ink)]"
                                        >
                                          <PencilSimple size={12} />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={savingAnnotation}
                                          aria-label="Delete note entry"
                                          onClick={() =>
                                            void handleUpdateActiveAnnotation({
                                              deleteNoteId: noteItem.id
                                            })
                                          }
                                          className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--sheet)] hover:text-[var(--danger)]"
                                        >
                                          <Trash size={12} />
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}

                        {activeAnnotation.composerMode === "add" && (
                          <div className="flex flex-col gap-2">
                            <textarea
                              autoFocus
                              rows={2}
                              value={annotationNoteInput}
                              onChange={(e) =>
                                setAnnotationNoteInput(e.target.value)
                              }
                              placeholder="Write your note for this passage..."
                              data-testid="annotation-note-input"
                              className="stationery-input serif w-full p-2.5 text-base leading-snug sm:text-sm"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveAnnotation((prev) =>
                                    prev ? { ...prev, composerMode: null } : null
                                  )
                                }
                                className="lbl box-btn h-8 px-3 text-[10.5px]"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={
                                  savingAnnotation ||
                                  annotationNoteInput.trim().length === 0
                                }
                                onClick={() =>
                                  void handleUpdateActiveAnnotation({
                                    addNoteText: annotationNoteInput
                                  })
                                }
                                className="lbl box-btn box-btn-solid h-8 px-3.5 text-[10.5px]"
                              >
                                Save Note
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <div
                              className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                              role="group"
                              aria-label="Change annotation style"
                            >
                              <button
                                type="button"
                                disabled={savingAnnotation}
                                aria-label="Use highlight style"
                                aria-pressed={activeStyleKind === "highlight"}
                                onClick={() =>
                                  void handleUpdateActiveAnnotation({
                                    style: "highlight"
                                  })
                                }
                                className={`flex h-6 w-7 items-center justify-center rounded-full transition-colors ${
                                  activeStyleKind === "highlight"
                                    ? "bg-[var(--ink)] text-[var(--sheet)]"
                                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                                }`}
                                title="Highlight fill"
                              >
                                <HighlighterCircle size={13} />
                              </button>
                              <button
                                type="button"
                                disabled={savingAnnotation}
                                aria-label="Use underline style"
                                aria-pressed={activeStyleKind === "underline"}
                                onClick={() =>
                                  void handleUpdateActiveAnnotation({
                                    style: "underline"
                                  })
                                }
                                className={`flex h-6 w-7 items-center justify-center rounded-full transition-colors ${
                                  activeStyleKind === "underline"
                                    ? "bg-[var(--ink)] text-[var(--sheet)]"
                                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                                }`}
                                title="Underline"
                              >
                                <TextUnderline size={13} />
                              </button>
                            </div>

                            <div
                              className="flex items-center gap-1.5"
                              role="group"
                              aria-label="Change highlight color"
                            >
                              {ANNOTATION_PALETTE.map((c) => (
                                <button
                                  key={c.id}
                                  type="button"
                                  disabled={savingAnnotation}
                                  aria-label={`Change color to ${c.label}`}
                                  onClick={() =>
                                    void handleUpdateActiveAnnotation({
                                      color: c.id
                                    })
                                  }
                                  className={`flex h-7 w-7 items-center justify-center rounded-full border ${
                                    activeAnnotation.annotation.color === c.id
                                      ? "border-[var(--ink)] ring-1 ring-[var(--ink)]"
                                      : "border-[var(--hairline)]"
                                  }`}
                                >
                                  <span
                                    className="h-4 w-4 rounded-full"
                                    style={{ backgroundColor: c.swatch }}
                                  />
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleDefineFromSelection({
                                  text: activeAnnotation.annotation.text,
                                  location: activeAnnotation.annotation.location,
                                  cfiRange: activeAnnotation.annotation.cfiRange,
                                  rects: activeAnnotation.annotation.rects,
                                  pageNumber: activeAnnotation.annotation.pageNumber
                                })
                              }
                              className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                            >
                              <BookOpenText size={12} />
                              {activeAnnotation.annotation.text
                                .trim()
                                .split(/\s+/)
                                .filter(Boolean).length <= 3
                                ? "Define"
                                : "Explain"}
                            </button>
                            {!isComposing && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAnnotationNoteInput("");
                                  setActiveAnnotation((prev) =>
                                    prev ? { ...prev, composerMode: "add" } : null
                                  );
                                }}
                                className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                              >
                                <Plus size={12} weight="bold" />
                                {activeNotes.length > 0
                                  ? "Add note"
                                  : "Note"}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                handlePromoteAnnotationToQuote(
                                  activeAnnotation.annotation
                                )
                              }
                              className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                            >
                              <Quotes size={12} />
                              Save Quote
                            </button>
                            <button
                              type="button"
                              disabled={savingAnnotation}
                              onClick={() => void handleDeleteActiveAnnotation()}
                              aria-label="Delete highlight"
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                            >
                              <Trash size={13} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--cobalt)]">
                      {quoteToast}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuoteToast(null)}
                      className="text-[var(--muted)] hover:text-[var(--ink)]"
                      aria-label="Dismiss message"
                    >
                      <X size={13} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bottom Touch Navigation & Progress Bar */}
          {(!activeKindleMode || showKindleUi) && (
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
              onClick={handlePrevPage}
              disabled={
                loading ||
                (book.ebookFormat === "pdf" &&
                  (pdfNumPages === 0 || pdfPage <= 1))
              }
              className="lbl box-btn h-11 min-w-[78px] px-3 sm:min-w-[92px] sm:px-4"
              aria-label="Previous page"
            >
              <CaretLeft size={15} weight="bold" />
              Prev
            </button>

            <div className="flex min-w-0 flex-1 flex-col items-center gap-1">
              <div className="mono truncate text-xs text-[var(--muted)]">
                {(() => {
                  const totalPages =
                    book.ebookFormat === "pdf" && pdfNumPages > 0
                      ? pdfNumPages
                      : book.pageCount;
                  const eta = formatRemainingReadingTime(
                    estimateRemainingReadingMinutes({
                      pageCount: totalPages,
                      currentPage:
                        book.ebookFormat === "pdf" && pdfPage > 0
                          ? pdfPage
                          : undefined,
                      percentComplete: progressPct
                    })
                  );
                  const etaSuffix = eta && eta !== "Finished" ? ` · ${eta}` : "";
                  if (book.ebookFormat === "pdf") {
                    return pdfNumPages > 0
                      ? `Page ${pdfPage} / ${pdfNumPages} · ${progressPct}%${etaSuffix}`
                      : "Loading PDF...";
                  }
                  return `${progressPct}% read${etaSuffix}`;
                })()}
              </div>
              <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[var(--surface)]">
                <div
                  className="h-full w-full origin-left rounded-full bg-[var(--cobalt)] transition-transform duration-150 ease-[var(--ease-out)]"
                  style={{ transform: `scaleX(${Math.max(0, Math.min(100, progressPct)) / 100})` }}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleNextPage}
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
          )}
        </div>
      )}
    </div>
  );
}
