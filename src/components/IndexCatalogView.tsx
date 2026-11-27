"use client";

import { useMemo, useState } from "react";
import {
  BookOpenText,
  Check,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Star,
  Trash,
  X
} from "@phosphor-icons/react";
import type {
  Book,
  BookGenre,
  Collection,
  JournalPage,
  ShelfScope,
  ShelfTabId
} from "@/types/library";
import {
  COLLECTION_DOT_SWATCHES,
  computeCategoryCounts,
  DEFAULT_COLLECTION_COLOR,
  filterBooksForShelfView,
  getBookCollectionIds,
  normalizeBookGenre
} from "@/lib/categorization";
import { BookCoverGraphic } from "@/components/BookArtwork";

interface IndexCatalogViewProps {
  books: Book[];
  collections: Collection[];
  journalPages: JournalPage[];
  shelfScope: ShelfScope;
  activeTab: ShelfTabId;
  onSelectScope: (scope: ShelfScope) => void;
  onSelectTab: (tab: ShelfTabId) => void;
  onCreateCollection: (input: {
    name: string;
    color?: string;
  }) => Promise<Collection>;
  onUpdateCollection: (
    id: string,
    patch: {
      name?: string;
      color?: string;
      description?: string | null;
      bookIds?: string[];
    }
  ) => Promise<void>;
  onDeleteCollection: (id: string) => Promise<void>;
  onOpenBook: (book: Book) => void;
  onJumpToShelf: (book: Book) => void;
  onOpenAddModal: () => void;
}

const FILTER_TABS: Array<{ id: ShelfTabId; label: string }> = [
  { id: "all", label: "All" },
  { id: "reading", label: "Reading" },
  { id: "finished", label: "Finished" },
  { id: "want_to_read", label: "Want to Read" },
  { id: "paused", label: "Paused" },
  { id: "favorites", label: "Favorites" }
];

export function IndexCatalogView({
  books,
  collections,
  journalPages,
  shelfScope,
  activeTab,
  onSelectScope,
  onSelectTab,
  onCreateCollection,
  onUpdateCollection,
  onDeleteCollection,
  onOpenBook,
  onJumpToShelf,
  onOpenAddModal
}: IndexCatalogViewProps) {
  const [query, setQuery] = useState("");
  const [formatFilter, setFormatFilter] = useState<
    "all" | "physical" | "kindle"
  >("all");
  const [genreFilter, setGenreFilter] = useState<BookGenre | "all">("all");

  // Inline create collection state
  const [creatingCol, setCreatingCol] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [newColColor, setNewColColor] = useState<string>(
    COLLECTION_DOT_SWATCHES[0].hex
  );
  const [colError, setColError] = useState<string | null>(null);
  const [savingCol, setSavingCol] = useState(false);

  // Active collection inline management states
  const [editingCol, setEditingCol] = useState(false);
  const [editColName, setEditColName] = useState("");
  const [editColColor, setEditColColor] = useState<string>(
    DEFAULT_COLLECTION_COLOR
  );
  const [confirmDeleteCol, setConfirmDeleteCol] = useState(false);

  // Bulk "Add books" picker state
  const [bulkPickerOpen, setBulkPickerOpen] = useState(false);
  const [bulkSearch, setBulkSearch] = useState("");
  const [bulkDraftIds, setBulkDraftIds] = useState<Set<string>>(new Set());

  const { collectionCounts, genreCounts } = useMemo(
    () => computeCategoryCounts(books, collections),
    [books, collections]
  );

  const collectionMap = useMemo(
    () => new Map(collections.map((c) => [c.id, c])),
    [collections]
  );

  const activeCollection = useMemo(
    () =>
      shelfScope.kind === "collection"
        ? collections.find((c) => c.id === shelfScope.collectionId) || null
        : null,
    [shelfScope, collections]
  );

  const effectiveGenreFilter: BookGenre | "all" =
    shelfScope.kind === "genre" ? shelfScope.genre : genreFilter;

  const pagesByBook = useMemo(() => {
    const map = new Map<string, JournalPage[]>();
    for (const p of journalPages) {
      const list = map.get(p.bookId) || [];
      list.push(p);
      map.set(p.bookId, list);
    }
    return map;
  }, [journalPages]);

  const { scopedBooks, books: scopedStatusBooks, tabCounts } = useMemo(
    () => filterBooksForShelfView(books, shelfScope, activeTab),
    [books, shelfScope, activeTab]
  );

  // When browsing inside a Collection, scope the Genre dropdown counts to that Collection's books
  const dropdownGenreCounts = useMemo(() => {
    if (shelfScope.kind === "collection") {
      return computeCategoryCounts(scopedBooks, []).genreCounts;
    }
    return genreCounts;
  }, [shelfScope.kind, scopedBooks, genreCounts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scopedStatusBooks.filter((book) => {
      if (effectiveGenreFilter !== "all") {
        if (book.isPersonalJournal) return false;
        if (normalizeBookGenre(book) !== effectiveGenreFilter) return false;
      }
      if (formatFilter === "physical" && book.format === "kindle") return false;
      if (formatFilter === "kindle" && book.format === "physical") return false;

      if (!q) return true;
      const pages = pagesByBook.get(book.id) || [];
      const journalMatch = pages.some(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.bodyText.toLowerCase().includes(q) ||
          p.spatialNotes.some((n) => n.text.toLowerCase().includes(q)) ||
          p.quotes.some((qt) => qt.text.toLowerCase().includes(q))
      );
      const genreLabel = normalizeBookGenre(book) || "";
      const colNames = getBookCollectionIds(book)
        .map((cid) => collectionMap.get(cid)?.name || "")
        .join(" ");

      return (
        book.title.toLowerCase().includes(q) ||
        book.authors.join(" ").toLowerCase().includes(q) ||
        book.categories.join(" ").toLowerCase().includes(q) ||
        genreLabel.toLowerCase().includes(q) ||
        colNames.toLowerCase().includes(q) ||
        journalMatch
      );
    });
  }, [
    scopedStatusBooks,
    effectiveGenreFilter,
    formatFilter,
    query,
    pagesByBook,
    collectionMap
  ]);

  const bulkFilteredBooks = useMemo(() => {
    const q = bulkSearch.trim().toLowerCase();
    if (!q) return books;
    return books.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.authors.join(" ").toLowerCase().includes(q)
    );
  }, [books, bulkSearch]);

  const openBulkPicker = (col: Collection) => {
    const currentMemberIds = books
      .filter((b) => getBookCollectionIds(b).includes(col.id))
      .map((b) => b.id);
    setBulkDraftIds(new Set(currentMemberIds));
    setBulkSearch("");
    setBulkPickerOpen(true);
    setEditingCol(false);
    setConfirmDeleteCol(false);
  };

  const handleCreateColSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newColName.trim();
    if (!trimmed) return;
    setSavingCol(true);
    setColError(null);
    try {
      const created = await onCreateCollection({
        name: trimmed,
        color: newColColor
      });
      setNewColName("");
      setCreatingCol(false);
      onSelectScope({ kind: "collection", collectionId: created.id });
    } catch (err) {
      setColError(
        err instanceof Error ? err.message : "Could not create collection."
      );
    } finally {
      setSavingCol(false);
    }
  };

  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCollection || !editColName.trim()) return;
    setSavingCol(true);
    setColError(null);
    try {
      await onUpdateCollection(activeCollection.id, {
        name: editColName.trim(),
        color: editColColor
      });
      setEditingCol(false);
    } catch (err) {
      setColError(
        err instanceof Error ? err.message : "Could not rename collection."
      );
    } finally {
      setSavingCol(false);
    }
  };

  const handleSaveBulkSelection = async () => {
    if (!activeCollection) return;
    setSavingCol(true);
    setColError(null);
    try {
      await onUpdateCollection(activeCollection.id, {
        bookIds: Array.from(bulkDraftIds)
      });
      setBulkPickerOpen(false);
    } catch (err) {
      setColError(
        err instanceof Error ? err.message : "Could not update collection books."
      );
    } finally {
      setSavingCol(false);
    }
  };

  const handleConfirmDeleteCollection = async () => {
    if (!activeCollection) return;
    setSavingCol(true);
    setColError(null);
    try {
      await onDeleteCollection(activeCollection.id);
      setConfirmDeleteCol(false);
      setBulkPickerOpen(false);
      setEditingCol(false);
    } catch (err) {
      setColError(
        err instanceof Error ? err.message : "Could not delete collection."
      );
    } finally {
      setSavingCol(false);
    }
  };

  return (
    <main className="mx-auto min-h-[100dvh] w-full max-w-5xl px-4 pt-[calc(5rem+env(safe-area-inset-top))] pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-[calc(7rem+env(safe-area-inset-top))] sm:pb-24">
      <div className="stationery-card flex flex-col gap-5 p-4 sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="lbl text-[var(--cobalt)]">Catalog Index</p>
            <h1 className="serif mt-1.5 text-3xl font-normal tracking-[-0.02em] sm:text-4xl">
              Every book & handwritten note
            </h1>
          </div>
          <button
            type="button"
            className="lbl box-btn box-btn-solid h-10 px-5"
            onClick={onOpenAddModal}
          >
            <Plus size={13} weight="bold" />
            Add book
          </button>
        </div>

        {/* Editorial Flat 1px Bordered Collections Section */}
        <section
          aria-label="Library collections"
          data-testid="index-collections-section"
          className="border-t border-[var(--hairline)] pt-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="lbl text-[var(--muted)]">COLLECTIONS</span>
            {shelfScope.kind !== "all" && (
              <button
                type="button"
                onClick={() => {
                  onSelectScope({ kind: "all" });
                  setGenreFilter("all");
                  setBulkPickerOpen(false);
                  setEditingCol(false);
                  setConfirmDeleteCol(false);
                }}
                className="lbl text-[11px] text-[var(--cobalt)] hover:underline"
              >
                Show all books
              </button>
            )}
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {collections.map((col) => {
              const selected =
                shelfScope.kind === "collection" &&
                shelfScope.collectionId === col.id;
              const count = collectionCounts[col.id] ?? 0;
              return (
                <button
                  key={col.id}
                  type="button"
                  data-testid={`collection-card-${col.id}`}
                  onClick={() => {
                    setBulkPickerOpen(false);
                    setEditingCol(false);
                    setConfirmDeleteCol(false);
                    setColError(null);
                    if (selected) {
                      onSelectScope({ kind: "all" });
                    } else {
                      setGenreFilter("all");
                      onSelectScope({
                        kind: "collection",
                        collectionId: col.id
                      });
                    }
                  }}
                  className={`flex min-h-[58px] flex-col justify-between rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                    selected
                      ? "border-[var(--ink)] bg-[var(--surface)] text-[var(--ink)]"
                      : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--ink)] hover:border-[var(--rule)] hover:bg-[var(--surface)]/60"
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: col.color || DEFAULT_COLLECTION_COLOR
                      }}
                      aria-hidden="true"
                    />
                    <span className="mono text-[11px] text-[var(--muted)]">
                      {count}
                    </span>
                  </div>
                  <span className="serif mt-1.5 truncate text-base leading-tight">
                    {col.name}
                  </span>
                </button>
              );
            })}

            <button
              type="button"
              data-testid="index-new-collection-btn"
              onClick={() => {
                setCreatingCol((v) => !v);
                setColError(null);
              }}
              className="flex min-h-[58px] items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--rule)] bg-transparent px-3 py-2.5 text-center text-[var(--muted)] transition-colors hover:border-[var(--cobalt)] hover:text-[var(--cobalt)]"
            >
              <Plus size={13} weight="bold" />
              <span className="lbl">New Collection</span>
            </button>
          </div>

          {creatingCol && (
            <form
              onSubmit={handleCreateColSubmit}
              data-testid="index-create-collection-form"
              className="mt-3 flex flex-col gap-3 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3.5 sm:flex-row sm:items-center"
            >
              <input
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                placeholder="Collection name (e.g. Cozy Tokyo)"
                maxLength={60}
                autoFocus
                className="h-10 min-w-0 flex-1 rounded-lg border border-[var(--rule)] bg-[var(--sheet)] px-3 text-sm text-[var(--ink)]"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  {COLLECTION_DOT_SWATCHES.map((sw) => (
                    <button
                      key={sw.hex}
                      type="button"
                      aria-label={sw.name}
                      title={sw.name}
                      onClick={() => setNewColColor(sw.hex)}
                      className={`h-5 w-5 rounded-full border ${
                        newColColor === sw.hex
                          ? "border-[var(--ink)] ring-1 ring-[var(--ink)] ring-offset-1"
                          : "border-transparent opacity-80 hover:opacity-100"
                      }`}
                      style={{ backgroundColor: sw.hex }}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingCol(false);
                      setColError(null);
                    }}
                    className="lbl box-btn h-9 px-3"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingCol || !newColName.trim()}
                    className="lbl box-btn box-btn-solid h-9 px-4"
                  >
                    {savingCol ? "Saving..." : "Create"}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Active Collection Editorial Management Banner */}
          {activeCollection && (
            <div
              data-testid="active-collection-banner"
              className="mt-3 rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor:
                        activeCollection.color || DEFAULT_COLLECTION_COLOR
                    }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <h2 className="serif truncate text-xl font-normal text-[var(--ink)]">
                      {activeCollection.name}
                    </h2>
                    <p className="mono text-[11px] text-[var(--muted)]">
                      {collectionCounts[activeCollection.id] ?? 0}{" "}
                      {(collectionCounts[activeCollection.id] ?? 0) === 1
                        ? "book"
                        : "books"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="open-bulk-picker-btn"
                    onClick={() =>
                      bulkPickerOpen
                        ? setBulkPickerOpen(false)
                        : openBulkPicker(activeCollection)
                    }
                    className="lbl box-btn box-btn-cobalt h-9 px-3.5"
                  >
                    <Plus size={12} weight="bold" />
                    Add books
                  </button>
                  <button
                    type="button"
                    data-testid="rename-collection-btn"
                    onClick={() => {
                      setEditColName(activeCollection.name);
                      setEditColColor(
                        activeCollection.color || DEFAULT_COLLECTION_COLOR
                      );
                      setEditingCol((v) => !v);
                      setBulkPickerOpen(false);
                      setConfirmDeleteCol(false);
                      setColError(null);
                    }}
                    className="lbl box-btn h-9 px-3"
                  >
                    <PencilSimple size={12} />
                    Rename
                  </button>
                  <button
                    type="button"
                    data-testid="delete-collection-btn"
                    onClick={() => {
                      setConfirmDeleteCol((v) => !v);
                      setEditingCol(false);
                      setBulkPickerOpen(false);
                      setColError(null);
                    }}
                    className="lbl box-btn h-9 px-3 text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                  >
                    <Trash size={12} />
                    Delete
                  </button>
                  <button
                    type="button"
                    data-testid="collection-back-to-all-btn"
                    onClick={() => {
                      onSelectScope({ kind: "all" });
                      setGenreFilter("all");
                      setBulkPickerOpen(false);
                      setEditingCol(false);
                      setConfirmDeleteCol(false);
                    }}
                    className="lbl box-btn h-9 px-3"
                  >
                    Back to All
                  </button>
                </div>
              </div>

              {/* Inline Rename Form */}
              {editingCol && (
                <form
                  onSubmit={handleSaveRename}
                  data-testid="rename-collection-form"
                  className="mt-3 flex flex-col gap-3 border-t border-[var(--hairline)] pt-3 sm:flex-row sm:items-center"
                >
                  <input
                    value={editColName}
                    onChange={(e) => setEditColName(e.target.value)}
                    maxLength={60}
                    className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--rule)] bg-[var(--sheet)] px-3 text-sm text-[var(--ink)]"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      {COLLECTION_DOT_SWATCHES.map((sw) => (
                        <button
                          key={sw.hex}
                          type="button"
                          aria-label={sw.name}
                          onClick={() => setEditColColor(sw.hex)}
                          className={`h-5 w-5 rounded-full border ${
                            editColColor === sw.hex
                              ? "border-[var(--ink)] ring-1 ring-[var(--ink)] ring-offset-1"
                              : "border-transparent opacity-80"
                          }`}
                          style={{ backgroundColor: sw.hex }}
                        />
                      ))}
                    </div>
                    <button
                      type="submit"
                      disabled={savingCol || !editColName.trim()}
                      className="lbl box-btn box-btn-solid h-9 px-3.5"
                    >
                      Save
                    </button>
                  </div>
                </form>
              )}

              {/* Safe Delete Confirmation */}
              {confirmDeleteCol && (
                <div
                  data-testid="delete-collection-confirm"
                  className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--hairline)] pt-3"
                >
                  <p className="text-xs text-[var(--muted)]">
                    Delete &ldquo;{activeCollection.name}&rdquo;? Your books and
                    journal notes stay safe on your shelf.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteCol(false)}
                      className="lbl box-btn h-8 px-3"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={savingCol}
                      onClick={() => void handleConfirmDeleteCollection()}
                      className="lbl h-8 rounded-full border border-[var(--danger)] bg-[var(--danger)] px-3.5 text-white"
                    >
                      Confirm delete
                    </button>
                  </div>
                </div>
              )}

              {/* Inline Searchable Multi-Select Bulk Book Picker */}
              {bulkPickerOpen && (
                <div
                  data-testid="bulk-collection-picker"
                  className="mt-3 space-y-3 border-t border-[var(--hairline)] pt-3"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="relative flex-1">
                      <MagnifyingGlass
                        size={14}
                        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--muted)]"
                      />
                      <input
                        type="search"
                        value={bulkSearch}
                        onChange={(e) => setBulkSearch(e.target.value)}
                        placeholder="Filter books to include in this collection..."
                        className="h-9 w-full rounded-lg border border-[var(--rule)] bg-[var(--sheet)] pr-3 pl-8 text-sm text-[var(--ink)]"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setBulkPickerOpen(false)}
                        className="lbl box-btn h-9 px-3"
                      >
                        <X size={11} />
                        Close
                      </button>
                      <button
                        type="button"
                        disabled={savingCol}
                        data-testid="bulk-picker-save-btn"
                        onClick={() => void handleSaveBulkSelection()}
                        className="lbl box-btn box-btn-solid h-9 px-4"
                      >
                        <Check size={12} weight="bold" />
                        {savingCol
                          ? "Saving..."
                          : `Save (${bulkDraftIds.size})`}
                      </button>
                    </div>
                  </div>

                  <ul className="max-h-56 divide-y divide-[var(--hairline)] overflow-y-auto rounded-xl border border-[var(--hairline)] bg-[var(--sheet)]">
                    {bulkFilteredBooks.map((b) => {
                      const checked = bulkDraftIds.has(b.id);
                      return (
                        <li key={b.id}>
                          <label className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 hover:bg-[var(--surface)]/70">
                            <span className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  const next = new Set(bulkDraftIds);
                                  if (checked) next.delete(b.id);
                                  else next.add(b.id);
                                  setBulkDraftIds(next);
                                }}
                                className="h-4 w-4 shrink-0 accent-[var(--ink)]"
                              />
                              <span className="serif truncate text-sm text-[var(--ink)]">
                                {b.title}
                              </span>
                            </span>
                            <span className="lbl shrink-0 text-[10px] text-[var(--muted)]">
                              {b.isPersonalJournal
                                ? "Personal Journal"
                                : normalizeBookGenre(b) || ""}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}

          {colError && (
            <p role="alert" className="mt-2 text-xs text-[var(--danger)]">
              {colError}
            </p>
          )}
        </section>

        {/* Search, Format & Restrained Genre Filter */}
        <div className="flex flex-col gap-3 border-t border-[var(--hairline)] pt-4">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <MagnifyingGlass
                size={15}
                className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[var(--muted)]"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search titles, authors, genres, collections, or notes..."
                className="stationery-input h-11 w-full pr-4 pl-10 text-sm placeholder:text-[var(--muted)]"
              />
            </div>

            <select
              aria-label="Filter by genre"
              data-testid="index-genre-filter"
              value={effectiveGenreFilter}
              onChange={(e) => {
                const val = e.target.value as BookGenre | "all";
                if (shelfScope.kind === "collection") {
                  setGenreFilter(val);
                } else {
                  setGenreFilter("all");
                  onSelectScope(
                    val === "all"
                      ? { kind: "all" }
                      : { kind: "genre", genre: val }
                  );
                }
              }}
              className="stationery-input h-11 px-3 text-sm sm:w-52"
            >
              <option value="all">All genres</option>
              {dropdownGenreCounts.map(({ genre, count }) => (
                <option key={genre} value={genre}>
                  {genre} ({count})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Shelf status tabs */}
            <div className="flex flex-wrap gap-1.5">
              {FILTER_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  className={`lbl h-8 rounded-full border px-3.5 transition-colors ${
                    activeTab === tab.id
                      ? "border-transparent bg-[var(--cobalt)] text-white"
                      : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  {tab.label}{" "}
                  <span className="mono text-[10px] opacity-75">
                    {tabCounts[tab.id]}
                  </span>
                </button>
              ))}
            </div>

            {/* Format filter */}
            <div className="flex items-center gap-1.5">
              {(["all", "physical", "kindle"] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormatFilter(fmt)}
                  className={`lbl h-8 rounded-full border px-3 capitalize transition-colors ${
                    formatFilter === fmt
                      ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                      : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Results list */}
      {filtered.length === 0 ? (
        <div className="stationery-card mt-5 py-16 text-center">
          <p className="lbl text-[var(--muted)]">No matches</p>
          <p className="serif mt-2 text-xl">
            {query
              ? `No books or journal notes match "${query}".`
              : "No books match the current shelf filter."}
          </p>
          <button
            type="button"
            className="lbl box-btn mt-5 h-10 px-5"
            onClick={() => {
              setQuery("");
              setFormatFilter("all");
              setGenreFilter("all");
              onSelectScope({ kind: "all" });
              onSelectTab("all");
            }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <ul className="mt-5 space-y-3">
          {filtered.map((book) => {
            const pages = pagesByBook.get(book.id) || [];
            const noteCount = pages.reduce(
              (acc, p) => acc + p.spatialNotes.length,
              0
            );
            const quoteCount = pages.reduce(
              (acc, p) => acc + p.quotes.length,
              0
            );
            const pct =
              book.progressMode === "percent"
                ? book.percentComplete
                : book.pageCount
                  ? Math.min(
                      100,
                      Math.round((book.currentPage / book.pageCount) * 100)
                    )
                  : 0;
            const genre = normalizeBookGenre(book);
            const bookCols = getBookCollectionIds(book)
              .map((cid) => collectionMap.get(cid))
              .filter((c): c is Collection => Boolean(c));

            return (
              <li
                key={book.id}
                className="stationery-card group flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
              >
                <div className="flex min-w-0 items-center gap-4">
                  <button
                    type="button"
                    onClick={() => onOpenBook(book)}
                    className="h-20 w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--hairline)] shadow-xs"
                    aria-label={`Open ${book.title}`}
                  >
                    <BookCoverGraphic book={book} compact />
                  </button>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenBook(book)}
                        className="serif truncate text-left text-xl font-normal tracking-[-0.015em] hover:text-[var(--cobalt)]"
                      >
                        {book.title}
                      </button>
                      {book.isFavorite && (
                        <Star
                          size={13}
                          weight="fill"
                          className="shrink-0 text-[var(--cobalt)]"
                        />
                      )}
                      {book.ebookFormat && (
                        <span className="lbl rounded-full bg-[var(--sage-soft)] px-2.5 py-1 text-[10px] text-[var(--sage)]">
                          {book.ebookFormat.toUpperCase()} ready
                        </span>
                      )}
                    </div>
                    <p className="lbl mt-1 whitespace-normal text-[var(--muted)]">
                      {book.authors.join(", ")}
                      {book.publishedYear ? ` / ${book.publishedYear}` : ""}
                      {genre ? ` / ${genre}` : ""}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-[var(--muted)]">
                      <span className="lbl text-[var(--ink)]">
                        {book.isPersonalJournal
                          ? "PERSONAL JOURNAL"
                          : book.status.replace(/_/g, " ")}
                      </span>
                      <span className="mono">{book.format}</span>
                      {!book.isPersonalJournal && (
                        <span className="mono">{pct}%</span>
                      )}
                      <span className="mono">
                        {pages.length} {pages.length === 1 ? "page" : "pages"}
                      </span>
                      {noteCount > 0 && (
                        <span className="mono">{noteCount} pen notes</span>
                      )}
                      {quoteCount > 0 && (
                        <span className="mono">{quoteCount} quotes</span>
                      )}
                      {bookCols.slice(0, 2).map((col) => (
                        <span
                          key={col.id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] text-[var(--ink)]"
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              backgroundColor:
                                col.color || DEFAULT_COLLECTION_COLOR
                            }}
                            aria-hidden="true"
                          />
                          {col.name}
                        </span>
                      ))}
                      {bookCols.length > 2 && (
                        <span className="mono text-[10.5px] text-[var(--muted)]">
                          +{bookCols.length - 2}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onJumpToShelf(book)}
                    className="lbl box-btn"
                  >
                    ON SHELF
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenBook(book)}
                    className="lbl box-btn box-btn-cobalt"
                  >
                    <BookOpenText size={13} />
                    OPEN JOURNAL
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
