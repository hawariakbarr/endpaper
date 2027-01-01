"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookOpenText,
  CaretDown,
  MagnifyingGlass,
  PlugsConnected,
  Sparkle
} from "@phosphor-icons/react";
import type { BookSearchCandidate } from "@/types/library";
import type { SearchStreamEvent } from "@/lib/book-lookup";

interface AddBookSearchPanelProps {
  aiConfigured: boolean;
  opdsUrl?: string;
  query: string;
  candidates: BookSearchCandidate[];
  searchNote: string | null;
  onQueryChange: (value: string) => void;
  onCandidatesChange: (candidates: BookSearchCandidate[]) => void;
  onSearchNoteChange: (note: string | null) => void;
  onErrorChange: (error: string | null) => void;
  onUpdateOpdsUrl: (opdsUrl: string) => Promise<void>;
  onSelectCandidate: (candidate: BookSearchCandidate) => void;
}

function isSearchStreamEvent(raw: unknown): raw is SearchStreamEvent {
  if (!raw || typeof raw !== "object" || !("type" in raw)) return false;
  const t = (raw as { type?: unknown }).type;
  return t === "partial" || t === "complete" || t === "error";
}

export function AddBookSearchPanel({
  aiConfigured,
  opdsUrl,
  query,
  candidates,
  searchNote,
  onQueryChange,
  onCandidatesChange,
  onSearchNoteChange,
  onErrorChange,
  onUpdateOpdsUrl,
  onSelectCandidate
}: AddBookSearchPanelProps) {
  const [searching, setSearching] = useState(false);
  const [pendingSources, setPendingSources] = useState<string[]>([]);
  const [opdsPanelOpen, setOpdsPanelOpen] = useState(false);
  const [opdsDraft, setOpdsDraft] = useState(opdsUrl || "");
  const [savingOpds, setSavingOpds] = useState(false);
  const [opdsNotice, setOpdsNotice] = useState<string | null>(null);

  const searchAbortRef = useRef<AbortController | null>(null);
  const searchRequestIdRef = useRef(0);

  useEffect(() => {
    setOpdsDraft(opdsUrl || "");
  }, [opdsUrl]);

  useEffect(() => {
    return () => {
      searchRequestIdRef.current += 1;
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
    };
  }, []);

  const applyFinalResult = (data: {
    candidates?: BookSearchCandidate[];
    aiNote?: string;
  }) => {
    const list = Array.isArray(data.candidates) ? data.candidates : [];
    onCandidatesChange(list);
    setPendingSources([]);
    if (data.aiNote) {
      onSearchNoteChange(data.aiNote);
    } else if (list.length === 0) {
      onSearchNoteChange(
        "No matching books found. Try another spelling or switch to Manual Entry."
      );
    } else if (!aiConfigured) {
      onSearchNoteChange(
        "Matched directly via Google Books & Open Library (set 9router API env for fuzzy AI matching)."
      );
    } else {
      onSearchNoteChange(null);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return;

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const reqId = ++searchRequestIdRef.current;

    onErrorChange(null);
    onSearchNoteChange(null);
    setPendingSources([]);
    setSearching(true);

    try {
      const res = await fetch("/api/books/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/x-ndjson, application/json"
        },
        body: JSON.stringify({ query: trimmedQuery }),
        signal: controller.signal
      });

      if (searchRequestIdRef.current !== reqId || controller.signal.aborted) {
        return;
      }

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errBody.error || "Search failed");
      }

      if (contentType.includes("application/x-ndjson") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let sawComplete = false;

        const processLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          let parsed: unknown;
          try {
            parsed = JSON.parse(trimmed);
          } catch {
            return;
          }
          if (!isSearchStreamEvent(parsed)) return;
          if (searchRequestIdRef.current !== reqId || controller.signal.aborted) {
            return;
          }
          if (parsed.type === "partial") {
            onCandidatesChange(parsed.candidates);
            setPendingSources(parsed.pendingSources);
          } else if (parsed.type === "complete") {
            sawComplete = true;
            applyFinalResult(parsed);
          } else if (parsed.type === "error") {
            sawComplete = true;
            throw new Error(parsed.error || "Search failed");
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (searchRequestIdRef.current !== reqId || controller.signal.aborted) {
            void reader.cancel();
            return;
          }
          if (value) {
            buffer += decoder.decode(value, { stream: !done });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            for (const line of lines) {
              processLine(line);
            }
          }
          if (done) {
            if (buffer.trim()) processLine(buffer);
            break;
          }
        }

        if (!sawComplete && searchRequestIdRef.current === reqId) {
          setPendingSources([]);
        }
        return;
      }

      const data = (await res.json()) as {
        candidates?: BookSearchCandidate[];
        aiNote?: string;
        error?: string;
      };
      if (searchRequestIdRef.current !== reqId || controller.signal.aborted) {
        return;
      }
      applyFinalResult(data);
    } catch (err) {
      if (
        searchRequestIdRef.current !== reqId ||
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return;
      }
      setPendingSources([]);
      onErrorChange(
        err instanceof Error ? err.message : "Could not search books."
      );
    } finally {
      if (searchRequestIdRef.current === reqId) {
        if (searchAbortRef.current === controller) {
          searchAbortRef.current = null;
        }
        setSearching(false);
        setPendingSources([]);
      }
    }
  };

  return (
    <div className="space-y-5">
      <form onSubmit={handleSearch} className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <MagnifyingGlass
            size={15}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--muted)]"
          />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            enterKeyHint="search"
            placeholder="Type a title, ISBN, typo, or memory (e.g. 'novel toko buku tua tokyo' or 'pachinko')..."
            className="h-11 w-full border border-[var(--rule)] bg-[var(--surface)] pr-3 pl-9 text-sm"
            autoFocus
          />
        </div>
        <button
          type="submit"
          disabled={searching || !query.trim()}
          className="lbl box-btn box-btn-cobalt h-11 min-w-[126px] shrink-0 px-5"
        >
          <Sparkle size={14} weight="fill" />
          {searching ? "FINDING..." : "FIND BOOK"}
        </button>
      </form>

      {/* Collapsible Personal OPDS Connection Helper */}
      <div
        data-testid="add-book-opds-panel"
        className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)]"
      >
        <button
          type="button"
          data-testid="add-book-opds-toggle"
          aria-expanded={opdsPanelOpen}
          onClick={() => {
            setOpdsPanelOpen((v) => !v);
            setOpdsNotice(null);
          }}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
        >
          <span className="flex min-w-0 items-center gap-2 text-xs text-[var(--ink)]">
            <PlugsConnected
              size={14}
              className={
                opdsUrl
                  ? "shrink-0 text-[var(--sage)]"
                  : "shrink-0 text-[var(--muted)]"
              }
            />
            <span className="truncate">
              {opdsUrl
                ? `Personal OPDS connected (${(() => {
                    try {
                      return new URL(opdsUrl).host;
                    } catch {
                      return opdsUrl;
                    }
                  })()})`
                : "Connect Personal OPDS (Calibre-Web, Kavita, Komga)"}
            </span>
          </span>
          <CaretDown
            size={12}
            weight="bold"
            className={`shrink-0 text-[var(--muted)] transition-transform duration-150 ease-[var(--ease-out)] ${
              opdsPanelOpen ? "rotate-180" : ""
            }`}
          />
        </button>

        {opdsPanelOpen && (
          <div
            data-testid="add-book-opds-form"
            className="space-y-2.5 border-t border-[var(--hairline)] px-3.5 py-3"
          >
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="url"
                aria-label="Personal OPDS feed URL"
                value={opdsDraft}
                onChange={(e) => setOpdsDraft(e.target.value)}
                placeholder="https://books.example.com/opds"
                className="mono h-9 min-w-0 flex-1 rounded-lg border border-[var(--rule)] bg-[var(--sheet)] px-2.5 text-xs text-[var(--ink)]"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingOpds}
                  data-testid="add-book-opds-save"
                  onClick={async () => {
                    setSavingOpds(true);
                    setOpdsNotice(null);
                    try {
                      await onUpdateOpdsUrl(opdsDraft);
                      setOpdsNotice(
                        opdsDraft.trim()
                          ? "Personal OPDS saved. Searches now include your library."
                          : "Personal OPDS disconnected."
                      );
                    } catch (err) {
                      setOpdsNotice(
                        err instanceof Error
                          ? err.message
                          : "Could not save OPDS URL."
                      );
                    } finally {
                      setSavingOpds(false);
                    }
                  }}
                  className="lbl box-btn box-btn-solid h-9 px-3.5"
                >
                  {savingOpds ? "Saving..." : "Save"}
                </button>
                {opdsUrl && (
                  <button
                    type="button"
                    disabled={savingOpds}
                    onClick={async () => {
                      setSavingOpds(true);
                      setOpdsNotice(null);
                      try {
                        setOpdsDraft("");
                        await onUpdateOpdsUrl("");
                        setOpdsNotice("Personal OPDS disconnected.");
                      } finally {
                        setSavingOpds(false);
                      }
                    }}
                    className="lbl box-btn h-9 px-3"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-[var(--muted)]">
              Calibre-Web: <span className="mono">/opds</span> · Kavita:{" "}
              <span className="mono">/api/opds/&#123;key&#125;</span> · Komga:{" "}
              <span className="mono">/opds/v1.2/catalog</span>
            </p>
            {opdsNotice && (
              <p className="text-xs text-[var(--cobalt)]">{opdsNotice}</p>
            )}
          </div>
        )}
      </div>

      {/* Reserved status row prevents layout shift while slow-tier providers finish */}
      <div
        aria-live="polite"
        data-testid="search-status-row"
        className="flex min-h-[24px] flex-wrap items-center gap-2 text-xs text-[var(--muted)]"
      >
        {searching && pendingSources.length > 0 ? (
          <>
            <span className="lbl rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-0.5 text-[10px] text-[var(--cobalt)]">
              Fast results ready
            </span>
            <span>Checking {pendingSources.join(" · ")}...</span>
          </>
        ) : searching ? (
          <span>Searching Google Books, Open Library, and catalogs...</span>
        ) : searchNote ? (
          <span>{searchNote}</span>
        ) : null}
      </div>

      {candidates.length === 0 && !searching ? (
        <div className="border border-dashed border-[var(--hairline)] px-6 py-10 text-center">
          <p className="serif text-lg text-[var(--ink)]">
            Describe a book, paste an ISBN, or type any partial title.
          </p>
          <p className="mt-1.5 text-xs text-[var(--muted)]">
            Streams fast matches from Google Books and Open Library first, then
            enriches with AI, open-access catalogs, and your Personal OPDS
            server.
          </p>
        </div>
      ) : candidates.length > 0 ? (
        <ul className="divide-y divide-[var(--hairline)] border border-[var(--hairline)] bg-[var(--surface)]">
          {candidates.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 gap-4">
                <div className="relative h-24 w-16 shrink-0 overflow-hidden border border-[var(--hairline)] bg-[var(--paper)]">
                  <div className="flex h-full items-center justify-center p-1 text-center text-[9px] text-[var(--muted)]">
                    NO COVER
                  </div>
                  {item.coverUrl && (
                    <img
                      src={item.coverUrl}
                      alt={`Cover of ${item.title}`}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                      className="absolute inset-0 z-10 h-full w-full object-cover"
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="serif text-lg leading-snug font-normal [overflow-wrap:anywhere]">
                    {item.title}
                  </h3>
                  <p className="lbl mt-0.5 whitespace-normal text-[var(--cobalt)] [overflow-wrap:anywhere]">
                    {[
                      item.authors.join(", "),
                      item.publishedYear ? String(item.publishedYear) : "",
                      item.pageCount ? `${item.pageCount}P` : ""
                    ]
                      .filter(Boolean)
                      .join(" / ") || "Unknown Author"}
                  </p>
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
                    {item.synopsis}
                  </p>
                  {item.confidenceNote && (
                    <p className="mt-1.5 text-[11px] italic text-[var(--cobalt)] [overflow-wrap:anywhere]">
                      {item.confidenceNote}
                    </p>
                  )}
                  {item.ebookMatches && item.ebookMatches.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {item.ebookMatches.map((m) => (
                        <span
                          key={m.downloadUrl}
                          title={m.label}
                          className="lbl inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--sage-soft)] px-2.5 py-1 text-[10px] text-[var(--sage)]"
                        >
                          <BookOpenText size={11} className="shrink-0" />
                          <span className="truncate">{m.label}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSelectCandidate(item)}
                className="lbl box-btn box-btn-cobalt shrink-0 self-start sm:self-center"
              >
                SELECT
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
