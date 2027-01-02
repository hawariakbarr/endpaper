"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AnnotationColor,
  AnnotationStyle,
  Book,
  EbookFormat,
  PdfNormalizedRect,
  ReaderAnnotation
} from "@/types/library";
import { deleteCachedEbook, loadEbookWithCache } from "@/lib/ebook-cache";
import { sanitizeEpubBuffer } from "@/lib/epub-sanitize";
import {
  getAnnotationNotes,
  getAnnotationStyleKind
} from "@/lib/reader-annotations";
import {
  PDF_ZOOM_DEFAULT,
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
  resolveIframeViewportX,
  saveReaderPrefs,
  type ReaderPrefs,
  type ReaderTheme
} from "@/lib/reader-prefs";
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
  READER_THEMES,
  SEPIA_CHROME_STYLE,
  acquireUnloadShim,
  getAnnotationStyle,
  type EbookReaderPaneProps,
  type ReaderDrawerTab,
  type ReaderProgressUpdate,
  type TocItem
} from "@/components/reader/reader-constants";
import { ReaderBottomBar } from "@/components/reader/ReaderBottomBar";
import { ReaderDrawer } from "@/components/reader/ReaderDrawer";
import { ReaderEmptyState } from "@/components/reader/ReaderEmptyState";
import { ReaderOverlays } from "@/components/reader/ReaderOverlays";
import { ReaderToolbar } from "@/components/reader/ReaderToolbar";
import { ReaderViewport } from "@/components/reader/ReaderViewport";

export type { ReaderProgressUpdate } from "@/components/reader/reader-constants";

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
    let resizeRaf: number | null = null;
    const el = epubContainerRef.current;
    let lastW = el.clientWidth;
    let lastH = el.clientHeight;
    let lastAppliedAt = 0;

    const applyResizeNow = () => {
      const nextW = el.clientWidth;
      const nextH = el.clientHeight;
      if (nextW < 100 || nextH < 100) return;
      if (Math.abs(nextW - lastW) < 2 && Math.abs(nextH - lastH) < 2) return;
      lastW = nextW;
      lastH = nextH;
      lastAppliedAt = Date.now();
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
    };

    const scheduleEpubResize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w < 100 || h < 100) return;
      if (Math.abs(w - lastW) < 2 && Math.abs(h - lastH) < 2) return;
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
        resizeTimer = null;
      }
      if (Date.now() - lastAppliedAt > 200 && resizeRaf === null) {
        resizeRaf = requestAnimationFrame(() => {
          resizeRaf = null;
          applyResizeNow();
        });
        return;
      }
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        applyResizeNow();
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
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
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
      if (selectedPassageRef.current?.text !== text) {
        setSelectionMenuExpanded(false);
      }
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
        <ReaderEmptyState
          book={book}
          uploading={uploading}
          uploadProgress={uploadProgress}
          error={error}
          activeDownloadJob={activeDownloadJob}
          downloadClockNow={downloadClockNow}
          cancellingDownloadJob={cancellingDownloadJob}
          onCancelUpload={() => uploadAbortRef.current?.abort()}
          onCancelDownloadJob={onCancelDownloadJob}
          onTriggerFilePicker={() => fileInputRef.current?.click()}
        />
      ) : (
        <div
          data-testid="reader-active-shell"
          data-theme={readerTheme === "night" ? "night" : "paper"}
          className="relative flex h-full min-h-0 flex-col overflow-hidden"
          style={{
            ...(readerTheme === "sepia" ? SEPIA_CHROME_STYLE : {}),
            backgroundColor: activePalette.bg
          }}
        >
          <ReaderToolbar
            book={book}
            readerTheme={readerTheme}
            readerPrefs={readerPrefs}
            fontSizePct={fontSizePct}
            pdfZoomMultiplier={pdfZoomMultiplier}
            activeKindleMode={activeKindleMode}
            showKindleUi={showKindleUi}
            kindleMode={kindleMode}
            focusMode={focusMode}
            splitView={splitView}
            tocOpen={tocOpen}
            hasTocItems={tocItems.length > 0}
            fromCache={fromCache}
            chapterLabel={chapterLabel}
            currentEpubCfi={currentEpubCfi}
            hasCurrentBookmark={Boolean(currentBookmarkMatch)}
            autoTimerEnabled={autoTimerEnabled}
            timerRunning={timerRunning}
            uploading={uploading}
            mobileSettingsOpen={mobileSettingsOpen}
            hasSourcePdf={hasSourcePdf}
            viewingFormat={viewingFormat}
            pdfConversionEnabled={pdfConversionEnabled}
            activeConversionJob={activeConversionJob}
            onCloseSheet={onCloseSheet}
            onToggleDrawer={(defaultTab) => {
              if (!tocOpen) setDrawerTab(defaultTab);
              setTocOpen((v) => !v);
            }}
            onToggleBookmark={handleToggleCurrentBookmark}
            onUpdatePrefs={updatePrefs}
            onAdjustPdfZoom={(updater) => {
              pendingPinchScrollRef.current = null;
              setPdfZoomMultiplier(updater);
            }}
            onResetPdfZoom={() => {
              pendingPinchScrollRef.current = null;
              setPdfZoomMultiplier(PDF_ZOOM_DEFAULT);
            }}
            onToggleAutoTimer={() => {
              const next = !autoTimerEnabled;
              setAutoTimerEnabled(next);
              if (next && !timerRunning) onStartTimer();
            }}
            onToggleSplitView={() => {
              if (activeKindleMode) {
                updatePrefs({ distractFree: false });
                setShowKindleUi(false);
                setShowKindleAa(false);
              }
              onToggleSplitView();
            }}
            onToggleMobileSettings={() => setMobileSettingsOpen((v) => !v)}
            onCloseMobileSettings={() => setMobileSettingsOpen(false)}
            onToggleKindleMode={toggleKindleMode}
            onToggleFocusMode={onToggleFocusMode}
            onSwitchFormat={onSwitchFormat}
            onFlushPendingProgress={flushPendingProgress}
            onStartConversion={onStartConversion}
            onCancelConversion={onCancelConversion}
            onTriggerFilePicker={() => fileInputRef.current?.click()}
            onRemoveEbook={() => void handleRemoveEbook()}
          />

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
            {tocOpen && (
              <ReaderDrawer
                book={book}
                readerTheme={readerTheme}
                readerPrefs={readerPrefs}
                drawerTab={drawerTab}
                tocItems={tocItems}
                annotations={annotations}
                bookmarks={bookmarks}
                savedQuotes={savedQuotes}
                currentEpubCfi={currentEpubCfi}
                hasCurrentBookmark={Boolean(currentBookmarkMatch)}
                drawerShowNotes={drawerShowNotes}
                highlightFilterColor={highlightFilterColor}
                highlightNotesOnly={highlightNotesOnly}
                inBookSearchInputRef={inBookSearchInputRef}
                inBookSearchQuery={inBookSearchQuery}
                inBookSearching={inBookSearching}
                inBookSearchDone={inBookSearchDone}
                inBookSearchHits={inBookSearchHits}
                activeSearchMatchIndex={activeSearchMatchIndex}
                dictionaryInputRef={dictionaryInputRef}
                dictionaryQuery={dictionaryQuery}
                dictionaryLoading={dictionaryLoading}
                dictionaryError={dictionaryError}
                dictionaryResult={dictionaryResult}
                dictionaryTranslateToId={dictionaryTranslateToId}
                dictionarySavingNote={dictionarySavingNote}
                canSaveDictionaryNote={canSaveDictionaryNote}
                onSetDrawerTab={setDrawerTab}
                onClose={() => setTocOpen(false)}
                onSelectChapter={(href) => {
                  void epubRenditionRef.current?.display?.(href);
                  setTocOpen(false);
                }}
                onUpdatePrefs={updatePrefs}
                onToggleDrawerShowNotes={() => setDrawerShowNotes((v) => !v)}
                onResetHighlightFilters={() => {
                  setHighlightFilterColor("all");
                  setHighlightNotesOnly(false);
                }}
                onToggleHighlightNotesOnly={() =>
                  setHighlightNotesOnly((v) => !v)
                }
                onToggleHighlightFilterColor={(color) =>
                  setHighlightFilterColor((prev) =>
                    prev === color ? "all" : color
                  )
                }
                onJumpToAnnotation={(ann) => {
                  if (!readerPrefs.showAnnotations) {
                    updatePrefs({ showAnnotations: true });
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
                onPromoteAnnotationToQuote={handlePromoteAnnotationToQuote}
                onDeleteAnnotation={
                  onDeleteAnnotation
                    ? (annotationId) => {
                        if (activeAnnotation?.annotation.id === annotationId) {
                          setActiveAnnotation(null);
                        }
                        void onDeleteAnnotation(book.id, annotationId);
                      }
                    : undefined
                }
                onToggleCurrentBookmark={handleToggleCurrentBookmark}
                onJumpToLocation={handleJumpToLocation}
                onDeleteBookmark={(bookmarkId) =>
                  setBookmarks(removeReaderBookmark(book.id, bookmarkId))
                }
                onSearchQueryChange={(nextVal) => {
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
                onRunInBookSearch={handleRunInBookSearch}
                onStepSearchMatch={handleStepSearchMatch}
                onJumpToSearchHit={(idx) => void jumpToSearchHit(idx)}
                onDictionaryQueryChange={(nextVal) => {
                  setDictionaryQuery(nextVal);
                  if (!nextVal.trim()) {
                    dictionaryAbortRef.current?.abort();
                    setDictionaryResult(null);
                    setDictionaryError(null);
                    setDictionaryLoading(false);
                  }
                }}
                onLookupDictionary={(query, translate) =>
                  void lookupDictionary(query, translate)
                }
                onToggleDictionaryTranslate={handleToggleDictionaryTranslate}
                onSaveDictionaryNote={() => void handleSaveDictionaryNote()}
                onPlayDictionaryAudio={handlePlayDictionaryAudio}
              />
            )}

            <ReaderViewport
              book={book}
              readerTheme={readerTheme}
              readerPrefs={readerPrefs}
              activeKindleMode={activeKindleMode}
              focusMode={focusMode}
              uploading={uploading}
              uploadProgress={uploadProgress}
              loading={loading}
              loadProgress={loadProgress}
              error={error}
              annotations={annotations}
              epubNoteBadges={epubNoteBadges}
              pdfPage={pdfPage}
              pdfZoomMultiplier={pdfZoomMultiplier}
              pdfPageText={pdfPageText}
              epubContainerRef={epubContainerRef}
              pdfScrollContainerRef={pdfScrollContainerRef}
              pdfPinchWrapperRef={pdfPinchWrapperRef}
              pdfCanvasRef={pdfCanvasRef}
              pdfTextLayerRef={pdfTextLayerRef}
              pdfTextContainerRef={pdfTextContainerRef}
              onCancelUpload={() => uploadAbortRef.current?.abort()}
              onRetryDownload={() => setReloadNonce((n) => n + 1)}
              onTriggerFilePicker={() => fileInputRef.current?.click()}
              onInspectAnnotation={(ann, e) => {
                e.stopPropagation();
                lastHighlightClickAtRef.current = Date.now();
                setSelectedPassage(null);
                setPendingNoteDraft(false);
                setAnnotationNoteInput("");
                setActiveAnnotation({
                  annotation: ann,
                  composerMode: null
                });
              }}
              onPdfTextSelection={handlePdfTextSelection}
            />

            <ReaderOverlays
              book={book}
              readerTheme={readerTheme}
              readerPrefs={readerPrefs}
              fontSizePct={fontSizePct}
              pdfZoomMultiplier={pdfZoomMultiplier}
              activeKindleMode={activeKindleMode}
              showKindleUi={showKindleUi}
              showKindleAa={showKindleAa}
              loading={loading}
              error={error}
              tocOpen={tocOpen}
              selectedPassage={selectedPassage}
              selectionMenuExpanded={selectionMenuExpanded}
              isTouchDraggingSelection={isTouchDraggingSelection}
              pendingNoteDraft={pendingNoteDraft}
              activeAnnotation={activeAnnotation}
              annotationNoteInput={annotationNoteInput}
              savingAnnotation={savingAnnotation}
              quoteToast={quoteToast}
              onToggleKindleAa={() => setShowKindleAa((v) => !v)}
              onToggleKindleMode={toggleKindleMode}
              onUpdatePrefs={updatePrefs}
              onAdjustPdfZoom={(updater) => {
                pendingPinchScrollRef.current = null;
                setPdfZoomMultiplier(updater);
              }}
              onResetPdfZoom={() => {
                pendingPinchScrollRef.current = null;
                setPdfZoomMultiplier(PDF_ZOOM_DEFAULT);
              }}
              onDefineFromSelection={handleDefineFromSelection}
              onExpandSelectionMenu={() => setSelectionMenuExpanded(true)}
              onDismissSelection={() => {
                setSelectedPassage(null);
                setSelectionMenuExpanded(false);
                setPendingNoteDraft(false);
                clearReaderSelection();
              }}
              onCreateHighlightFromSelection={(color, openNoteAfter) =>
                void handleCreateHighlightFromSelection(color, openNoteAfter)
              }
              onFindInBookFromSelection={handleFindInBookFromSelection}
              onSaveSelectedQuote={handleSaveSelectedQuote}
              onCloseActiveAnnotation={() => setActiveAnnotation(null)}
              onSetAnnotationComposerMode={(mode) =>
                setActiveAnnotation((prev) =>
                  prev ? { ...prev, composerMode: mode } : null
                )
              }
              onAnnotationNoteInputChange={setAnnotationNoteInput}
              onUpdateActiveAnnotation={(patch) =>
                void handleUpdateActiveAnnotation(patch)
              }
              onPromoteAnnotationToQuote={handlePromoteAnnotationToQuote}
              onDeleteActiveAnnotation={() => void handleDeleteActiveAnnotation()}
              onDismissQuoteToast={() => setQuoteToast(null)}
            />
          </div>

          {(!activeKindleMode || showKindleUi) && (
            <ReaderBottomBar
              book={book}
              activeKindleMode={activeKindleMode}
              loading={loading}
              pdfPage={pdfPage}
              pdfNumPages={pdfNumPages}
              progressPct={progressPct}
              onPrevPage={handlePrevPage}
              onNextPage={handleNextPage}
            />
          )}
        </div>
      )}
    </div>
  );
}
