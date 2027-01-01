"use client";

import { useMemo, useState } from "react";
import {
  ArrowSquareOut,
  Check,
  Copy,
  DownloadSimple,
  Eye,
  EyeSlash,
  HighlighterCircle,
  MagnifyingGlass,
  Notebook,
  PencilSimple,
  Plus,
  Quotes,
  TextUnderline,
  Trash
} from "@phosphor-icons/react";
import type {
  AnnotationColor,
  AnnotationStyle,
  Book,
  ReaderAnnotation
} from "@/types/library";
import {
  formatBookNotesMarkdown,
  getAnnotationNotes,
  getAnnotationStyleKind,
  groupAnnotationsByLocation
} from "@/lib/reader-annotations";

const NOTE_PALETTE: Array<{
  id: AnnotationColor;
  label: string;
  swatch: string;
}> = [
  { id: "amber", label: "Amber", swatch: "#E0A82E" },
  { id: "sage", label: "Sage", swatch: "#5F8D6B" },
  { id: "terracotta", label: "Terracotta", swatch: "#C66B49" },
  { id: "cobalt", label: "Cobalt", swatch: "#4F74A8" },
  { id: "rose", label: "Rose", swatch: "#C56B82" }
];

function swatchFor(color: AnnotationColor): string {
  return NOTE_PALETTE.find((c) => c.id === color)?.swatch || "#E0A82E";
}

interface BookNotesTabProps {
  book: Book;
  annotations: ReaderAnnotation[];
  onUpdateAnnotation?: (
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
  ) => Promise<ReaderAnnotation>;
  onDeleteAnnotation?: (bookId: string, annotationId: string) => Promise<void>;
  onJumpToWord: (annotation: ReaderAnnotation) => void;
  onSaveQuote: (quote: {
    text: string;
    location?: string;
    cfi?: string;
    pageNumber?: number;
  }) => void;
  onSendToJournal: (annotation: ReaderAnnotation) => void;
  onOpenReader: () => void;
}

export function BookNotesTab({
  book,
  annotations,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onJumpToWord,
  onSaveQuote,
  onSendToJournal,
  onOpenReader
}: BookNotesTabProps) {
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "with_notes">("all");
  const [colorFilter, setColorFilter] = useState<AnnotationColor | "all">("all");
  const [showNoteBodies, setShowNoteBodies] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [composer, setComposer] = useState<{
    annotationId: string;
    mode: "add" | string;
    draft: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2600);
  };

  const totalNoteCount = useMemo(
    () =>
      annotations.reduce((sum, ann) => sum + getAnnotationNotes(ann).length, 0),
    [annotations]
  );

  const filteredAnnotations = useMemo(() => {
    const q = query.trim().toLowerCase();
    return annotations.filter((ann) => {
      const notes = getAnnotationNotes(ann);
      if (filterMode === "with_notes" && notes.length === 0) return false;
      if (colorFilter !== "all" && ann.color !== colorFilter) return false;
      if (q) {
        const hay = [
          ann.text,
          ann.location || "",
          ...notes.map((n) => n.text)
        ]
          .join("\n")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [annotations, filterMode, colorFilter, query]);

  const groups = useMemo(
    () => groupAnnotationsByLocation(filteredAnnotations),
    [filteredAnnotations]
  );

  const handleMutate = async (
    annotationId: string,
    patch: {
      color?: AnnotationColor;
      style?: AnnotationStyle;
      addNoteText?: string;
      updateNote?: { id: string; text: string };
      deleteNoteId?: string;
    }
  ) => {
    if (!onUpdateAnnotation) return;
    setBusyId(annotationId);
    try {
      await onUpdateAnnotation(book.id, annotationId, patch);
      if (patch.addNoteText !== undefined || patch.updateNote !== undefined) {
        setComposer(null);
      }
    } catch {
      flashToast("Could not save note change.");
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyMarkdown = async () => {
    const list =
      filteredAnnotations.length > 0 ? filteredAnnotations : annotations;
    if (list.length === 0) return;
    const md = formatBookNotesMarkdown(book, list);
    try {
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      flashToast("Copied Markdown notes to clipboard.");
      window.setTimeout(() => setCopiedMd(false), 2000);
    } catch {
      // Fallback for non-secure or headless browsers where clipboard write is restricted
      const area = document.createElement("textarea");
      area.value = md;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
        setCopiedMd(true);
        flashToast("Copied Markdown notes to clipboard.");
        window.setTimeout(() => setCopiedMd(false), 2000);
      } catch {
        flashToast("Copy unavailable — use Export .md instead.");
      } finally {
        document.body.removeChild(area);
      }
    }
  };

  const handleDownloadMarkdown = () => {
    const list =
      filteredAnnotations.length > 0 ? filteredAnnotations : annotations;
    if (list.length === 0) return;
    const md = formatBookNotesMarkdown(book, list);
    const slug = book.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug || "book"}-notes.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    flashToast("Exported notes as Markdown.");
  };

  return (
    <div
      data-testid="book-notes-tab"
      className="mx-auto max-w-4xl px-4 py-6 sm:px-8 sm:py-8"
    >
      {/* Header & Export Actions */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--hairline)] pb-5">
        <div className="min-w-[min(220px,100%)] flex-1">
          <p className="lbl text-[10.5px] text-[var(--muted)]">
            Reading Highlights &amp; Margin Notes
          </p>
          <h3 className="serif mt-1 text-2xl font-normal text-[var(--ink)] [overflow-wrap:anywhere]">
            {book.title}
          </h3>
          <p className="mono mt-1 text-xs text-[var(--muted)]">
            {annotations.length}{" "}
            {annotations.length === 1 ? "passage" : "passages"} ·{" "}
            {totalNoteCount} {totalNoteCount === 1 ? "note" : "notes"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {annotations.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => void handleCopyMarkdown()}
                className="lbl box-btn h-8 px-3 text-[10.5px]"
              >
                {copiedMd ? <Check size={13} /> : <Copy size={13} />}
                {copiedMd ? "Copied" : "Copy Markdown"}
              </button>
              <button
                type="button"
                onClick={handleDownloadMarkdown}
                className="lbl box-btn h-8 px-3 text-[10.5px]"
              >
                <DownloadSimple size={13} />
                Export .md
              </button>
            </>
          )}
        </div>
      </div>

      {toast && (
        <div
          role="status"
          data-testid="book-notes-toast"
          className="motion-toast mt-4 rounded-xl border border-[var(--hairline)] bg-[var(--cobalt-soft)] px-3.5 py-2 text-xs font-medium text-[var(--cobalt)]"
        >
          {toast}
        </div>
      )}

      {/* Search & Filter Bar */}
      {annotations.length > 0 && (
        <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-[var(--hairline)] bg-[var(--surface)] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[12rem] flex-1">
              <MagnifyingGlass
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search highlighted words or your notes..."
                data-testid="book-notes-search"
                className="stationery-input h-9 w-full pl-9 pr-3 text-sm"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowNoteBodies((v) => !v)}
              className="lbl box-btn h-9 px-3 text-[10.5px]"
            >
              {showNoteBodies ? <EyeSlash size={13} /> : <Eye size={13} />}
              {showNoteBodies ? "Hide notes" : "Show notes"}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterMode("all")}
                className={`lbl h-7 rounded-full border px-3 text-[10.5px] transition-colors ${
                  filterMode === "all"
                    ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                    : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                All ({annotations.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("with_notes")}
                className={`lbl h-7 rounded-full border px-3 text-[10.5px] transition-colors ${
                  filterMode === "with_notes"
                    ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                    : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                With Notes (
                {
                  annotations.filter((a) => getAnnotationNotes(a).length > 0)
                    .length
                }
                )
              </button>
            </div>

            <div
              className="flex items-center gap-1.5"
              role="group"
              aria-label="Filter notes by color"
            >
              <button
                type="button"
                onClick={() => setColorFilter("all")}
                className={`lbl h-7 rounded-full border px-2.5 text-[10px] ${
                  colorFilter === "all"
                    ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                    : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)]"
                }`}
              >
                Any color
              </button>
              {NOTE_PALETTE.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-label={`Filter ${c.label}`}
                  onClick={() =>
                    setColorFilter((prev) => (prev === c.id ? "all" : c.id))
                  }
                  className={`flex h-7 w-7 items-center justify-center rounded-full border ${
                    colorFilter === c.id
                      ? "border-[var(--ink)] ring-1 ring-[var(--ink)]"
                      : "border-[var(--hairline)] bg-[var(--sheet)]"
                  }`}
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full"
                    style={{ backgroundColor: c.swatch }}
                  />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Empty states or Chapter/Page Grouped Reading Ledger */}
      {annotations.length === 0 ? (
        <div className="stationery-card mt-6 flex flex-col items-center p-10 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--cobalt-soft)] text-[var(--cobalt)]">
            <HighlighterCircle size={22} />
          </div>
          <h4 className="serif mt-4 text-xl font-normal text-[var(--ink)]">
            No highlights or margin notes yet
          </h4>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[var(--muted)]">
            Select any word or passage while reading to highlight or underline
            in five colors and attach one or more personal notes. Every note
            appears here anchored to its exact passage.
          </p>
          {book.ebookFormat && (
            <button
              type="button"
              onClick={onOpenReader}
              className="lbl box-btn box-btn-solid mt-5 h-9 px-4"
            >
              Open Reader
            </button>
          )}
        </div>
      ) : groups.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-[var(--hairline)] bg-[var(--surface)] p-8 text-center text-xs text-[var(--muted)]">
          No highlights or notes match your current search or filters.
        </div>
      ) : (
        <div className="mt-6 space-y-7">
          {groups.map((group) => (
            <section key={group.key} data-testid="book-notes-group">
              <div className="mb-3 flex items-center justify-between gap-2 border-b border-[var(--hairline)] pb-1.5">
                <h4
                  title={group.label}
                  className="lbl min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wider text-[var(--muted)]"
                >
                  {group.label}
                </h4>
                <span className="mono shrink-0 text-[10.5px] text-[var(--muted)]">
                  {group.items.length}{" "}
                  {group.items.length === 1 ? "mark" : "marks"}
                </span>
              </div>

              <ul className="space-y-3.5">
                {group.items.map((ann) => {
                  const notes = getAnnotationNotes(ann);
                  const styleKind = getAnnotationStyleKind(ann);
                  const accent = swatchFor(ann.color);
                  const isBusy = busyId === ann.id;
                  const isAddingHere =
                    composer?.annotationId === ann.id && composer.mode === "add";

                  return (
                    <li
                      key={ann.id}
                      data-testid="book-note-card"
                      className="rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4 shadow-xs"
                      style={{ borderLeft: `4px solid ${accent}` }}
                    >
                      {/* Source Word / Passage */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <blockquote
                            className="serif text-base leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]"
                            style={
                              styleKind === "underline"
                                ? {
                                    textDecoration: "underline",
                                    textDecorationColor: accent,
                                    textDecorationThickness: "2px",
                                    textUnderlineOffset: "3px"
                                  }
                                : undefined
                            }
                          >
                            &ldquo;{ann.text}&rdquo;
                          </blockquote>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--muted)]">
                            <span className="mono min-w-0 [overflow-wrap:anywhere]">
                              {ann.location ||
                                (ann.pageNumber
                                  ? `Page ${ann.pageNumber}`
                                  : "Passage")}
                            </span>
                            <span>·</span>
                            <span className="lbl inline-flex items-center gap-1 text-[10px]">
                              {styleKind === "underline" ? (
                                <>
                                  <TextUnderline size={11} /> Underline
                                </>
                              ) : (
                                <>
                                  <HighlighterCircle size={11} /> Highlight
                                </>
                              )}
                            </span>
                          </div>
                        </div>

                        {book.ebookFormat && (
                          <button
                            type="button"
                            onClick={() => onJumpToWord(ann)}
                            className="lbl inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--cobalt-soft)] px-3 text-[10.5px] text-[var(--cobalt)] transition-colors hover:bg-[var(--cobalt)] hover:text-white"
                          >
                            <ArrowSquareOut size={13} />
                            Jump to word
                          </button>
                        )}
                      </div>

                      {/* Stacked Multi-Note Thread */}
                      {showNoteBodies && notes.length > 0 && (
                        <ul
                          data-testid="book-note-card-thread"
                          className="mt-3 space-y-2 border-t border-[var(--hairline)] pt-3"
                        >
                          {notes.map((n) => {
                            const isEditingThis =
                              composer?.annotationId === ann.id &&
                              composer.mode === n.id;
                            return (
                              <li
                                key={n.id}
                                data-testid="book-note-card-note"
                                className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--ink)]"
                              >
                                {isEditingThis ? (
                                  <div className="flex flex-col gap-2">
                                    <textarea
                                      autoFocus
                                      rows={2}
                                      value={composer.draft}
                                      onChange={(e) =>
                                        setComposer((prev) =>
                                          prev
                                            ? { ...prev, draft: e.target.value }
                                            : null
                                        )
                                      }
                                      data-testid="book-notes-inline-input"
                                      className="stationery-input serif w-full p-2 text-sm"
                                    />
                                    <div className="flex items-center justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setComposer(null)}
                                        className="lbl box-btn h-7 px-2.5 text-[10px]"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          void handleMutate(ann.id, {
                                            updateNote: {
                                              id: n.id,
                                              text: composer.draft
                                            }
                                          })
                                        }
                                        className="lbl box-btn box-btn-solid h-7 px-3 text-[10px]"
                                      >
                                        Save Note
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0 flex-1">
                                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere] sm:text-sm">
                                        {n.text}
                                      </p>
                                      <p className="mono mt-1 text-[10px] text-[var(--muted)]">
                                        {new Date(
                                          n.updatedAt || n.createdAt
                                        ).toLocaleString(undefined, {
                                          month: "short",
                                          day: "numeric",
                                          hour: "numeric",
                                          minute: "2-digit"
                                        })}
                                      </p>
                                    </div>
                                    {onUpdateAnnotation && (
                                      <div className="flex shrink-0 items-center gap-1">
                                        <button
                                          type="button"
                                          aria-label="Edit note"
                                          onClick={() =>
                                            setComposer({
                                              annotationId: ann.id,
                                              mode: n.id,
                                              draft: n.text
                                            })
                                          }
                                          className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--sheet)] hover:text-[var(--ink)]"
                                        >
                                          <PencilSimple size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          aria-label="Delete note"
                                          onClick={() =>
                                            void handleMutate(ann.id, {
                                              deleteNoteId: n.id
                                            })
                                          }
                                          className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--sheet)] hover:text-[var(--danger)]"
                                        >
                                          <Trash size={13} />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      {/* Inline Add Note Composer */}
                      {isAddingHere && (
                        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--hairline)] pt-3">
                          <textarea
                            autoFocus
                            rows={2}
                            value={composer.draft}
                            onChange={(e) =>
                              setComposer((prev) =>
                                prev ? { ...prev, draft: e.target.value } : null
                              )
                            }
                            placeholder="Write another note for this passage..."
                            data-testid="book-notes-inline-input"
                            className="stationery-input serif w-full p-2.5 text-sm"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setComposer(null)}
                              className="lbl box-btn h-8 px-3 text-[10.5px]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={
                                isBusy || composer.draft.trim().length === 0
                              }
                              onClick={() =>
                                void handleMutate(ann.id, {
                                  addNoteText: composer.draft
                                })
                              }
                              className="lbl box-btn box-btn-solid h-8 px-3.5 text-[10.5px]"
                            >
                              Save Note
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Card Footer Controls */}
                      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] pt-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {onUpdateAnnotation && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleMutate(ann.id, {
                                    style:
                                      styleKind === "underline"
                                        ? "highlight"
                                        : "underline"
                                  })
                                }
                                className="lbl flex h-7 items-center gap-1 rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[10px] text-[var(--muted)] hover:text-[var(--ink)]"
                                title="Switch between highlight fill and underline"
                              >
                                {styleKind === "underline" ? (
                                  <HighlighterCircle size={12} />
                                ) : (
                                  <TextUnderline size={12} />
                                )}
                                {styleKind === "underline"
                                  ? "Make highlight"
                                  : "Make underline"}
                              </button>
                              <div className="flex items-center gap-1">
                                {NOTE_PALETTE.map((c) => (
                                  <button
                                    key={c.id}
                                    type="button"
                                    disabled={isBusy}
                                    aria-label={`Set color ${c.label}`}
                                    onClick={() =>
                                      void handleMutate(ann.id, { color: c.id })
                                    }
                                    className={`flex h-6 w-6 items-center justify-center rounded-full border ${
                                      ann.color === c.id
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
                            </>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {onUpdateAnnotation && !isAddingHere && (
                            <button
                              type="button"
                              onClick={() =>
                                setComposer({
                                  annotationId: ann.id,
                                  mode: "add",
                                  draft: ""
                                })
                              }
                              className="lbl box-btn h-7 px-2.5 text-[10px]"
                            >
                              <Plus size={11} weight="bold" />
                              Add note
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              onSendToJournal(ann);
                              flashToast("Added passage and notes to Book Journal.");
                            }}
                            className="lbl box-btn h-7 px-2.5 text-[10px]"
                          >
                            <Notebook size={12} />
                            Send to Book Journal
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onSaveQuote({
                                text: ann.text,
                                location: ann.location,
                                ...(ann.cfiRange ? { cfi: ann.cfiRange } : {}),
                                ...(typeof ann.pageNumber === "number"
                                  ? { pageNumber: ann.pageNumber }
                                  : {})
                              });
                              flashToast("Saved to your Quotes.");
                            }}
                            className="lbl box-btn h-7 px-2.5 text-[10px]"
                          >
                            <Quotes size={12} />
                            Save Quote
                          </button>
                          {onDeleteAnnotation && (
                            <button
                              type="button"
                              disabled={isBusy}
                              aria-label="Delete highlight"
                              onClick={() =>
                                void onDeleteAnnotation(book.id, ann.id)
                              }
                              className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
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
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
