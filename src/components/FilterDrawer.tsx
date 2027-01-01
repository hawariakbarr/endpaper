"use client";

import { useEffect, useState } from "react";
import { Drawer } from "@base-ui/react/drawer";
import { Books, Check, Plus, Sparkle, X } from "@phosphor-icons/react";
import type {
  BookGenre,
  Collection,
  ShelfScope,
  ShelfTabId
} from "@/types/library";
import {
  COLLECTION_DOT_SWATCHES,
  DEFAULT_COLLECTION_COLOR,
  type ShelfFacetCounts
} from "@/lib/categorization";

export const COMPACT_FILTER_DRAWER_QUERY =
  "(max-width: 1024px), (pointer: coarse)";

export function useCompactFilterDrawer(): boolean {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia(COMPACT_FILTER_DRAWER_QUERY);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);

  return matches;
}

const STATUS_TABS: Array<{ id: ShelfTabId; label: string }> = [
  { id: "all", label: "All" },
  { id: "reading", label: "Reading" },
  { id: "finished", label: "Finished" },
  { id: "want_to_read", label: "Want to Read" },
  { id: "paused", label: "Paused" },
  { id: "favorites", label: "Favorites" }
];

const FORMAT_OPTIONS: Array<{
  id: "all" | "physical" | "kindle";
  label: string;
}> = [
  { id: "all", label: "All formats" },
  { id: "physical", label: "Physical" },
  { id: "kindle", label: "Kindle" }
];

export interface FilterDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  ariaLabel?: string;
  popupTestId?: string;
  totalBooksCount: number;
  matchingCount?: number;
  collections: Collection[];
  collectionCounts: Record<string, number>;
  genreCounts: Array<{ genre: BookGenre; count: number }>;
  facets?: ShelfFacetCounts;
  activeScope: ShelfScope;
  onSelectScope: (scope: ShelfScope) => void;
  onCreateCollection?: (input: {
    name: string;
    color?: string;
  }) => Promise<Collection>;
  onOpenAutoCategorize?: () => void;
  activeTab?: ShelfTabId;
  tabCounts?: Record<ShelfTabId, number>;
  onSelectTab?: (tab: ShelfTabId) => void;
  formatFilter?: "all" | "physical" | "kindle";
  onSelectFormat?: (format: "all" | "physical" | "kindle") => void;
  activeGenreFilter?: BookGenre | "all";
  onSelectGenreFilter?: (genre: BookGenre | "all") => void;
  onResetAll?: () => void;
  hasActiveFilters?: boolean;
  closeOnSelectScope?: boolean;
}

export function FilterDrawer({
  open,
  onOpenChange,
  title = "Filters",
  ariaLabel = "Filter library books",
  popupTestId = "filter-drawer",
  totalBooksCount,
  matchingCount,
  collections,
  collectionCounts,
  genreCounts,
  facets,
  activeScope,
  onSelectScope,
  onCreateCollection,
  onOpenAutoCategorize,
  activeTab,
  tabCounts,
  onSelectTab,
  formatFilter,
  onSelectFormat,
  activeGenreFilter,
  onSelectGenreFilter,
  onResetAll,
  hasActiveFilters = false,
  closeOnSelectScope = true
}: FilterDrawerProps) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<string>(
    COLLECTION_DOT_SWATCHES[0].hex
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCreating(false);
      setError(null);
    }
  }, [open]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateCollection) return;
    const trimmed = newName.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      const created = await onCreateCollection({
        name: trimmed,
        color: newColor
      });
      setNewName("");
      setCreating(false);
      onSelectScope({ kind: "collection", collectionId: created.id });
      if (closeOnSelectScope) {
        onOpenChange(false);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create collection."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleGenrePick = (genre: BookGenre | "all") => {
    if (onSelectGenreFilter) {
      onSelectGenreFilter(genre);
      return;
    }
    onSelectScope(genre === "all" ? { kind: "all" } : { kind: "genre", genre });
    if (closeOnSelectScope) {
      onOpenChange(false);
    }
  };

  const resolvedActiveGenre: BookGenre | "all" =
    activeGenreFilter !== undefined
      ? activeGenreFilter
      : activeScope.kind === "genre"
        ? activeScope.genre
        : "all";

  return (
    <Drawer.Root
      open={open}
      onOpenChange={onOpenChange}
      swipeDirection="down"
    >
      <Drawer.Portal>
        <Drawer.Backdrop className="filter-drawer-backdrop" />
        <Drawer.Viewport className="filter-drawer-viewport">
          <Drawer.Popup
            data-modal="true"
            data-drawer="filter"
            data-testid={popupTestId}
            aria-label={ariaLabel}
            className="filter-drawer-popup"
          >
            {/* Drag Handle & Header */}
            <div className="filter-drawer-header">
              <div className="filter-drawer-handle-row" aria-hidden="true">
                <div className="filter-drawer-handle" />
              </div>
              <div className="flex items-center justify-between gap-3">
                <Drawer.Title className="lbl text-[11px] text-[var(--muted)]">
                  {title}
                </Drawer.Title>
                <div
                  className="flex items-center gap-1"
                  data-base-ui-swipe-ignore=""
                >
                  {hasActiveFilters && onResetAll && (
                    <button
                      type="button"
                      data-testid="filter-drawer-reset"
                      onClick={onResetAll}
                      className="lbl inline-flex min-h-[44px] items-center rounded-full px-3 text-[11px] text-[var(--cobalt)]"
                    >
                      Reset
                    </button>
                  )}
                  <Drawer.Close
                    aria-label="Close filter drawer"
                    className="filter-drawer-close"
                  >
                    <X size={16} weight="bold" />
                  </Drawer.Close>
                </div>
              </div>
            </div>

            {/* Scrollable Filter Sections */}
            <Drawer.Content className="filter-drawer-content">
              <div className="mx-auto w-full max-w-xl space-y-5">
                {/* Reading Status */}
                {activeTab !== undefined && tabCounts && onSelectTab && (
                  <section aria-label="Reading status">
                    <span className="lbl block px-1 text-[10px] text-[var(--muted)]">
                      READING STATUS
                    </span>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {STATUS_TABS.map((tab) => {
                        const selected = activeTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => onSelectTab(tab.id)}
                            className={`filter-drawer-chip lbl ${
                              selected ? "is-active" : ""
                            }`}
                          >
                            <span>{tab.label}</span>
                            <span className="mono text-[10.5px] opacity-75">
                              {tabCounts[tab.id]}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Format (Catalog Index) */}
                {formatFilter !== undefined && onSelectFormat && (
                  <section
                    aria-label="Book format"
                    className="border-t border-[var(--hairline)] pt-4"
                  >
                    <span className="lbl block px-1 text-[10px] text-[var(--muted)]">
                      FORMAT
                    </span>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {FORMAT_OPTIONS.map((fmt) => {
                        const selected = formatFilter === fmt.id;
                        return (
                          <button
                            key={fmt.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => onSelectFormat(fmt.id)}
                            className={`filter-drawer-chip filter-drawer-chip-ink lbl ${
                              selected ? "is-active" : ""
                            }`}
                          >
                            {fmt.label}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* All Books + Collections */}
                <section
                  aria-label="Collections"
                  className={
                    activeTab !== undefined || formatFilter !== undefined
                      ? "border-t border-[var(--hairline)] pt-4"
                      : ""
                  }
                >
                  <div className="flex items-center justify-between px-1">
                    <span className="lbl text-[10px] text-[var(--muted)]">
                      COLLECTIONS
                    </span>
                    {onCreateCollection && (
                      <button
                        type="button"
                        data-testid="shelf-switcher-new-collection"
                        data-base-ui-swipe-ignore=""
                        onClick={() => {
                          setCreating((v) => !v);
                          setError(null);
                        }}
                        className="lbl inline-flex min-h-[44px] items-center gap-1 rounded-full px-3 py-1 text-[11px] text-[var(--cobalt)]"
                      >
                        <Plus size={12} weight="bold" />
                        New Collection
                      </button>
                    )}
                  </div>

                  {/* All Books row */}
                  <button
                    type="button"
                    onClick={() => {
                      onSelectScope({ kind: "all" });
                      if (closeOnSelectScope) onOpenChange(false);
                    }}
                    className={`filter-drawer-row mt-1.5 ${
                      activeScope.kind === "all" ? "is-active" : ""
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Books size={15} className="text-[var(--cobalt)]" />
                      <span>All Books</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="mono text-xs text-[var(--muted)]">
                        {totalBooksCount}
                      </span>
                      {activeScope.kind === "all" && (
                        <Check
                          size={14}
                          weight="bold"
                          className="text-[var(--cobalt)]"
                        />
                      )}
                    </span>
                  </button>

                  {creating && onCreateCollection && (
                    <form
                      onSubmit={handleCreate}
                      data-testid="shelf-switcher-create-form"
                      data-base-ui-swipe-ignore=""
                      className="mt-2 space-y-2.5 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3"
                    >
                      <input
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="Collection name (e.g. Cozy Tokyo)"
                        maxLength={60}
                        enterKeyHint="done"
                        className="h-11 w-full rounded-lg border border-[var(--rule)] bg-[var(--sheet)] px-3 text-base text-[var(--ink)]"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div
                          className="flex items-center gap-0.5"
                          role="radiogroup"
                          aria-label="Collection color swatch"
                        >
                          {COLLECTION_DOT_SWATCHES.map((sw) => (
                            <button
                              key={sw.hex}
                              type="button"
                              role="radio"
                              aria-checked={newColor === sw.hex}
                              aria-label={sw.name}
                              title={sw.name}
                              onClick={() => setNewColor(sw.hex)}
                              className="flex h-11 w-11 items-center justify-center rounded-full"
                            >
                              <span
                                className={`h-5 w-5 rounded-full border transition-transform ${
                                  newColor === sw.hex
                                    ? "scale-110 border-[var(--ink)] ring-1 ring-[var(--ink)] ring-offset-1"
                                    : "border-transparent opacity-80"
                                }`}
                                style={{ backgroundColor: sw.hex }}
                              />
                            </button>
                          ))}
                        </div>
                        <button
                          type="submit"
                          disabled={saving || !newName.trim()}
                          className="lbl box-btn box-btn-solid h-11 px-4 text-[11px]"
                        >
                          {saving ? "Saving..." : "Create"}
                        </button>
                      </div>
                      {error && (
                        <p role="alert" className="text-xs text-[var(--danger)]">
                          {error}
                        </p>
                      )}
                    </form>
                  )}

                  {collections.length === 0 && !creating ? (
                    <p className="mt-2 px-2 text-xs text-[var(--muted)]">
                      No collections yet. Group books by mood, trip, or series.
                    </p>
                  ) : (
                    <ul className="mt-1 space-y-1">
                      {collections.map((col) => {
                        const selected =
                          activeScope.kind === "collection" &&
                          activeScope.collectionId === col.id;
                        return (
                          <li key={col.id}>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectScope({
                                  kind: "collection",
                                  collectionId: col.id
                                });
                                if (closeOnSelectScope) onOpenChange(false);
                              }}
                              className={`filter-drawer-row ${
                                selected ? "is-active" : ""
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2.5">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{
                                    backgroundColor:
                                      col.color || DEFAULT_COLLECTION_COLOR
                                  }}
                                  aria-hidden="true"
                                />
                                <span className="truncate">{col.name}</span>
                              </span>
                              <span className="ml-2 flex shrink-0 items-center gap-2">
                                <span className="mono text-xs text-[var(--muted)]">
                                  {collectionCounts[col.id] ?? 0}
                                </span>
                                {selected && (
                                  <Check
                                    size={14}
                                    weight="bold"
                                    className="text-[var(--cobalt)]"
                                  />
                                )}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                {/* Genres */}
                {genreCounts.length > 0 && (
                  <section
                    aria-label="Genres"
                    className="border-t border-[var(--hairline)] pt-4"
                  >
                    <div className="flex items-center justify-between px-1">
                      <span className="lbl text-[10px] text-[var(--muted)]">
                        GENRES
                      </span>
                      {resolvedActiveGenre !== "all" && (
                        <button
                          type="button"
                          data-base-ui-swipe-ignore=""
                          onClick={() => handleGenrePick("all")}
                          className="lbl inline-flex min-h-[44px] items-center px-2 text-[10.5px] text-[var(--cobalt)]"
                        >
                          All genres
                        </button>
                      )}
                    </div>
                    <ul className="mt-1.5 space-y-1">
                      {genreCounts.map(({ genre, count }) => {
                        const selected = resolvedActiveGenre === genre;
                        return (
                          <li key={genre}>
                            <button
                              type="button"
                              onClick={() =>
                                handleGenrePick(selected ? "all" : genre)
                              }
                              className={`filter-drawer-row ${
                                selected ? "is-active" : ""
                              }`}
                            >
                              <span className="truncate">{genre}</span>
                              <span className="ml-2 flex shrink-0 items-center gap-2">
                                <span className="mono text-xs text-[var(--muted)]">
                                  {count}
                                </span>
                                {selected && (
                                  <Check
                                    size={14}
                                    weight="bold"
                                    className="text-[var(--cobalt)]"
                                  />
                                )}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}

                {/* Auto-Categorize CTA & Automatic Facets (Authors, Format, Language, Era, Length) */}
                {onOpenAutoCategorize && (
                  <section className="border-t border-[var(--hairline)] pt-4">
                    <button
                      type="button"
                      data-testid="shelf-auto-categorize-btn"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenAutoCategorize();
                      }}
                      className="lbl flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--cobalt)]/30 bg-[var(--cobalt-soft)] px-4 text-[11px] text-[var(--cobalt)]"
                    >
                      <Sparkle size={14} weight="fill" />
                      Auto-Categorize Shelf (AI + Rules)
                    </button>
                  </section>
                )}

                {facets && facets.authorCounts.length > 0 && (
                  <section
                    aria-label="Authors"
                    className="border-t border-[var(--hairline)] pt-4"
                  >
                    <span className="lbl block px-1 text-[10px] text-[var(--muted)]">
                      AUTHORS
                    </span>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {facets.authorCounts.slice(0, 14).map(({ author, count }) => {
                        const selected =
                          activeScope.kind === "author" &&
                          activeScope.author.toLowerCase() ===
                            author.toLowerCase();
                        return (
                          <button
                            key={author}
                            type="button"
                            onClick={() => {
                              onSelectScope(
                                selected
                                  ? { kind: "all" }
                                  : { kind: "author", author }
                              );
                              if (closeOnSelectScope) onOpenChange(false);
                            }}
                            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 text-xs ${
                              selected
                                ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] font-medium text-[var(--cobalt)]"
                                : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)]"
                            }`}
                          >
                            <span className="max-w-[160px] truncate">
                              {author}
                            </span>
                            <span className="mono text-[10px] opacity-70">
                              {count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {facets &&
                  (facets.formatCounts.length > 0 ||
                    facets.decadeCounts.length > 0 ||
                    facets.lengthCounts.length > 0) && (
                    <section
                      aria-label="Book details"
                      className="space-y-3 border-t border-[var(--hairline)] pt-4"
                    >
                      <span className="lbl block px-1 text-[10px] text-[var(--muted)]">
                        FORMAT, ERA & LENGTH
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {facets.formatCounts.map(({ format, label, count }) => {
                          const selected =
                            activeScope.kind === "format" &&
                            activeScope.format === format;
                          return (
                            <button
                              key={`fmt-${format}`}
                              type="button"
                              onClick={() => {
                                onSelectScope(
                                  selected
                                    ? { kind: "all" }
                                    : { kind: "format", format }
                                );
                                if (closeOnSelectScope) onOpenChange(false);
                              }}
                              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 text-xs ${
                                selected
                                  ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] font-medium text-[var(--cobalt)]"
                                  : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)]"
                              }`}
                            >
                              <span>{label}</span>
                              <span className="mono text-[10px] opacity-70">
                                {count}
                              </span>
                            </button>
                          );
                        })}
                        {facets.decadeCounts.map(({ decade, count }) => {
                          const selected =
                            activeScope.kind === "decade" &&
                            activeScope.decade === decade;
                          return (
                            <button
                              key={`dec-${decade}`}
                              type="button"
                              onClick={() => {
                                onSelectScope(
                                  selected
                                    ? { kind: "all" }
                                    : { kind: "decade", decade }
                                );
                                if (closeOnSelectScope) onOpenChange(false);
                              }}
                              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 text-xs ${
                                selected
                                  ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] font-medium text-[var(--cobalt)]"
                                  : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)]"
                              }`}
                            >
                              <span>{decade}</span>
                              <span className="mono text-[10px] opacity-70">
                                {count}
                              </span>
                            </button>
                          );
                        })}
                        {facets.lengthCounts.map(({ length, label, count }) => {
                          const selected =
                            activeScope.kind === "length" &&
                            activeScope.length === length;
                          return (
                            <button
                              key={`len-${length}`}
                              type="button"
                              onClick={() => {
                                onSelectScope(
                                  selected
                                    ? { kind: "all" }
                                    : { kind: "length", length }
                                );
                                if (closeOnSelectScope) onOpenChange(false);
                              }}
                              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 text-xs ${
                                selected
                                  ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] font-medium text-[var(--cobalt)]"
                                  : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)]"
                              }`}
                            >
                              <span>{label}</span>
                              <span className="mono text-[10px] opacity-70">
                                {count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}
              </div>
            </Drawer.Content>

            {/* Footer CTA */}
            <div className="filter-drawer-footer" data-base-ui-swipe-ignore="">
              <div className="mx-auto flex w-full max-w-xl items-center gap-2.5">
                {hasActiveFilters && onResetAll && (
                  <button
                    type="button"
                    onClick={onResetAll}
                    className="lbl box-btn min-h-[44px] shrink-0 px-4 text-[11px]"
                  >
                    Clear all
                  </button>
                )}
                <Drawer.Close className="lbl box-btn box-btn-solid min-h-[44px] flex-1 text-[11px]">
                  {typeof matchingCount === "number"
                    ? `Show ${matchingCount} ${matchingCount === 1 ? "book" : "books"}`
                    : "Done"}
                </Drawer.Close>
              </div>
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
