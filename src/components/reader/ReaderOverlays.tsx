"use client";

import {
  BookOpenText,
  Eye,
  EyeSlash,
  HighlighterCircle,
  MagnifyingGlass,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  NotePencil,
  PencilSimple,
  Plus,
  Quotes,
  TextUnderline,
  Trash,
  X
} from "@phosphor-icons/react";
import type {
  AnnotationColor,
  AnnotationStyle,
  Book,
  ReaderAnnotation
} from "@/types/library";
import {
  PDF_ZOOM_DEFAULT,
  PDF_ZOOM_MAX,
  PDF_ZOOM_MIN,
  PDF_ZOOM_STEP,
  clampPdfZoomMultiplier
} from "@/lib/pdf-zoom";
import {
  getAnnotationNotes,
  getAnnotationStyleKind
} from "@/lib/reader-annotations";
import {
  READER_COMFORT_PRESETS,
  type ReaderFontFamily,
  type ReaderLineHeight,
  type ReaderMargins,
  type ReaderPrefs,
  type ReaderTheme
} from "@/lib/reader-prefs";
import {
  ANNOTATION_PALETTE,
  READER_THEMES,
  type ActiveAnnotationState,
  type SelectedPassage
} from "@/components/reader/reader-constants";

export interface ReaderOverlaysProps {
  book: Book;
  readerTheme: ReaderTheme;
  readerPrefs: ReaderPrefs;
  fontSizePct: number;
  pdfZoomMultiplier: number;
  activeKindleMode: boolean;
  showKindleUi: boolean;
  showKindleAa: boolean;
  loading: boolean;
  error: string | null;
  tocOpen: boolean;
  selectedPassage: SelectedPassage | null;
  selectionMenuExpanded: boolean;
  isTouchDraggingSelection: boolean;
  pendingNoteDraft: boolean;
  activeAnnotation: ActiveAnnotationState | null;
  annotationNoteInput: string;
  savingAnnotation: boolean;
  quoteToast: string | null;
  onToggleKindleAa: () => void;
  onToggleKindleMode: () => void;
  onUpdatePrefs: (patch: Partial<ReaderPrefs>) => void;
  onAdjustPdfZoom: (updater: (z: number) => number) => void;
  onResetPdfZoom: () => void;
  onDefineFromSelection: (passage?: SelectedPassage) => void;
  onExpandSelectionMenu: () => void;
  onDismissSelection: () => void;
  onCreateHighlightFromSelection: (
    color: AnnotationColor,
    openNoteAfter: boolean
  ) => void;
  onFindInBookFromSelection: (text: string) => void;
  onSaveSelectedQuote: () => void;
  onCloseActiveAnnotation: () => void;
  onSetAnnotationComposerMode: (mode: "add" | string | null) => void;
  onAnnotationNoteInputChange: (value: string) => void;
  onUpdateActiveAnnotation: (patch: {
    color?: AnnotationColor;
    style?: AnnotationStyle;
    note?: string;
    addNoteText?: string;
    updateNote?: { id: string; text: string };
    deleteNoteId?: string;
  }) => void;
  onPromoteAnnotationToQuote: (ann: ReaderAnnotation) => void;
  onDeleteActiveAnnotation: () => void;
  onDismissQuoteToast: () => void;
}

export function ReaderOverlays({
  book,
  readerTheme,
  readerPrefs,
  fontSizePct,
  pdfZoomMultiplier,
  activeKindleMode,
  showKindleUi,
  showKindleAa,
  loading,
  error,
  tocOpen,
  selectedPassage,
  selectionMenuExpanded,
  isTouchDraggingSelection,
  pendingNoteDraft,
  activeAnnotation,
  annotationNoteInput,
  savingAnnotation,
  quoteToast,
  onToggleKindleAa,
  onToggleKindleMode,
  onUpdatePrefs,
  onAdjustPdfZoom,
  onResetPdfZoom,
  onDefineFromSelection,
  onExpandSelectionMenu,
  onDismissSelection,
  onCreateHighlightFromSelection,
  onFindInBookFromSelection,
  onSaveSelectedQuote,
  onCloseActiveAnnotation,
  onSetAnnotationComposerMode,
  onAnnotationNoteInputChange,
  onUpdateActiveAnnotation,
  onPromoteAnnotationToQuote,
  onDeleteActiveAnnotation,
  onDismissQuoteToast
}: ReaderOverlaysProps) {
  return (
    <>
      {activeKindleMode && !loading && !error && !tocOpen && !showKindleUi && (
        <>
          <button
            type="button"
            data-testid="kindle-aa-toggle"
            data-kindle-chrome="true"
            aria-label="Reading appearance"
            aria-expanded={showKindleAa}
            onClick={onToggleKindleAa}
            className="lbl absolute right-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--sheet)]/90 text-xs font-medium text-[var(--ink)] shadow-md backdrop-blur-sm transition-colors hover:bg-[var(--sheet)]"
          >
            Aa
          </button>

          {showKindleAa && (
            <div
              data-testid="kindle-aa-panel"
              data-kindle-chrome="true"
              className="absolute right-3 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+3rem)] z-40 flex max-h-[min(26rem,calc(100%-4.5rem))] w-[min(21rem,calc(100%-1.5rem))] flex-col gap-2.5 overflow-y-auto overscroll-contain rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-3.5 shadow-xl"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="lbl text-[10px] text-[var(--muted)]">
                  Reading Appearance
                </span>
                <button
                  type="button"
                  onClick={onToggleKindleMode}
                  className="lbl rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-1 text-[10px] text-[var(--ink)] hover:border-[var(--ink)]/40"
                >
                  Exit Kindle
                </button>
              </div>

              {book.ebookFormat === "epub" && (
                <div
                  role="group"
                  aria-label="Kindle reading comfort presets"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {READER_COMFORT_PRESETS.map((preset) => {
                    const active =
                      readerPrefs.theme === preset.patch.theme &&
                      readerPrefs.fontFamily === preset.patch.fontFamily &&
                      readerPrefs.fontSizePct === preset.patch.fontSizePct &&
                      readerPrefs.lineHeight === preset.patch.lineHeight &&
                      readerPrefs.margins === preset.patch.margins;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onUpdatePrefs(preset.patch)}
                        className={`lbl h-7 rounded-full border px-2.5 text-[10px] transition-colors ${
                          active
                            ? "border-[var(--cobalt)] bg-[var(--cobalt-soft)] text-[var(--cobalt)]"
                            : "border-[var(--hairline)] bg-[var(--paper)] text-[var(--muted)] hover:text-[var(--ink)]"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5">
                  {(["paper", "sepia", "night"] as ReaderTheme[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={readerTheme === t}
                      onClick={() => onUpdatePrefs({ theme: t })}
                      className={`lbl h-7 rounded-full px-2.5 text-[10px] transition-colors ${
                        readerTheme === t
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {READER_THEMES[t].label}
                    </button>
                  ))}
                </div>

                {book.ebookFormat === "epub" ? (
                  <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-1">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdatePrefs({
                          fontSizePct: Math.max(85, fontSizePct - 10)
                        })
                      }
                      className="h-7 px-2 text-xs text-[var(--ink)]"
                      aria-label="Decrease font size"
                    >
                      A-
                    </button>
                    <span className="mono px-1 text-[10px] text-[var(--muted)]">
                      {fontSizePct}%
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdatePrefs({
                          fontSizePct: Math.min(155, fontSizePct + 10)
                        })
                      }
                      className="h-7 px-2 text-xs text-[var(--ink)]"
                      aria-label="Increase font size"
                    >
                      A+
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-1">
                    <button
                      type="button"
                      disabled={pdfZoomMultiplier <= PDF_ZOOM_MIN}
                      onClick={() =>
                        onAdjustPdfZoom((z) =>
                          clampPdfZoomMultiplier(z - PDF_ZOOM_STEP)
                        )
                      }
                      className="flex h-7 w-7 items-center justify-center text-[var(--ink)] disabled:opacity-35"
                      aria-label="Zoom out PDF"
                    >
                      <MagnifyingGlassMinus size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={onResetPdfZoom}
                      className="mono flex h-7 items-center gap-1 px-1.5 text-[10px] text-[var(--ink)] hover:text-[var(--cobalt)]"
                      aria-label="Reset PDF zoom to fit width"
                    >
                      <span>{Math.round(pdfZoomMultiplier * 100)}%</span>
                      {Math.abs(pdfZoomMultiplier - PDF_ZOOM_DEFAULT) >
                        0.02 && (
                        <span className="lbl rounded-full bg-[var(--cobalt-soft)] px-1.5 py-0.5 text-[9px] text-[var(--cobalt)]">
                          Fit
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={pdfZoomMultiplier >= PDF_ZOOM_MAX}
                      onClick={() =>
                        onAdjustPdfZoom((z) =>
                          clampPdfZoomMultiplier(z + PDF_ZOOM_STEP)
                        )
                      }
                      className="flex h-7 w-7 items-center justify-center text-[var(--ink)] disabled:opacity-35"
                      aria-label="Zoom in PDF"
                    >
                      <MagnifyingGlassPlus size={14} />
                    </button>
                  </div>
                )}
              </div>

              {book.ebookFormat === "epub" && (
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                    role="group"
                    aria-label="Font family"
                  >
                    {(["serif", "sans"] as ReaderFontFamily[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        aria-pressed={readerPrefs.fontFamily === f}
                        onClick={() => onUpdatePrefs({ fontFamily: f })}
                        className={`lbl h-7 rounded-full px-2.5 text-[10px] transition-colors ${
                          readerPrefs.fontFamily === f
                            ? "bg-[var(--ink)] text-[var(--sheet)]"
                            : "text-[var(--muted)] hover:text-[var(--ink)]"
                        }`}
                      >
                        {f === "serif" ? "Serif" : "Sans"}
                      </button>
                    ))}
                  </div>

                  <div
                    className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                    role="group"
                    aria-label="Line spacing"
                  >
                    {(
                      [
                        ["compact", "1.5"],
                        ["normal", "1.75"],
                        ["relaxed", "2.0"]
                      ] as [ReaderLineHeight, string][]
                    ).map(([lh, label]) => (
                      <button
                        key={lh}
                        type="button"
                        aria-pressed={readerPrefs.lineHeight === lh}
                        onClick={() => onUpdatePrefs({ lineHeight: lh })}
                        className={`lbl h-7 rounded-full px-2 text-[10px] transition-colors ${
                          readerPrefs.lineHeight === lh
                            ? "bg-[var(--ink)] text-[var(--sheet)]"
                            : "text-[var(--muted)] hover:text-[var(--ink)]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div
                    className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                    role="group"
                    aria-label="Page margins"
                  >
                    {(
                      [
                        ["narrow", "Narrow"],
                        ["medium", "Medium"],
                        ["wide", "Wide"]
                      ] as [ReaderMargins, string][]
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={readerPrefs.margins === m}
                        onClick={() => onUpdatePrefs({ margins: m })}
                        className={`lbl h-7 rounded-full px-2 text-[10px] transition-colors ${
                          readerPrefs.margins === m
                            ? "bg-[var(--ink)] text-[var(--sheet)]"
                            : "text-[var(--muted)] hover:text-[var(--ink)]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                data-testid="kindle-aa-toggle-annotations"
                aria-pressed={readerPrefs.showAnnotations}
                onClick={() =>
                  onUpdatePrefs({
                    showAnnotations: !readerPrefs.showAnnotations
                  })
                }
                className={`lbl flex h-8 items-center justify-between gap-2 rounded-xl border px-3 text-[10.5px] transition-colors ${
                  readerPrefs.showAnnotations
                    ? "border-transparent bg-[var(--sage-soft)] text-[var(--sage)]"
                    : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {readerPrefs.showAnnotations ? (
                    <Eye size={13} />
                  ) : (
                    <EyeSlash size={13} />
                  )}
                  Highlights &amp; Notes
                </span>
                <span>{readerPrefs.showAnnotations ? "Shown" : "Hidden"}</span>
              </button>
            </div>
          )}
        </>
      )}

      {selectedPassage &&
        !selectionMenuExpanded &&
        !activeAnnotation &&
        !quoteToast &&
        !isTouchDraggingSelection && (
          <div
            data-testid="selection-mini-trigger"
            data-kindle-chrome="true"
            className={`pointer-events-auto absolute right-3 z-40 flex items-center gap-1.5 rounded-full border border-[var(--hairline)] bg-[var(--sheet)]/96 py-1 pl-2.5 pr-1.5 shadow-lg backdrop-blur-md sm:right-5 ${
              activeKindleMode && showKindleUi
                ? "bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.5rem)]"
                : "bottom-[max(0.75rem,env(safe-area-inset-bottom))]"
            }`}
          >
            <button
              type="button"
              data-testid="selection-mini-define-btn"
              onClick={() => onDefineFromSelection()}
              className="lbl flex items-center gap-1 rounded-full bg-[var(--surface)] px-2 py-1 text-[11px] font-medium text-[var(--cobalt)] hover:bg-[var(--ink)] hover:text-[var(--sheet)]"
            >
              <BookOpenText size={13} />
              <span>
                {selectedPassage.text.trim().split(/\s+/).filter(Boolean)
                  .length <= 3
                  ? "Define"
                  : "Explain"}
              </span>
            </button>
            <button
              type="button"
              data-testid="selection-mini-open-btn"
              onClick={onExpandSelectionMenu}
              className="lbl flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-[var(--ink)] hover:text-[var(--cobalt)]"
            >
              <span>
                Tools &middot;{" "}
                {
                  selectedPassage.text.trim().split(/\s+/).filter(Boolean)
                    .length
                }
                w
              </span>
            </button>
            <button
              type="button"
              onClick={onDismissSelection}
              className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
              aria-label="Dismiss passage selection"
            >
              <X size={12} />
            </button>
          </div>
        )}

      {((selectedPassage && selectionMenuExpanded) ||
        activeAnnotation ||
        quoteToast) && (
        <div
          data-testid="selection-action-card"
          data-kindle-chrome="true"
          className={`motion-toast pointer-events-auto absolute left-1/2 z-40 w-[min(32rem,calc(100%-1rem))] -translate-x-1/2 rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)]/96 p-2.5 shadow-xl backdrop-blur-md sm:w-[min(32rem,calc(100%-1.5rem))] sm:p-3 ${
            activeKindleMode && showKindleUi
              ? "bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+4.5rem)]"
              : "bottom-[max(0.5rem,env(safe-area-inset-bottom))]"
          }`}
        >
          {selectedPassage ? (
            <div className="flex flex-col gap-2 sm:gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="serif line-clamp-1 min-w-0 flex-1 text-xs italic text-[var(--ink)] [overflow-wrap:anywhere] sm:line-clamp-2">
                  &ldquo;{selectedPassage.text}&rdquo;
                </p>
                <button
                  type="button"
                  onClick={onDismissSelection}
                  className="flex h-6 w-6 shrink-0 items-center justify-center text-[var(--muted)] hover:text-[var(--ink)] sm:h-7 sm:w-7"
                  aria-label="Dismiss passage selection"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                    role="group"
                    aria-label="Annotation style"
                  >
                    <button
                      type="button"
                      aria-label="Highlight style"
                      aria-pressed={
                        readerPrefs.defaultAnnotationStyle === "highlight"
                      }
                      onClick={() =>
                        onUpdatePrefs({ defaultAnnotationStyle: "highlight" })
                      }
                      className={`flex h-6 w-7 items-center justify-center rounded-full transition-colors ${
                        readerPrefs.defaultAnnotationStyle === "highlight"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                      title="Highlight fill"
                    >
                      <HighlighterCircle size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label="Underline style"
                      aria-pressed={
                        readerPrefs.defaultAnnotationStyle === "underline"
                      }
                      onClick={() =>
                        onUpdatePrefs({ defaultAnnotationStyle: "underline" })
                      }
                      className={`flex h-6 w-7 items-center justify-center rounded-full transition-colors ${
                        readerPrefs.defaultAnnotationStyle === "underline"
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                      title="Underline"
                    >
                      <TextUnderline size={13} />
                    </button>
                  </div>

                  <div
                    className="flex items-center gap-1.5"
                    role="group"
                    aria-label="Highlight color"
                  >
                    {ANNOTATION_PALETTE.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        disabled={savingAnnotation}
                        aria-label={`Highlight ${c.label}`}
                        onClick={() =>
                          onCreateHighlightFromSelection(c.id, false)
                        }
                        className={`flex h-7 w-7 items-center justify-center rounded-full border transition-colors duration-150 hover:border-[var(--ink)] ${
                          readerPrefs.defaultHighlightColor === c.id
                            ? "border-[var(--ink)] ring-1 ring-[var(--ink)]"
                            : "border-[var(--hairline)]"
                        }`}
                      >
                        {readerPrefs.defaultAnnotationStyle === "underline" ? (
                          <span
                            className="serif text-xs font-semibold leading-none"
                            style={{
                              color: "var(--ink)",
                              borderBottom: `2.5px solid ${c.swatch}`
                            }}
                          >
                            A
                          </span>
                        ) : (
                          <span
                            className="h-4 w-4 rounded-full"
                            style={{ backgroundColor: c.swatch }}
                          />
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedPassage.text.trim().length > 0 && (
                    <button
                      type="button"
                      data-testid="selection-define-btn"
                      onClick={() => onDefineFromSelection()}
                      className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                    >
                      <BookOpenText size={13} />
                      {selectedPassage.text.trim().split(/\s+/).filter(Boolean)
                        .length <= 3
                        ? "Define"
                        : "Explain"}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="selection-find-in-book-btn"
                    onClick={() =>
                      onFindInBookFromSelection(selectedPassage.text)
                    }
                    className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                  >
                    <MagnifyingGlass size={13} />
                    Find in book
                  </button>
                  <button
                    type="button"
                    disabled={savingAnnotation}
                    onClick={() =>
                      onCreateHighlightFromSelection(
                        readerPrefs.defaultHighlightColor,
                        true
                      )
                    }
                    className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                  >
                    <NotePencil size={13} />
                    + Note
                  </button>
                  <button
                    type="button"
                    onClick={onSaveSelectedQuote}
                    className="lbl box-btn box-btn-solid h-8 px-3 text-[10.5px]"
                  >
                    <Quotes size={12} weight="fill" />
                    Save Quote
                  </button>
                </div>
              </div>
              {pendingNoteDraft && (
                <p className="text-[11px] text-[var(--muted)]">
                  Saving highlight to attach your note...
                </p>
              )}
            </div>
          ) : activeAnnotation ? (
            (() => {
              const activeNotes = getAnnotationNotes(
                activeAnnotation.annotation
              );
              const activeStyleKind = getAnnotationStyleKind(
                activeAnnotation.annotation
              );
              const isComposing = activeAnnotation.composerMode !== null;
              return (
                <div
                  data-testid="annotation-inspector-card"
                  className="flex flex-col gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="serif line-clamp-2 text-xs italic text-[var(--muted)] [overflow-wrap:anywhere]">
                        &ldquo;{activeAnnotation.annotation.text}&rdquo;
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onCloseActiveAnnotation}
                      className="lbl shrink-0 rounded-full border border-[var(--hairline)] px-2.5 py-1 text-[10px] text-[var(--ink)]"
                      aria-label="Hide note"
                    >
                      Hide
                    </button>
                  </div>

                  {activeNotes.length > 0 && (
                    <ul
                      data-testid="annotation-notes-thread"
                      className="max-h-36 space-y-1.5 overflow-y-auto pr-0.5"
                    >
                      {activeNotes.map((noteItem) => {
                        const isEditingThis =
                          activeAnnotation.composerMode === noteItem.id;
                        return (
                          <li
                            key={noteItem.id}
                            data-testid="annotation-note-item"
                            className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink)]"
                          >
                            {isEditingThis ? (
                              <div className="flex flex-col gap-2">
                                <textarea
                                  autoFocus
                                  rows={2}
                                  value={annotationNoteInput}
                                  onChange={(e) =>
                                    onAnnotationNoteInputChange(e.target.value)
                                  }
                                  placeholder="Edit your note..."
                                  data-testid="annotation-note-input"
                                  className="stationery-input serif w-full p-2 text-base leading-snug sm:text-sm"
                                />
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onSetAnnotationComposerMode(null)
                                    }
                                    className="lbl box-btn h-7 px-2.5 text-[10px]"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingAnnotation}
                                    onClick={() =>
                                      onUpdateActiveAnnotation({
                                        updateNote: {
                                          id: noteItem.id,
                                          text: annotationNoteInput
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
                                  <p className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">
                                    {noteItem.text}
                                  </p>
                                  <p className="mono mt-1 text-[9.5px] text-[var(--muted)]">
                                    {new Date(
                                      noteItem.updatedAt || noteItem.createdAt
                                    ).toLocaleString(undefined, {
                                      month: "short",
                                      day: "numeric",
                                      hour: "numeric",
                                      minute: "2-digit"
                                    })}
                                  </p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    aria-label="Edit note entry"
                                    onClick={() => {
                                      onAnnotationNoteInputChange(
                                        noteItem.text
                                      );
                                      onSetAnnotationComposerMode(noteItem.id);
                                    }}
                                    className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--sheet)] hover:text-[var(--ink)]"
                                  >
                                    <PencilSimple size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingAnnotation}
                                    aria-label="Delete note entry"
                                    onClick={() =>
                                      onUpdateActiveAnnotation({
                                        deleteNoteId: noteItem.id
                                      })
                                    }
                                    className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--sheet)] hover:text-[var(--danger)]"
                                  >
                                    <Trash size={12} />
                                  </button>
                                </div>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {activeAnnotation.composerMode === "add" && (
                    <div className="flex flex-col gap-2">
                      <textarea
                        autoFocus
                        rows={2}
                        value={annotationNoteInput}
                        onChange={(e) =>
                          onAnnotationNoteInputChange(e.target.value)
                        }
                        placeholder="Write your note for this passage..."
                        data-testid="annotation-note-input"
                        className="stationery-input serif w-full p-2.5 text-base leading-snug sm:text-sm"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onSetAnnotationComposerMode(null)}
                          className="lbl box-btn h-8 px-3 text-[10.5px]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={
                            savingAnnotation ||
                            annotationNoteInput.trim().length === 0
                          }
                          onClick={() =>
                            onUpdateActiveAnnotation({
                              addNoteText: annotationNoteInput
                            })
                          }
                          className="lbl box-btn box-btn-solid h-8 px-3.5 text-[10.5px]"
                        >
                          Save Note
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div
                        className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                        role="group"
                        aria-label="Change annotation style"
                      >
                        <button
                          type="button"
                          disabled={savingAnnotation}
                          aria-label="Use highlight style"
                          aria-pressed={activeStyleKind === "highlight"}
                          onClick={() =>
                            onUpdateActiveAnnotation({ style: "highlight" })
                          }
                          className={`flex h-6 w-7 items-center justify-center rounded-full transition-colors ${
                            activeStyleKind === "highlight"
                              ? "bg-[var(--ink)] text-[var(--sheet)]"
                              : "text-[var(--muted)] hover:text-[var(--ink)]"
                          }`}
                          title="Highlight fill"
                        >
                          <HighlighterCircle size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={savingAnnotation}
                          aria-label="Use underline style"
                          aria-pressed={activeStyleKind === "underline"}
                          onClick={() =>
                            onUpdateActiveAnnotation({ style: "underline" })
                          }
                          className={`flex h-6 w-7 items-center justify-center rounded-full transition-colors ${
                            activeStyleKind === "underline"
                              ? "bg-[var(--ink)] text-[var(--sheet)]"
                              : "text-[var(--muted)] hover:text-[var(--ink)]"
                          }`}
                          title="Underline"
                        >
                          <TextUnderline size={13} />
                        </button>
                      </div>

                      <div
                        className="flex items-center gap-1.5"
                        role="group"
                        aria-label="Change highlight color"
                      >
                        {ANNOTATION_PALETTE.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            disabled={savingAnnotation}
                            aria-label={`Change color to ${c.label}`}
                            onClick={() =>
                              onUpdateActiveAnnotation({ color: c.id })
                            }
                            className={`flex h-7 w-7 items-center justify-center rounded-full border ${
                              activeAnnotation.annotation.color === c.id
                                ? "border-[var(--ink)] ring-1 ring-[var(--ink)]"
                                : "border-[var(--hairline)]"
                            }`}
                          >
                            <span
                              className="h-4 w-4 rounded-full"
                              style={{ backgroundColor: c.swatch }}
                            />
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onDefineFromSelection({
                            text: activeAnnotation.annotation.text,
                            location: activeAnnotation.annotation.location,
                            cfiRange: activeAnnotation.annotation.cfiRange,
                            rects: activeAnnotation.annotation.rects,
                            pageNumber: activeAnnotation.annotation.pageNumber
                          })
                        }
                        className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                      >
                        <BookOpenText size={12} />
                        {activeAnnotation.annotation.text
                          .trim()
                          .split(/\s+/)
                          .filter(Boolean).length <= 3
                          ? "Define"
                          : "Explain"}
                      </button>
                      {!isComposing && (
                        <button
                          type="button"
                          onClick={() => {
                            onAnnotationNoteInputChange("");
                            onSetAnnotationComposerMode("add");
                          }}
                          className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                        >
                          <Plus size={12} weight="bold" />
                          {activeNotes.length > 0 ? "Add note" : "Note"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onPromoteAnnotationToQuote(
                            activeAnnotation.annotation
                          )
                        }
                        className="lbl box-btn h-8 px-2.5 text-[10.5px]"
                      >
                        <Quotes size={12} />
                        Save Quote
                      </button>
                      <button
                        type="button"
                        disabled={savingAnnotation}
                        onClick={onDeleteActiveAnnotation}
                        aria-label="Delete highlight"
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                      >
                        <Trash size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()
          ) : (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[var(--cobalt)]">
                {quoteToast}
              </span>
              <button
                type="button"
                onClick={onDismissQuoteToast}
                className="text-[var(--muted)] hover:text-[var(--ink)]"
                aria-label="Dismiss message"
              >
                <X size={13} />
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
