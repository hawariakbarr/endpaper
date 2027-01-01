"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Books,
  EnvelopeSimple,
  ListBullets,
  MagnifyingGlass,
  Moon,
  Notebook,
  Plus,
  Sparkle,
  Sun,
  UserCircle,
  X
} from "@phosphor-icons/react";
import type { AuthenticatedUser } from "@/lib/auth";
import { BIRTHDAY_CONFIG } from "@/config/birthday";
import type {
  AnnotationColor,
  AnnotationStyle,
  Book,
  BookStatus,
  Collection,
  EbookAttachJobSnapshot,
  JournalPage,
  LibrarySnapshot,
  PdfConversionJobSnapshot,
  PdfConversionMode,
  PdfNormalizedRect,
  ShelfScope,
  ShelfStyle,
  ShelfTabId
} from "@/types/library";
import { normalizeShelfStyle } from "@/lib/shelf-styles";
import {
  formatContinueReadingProgress,
  selectContinueReadingBook
} from "@/lib/continue-reading";
import { prewarmEbookForOffline } from "@/lib/ebook-cache";
import {
  flushOfflineProgressQueue,
  readOfflineProgressQueue
} from "@/lib/offline-sync";
import {
  computeCategoryCounts,
  filterBooksForShelfView,
  getBookCollectionIds
} from "@/lib/categorization";
import { Bookshelf3D } from "@/components/Bookshelf3D";
import { BrandMarkIcon } from "@/components/BrandMarkIcon";
import { IndexCatalogView } from "@/components/IndexCatalogView";
import { BookDetailSheet } from "@/components/BookDetailSheet";
import { AddBookModal } from "@/components/AddBookModal";
import { AutoCategorizeModal } from "@/components/AutoCategorizeModal";
import { CommonplaceModal } from "@/components/CommonplaceModal";
import { DownloadTray } from "@/components/DownloadTray";
import { QuickJumpModal } from "@/components/QuickJumpModal";
import { BirthdayLetterModal } from "@/components/BirthdayLetterModal";
import { ReadingWrapUpModal } from "@/components/ReadingWrapUpModal";
import { AccountModal } from "@/components/AccountModal";
import {
  isTerminalAttachStatus,
  startBatchDownloadsPoll
} from "@/lib/ebook-attach-poll";
import { deleteCachedEbook } from "@/lib/ebook-cache";

interface LibraryAppProps {
  initialSnapshot: LibrarySnapshot;
  currentUser?: AuthenticatedUser | null;
}

const DISMISSED_JOBS_STORAGE_PREFIX = "endpaper:dismissed-download-jobs:";
const MAX_STORED_DISMISSED_JOBS = 100;

function dismissedJobsStorageKey(userId?: string): string {
  return `${DISMISSED_JOBS_STORAGE_PREFIX}${userId || "default"}`;
}

function loadDismissedJobIds(userId?: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(dismissedJobsStorageKey(userId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((v): v is string => typeof v === "string" && v.length > 0)
    );
  } catch {
    return new Set();
  }
}

function saveDismissedJobIds(ids: Set<string>, userId?: string): void {
  if (typeof window === "undefined") return;
  try {
    const trimmed = Array.from(ids).slice(-MAX_STORED_DISMISSED_JOBS);
    window.localStorage.setItem(
      dismissedJobsStorageKey(userId),
      JSON.stringify(trimmed)
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function LibraryApp({ initialSnapshot, currentUser }: LibraryAppProps) {
  const router = useRouter();
  const [activeUser, setActiveUser] = useState<AuthenticatedUser | null>(
    currentUser ?? null
  );
  useEffect(() => {
    setActiveUser(currentUser ?? null);
  }, [currentUser]);
  const isOwner = Boolean(activeUser?.isOwner);
  const [snapshot, setSnapshot] = useState<LibrarySnapshot>(initialSnapshot);
  const [viewMode, setViewMode] = useState<"shelf" | "index">("shelf");
  const [shelfScope, setShelfScope] = useState<ShelfScope>({ kind: "all" });
  const [activeTab, setActiveTab] = useState<ShelfTabId>("all");
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [jumpTargetBookId, setJumpTargetBookId] = useState<string | null>(null);

  const [openBookState, setOpenBookState] = useState<{
    bookId: string;
    pageId?: string;
    initialView?: "story" | "read" | "notes" | "journal" | "overview";
  } | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showAutoCategorize, setShowAutoCategorize] = useState(false);
  const [showCommonplace, setShowCommonplace] = useState(false);
  const [continuePillDismissed, setContinuePillDismissed] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [offlineSyncNotice, setOfflineSyncNotice] = useState<string | null>(
    null
  );
  const [showQuickJump, setShowQuickJump] = useState(false);
  const [showReadingWrapUp, setShowReadingWrapUp] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const lastAuthCheckAtRef = useRef<number>(0);
  const [showBirthdayLetter, setShowBirthdayLetter] = useState(
    isOwner && !initialSnapshot.settings.birthdayLetterSeen
  );
  const [downloadJobs, setDownloadJobs] = useState<EbookAttachJobSnapshot[]>(
    []
  );
  const [conversionJobs, setConversionJobs] = useState<
    PdfConversionJobSnapshot[]
  >([]);
  const appliedCompletedConversionIdsRef = useRef<Set<string>>(new Set());
  const downloadJobsRef = useRef<EbookAttachJobSnapshot[]>([]);
  downloadJobsRef.current = downloadJobs;
  const [attachClockNow, setAttachClockNow] = useState(() => Date.now());
  const [cancellingJobIds, setCancellingJobIds] = useState<Set<string>>(
    () => new Set()
  );
  const [retryingJobIds, setRetryingJobIds] = useState<Set<string>>(
    () => new Set()
  );
  const dismissedJobIdsRef = useRef<Set<string>>(new Set());
  const appliedCompletedJobIdsRef = useRef<Set<string>>(new Set());
  const localAddedAtRef = useRef<Map<string, number>>(new Map());
  const knownBookIdsRef = useRef<Set<string>>(
    new Set(initialSnapshot.books.map((b) => b.id))
  );
  knownBookIdsRef.current = new Set(snapshot.books.map((b) => b.id));

  useEffect(() => {
    if (!activeUser) return;
    let cancelled = false;

    const verifySession = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastAuthCheckAtRef.current < 5 * 60 * 1000) return;
      lastAuthCheckAtRef.current = now;
      try {
        const res = await fetch("/api/auth", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { authenticated?: boolean };
        if (!cancelled && data.authenticated === false) {
          setSessionExpired(true);
        }
      } catch {
        // Ignore transient offline errors
      }
    };

    void verifySession(true);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void verifySession(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const res = await originalFetch(input, init);
      if (res.status === 401) {
        const rawUrl =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (
          rawUrl.startsWith("/api/") &&
          !rawUrl.startsWith("/api/auth")
        ) {
          setSessionExpired(true);
        }
      }
      return res;
    };

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.fetch = originalFetch;
    };
  }, [activeUser?.id]);

  const hasActiveDownloadJobs = useMemo(
    () => downloadJobs.some((job) => !isTerminalAttachStatus(job.status)),
    [downloadJobs]
  );

  const applyPolledJobs = useCallback((incoming: EbookAttachJobSnapshot[]) => {
    const now = Date.now();
    const filtered = incoming.filter(
      (job) =>
        knownBookIdsRef.current.has(job.bookId) &&
        !dismissedJobIdsRef.current.has(job.id)
    );

    // Immediately merge newly completed books into snapshot.books once per job
    const newlyCompletedBooks = new Map<string, Book>();
    for (const job of filtered) {
      if (
        job.status === "completed" &&
        job.book &&
        !appliedCompletedJobIdsRef.current.has(job.id)
      ) {
        appliedCompletedJobIdsRef.current.add(job.id);
        newlyCompletedBooks.set(job.book.id, job.book);
      }
    }
    if (newlyCompletedBooks.size > 0) {
      setSnapshot((prev) => {
        const nextBooks = prev.books.map((existing) => {
          const updated = newlyCompletedBooks.get(existing.id);
          if (!updated) return existing;
          if (!existing.ebookFormat || updated.updatedAt >= existing.updatedAt) {
            return updated;
          }
          return existing;
        });
        for (const [bookId, updated] of newlyCompletedBooks.entries()) {
          if (!prev.books.some((b) => b.id === bookId)) {
            nextBooks.push(updated);
          }
        }
        return { ...prev, books: nextBooks };
      });
    }

    setDownloadJobs((prev) => {
      const seen = new Set(filtered.map((j) => j.id));
      const merged = [...filtered];
      // Preserve recently backgrounded non-terminal jobs if a poll was already in flight
      for (const existing of prev) {
        if (seen.has(existing.id) || dismissedJobIdsRef.current.has(existing.id)) {
          continue;
        }
        const addedAt = localAddedAtRef.current.get(existing.id) ?? 0;
        if (!isTerminalAttachStatus(existing.status) && now - addedAt < 3000) {
          merged.push(existing);
        }
      }
      merged.sort((a, b) => b.createdAt - a.createdAt);
      return merged;
    });
  }, []);

  // Tick live countdown display while any background download job is active
  useEffect(() => {
    if (!hasActiveDownloadJobs) return;
    const tickTimer = window.setInterval(() => {
      setAttachClockNow(Date.now());
    }, 1000);
    return () => window.clearInterval(tickTimer);
  }, [hasActiveDownloadJobs]);

  const refreshConversionJobs = useCallback(async () => {
    if (!snapshot.pdfConversionEnabled) return;
    try {
      const res = await fetch("/api/books/conversions", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json().catch(() => ({}))) as {
        jobs?: PdfConversionJobSnapshot[];
      };
      if (!Array.isArray(data.jobs)) return;
      const completedBooks = new Map<string, Book>();
      for (const job of data.jobs) {
        if (
          job.status === "completed" &&
          job.book &&
          !appliedCompletedConversionIdsRef.current.has(job.id)
        ) {
          appliedCompletedConversionIdsRef.current.add(job.id);
          completedBooks.set(job.book.id, job.book);
        }
      }
      if (completedBooks.size > 0) {
        setSnapshot((prev) => ({
          ...prev,
          books: prev.books.map((b) => completedBooks.get(b.id) ?? b)
        }));
      }
      setConversionJobs(data.jobs);
    } catch {
      // ignore transient poll errors
    }
  }, [snapshot.pdfConversionEnabled]);

  const hasActiveConversionJobs = useMemo(
    () =>
      conversionJobs.some(
        (j) =>
          j.status !== "completed" &&
          j.status !== "failed" &&
          j.status !== "canceled"
      ),
    [conversionJobs]
  );

  useEffect(() => {
    if (!snapshot.pdfConversionEnabled) return;
    void refreshConversionJobs();
  }, [snapshot.pdfConversionEnabled, refreshConversionJobs]);

  const completedPdfDownloadsCount = useMemo(
    () =>
      downloadJobs.filter(
        (j) => j.status === "completed" && j.book?.ebookFormat === "pdf"
      ).length,
    [downloadJobs]
  );

  useEffect(() => {
    if (!snapshot.pdfConversionEnabled || completedPdfDownloadsCount === 0) {
      return;
    }
    void refreshConversionJobs();
  }, [
    snapshot.pdfConversionEnabled,
    completedPdfDownloadsCount,
    refreshConversionJobs
  ]);

  useEffect(() => {
    if (!hasActiveConversionJobs) return;
    const timer = window.setInterval(() => {
      void refreshConversionJobs();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [hasActiveConversionJobs, refreshConversionJobs]);

  const handleStartConversion = useCallback(
    async (bookId: string, mode: PdfConversionMode) => {
      try {
        const res = await fetch(
          `/api/books/${encodeURIComponent(bookId)}/ebook/convert`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode })
          }
        );
        const data = (await res.json().catch(() => ({}))) as {
          job?: PdfConversionJobSnapshot;
        };
        const createdJob = data.job;
        if (createdJob) {
          setConversionJobs((prev) => [
            createdJob,
            ...prev.filter((j) => j.bookId !== bookId)
          ]);
        }
      } catch {
        // ignore network error
      }
    },
    []
  );

  const handleCancelConversion = useCallback(async (bookId: string) => {
    try {
      const res = await fetch(
        `/api/books/${encodeURIComponent(bookId)}/ebook/convert`,
        { method: "DELETE" }
      );
      const data = (await res.json().catch(() => ({}))) as {
        job?: PdfConversionJobSnapshot | null;
      };
      const canceledJob = data.job;
      if (canceledJob) {
        setConversionJobs((prev) => [
          canceledJob,
          ...prev.filter((j) => j.bookId !== bookId)
        ]);
      }
    } catch {
      // ignore network error
    }
  }, []);

  // Rehydrate active and unexpired terminal Ebook Downloads on initial mount
  useEffect(() => {
    for (const id of loadDismissedJobIds(activeUser?.id)) {
      dismissedJobIdsRef.current.add(id);
    }
    let cancelled = false;
    const rehydrate = async () => {
      try {
        const res = await fetch("/api/books/downloads", { cache: "no-store" });
        if (cancelled || !res.ok) return;
        const data = (await res.json().catch(() => ({}))) as {
          jobs?: EbookAttachJobSnapshot[];
        };
        if (cancelled || !Array.isArray(data.jobs)) return;
        applyPolledJobs(data.jobs);
      } catch {
        // Ignore transient initial rehydration error
      }
    };
    void rehydrate();
    return () => {
      cancelled = true;
    };
  }, [activeUser?.id, applyPolledJobs]);

  // Adaptive batch polling (500ms downloading/saving, 1500ms queued/countdown)
  useEffect(() => {
    if (!hasActiveDownloadJobs) return;
    const stop = startBatchDownloadsPoll(
      {
        onJobs: (jobs) => {
          applyPolledJobs(jobs);
        }
      },
      {
        immediate: false,
        initialJobs: downloadJobsRef.current
      }
    );
    return () => stop();
  }, [hasActiveDownloadJobs, applyPolledJobs]);

  const persistDismissedJobs = useCallback(
    (jobIds: string[], options?: { clearAllOnServer?: boolean }) => {
      const uniqueIds = Array.from(new Set(jobIds.filter(Boolean)));
      if (uniqueIds.length === 0 && !options?.clearAllOnServer) return;

      for (const id of uniqueIds) {
        dismissedJobIdsRef.current.add(id);
      }
      saveDismissedJobIds(dismissedJobIdsRef.current, activeUser?.id);

      if (uniqueIds.length > 0) {
        const dropSet = new Set(uniqueIds);
        setDownloadJobs((prev) => prev.filter((j) => !dropSet.has(j.id)));
      }

      if (options?.clearAllOnServer) {
        void fetch("/api/books/downloads", {
          method: "DELETE",
          keepalive: true,
          cache: "no-store"
        }).catch(() => {});
      } else if (uniqueIds.length === 1) {
        void fetch(
          `/api/books/downloads?jobId=${encodeURIComponent(uniqueIds[0])}`,
          {
            method: "DELETE",
            keepalive: true,
            cache: "no-store"
          }
        ).catch(() => {});
      } else if (uniqueIds.length > 1) {
        void fetch("/api/books/downloads", {
          method: "DELETE",
          keepalive: true,
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobIds: uniqueIds })
        }).catch(() => {});
      }
    },
    [activeUser?.id]
  );

  const handleForegroundAttachStarted = useCallback((jobId: string) => {
    dismissedJobIdsRef.current.add(jobId);
    setDownloadJobs((prev) => prev.filter((j) => j.id !== jobId));
  }, []);

  const handleForegroundAttachFinished = useCallback(
    (jobId: string) => {
      persistDismissedJobs([jobId]);
    },
    [persistDismissedJobs]
  );

  const handleContinueAttachInBackground = useCallback(
    (job: EbookAttachJobSnapshot, bookTitle: string) => {
      dismissedJobIdsRef.current.delete(job.id);
      saveDismissedJobIds(dismissedJobIdsRef.current, activeUser?.id);
      localAddedAtRef.current.set(job.id, Date.now());
      setAttachClockNow(Date.now());
      const normalized: EbookAttachJobSnapshot = {
        ...job,
        bookTitle: job.bookTitle || bookTitle
      };
      setDownloadJobs((prev) => {
        const next = [normalized, ...prev.filter((j) => j.id !== job.id)];
        next.sort((a, b) => b.createdAt - a.createdAt);
        return next;
      });
    },
    [activeUser?.id]
  );

  const handleCancelDownloadJob = useCallback(
    async (job: EbookAttachJobSnapshot) => {
      setCancellingJobIds((prev) => {
        const next = new Set(prev);
        next.add(job.id);
        return next;
      });
      try {
        const res = await fetch(
          `/api/books/${encodeURIComponent(job.bookId)}/ebook?jobId=${encodeURIComponent(job.id)}`,
          { method: "DELETE", cache: "no-store" }
        );
        const data = (await res.json().catch(() => ({}))) as {
          job?: EbookAttachJobSnapshot;
        };
        if (res.ok && data.job) {
          const cancelledJob = data.job;
          setDownloadJobs((prev) =>
            prev.map((j) => (j.id === cancelledJob.id ? cancelledJob : j))
          );
        }
      } finally {
        setCancellingJobIds((prev) => {
          const next = new Set(prev);
          next.delete(job.id);
          return next;
        });
      }
    },
    []
  );

  const handleRetryDownloadJob = useCallback(
    async (job: EbookAttachJobSnapshot) => {
      setRetryingJobIds((prev) => {
        const next = new Set(prev);
        next.add(job.id);
        return next;
      });
      try {
        const res = await fetch(
          `/api/books/${encodeURIComponent(job.bookId)}/ebook`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ retryJobId: job.id })
          }
        );
        const data = (await res.json().catch(() => ({}))) as {
          job?: EbookAttachJobSnapshot;
          error?: string;
        };
        if (res.ok && data.job) {
          const retriedJob = data.job;
          dismissedJobIdsRef.current.add(job.id);
          dismissedJobIdsRef.current.delete(retriedJob.id);
          saveDismissedJobIds(dismissedJobIdsRef.current, activeUser?.id);
          localAddedAtRef.current.set(retriedJob.id, Date.now());
          setAttachClockNow(Date.now());
          setDownloadJobs((prev) => {
            const next = [
              retriedJob,
              ...prev.filter((j) => j.id !== job.id && j.id !== retriedJob.id)
            ];
            next.sort((a, b) => b.createdAt - a.createdAt);
            return next;
          });
        } else if (data.error) {
          setDownloadJobs((prev) =>
            prev.map((j) =>
              j.id === job.id ? { ...j, error: data.error, message: data.error! } : j
            )
          );
        }
      } finally {
        setRetryingJobIds((prev) => {
          const next = new Set(prev);
          next.delete(job.id);
          return next;
        });
      }
    },
    [activeUser?.id]
  );

  const handleDismissDownloadJob = useCallback(
    (jobId: string) => {
      persistDismissedJobs([jobId]);
    },
    [persistDismissedJobs]
  );

  const handleClearFinishedDownloadJobs = useCallback(() => {
    const finishedIds = downloadJobsRef.current
      .filter((j) => isTerminalAttachStatus(j.status))
      .map((j) => j.id);
    persistDismissedJobs(finishedIds, { clearAllOnServer: true });
  }, [persistDismissedJobs]);

  const handleOpenDownloadedBook = useCallback(
    (bookId: string, jobId: string) => {
      persistDismissedJobs([jobId]);
      setOpenBookState({ bookId, initialView: "read" });
    },
    [persistDismissedJobs]
  );

  // Auto-dismiss finished download notices when that book is opened from anywhere
  useEffect(() => {
    const openedBookId = openBookState?.bookId;
    if (!openedBookId) return;
    const finishedIds = downloadJobsRef.current
      .filter(
        (j) => j.bookId === openedBookId && isTerminalAttachStatus(j.status)
      )
      .map((j) => j.id);
    if (finishedIds.length > 0) {
      persistDismissedJobs(finishedIds);
    }
  }, [openBookState?.bookId, persistDismissedJobs]);

  // Sync theme attribute onto <html> and update mobile browser status bar theme-color
  useEffect(() => {
    const theme = snapshot.settings.theme;
    document.documentElement.dataset.theme = theme;
    const color = theme === "night" ? "#1A1715" : "#EFECE5";
    let meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"][data-dynamic-theme="true"]'
    );
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.dataset.dynamicTheme = "true";
      document.head.appendChild(meta);
    }
    meta.content = color;
  }, [snapshot.settings.theme]);

  // Global Cmd/Ctrl+K quick search shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowQuickJump((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const refreshSnapshot = useCallback(async () => {
    const res = await fetch("/api/library", { cache: "no-store" });
    if (res.ok) {
      const next = (await res.json()) as LibrarySnapshot;
      setSnapshot(next);
    }
  }, []);

  const handleSelectScope = useCallback((nextScope: ShelfScope) => {
    setShelfScope(nextScope);
    // Reset status tab to All when switching Collection/Genre so users never hit accidental empty shelves
    setActiveTab("all");
  }, []);

  const shelfView = useMemo(
    () => filterBooksForShelfView(snapshot.books, shelfScope, activeTab),
    [snapshot.books, shelfScope, activeTab]
  );

  const tabCounts = shelfView.tabCounts;
  const filteredBooksForShelf = shelfView.books;

  const shelfFacets = useMemo(
    () => computeCategoryCounts(snapshot.books, snapshot.collections),
    [snapshot.books, snapshot.collections]
  );
  const { collectionCounts, genreCounts } = shelfFacets;

  const continueReadingBook = useMemo(
    () =>
      selectContinueReadingBook(snapshot.books, snapshot.readingSessions),
    [snapshot.books, snapshot.readingSessions]
  );

  // Register PWA Service Worker and flush queued offline reading progress on reconnect
  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!navigator.onLine);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Ignore SW registration failures in private/restricted browsers
      });
    }

    const syncQueued = async () => {
      if (!navigator.onLine || readOfflineProgressQueue().length === 0) return;
      const result = await flushOfflineProgressQueue();
      if (result.syncedCount > 0) {
        if (result.updatedBooks.length > 0) {
          const updatedMap = new Map(result.updatedBooks.map((b) => [b.id, b]));
          setSnapshot((prev) => ({
            ...prev,
            books: prev.books.map((b) => updatedMap.get(b.id) ?? b)
          }));
        }
        setOfflineSyncNotice(
          `Synced ${result.syncedCount} offline reading ${result.syncedCount === 1 ? "update" : "updates"}`
        );
        window.setTimeout(() => setOfflineSyncNotice(null), 4000);
      }
    };

    void syncQueued();

    const onOnline = () => {
      setIsOffline(false);
      void syncQueued();
    };
    const onOffline = () => setIsOffline(true);

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Quietly pre-warm the active Continue Reading ebook (< 8 MB) into IndexedDB while idle
  useEffect(() => {
    if (typeof window === "undefined" || isOffline) return;
    const book = continueReadingBook;
    if (!book || !book.ebookFormat) return;
    if (book.ebookSizeBytes && book.ebookSizeBytes > 8 * 1024 * 1024) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void prewarmEbookForOffline({
        bookId: book.id,
        format: book.ebookFormat!,
        fileName: book.ebookFileName,
        sizeBytes: book.ebookSizeBytes,
        signal: controller.signal
      }).catch(() => {
        // Best-effort idle pre-warm
      });
    }, 2500);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    continueReadingBook?.id,
    continueReadingBook?.ebookFormat,
    continueReadingBook?.ebookFileName,
    continueReadingBook?.ebookSizeBytes,
    isOffline
  ]);

  const handleCreateCollection = useCallback(
    async (input: { name: string; color?: string }): Promise<Collection> => {
      const res = await fetch("/api/collections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.collection) {
        throw new Error(
          (data as { error?: string }).error || "Could not create collection."
        );
      }
      const created = data.collection as Collection;
      setSnapshot((prev) => ({
        ...prev,
        collections: [...prev.collections, created]
      }));
      return created;
    },
    []
  );

  const handleUpdateCollection = useCallback(
    async (
      id: string,
      patch: {
        name?: string;
        color?: string;
        description?: string | null;
        bookIds?: string[];
      }
    ) => {
      const res = await fetch(`/api/collections/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.collection) {
        throw new Error(
          (data as { error?: string }).error || "Could not update collection."
        );
      }
      const updated = data.collection as Collection;
      const updatedBookIds = Array.isArray(data.updatedBookIds)
        ? new Set(data.updatedBookIds as string[])
        : null;

      setSnapshot((prev) => ({
        ...prev,
        collections: prev.collections.map((c) => (c.id === id ? updated : c)),
        books:
          patch.bookIds !== undefined && updatedBookIds
            ? prev.books.map((b) => {
                const cur = getBookCollectionIds(b);
                const has = cur.includes(id);
                const wants = updatedBookIds.has(b.id);
                if (has === wants) return b;
                return {
                  ...b,
                  collectionIds: wants
                    ? [...cur, id]
                    : cur.filter((cid) => cid !== id)
                };
              })
            : prev.books
      }));
    },
    []
  );

  const handleDeleteCollection = useCallback(async (id: string) => {
    const res = await fetch(`/api/collections/${encodeURIComponent(id)}`, {
      method: "DELETE"
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(
        (data as { error?: string }).error || "Could not delete collection."
      );
    }
    setSnapshot((prev) => ({
      ...prev,
      collections: prev.collections.filter((c) => c.id !== id),
      books: prev.books.map((b) => {
        const cur = getBookCollectionIds(b);
        return cur.includes(id)
          ? { ...b, collectionIds: cur.filter((cid) => cid !== id) }
          : b;
      })
    }));
    setShelfScope((prev) =>
      prev.kind === "collection" && prev.collectionId === id
        ? { kind: "all" }
        : prev
    );
  }, []);

  const activeBook = useMemo(
    () =>
      openBookState
        ? snapshot.books.find((b) => b.id === openBookState.bookId) || null
        : null,
    [snapshot.books, openBookState]
  );

  const activeBookPages = useMemo(
    () =>
      activeBook
        ? snapshot.journalPages.filter((p) => p.bookId === activeBook.id)
        : [],
    [snapshot.journalPages, activeBook]
  );

  const activeBookAnnotations = useMemo(
    () =>
      activeBook
        ? (snapshot.readerAnnotations || []).filter(
            (a) => a.bookId === activeBook.id
          )
        : [],
    [snapshot.readerAnnotations, activeBook]
  );

  const activeBookDownloadJob = useMemo(() => {
    if (!activeBook) return null;
    return (
      downloadJobs.find(
        (job) =>
          job.bookId === activeBook.id && !isTerminalAttachStatus(job.status)
      ) ?? null
    );
  }, [activeBook, downloadJobs]);

  const handleUpsertAnnotation = useCallback(
    async (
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
    ) => {
      const res = await fetch(
        `/api/books/${encodeURIComponent(bookId)}/annotations`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input)
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.annotation) {
        throw new Error(
          (data as { error?: string }).error || "Could not save highlight."
        );
      }
      const saved = data.annotation;
      setSnapshot((prev) => {
        const list = prev.readerAnnotations || [];
        const exists = list.some((a) => a.id === saved.id);
        return {
          ...prev,
          readerAnnotations: exists
            ? list.map((a) => (a.id === saved.id ? saved : a))
            : [...list, saved]
        };
      });
      return saved;
    },
    []
  );

  const handleUpdateAnnotation = useCallback(
    async (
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
    ) => {
      const res = await fetch(
        `/api/books/${encodeURIComponent(bookId)}/annotations/${encodeURIComponent(annotationId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch)
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.annotation) {
        throw new Error(
          (data as { error?: string }).error || "Could not update highlight."
        );
      }
      const saved = data.annotation;
      setSnapshot((prev) => ({
        ...prev,
        readerAnnotations: (prev.readerAnnotations || []).map((a) =>
          a.id === saved.id ? saved : a
        )
      }));
      return saved;
    },
    []
  );

  const handleDeleteAnnotation = useCallback(
    async (bookId: string, annotationId: string) => {
      const res = await fetch(
        `/api/books/${encodeURIComponent(bookId)}/annotations/${encodeURIComponent(annotationId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        throw new Error("Could not delete highlight.");
      }
      setSnapshot((prev) => ({
        ...prev,
        readerAnnotations: (prev.readerAnnotations || []).filter(
          (a) => a.id !== annotationId
        )
      }));
    },
    []
  );

  const personalJournalBook = useMemo(
    () => snapshot.books.find((b) => b.isPersonalJournal) || null,
    [snapshot.books]
  );

  const handleToggleTheme = async () => {
    const nextTheme = snapshot.settings.theme === "paper" ? "night" : "paper";
    setSnapshot((prev) => ({
      ...prev,
      settings: { ...prev.settings, theme: nextTheme }
    }));
    await fetch("/api/library", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme: nextTheme }),
      keepalive: true
    });
  };

  const activeShelfStyle = normalizeShelfStyle(snapshot.settings.shelfStyle);

  const handleSelectShelfStyle = async (nextStyle: ShelfStyle) => {
    const normalized = normalizeShelfStyle(nextStyle);
    const previousStyle = normalizeShelfStyle(snapshot.settings.shelfStyle);
    if (normalized === previousStyle) return;
    if (normalized === "carousel" && typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    setSnapshot((prev) => ({
      ...prev,
      settings: { ...prev.settings, shelfStyle: normalized }
    }));
    try {
      const res = await fetch("/api/library", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shelfStyle: normalized }),
        keepalive: true
      });
      if (!res.ok) {
        setSnapshot((prev) => ({
          ...prev,
          settings: { ...prev.settings, shelfStyle: previousStyle }
        }));
      }
    } catch {
      setSnapshot((prev) => ({
        ...prev,
        settings: { ...prev.settings, shelfStyle: previousStyle }
      }));
    }
  };

  const handleCloseBirthdayLetter = async () => {
    setShowBirthdayLetter(false);
    if (!snapshot.settings.birthdayLetterSeen) {
      setSnapshot((prev) => ({
        ...prev,
        settings: { ...prev.settings, birthdayLetterSeen: true }
      }));
      await fetch("/api/library", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ birthdayLetterSeen: true }),
        keepalive: true
      });
    }
  };

  const handleUpdateGoal = async (yearlyGoal: number) => {
    setSnapshot((prev) => ({
      ...prev,
      settings: { ...prev.settings, yearlyGoal }
    }));
    await fetch("/api/library", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ yearlyGoal }),
      keepalive: true
    });
  };

  const handleUpdateOpdsUrl = async (opdsUrl: string) => {
    const clean = opdsUrl.trim() || undefined;
    const previousOpdsUrl = snapshot.settings.opdsUrl;
    setSnapshot((prev) => ({
      ...prev,
      settings: { ...prev.settings, opdsUrl: clean }
    }));
    try {
      const res = await fetch("/api/library", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opdsUrl: opdsUrl.trim() })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setSnapshot((prev) => ({
          ...prev,
          settings: { ...prev.settings, opdsUrl: previousOpdsUrl }
        }));
        throw new Error(
          (data as { error?: string }).error || "Could not save OPDS URL."
        );
      }
      const data = (await res.json().catch(() => ({}))) as {
        settings?: LibrarySnapshot["settings"];
      };
      if (data.settings) {
        setSnapshot((prev) => ({ ...prev, settings: data.settings! }));
      }
    } catch (err) {
      setSnapshot((prev) => ({
        ...prev,
        settings: { ...prev.settings, opdsUrl: previousOpdsUrl }
      }));
      throw err;
    }
  };

  const handleJumpToShelfBook = (book: Book) => {
    setViewMode("shelf");
    setShelfScope({ kind: "all" });
    setActiveTab("all");
    setSwitcherOpen(false);
    setJumpTargetBookId(book.id);
  };

  const handleBulkBooksAction = async (
    bookIds: string[],
    action:
      | { kind: "set_status"; status: BookStatus }
      | { kind: "add_collection"; collectionId: string }
      | { kind: "delete" }
  ): Promise<{
    updatedCount: number;
    deletedCount: number;
    skippedProtected: number;
  }> => {
    const res = await fetch("/api/books/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookIds, action })
    });
    const data = (await res.json().catch(() => ({}))) as {
      updatedBooks?: Book[];
      deletedIds?: string[];
      skippedProtected?: number;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || "Bulk action failed.");
    }
    const updatedMap = new Map(
      (data.updatedBooks || []).map((b) => [b.id, b])
    );
    const deletedSet = new Set(data.deletedIds || []);
    for (const id of deletedSet) {
      void deleteCachedEbook(id);
    }
    setSnapshot((prev) => ({
      ...prev,
      books: prev.books
        .filter((b) => !deletedSet.has(b.id))
        .map((b) => updatedMap.get(b.id) ?? b),
      journalPages:
        deletedSet.size > 0
          ? prev.journalPages.filter((p) => !deletedSet.has(p.bookId))
          : prev.journalPages,
      readingSessions:
        deletedSet.size > 0
          ? prev.readingSessions.filter((s) => !deletedSet.has(s.bookId))
          : prev.readingSessions
    }));
    return {
      updatedCount: updatedMap.size,
      deletedCount: deletedSet.size,
      skippedProtected: data.skippedProtected || 0
    };
  };

  const modalOpen =
    Boolean(activeBook) ||
    showAddModal ||
    showAutoCategorize ||
    showCommonplace ||
    showQuickJump ||
    showReadingWrapUp ||
    showAccountModal ||
    showBirthdayLetter ||
    switcherOpen;

  // Prevent double scrollbars and background scroll bleed while any modal/sheet is open
  useEffect(() => {
    if (!modalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [modalOpen]);

  const isLockedCarouselViewport =
    viewMode === "shelf" && activeShelfStyle === "carousel";

  useEffect(() => {
    if (isLockedCarouselViewport && typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [isLockedCarouselViewport]);

  return (
    <div
      className={
        isLockedCarouselViewport
          ? "relative h-[100dvh] w-full overflow-hidden bg-[var(--paper)]"
          : "relative min-h-[100dvh] w-full overflow-x-clip bg-[var(--paper)]"
      }
    >
      {/* Editorial Top Bar */}
      <header className="topbar" data-testid="app-topbar">
        <div className="topbar-left hidden md:flex">
          <button
            type="button"
            onClick={() =>
              setViewMode((v) => (v === "shelf" ? "index" : "shelf"))
            }
            className="lbl box-btn"
            aria-label={
              viewMode === "shelf"
                ? "Switch to catalog index view"
                : "Return to 3D bookshelf"
            }
          >
            {viewMode === "shelf" ? (
              <>
                <ListBullets size={14} />
                <span className="hidden sm:inline">Index</span>
              </>
            ) : (
              <>
                <Books size={14} />
                <span className="hidden sm:inline">3D Shelf</span>
              </>
            )}
          </button>

          {personalJournalBook && (
            <button
              type="button"
              onClick={() =>
                setOpenBookState({ bookId: personalJournalBook.id })
              }
              className="lbl box-btn hidden md:inline-flex"
              title="Open your Personal Journal"
            >
              <Notebook size={14} />
              Journal
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowReadingWrapUp(true)}
            className="lbl box-btn box-btn-cobalt hidden lg:inline-flex"
            aria-label="Open reading wrap-up"
            title="Reading Wrap-Up, Story Deck & Yearly Goal"
          >
            <Sparkle size={14} weight="fill" />
            Wrap-Up
          </button>
        </div>

        <div className="topbar-center min-w-0">
          <button
            type="button"
            className="brand-mark"
            onClick={() => {
              setViewMode("shelf");
              setShelfScope({ kind: "all" });
              setActiveTab("all");
              setSwitcherOpen(false);
            }}
          >
            <BrandMarkIcon className="brand-logo" />
            <span className="brand-text">
              <span className="brand-title">{BIRTHDAY_CONFIG.libraryTitle}</span>
              <span className="brand-sub">{BIRTHDAY_CONFIG.librarySublabel}</span>
            </span>
          </button>
        </div>

        <div className="topbar-right">
          <button
            type="button"
            onClick={() => setShowQuickJump(true)}
            className="lbl box-btn h-9 w-9 px-0 md:w-auto md:px-3.5"
            aria-label="Quick search library and journal notes"
            title="Search (Ctrl/Cmd + K)"
          >
            <MagnifyingGlass size={15} />
            <span className="hidden md:inline">Search</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="lbl box-btn box-btn-solid hidden md:inline-flex"
            aria-label="Add book"
          >
            <Plus size={14} weight="bold" />
            <span className="hidden sm:inline">Add Book</span>
          </button>

          <button
            type="button"
            onClick={() => void handleToggleTheme()}
            className="lbl box-btn h-9 w-9 px-0"
            aria-label={
              snapshot.settings.theme === "paper"
                ? "Switch to Night Paper theme"
                : "Switch to Archival Paper theme"
            }
            title={
              snapshot.settings.theme === "paper"
                ? "Night Paper (Kindle evening mode)"
                : "Warm Paper"
            }
          >
            {snapshot.settings.theme === "paper" ? (
              <Moon size={15} />
            ) : (
              <Sun size={15} />
            )}
          </button>

          {activeUser && (
            <button
              type="button"
              onClick={() => setShowAccountModal(true)}
              className="lbl box-btn hidden h-9 max-w-[190px] px-2.5 md:inline-flex"
              aria-label="Account"
              data-testid="desktop-account-btn"
              title={activeUser.displayName || activeUser.email}
            >
              <UserCircle size={16} className="shrink-0" />
              <span className="hidden max-w-[140px] truncate lg:inline">
                {activeUser.displayName || activeUser.username || "Account"}
              </span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content: 3D Tactile Bookshelf OR Quiet Index View */}
      {viewMode === "shelf" ? (
        <Bookshelf3D
          books={filteredBooksForShelf}
          totalBooksCount={snapshot.books.length}
          collections={snapshot.collections}
          collectionCounts={collectionCounts}
          genreCounts={genreCounts}
          facets={shelfFacets}
          activeScope={shelfScope}
          switcherOpen={switcherOpen}
          onSwitcherOpenChange={setSwitcherOpen}
          onSelectScope={handleSelectScope}
          onCreateCollection={handleCreateCollection}
          onOpenAutoCategorize={() => setShowAutoCategorize(true)}
          activeTab={activeTab}
          tabCounts={tabCounts}
          shelfStyle={normalizeShelfStyle(snapshot.settings.shelfStyle)}
          onSelectShelfStyle={handleSelectShelfStyle}
          jumpTargetBookId={jumpTargetBookId}
          onJumpConsumed={() => setJumpTargetBookId(null)}
          onSelectTab={setActiveTab}
          onOpenBook={(book) => setOpenBookState({ bookId: book.id })}
          onOpenAddModal={() => setShowAddModal(true)}
          paused={modalOpen}
        />
      ) : (
        <IndexCatalogView
          books={snapshot.books}
          collections={snapshot.collections}
          journalPages={snapshot.journalPages}
          readerAnnotations={snapshot.readerAnnotations}
          shelfScope={shelfScope}
          activeTab={activeTab}
          onSelectScope={handleSelectScope}
          onSelectTab={setActiveTab}
          onCreateCollection={handleCreateCollection}
          onUpdateCollection={handleUpdateCollection}
          onDeleteCollection={handleDeleteCollection}
          onOpenBook={(book) => setOpenBookState({ bookId: book.id })}
          onJumpToShelf={handleJumpToShelfBook}
          onOpenAddModal={() => setShowAddModal(true)}
          onOpenAutoCategorize={() => setShowAutoCategorize(true)}
          onOpenCommonplace={() => setShowCommonplace(true)}
          onBulkAction={handleBulkBooksAction}
        />
      )}

      {/* Quiet Offline / Sync status pill */}
      {(isOffline || offlineSyncNotice) && !modalOpen && (
        <div
          role="status"
          data-testid="offline-status-banner"
          className="fixed top-[calc(env(safe-area-inset-top,0px)+66px)] left-1/2 z-[45] -translate-x-1/2 rounded-full border border-[var(--rule)] bg-[var(--sheet)]/95 px-3.5 py-1.5 shadow-[var(--shadow-float)] backdrop-blur-md"
        >
          <span className="lbl text-[10px] text-[var(--ink)]">
            {isOffline
              ? "Offline mode · Cached books ready"
              : offlineSyncNotice}
          </span>
        </div>
      )}

      {/* Calm 1-click "Continue Reading" pill (only when a reading book exists & no modal open) */}
      {continueReadingBook && !continuePillDismissed && !modalOpen && (
        <div
          data-testid="continue-reading-pill"
          className={`fixed z-[24] flex max-w-[min(calc(100vw-24px),310px)] items-center gap-1 rounded-full border border-[var(--rule)] bg-[var(--sheet)]/95 p-1 pl-3 shadow-[var(--shadow-float)] backdrop-blur-md transition-opacity ${
            isLockedCarouselViewport
              ? "bottom-[calc(env(safe-area-inset-bottom,0px)+82px)] left-1/2 -translate-x-1/2 md:right-6 md:bottom-14 md:left-auto md:translate-x-0"
              : "bottom-[calc(env(safe-area-inset-bottom,0px)+82px)] left-1/2 -translate-x-1/2 md:right-6 md:bottom-5 md:left-auto md:translate-x-0"
          }`}
        >
          <button
            type="button"
            data-testid="continue-reading-btn"
            onClick={() =>
              setOpenBookState({
                bookId: continueReadingBook.id,
                initialView: "read"
              })
            }
            className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left transition-colors hover:text-[var(--cobalt)]"
          >
            <span
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
              style={{
                backgroundColor: continueReadingBook.spineColor,
                color: continueReadingBook.spineTextColor
              }}
              aria-hidden="true"
            >
              <BookOpen size={12} weight="fill" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="lbl block text-[8.5px] leading-none text-[var(--cobalt)]">
                CONTINUE READING
              </span>
              <span className="serif mt-0.5 block truncate text-[13px] leading-tight text-[var(--ink)]">
                {continueReadingBook.title}
              </span>
            </span>
            <span className="mono shrink-0 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[10px] text-[var(--muted)]">
              {formatContinueReadingProgress(continueReadingBook)}
            </span>
          </button>
          <button
            type="button"
            aria-label="Hide continue reading shortcut"
            onClick={() => setContinuePillDismissed(true)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--ink)]"
          >
            <X size={11} weight="bold" />
          </button>
        </div>
      )}

      {/* Quiet Editorial Footer Colophon (3D Carousel Shelf View on Tablet & Desktop) */}
      {viewMode === "shelf" &&
        normalizeShelfStyle(snapshot.settings.shelfStyle) === "carousel" && (
        <footer className="footer-bar hidden md:flex" data-testid="desktop-footer">
          <span className="lbl hidden text-[11px] text-[var(--muted)] md:inline">
            {BIRTHDAY_CONFIG.colophon}
          </span>
          <div className="ml-auto flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowReadingWrapUp(true)}
              className="lbl rounded-full bg-[var(--sheet)]/90 px-3 py-1.5 text-[11px] text-[var(--muted)] shadow-xs hover:text-[var(--cobalt)] lg:hidden"
              aria-label="Open reading wrap-up"
            >
              Wrap-Up
            </button>
            {isOwner && (
              <button
                type="button"
                onClick={() => setShowBirthdayLetter(true)}
                className="lbl inline-flex items-center gap-1.5 rounded-full bg-[var(--sheet)]/90 px-3 py-1.5 text-[11px] text-[var(--ink)] shadow-xs hover:text-[var(--cobalt)]"
              >
                <EnvelopeSimple size={13} />
                Birthday Note
              </button>
            )}
            <span className="mono hidden rounded-full bg-[var(--sheet)]/80 px-2.5 py-1 text-[10px] text-[var(--muted)] sm:inline">
              {snapshot.storageMode === "supabase" ? "Cloud Sync" : "Local"}
            </span>
          </div>
        </footer>
      )}

      {/* Phone Bottom Navigation Dock (<768px) */}
      <nav
        className="mobile-dock md:hidden"
        aria-label="Mobile navigation"
        data-testid="mobile-dock"
      >
        <button
          type="button"
          onClick={() =>
            setViewMode((v) => (v === "shelf" ? "index" : "shelf"))
          }
          className={`mobile-dock-btn ${viewMode === "index" ? "is-active" : ""}`}
          aria-label={
            viewMode === "shelf"
              ? "Switch to catalog index view"
              : "Return to 3D bookshelf"
          }
        >
          {viewMode === "shelf" ? <ListBullets size={17} /> : <Books size={17} />}
          <span>{viewMode === "shelf" ? "Index" : "Shelf"}</span>
        </button>

        {personalJournalBook ? (
          <button
            type="button"
            onClick={() => setOpenBookState({ bookId: personalJournalBook.id })}
            className="mobile-dock-btn"
            aria-label="Open Personal Journal"
          >
            <Notebook size={17} />
            <span>Journal</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowQuickJump(true)}
            className="mobile-dock-btn"
            aria-label="Quick search"
          >
            <MagnifyingGlass size={17} />
            <span>Search</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="mobile-dock-btn mobile-dock-btn-primary"
          aria-label="Add book"
        >
          <Plus size={18} weight="bold" />
          <span>Add</span>
        </button>

        <button
          type="button"
          onClick={() => setShowReadingWrapUp(true)}
          className="mobile-dock-btn"
          aria-label="Open reading wrap-up"
        >
          <Sparkle size={17} />
          <span>Wrap-Up</span>
        </button>

        {isOwner && (
          <button
            type="button"
            onClick={() => setShowBirthdayLetter(true)}
            className="mobile-dock-btn"
            aria-label="Open birthday note"
          >
            <EnvelopeSimple size={17} />
            <span>Note</span>
          </button>
        )}

        {activeUser && (
          <button
            type="button"
            onClick={() => setShowAccountModal(true)}
            className="mobile-dock-btn"
            aria-label="Account"
            data-testid="mobile-account-btn"
          >
            <UserCircle size={17} />
            <span>Account</span>
          </button>
        )}
      </nav>

      {/* Paper grain overlay */}
      <div className="grain" aria-hidden="true" />

      {/* Overlays & Modals */}
      {isOwner && (
        <BirthdayLetterModal
          open={showBirthdayLetter}
          onClose={() => void handleCloseBirthdayLetter()}
          onOpenStoryStudio={
            snapshot.books.some((b) => b.isBirthdayEdition)
              ? () => {
                  const bday = snapshot.books.find((b) => b.isBirthdayEdition);
                  void handleCloseBirthdayLetter();
                  if (bday) {
                    setOpenBookState({ bookId: bday.id });
                  }
                }
              : undefined
          }
        />
      )}

      {activeUser && (
        <AccountModal
          open={showAccountModal}
          onClose={() => setShowAccountModal(false)}
          user={activeUser}
          onPasswordSet={() => {
            setActiveUser((prev) =>
              prev ? { ...prev, hasPassword: true } : prev
            );
            router.refresh();
          }}
          onProfileUpdated={(updated) => {
            setActiveUser(updated);
            router.refresh();
          }}
        />
      )}

      <AddBookModal
        open={showAddModal}
        aiConfigured={snapshot.aiConfigured}
        pdfConversionEnabled={snapshot.pdfConversionEnabled}
        collections={snapshot.collections}
        opdsUrl={snapshot.settings.opdsUrl}
        onUpdateOpdsUrl={handleUpdateOpdsUrl}
        onCreateCollection={handleCreateCollection}
        onClose={() => setShowAddModal(false)}
        onBookCreated={(book) => {
          knownBookIdsRef.current.add(book.id);
          setSnapshot((prev) => ({
            ...prev,
            books: [...prev.books, book]
          }));
          setShelfScope({ kind: "all" });
          setActiveTab("all");
          setJumpTargetBookId(book.id);
        }}
        onBookUpdated={(updated) => {
          setSnapshot((prev) => ({
            ...prev,
            books: prev.books.map((b) => (b.id === updated.id ? updated : b))
          }));
          if (updated.ebookFormat === "pdf") {
            void refreshConversionJobs();
          }
        }}
        onContinueAttachInBackground={handleContinueAttachInBackground}
        onForegroundAttachStarted={handleForegroundAttachStarted}
        onForegroundAttachFinished={handleForegroundAttachFinished}
        onConversionQueued={() => void refreshConversionJobs()}
        onKindleImported={refreshSnapshot}
      />

      {/* Collapsible Floating Background Download Tray */}
      <DownloadTray
        jobs={downloadJobs}
        clockNow={attachClockNow}
        cancellingJobIds={cancellingJobIds}
        retryingJobIds={retryingJobIds}
        onCancelJob={(job) => void handleCancelDownloadJob(job)}
        onRetryJob={(job) => void handleRetryDownloadJob(job)}
        onOpenBook={handleOpenDownloadedBook}
        onDismissJob={handleDismissDownloadJob}
        onClearFinished={handleClearFinishedDownloadJobs}
      />

      <QuickJumpModal
        open={showQuickJump}
        books={snapshot.books}
        collections={snapshot.collections}
        journalPages={snapshot.journalPages}
        readerAnnotations={snapshot.readerAnnotations || []}
        onClose={() => setShowQuickJump(false)}
        onJumpToShelf={handleJumpToShelfBook}
        onOpenCommonplace={() => setShowCommonplace(true)}
        onOpenBook={(book, pageId, initialView) =>
          setOpenBookState({ bookId: book.id, pageId, initialView })
        }
      />

      <CommonplaceModal
        open={showCommonplace}
        books={snapshot.books}
        journalPages={snapshot.journalPages}
        readerAnnotations={snapshot.readerAnnotations || []}
        aiConfigured={snapshot.aiConfigured}
        onClose={() => setShowCommonplace(false)}
        onOpenBook={(book, pageId, initialView) =>
          setOpenBookState({ bookId: book.id, pageId, initialView })
        }
      />

      <ReadingWrapUpModal
        open={showReadingWrapUp}
        books={snapshot.books}
        journalPages={snapshot.journalPages}
        sessions={snapshot.readingSessions}
        readerAnnotations={snapshot.readerAnnotations || []}
        settings={snapshot.settings}
        onClose={() => setShowReadingWrapUp(false)}
        onUpdateGoal={handleUpdateGoal}
        onOpenBook={(book) => setOpenBookState({ bookId: book.id })}
      />

      <AutoCategorizeModal
        open={showAutoCategorize}
        aiConfigured={snapshot.aiConfigured}
        onClose={() => setShowAutoCategorize(false)}
        onApplied={({ books: nextBooks, collections: nextCollections }) => {
          setSnapshot((prev) => ({
            ...prev,
            books: nextBooks,
            collections: nextCollections
          }));
        }}
      />

      <BookDetailSheet
        book={activeBook}
        collections={snapshot.collections}
        pages={activeBookPages}
        annotations={activeBookAnnotations}
        initialPageId={openBookState?.pageId}
        initialView={openBookState?.initialView}
        aiConfigured={snapshot.aiConfigured}
        readerName={activeUser?.displayName || activeUser?.username || "Reader"}
        theme={snapshot.settings.theme}
        onClose={() => setOpenBookState(null)}
        onUpsertAnnotation={handleUpsertAnnotation}
        onUpdateAnnotation={handleUpdateAnnotation}
        onDeleteAnnotation={handleDeleteAnnotation}
        onCreateCollection={handleCreateCollection}
        onBookUpdated={(updated) => {
          setSnapshot((prev) => ({
            ...prev,
            books: prev.books.map((b) => (b.id === updated.id ? updated : b))
          }));
        }}
        onBookDeleted={(bookId) => {
          knownBookIdsRef.current.delete(bookId);
          setDownloadJobs((prev) => prev.filter((j) => j.bookId !== bookId));
          setSnapshot((prev) => ({
            ...prev,
            books: prev.books.filter((b) => b.id !== bookId),
            journalPages: prev.journalPages.filter((p) => p.bookId !== bookId),
            readingSessions: prev.readingSessions.filter(
              (s) => s.bookId !== bookId
            )
          }));
        }}
        onPageSaved={(saved: JournalPage) => {
          setSnapshot((prev) => {
            const exists = prev.journalPages.some((p) => p.id === saved.id);
            return {
              ...prev,
              journalPages: exists
                ? prev.journalPages.map((p) => (p.id === saved.id ? saved : p))
                : [...prev.journalPages, saved]
            };
          });
        }}
        onPageDeleted={(pageId) => {
          setSnapshot((prev) => ({
            ...prev,
            journalPages: prev.journalPages.filter((p) => p.id !== pageId)
          }));
        }}
        onSessionLogged={refreshSnapshot}
        activeDownloadJob={activeBookDownloadJob}
        downloadClockNow={attachClockNow}
        onCancelDownloadJob={(job) => void handleCancelDownloadJob(job)}
        cancellingDownloadJob={
          activeBookDownloadJob
            ? cancellingJobIds.has(activeBookDownloadJob.id)
            : false
        }
        pdfConversionEnabled={snapshot.pdfConversionEnabled}
        activeConversionJob={
          activeBook
            ? (conversionJobs.find((j) => j.bookId === activeBook.id) ?? null)
            : null
        }
        onStartConversion={(bookId, mode) =>
          void handleStartConversion(bookId, mode)
        }
        onCancelConversion={(bookId) => void handleCancelConversion(bookId)}
      />

      {sessionExpired && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="session-expired-title"
          data-testid="session-expired-dialog"
        >
          <div className="stationery-card w-full max-w-sm p-6 text-center">
            <span className="lbl text-[var(--cobalt)]">SESSION EXPIRED</span>
            <h2
              id="session-expired-title"
              className="serif mt-2 text-2xl font-normal tracking-[-0.02em]"
            >
              Please sign in again
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">
              Your login session ended or was signed out from another device.
              Sign in again to keep your library and reading progress synced.
            </p>
            <button
              type="button"
              onClick={() => window.location.assign("/?session=expired")}
              className="lbl box-btn box-btn-solid mt-5 h-10 w-full"
            >
              Sign In Again
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
