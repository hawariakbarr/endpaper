"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowsClockwise,
  BookOpen,
  DownloadSimple,
  MagnifyingGlass,
  Quotes,
  Sparkle,
  X
} from "@phosphor-icons/react";
import type {
  Book,
  JournalPage,
  ReaderAnnotation
} from "@/types/library";
import {
  collectCommonplaceEntries,
  formatLibraryCommonplaceMarkdown,
  pickDailyResurfaceEntries,
  searchCommonplaceEntries,
  type CommonplaceEntry,
  type ReadNextCandidate,
  type ReadNextMood
} from "@/lib/commonplace";

interface CommonplaceModalProps {
  open: boolean;
  books: Book[];
  journalPages: JournalPage[];
  readerAnnotations?: ReaderAnnotation[];
  aiConfigured: boolean;
  onClose: () => void;
  onOpenBook: (
    book: Book,
    initialPageId?: string,
    initialView?: "read" | "notes" | "journal"
  ) => void;
}

type ModalTab = "review" | "ask" | "next";

const MOOD_PRESETS: Array<{ id: ReadNextMood; label: string }> = [
  { id: "match_favorites", label: "Match My Favorites" },
  { id: "short_light", label: "Short & Light" },
  { id: "cozy_evening", label: "Cozy Evening" },
  { id: "deep_immersion", label: "Deep Immersion" }
];

export function CommonplaceModal({
  open,
  books,
  journalPages,
  readerAnnotations = [],
  aiConfigured,
  onClose,
  onOpenBook
}: CommonplaceModalProps) {
  const [tab, setTab] = useState<ModalTab>("review");
  const [query, setQuery] = useState("");
  const [bookFilter, setBookFilter] = useState<string>("all");
  const [shuffleNonce, setShuffleNonce] = useState(0);

  // Ask Your Library state
  const [question, setQuestion] = useState("");
  const [askLoading, setAskLoading] = useState(false);
  const [askResult, setAskResult] = useState<{
    usedAi: boolean;
    modelName?: string;
    answer: string;
    citations: Array<{
      entryId: string;
      bookId: string;
      bookTitle: string;
      location?: string;
      excerpt: string;
    }>;
  } | null>(null);
  const [askError, setAskError] = useState<string | null>(null);

  // What Should I Read Next state
  const [mood, setMood] = useState<ReadNextMood>("match_favorites");
  const [moodPrompt, setMoodPrompt] = useState("");
  const [recLoading, setRecLoading] = useState(false);
  const [recResult, setRecResult] = useState<{
    usedAi: boolean;
    modelName?: string;
    recommendations: ReadNextCandidate[];
    note?: string;
  } | null>(null);
  const [recError, setRecError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const allEntries = useMemo(
    () => collectCommonplaceEntries(books, journalPages, readerAnnotations),
    [books, journalPages, readerAnnotations]
  );

  const booksWithEntries = useMemo(() => {
    const ids = new Set(allEntries.map((e) => e.bookId));
    return books.filter((b) => ids.has(b.id));
  }, [books, allEntries]);

  const bookById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);

  const dailyResurface = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return pickDailyResurfaceEntries(
      allEntries,
      4,
      `${today}:${shuffleNonce}`
    );
  }, [allEntries, shuffleNonce]);

  const filteredEntries = useMemo(
    () =>
      searchCommonplaceEntries(allEntries, query, {
        bookId: bookFilter,
        limit: 60
      }),
    [allEntries, query, bookFilter]
  );

  if (!open) return null;

  const handleExportMarkdown = () => {
    const md = formatLibraryCommonplaceMarkdown(
      books,
      journalPages,
      readerAnnotations,
      { bookId: bookFilter }
    );
    const targetBook = bookFilter !== "all" ? bookById.get(bookFilter) : null;
    const slug = targetBook
      ? targetBook.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 40)
      : "endpaper-commonplace";
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug || "endpaper-notes"}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleOpenEntry = (entry: CommonplaceEntry) => {
    const book = bookById.get(entry.bookId);
    if (!book) return;
    onClose();
    if (entry.kind === "journal" || entry.kind === "quote") {
      onOpenBook(book, entry.pageId, "journal");
    } else {
      onOpenBook(book, undefined, "notes");
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 2 || askLoading) return;
    setAskLoading(true);
    setAskError(null);
    try {
      const res = await fetch("/api/library/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "ask", question: q })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not query library.");
      setAskResult(data);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setAskLoading(false);
    }
  };

  const handleRecommend = async (nextMood: ReadNextMood = mood) => {
    setMood(nextMood);
    setRecLoading(true);
    setRecError(null);
    try {
      const res = await fetch("/api/library/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "recommend",
          mood: nextMood,
          prompt: moodPrompt.trim() || undefined
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not generate picks.");
      setRecResult(data);
    } catch (err) {
      setRecError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setRecLoading(false);
    }
  };

  return (
    <div
      data-modal="true"
      data-testid="commonplace-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="commonplace-modal-heading"
      className="motion-backdrop fixed inset-0 z-[85] flex items-center justify-center bg-black/40 p-2 backdrop-blur-xs sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="motion-sheet flex h-[min(90dvh,840px)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--rule)] bg-[var(--paper)] shadow-[var(--shadow-card)]">
        {/* Header */}
        <header className="shrink-0 border-b border-[var(--rule)] bg-[var(--sheet)] px-4 py-3.5 sm:px-6">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <span className="lbl text-[10px] tracking-[0.14em] text-[var(--cobalt)]">
                COMMONPLACE & LIBRARY AI
              </span>
              <h2
                id="commonplace-modal-heading"
                className="serif truncate text-xl font-normal text-[var(--ink)] sm:text-2xl"
              >
                Notes, Highlights & Next Reads
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="commonplace-export-md"
                onClick={handleExportMarkdown}
                className="lbl box-btn h-8 gap-1.5 px-3 text-[10.5px]"
                title="Download Markdown ready for Obsidian or Notion"
              >
                <DownloadSimple size={13} weight="bold" />
                <span className="hidden sm:inline">Export .md</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close commonplace modal"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--paper)] text-[var(--muted)] hover:text-[var(--ink)]"
              >
                <X size={15} weight="bold" />
              </button>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Commonplace sections"
            className="mt-3 inline-flex rounded-full border border-[var(--hairline)] bg-[var(--paper)] p-0.5"
          >
            {(
              [
                { id: "review", label: `Commonplace (${allEntries.length})` },
                { id: "ask", label: "Ask Library" },
                { id: "next", label: "What Next?" }
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                data-testid={`commonplace-tab-${t.id}`}
                onClick={() => {
                  setTab(t.id);
                  if (t.id === "next" && !recResult && !recLoading) {
                    void handleRecommend(mood);
                  }
                }}
                className={`lbl h-7 rounded-full px-3 text-[10.5px] transition-colors ${
                  tab === t.id
                    ? "bg-[var(--ink)] text-[var(--sheet)]"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </header>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          {tab === "review" && (
            <div className="space-y-6">
              {/* Daily Resurface */}
              {dailyResurface.length > 0 && !query.trim() && bookFilter === "all" && (
                <section>
                  <div className="flex items-center justify-between gap-2">
                    <span className="lbl text-[10px] text-[var(--cobalt)]">
                      DAILY RESURFACE · {dailyResurface.length} SAVED PASSAGES
                    </span>
                    <button
                      type="button"
                      data-testid="commonplace-shuffle-btn"
                      onClick={() => setShuffleNonce((n) => n + 1)}
                      className="lbl inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
                    >
                      <ArrowsClockwise size={12} />
                      Shuffle
                    </button>
                  </div>
                  <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {dailyResurface.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => handleOpenEntry(entry)}
                        className="group flex flex-col justify-between rounded-xl border border-[var(--rule)] bg-[var(--sheet)] p-4 text-left transition-colors hover:border-[var(--cobalt)]/50"
                      >
                        <div className="flex gap-2.5">
                          <Quotes
                            size={14}
                            weight="fill"
                            className="mt-1 shrink-0 text-[var(--cobalt)]/75"
                          />
                          <p className="serif line-clamp-4 text-[15px] leading-relaxed italic text-[var(--ink)]">
                            &ldquo;{entry.text}&rdquo;
                          </p>
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--hairline)] pt-2">
                          <span className="mono truncate text-[10px] text-[var(--muted)]">
                            {entry.bookTitle}
                            {entry.location ? ` · ${entry.location}` : ""}
                          </span>
                          <ArrowRight
                            size={12}
                            className="shrink-0 text-[var(--muted)] opacity-0 transition-opacity group-hover:opacity-100"
                          />
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Filter & Search All Notes */}
              <section>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[200px] flex-1">
                    <MagnifyingGlass
                      size={14}
                      className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--muted)]"
                    />
                    <input
                      type="search"
                      data-testid="commonplace-search-input"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search highlights, quotes, or journal notes..."
                      className="stationery-input h-9 w-full pr-3 pl-8 text-xs"
                    />
                  </div>
                  <select
                    aria-label="Filter commonplace by book"
                    value={bookFilter}
                    onChange={(e) => setBookFilter(e.target.value)}
                    className="stationery-input h-9 max-w-[220px] px-3 text-xs"
                  >
                    <option value="all">All books ({allEntries.length})</option>
                    {booksWithEntries.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                      </option>
                    ))}
                  </select>
                </div>

                {filteredEntries.length === 0 ? (
                  <div className="mt-5 rounded-2xl border border-dashed border-[var(--rule)] bg-[var(--sheet)]/70 p-10 text-center">
                    <p className="serif text-base text-[var(--ink)]">
                      {allEntries.length === 0
                        ? "No highlights or notes saved yet."
                        : "No passages match that filter."}
                    </p>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      Highlight lines in the reader or write inside a book
                      journal to build your commonplace book.
                    </p>
                  </div>
                ) : (
                  <ul className="mt-4 divide-y divide-[var(--hairline)] rounded-2xl border border-[var(--rule)] bg-[var(--sheet)]">
                    {filteredEntries.map((entry) => (
                      <li key={entry.id}>
                        <button
                          type="button"
                          onClick={() => handleOpenEntry(entry)}
                          className="block w-full px-4 py-3.5 text-left transition-colors hover:bg-[var(--paper)]/60"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="lbl text-[9.5px] text-[var(--cobalt)]">
                              {entry.bookTitle}
                              {entry.location ? ` · ${entry.location}` : ""}
                            </span>
                            <span className="mono rounded-full bg-[var(--surface)] px-2 py-0.5 text-[9.5px] uppercase text-[var(--muted)]">
                              {entry.kind}
                            </span>
                          </div>
                          <p
                            className={`serif mt-1.5 text-[15px] leading-relaxed text-[var(--ink)] ${
                              entry.kind === "journal" ? "" : "italic"
                            }`}
                          >
                            {entry.kind === "journal"
                              ? entry.text
                              : `“${entry.text}”`}
                          </p>
                          {entry.notes.length > 0 && (
                            <p className="mt-1.5 text-xs text-[var(--muted)]">
                              Note: {entry.notes[0]}
                            </p>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}

          {tab === "ask" && (
            <div className="mx-auto max-w-2xl space-y-5">
              <div>
                <h3 className="serif text-lg font-normal text-[var(--ink)]">
                  Ask Your Library
                </h3>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Ask a question across your saved highlights, quotes, and
                  journal entries.{" "}
                  {aiConfigured
                    ? "Uses your configured AI model with exact book citations."
                    : "Runs instant local keyword matching."}
                </p>
              </div>

              <form onSubmit={(e) => void handleAsk(e)} className="flex gap-2">
                <input
                  value={question}
                  data-testid="ask-library-input"
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="e.g. What did I highlight about solitude, memory, or habits?"
                  className="stationery-input h-10 min-w-0 flex-1 px-3.5 text-sm"
                />
                <button
                  type="submit"
                  data-testid="ask-library-submit"
                  disabled={askLoading || question.trim().length < 2}
                  className="lbl box-btn box-btn-solid h-10 shrink-0 px-4 text-[11px] disabled:opacity-45"
                >
                  <Sparkle size={13} weight="fill" />
                  {askLoading ? "Thinking..." : "Ask"}
                </button>
              </form>

              {askError && (
                <p role="alert" className="text-xs text-[var(--danger)]">
                  {askError}
                </p>
              )}

              {askResult && (
                <div
                  data-testid="ask-library-answer"
                  className="space-y-4 rounded-2xl border border-[var(--rule)] bg-[var(--sheet)] p-5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="lbl text-[10px] text-[var(--cobalt)]">
                      LIBRARIAN ANSWER
                    </span>
                    <span className="mono text-[10px] text-[var(--muted)]">
                      {askResult.usedAi
                        ? `AI · ${askResult.modelName || "configured"}`
                        : "Local Match"}
                    </span>
                  </div>
                  <p className="serif whitespace-pre-line text-[16px] leading-relaxed text-[var(--ink)]">
                    {askResult.answer}
                  </p>

                  {askResult.citations.length > 0 && (
                    <div className="border-t border-[var(--hairline)] pt-3">
                      <span className="lbl block text-[9.5px] text-[var(--muted)]">
                        CITED PASSAGES
                      </span>
                      <ul className="mt-2 space-y-2">
                        {askResult.citations.map((c) => {
                          const book = bookById.get(c.bookId);
                          return (
                            <li
                              key={c.entryId}
                              className="rounded-xl border border-[var(--hairline)] bg-[var(--paper)]/60 p-3"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="lbl text-[10px] text-[var(--ink)]">
                                  {c.bookTitle}
                                  {c.location ? ` · ${c.location}` : ""}
                                </span>
                                {book && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onOpenBook(book, undefined, "notes");
                                    }}
                                    className="lbl text-[10px] text-[var(--cobalt)] hover:underline"
                                  >
                                    Open book
                                  </button>
                                )}
                              </div>
                              <p className="serif mt-1 text-sm italic text-[var(--muted)]">
                                &ldquo;{c.excerpt}&rdquo;
                              </p>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === "next" && (
            <div className="mx-auto max-w-2xl space-y-5">
              <div>
                <h3 className="serif text-lg font-normal text-[var(--ink)]">
                  What Should I Read Next?
                </h3>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Curated from your own Want to Read and Paused shelves.
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {MOOD_PRESETS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    data-testid={`read-next-mood-${m.id}`}
                    disabled={recLoading}
                    onClick={() => void handleRecommend(m.id)}
                    className={`lbl h-8 rounded-full border px-3 text-[10.5px] transition-colors ${
                      mood === m.id
                        ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                        : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRecommend("custom");
                }}
                className="flex gap-2"
              >
                <input
                  value={moodPrompt}
                  onChange={(e) => setMoodPrompt(e.target.value)}
                  placeholder="Optional mood note (e.g. quiet rainy weekend, Japanese novel)..."
                  className="stationery-input h-9 min-w-0 flex-1 px-3 text-xs"
                />
                <button
                  type="submit"
                  disabled={recLoading}
                  className="lbl box-btn h-9 shrink-0 px-3.5 text-[10.5px]"
                >
                  {recLoading ? "Picking..." : "Refresh Picks"}
                </button>
              </form>

              {recError && (
                <p role="alert" className="text-xs text-[var(--danger)]">
                  {recError}
                </p>
              )}

              {recLoading ? (
                <p className="py-8 text-center text-xs text-[var(--muted)]">
                  Scanning your Want to Read shelf...
                </p>
              ) : recResult && recResult.recommendations.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--rule)] bg-[var(--sheet)]/70 p-8 text-center">
                  <p className="serif text-base text-[var(--ink)]">
                    {recResult.note || "No Want to Read books found yet."}
                  </p>
                </div>
              ) : recResult ? (
                <div
                  data-testid="read-next-results"
                  className="space-y-3"
                >
                  {recResult.recommendations.map((rec) => {
                    const full = bookById.get(rec.bookId);
                    return (
                      <div
                        key={rec.bookId}
                        className="flex items-center gap-4 rounded-2xl border border-[var(--rule)] bg-[var(--sheet)] p-4"
                      >
                        <div
                          className="cloth-texture flex h-16 w-11 shrink-0 items-center justify-center rounded-[3px] shadow-xs"
                          style={{
                            backgroundColor: rec.spineColor,
                            color: rec.spineTextColor
                          }}
                        >
                          <span className="serif text-lg">
                            {(rec.title.trim()[0] || "B").toUpperCase()}
                          </span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <h4 className="serif truncate text-base font-normal text-[var(--ink)]">
                            {rec.title}
                          </h4>
                          <p className="mono text-[10.5px] text-[var(--muted)]">
                            {rec.authors.join(", ")}
                            {rec.genre ? ` · ${rec.genre}` : ""}
                            {rec.pageCount ? ` · ${rec.pageCount}p` : ""}
                          </p>
                          <p className="mt-1 text-xs text-[var(--ink)]/85">
                            {rec.reason}
                          </p>
                        </div>
                        {full && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenBook(full, undefined, "read");
                            }}
                            className="lbl box-btn h-9 shrink-0 gap-1.5 px-3 text-[10.5px]"
                          >
                            <BookOpen size={13} />
                            Open
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
