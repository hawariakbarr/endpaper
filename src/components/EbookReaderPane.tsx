"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowsIn,
  ArrowsOut,
  BookOpenText,
  CaretLeft,
  CaretRight,
  Columns,
  List,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Quotes,
  Timer,
  Trash,
  UploadSimple,
  X
} from "@phosphor-icons/react";
import type { Book } from "@/types/library";
import { deleteCachedEbook, loadEbookWithCache } from "@/lib/ebook-cache";
import { sanitizeEpubBuffer } from "@/lib/epub-sanitize";

type ReaderTheme = "paper" | "sepia" | "night";

interface TocItem {
  label: string;
  href: string;
}

export interface ReaderProgressUpdate {
  bookmark: string;
  percent: number;
  currentPage?: number;
  pageCount?: number;
}

interface EbookReaderPaneProps {
  book: Book;
  defaultTheme: "paper" | "night";
  splitView: boolean;
  focusMode: boolean;
  timerRunning: boolean;
  onToggleSplitView: () => void;
  onToggleFocusMode: () => void;
  onStartTimer: () => void;
  onBookUpdated: (book: Book) => void;
  onProgressSync: (update: ReaderProgressUpdate) => void;
  onSaveQuote: (quote: { text: string; location?: string }) => void;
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
  onStartTimer,
  onBookUpdated,
  onProgressSync,
  onSaveQuote
}: EbookReaderPaneProps) {
  const [readerTheme, setReaderTheme] = useState<ReaderTheme>(defaultTheme);
  const [fontSizePct, setFontSizePct] = useState(110);
  const [pdfZoom, setPdfZoom] = useState(1.15);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocItems, setTocItems] = useState<TocItem[]>([]);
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
  } | null>(null);
  const [quoteToast, setQuoteToast] = useState<string | null>(null);
  const [autoTimerEnabled, setAutoTimerEnabled] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const epubContainerRef = useRef<HTMLDivElement>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
  const pdfTextContainerRef = useRef<HTMLParagraphElement>(null);
  const touchStartXRef = useRef<number | null>(null);
  const epubTouchStartXRef = useRef<number | null>(null);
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

  const emitProgressDebounced = useCallback((update: ReaderProgressUpdate) => {
    if (update.bookmark === lastSyncedBookmarkRef.current) return;
    pendingProgressRef.current = update;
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
      flushPendingProgress();
    };
  }, [flushPendingProgress]);

  // Auto-start timer when enabled and book is open
  useEffect(() => {
    if (autoTimerEnabled && book.ebookFormat && !timerRunning) {
      onStartTimer();
    }
  }, [autoTimerEnabled, book.ebookFormat, timerRunning, onStartTimer]);

  // Apply EPUB theme & font size live
  const applyEpubStyle = useCallback(
    (themeKey: ReaderTheme, sizePct: number) => {
      const rendition = epubRenditionRef.current;
      if (!rendition) return;
      const t = READER_THEMES[themeKey];
      rendition.themes.default({
        body: {
          background: `${t.bg} !important`,
          color: `${t.fg} !important`,
          "font-family": '"Newsreader", Georgia, serif !important',
          "line-height": "1.75 !important",
          padding: "16px 24px !important"
        },
        "p, div, span, li": {
          color: `${t.fg} !important`
        },
        a: {
          color: "#B85D3B !important"
        }
      });
      rendition.themes.fontSize(`${sizePct}%`);
    },
    []
  );

  useEffect(() => {
    applyEpubStyle(readerTheme, fontSizePct);
  }, [readerTheme, fontSizePct, applyEpubStyle]);

  // Resize EPUB spread smoothly whenever Split-View, Focus mode, or iPad orientation resizes the container
  useEffect(() => {
    if (book.ebookFormat !== "epub" || !epubContainerRef.current) return;
    let resizeTimer: number | null = null;
    const el = epubContainerRef.current;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width < 100 || rect.height < 100) return;
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        try {
          epubRenditionRef.current?.resize?.(
            Math.floor(rect.width),
            Math.floor(rect.height)
          );
        } catch {
          // ignore if rendition is mid-destroy
        }
      }, 100);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    };
  }, [book.ebookFormat, splitView, focusMode]);

  // Load attached EPUB or PDF binary (from IndexedDB cache or authenticated server route)
  useEffect(() => {
    setProgressPct(book.percentComplete || 0);
    setChapterLabel("");
    setPdfPageText("");
    setSelectedPassage(null);
    setTocOpen(false);
    setTocItems([]);
    setPdfNumPages(0);

    if (!book.ebookFormat) return;
    let cancelled = false;
    setLoading(true);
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
          sizeBytes: book.ebookSizeBytes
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
          applyEpubStyle(readerTheme, fontSizePct);

          // Register all event listeners BEFORE initial display so initial chapter/progress never drop
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          rendition.on("relocated", (location: any) => {
            if (cancelled) return;
            const cfi: string | undefined = location?.start?.cfi;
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

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          rendition.on("selected", (cfiRange: string, contents: any) => {
            if (cancelled) return;
            const sel = contents?.window?.getSelection?.()?.toString?.().trim();
            if (sel && sel.length >= 4) {
              const ch = chapterLabelRef.current;
              const pct = progressPctRef.current;
              setSelectedPassage({
                text: sel,
                location: ch ? `${ch} (${pct}%)` : `EPUB ${pct}%`,
                cfiRange
              });
            }
          });

          // Support horizontal swipe inside EPUB iframe on iPad Safari
          rendition.on("touchstart", (e: TouchEvent) => {
            epubTouchStartXRef.current = e.touches[0]?.clientX ?? null;
          });
          rendition.on("touchend", (e: TouchEvent) => {
            const startX = epubTouchStartXRef.current;
            const endX = e.changedTouches[0]?.clientX ?? null;
            epubTouchStartXRef.current = null;
            if (startX === null || endX === null) return;
            const dx = endX - startX;
            if (dx > 64) void rendition.prev();
            else if (dx < -64) void rendition.next();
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

          // Generate locations asynchronously for accurate percentage tracking
          epubBook.ready
            .then(() => epubBook.locations.generate(1200))
            .catch(() => undefined);

          setLoading(false);
        } else {
          // PDF mode via local offline pdfjs-dist worker + WASM/CMap/font/ICC decoders
          const pdfjs = await import("pdfjs-dist");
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
      cleanupEngines();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, book.ebookFormat, book.ebookFileName, book.ebookSizeBytes]);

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

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: pdfZoom });
        const canvas = pdfCanvasRef.current;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = "auto";
        canvas.style.aspectRatio = `${viewport.width} / ${viewport.height}`;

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

        const textContent = await page.getTextContent();
        if (cancelled) return;
        const extracted = (textContent.items as Array<{ str?: string }>)
          .map((item) => item.str || "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        setPdfPageText(extracted);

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
  }, [book.ebookFormat, pdfPage, pdfZoom, pdfNumPages, emitProgressDebounced]);

  // Listen to iOS Safari selectionchange inside PDF selectable text box
  useEffect(() => {
    if (book.ebookFormat !== "pdf") return;
    let selTimer: number | null = null;
    const onSelectionChange = () => {
      if (selTimer !== null) window.clearTimeout(selTimer);
      selTimer = window.setTimeout(() => {
        selTimer = null;
        const sel = window.getSelection();
        const container = pdfTextContainerRef.current;
        if (!sel || !container || sel.isCollapsed) return;
        if (
          !container.contains(sel.anchorNode) &&
          !container.contains(sel.focusNode)
        ) {
          return;
        }
        const text = sel.toString().trim();
        if (text.length >= 4) {
          setSelectedPassage({
            text,
            location: `PDF p. ${pdfPage} / ${pdfNumPages}`
          });
        }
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
    if (book.ebookFormat === "epub") {
      void epubRenditionRef.current?.prev?.();
    } else if (book.ebookFormat === "pdf") {
      setPdfPage((p) => Math.max(1, p - 1));
    }
  }, [book.ebookFormat]);

  const handleNextPage = useCallback(() => {
    setSelectedPassage(null);
    if (book.ebookFormat === "epub") {
      void epubRenditionRef.current?.next?.();
    } else if (book.ebookFormat === "pdf") {
      setPdfPage((p) => Math.min(Math.max(1, pdfNumPages), p + 1));
    }
  }, [book.ebookFormat, pdfNumPages]);

  // Keyboard arrow navigation while reader is open
  useEffect(() => {
    if (!book.ebookFormat) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowLeft") handlePrevPage();
      if (e.key === "ArrowRight") handleNextPage();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [book.ebookFormat, handlePrevPage, handleNextPage]);

  const handleUploadEbook = async (file: File) => {
    setError(null);
    setUploading(true);
    cancelPendingProgress();
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(
        `/api/books/${encodeURIComponent(book.id)}/ebook`,
        {
          method: "POST",
          body: form
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not attach ebook.");
      await deleteCachedEbook(book.id);
      if (data.book) {
        onBookUpdated(data.book);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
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

  const handleSaveSelectedQuote = () => {
    if (!selectedPassage) return;
    onSaveQuote({
      text: selectedPassage.text,
      location: selectedPassage.location
    });
    if (selectedPassage.cfiRange && epubRenditionRef.current?.annotations) {
      try {
        epubRenditionRef.current.annotations.highlight(
          selectedPassage.cfiRange,
          {},
          undefined,
          undefined,
          { fill: "#B85D3B", "fill-opacity": "0.24" }
        );
      } catch {
        // ignore highlight overlay failure
      }
    }
    setSelectedPassage(null);
    setQuoteToast("Saved passage to Mila's Quotes.");
    window.setTimeout(() => setQuoteToast(null), 2600);
  };

  const handlePdfTextSelection = () => {
    const sel = window.getSelection()?.toString().trim();
    if (sel && sel.length >= 4) {
      setSelectedPassage({
        text: sel,
        location: `PDF p. ${pdfPage} / ${pdfNumPages}`
      });
    }
  };

  const activePalette = READER_THEMES[readerTheme];

  return (
    <div
      data-testid="ebook-reader-pane"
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
        /* Warm Tactile Empty State: Attach EPUB or PDF for iPad reading */
        <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-4 py-12">
          <div className="stationery-card flex w-full flex-col items-center p-8 text-center sm:p-10">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--sage-soft)] text-[var(--sage)]">
              <BookOpenText size={26} />
            </div>
            <h3 className="serif mt-5 text-2xl font-normal text-[var(--ink)]">
              Read {book.title} right on iPad
            </h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--muted)]">
              Attach your own EPUB or PDF file (up to 50 MB). It stays private
              in your library, caches offline in iPad Safari, syncs your page
              bookmark automatically, and saves highlights straight into
              Mila&apos;s Quotes.
            </p>

            {error && (
              <p
                role="alert"
                className="mt-4 rounded-xl bg-[var(--danger-soft)] px-4 py-2 text-xs text-[var(--danger)]"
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
              {uploading ? "Attaching ebook..." : "Attach EPUB or PDF"}
            </button>
          </div>
        </div>
      ) : (
        /* Active iPad EPUB / PDF Reader */
        <div className="flex h-full min-h-0 flex-col">
          {/* Reader Control Toolbar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--sheet)] px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {book.ebookFormat === "epub" && tocItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTocOpen((v) => !v)}
                  className="lbl box-btn h-9 px-3"
                  aria-label="Toggle table of contents"
                >
                  <List size={14} />
                  Chapters
                </button>
              )}

              <span className="lbl rounded-full bg-[var(--sage-soft)] px-2.5 py-1 text-[10.5px] text-[var(--sage)]">
                {book.ebookFormat.toUpperCase()}
                {book.ebookSizeBytes ? ` · ${formatFileSize(book.ebookSizeBytes)}` : ""}
                {fromCache ? " · Offline ready" : ""}
              </span>

              {chapterLabel && (
                <span className="hidden max-w-[200px] truncate text-xs text-[var(--muted)] md:inline">
                  {chapterLabel}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Typography / Zoom controls */}
              {book.ebookFormat === "epub" ? (
                <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-1">
                  <button
                    type="button"
                    onClick={() => setFontSizePct((s) => Math.max(85, s - 10))}
                    className="h-8 px-2.5 text-xs text-[var(--ink)]"
                    aria-label="Decrease font size"
                  >
                    A-
                  </button>
                  <span className="mono px-1 text-[10px] text-[var(--muted)]">
                    {fontSizePct}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setFontSizePct((s) => Math.min(155, s + 10))}
                    className="h-8 px-2.5 text-xs text-[var(--ink)]"
                    aria-label="Increase font size"
                  >
                    A+
                  </button>
                </div>
              ) : (
                <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-1">
                  <button
                    type="button"
                    onClick={() =>
                      setPdfZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))
                    }
                    className="flex h-8 w-8 items-center justify-center text-[var(--ink)]"
                    aria-label="Zoom out PDF"
                  >
                    <MagnifyingGlassMinus size={14} />
                  </button>
                  <span className="mono px-1 text-[10px] text-[var(--muted)]">
                    {Math.round(pdfZoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPdfZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))
                    }
                    className="flex h-8 w-8 items-center justify-center text-[var(--ink)]"
                    aria-label="Zoom in PDF"
                  >
                    <MagnifyingGlassPlus size={14} />
                  </button>
                </div>
              )}

              {/* Reader Theme Pills: Paper / Sepia / Night */}
              <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5">
                {(["paper", "sepia", "night"] as ReaderTheme[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setReaderTheme(t)}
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

              {/* Auto-start Reading Timer toggle */}
              <button
                type="button"
                onClick={() => {
                  const next = !autoTimerEnabled;
                  setAutoTimerEnabled(next);
                  if (next && !timerRunning) onStartTimer();
                }}
                className={`lbl h-8 rounded-full border px-3 text-[10.5px] transition-colors ${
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

              {/* iPad Landscape Split-View toggle */}
              <button
                type="button"
                onClick={onToggleSplitView}
                className={`lbl hidden h-8 items-center gap-1.5 rounded-full border px-3 text-[10.5px] transition-colors lg:inline-flex ${
                  splitView
                    ? "border-transparent bg-[var(--sage)] text-white"
                    : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)]"
                }`}
                aria-label="Toggle split view with journal"
                title="Read side-by-side with Mila's Apple Pencil journal"
              >
                <Columns size={13} />
                Split Journal
              </button>

              {/* Full-screen focus toggle */}
              <button
                type="button"
                onClick={onToggleFocusMode}
                className="lbl box-btn h-8 px-2.5"
                aria-label={
                  focusMode ? "Exit focus reading mode" : "Enter focus reading mode"
                }
                title={focusMode ? "Exit focus mode" : "Focus reading mode"}
              >
                {focusMode ? <ArrowsIn size={13} /> : <ArrowsOut size={13} />}
              </button>

              {/* Replace / Remove ebook */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="lbl box-btn h-8 px-2.5"
                title="Replace attached EPUB or PDF"
                aria-label="Replace attached ebook"
              >
                <UploadSimple size={13} />
              </button>
              <button
                type="button"
                onClick={() => void handleRemoveEbook()}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                title="Remove attached ebook file"
                aria-label="Remove attached ebook"
              >
                <Trash size={13} />
              </button>
            </div>
          </div>

          {/* Floating Highlight-to-Quote Action Banner */}
          {(selectedPassage || quoteToast) && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--cobalt-soft)] px-4 py-2 text-xs">
              {selectedPassage ? (
                <>
                  <p className="serif line-clamp-1 flex-1 italic text-[var(--ink)]">
                    &ldquo;{selectedPassage.text}&rdquo;
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSaveSelectedQuote}
                      className="lbl box-btn box-btn-solid h-8 px-3.5"
                    >
                      <Quotes size={12} weight="fill" />
                      Save to Quotes
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedPassage(null)}
                      className="text-[var(--muted)] hover:text-[var(--ink)]"
                      aria-label="Dismiss passage selection"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </>
              ) : (
                <span className="font-medium text-[var(--cobalt)]">
                  {quoteToast}
                </span>
              )}
            </div>
          )}

          {/* Reader Viewport */}
          <div
            data-testid="reader-surface"
            className="relative flex min-h-0 flex-1 overflow-hidden"
            style={{
              backgroundColor: activePalette.bg,
              color: activePalette.fg,
              touchAction: "pan-y pinch-zoom"
            }}
            onTouchStart={(e) => {
              if (
                book.ebookFormat !== "pdf" ||
                pdfZoom > 1.2 ||
                (e.target as HTMLElement | null)?.closest("details")
              ) {
                touchStartXRef.current = null;
                return;
              }
              touchStartXRef.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              const startX = touchStartXRef.current;
              const endX = e.changedTouches[0]?.clientX ?? null;
              touchStartXRef.current = null;
              if (startX === null || endX === null) return;
              const dx = endX - startX;
              if (dx > 72) handlePrevPage();
              else if (dx < -72) handleNextPage();
            }}
          >
            {/* EPUB Chapter TOC Slide-over Drawer */}
            {tocOpen && tocItems.length > 0 && (
              <aside className="absolute top-0 bottom-0 left-0 z-20 w-72 overflow-y-auto border-r border-[var(--hairline)] bg-[var(--sheet)] p-4 shadow-lg">
                <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-2.5">
                  <span className="lbl text-[var(--cobalt)]">Chapters</span>
                  <button
                    type="button"
                    onClick={() => setTocOpen(false)}
                    className="text-[var(--muted)] hover:text-[var(--ink)]"
                    aria-label="Close chapters"
                  >
                    <X size={14} />
                  </button>
                </div>
                <ul className="mt-2 space-y-1">
                  {tocItems.map((item, idx) => (
                    <li key={`${item.href}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => {
                          void epubRenditionRef.current?.display?.(item.href);
                          setTocOpen(false);
                        }}
                        className="serif w-full rounded-lg px-2.5 py-2 text-left text-sm text-[var(--ink)] hover:bg-[var(--surface)]"
                      >
                        {item.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>
            )}

            {loading && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--sheet)]/85">
                <p className="serif text-base text-[var(--muted)]">
                  Opening {book.ebookFileName || book.title}...
                </p>
              </div>
            )}

            {error && (
              <div className="m-auto max-w-md rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-6 text-center">
                <p className="text-sm text-[var(--danger)]">{error}</p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="lbl box-btn mt-4"
                >
                  Attach another file
                </button>
              </div>
            )}

            {book.ebookFormat === "epub" ? (
              <div
                ref={epubContainerRef}
                data-testid="epub-viewport"
                className="h-full w-full"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center overflow-auto px-4 py-6">
                <canvas
                  ref={pdfCanvasRef}
                  data-testid="pdf-canvas"
                  className="max-w-full rounded-lg shadow-md"
                />
                {pdfPageText && (
                  <details className="mt-5 w-full max-w-2xl rounded-xl border border-[var(--hairline)] bg-[var(--sheet)] p-3.5 text-left text-[var(--ink)]">
                    <summary className="lbl cursor-pointer text-[var(--muted)]">
                      Selectable page text (highlight to save quote)
                    </summary>
                    <p
                      ref={pdfTextContainerRef}
                      data-testid="pdf-selectable-text"
                      onMouseUp={handlePdfTextSelection}
                      onTouchEnd={handlePdfTextSelection}
                      className="serif mt-2.5 select-text text-sm leading-relaxed"
                    >
                      {pdfPageText}
                    </p>
                  </details>
                )}
              </div>
            )}
          </div>

          {/* Bottom iPad Touch Navigation & Progress Bar */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--hairline)] bg-[var(--sheet)] px-4 py-2.5">
            <button
              type="button"
              onClick={handlePrevPage}
              disabled={
                loading ||
                (book.ebookFormat === "pdf" &&
                  (pdfNumPages === 0 || pdfPage <= 1))
              }
              className="lbl box-btn h-11 min-w-[92px] px-4"
              aria-label="Previous page"
            >
              <CaretLeft size={15} weight="bold" />
              Prev
            </button>

            <div className="flex flex-1 flex-col items-center gap-1">
              <div className="mono text-xs text-[var(--muted)]">
                {book.ebookFormat === "pdf"
                  ? pdfNumPages > 0
                    ? `Page ${pdfPage} / ${pdfNumPages} · ${progressPct}%`
                    : "Loading PDF..."
                  : `${progressPct}% read`}
              </div>
              <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[var(--surface)]">
                <div
                  className="h-full rounded-full bg-[var(--cobalt)] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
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
              className="lbl box-btn h-11 min-w-[92px] px-4"
              aria-label="Next page"
            >
              Next
              <CaretRight size={15} weight="bold" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
