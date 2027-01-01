"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Sparkle, SlidersHorizontal, X } from "@phosphor-icons/react";
import type { Book, Collection } from "@/types/library";
import type { AutoCategorizePreview } from "@/lib/auto-categorize";

interface AutoCategorizeModalProps {
  open: boolean;
  aiConfigured: boolean;
  onClose: () => void;
  onApplied: (result: {
    books: Book[];
    collections: Collection[];
    appliedGenres: number;
    appliedCollections: number;
  }) => void;
}

export function AutoCategorizeModal({
  open,
  aiConfigured,
  onClose,
  onApplied
}: AutoCategorizeModalProps) {
  const [useAi, setUseAi] = useState(aiConfigured);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<AutoCategorizePreview | null>(null);
  const [selectedGenreIds, setSelectedGenreIds] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedCollectionNames, setSelectedCollectionNames] = useState<
    Set<string>
  >(() => new Set());

  const runPreview = useCallback(async (withAi: boolean) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/books/auto-categorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "preview",
          useAi: withAi,
          includeCollections: true
        })
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      const data = (await res.json()) as AutoCategorizePreview;
      setPreview(data);
      setSelectedGenreIds(new Set(data.genreUpdates.map((g) => g.bookId)));
      setSelectedCollectionNames(
        new Set(data.collectionSuggestions.map((c) => c.name))
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not analyze your shelf."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setUseAi(aiConfigured);
    void runPreview(aiConfigured);
  }, [open, aiConfigured, runPreview]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const toggleGenre = (bookId: string) => {
    setSelectedGenreIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };

  const toggleCollection = (name: string) => {
    setSelectedCollectionNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const totalSelected = selectedGenreIds.size + selectedCollectionNames.size;

  const handleApply = async () => {
    if (!preview || totalSelected === 0) return;
    setApplying(true);
    setError(null);
    try {
      const genreUpdates = preview.genreUpdates
        .filter((g) => selectedGenreIds.has(g.bookId))
        .map((g) => ({ bookId: g.bookId, genre: g.suggestedGenre }));

      const collections = preview.collectionSuggestions
        .filter((c) => selectedCollectionNames.has(c.name))
        .map((c) => ({
          name: c.name,
          color: c.color,
          existingCollectionId: c.existingCollectionId,
          bookIds: c.bookIds
        }));

      const res = await fetch("/api/books/auto-categorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "apply",
          genreUpdates,
          collections
        })
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Apply failed (${res.status})`);
      }
      const data = (await res.json()) as {
        books: Book[];
        collections: Collection[];
        appliedGenres: number;
        appliedCollections: number;
      };
      onApplied(data);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save changes."
      );
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      data-modal="true"
      data-testid="auto-categorize-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auto-categorize-heading"
      className="motion-backdrop fixed inset-0 z-[85] flex items-center justify-center bg-black/35 p-3 backdrop-blur-xs sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="motion-sheet flex max-h-[86dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--rule)] bg-[var(--sheet)] shadow-[var(--shadow-card)]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--hairline)] px-5 py-4">
          <div className="min-w-0">
            <span className="lbl text-[10px] text-[var(--cobalt)]">
              SHELF ORGANIZER
            </span>
            <h2
              id="auto-categorize-heading"
              className="serif mt-0.5 text-xl font-normal text-[var(--ink)]"
            >
              Auto-Categorize Shelf
            </h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Review suggested genres and themed collections before saving.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close auto-categorize modal"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
          >
            <X size={15} weight="bold" />
          </button>
        </div>

        {/* Mode toggle bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--paper)]/60 px-5 py-2.5">
          <div className="inline-flex rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5">
            <button
              type="button"
              data-testid="auto-cat-mode-rules"
              disabled={loading}
              onClick={() => {
                setUseAi(false);
                void runPreview(false);
              }}
              className={`lbl inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[10.5px] transition-colors ${
                !useAi
                  ? "bg-[var(--ink)] text-[var(--sheet)]"
                  : "text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              <SlidersHorizontal size={12} />
              Instant Rules
            </button>
            <button
              type="button"
              data-testid="auto-cat-mode-ai"
              disabled={loading || !aiConfigured}
              title={
                aiConfigured
                  ? "Use configured AI model for deeper genre & theme grouping"
                  : "AI API key is not configured on this server"
              }
              onClick={() => {
                setUseAi(true);
                void runPreview(true);
              }}
              className={`lbl inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[10.5px] transition-colors disabled:opacity-45 ${
                useAi
                  ? "bg-[var(--cobalt)] text-white"
                  : "text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              <Sparkle size={12} weight="fill" />
              AI + Rules
            </button>
          </div>

          {preview && !loading && (
            <span className="mono text-[11px] text-[var(--muted)]">
              {preview.scannedBooksCount} books ·{" "}
              {preview.usedAi ? `AI (${preview.modelName || "active"})` : "Rules"}
            </span>
          )}
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
            >
              {error}
            </div>
          )}

          {preview?.fallbackNote && !loading && (
            <p className="mb-3 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--muted)]">
              {preview.fallbackNote}
            </p>
          )}

          {loading ? (
            <div className="py-12 text-center">
              <p className="serif text-base text-[var(--ink)]">
                {useAi
                  ? "Analyzing titles, authors, and themes..."
                  : "Checking book metadata rules..."}
              </p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Nothing changes until you click Apply.
              </p>
            </div>
          ) : preview &&
            preview.genreUpdates.length === 0 &&
            preview.collectionSuggestions.length === 0 ? (
            <div className="py-12 text-center">
              <p className="serif text-lg text-[var(--ink)]">
                Your shelf is already neatly categorized.
              </p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Every book has a clear genre and no new multi-book groupings are
                needed right now.
              </p>
            </div>
          ) : preview ? (
            <div className="space-y-6">
              {preview.genreUpdates.length > 0 && (
                <section>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="lbl text-[10.5px] text-[var(--muted)]">
                      GENRE UPDATES ({preview.genreUpdates.length})
                    </h3>
                  </div>
                  <ul className="divide-y divide-[var(--hairline)] rounded-xl border border-[var(--hairline)] bg-[var(--paper)]/45">
                    {preview.genreUpdates.map((item) => {
                      const checked = selectedGenreIds.has(item.bookId);
                      return (
                        <li key={item.bookId}>
                          <button
                            type="button"
                            onClick={() => toggleGenre(item.bookId)}
                            className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--surface)]/70"
                          >
                            <span
                              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                checked
                                  ? "border-[var(--cobalt)] bg-[var(--cobalt)] text-white"
                                  : "border-[var(--rule)] bg-[var(--sheet)]"
                              }`}
                            >
                              {checked && <Check size={10} weight="bold" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                <span className="serif text-sm text-[var(--ink)]">
                                  {item.title}
                                </span>
                                <span className="mono text-[10.5px] text-[var(--muted)]">
                                  {item.currentGenre || "Unset"} →{" "}
                                  <strong className="font-medium text-[var(--cobalt)]">
                                    {item.suggestedGenre}
                                  </strong>
                                </span>
                              </div>
                              <p className="mt-0.5 text-[11.5px] text-[var(--muted)]">
                                {item.reason}
                              </p>
                            </div>
                            <span className="lbl shrink-0 rounded-full border border-[var(--hairline)] bg-[var(--sheet)] px-2 py-0.5 text-[9px] text-[var(--muted)]">
                              {item.source === "ai" ? "AI" : "RULES"}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {preview.collectionSuggestions.length > 0 && (
                <section>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="lbl text-[10.5px] text-[var(--muted)]">
                      SUGGESTED COLLECTIONS (
                      {preview.collectionSuggestions.length})
                    </h3>
                  </div>
                  <ul className="divide-y divide-[var(--hairline)] rounded-xl border border-[var(--hairline)] bg-[var(--paper)]/45">
                    {preview.collectionSuggestions.map((col) => {
                      const checked = selectedCollectionNames.has(col.name);
                      return (
                        <li key={col.name}>
                          <button
                            type="button"
                            onClick={() => toggleCollection(col.name)}
                            className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--surface)]/70"
                          >
                            <span
                              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                checked
                                  ? "border-[var(--cobalt)] bg-[var(--cobalt)] text-white"
                                  : "border-[var(--rule)] bg-[var(--sheet)]"
                              }`}
                            >
                              {checked && <Check size={10} weight="bold" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: col.color }}
                                />
                                <span className="serif text-sm text-[var(--ink)]">
                                  {col.name}
                                </span>
                                <span className="mono text-[10.5px] text-[var(--muted)]">
                                  +{col.bookIds.length}{" "}
                                  {col.bookIds.length === 1 ? "book" : "books"}
                                </span>
                              </div>
                              <p className="mt-0.5 text-[11.5px] text-[var(--muted)]">
                                {col.reason}
                              </p>
                            </div>
                            <span className="lbl shrink-0 rounded-full border border-[var(--hairline)] bg-[var(--sheet)] px-2 py-0.5 text-[9px] text-[var(--muted)]">
                              {col.existingCollectionId ? "ADD TO" : "NEW"}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] bg-[var(--paper)]/50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="lbl box-btn h-9 px-3.5 text-[11px]"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="auto-cat-apply-btn"
            disabled={loading || applying || totalSelected === 0}
            onClick={() => void handleApply()}
            className="lbl box-btn box-btn-solid h-9 px-4 text-[11px] disabled:opacity-45"
          >
            {applying
              ? "Applying..."
              : `Apply Selected (${totalSelected})`}
          </button>
        </div>
      </div>
    </div>
  );
}
