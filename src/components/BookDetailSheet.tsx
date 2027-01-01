"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  BookOpen,
  BookOpenText,
  Camera,
  Check,
  HighlighterCircle,
  Notebook,
  Pause,
  PencilSimple,
  Play,
  Plus,
  Sparkle,
  Star,
  Stop,
  Timer,
  Trash,
  X
} from "@phosphor-icons/react";
import type {
  AnnotationColor,
  AnnotationStyle,
  Book,
  BookFormat,
  BookGenre,
  BookQuote,
  BookStatus,
  Collection,
  EbookAttachJobSnapshot,
  EbookFormat,
  JournalPage,
  PdfConversionJobSnapshot,
  PdfConversionMode,
  PdfNormalizedRect,
  ProgressMode,
  ReaderAnnotation
} from "@/types/library";
import {
  BOOK_GENRES,
  getBookCollectionIds,
  normalizeBookGenre
} from "@/lib/categorization";
import { ARCHIVAL_SPINE_SWATCHES } from "@/lib/spine";
import { extractClosestArchivalSwatch } from "@/lib/color-extract";
import { languageDisplayName } from "@/lib/language";
import { INK_BLOBS, computeInkBlobRadius } from "@/lib/shelf-math";
import { formatLocalIsoDate } from "@/lib/reading-metrics";
import { formatAnnotationForJournal } from "@/lib/reader-annotations";
import { resolveDefaultBookDetailView } from "@/lib/book-view";
import {
  deleteCachedEbook,
  hasCachedEbook,
  prewarmEbookForOffline
} from "@/lib/ebook-cache";
import { enqueueOfflineProgress } from "@/lib/offline-sync";
import { BookCoverGraphic } from "@/components/BookArtwork";
import { BirthdayStoryStudio } from "@/components/BirthdayStoryStudio";
import { BookNotesTab } from "@/components/BookNotesTab";
import { CollectionChecklist } from "@/components/CollectionChecklist";
import { HybridJournalCanvas } from "@/components/HybridJournalCanvas";
import type { ReaderProgressUpdate } from "@/components/EbookReaderPane";

const EbookReaderPane = dynamic(
  () => import("@/components/EbookReaderPane").then((m) => m.EbookReaderPane),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center p-12 text-sm text-[var(--muted)]">
        Loading built-in reader...
      </div>
    )
  }
);

interface BookDetailSheetProps {
  book: Book | null;
  collections: Collection[];
  pages: JournalPage[];
  annotations?: ReaderAnnotation[];
  initialPageId?: string;
  initialView?: "story" | "read" | "notes" | "journal" | "overview";
  aiConfigured: boolean;
  readerName?: string;
  theme: "paper" | "night";
  onClose: () => void;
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
  onCreateCollection: (input: {
    name: string;
    color?: string;
  }) => Promise<Collection>;
  onBookUpdated: (book: Book) => void;
  onBookDeleted: (bookId: string) => void;
  onPageSaved: (page: JournalPage) => void;
  onPageDeleted: (pageId: string) => void;
  onSessionLogged: () => Promise<void>;
  activeDownloadJob?: EbookAttachJobSnapshot | null;
  downloadClockNow?: number;
  onCancelDownloadJob?: (job: EbookAttachJobSnapshot) => void;
  cancellingDownloadJob?: boolean;
  pdfConversionEnabled?: boolean;
  activeConversionJob?: PdfConversionJobSnapshot | null;
  onStartConversion?: (bookId: string, mode: PdfConversionMode) => void;
  onCancelConversion?: (bookId: string) => void;
}

type ReadingTimerState =
  | { phase: "idle" }
  | { phase: "running"; startedAtMs: number; accumulatedMs: number }
  | { phase: "paused"; accumulatedMs: number }
  | {
      phase: "summary";
      durationSeconds: number;
      endValueInput: string;
      note: string;
    };

function formatClock(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function BookDetailSheet({
  book,
  collections,
  pages,
  annotations = [],
  initialPageId,
  initialView,
  aiConfigured,
  readerName,
  theme,
  onClose,
  onUpsertAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onCreateCollection,
  onBookUpdated,
  onBookDeleted,
  onPageSaved,
  onPageDeleted,
  onSessionLogged,
  activeDownloadJob,
  downloadClockNow,
  onCancelDownloadJob,
  cancellingDownloadJob,
  pdfConversionEnabled = false,
  activeConversionJob = null,
  onStartConversion,
  onCancelConversion
}: BookDetailSheetProps) {
  const [viewingFormat, setViewingFormat] = useState<EbookFormat | null>(null);
  useEffect(() => {
    setViewingFormat(null);
  }, [book?.id]);

  // Check whether the attached ebook is already cached in IndexedDB for offline reading
  useEffect(() => {
    let cancelled = false;
    if (!book || !book.ebookFormat) {
      setOfflineCached(false);
      return;
    }
    void hasCachedEbook(
      book.id,
      book.ebookFormat,
      book.ebookFileName,
      book.ebookSizeBytes
    ).then((present) => {
      if (!cancelled) setOfflineCached(present);
    });
    return () => {
      cancelled = true;
    };
  }, [book?.id, book?.ebookFormat, book?.ebookFileName, book?.ebookSizeBytes]);

  const handleSaveOffline = async () => {
    if (!book || !book.ebookFormat || savingOffline) return;
    setSavingOffline(true);
    try {
      await prewarmEbookForOffline({
        bookId: book.id,
        format: book.ebookFormat,
        fileName: book.ebookFileName,
        sizeBytes: book.ebookSizeBytes
      });
      setOfflineCached(true);
    } catch {
      // keep button actionable if offline download failed
    } finally {
      setSavingOffline(false);
    }
  };
  const [activeView, setActiveView] = useState<
    "story" | "read" | "notes" | "journal" | "overview"
  >("read");
  const [pendingJumpAnnotation, setPendingJumpAnnotation] = useState<{
    annotationId: string;
    cfiRange?: string;
    pageNumber?: number;
    nonce: number;
  } | null>(null);
  const [splitView, setSplitView] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [kindleModeActive, setKindleModeActive] = useState(false);
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [localPage, setLocalPage] = useState<JournalPage | null>(null);
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "dirty">(
    "saved"
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    title: string;
    subtitle: string;
    authors: string;
    synopsis: string;
    publishedYear: string;
    pageCount: string;
    isbn: string;
    language: string;
    categories: string;
    coverUrl: string;
    spineColor: string;
  } | null>(null);
  const [progressInput, setProgressInput] = useState("");
  const [savingBook, setSavingBook] = useState(false);
  const [offlineCached, setOfflineCached] = useState(false);
  const [savingOffline, setSavingOffline] = useState(false);
  const [timerState, setTimerState] = useState<ReadingTimerState>({
    phase: "idle"
  });
  const [timerNowMs, setTimerNowMs] = useState(() => Date.now());
  const [lastSessionToast, setLastSessionToast] = useState<string | null>(null);

  const editCoverFileRef = useRef<HTMLInputElement>(null);
  const inkCircleRefs = useRef<Array<SVGCircleElement | null>>([]);
  const saveTimerRef = useRef<number | null>(null);
  const saveSeqRef = useRef<number>(0);
  const dirtyPageRef = useRef<JournalPage | null>(null);
  const initialPageIdByBookRef = useRef<Map<string, string>>(new Map());
  const activeBookIdRef = useRef<string | null>(book?.id ?? null);
  activeBookIdRef.current = book?.id ?? null;

  const getInitialPageIdForBook = (bookId: string): string => {
    const existing = initialPageIdByBookRef.current.get(bookId);
    if (existing) return existing;
    const suffix =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const created = `page-${suffix}`;
    initialPageIdByBookRef.current.set(bookId, created);
    return created;
  };

  const sortedPages = useMemo(
    () => [...pages].sort((a, b) => a.pageNumber - b.pageNumber),
    [pages]
  );

  const bookQuotes = useMemo(() => {
    const seen = new Set<string>();
    const list: BookQuote[] = [];
    for (const p of sortedPages) {
      const sourceQuotes =
        localPage && p.id === localPage.id ? localPage.quotes : p.quotes;
      for (const q of sourceQuotes) {
        if (!seen.has(q.id)) {
          seen.add(q.id);
          list.push(q);
        }
      }
    }
    if (localPage && !sortedPages.some((p) => p.id === localPage.id)) {
      for (const q of localPage.quotes) {
        if (!seen.has(q.id)) {
          seen.add(q.id);
          list.push(q);
        }
      }
    }
    return list;
  }, [sortedPages, localPage]);

  // Sync active tab, progress field, and stop timer cleanly when closing or switching books
  useEffect(() => {
    if (!book) {
      setTimerState({ phase: "idle" });
      setSplitView(false);
      setFocusMode(false);
      setKindleModeActive(false);
      setPendingJumpAnnotation(null);
      setEditingDetails(false);
      setEditDraft(null);
      setEditError(null);
      return;
    }
    setConfirmDelete(false);
    setEditingDetails(false);
    setEditDraft(null);
    setEditError(null);
    setTimerState({ phase: "idle" });
    setSplitView(false);
    setFocusMode(false);
    setKindleModeActive(false);
    setPendingJumpAnnotation(null);
    setLastSessionToast(null);
    const nextView = resolveDefaultBookDetailView(book, {
      initialView,
      annotationsCount: annotations.length
    });
    setActiveView(nextView);
    setProgressInput(
      book.progressMode === "percent"
        ? String(book.percentComplete)
        : String(book.currentPage)
    );

    if (initialPageId && sortedPages.some((p) => p.id === initialPageId)) {
      setSelectedPageId(initialPageId);
    } else if (sortedPages.length > 0) {
      setSelectedPageId(sortedPages[0].id);
    } else {
      setSelectedPageId(getInitialPageIdForBook(book.id));
    }

    return () => {
      flushPendingSaveRef.current();
    };
  }, [book?.id, initialPageId, initialView]); // eslint-disable-line react-hooks/exhaustive-deps

  const showNotesTab = Boolean(
    book &&
      !book.isPersonalJournal &&
      (Boolean(book.ebookFormat) || annotations.length > 0)
  );

  useEffect(() => {
    if (activeView === "notes" && !showNotesTab) {
      setActiveView(book?.isPersonalJournal ? "journal" : "read");
    }
  }, [activeView, showNotesTab, book?.isPersonalJournal]);

  // Bind local editable copy of selected page only when switching books/pages (never clobbering active typing)
  useEffect(() => {
    if (!book) return;
    if (dirtyPageRef.current && dirtyPageRef.current.id === selectedPageId) {
      return;
    }
    const found = sortedPages.find((p) => p.id === selectedPageId) || sortedPages[0];
    if (found) {
      setLocalPage(found);
      if (selectedPageId !== found.id) {
        setSelectedPageId(found.id);
      }
      setSaveStatus("saved");
    } else {
      const initId = getInitialPageIdForBook(book.id);
      const today = formatLocalIsoDate();
      setLocalPage((prev) =>
        prev && prev.id === initId && prev.bookId === book.id
          ? prev
          : {
              id: initId,
              bookId: book.id,
              pageNumber: 1,
              entryDate: today,
              title: book.isPersonalJournal ? "Random thoughts" : "Reading notes",
              paperStyle: book.isPersonalJournal ? "dots" : "ruled",
              bodyText: "",
              inkStrokes: [],
              spatialNotes: [],
              quotes: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            }
      );
      if (selectedPageId !== initId) {
        setSelectedPageId(initId);
      }
      setSaveStatus("saved");
    }
  }, [book?.id, selectedPageId, sortedPages]);

  const [coverReady, setCoverReady] = useState(false);

  // Check if external cover image is genuinely loaded (>20px) before ink-bleed SVG mask
  useEffect(() => {
    setCoverReady(false);
    if (!book?.coverUrl || book.isPersonalJournal) return;
    let alive = true;
    const probe = new Image();
    probe.onload = () => {
      if (alive && probe.naturalWidth > 20 && probe.naturalHeight > 20) {
        setCoverReady(true);
      }
    };
    probe.src = book.coverUrl;
    return () => {
      alive = false;
    };
  }, [book?.coverUrl]);

  // Subtle ink-bleed reveal on cover when switching to Overview or exiting Edit Details
  useEffect(() => {
    if (!book || activeView !== "overview" || !coverReady || editingDetails) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    const start = performance.now();
    let rafId = 0;

    const animateInk = (now: number) => {
      const elapsed = reduced ? 3000 : now - start;
      for (let i = 0; i < INK_BLOBS.length; i++) {
        const c = inkCircleRefs.current[i];
        if (!c) continue;
        const r = computeInkBlobRadius(elapsed, INK_BLOBS[i].delay, 900, 620);
        c.setAttribute("r", r.toFixed(1));
      }
      if (!reduced && elapsed < 1500) {
        rafId = requestAnimationFrame(animateInk);
      }
    };
    rafId = requestAnimationFrame(animateInk);
    return () => cancelAnimationFrame(rafId);
  }, [book, activeView, coverReady, editingDetails]);

  // Tick live reading timer every 500ms while running
  useEffect(() => {
    if (timerState.phase !== "running") return;
    setTimerNowMs(Date.now());
    const id = window.setInterval(() => setTimerNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [timerState.phase]);

  const flushPendingSaveRef = useRef<() => void>(() => {});

  // Close on Escape (flushing any pending journal autosave and stopping timer first)
  useEffect(() => {
    if (!book) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        flushPendingSaveRef.current();
        setTimerState({ phase: "idle" });
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [book, onClose]);

  if (!book) return null;

  const persistPage = async (pageToSave: JournalPage): Promise<JournalPage | null> => {
    const seq = ++saveSeqRef.current;
    setSaveStatus("saving");
    try {
      const isLegacyDraft = pageToSave.id.startsWith("draft-");
      const res = await fetch("/api/journal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isLegacyDraft ? {} : { id: pageToSave.id }),
          bookId: pageToSave.bookId,
          pageNumber: pageToSave.pageNumber,
          entryDate: pageToSave.entryDate,
          title: pageToSave.title,
          paperStyle: pageToSave.paperStyle,
          bodyText: pageToSave.bodyText,
          inkStrokes: pageToSave.inkStrokes,
          spatialNotes: pageToSave.spatialNotes,
          quotes: pageToSave.quotes,
          mood: pageToSave.mood
        })
      });
      const data = await res.json();
      if (res.ok && data.page) {
        const isNewestRequest = seq === saveSeqRef.current;
        const isStillLatest =
          isNewestRequest && dirtyPageRef.current === pageToSave;
        if (isNewestRequest || !sortedPages.some((p) => p.id === data.page.id)) {
          onPageSaved(data.page);
        }
        if (activeBookIdRef.current === pageToSave.bookId) {
          if (isStillLatest) {
            dirtyPageRef.current = null;
            setSaveStatus("saved");
          } else if (isNewestRequest && dirtyPageRef.current) {
            setSaveStatus("dirty");
          }
          if (isLegacyDraft) {
            setSelectedPageId(data.page.id);
            setLocalPage((prev) =>
              prev && prev.id === pageToSave.id
                ? { ...prev, id: data.page.id }
                : prev
            );
          }
        }
        return data.page as JournalPage;
      }
      if (
        seq === saveSeqRef.current &&
        activeBookIdRef.current === pageToSave.bookId
      ) {
        setSaveStatus("dirty");
      }
      return null;
    } catch {
      if (
        seq === saveSeqRef.current &&
        activeBookIdRef.current === pageToSave.bookId
      ) {
        setSaveStatus("dirty");
      }
      return null;
    }
  };

  const flushPendingSave = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (dirtyPageRef.current) {
      const pending = dirtyPageRef.current;
      void persistPage(pending);
    }
  };
  flushPendingSaveRef.current = flushPendingSave;

  const handleCloseSheet = () => {
    flushPendingSave();
    setTimerState({ phase: "idle" });
    onClose();
  };

  const handlePageEdit = (updated: JournalPage) => {
    dirtyPageRef.current = updated;
    setLocalPage(updated);
    setSaveStatus("dirty");
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const latestPending = dirtyPageRef.current;
      if (latestPending) {
        void persistPage(latestPending);
      }
    }, 650);
  };

  const handleCreateNewPage = async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    let persistedDraftPageNumber = 0;
    if (dirtyPageRef.current) {
      const pending = dirtyPageRef.current;
      const saved = await persistPage(pending);
      if (saved) persistedDraftPageNumber = saved.pageNumber;
    }
    const maxPageNum = Math.max(
      persistedDraftPageNumber,
      ...sortedPages.map((p) => p.pageNumber),
      0
    );
    const nextNum = maxPageNum + 1;
    const res = await fetch("/api/journal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bookId: book.id,
        pageNumber: nextNum,
        entryDate: formatLocalIsoDate(),
        title: `Page ${nextNum}`,
        paperStyle: localPage?.paperStyle || "dots",
        bodyText: "",
        inkStrokes: [],
        spatialNotes: [],
        quotes: []
      })
    });
    const data = await res.json();
    if (res.ok && data.page) {
      onPageSaved(data.page);
      setSelectedPageId(data.page.id);
      setLocalPage(data.page);
    }
  };

  const handleDeleteCurrentPage = async () => {
    if (!localPage || localPage.id.startsWith("draft-")) return;
    await fetch(`/api/journal?id=${encodeURIComponent(localPage.id)}`, {
      method: "DELETE"
    });
    onPageDeleted(localPage.id);
    const remaining = sortedPages.filter((p) => p.id !== localPage.id);
    setSelectedPageId(remaining[0]?.id || null);
  };

  const patchBook = async (
    patch: Omit<
      Partial<Book>,
      "rating" | "startedAt" | "finishedAt" | "coverUrl"
    > & {
      coverUrl?: string | null;
      rating?: number | null;
      startedAt?: string | null;
      finishedAt?: string | null;
      logSession?: boolean;
    }
  ): Promise<boolean> => {
    setSavingBook(true);
    try {
      const bodyStr = JSON.stringify(patch);
      // Browsers reject fetch(..., { keepalive: true }) when body > 64 KiB (e.g. uploaded portrait covers)
      const useKeepalive =
        patch.coverUrl === undefined && bodyStr.length < 48_000;
      const res = await fetch(`/api/books/${encodeURIComponent(book.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        ...(useKeepalive ? { keepalive: true } : {})
      });
      if (!res.ok) {
        if (
          (res.status >= 500 || res.status === 408 || res.status === 429) &&
          patch.coverUrl === undefined
        ) {
          enqueueOfflineProgress(book.id, patch as Record<string, unknown>);
        }
        return false;
      }
      const data = await res.json();
      if (data.book) {
        onBookUpdated(data.book);
        if (data.session) {
          await onSessionLogged();
        }
        return true;
      }
      return false;
    } catch {
      // Offline / network drop: queue progress/bookmark patch for automatic sync on reconnect
      if (patch.coverUrl === undefined) {
        enqueueOfflineProgress(book.id, patch as Record<string, unknown>);
      }
      return false;
    } finally {
      setSavingBook(false);
    }
  };

  const startEditingDetails = () => {
    setEditError(null);
    setEditDraft({
      title: book.title,
      subtitle: book.subtitle || "",
      authors: book.authors.join(", "),
      synopsis: book.synopsis || "",
      publishedYear: book.publishedYear ? String(book.publishedYear) : "",
      pageCount: book.pageCount ? String(book.pageCount) : "",
      isbn: book.isbn || "",
      language: book.language || "",
      categories: book.categories.join(", "),
      coverUrl: book.coverUrl || "",
      spineColor: book.spineColor
    });
    setEditingDetails(true);
  };

  const cancelEditingDetails = () => {
    setEditingDetails(false);
    setEditDraft(null);
    setEditError(null);
  };

  const handleEditCoverFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) return;
      setEditDraft((prev) => (prev ? { ...prev, coverUrl: dataUrl } : prev));
      void extractClosestArchivalSwatch(dataUrl).then((swatch) => {
        if (!swatch) return;
        setEditDraft((prev) =>
          prev && prev.coverUrl === dataUrl
            ? { ...prev, spineColor: swatch }
            : prev
        );
      });
    };
    reader.readAsDataURL(file);
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDraft) return;
    const trimmedTitle = editDraft.title.trim();
    if (!trimmedTitle) {
      setEditError("Book title is required.");
      return;
    }

    const parsedYear = editDraft.publishedYear.trim()
      ? Number(editDraft.publishedYear.trim())
      : null;
    if (
      parsedYear !== null &&
      (!Number.isInteger(parsedYear) || parsedYear < 1000 || parsedYear > 2100)
    ) {
      setEditError("Published year must be a whole number between 1000 and 2100.");
      return;
    }

    const parsedPages = editDraft.pageCount.trim()
      ? Number(editDraft.pageCount.trim())
      : null;
    if (
      parsedPages !== null &&
      (!Number.isInteger(parsedPages) || parsedPages < 1 || parsedPages > 10000)
    ) {
      setEditError("Page count must be a whole number between 1 and 10000.");
      return;
    }

    const authors = editDraft.authors
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);
    const categories = editDraft.categories
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);

    setEditError(null);
    setSavingBook(true);
    try {
      const res = await fetch(`/api/books/${encodeURIComponent(book.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: trimmedTitle,
          subtitle: editDraft.subtitle.trim() || null,
          authors: authors.length ? authors : ["Unknown Author"],
          synopsis: editDraft.synopsis.trim(),
          publishedYear: parsedYear,
          pageCount: parsedPages,
          isbn: editDraft.isbn.trim() || null,
          language: editDraft.language.trim() || null,
          categories,
          coverUrl: editDraft.coverUrl.trim() || null,
          spineColor: editDraft.spineColor
        })
      });
      const data = (await res.json().catch(() => ({}))) as {
        book?: Book;
        error?: string;
      };
      if (!res.ok || !data.book) {
        setEditError(data.error || "Could not save book details.");
        return;
      }
      onBookUpdated(data.book);
      setEditingDetails(false);
      setEditDraft(null);
    } catch {
      setEditError("Network error while saving book details.");
    } finally {
      setSavingBook(false);
    }
  };

  const handleCommitProgress = async () => {
    const val = Math.max(0, Math.round(Number(progressInput) || 0));
    const today = formatLocalIsoDate();
    if (book.progressMode === "percent") {
      const pct = Math.min(100, val);
      const currentPage = book.pageCount
        ? Math.round((pct / 100) * book.pageCount)
        : book.currentPage;
      await patchBook({
        percentComplete: pct,
        currentPage,
        status: pct >= 100 ? "finished" : book.status === "want_to_read" ? "reading" : book.status,
        finishedAt:
          pct >= 100
            ? book.finishedAt || today
            : book.finishedAt,
        startedAt: book.startedAt || today,
        logSession: true
      });
    } else {
      const page = book.pageCount ? Math.min(book.pageCount, val) : val;
      const pct = book.pageCount
        ? Math.min(100, Math.round((page / book.pageCount) * 100))
        : book.percentComplete;
      await patchBook({
        currentPage: page,
        percentComplete: pct,
        status:
          book.pageCount && page >= book.pageCount
            ? "finished"
            : book.status === "want_to_read" && page > 0
              ? "reading"
              : book.status,
        finishedAt:
          book.pageCount && page >= book.pageCount
            ? book.finishedAt || today
            : book.finishedAt,
        startedAt: book.startedAt || today,
        logSession: true
      });
    }
  };

  const liveElapsedSeconds =
    timerState.phase === "running"
      ? Math.max(
          0,
          Math.floor(
            (timerState.accumulatedMs + Math.max(0, timerNowMs - timerState.startedAtMs)) /
              1000
          )
        )
      : timerState.phase === "paused"
        ? Math.floor(timerState.accumulatedMs / 1000)
        : timerState.phase === "summary"
          ? timerState.durationSeconds
          : 0;

  const handleFinishTimer = () => {
    const durationSeconds = Math.max(1, liveElapsedSeconds);
    const currentVal =
      book.progressMode === "percent"
        ? String(book.percentComplete)
        : String(book.currentPage);
    setTimerState({
      phase: "summary",
      durationSeconds,
      endValueInput: currentVal,
      note: ""
    });
  };

  const handleLogTimedSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (timerState.phase !== "summary") return;
    setSavingBook(true);
    try {
      const targetVal = Math.max(0, Math.round(Number(timerState.endValueInput) || 0));
      let nextPage = book.currentPage;
      let nextPct = book.percentComplete;
      let pagesDelta = 0;
      let percentDelta = 0;

      if (book.progressMode === "percent") {
        nextPct = Math.min(100, targetVal);
        percentDelta = Math.max(0, nextPct - book.percentComplete);
        if (book.pageCount) {
          nextPage = Math.round((nextPct / 100) * book.pageCount);
          pagesDelta = Math.max(0, nextPage - book.currentPage);
        }
      } else {
        nextPage = book.pageCount ? Math.min(book.pageCount, targetVal) : targetVal;
        pagesDelta = Math.max(0, nextPage - book.currentPage);
        if (book.pageCount) {
          nextPct = Math.min(100, Math.round((nextPage / book.pageCount) * 100));
          percentDelta = Math.max(0, nextPct - book.percentComplete);
        }
      }

      const today = formatLocalIsoDate();
      const sessionRes = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookId: book.id,
          sessionDate: today,
          pagesDelta,
          percentDelta,
          durationSeconds: timerState.durationSeconds,
          note: timerState.note.trim() || undefined
        })
      });
      if (!sessionRes.ok) {
        setLastSessionToast("Could not save session. Please try again.");
        return;
      }

      const finished =
        nextPct >= 100 || (Boolean(book.pageCount) && nextPage >= (book.pageCount || 0));

      const patched = await patchBook({
        currentPage: nextPage,
        percentComplete: nextPct,
        status: finished
          ? "finished"
          : book.status === "want_to_read"
            ? "reading"
            : book.status,
        startedAt: book.startedAt || today,
        finishedAt: finished ? book.finishedAt || today : book.finishedAt,
        logSession: false
      });

      await onSessionLogged();
      if (!patched) {
        setLastSessionToast(
          "Session logged, but book progress could not update. Please retry."
        );
        return;
      }

      setProgressInput(
        book.progressMode === "percent" ? String(nextPct) : String(nextPage)
      );

      const pace =
        timerState.durationSeconds >= 60 && pagesDelta > 0
          ? ` (${Math.round(pagesDelta / (timerState.durationSeconds / 3600))} pages/hr)`
          : "";
      const deltaLabel =
        pagesDelta > 0
          ? `+${pagesDelta} pages`
          : percentDelta > 0
            ? `+${percentDelta}%`
            : "no page change";
      setLastSessionToast(
        `Session saved: ${formatClock(timerState.durationSeconds)}, ${deltaLabel}${pace}.`
      );
      setTimerState({ phase: "idle" });
    } finally {
      setSavingBook(false);
    }
  };

  const handleReaderProgressSync = async (update: ReaderProgressUpdate) => {
    const today = formatLocalIsoDate();
    const nextPct = Math.min(100, Math.max(0, Math.round(update.percent)));
    const nextPage =
      update.currentPage !== undefined
        ? update.currentPage
        : book.pageCount
          ? Math.round((nextPct / 100) * book.pageCount)
          : book.currentPage;

    const nextStatus =
      nextPct >= 100
        ? "finished"
        : book.status === "want_to_read"
          ? "reading"
          : book.status;

    const isViewingSourcePdf =
      Boolean(book.sourcePdfFileName && book.ebookFormat === "epub") &&
      (update.format ? update.format === "pdf" : viewingFormat === "pdf");

    // Optimistically update bookmark in parent snapshot so rapid Read -> Journal -> Read switches resume cleanly
    onBookUpdated({
      ...book,
      ...(isViewingSourcePdf
        ? { sourcePdfBookmark: update.bookmark }
        : { ebookBookmark: update.bookmark }),
      percentComplete: nextPct,
      currentPage: nextPage,
      ...(update.pageCount && !book.pageCount
        ? { pageCount: update.pageCount }
        : {}),
      status: nextStatus
    });

    await patchBook({
      ...(isViewingSourcePdf
        ? { sourcePdfBookmark: update.bookmark }
        : { ebookBookmark: update.bookmark }),
      percentComplete: nextPct,
      currentPage: nextPage,
      ...(update.pageCount && !book.pageCount
        ? { pageCount: update.pageCount }
        : {}),
      status: nextStatus,
      startedAt: book.startedAt || today,
      finishedAt: nextPct >= 100 ? book.finishedAt || today : book.finishedAt,
      logSession: false
    });
    setProgressInput(
      book.progressMode === "percent" ? String(nextPct) : String(nextPage)
    );
  };

  const handleSaveReaderQuote = (incoming: {
    text: string;
    location?: string;
    cfi?: string;
    pageNumber?: number;
  }) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const targetPage: JournalPage = localPage || {
      id: `draft-${book.id}-1`,
      bookId: book.id,
      pageNumber: 1,
      entryDate: formatLocalIsoDate(),
      title: "Reading notes",
      paperStyle: "ruled",
      bodyText: "",
      inkStrokes: [],
      spatialNotes: [],
      quotes: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const newQuote: BookQuote = {
      id: `q-${Date.now().toString(36)}`,
      text: incoming.text.trim(),
      location: incoming.location,
      ...(incoming.cfi ? { cfi: incoming.cfi } : {}),
      ...(typeof incoming.pageNumber === "number"
        ? { pageNumber: incoming.pageNumber }
        : {}),
      source: "reader",
      createdAt: new Date().toISOString()
    };

    const updatedPage: JournalPage = {
      ...targetPage,
      quotes: [...targetPage.quotes, newQuote],
      updatedAt: new Date().toISOString()
    };
    dirtyPageRef.current = updatedPage;
    setLocalPage(updatedPage);
    void persistPage(updatedPage);
  };

  const handleSendAnnotationToJournal = (ann: ReaderAnnotation) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const targetPage: JournalPage = localPage || {
      id: `draft-${book.id}-1`,
      bookId: book.id,
      pageNumber: 1,
      entryDate: formatLocalIsoDate(),
      title: "Reading notes",
      paperStyle: "ruled",
      bodyText: "",
      inkStrokes: [],
      spatialNotes: [],
      quotes: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const block = formatAnnotationForJournal(ann);
    const prevBody = targetPage.bodyText.trimEnd();
    const nextBody = prevBody ? `${prevBody}\n\n${block}` : block;

    const updatedPage: JournalPage = {
      ...targetPage,
      bodyText: nextBody,
      updatedAt: new Date().toISOString()
    };
    dirtyPageRef.current = updatedPage;
    setLocalPage(updatedPage);
    void persistPage(updatedPage);
  };

  const handleJumpToAnnotationFromNotes = (ann: ReaderAnnotation) => {
    flushPendingSave();
    if (
      ann.format === "pdf" &&
      book.sourcePdfFileName &&
      book.ebookFormat === "epub"
    ) {
      setViewingFormat("pdf");
    } else if (ann.format === "epub" && book.ebookFormat === "epub") {
      setViewingFormat("epub");
    }
    setPendingJumpAnnotation({
      annotationId: ann.id,
      cfiRange: ann.cfiRange,
      pageNumber: ann.pageNumber,
      nonce: Date.now()
    });
    setActiveView("read");
  };

  const handleDeleteBook = async () => {
    const res = await fetch(`/api/books/${encodeURIComponent(book.id)}`, {
      method: "DELETE"
    });
    if (res.ok) {
      void deleteCachedEbook(book.id);
      onBookDeleted(book.id);
      onClose();
    }
  };

  const pctDisplay =
    book.progressMode === "percent"
      ? book.percentComplete
      : book.pageCount
        ? Math.min(100, Math.round((book.currentPage / book.pageCount) * 100))
        : 0;

  const hideSheetHeader = (focusMode || kindleModeActive) && activeView === "read";
  const effectiveSplitView = splitView && !kindleModeActive;

  return (
    <div
      data-modal="true"
      role="dialog"
      aria-modal="true"
      aria-label={book.title}
      className="motion-sheet fixed inset-0 z-[70] flex h-[100dvh] flex-col overflow-hidden bg-[var(--sheet)]"
    >
      {/* Warm Tactile Stationery Sheet Top Bar */}
      {!hideSheetHeader && (
        <header
          data-testid="book-detail-header"
          className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--hairline)] bg-[var(--sheet)] px-2 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 sm:gap-3 sm:px-7 sm:pt-[max(0.75rem,env(safe-area-inset-top))] sm:pb-3"
        >
          <div className="flex shrink-0 items-center gap-2 sm:gap-3 md:min-w-0 md:flex-1 md:overflow-hidden">
            <button
              type="button"
              onClick={handleCloseSheet}
              className="lbl box-btn h-8 w-8 shrink-0 px-0 min-[380px]:w-auto min-[380px]:px-2.5 sm:h-9 sm:px-3.5"
              aria-label="Close book sheet"
            >
              <X size={13} weight="bold" />
              <span className="hidden min-[380px]:inline">Shelf</span>
            </button>

            <div className="hidden min-w-0 flex-1 md:block">
              <h2
                id="book-detail-title"
                title={book.title}
                className="serif truncate text-lg leading-none font-normal text-[var(--ink)]"
              >
                {book.title}
              </h2>
              <p
                title={book.authors.join(", ")}
                className="lbl mt-1 truncate text-[10.5px] text-[var(--muted)]"
              >
                {book.authors.join(", ")}
              </p>
            </div>
          </div>

          {/* Segmented Pill Toggle: Birthday Story / Read / Notes / Journal / Book & Progress */}
          <div
            data-testid="book-detail-tabs"
            className="flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5 sm:gap-1 sm:p-1"
          >
            {book.isBirthdayEdition && (
              <button
                type="button"
                data-testid="book-story-tab-btn"
                onClick={() => {
                  flushPendingSave();
                  setFocusMode(false);
                  setActiveView("story");
                }}
                className={`lbl flex h-8 items-center gap-1 rounded-full px-2 transition-colors sm:gap-1.5 sm:px-3.5 ${
                  activeView === "story"
                    ? "bg-[var(--terracotta,#B85D3B)] text-white"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                <Sparkle
                  size={14}
                  weight="fill"
                  className="hidden min-[440px]:inline"
                />
                <span className="sm:hidden">Story</span>
                <span className="hidden sm:inline">Birthday Story</span>
              </button>
            )}
            {!book.isPersonalJournal &&
              (!book.isBirthdayEdition ||
                Boolean(book.ebookFormat) ||
                Boolean(activeDownloadJob)) && (
              <button
                type="button"
                data-testid="book-read-tab-btn"
                aria-pressed={activeView === "read"}
                onClick={() => {
                  flushPendingSave();
                  setActiveView("read");
                }}
                className={`lbl flex h-8 items-center gap-1 rounded-full px-2 transition-colors sm:gap-1.5 sm:px-3.5 ${
                  activeView === "read"
                    ? "bg-[var(--sage)] text-white"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                <BookOpen size={14} className="hidden min-[440px]:inline" />
                Read
                {book.ebookFormat && (
                  <span
                    className={`hidden rounded-full px-1.5 py-0.5 text-[9px] uppercase sm:inline ${
                      activeView === "read"
                        ? "bg-white/20 text-white"
                        : "bg-[var(--sage-soft)] text-[var(--sage)]"
                    }`}
                  >
                    {book.ebookFormat}
                  </span>
                )}
              </button>
            )}
            {showNotesTab && (
              <button
                type="button"
                data-testid="book-notes-tab-btn"
                aria-label={`Notes (${annotations.length})`}
                onClick={() => {
                  flushPendingSave();
                  setFocusMode(false);
                  setActiveView("notes");
                }}
                className={`lbl flex h-8 items-center gap-1 rounded-full px-2 transition-colors sm:gap-1.5 sm:px-3.5 ${
                  activeView === "notes"
                    ? "bg-[var(--terracotta,#B85D3B)] text-white"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                <HighlighterCircle
                  size={14}
                  className="hidden min-[440px]:inline"
                />
                <span className="sm:hidden">Notes</span>
                <span className="hidden sm:inline">
                  Notes ({annotations.length})
                </span>
              </button>
            )}
            <button
              type="button"
              data-testid="book-journal-tab-btn"
              aria-pressed={activeView === "journal"}
              aria-label={`Journal (${Math.max(1, sortedPages.length)})`}
              onClick={() => {
                setFocusMode(false);
                setActiveView("journal");
              }}
              className={`lbl flex h-8 items-center gap-1 rounded-full px-2 transition-colors sm:gap-1.5 sm:px-3.5 ${
                activeView === "journal"
                  ? "bg-[var(--cobalt)] text-white"
                  : "text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              <Notebook size={14} className="hidden min-[440px]:inline" />
              <span className="sm:hidden">Journal</span>
              <span className="hidden sm:inline">
                Journal ({Math.max(1, sortedPages.length)})
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                flushPendingSave();
                setFocusMode(false);
                setActiveView("overview");
              }}
              aria-label={book.isPersonalJournal ? "Binding" : "Book & Progress"}
              className={`lbl flex h-8 items-center gap-1 rounded-full px-2 transition-colors sm:gap-1.5 sm:px-3.5 ${
                activeView === "overview"
                  ? "bg-[var(--ink)] text-[var(--sheet)]"
                  : "text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              <BookOpenText size={14} className="hidden min-[440px]:inline" />
              <span className="sm:hidden">
                {book.isPersonalJournal ? "Binding" : "Info"}
              </span>
              <span className="hidden sm:inline">
                {book.isPersonalJournal ? "Binding" : "Book & Progress"}
              </span>
            </button>
          </div>

          {/* Save status + offline badge + quick favorite */}
          <div className="flex shrink-0 items-center gap-2">
            {book.ebookFormat && !book.isPersonalJournal && (
              <button
                type="button"
                data-testid="book-save-offline-btn"
                disabled={savingOffline || offlineCached}
                onClick={() => void handleSaveOffline()}
                title={
                  offlineCached
                    ? "Saved in browser storage for offline reading"
                    : "Download ebook into browser storage for offline reading"
                }
                className={`lbl hidden h-8 items-center gap-1 rounded-full border px-2.5 text-[10px] transition-colors md:inline-flex ${
                  offlineCached
                    ? "border-transparent bg-[var(--sage-soft)] text-[var(--sage)]"
                    : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--rule)] hover:text-[var(--ink)]"
                }`}
              >
                {offlineCached ? (
                  <>
                    <Check size={11} weight="bold" />
                    Offline Ready
                  </>
                ) : savingOffline ? (
                  "Caching..."
                ) : (
                  "Save Offline"
                )}
              </button>
            )}
            {(activeView === "journal" || (activeView === "read" && splitView)) && (
              <span className="mono hidden text-[11px] text-[var(--muted)] sm:inline">
                {saveStatus === "saving"
                  ? "Saving..."
                  : saveStatus === "dirty"
                    ? "Unsaved"
                    : "Saved"}
              </span>
            )}
            {!book.isPersonalJournal && (
              <button
                type="button"
                onClick={() => void patchBook({ isFavorite: !book.isFavorite })}
                aria-label={
                  book.isFavorite ? "Remove from favorites" : "Add to favorites"
                }
                className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors sm:h-9 sm:w-9 ${
                  book.isFavorite
                    ? "border-transparent bg-[var(--cobalt-soft)] text-[var(--cobalt)]"
                    : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                <Star
                  size={15}
                  weight={book.isFavorite ? "fill" : "regular"}
                />
              </button>
            )}
          </div>
        </header>
      )}

      {/* Scrollable Sheet Content / Built-in iPad EPUB & PDF Reader */}
      <div
        className={
          activeView === "read"
            ? "min-h-0 flex-1 overflow-hidden"
            : "flex-1 overflow-x-hidden overflow-y-auto"
        }
      >
        {activeView === "story" && book.isBirthdayEdition ? (
          <BirthdayStoryStudio
            book={book}
            onPatchBook={async (patch) => {
              const ok = await patchBook(patch);
              if (!ok) {
                throw new Error("Could not save changes to server.");
              }
            }}
          />
        ) : activeView === "read" && !book.isPersonalJournal ? (
          <div
            className={
              effectiveSplitView
                ? "grid h-full min-h-0 grid-cols-1 lg:grid-cols-2"
                : "h-full min-h-0"
            }
          >
            <div
              className={
                effectiveSplitView
                  ? "h-full min-h-0 min-w-0 border-r border-[var(--hairline)]"
                  : "h-full min-h-0 min-w-0"
              }
            >
              {(() => {
                const hasSourcePdf = Boolean(
                  book.sourcePdfFileName && book.ebookFormat === "epub"
                );
                const resolvedViewFormat: EbookFormat | undefined =
                  viewingFormat === "pdf" && hasSourcePdf
                    ? "pdf"
                    : book.ebookFormat;
                const readerBook: Book =
                  resolvedViewFormat === "pdf" && hasSourcePdf
                    ? {
                        ...book,
                        ebookFormat: "pdf",
                        ebookFileName: book.sourcePdfFileName,
                        ebookSizeBytes: book.sourcePdfSizeBytes,
                        ebookBookmark: book.sourcePdfBookmark
                      }
                    : book;
                return (
                  <EbookReaderPane
                    book={readerBook}
                    defaultTheme={theme}
                    splitView={effectiveSplitView}
                    focusMode={focusMode}
                    timerRunning={timerState.phase === "running"}
                    onToggleSplitView={() => setSplitView((v) => !v)}
                    onToggleFocusMode={() => setFocusMode((v) => !v)}
                    onKindleModeChange={setKindleModeActive}
                    onCloseSheet={handleCloseSheet}
                    onStartTimer={() =>
                      setTimerState((prev) =>
                        prev.phase === "running"
                          ? prev
                          : {
                              phase: "running",
                              startedAtMs: Date.now(),
                              accumulatedMs:
                                prev.phase === "paused" ? prev.accumulatedMs : 0
                            }
                      )
                    }
                    onBookUpdated={onBookUpdated}
                    onProgressSync={(u) => void handleReaderProgressSync(u)}
                    onSaveQuote={handleSaveReaderQuote}
                    savedQuotes={bookQuotes}
                    annotations={
                      resolvedViewFormat
                        ? annotations.filter(
                            (a) => a.format === resolvedViewFormat
                          )
                        : annotations
                    }
                    onUpsertAnnotation={onUpsertAnnotation}
                    onUpdateAnnotation={onUpdateAnnotation}
                    onDeleteAnnotation={onDeleteAnnotation}
                    pendingJumpAnnotation={pendingJumpAnnotation}
                    onJumpAnnotationHandled={() => setPendingJumpAnnotation(null)}
                    activeDownloadJob={activeDownloadJob}
                    downloadClockNow={downloadClockNow}
                    onCancelDownloadJob={onCancelDownloadJob}
                    cancellingDownloadJob={cancellingDownloadJob}
                    hasSourcePdf={hasSourcePdf}
                    viewingFormat={resolvedViewFormat}
                    onSwitchFormat={(fmt) => setViewingFormat(fmt)}
                    pdfConversionEnabled={pdfConversionEnabled}
                    activeConversionJob={activeConversionJob}
                    onStartConversion={
                      onStartConversion
                        ? (mode) => onStartConversion(book.id, mode)
                        : undefined
                    }
                    onCancelConversion={
                      onCancelConversion
                        ? () => onCancelConversion(book.id)
                        : undefined
                    }
                  />
                );
              })()}
            </div>

            {effectiveSplitView && localPage && (
              <div
                data-testid="split-journal-pane"
                className="hidden h-full min-h-0 min-w-0 overflow-x-hidden overflow-y-auto bg-[var(--paper)]/60 p-4 sm:p-5 lg:block"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="lbl text-[var(--cobalt)]">
                    Split-View Journal · P.{localPage.pageNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      flushPendingSave();
                      setSplitView(false);
                    }}
                    className="lbl box-btn h-7 px-3 text-[10.5px]"
                  >
                    Hide Journal
                  </button>
                </div>
                <HybridJournalCanvas
                  bookTitle={book.title}
                  bookAuthors={book.authors}
                  readerName={readerName}
                  theme={theme}
                  page={localPage}
                  aiConfigured={aiConfigured}
                  onChangePage={handlePageEdit}
                />
              </div>
            )}
          </div>
        ) : activeView === "notes" && showNotesTab ? (
          <BookNotesTab
            book={book}
            annotations={annotations}
            onUpdateAnnotation={onUpdateAnnotation}
            onDeleteAnnotation={onDeleteAnnotation}
            onJumpToWord={handleJumpToAnnotationFromNotes}
            onSaveQuote={handleSaveReaderQuote}
            onSendToJournal={handleSendAnnotationToJournal}
            onOpenReader={() => setActiveView("read")}
          />
        ) : activeView === "journal" ? (
          <div className="mx-auto max-w-4xl px-4 py-6 sm:px-8">
            {/* Compact reading progress bar right above journal for non-personal books */}
            {!book.isPersonalJournal && (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--hairline)] pb-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="lbl text-[var(--cobalt)]">
                    {book.status.replace(/_/g, " ")}
                  </span>
                  <span className="mono text-xs text-[var(--muted)]">
                    {book.progressMode === "percent"
                      ? `${book.percentComplete}% (${book.format})`
                      : `p. ${book.currentPage}${book.pageCount ? ` / ${book.pageCount}` : ""} (${pctDisplay}%)`}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex overflow-hidden rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        void patchBook({ progressMode: "pages" });
                        setProgressInput(String(book.currentPage));
                      }}
                      className={`lbl rounded-full px-2.5 py-1 text-[10px] ${
                        book.progressMode === "pages"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)]"
                      }`}
                    >
                      Page
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void patchBook({ progressMode: "percent" });
                        setProgressInput(String(book.percentComplete));
                      }}
                      className={`lbl rounded-full px-2.5 py-1 text-[10px] ${
                        book.progressMode === "percent"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)]"
                      }`}
                    >
                      Kindle %
                    </button>
                  </div>

                  <input
                    type="number"
                    min={0}
                    max={book.progressMode === "percent" ? 100 : book.pageCount || 9999}
                    value={progressInput}
                    onChange={(e) => setProgressInput(e.target.value)}
                    aria-label="Reading progress value"
                    className="stationery-input mono h-8 w-20 px-2.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={savingBook}
                    onClick={() => void handleCommitProgress()}
                    className="lbl box-btn box-btn-cobalt h-8 px-3"
                  >
                    <Check size={12} weight="bold" />
                    Update
                  </button>

                  {timerState.phase === "idle" && (
                    <button
                      type="button"
                      onClick={() =>
                        setTimerState({
                          phase: "running",
                          startedAtMs: Date.now(),
                          accumulatedMs: 0
                        })
                      }
                      className="lbl box-btn h-8 px-3"
                      title="Start live reading session stopwatch"
                    >
                      <Timer size={13} />
                      Start Timer
                    </button>
                  )}

                  {timerState.phase === "running" && (
                    <div className="flex items-center gap-1.5 rounded-full border border-[var(--cobalt)]/30 bg-[var(--cobalt-soft)] px-3 py-1">
                      <span className="mono text-xs font-medium text-[var(--cobalt)]">
                        {formatClock(liveElapsedSeconds)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setTimerState({
                            phase: "paused",
                            accumulatedMs:
                              timerState.accumulatedMs +
                              Math.max(0, Date.now() - timerState.startedAtMs)
                          })
                        }
                        aria-label="Pause reading timer"
                        className="p-0.5 text-[var(--ink)] hover:text-[var(--cobalt)]"
                      >
                        <Pause size={12} weight="fill" />
                      </button>
                      <button
                        type="button"
                        onClick={handleFinishTimer}
                        className="lbl text-[10.5px] text-[var(--cobalt)] underline"
                      >
                        Finish
                      </button>
                    </div>
                  )}

                  {timerState.phase === "paused" && (
                    <div className="flex items-center gap-1.5 rounded-full border border-[var(--rule)] bg-[var(--surface)] px-3 py-1">
                      <span className="mono text-xs text-[var(--muted)]">
                        {formatClock(liveElapsedSeconds)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setTimerState({
                            phase: "running",
                            startedAtMs: Date.now(),
                            accumulatedMs: timerState.accumulatedMs
                          })
                        }
                        aria-label="Resume reading timer"
                        className="p-0.5 text-[var(--ink)] hover:text-[var(--cobalt)]"
                      >
                        <Play size={12} weight="fill" />
                      </button>
                      <button
                        type="button"
                        onClick={handleFinishTimer}
                        className="lbl text-[10.5px] text-[var(--cobalt)] underline"
                      >
                        Finish
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Inline Reading Session Summary Form */}
            {!book.isPersonalJournal && timerState.phase === "summary" && (
              <form
                onSubmit={handleLogTimedSession}
                data-testid="session-summary-form"
                className="mb-5 rounded-2xl border border-[var(--cobalt)]/25 bg-[var(--surface)] p-4 shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Stop size={13} weight="fill" className="text-[var(--cobalt)]" />
                    <span className="lbl text-[var(--cobalt)]">
                      SESSION SUMMARY · {formatClock(timerState.durationSeconds)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTimerState({ phase: "idle" })}
                    className="lbl text-[10px] text-[var(--muted)] hover:text-[var(--ink)]"
                  >
                    DISCARD
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <div>
                    <label className="lbl block text-[9.5px] text-[var(--muted)]">
                      {book.progressMode === "percent"
                        ? "NEW KINDLE %"
                        : "NEW PAGE NUMBER"}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={
                        book.progressMode === "percent"
                          ? 100
                          : book.pageCount || 9999
                      }
                      value={timerState.endValueInput}
                      onChange={(e) =>
                        setTimerState({
                          ...timerState,
                          endValueInput: e.target.value
                        })
                      }
                      className="mono mt-1 h-8 w-28 border border-[var(--hairline)] bg-[var(--sheet)] px-2 text-xs"
                    />
                  </div>

                  <div className="min-w-[180px] flex-1">
                    <label className="lbl block text-[9.5px] text-[var(--muted)]">
                      SHORT NOTE (OPTIONAL)
                    </label>
                    <input
                      value={timerState.note}
                      onChange={(e) =>
                        setTimerState({ ...timerState, note: e.target.value })
                      }
                      placeholder="Late night chapter with tea..."
                      className="mt-1 h-8 w-full border border-[var(--hairline)] bg-[var(--sheet)] px-2.5 text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={savingBook}
                    className="lbl box-btn box-btn-solid h-8 px-4"
                  >
                    LOG SESSION
                  </button>
                </div>
              </form>
            )}

            {lastSessionToast && (
              <div className="mb-4 flex items-center justify-between gap-2 border border-[var(--hairline)] bg-[var(--surface)] px-3.5 py-2 text-xs text-[var(--ink)]">
                <span className="min-w-0 [overflow-wrap:anywhere]">{lastSessionToast}</span>
                <button
                  type="button"
                  onClick={() => setLastSessionToast(null)}
                  className="lbl shrink-0 text-[9.5px] text-[var(--muted)] hover:text-[var(--ink)]"
                >
                  DISMISS
                </button>
              </div>
            )}

            {/* Multi-Page Switcher Strip */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {sortedPages.length === 0 && localPage ? (
                  <span className="lbl rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-[var(--sheet)]">
                    Page 1
                  </span>
                ) : (
                  sortedPages.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        flushPendingSave();
                        setSelectedPageId(p.id);
                      }}
                      className={`lbl rounded-full border px-3.5 py-1.5 transition-colors ${
                        p.id === localPage?.id
                          ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                          : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      P.{p.pageNumber}
                      {p.title ? ` · ${p.title.slice(0, 14)}` : ""}
                    </button>
                  ))
                )}
                <button
                  type="button"
                  onClick={() => void handleCreateNewPage()}
                  className="lbl box-btn h-7 px-2.5"
                >
                  <Plus size={11} weight="bold" />
                  NEW PAGE
                </button>
              </div>

              {sortedPages.length > 1 && localPage && !localPage.id.startsWith("draft-") && (
                <button
                  type="button"
                  onClick={() => void handleDeleteCurrentPage()}
                  className="lbl flex items-center gap-1 text-[10px] text-[var(--muted)] hover:text-[var(--danger)]"
                >
                  <Trash size={12} />
                  DELETE PAGE
                </button>
              )}
            </div>

            {/* Dual-Layer Hybrid Keyboard + Stylus Pen Canvas */}
            {localPage && (
              <HybridJournalCanvas
                bookTitle={book.title}
                bookAuthors={book.authors}
                readerName={readerName}
                theme={theme}
                page={localPage}
                aiConfigured={aiConfigured}
                onChangePage={handlePageEdit}
              />
            )}
          </div>
        ) : (
          /* Editorial Book Overview & Progress Sheet (inspired by is-she-birthday-again-) */
          <div className="mx-auto grid max-w-5xl gap-10 px-6 py-10 md:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] md:items-start">
            <div className="min-w-0 space-y-6">
              {editingDetails && editDraft ? (
                <form
                  data-testid="edit-book-details-form"
                  onSubmit={(e) => void handleSaveDetails(e)}
                  className="space-y-4 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4 sm:p-5"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--hairline)] pb-3">
                    <span className="lbl text-[var(--cobalt)]">
                      EDIT BOOK DETAILS
                    </span>
                    <button
                      type="button"
                      onClick={cancelEditingDetails}
                      className="lbl text-xs text-[var(--muted)] hover:text-[var(--ink)]"
                    >
                      Cancel
                    </button>
                  </div>

                  {editError && (
                    <div className="rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
                      {editError}
                    </div>
                  )}

                  <div>
                    <label className="lbl block text-[var(--muted)]">
                      TITLE *
                    </label>
                    <input
                      required
                      value={editDraft.title}
                      onChange={(e) =>
                        setEditDraft({ ...editDraft, title: e.target.value })
                      }
                      className="serif stationery-input mt-1 h-10 w-full px-3 text-base"
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        SUBTITLE
                      </label>
                      <input
                        value={editDraft.subtitle}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            subtitle: e.target.value
                          })
                        }
                        className="stationery-input mt-1 h-9 w-full px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        AUTHORS (COMMA SEPARATED)
                      </label>
                      <input
                        value={editDraft.authors}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            authors: e.target.value
                          })
                        }
                        className="stationery-input mt-1 h-9 w-full px-3 text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        PUBLISHED YEAR
                      </label>
                      <input
                        type="number"
                        min={1000}
                        max={2100}
                        value={editDraft.publishedYear}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            publishedYear: e.target.value
                          })
                        }
                        className="mono stationery-input mt-1 h-9 w-full px-3 text-xs"
                      />
                    </div>
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        PAGE COUNT
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        value={editDraft.pageCount}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            pageCount: e.target.value
                          })
                        }
                        className="mono stationery-input mt-1 h-9 w-full px-3 text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        ISBN
                      </label>
                      <input
                        value={editDraft.isbn}
                        onChange={(e) =>
                          setEditDraft({ ...editDraft, isbn: e.target.value })
                        }
                        className="mono stationery-input mt-1 h-9 w-full px-3 text-xs"
                      />
                    </div>
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        LANGUAGE (E.G. EN, ID, GERMAN)
                      </label>
                      <input
                        value={editDraft.language}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            language: e.target.value
                          })
                        }
                        placeholder="en"
                        className="stationery-input mt-1 h-9 w-full px-3 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="lbl block text-[var(--muted)]">
                      CATEGORIES / TAGS (COMMA SEPARATED)
                    </label>
                    <input
                      value={editDraft.categories}
                      onChange={(e) =>
                        setEditDraft({
                          ...editDraft,
                          categories: e.target.value
                        })
                      }
                      className="stationery-input mt-1 h-9 w-full px-3 text-sm"
                    />
                  </div>

                  <div>
                    <label className="lbl block text-[var(--muted)]">
                      SYNOPSIS
                    </label>
                    <textarea
                      rows={5}
                      value={editDraft.synopsis}
                      onChange={(e) =>
                        setEditDraft({ ...editDraft, synopsis: e.target.value })
                      }
                      className="serif stationery-input mt-1 w-full p-3 text-sm leading-relaxed"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={cancelEditingDetails}
                      className="lbl box-btn h-9 px-4"
                    >
                      CANCEL
                    </button>
                    <button
                      type="submit"
                      disabled={savingBook}
                      data-testid="save-book-details-btn"
                      className="lbl box-btn box-btn-solid h-9 px-5"
                    >
                      <Check size={13} weight="bold" />
                      {savingBook ? "SAVING..." : "SAVE CHANGES"}
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="lbl min-w-0 flex-1 whitespace-normal text-[var(--cobalt)] [overflow-wrap:anywhere]">
                        {book.authors.join(", ")}
                      </span>
                      <button
                        type="button"
                        data-testid="edit-book-details-btn"
                        onClick={startEditingDetails}
                        className="lbl box-btn h-8 shrink-0 px-3 text-[10.5px]"
                      >
                        <PencilSimple size={13} />
                        EDIT DETAILS
                      </button>
                    </div>
                    <h1
                      data-testid="book-overview-title"
                      className="serif mt-2 text-4xl leading-[1.03] font-normal tracking-[-0.025em] [overflow-wrap:anywhere] sm:text-6xl"
                    >
                      {book.title}
                    </h1>
                    {book.subtitle && (
                      <p className="serif mt-2 text-lg text-[var(--muted)] [overflow-wrap:anywhere]">
                        {book.subtitle}
                      </p>
                    )}
                    <p className="lbl mt-3 whitespace-normal text-[var(--muted)] [overflow-wrap:anywhere]">
                      {[
                        book.publishedYear,
                        book.pageCount ? `${book.pageCount} PAGES` : null,
                        book.isbn ? `ISBN ${book.isbn}` : null,
                        book.language
                          ? (
                              languageDisplayName(book.language) ??
                              book.language
                            ).toUpperCase()
                          : null,
                        normalizeBookGenre(book)?.toUpperCase()
                      ]
                        .filter(Boolean)
                        .join(" / ")}
                    </p>
                  </div>

                  <p className="serif text-[17px] leading-[1.6] text-[var(--ink)] [overflow-wrap:anywhere]">
                    {book.synopsis}
                  </p>
                </>
              )}

              {/* Status, Format, Rating & Dates */}
              {!book.isPersonalJournal && (
                <div className="space-y-4 border-t border-[var(--hairline)] pt-5">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        SHELF STATUS
                      </label>
                      <select
                        value={book.status}
                        onChange={(e) =>
                          void patchBook({
                            status: e.target.value as BookStatus,
                            ...(e.target.value === "finished" && !book.finishedAt
                              ? {
                                  finishedAt: new Date()
                                    .toISOString()
                                    .slice(0, 10),
                                  percentComplete: 100,
                                  currentPage: book.pageCount || book.currentPage
                                }
                              : {})
                          })
                        }
                        className="mt-1.5 h-11 w-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-sm sm:h-9"
                      >
                        <option value="reading">Reading</option>
                        <option value="finished">Finished</option>
                        <option value="want_to_read">Want to Read</option>
                        <option value="paused">Paused</option>
                      </select>
                    </div>

                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        FORMAT
                      </label>
                      <select
                        value={book.format}
                        onChange={(e) =>
                          void patchBook({
                            format: e.target.value as BookFormat,
                            progressMode:
                              e.target.value === "kindle"
                                ? ("percent" as ProgressMode)
                                : book.progressMode
                          })
                        }
                        className="mt-1.5 h-11 w-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-sm sm:h-9"
                      >
                        <option value="physical">Physical Book</option>
                        <option value="kindle">Kindle</option>
                        <option value="both">Physical + Kindle</option>
                      </select>
                    </div>
                  </div>

                  {/* Curated Genre selector */}
                  <div>
                    <label
                      htmlFor="book-detail-genre-select"
                      className="lbl block text-[var(--muted)]"
                    >
                      GENRE
                    </label>
                    <select
                      id="book-detail-genre-select"
                      data-testid="book-detail-genre-select"
                      value={normalizeBookGenre(book) || "Other"}
                      onChange={(e) =>
                        void patchBook({ genre: e.target.value as BookGenre })
                      }
                      className="mt-1.5 h-11 w-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-sm sm:h-9"
                    >
                      {BOOK_GENRES.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Rating stars */}
                  <div>
                    <span className="lbl block text-[var(--muted)]">RATING</span>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() =>
                            void patchBook({
                              rating: book.rating === n ? null : n
                            })
                          }
                          aria-label={`Rate ${n} out of 5`}
                          className="p-1 text-[var(--cobalt)]"
                        >
                          <Star
                            size={19}
                            weight={
                              book.rating && n <= book.rating
                                ? "fill"
                                : "regular"
                            }
                          />
                        </button>
                      ))}
                      {book.rating && (
                        <span className="mono ml-2 text-xs text-[var(--muted)]">
                          {book.rating} / 5
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Start / Finish Dates */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        STARTED READING
                      </label>
                      <input
                        type="date"
                        value={book.startedAt || ""}
                        onChange={(e) =>
                          void patchBook({
                            startedAt: e.target.value || null
                          })
                        }
                        className="mono mt-1.5 h-9 w-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        FINISHED READING
                      </label>
                      <input
                        type="date"
                        value={book.finishedAt || ""}
                        onChange={(e) =>
                          void patchBook({
                            finishedAt: e.target.value || null
                          })
                        }
                        className="mono mt-1.5 h-9 w-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-xs"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Collections assignment (also allows opting Personal Journal into a Collection) */}
              <div
                data-testid="book-detail-collections"
                className="border-t border-[var(--hairline)] pt-5"
              >
                <CollectionChecklist
                  collections={collections}
                  selectedIds={getBookCollectionIds(book)}
                  onToggle={(collectionId) => {
                    const current = getBookCollectionIds(book);
                    const next = current.includes(collectionId)
                      ? current.filter((id) => id !== collectionId)
                      : [...current, collectionId];
                    void patchBook({ collectionIds: next });
                  }}
                  onCreateCollection={onCreateCollection}
                />
              </div>

              {/* Spine Color Customization */}
              <div className="border-t border-[var(--hairline)] pt-5">
                <span className="lbl block text-[var(--muted)]">
                  3D SPINE BINDING COLOR
                </span>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {ARCHIVAL_SPINE_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      title={swatch.name}
                      aria-label={swatch.name}
                      onClick={() =>
                        void patchBook({ spineColor: swatch.hex })
                      }
                      className={`h-7 w-7 border ${
                        book.spineColor === swatch.hex
                          ? "border-[var(--ink)] ring-2 ring-[var(--ink)] ring-offset-1"
                          : "border-[var(--hairline)]"
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setActiveView("journal")}
                  className="lbl box-btn box-btn-cobalt h-10 px-5"
                >
                  OPEN BOOK JOURNAL
                </button>

                {!book.isPersonalJournal && (
                  confirmDelete ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDeleteBook()}
                        className="lbl h-10 border border-[var(--danger)] bg-[var(--danger)] px-4 text-white"
                      >
                        CONFIRM REMOVE
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="lbl box-btn h-10 px-3"
                      >
                        CANCEL
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="lbl h-10 border border-[var(--hairline)] px-4 text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                    >
                      REMOVE FROM SHELF
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Right Column: Cover with SVG Ink-Bleed Mask Reveal + Archival Fallback (and cover editor in edit mode) */}
            <div className="flex min-w-0 flex-col items-center gap-4">
              <div className="relative aspect-[2/3] w-full max-w-[320px] overflow-hidden border border-[var(--hairline)]">
                <BookCoverGraphic
                  book={
                    editingDetails && editDraft
                      ? {
                          ...book,
                          title: editDraft.title || book.title,
                          authors: editDraft.authors
                            ? editDraft.authors
                                .split(",")
                                .map((a) => a.trim())
                                .filter(Boolean)
                            : book.authors,
                          spineColor: editDraft.spineColor
                        }
                      : book
                  }
                />
                {editingDetails && editDraft ? (
                  editDraft.coverUrl.trim() && (
                    <img
                      key={editDraft.coverUrl.trim()}
                      src={editDraft.coverUrl.trim()}
                      alt={`Cover preview of ${editDraft.title || book.title}`}
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                      className="absolute inset-0 z-30 h-full w-full object-cover"
                    />
                  )
                ) : (
                  book.coverUrl &&
                  coverReady && (
                    <svg
                      viewBox="0 0 480 720"
                      className="absolute inset-0 z-30 h-full w-full"
                      aria-label={`Cover of ${book.title}`}
                    >
                      <defs>
                        <filter
                          id="book-ink-filter"
                          x="-160"
                          y="-160"
                          width="800"
                          height="1040"
                          filterUnits="userSpaceOnUse"
                        >
                          <feTurbulence
                            type="fractalNoise"
                            baseFrequency="0.012"
                            numOctaves="3"
                            seed="7"
                            result="noise"
                          />
                          <feDisplacementMap
                            in="SourceGraphic"
                            in2="noise"
                            scale="90"
                            xChannelSelector="R"
                            yChannelSelector="G"
                          />
                        </filter>
                        <mask
                          id="book-ink-mask"
                          maskUnits="userSpaceOnUse"
                          x="-160"
                          y="-160"
                          width="800"
                          height="1040"
                        >
                          <rect
                            x="-160"
                            y="-160"
                            width="800"
                            height="1040"
                            fill="black"
                          />
                          <g filter="url(#book-ink-filter)">
                            {INK_BLOBS.map((blob, i) => (
                              <circle
                                key={i}
                                cx={blob.cx}
                                cy={blob.cy}
                                r="0"
                                fill="white"
                                ref={(el) => {
                                  inkCircleRefs.current[i] = el;
                                }}
                              />
                            ))}
                          </g>
                        </mask>
                      </defs>
                      <image
                        href={book.coverUrl}
                        x="0"
                        y="0"
                        width="480"
                        height="720"
                        preserveAspectRatio="xMidYMid slice"
                        mask="url(#book-ink-mask)"
                      />
                    </svg>
                  )
                )}
              </div>

              {editingDetails && editDraft && (
                <div className="w-full max-w-[320px] space-y-2.5 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3.5">
                  <input
                    ref={editCoverFileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleEditCoverFile(f);
                      e.target.value = "";
                    }}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => editCoverFileRef.current?.click()}
                      className="lbl box-btn h-8 flex-1 justify-center px-3 text-[10.5px]"
                    >
                      <Camera size={13} />
                      UPLOAD COVER
                    </button>
                    {editDraft.coverUrl.trim() && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditDraft({ ...editDraft, coverUrl: "" })
                        }
                        className="lbl h-8 border border-[var(--hairline)] px-3 text-[10.5px] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                      >
                        REMOVE
                      </button>
                    )}
                  </div>
                  <div>
                    <label className="lbl block text-[10px] text-[var(--muted)]">
                      COVER IMAGE URL
                    </label>
                    <input
                      type="text"
                      value={
                        editDraft.coverUrl.startsWith("data:image/")
                          ? ""
                          : editDraft.coverUrl
                      }
                      onChange={(e) =>
                        setEditDraft({
                          ...editDraft,
                          coverUrl: e.target.value
                        })
                      }
                      placeholder={
                        editDraft.coverUrl.startsWith("data:image/")
                          ? "Uploaded image ready (paste URL to replace)"
                          : "https://..."
                      }
                      className="mono stationery-input mt-1 h-8 w-full px-2.5 text-[11px]"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
