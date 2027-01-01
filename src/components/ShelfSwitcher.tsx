"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Books,
  CaretDown,
  Check,
  Plus,
  Sparkle,
  X
} from "@phosphor-icons/react";
import type {
  BookGenre,
  Collection,
  ShelfScope,
  ShelfTabId
} from "@/types/library";
import {
  COLLECTION_DOT_SWATCHES,
  DEFAULT_COLLECTION_COLOR,
  formatShelfScopeLabel,
  type ShelfFacetCounts
} from "@/lib/categorization";
import { FilterDrawer, useCompactFilterDrawer } from "@/components/FilterDrawer";

interface ShelfSwitcherProps {
  totalBooksCount: number;
  matchingCount?: number;
  collections: Collection[];
  collectionCounts: Record<string, number>;
  genreCounts: Array<{ genre: BookGenre; count: number }>;
  facets?: ShelfFacetCounts;
  activeScope: ShelfScope;
  activeTab?: ShelfTabId;
  tabCounts?: Record<ShelfTabId, number>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectScope: (scope: ShelfScope) => void;
  onSelectTab?: (tab: ShelfTabId) => void;
  onCreateCollection: (input: {
    name: string;
    color?: string;
  }) => Promise<Collection>;
  onOpenAutoCategorize?: () => void;
}

export function ShelfSwitcher({
  totalBooksCount,
  matchingCount,
  collections,
  collectionCounts,
  genreCounts,
  facets,
  activeScope,
  activeTab,
  tabCounts,
  open,
  onOpenChange,
  onSelectScope,
  onSelectTab,
  onCreateCollection,
  onOpenAutoCategorize
}: ShelfSwitcherProps) {
  const isCompactDrawer = useCompactFilterDrawer();
  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const [popoverTab, setPopoverTab] = useState<"shelf" | "authors" | "details">(
    "shelf"
  );
  const [authorQuery, setAuthorQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<string>(
    COLLECTION_DOT_SWATCHES[0].hex
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [popoverBounds, setPopoverBounds] = useState<{
    top: number;
    maxHeight: number;
  }>({ top: 126, maxHeight: 420 });

  const activeCollection = useMemo(
    () =>
      activeScope.kind === "collection"
        ? collections.find((c) => c.id === activeScope.collectionId) || null
        : null,
    [activeScope, collections]
  );

  // Position desktop popover directly beneath the floating filter bar in viewport coordinates
  // (portaled to document.body so .tabs-nav's transform never traps position: fixed)
  useEffect(() => {
    if (!open || isCompactDrawer) {
      setCreating(false);
      setError(null);
      setAuthorQuery("");
      if (!open) setPopoverTab("shelf");
      return;
    }

    const syncPosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect) {
        const top = Math.round(rect.bottom + 8);
        const bottomClearance = window.innerWidth < 768 ? 84 : 24;
        const maxHeight = Math.max(
          200,
          Math.min(460, window.innerHeight - top - bottomClearance)
        );
        setPopoverBounds({ top, maxHeight });
      }
    };
    syncPosition();
    window.addEventListener("resize", syncPosition);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onOpenChange(false);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        onOpenChange(false);
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("resize", syncPosition);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, isCompactDrawer, onOpenChange]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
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
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create collection."
      );
    } finally {
      setSaving(false);
    }
  };

  const isFiltered = activeScope.kind !== "all";
  const triggerLabel = formatShelfScopeLabel(activeScope, collections);

  const filteredAuthors = useMemo(() => {
    const list = facets?.authorCounts || [];
    const q = authorQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((a) => a.author.toLowerCase().includes(q));
  }, [facets?.authorCounts, authorQuery]);

  return (
    <div ref={triggerRef} className="relative flex shrink-0 items-center">
      <button
        type="button"
        data-testid="shelf-switcher-trigger"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => onOpenChange(!open)}
        className={`lbl inline-flex h-[30px] max-w-[138px] items-center gap-1.5 rounded-full px-2.5 transition-colors sm:max-w-[190px] sm:px-3 ${
          isFiltered
            ? "bg-[var(--surface)] text-[var(--ink)]"
            : "text-[var(--ink)] hover:bg-[var(--surface)]"
        }`}
      >
        {activeCollection ? (
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{
              backgroundColor:
                activeCollection.color || DEFAULT_COLLECTION_COLOR
            }}
            aria-hidden="true"
          />
        ) : (
          <Books size={13} className="shrink-0 text-[var(--cobalt)]" />
        )}
        <span className="truncate">{triggerLabel}</span>
        <CaretDown
          size={11}
          weight="bold"
          className={`shrink-0 text-[var(--muted)] transition-transform duration-150 ease-[var(--ease-out)] ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {isFiltered && (
        <button
          type="button"
          data-testid="shelf-switcher-clear"
          aria-label="Reset shelf view to all books"
          title="Show all books"
          onClick={() => {
            onSelectScope({ kind: "all" });
            onOpenChange(false);
          }}
          className="ml-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--ink)] sm:h-6 sm:w-6"
        >
          <X size={11} weight="bold" />
        </button>
      )}

      {isCompactDrawer ? (
        <FilterDrawer
          open={open}
          onOpenChange={onOpenChange}
          title="SHELF FILTERS"
          ariaLabel="Switch shelf collection, genre, or status"
          popupTestId="shelf-switcher-popover"
          totalBooksCount={totalBooksCount}
          matchingCount={matchingCount}
          collections={collections}
          collectionCounts={collectionCounts}
          genreCounts={genreCounts}
          facets={facets}
          activeScope={activeScope}
          onSelectScope={onSelectScope}
          onCreateCollection={onCreateCollection}
          onOpenAutoCategorize={onOpenAutoCategorize}
          activeTab={activeTab}
          tabCounts={tabCounts}
          onSelectTab={onSelectTab}
          hasActiveFilters={
            activeScope.kind !== "all" ||
            (activeTab !== undefined && activeTab !== "all")
          }
          onResetAll={() => {
            onSelectScope({ kind: "all" });
            onSelectTab?.("all");
          }}
          closeOnSelectScope
        />
      ) : (
        open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            data-modal="true"
            data-testid="shelf-switcher-popover"
            role="dialog"
            aria-label="Switch shelf collection or genre"
            style={{
              top: `${popoverBounds.top}px`,
              maxHeight: `${popoverBounds.maxHeight}px`
            }}
            className="motion-popover fixed left-1/2 z-[60] w-[min(calc(100vw-24px),340px)] -translate-x-1/2 overflow-y-auto rounded-2xl border border-[var(--rule)] bg-[var(--sheet)] p-3 shadow-[var(--shadow-card)]"
          >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--hairline)] pb-2.5">
            <span className="lbl text-[10.5px] text-[var(--muted)]">
              SHELF VIEW
            </span>
            <div className="flex items-center gap-1">
              {onOpenAutoCategorize && (
                <button
                  type="button"
                  data-testid="shelf-auto-categorize-btn"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenAutoCategorize();
                  }}
                  className="lbl inline-flex h-7 items-center gap-1 rounded-full bg-[var(--cobalt-soft)] px-2.5 text-[10px] text-[var(--cobalt)] transition-colors hover:bg-[var(--cobalt)] hover:text-white"
                >
                  <Sparkle size={11} weight="fill" />
                  Auto-Categorize
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                aria-label="Close shelf switcher"
                className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
              >
                <X size={13} weight="bold" />
              </button>
            </div>
          </div>

          {/* Facet switcher tabs: Shelf (Collections & Genres) | Authors | Details */}
          {facets && (
            <div
              role="tablist"
              aria-label="Shelf category dimensions"
              className="mt-2 grid grid-cols-3 gap-1 rounded-xl bg-[var(--surface)] p-1"
            >
              {(
                [
                  { id: "shelf", label: "Shelves" },
                  { id: "authors", label: "Authors" },
                  { id: "details", label: "Details" }
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={popoverTab === t.id}
                  data-testid={`shelf-switcher-tab-${t.id}`}
                  onClick={() => setPopoverTab(t.id)}
                  className={`lbl h-7 rounded-lg text-[10px] transition-colors ${
                    popoverTab === t.id
                      ? "bg-[var(--sheet)] text-[var(--ink)] shadow-xs"
                      : "text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {popoverTab === "authors" && facets ? (
            <div className="mt-2.5 space-y-2">
              {facets.authorCounts.length > 6 && (
                <input
                  value={authorQuery}
                  onChange={(e) => setAuthorQuery(e.target.value)}
                  placeholder="Filter authors..."
                  aria-label="Filter authors"
                  className="h-8 w-full rounded-lg border border-[var(--rule)] bg-[var(--paper)] px-2.5 text-xs text-[var(--ink)]"
                />
              )}
              {filteredAuthors.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-[var(--muted)]">
                  No matching authors.
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {filteredAuthors.map(({ author, count }) => {
                    const selected =
                      activeScope.kind === "author" &&
                      activeScope.author.toLowerCase() === author.toLowerCase();
                    return (
                      <li key={author}>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectScope({ kind: "author", author });
                            onOpenChange(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left text-sm transition-colors ${
                            selected
                              ? "bg-[var(--surface)] font-medium text-[var(--ink)]"
                              : "text-[var(--ink)] hover:bg-[var(--surface)]/70"
                          }`}
                        >
                          <span className="truncate">{author}</span>
                          <span className="ml-2 flex shrink-0 items-center gap-2">
                            <span className="mono text-xs text-[var(--muted)]">
                              {count}
                            </span>
                            {selected && (
                              <Check
                                size={13}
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
            </div>
          ) : popoverTab === "details" && facets ? (
            <div className="mt-2.5 space-y-3">
              {facets.formatCounts.length > 0 && (
                <div>
                  <span className="lbl block px-1 text-[10px] text-[var(--muted)]">
                    FORMAT
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {facets.formatCounts.map(({ format, label, count }) => {
                      const selected =
                        activeScope.kind === "format" &&
                        activeScope.format === format;
                      return (
                        <button
                          key={format}
                          type="button"
                          onClick={() => {
                            onSelectScope({ kind: "format", format });
                            onOpenChange(false);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                            selected
                              ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] font-medium text-[var(--cobalt)]"
                              : "border-[var(--hairline)] bg-[var(--paper)]/70 text-[var(--ink)] hover:border-[var(--rule)]"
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
                </div>
              )}

              {facets.languageCounts.length > 0 && (
                <div className="border-t border-[var(--hairline)] pt-2.5">
                  <span className="lbl block px-1 text-[10px] text-[var(--muted)]">
                    LANGUAGE
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {facets.languageCounts.map(({ language, label, count }) => {
                      const selected =
                        activeScope.kind === "language" &&
                        activeScope.language === language;
                      return (
                        <button
                          key={language}
                          type="button"
                          onClick={() => {
                            onSelectScope({ kind: "language", language });
                            onOpenChange(false);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                            selected
                              ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] font-medium text-[var(--cobalt)]"
                              : "border-[var(--hairline)] bg-[var(--paper)]/70 text-[var(--ink)] hover:border-[var(--rule)]"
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
                </div>
              )}

              {facets.decadeCounts.length > 0 && (
                <div className="border-t border-[var(--hairline)] pt-2.5">
                  <span className="lbl block px-1 text-[10px] text-[var(--muted)]">
                    PUBLICATION ERA
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {facets.decadeCounts.map(({ decade, count }) => {
                      const selected =
                        activeScope.kind === "decade" &&
                        activeScope.decade === decade;
                      return (
                        <button
                          key={decade}
                          type="button"
                          onClick={() => {
                            onSelectScope({ kind: "decade", decade });
                            onOpenChange(false);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                            selected
                              ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] font-medium text-[var(--cobalt)]"
                              : "border-[var(--hairline)] bg-[var(--paper)]/70 text-[var(--ink)] hover:border-[var(--rule)]"
                          }`}
                        >
                          <span>{decade}</span>
                          <span className="mono text-[10px] opacity-70">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {facets.lengthCounts.length > 0 && (
                <div className="border-t border-[var(--hairline)] pt-2.5">
                  <span className="lbl block px-1 text-[10px] text-[var(--muted)]">
                    BOOK LENGTH
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {facets.lengthCounts.map(({ length, label, count }) => {
                      const selected =
                        activeScope.kind === "length" &&
                        activeScope.length === length;
                      return (
                        <button
                          key={length}
                          type="button"
                          onClick={() => {
                            onSelectScope({ kind: "length", length });
                            onOpenChange(false);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                            selected
                              ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] font-medium text-[var(--cobalt)]"
                              : "border-[var(--hairline)] bg-[var(--paper)]/70 text-[var(--ink)] hover:border-[var(--rule)]"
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
                </div>
              )}
            </div>
          ) : (
            <>
          {/* All Books */}
          <button
            type="button"
            onClick={() => {
              onSelectScope({ kind: "all" });
              onOpenChange(false);
            }}
            className={`mt-2 flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition-colors ${
              activeScope.kind === "all"
                ? "bg-[var(--surface)] font-medium text-[var(--ink)]"
                : "text-[var(--ink)] hover:bg-[var(--surface)]/70"
            }`}
          >
            <span className="flex items-center gap-2">
              <Books size={14} className="text-[var(--cobalt)]" />
              <span>All Books</span>
            </span>
            <span className="flex items-center gap-2">
              <span className="mono text-xs text-[var(--muted)]">
                {totalBooksCount}
              </span>
              {activeScope.kind === "all" && (
                <Check size={13} weight="bold" className="text-[var(--cobalt)]" />
              )}
            </span>
          </button>

          {/* Collections Section */}
          <div className="mt-3 border-t border-[var(--hairline)] pt-3">
            <div className="flex items-center justify-between px-1">
              <span className="lbl text-[10px] text-[var(--muted)]">
                COLLECTIONS
              </span>
              <button
                type="button"
                data-testid="shelf-switcher-new-collection"
                onClick={() => {
                  setCreating((v) => !v);
                  setError(null);
                }}
                className="lbl inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10.5px] text-[var(--cobalt)] hover:bg-[var(--cobalt-soft)]"
              >
                <Plus size={11} weight="bold" />
                New Collection
              </button>
            </div>

            {creating && (
              <form
                onSubmit={handleCreate}
                data-testid="shelf-switcher-create-form"
                className="mt-2 space-y-2.5 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-2.5"
              >
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Collection name (e.g. Cozy Tokyo)"
                  maxLength={60}
                  autoFocus
                  className="h-11 w-full rounded-lg border border-[var(--rule)] bg-[var(--sheet)] px-2.5 text-sm text-[var(--ink)] sm:h-9"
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
                        className="flex h-9 w-9 items-center justify-center rounded-full sm:h-7 sm:w-7"
                      >
                        <span
                          className={`h-5 w-5 rounded-full border transition-transform ${
                            newColor === sw.hex
                              ? "scale-110 border-[var(--ink)] ring-1 ring-[var(--ink)] ring-offset-1"
                              : "border-transparent opacity-80 hover:opacity-100"
                          }`}
                          style={{ backgroundColor: sw.hex }}
                        />
                      </button>
                    ))}
                  </div>
                  <button
                    type="submit"
                    disabled={saving || !newName.trim()}
                    className="lbl box-btn box-btn-solid h-10 px-3.5 text-[11px] sm:h-8 sm:px-3"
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
              <ul className="mt-1.5 space-y-0.5">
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
                          onOpenChange(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition-colors ${
                          selected
                            ? "bg-[var(--surface)] font-medium text-[var(--ink)]"
                            : "text-[var(--ink)] hover:bg-[var(--surface)]/70"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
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
                              size={13}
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
          </div>

          {/* Curated Genres Section (only active Genres with >= 1 book) */}
          {genreCounts.length > 0 && (
            <div className="mt-3 border-t border-[var(--hairline)] pt-3">
              <span className="lbl block px-1 text-[10px] text-[var(--muted)]">
                GENRES
              </span>
              <ul className="mt-1.5 space-y-0.5">
                {genreCounts.map(({ genre, count }) => {
                  const selected =
                    activeScope.kind === "genre" && activeScope.genre === genre;
                  return (
                    <li key={genre}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectScope({ kind: "genre", genre });
                          onOpenChange(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left text-sm transition-colors ${
                          selected
                            ? "bg-[var(--surface)] font-medium text-[var(--ink)]"
                            : "text-[var(--ink)] hover:bg-[var(--surface)]/70"
                        }`}
                      >
                        <span className="truncate">{genre}</span>
                        <span className="ml-2 flex shrink-0 items-center gap-2">
                          <span className="mono text-xs text-[var(--muted)]">
                            {count}
                          </span>
                          {selected && (
                            <Check
                              size={13}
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
            </div>
          )}
            </>
          )}
        </div>,
        document.body
      ))}
    </div>
  );
}
