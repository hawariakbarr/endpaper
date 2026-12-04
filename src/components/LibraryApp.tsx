"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Books,
  EnvelopeSimple,
  ListBullets,
  MagnifyingGlass,
  Moon,
  Notebook,
  Plus,
  Sparkle,
  Sun,
  UserCircle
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
  PdfNormalizedRect,
  ShelfScope,
  ShelfTabId
} from "@/types/library";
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
import { QuickJumpModal } from "@/components/QuickJumpModal";
import { BirthdayLetterModal } from "@/components/BirthdayLetterModal";
import { ReadingWrapUpModal } from "@/components/ReadingWrapUpModal";
import { AccountModal } from "@/components/AccountModal";
import {
  formatAttachJobStatus,
  startAttachJobPoll
} from "@/lib/ebook-attach-poll";
import { deleteCachedEbook } from "@/lib/ebook-cache";

interface LibraryAppProps {
  initialSnapshot: LibrarySnapshot;
  currentUser?: AuthenticatedUser | null;
}

export function LibraryApp({ initialSnapshot, currentUser }: LibraryAppProps) {
  const [activeUser, setActiveUser] = useState<AuthenticatedUser | null>(
    currentUser ?? null
  );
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
  const [showQuickJump, setShowQuickJump] = useState(false);
  const [showReadingWrapUp, setShowReadingWrapUp] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showBirthdayLetter, setShowBirthdayLetter] = useState(
    isOwner && !initialSnapshot.settings.birthdayLetterSeen
  );
  const [backgroundAttachJobs, setBackgroundAttachJobs] = useState<
    Array<{ job: EbookAttachJobSnapshot; bookTitle: string }>
  >([]);
  const [attachClockNow, setAttachClockNow] = useState(() => Date.now());
  const [attachNotice, setAttachNotice] = useState<{
    kind: "success" | "error";
    bookId: string;
    text: string;
  } | null>(null);
  const pollCancelsRef = useRef<Map<string, () => void>>(new Map());

  // Tick live countdown banner while any background attach job is running
  useEffect(() => {
    if (backgroundAttachJobs.length === 0) return;
    const tickTimer = window.setInterval(() => {
      setAttachClockNow(Date.now());
    }, 1000);
    return () => window.clearInterval(tickTimer);
  }, [backgroundAttachJobs.length]);

  // Clean up all background job pollers on unmount
  useEffect(() => {
    const cancels = pollCancelsRef.current;
    return () => {
      for (const cancel of cancels.values()) cancel();
      cancels.clear();
    };
  }, []);

  const handleContinueAttachInBackground = useCallback(
    (job: EbookAttachJobSnapshot, bookTitle: string) => {
      setAttachNotice(null);
      setAttachClockNow(Date.now());
      setBackgroundAttachJobs((prev) => [
        ...prev.filter((entry) => entry.job.id !== job.id),
        { job, bookTitle }
      ]);

      pollCancelsRef.current.get(job.id)?.();
      const cancel = startAttachJobPoll(job.bookId, job.id, {
        onUpdate: (latest) => {
          setBackgroundAttachJobs((prev) =>
            prev.map((entry) =>
              entry.job.id === job.id ? { job: latest, bookTitle } : entry
            )
          );
        },
        onCompleted: (latest) => {
          pollCancelsRef.current.delete(job.id);
          setBackgroundAttachJobs((prev) =>
            prev.filter((entry) => entry.job.id !== job.id)
          );
          if (latest.book) {
            const updatedBook = latest.book;
            setSnapshot((prev) => ({
              ...prev,
              books: prev.books.map((b) =>
                b.id === updatedBook.id ? updatedBook : b
              )
            }));
            setAttachNotice({
              kind: "success",
              bookId: updatedBook.id,
              text: `Ebook ready for "${updatedBook.title}".`
            });
          }
        },
        onFailed: (message) => {
          pollCancelsRef.current.delete(job.id);
          setBackgroundAttachJobs((prev) =>
            prev.filter((entry) => entry.job.id !== job.id)
          );
          setAttachNotice({
            kind: "error",
            bookId: job.bookId,
            text: message
          });
        },
        timeoutMessage: `Timed out attaching ebook for "${bookTitle}". You can retry from the Read tab.`,
        fallbackErrorMessage: `Could not attach ebook for "${bookTitle}". You can attach a file from the Read tab.`
      });
      pollCancelsRef.current.set(job.id, cancel);
    },
    []
  );

  // Sync theme attribute onto <html>
  useEffect(() => {
    document.documentElement.dataset.theme = snapshot.settings.theme;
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

  const { collectionCounts, genreCounts } = useMemo(
    () => computeCategoryCounts(snapshot.books, snapshot.collections),
    [snapshot.books, snapshot.collections]
  );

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

  return (
    <div
      className={
        viewMode === "shelf"
          ? "relative h-[100dvh] w-full overflow-hidden bg-[var(--paper)]"
          : "relative min-h-[100dvh] w-full bg-[var(--paper)]"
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
              title={
                currentUser?.isOwner
                  ? "Open Mila's permanent Personal Journal"
                  : "Open your Personal Journal"
              }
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

          {currentUser && (
            <button
              type="button"
              onClick={() => setShowAccountModal(true)}
              className="lbl box-btn hidden h-9 px-2.5 md:inline-flex"
              aria-label="Account"
              data-testid="desktop-account-btn"
              title={currentUser.displayName || currentUser.email}
            >
              <UserCircle size={16} />
              <span className="hidden lg:inline">
                {currentUser.displayName || currentUser.username || "Account"}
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
          activeScope={shelfScope}
          switcherOpen={switcherOpen}
          onSwitcherOpenChange={setSwitcherOpen}
          onSelectScope={handleSelectScope}
          onCreateCollection={handleCreateCollection}
          activeTab={activeTab}
          tabCounts={tabCounts}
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
          onBulkAction={handleBulkBooksAction}
        />
      )}

      {/* Quiet Editorial Footer Colophon (Shelf View on Tablet & Desktop) */}
      {viewMode === "shelf" && (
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
            aria-label={
              currentUser?.isOwner
                ? "Open Mila's journal"
                : "Open Personal Journal"
            }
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

        {currentUser && (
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
          onPasswordSet={() =>
            setActiveUser((prev) =>
              prev ? { ...prev, hasPassword: true } : prev
            )
          }
          onProfileUpdated={(updated) => setActiveUser(updated)}
        />
      )}

      <AddBookModal
        open={showAddModal}
        aiConfigured={snapshot.aiConfigured}
        collections={snapshot.collections}
        opdsUrl={snapshot.settings.opdsUrl}
        onUpdateOpdsUrl={handleUpdateOpdsUrl}
        onCreateCollection={handleCreateCollection}
        onClose={() => setShowAddModal(false)}
        onBookCreated={(book) => {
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
        }}
        onContinueAttachInBackground={handleContinueAttachInBackground}
        onKindleImported={refreshSnapshot}
      />

      {/* Quiet Background Ebook Attach Status Banner */}
      {(backgroundAttachJobs.length > 0 || attachNotice) && (
        <div
          role="status"
          className="fixed right-4 bottom-20 z-[65] flex max-w-sm items-center gap-3 border border-[var(--hairline)] bg-[var(--sheet)] px-4 py-3 text-xs shadow-md md:bottom-5"
        >
          <span
            className={`min-w-0 flex-1 ${
              attachNotice && backgroundAttachJobs.length === 0
                ? attachNotice.kind === "error"
                  ? "text-[var(--danger)]"
                  : "text-[var(--sage)]"
                : "text-[var(--ink)]"
            }`}
          >
            {backgroundAttachJobs.length > 0
              ? `${backgroundAttachJobs[0].bookTitle}: ${formatAttachJobStatus(backgroundAttachJobs[0].job, attachClockNow)}${backgroundAttachJobs.length > 1 ? ` (+${backgroundAttachJobs.length - 1} more)` : ""}`
              : attachNotice?.text}
          </span>
          {backgroundAttachJobs.length === 0 && attachNotice?.kind === "success" && (
            <button
              type="button"
              onClick={() => {
                setOpenBookState({ bookId: attachNotice.bookId });
                setAttachNotice(null);
              }}
              className="lbl box-btn box-btn-solid shrink-0 px-2.5 py-1 text-[10px]"
            >
              Open
            </button>
          )}
          {backgroundAttachJobs.length === 0 && attachNotice && (
            <button
              type="button"
              onClick={() => setAttachNotice(null)}
              aria-label="Dismiss ebook notification"
              className="lbl shrink-0 text-[var(--muted)] hover:text-[var(--ink)]"
            >
              ×
            </button>
          )}
        </div>
      )}

      <QuickJumpModal
        open={showQuickJump}
        books={snapshot.books}
        collections={snapshot.collections}
        journalPages={snapshot.journalPages}
        readerAnnotations={snapshot.readerAnnotations || []}
        onClose={() => setShowQuickJump(false)}
        onJumpToShelf={handleJumpToShelfBook}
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

      <BookDetailSheet
        book={activeBook}
        collections={snapshot.collections}
        pages={activeBookPages}
        annotations={activeBookAnnotations}
        initialPageId={openBookState?.pageId}
        initialView={openBookState?.initialView}
        aiConfigured={snapshot.aiConfigured}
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
      />
    </div>
  );
}
