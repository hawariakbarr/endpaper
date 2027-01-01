"use client";

import type { FormEvent, RefObject } from "react";
import {
  BookmarkSimple,
  CaretLeft,
  CaretRight,
  Eye,
  EyeSlash,
  MagnifyingGlass,
  NotePencil,
  SpeakerHigh,
  Translate,
  Trash,
  X
} from "@phosphor-icons/react";
import type {
  AnnotationColor,
  Book,
  BookQuote,
  ReaderAnnotation
} from "@/types/library";
import type { DictionaryLookupResult } from "@/lib/dictionary";
import type { InBookSearchHit } from "@/lib/in-book-search";
import {
  getAnnotationNotes,
  getAnnotationStyleKind,
  groupAnnotationsByLocation
} from "@/lib/reader-annotations";
import type { ReaderBookmark } from "@/lib/reader-bookmarks";
import type { ReaderPrefs, ReaderTheme } from "@/lib/reader-prefs";
import {
  ANNOTATION_PALETTE,
  getAnnotationStyle,
  type ReaderDrawerTab,
  type TocItem
} from "@/components/reader/reader-constants";

export interface ReaderDrawerProps {
  book: Book;
  readerTheme: ReaderTheme;
  readerPrefs: ReaderPrefs;
  drawerTab: ReaderDrawerTab;
  tocItems: TocItem[];
  annotations: ReaderAnnotation[];
  bookmarks: ReaderBookmark[];
  savedQuotes: BookQuote[];
  currentEpubCfi: string;
  hasCurrentBookmark: boolean;
  drawerShowNotes: boolean;
  highlightFilterColor: AnnotationColor | "all";
  highlightNotesOnly: boolean;
  inBookSearchInputRef: RefObject<HTMLInputElement | null>;
  inBookSearchQuery: string;
  inBookSearching: boolean;
  inBookSearchDone: boolean;
  inBookSearchHits: InBookSearchHit[];
  activeSearchMatchIndex: number;
  dictionaryInputRef: RefObject<HTMLInputElement | null>;
  dictionaryQuery: string;
  dictionaryLoading: boolean;
  dictionaryError: string | null;
  dictionaryResult: DictionaryLookupResult | null;
  dictionaryTranslateToId: boolean;
  dictionarySavingNote: boolean;
  canSaveDictionaryNote: boolean;
  onSetDrawerTab: (tab: ReaderDrawerTab) => void;
  onClose: () => void;
  onSelectChapter: (href: string) => void;
  onUpdatePrefs: (patch: Partial<ReaderPrefs>) => void;
  onToggleDrawerShowNotes: () => void;
  onResetHighlightFilters: () => void;
  onToggleHighlightNotesOnly: () => void;
  onToggleHighlightFilterColor: (color: AnnotationColor) => void;
  onJumpToAnnotation: (ann: ReaderAnnotation) => void;
  onPromoteAnnotationToQuote: (ann: ReaderAnnotation) => void;
  onDeleteAnnotation?: (annotationId: string) => void;
  onToggleCurrentBookmark: () => void;
  onJumpToLocation: (target: { cfi?: string; pageNumber?: number }) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
  onSearchQueryChange: (value: string) => void;
  onRunInBookSearch: (e: FormEvent) => void;
  onStepSearchMatch: (delta: 1 | -1) => void;
  onJumpToSearchHit: (idx: number) => void;
  onDictionaryQueryChange: (value: string) => void;
  onLookupDictionary: (query: string, translateToId?: boolean) => void;
  onToggleDictionaryTranslate: () => void;
  onSaveDictionaryNote: () => void;
  onPlayDictionaryAudio: () => void;
}

export function ReaderDrawer({
  book,
  readerTheme,
  readerPrefs,
  drawerTab,
  tocItems,
  annotations,
  bookmarks,
  savedQuotes,
  currentEpubCfi,
  hasCurrentBookmark,
  drawerShowNotes,
  highlightFilterColor,
  highlightNotesOnly,
  inBookSearchInputRef,
  inBookSearchQuery,
  inBookSearching,
  inBookSearchDone,
  inBookSearchHits,
  activeSearchMatchIndex,
  dictionaryInputRef,
  dictionaryQuery,
  dictionaryLoading,
  dictionaryError,
  dictionaryResult,
  dictionaryTranslateToId,
  dictionarySavingNote,
  canSaveDictionaryNote,
  onSetDrawerTab,
  onClose,
  onSelectChapter,
  onUpdatePrefs,
  onToggleDrawerShowNotes,
  onResetHighlightFilters,
  onToggleHighlightNotesOnly,
  onToggleHighlightFilterColor,
  onJumpToAnnotation,
  onPromoteAnnotationToQuote,
  onDeleteAnnotation,
  onToggleCurrentBookmark,
  onJumpToLocation,
  onDeleteBookmark,
  onSearchQueryChange,
  onRunInBookSearch,
  onStepSearchMatch,
  onJumpToSearchHit,
  onDictionaryQueryChange,
  onLookupDictionary,
  onToggleDictionaryTranslate,
  onSaveDictionaryNote,
  onPlayDictionaryAudio
}: ReaderDrawerProps) {
  return (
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
              onClick={() => onSetDrawerTab("chapters")}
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
            onClick={() => onSetDrawerTab("highlights")}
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
            onClick={() => onSetDrawerTab("bookmarks")}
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
            onClick={() => onSetDrawerTab("quotes")}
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
            onClick={() => onSetDrawerTab("search")}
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
            onClick={() => onSetDrawerTab("dictionary")}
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
          onClick={onClose}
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
                  onClick={() => onSelectChapter(item.href)}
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
                  onUpdatePrefs({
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
                  onClick={onToggleDrawerShowNotes}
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
                  onClick={onResetHighlightFilters}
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
                  onClick={onToggleHighlightNotesOnly}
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
                    onClick={() => onToggleHighlightFilterColor(c.id)}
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
                No highlights yet. Select any passage in the book to highlight
                in color or add a hidden reading note.
              </p>
            ) : (
              (() => {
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
                const drawerGroups = groupAnnotationsByLocation(drawerFiltered);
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
                                      onClick={() => onJumpToAnnotation(ann)}
                                      className="lbl rounded-full bg-[var(--cobalt-soft)] px-2.5 py-0.5 text-[10px] text-[var(--cobalt)] hover:bg-[var(--cobalt)] hover:text-white"
                                    >
                                      Jump
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onPromoteAnnotationToQuote(ann)
                                      }
                                      className="lbl rounded-full border border-[var(--hairline)] px-2 py-0.5 text-[10px] text-[var(--ink)] hover:border-[var(--cobalt)]"
                                      title="Save to Quotes"
                                    >
                                      Quote
                                    </button>
                                    {onDeleteAnnotation && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onDeleteAnnotation(ann.id)
                                        }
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
              })()
            )}
          </div>
        )}

        {drawerTab === "bookmarks" && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={onToggleCurrentBookmark}
              disabled={book.ebookFormat === "epub" && !currentEpubCfi}
              className="lbl box-btn w-full justify-center py-2 text-[10.5px]"
            >
              <BookmarkSimple
                size={13}
                weight={hasCurrentBookmark ? "fill" : "regular"}
              />
              {hasCurrentBookmark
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
                    No bookmarks yet. Tap the bookmark icon on any page to save
                    your place.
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
                          onJumpToLocation({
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
                        onClick={() => onDeleteBookmark(bm.id)}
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
                No saved quotes yet. Highlight any passage in the reader to save
                it here and in your journal.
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
                              onJumpToLocation({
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
            <form onSubmit={onRunInBookSearch} className="flex gap-1.5">
              <input
                ref={inBookSearchInputRef}
                type="search"
                value={inBookSearchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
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
                      onClick={() => onStepSearchMatch(-1)}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--hairline)] text-[var(--ink)] hover:border-[var(--cobalt)]"
                    >
                      <CaretLeft size={13} />
                    </button>
                    <button
                      type="button"
                      data-testid="search-next-match"
                      aria-label="Next match"
                      onClick={() => onStepSearchMatch(1)}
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
                          onClick={() => onJumpToSearchHit(idx)}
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
                onLookupDictionary(dictionaryQuery);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                ref={dictionaryInputRef}
                type="search"
                maxLength={500}
                value={dictionaryQuery}
                onChange={(e) => onDictionaryQueryChange(e.target.value)}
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
                onClick={onToggleDictionaryTranslate}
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
                  No definition found for &ldquo;{dictionaryResult.query}
                  &rdquo;.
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
                          !canSaveDictionaryNote || dictionarySavingNote
                        }
                        onClick={onSaveDictionaryNote}
                        className="lbl box-btn h-8 w-full justify-center text-[10px] disabled:opacity-50"
                      >
                        <NotePencil size={13} />
                        {dictionarySavingNote ? "Saving..." : "Save to Notes"}
                      </button>
                      {!canSaveDictionaryNote && (
                        <p className="text-[10px] text-[var(--muted)]">
                          Select a word or passage in the book to save this
                          note.
                        </p>
                      )}
                    </div>
                  </div>

                  {dictionaryResult.sentenceExplanation.keyWords.length > 0 && (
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
                                onDictionaryQueryChange(kw.word);
                                onLookupDictionary(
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
                          onClick={onPlayDictionaryAudio}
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
                        disabled={
                          !canSaveDictionaryNote || dictionarySavingNote
                        }
                        onClick={onSaveDictionaryNote}
                        className="lbl box-btn h-8 w-full justify-center text-[10px] disabled:opacity-50"
                      >
                        <NotePencil size={13} />
                        {dictionarySavingNote ? "Saving..." : "Save to Notes"}
                      </button>
                      {!canSaveDictionaryNote && (
                        <p className="text-[10px] text-[var(--muted)]">
                          Select a word or passage in the book to save this
                          note.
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
                Select a word or sentence in the book and tap Define or Explain,
                or type above.
              </p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
