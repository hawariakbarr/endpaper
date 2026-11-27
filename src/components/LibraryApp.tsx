"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Books,
  CalendarBlank,
  EnvelopeSimple,
  ListBullets,
  MagnifyingGlass,
  Moon,
  Notebook,
  Plus,
  Sun
} from "@phosphor-icons/react";
import { BIRTHDAY_CONFIG } from "@/config/birthday";
import type {
  Book,
  JournalPage,
  LibrarySnapshot,
  ShelfTabId
} from "@/types/library";
import { Bookshelf3D } from "@/components/Bookshelf3D";
import { IndexCatalogView } from "@/components/IndexCatalogView";
import { BookDetailSheet } from "@/components/BookDetailSheet";
import { AddBookModal } from "@/components/AddBookModal";
import { QuickJumpModal } from "@/components/QuickJumpModal";
import { BirthdayLetterModal } from "@/components/BirthdayLetterModal";
import { ReadingLogModal } from "@/components/ReadingLogModal";

interface LibraryAppProps {
  initialSnapshot: LibrarySnapshot;
}

export function LibraryApp({ initialSnapshot }: LibraryAppProps) {
  const [snapshot, setSnapshot] = useState<LibrarySnapshot>(initialSnapshot);
  const [viewMode, setViewMode] = useState<"shelf" | "index">("shelf");
  const [activeTab, setActiveTab] = useState<ShelfTabId>("all");
  const [jumpTargetBookId, setJumpTargetBookId] = useState<string | null>(null);

  const [openBookState, setOpenBookState] = useState<{
    bookId: string;
    pageId?: string;
  } | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showQuickJump, setShowQuickJump] = useState(false);
  const [showReadingLog, setShowReadingLog] = useState(false);
  const [showBirthdayLetter, setShowBirthdayLetter] = useState(
    !initialSnapshot.settings.birthdayLetterSeen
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

  const tabCounts = useMemo<Record<ShelfTabId, number>>(() => {
    const b = snapshot.books;
    return {
      all: b.length,
      reading: b.filter((x) => x.status === "reading").length,
      finished: b.filter((x) => x.status === "finished").length,
      want_to_read: b.filter((x) => x.status === "want_to_read").length,
      paused: b.filter((x) => x.status === "paused").length,
      favorites: b.filter((x) => x.isFavorite).length
    };
  }, [snapshot.books]);

  const filteredBooksForShelf = useMemo(() => {
    if (activeTab === "all") return snapshot.books;
    if (activeTab === "favorites") {
      return snapshot.books.filter((b) => b.isFavorite);
    }
    return snapshot.books.filter((b) => b.status === activeTab);
  }, [snapshot.books, activeTab]);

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
    setSnapshot((prev) => ({
      ...prev,
      settings: { ...prev.settings, opdsUrl: clean }
    }));
    const res = await fetch("/api/library", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ opdsUrl: opdsUrl.trim() })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(
        (data as { error?: string }).error || "Could not save OPDS URL."
      );
    }
  };

  const handleJumpToShelfBook = (book: Book) => {
    setViewMode("shelf");
    setActiveTab("all");
    setJumpTargetBookId(book.id);
  };

  const modalOpen =
    Boolean(activeBook) ||
    showAddModal ||
    showQuickJump ||
    showReadingLog ||
    showBirthdayLetter;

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
              title="Open Mila's permanent random journal"
            >
              <Notebook size={14} />
              Journal
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowReadingLog(true)}
            className="lbl box-btn box-btn-cobalt hidden lg:inline-flex"
            title="Yearly reading goal, Member Card, and Archival Stamps"
          >
            <CalendarBlank size={14} />
            Ledger
          </button>
        </div>

        <div className="topbar-center min-w-0">
          <button
            type="button"
            className="brand-mark"
            onClick={() => {
              setViewMode("shelf");
              setActiveTab("all");
            }}
          >
            <span className="brand-title">{BIRTHDAY_CONFIG.libraryTitle}</span>
            <span className="brand-sub">{BIRTHDAY_CONFIG.librarySublabel}</span>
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
        </div>
      </header>

      {/* Main Content: 3D Tactile Bookshelf OR Quiet Index View */}
      {viewMode === "shelf" ? (
        <Bookshelf3D
          books={filteredBooksForShelf}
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
          journalPages={snapshot.journalPages}
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenBook={(book) => setOpenBookState({ bookId: book.id })}
          onJumpToShelf={handleJumpToShelfBook}
          onOpenAddModal={() => setShowAddModal(true)}
        />
      )}

      {/* Quiet Editorial Footer Colophon (Tablet & Desktop) */}
      <footer className="footer-bar hidden md:flex" data-testid="desktop-footer">
        <span className="lbl hidden text-[11px] text-[var(--muted)] md:inline">
          {BIRTHDAY_CONFIG.colophon}
        </span>
        <div className="ml-auto flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowReadingLog(true)}
            className="lbl rounded-full bg-[var(--sheet)]/90 px-3 py-1.5 text-[11px] text-[var(--muted)] shadow-xs hover:text-[var(--cobalt)] lg:hidden"
          >
            Ledger
          </button>
          <button
            type="button"
            onClick={() => setShowBirthdayLetter(true)}
            className="lbl inline-flex items-center gap-1.5 rounded-full bg-[var(--sheet)]/90 px-3 py-1.5 text-[11px] text-[var(--ink)] shadow-xs hover:text-[var(--cobalt)]"
          >
            <EnvelopeSimple size={13} />
            Birthday Note
          </button>
          <span className="mono hidden rounded-full bg-[var(--sheet)]/80 px-2.5 py-1 text-[10px] text-[var(--muted)] sm:inline">
            {snapshot.storageMode === "supabase" ? "Cloud Sync" : "Local"}
          </span>
        </div>
      </footer>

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
            aria-label="Open Mila's journal"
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
          onClick={() => setShowReadingLog(true)}
          className="mobile-dock-btn"
          aria-label="Open reading ledger"
        >
          <CalendarBlank size={17} />
          <span>Ledger</span>
        </button>

        <button
          type="button"
          onClick={() => setShowBirthdayLetter(true)}
          className="mobile-dock-btn"
          aria-label="Open birthday note"
        >
          <EnvelopeSimple size={17} />
          <span>Note</span>
        </button>
      </nav>

      {/* Paper grain overlay */}
      <div className="grain" aria-hidden="true" />

      {/* Overlays & Modals */}
      <BirthdayLetterModal
        open={showBirthdayLetter}
        onClose={() => void handleCloseBirthdayLetter()}
      />

      <AddBookModal
        open={showAddModal}
        aiConfigured={snapshot.aiConfigured}
        onClose={() => setShowAddModal(false)}
        onBookCreated={(book) => {
          setSnapshot((prev) => ({
            ...prev,
            books: [...prev.books, book]
          }));
          setActiveTab("all");
          setJumpTargetBookId(book.id);
        }}
        onKindleImported={refreshSnapshot}
      />

      <QuickJumpModal
        open={showQuickJump}
        books={snapshot.books}
        journalPages={snapshot.journalPages}
        onClose={() => setShowQuickJump(false)}
        onJumpToShelf={handleJumpToShelfBook}
        onOpenBook={(book, pageId) =>
          setOpenBookState({ bookId: book.id, pageId })
        }
      />

      <ReadingLogModal
        open={showReadingLog}
        books={snapshot.books}
        journalPages={snapshot.journalPages}
        sessions={snapshot.readingSessions}
        settings={snapshot.settings}
        onClose={() => setShowReadingLog(false)}
        onUpdateGoal={handleUpdateGoal}
        onUpdateOpdsUrl={handleUpdateOpdsUrl}
        onOpenBook={(book) => setOpenBookState({ bookId: book.id })}
        onBackupRestored={refreshSnapshot}
      />

      <BookDetailSheet
        book={activeBook}
        pages={activeBookPages}
        initialPageId={openBookState?.pageId}
        aiConfigured={snapshot.aiConfigured}
        theme={snapshot.settings.theme}
        onClose={() => setOpenBookState(null)}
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
