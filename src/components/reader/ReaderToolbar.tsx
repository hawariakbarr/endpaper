"use client";

import {
  ArrowsIn,
  ArrowsOut,
  BookmarkSimple,
  CaretLeft,
  Columns,
  Eye,
  EyeSlash,
  List,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  SlidersHorizontal,
  Timer,
  Trash,
  UploadSimple
} from "@phosphor-icons/react";
import type {
  Book,
  EbookFormat,
  PdfConversionJobSnapshot,
  PdfConversionMode
} from "@/types/library";
import {
  PDF_ZOOM_DEFAULT,
  PDF_ZOOM_MAX,
  PDF_ZOOM_MIN,
  PDF_ZOOM_STEP,
  clampPdfZoomMultiplier
} from "@/lib/pdf-zoom";
import {
  READER_COMFORT_PRESETS,
  type ReaderFontFamily,
  type ReaderLineHeight,
  type ReaderMargins,
  type ReaderPrefs,
  type ReaderTheme
} from "@/lib/reader-prefs";
import {
  READER_THEMES,
  formatFileSize,
  type ReaderDrawerTab
} from "@/components/reader/reader-constants";

export interface ReaderToolbarProps {
  book: Book;
  readerTheme: ReaderTheme;
  readerPrefs: ReaderPrefs;
  fontSizePct: number;
  pdfZoomMultiplier: number;
  activeKindleMode: boolean;
  showKindleUi: boolean;
  kindleMode: boolean;
  focusMode: boolean;
  splitView: boolean;
  tocOpen: boolean;
  hasTocItems: boolean;
  fromCache: boolean;
  chapterLabel: string;
  currentEpubCfi: string;
  hasCurrentBookmark: boolean;
  autoTimerEnabled: boolean;
  timerRunning: boolean;
  uploading: boolean;
  mobileSettingsOpen: boolean;
  hasSourcePdf: boolean;
  viewingFormat?: EbookFormat;
  pdfConversionEnabled: boolean;
  activeConversionJob: PdfConversionJobSnapshot | null;
  onCloseSheet?: () => void;
  onToggleDrawer: (defaultTab: ReaderDrawerTab) => void;
  onToggleBookmark: () => void;
  onUpdatePrefs: (patch: Partial<ReaderPrefs>) => void;
  onAdjustPdfZoom: (updater: (z: number) => number) => void;
  onResetPdfZoom: () => void;
  onToggleAutoTimer: () => void;
  onToggleSplitView: () => void;
  onToggleMobileSettings: () => void;
  onCloseMobileSettings: () => void;
  onToggleKindleMode: () => void;
  onToggleFocusMode: () => void;
  onSwitchFormat?: (format: EbookFormat) => void;
  onFlushPendingProgress: () => void;
  onStartConversion?: (mode: PdfConversionMode) => void;
  onCancelConversion?: () => void;
  onTriggerFilePicker: () => void;
  onRemoveEbook: () => void;
}

export function ReaderToolbar({
  book,
  readerTheme,
  readerPrefs,
  fontSizePct,
  pdfZoomMultiplier,
  activeKindleMode,
  showKindleUi,
  kindleMode,
  focusMode,
  splitView,
  tocOpen,
  hasTocItems,
  fromCache,
  chapterLabel,
  currentEpubCfi,
  hasCurrentBookmark,
  autoTimerEnabled,
  timerRunning,
  uploading,
  mobileSettingsOpen,
  hasSourcePdf,
  viewingFormat,
  pdfConversionEnabled,
  activeConversionJob,
  onCloseSheet,
  onToggleDrawer,
  onToggleBookmark,
  onUpdatePrefs,
  onAdjustPdfZoom,
  onResetPdfZoom,
  onToggleAutoTimer,
  onToggleSplitView,
  onToggleMobileSettings,
  onCloseMobileSettings,
  onToggleKindleMode,
  onToggleFocusMode,
  onSwitchFormat,
  onFlushPendingProgress,
  onStartConversion,
  onCancelConversion,
  onTriggerFilePicker,
  onRemoveEbook
}: ReaderToolbarProps) {
  return (
    <div
      className={
        activeKindleMode
          ? "pointer-events-none absolute top-0 right-0 left-0 z-40 flex flex-col [&>*]:pointer-events-auto"
          : "flex shrink-0 flex-col"
      }
    >
      {(!activeKindleMode || showKindleUi) && (
        <div
          data-testid="reader-toolbar"
          data-kindle-chrome="true"
          className={`@container relative shrink-0 border-b border-[var(--hairline)] px-1.5 @min-[360px]:px-2 sm:px-4 ${
            activeKindleMode
              ? "bg-[var(--sheet)]/95 shadow-md backdrop-blur-md"
              : "bg-[var(--sheet)]"
          } ${
            focusMode || activeKindleMode
              ? "pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:pt-[max(0.625rem,env(safe-area-inset-top))] sm:pb-2.5"
              : "py-2 sm:py-2.5"
          }`}
        >
          <div className="tabs-scroll flex min-w-0 items-center justify-between gap-1 overflow-x-auto @min-[360px]:gap-1.5 @min-[480px]:gap-2">
            <div className="flex shrink-0 items-center gap-1 @min-[480px]:gap-2">
              {onCloseSheet && (focusMode || activeKindleMode) && (
                <button
                  type="button"
                  data-testid="reader-close-sheet"
                  onClick={onCloseSheet}
                  className="lbl box-btn h-8 w-8 shrink-0 px-0 @min-[480px]:w-auto @min-[480px]:px-2.5"
                  aria-label="Return to shelf"
                >
                  <CaretLeft size={13} weight="bold" />
                  <span className="hidden @min-[480px]:inline">Shelf</span>
                </button>
              )}

              <button
                type="button"
                data-testid="reader-drawer-toggle"
                onClick={() =>
                  onToggleDrawer(
                    book.ebookFormat === "epub" && hasTocItems
                      ? "chapters"
                      : "bookmarks"
                  )
                }
                className="lbl box-btn h-8 w-8 shrink-0 px-0 @min-[480px]:w-auto @min-[480px]:px-3"
                aria-label="Toggle reader drawer"
                aria-expanded={tocOpen}
              >
                <List size={14} />
                <span className="hidden @min-[480px]:inline">
                  {book.ebookFormat === "epub" ? "Contents" : "Notes"}
                </span>
              </button>

              <button
                type="button"
                data-testid="reader-bookmark-toggle"
                onClick={onToggleBookmark}
                disabled={book.ebookFormat === "epub" && !currentEpubCfi}
                aria-pressed={hasCurrentBookmark}
                aria-label={
                  hasCurrentBookmark
                    ? "Remove bookmark on this page"
                    : "Bookmark this page"
                }
                title={
                  hasCurrentBookmark ? "Remove bookmark" : "Bookmark this page"
                }
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors ${
                  hasCurrentBookmark
                    ? "border-transparent bg-[var(--cobalt)] text-white"
                    : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--cobalt)]"
                }`}
              >
                <BookmarkSimple
                  size={15}
                  weight={hasCurrentBookmark ? "fill" : "regular"}
                />
              </button>

              <span className="lbl hidden shrink-0 rounded-full bg-[var(--sage-soft)] px-2.5 py-1 text-[10.5px] text-[var(--sage)] @min-[720px]:inline-flex">
                {(book.ebookFormat || "").toUpperCase()}
                {book.ebookSizeBytes
                  ? ` · ${formatFileSize(book.ebookSizeBytes)}`
                  : ""}
                <span className="hidden @min-[1360px]:inline">
                  {fromCache ? " · Offline ready" : ""}
                </span>
              </span>

              {hasSourcePdf && onSwitchFormat && (
                <div
                  role="group"
                  aria-label="Switch reading format"
                  className="inline-flex shrink-0 items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onFlushPendingProgress();
                      onSwitchFormat("epub");
                    }}
                    className={`lbl rounded-full px-2 py-0.5 text-[10px] transition-colors ${
                      (viewingFormat ?? book.ebookFormat) === "epub"
                        ? "bg-[var(--ink)] text-[var(--sheet)]"
                        : "text-[var(--muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    EPUB
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onFlushPendingProgress();
                      onSwitchFormat("pdf");
                    }}
                    className={`lbl rounded-full px-2 py-0.5 text-[10px] transition-colors ${
                      (viewingFormat ?? book.ebookFormat) === "pdf"
                        ? "bg-[var(--ink)] text-[var(--sheet)]"
                        : "text-[var(--muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    Source PDF
                  </button>
                </div>
              )}

              {!hasSourcePdf &&
                book.ebookFormat === "pdf" &&
                pdfConversionEnabled &&
                onStartConversion &&
                (!activeConversionJob ||
                  activeConversionJob.status === "failed" ||
                  activeConversionJob.status === "canceled") && (
                  <button
                    type="button"
                    onClick={() =>
                      onStartConversion(
                        book.genre === "Manga and Comics" ? "image" : "auto"
                      )
                    }
                    className="lbl hidden shrink-0 rounded-full border border-[var(--sage)]/40 bg-[var(--sage-soft)] px-2.5 py-1 text-[10.5px] text-[var(--sage)] hover:bg-[var(--sage)] hover:text-white @min-[640px]:inline-flex"
                  >
                    {book.genre === "Manga and Comics"
                      ? "Convert to Image EPUB"
                      : "Convert to EPUB"}
                  </button>
                )}

              {chapterLabel && (
                <span className="hidden max-w-[180px] truncate text-xs text-[var(--muted)] @min-[1320px]:inline">
                  {chapterLabel}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1 @min-[480px]:gap-1.5">
              {book.ebookFormat === "epub" ? (
                <div className="flex shrink-0 items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-0.5 @min-[480px]:px-1">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdatePrefs({
                        fontSizePct: Math.max(85, fontSizePct - 10)
                      })
                    }
                    className="h-8 px-1.5 text-xs text-[var(--ink)] @min-[360px]:px-2 @min-[480px]:px-2.5"
                    aria-label="Decrease font size"
                  >
                    A-
                  </button>
                  <span className="mono px-0.5 text-[10px] text-[var(--muted)] @min-[480px]:px-1">
                    {fontSizePct}%
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdatePrefs({
                        fontSizePct: Math.min(155, fontSizePct + 10)
                      })
                    }
                    className="h-8 px-1.5 text-xs text-[var(--ink)] @min-[360px]:px-2 @min-[480px]:px-2.5"
                    aria-label="Increase font size"
                  >
                    A+
                  </button>
                </div>
              ) : (
                <div className="flex shrink-0 items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-0.5 @min-[480px]:px-1">
                  <button
                    type="button"
                    disabled={pdfZoomMultiplier <= PDF_ZOOM_MIN}
                    onClick={() =>
                      onAdjustPdfZoom((z) =>
                        clampPdfZoomMultiplier(z - PDF_ZOOM_STEP)
                      )
                    }
                    className="flex h-8 w-6 items-center justify-center text-[var(--ink)] disabled:opacity-35 @min-[480px]:w-8"
                    aria-label="Zoom out PDF"
                  >
                    <MagnifyingGlassMinus size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={onResetPdfZoom}
                    className="mono flex h-8 items-center gap-1 px-1 text-[10.5px] text-[var(--ink)] hover:text-[var(--cobalt)] @min-[480px]:px-1.5"
                    aria-label="Reset PDF zoom to fit width"
                    title="Reset zoom to Fit Width"
                  >
                    <span>{Math.round(pdfZoomMultiplier * 100)}%</span>
                    {Math.abs(pdfZoomMultiplier - PDF_ZOOM_DEFAULT) > 0.02 && (
                      <span className="lbl hidden rounded-full bg-[var(--cobalt-soft)] px-1.5 py-0.5 text-[9px] text-[var(--cobalt)] @min-[480px]:inline">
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
                    className="flex h-8 w-6 items-center justify-center text-[var(--ink)] disabled:opacity-35 @min-[480px]:w-8"
                    aria-label="Zoom in PDF"
                  >
                    <MagnifyingGlassPlus size={14} />
                  </button>
                </div>
              )}

              <div className="hidden shrink-0 items-center gap-1.5 @min-[680px]:flex">
                {book.ebookFormat === "epub" && (
                  <>
                    <div
                      className="hidden items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5 @min-[1340px]:flex"
                      role="group"
                      aria-label="Font family"
                    >
                      {(["serif", "sans"] as ReaderFontFamily[]).map((f) => (
                        <button
                          key={f}
                          type="button"
                          aria-pressed={readerPrefs.fontFamily === f}
                          onClick={() => onUpdatePrefs({ fontFamily: f })}
                          className={`lbl h-7 rounded-full px-2 text-[10px] transition-colors ${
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
                      className="hidden items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5 @min-[1340px]:flex"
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
                      className="hidden items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5 @min-[1340px]:flex"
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
                  </>
                )}

                <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5">
                  {(["paper", "sepia", "night"] as ReaderTheme[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={readerTheme === t}
                      onClick={() => onUpdatePrefs({ theme: t })}
                      className={`lbl h-7 rounded-full px-2.5 text-[10.5px] transition-colors ${
                        readerTheme === t
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {READER_THEMES[t].label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  aria-pressed={autoTimerEnabled || timerRunning}
                  onClick={onToggleAutoTimer}
                  className={`lbl hidden h-8 items-center rounded-full border px-3 text-[10.5px] transition-colors @min-[920px]:inline-flex ${
                    autoTimerEnabled || timerRunning
                      ? "border-transparent bg-[var(--cobalt-soft)] text-[var(--cobalt)]"
                      : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                  }`}
                  title="Automatically track reading time while reading"
                >
                  <span className="inline-flex items-center gap-1">
                    <Timer size={12} />
                    {timerRunning ? "Timer on" : "Auto-timer"}
                  </span>
                </button>

                <button
                  type="button"
                  aria-pressed={splitView}
                  onClick={onToggleSplitView}
                  className={`lbl hidden h-8 items-center gap-1.5 rounded-full border px-3 text-[10.5px] transition-colors lg:@min-[880px]:inline-flex ${
                    splitView
                      ? "border-transparent bg-[var(--sage)] text-white"
                      : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)]"
                  }`}
                  aria-label="Toggle split view with journal"
                  title="Read side-by-side with your journal"
                >
                  <Columns size={13} />
                  Split Journal
                </button>

                {hasSourcePdf &&
                  pdfConversionEnabled &&
                  onStartConversion &&
                  (!activeConversionJob ||
                    activeConversionJob.status === "completed" ||
                    activeConversionJob.status === "failed" ||
                    activeConversionJob.status === "canceled") && (
                    <button
                      type="button"
                      data-testid="reconvert-epub-button"
                      onClick={() =>
                        onStartConversion(
                          book.genre === "Manga and Comics" ? "image" : "auto"
                        )
                      }
                      className="lbl box-btn hidden h-8 px-2.5 text-[10.5px] @min-[1340px]:inline-flex"
                      title="Re-convert EPUB from the saved Source PDF"
                      aria-label="Re-convert EPUB from Source PDF"
                    >
                      Re-convert
                    </button>
                  )}

                <button
                  type="button"
                  disabled={uploading}
                  onClick={onTriggerFilePicker}
                  className="lbl box-btn hidden h-8 px-2.5 @min-[1340px]:inline-flex"
                  title="Replace attached EPUB or PDF"
                  aria-label="Replace attached ebook"
                >
                  <UploadSimple size={13} />
                </button>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={onRemoveEbook}
                  className="hidden h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)] @min-[1340px]:flex"
                  title="Remove attached ebook file"
                  aria-label="Remove attached ebook"
                >
                  <Trash size={13} />
                </button>
              </div>

              <button
                type="button"
                data-testid="reader-settings-toggle"
                onClick={onToggleMobileSettings}
                aria-label="Reader settings"
                aria-expanded={mobileSettingsOpen}
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors @min-[1340px]:hidden ${
                  mobileSettingsOpen
                    ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                    : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)]"
                }`}
              >
                <SlidersHorizontal size={15} />
              </button>

              <button
                type="button"
                data-testid="kindle-mode-toggle"
                aria-pressed={kindleMode}
                onClick={onToggleKindleMode}
                className={`lbl h-8 shrink-0 rounded-full border px-1.5 text-[10.5px] transition-colors @min-[360px]:px-2 @min-[480px]:px-2.5 ${
                  kindleMode
                    ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                    : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--ink)]/40"
                }`}
                title={
                  kindleMode
                    ? "Exit Kindle distraction-free mode"
                    : "Kindle distraction-free mode (tap edges to turn pages)"
                }
              >
                {kindleMode ? (
                  <>
                    <span className="@min-[480px]:hidden">Exit</span>
                    <span className="hidden @min-[480px]:inline">
                      Exit Kindle
                    </span>
                  </>
                ) : (
                  "Kindle"
                )}
              </button>

              <button
                type="button"
                onClick={onToggleFocusMode}
                className="lbl box-btn h-8 w-8 shrink-0 px-0 @min-[480px]:w-auto @min-[480px]:px-2.5"
                aria-label={
                  focusMode
                    ? "Exit focus reading mode"
                    : "Enter focus reading mode"
                }
                title={focusMode ? "Exit focus mode" : "Focus reading mode"}
              >
                {focusMode ? <ArrowsIn size={14} /> : <ArrowsOut size={14} />}
              </button>
            </div>
          </div>

          {mobileSettingsOpen && (
            <div
              data-testid="reader-settings-panel"
              className="mt-2.5 flex flex-col gap-2.5 border-t border-[var(--hairline)] pt-2.5 @min-[1340px]:hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="lbl rounded-full bg-[var(--sage-soft)] px-2.5 py-1 text-[10px] text-[var(--sage)]">
                  {(book.ebookFormat || "").toUpperCase()}
                  {book.ebookSizeBytes
                    ? ` · ${formatFileSize(book.ebookSizeBytes)}`
                    : ""}
                  {fromCache ? " · Offline ready" : ""}
                </span>

                <div className="flex items-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] p-0.5">
                  {(["paper", "sepia", "night"] as ReaderTheme[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={readerTheme === t}
                      onClick={() => onUpdatePrefs({ theme: t })}
                      className={`lbl h-8 rounded-full px-2.5 text-[10.5px] transition-colors ${
                        readerTheme === t
                          ? "bg-[var(--ink)] text-[var(--sheet)]"
                          : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {READER_THEMES[t].label}
                    </button>
                  ))}
                </div>
              </div>

              {book.ebookFormat === "epub" && (
                <div
                  role="group"
                  aria-label="Reading comfort presets"
                  data-testid="reader-comfort-presets"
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
                        className={`lbl h-8 rounded-full px-2.5 text-[10px] transition-colors ${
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
                        className={`lbl h-8 rounded-full px-2.5 text-[10px] transition-colors ${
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
                        className={`lbl h-8 rounded-full px-2.5 text-[10px] transition-colors ${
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

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="toggle-annotations-visibility"
                    aria-pressed={readerPrefs.showAnnotations}
                    onClick={() =>
                      onUpdatePrefs({
                        showAnnotations: !readerPrefs.showAnnotations
                      })
                    }
                    className={`lbl h-9 rounded-full border px-3 text-[10.5px] transition-colors ${
                      readerPrefs.showAnnotations
                        ? "border-transparent bg-[var(--sage-soft)] text-[var(--sage)]"
                        : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      {readerPrefs.showAnnotations ? (
                        <Eye size={13} />
                      ) : (
                        <EyeSlash size={13} />
                      )}
                      {readerPrefs.showAnnotations
                        ? "Highlights on"
                        : "Highlights hidden"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={onToggleAutoTimer}
                    className={`lbl h-9 rounded-full border px-3 text-[10.5px] transition-colors ${
                      autoTimerEnabled || timerRunning
                        ? "border-transparent bg-[var(--cobalt-soft)] text-[var(--cobalt)]"
                        : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)]"
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      <Timer size={12} />
                      {timerRunning ? "Timer on" : "Auto-timer"}
                    </span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {!hasSourcePdf &&
                    book.ebookFormat === "pdf" &&
                    pdfConversionEnabled &&
                    onStartConversion &&
                    (!activeConversionJob ||
                      activeConversionJob.status === "failed" ||
                      activeConversionJob.status === "canceled") && (
                      <button
                        type="button"
                        onClick={() => {
                          onCloseMobileSettings();
                          onStartConversion(
                            book.genre === "Manga and Comics" ? "image" : "auto"
                          );
                        }}
                        className="lbl box-btn h-9 px-3 text-[10.5px]"
                      >
                        {book.genre === "Manga and Comics"
                          ? "Convert to Image EPUB"
                          : "Convert to EPUB"}
                      </button>
                    )}
                  {hasSourcePdf &&
                    pdfConversionEnabled &&
                    onStartConversion &&
                    (!activeConversionJob ||
                      activeConversionJob.status === "completed" ||
                      activeConversionJob.status === "failed" ||
                      activeConversionJob.status === "canceled") && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onCloseMobileSettings();
                            onStartConversion(
                              book.genre === "Manga and Comics"
                                ? "image"
                                : "auto"
                            );
                          }}
                          className="lbl box-btn h-9 px-3 text-[10.5px]"
                        >
                          Re-convert EPUB
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onCloseMobileSettings();
                            onStartConversion("image");
                          }}
                          className="lbl box-btn h-9 px-3 text-[10.5px]"
                        >
                          Image EPUB
                        </button>
                      </>
                    )}
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => {
                      onCloseMobileSettings();
                      onTriggerFilePicker();
                    }}
                    className="lbl box-btn h-9 px-3 text-[10.5px]"
                    aria-label="Replace attached ebook"
                  >
                    <UploadSimple size={13} />
                    Replace
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => {
                      onCloseMobileSettings();
                      onRemoveEbook();
                    }}
                    className="lbl flex h-9 items-center gap-1 rounded-full border border-[var(--hairline)] px-3 text-[10.5px] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                    aria-label="Remove attached ebook"
                  >
                    <Trash size={13} />
                    Remove
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {activeConversionJob &&
        activeConversionJob.status !== "completed" &&
        activeConversionJob.status !== "canceled" && (
          <div
            data-testid="pdf-conversion-banner"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink)]"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="lbl shrink-0 rounded-full bg-[var(--sage-soft)] px-2 py-0.5 text-[10px] text-[var(--sage)]">
                PDF → EPUB
              </span>
              <span className="truncate text-[11.5px]">
                {activeConversionJob.message}
              </span>
              {activeConversionJob.progressTotal > 0 &&
                activeConversionJob.status !== "failed" && (
                  <span className="lbl shrink-0 text-[10.5px] text-[var(--muted)]">
                    {Math.min(
                      100,
                      Math.round(
                        (activeConversionJob.progressCurrent /
                          activeConversionJob.progressTotal) *
                          100
                      )
                    )}
                    %
                  </span>
                )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {activeConversionJob.status === "failed" && onStartConversion && (
                <button
                  type="button"
                  onClick={() => onStartConversion(activeConversionJob.mode)}
                  className="lbl rounded-full border border-[var(--sage)] px-2.5 py-0.5 text-[10px] text-[var(--sage)] hover:bg-[var(--sage)] hover:text-white"
                >
                  Retry
                </button>
              )}
              {activeConversionJob.status !== "failed" &&
                onCancelConversion && (
                  <button
                    type="button"
                    onClick={onCancelConversion}
                    className="lbl rounded-full border border-[var(--hairline)] px-2.5 py-0.5 text-[10px] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                  >
                    Cancel
                  </button>
                )}
            </div>
          </div>
        )}
    </div>
  );
}
