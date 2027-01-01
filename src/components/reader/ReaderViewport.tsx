"use client";

import type { MouseEvent, RefObject } from "react";
import { Note } from "@phosphor-icons/react";
import type { Book, ReaderAnnotation } from "@/types/library";
import type { ReaderPrefs, ReaderTheme } from "@/lib/reader-prefs";
import {
  getAnnotationNotes,
  getAnnotationStyleKind
} from "@/lib/reader-annotations";
import type { UploadProgressSnapshot } from "@/lib/upload-xhr";
import { UploadProgressCard } from "@/components/UploadProgressCard";
import {
  formatFileSize,
  getAnnotationStyle
} from "@/components/reader/reader-constants";

export interface EpubNoteBadgeItem {
  annotation: ReaderAnnotation;
  left: number;
  top: number;
  noteCount: number;
}

export interface ReaderViewportProps {
  book: Book;
  readerTheme: ReaderTheme;
  readerPrefs: ReaderPrefs;
  activeKindleMode: boolean;
  focusMode: boolean;
  uploading: boolean;
  uploadProgress: { fileName: string; progress: UploadProgressSnapshot } | null;
  loading: boolean;
  loadProgress: { loaded: number; total: number } | null;
  error: string | null;
  annotations: ReaderAnnotation[];
  epubNoteBadges: EpubNoteBadgeItem[];
  pdfPage: number;
  pdfZoomMultiplier: number;
  pdfPageText: string;
  epubContainerRef: RefObject<HTMLDivElement | null>;
  pdfScrollContainerRef: RefObject<HTMLDivElement | null>;
  pdfPinchWrapperRef: RefObject<HTMLDivElement | null>;
  pdfCanvasRef: RefObject<HTMLCanvasElement | null>;
  pdfTextLayerRef: RefObject<HTMLDivElement | null>;
  pdfTextContainerRef: RefObject<HTMLParagraphElement | null>;
  onCancelUpload: () => void;
  onRetryDownload: () => void;
  onTriggerFilePicker: () => void;
  onInspectAnnotation: (
    annotation: ReaderAnnotation,
    e: MouseEvent<HTMLButtonElement>
  ) => void;
  onPdfTextSelection: () => void;
}

export function ReaderViewport({
  book,
  readerTheme,
  readerPrefs,
  activeKindleMode,
  focusMode,
  uploading,
  uploadProgress,
  loading,
  loadProgress,
  error,
  annotations,
  epubNoteBadges,
  pdfPage,
  pdfZoomMultiplier,
  pdfPageText,
  epubContainerRef,
  pdfScrollContainerRef,
  pdfPinchWrapperRef,
  pdfCanvasRef,
  pdfTextLayerRef,
  pdfTextContainerRef,
  onCancelUpload,
  onRetryDownload,
  onTriggerFilePicker,
  onInspectAnnotation,
  onPdfTextSelection
}: ReaderViewportProps) {
  return (
    <>
      {uploading && uploadProgress && (
        <div
          data-testid="reader-replace-upload-overlay"
          className="absolute inset-0 z-20 flex flex-col overflow-y-auto overscroll-contain bg-[var(--sheet)]/90 p-3 backdrop-blur-xs sm:p-6"
        >
          <div className="m-auto w-full max-w-md space-y-2.5 text-center">
            <span className="lbl text-[var(--cobalt)]">
              REPLACING ATTACHED EBOOK
            </span>
            <UploadProgressCard
              fileName={uploadProgress.fileName}
              progress={uploadProgress.progress}
              ariaLabel={`Ebook upload progress for ${book.title}`}
              statusMessage={
                uploadProgress.progress.percent === 100
                  ? "Validating and saving replacement file..."
                  : "Uploading replacement file..."
              }
              onCancel={onCancelUpload}
              testId="reader-upload-progress"
            />
          </div>
        </div>
      )}

      {loading && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-[var(--sheet)]/85 px-6 text-center">
          <p className="serif max-w-full text-base text-[var(--muted)] [overflow-wrap:anywhere]">
            Opening {book.ebookFileName || book.title}...
          </p>
          {loadProgress && loadProgress.total > 0 && (
            <p className="mono text-xs text-[var(--muted)]">
              Downloading {formatFileSize(loadProgress.loaded)} /{" "}
              {formatFileSize(loadProgress.total)} (
              {Math.min(
                100,
                Math.round((loadProgress.loaded / loadProgress.total) * 100)
              )}
              %)
            </p>
          )}
        </div>
      )}

      {error && (
        <div className="m-auto max-w-md rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-6 text-center">
          <p className="text-sm text-[var(--danger)]">{error}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onRetryDownload}
              className="lbl box-btn box-btn-solid"
            >
              Retry download
            </button>
            <button
              type="button"
              onClick={onTriggerFilePicker}
              className="lbl box-btn"
            >
              Attach another file
            </button>
          </div>
        </div>
      )}

      {book.ebookFormat === "epub" ? (
        <div
          data-testid="epub-margin-frame"
          className={`flex h-full w-full min-w-0 flex-1 ${
            readerPrefs.margins === "narrow"
              ? "px-2 sm:px-4"
              : readerPrefs.margins === "wide"
                ? "px-7 sm:px-16 md:px-24 lg:px-32"
                : "px-4 sm:px-9 md:px-12"
          } ${
            activeKindleMode || focusMode
              ? "pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))]"
              : "py-1"
          }`}
        >
          <div className="relative h-full w-full">
            <div
              ref={epubContainerRef}
              data-testid="epub-viewport"
              className="h-full w-full"
            />
            {readerPrefs.showAnnotations && epubNoteBadges.length > 0 && (
              <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
                {epubNoteBadges.map((b) => {
                  const pal = getAnnotationStyle(
                    b.annotation.color,
                    readerTheme
                  );
                  return (
                    <button
                      key={b.annotation.id}
                      type="button"
                      data-testid="epub-note-badge"
                      data-annotation-id={b.annotation.id}
                      data-kindle-chrome="true"
                      aria-label={`Open ${b.noteCount} ${b.noteCount === 1 ? "note" : "notes"} for ${b.annotation.text.slice(0, 32)}`}
                      onClick={(e) => onInspectAnnotation(b.annotation, e)}
                      style={{
                        left: `${b.left}px`,
                        top: `${b.top}px`,
                        backgroundColor: pal.swatch
                      }}
                      className="pointer-events-auto absolute flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full px-1 text-[9.5px] font-semibold text-white shadow-sm ring-1 ring-white/80 transition-opacity duration-150 hover:opacity-85"
                    >
                      <Note size={10} weight="fill" />
                      {b.noteCount > 1 && <span>{b.noteCount}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div
          ref={pdfScrollContainerRef}
          data-testid="pdf-scroll-container"
          className="h-full w-full overflow-auto [container-type:inline-size]"
          style={{
            touchAction: pdfZoomMultiplier > 1.02 ? "pan-x pan-y" : "pan-y"
          }}
        >
          <div className="flex min-h-full w-fit min-w-full flex-col items-center px-2.5 py-4 sm:px-4 sm:py-6">
            <div
              ref={pdfPinchWrapperRef}
              className="relative will-change-transform"
            >
              <canvas
                ref={pdfCanvasRef}
                data-testid="pdf-canvas"
                data-zoom-multiplier={pdfZoomMultiplier.toFixed(2)}
                className="block shrink-0 rounded-lg shadow-md"
              />
              {readerPrefs.showAnnotations && (
                <div
                  data-testid="pdf-highlights-layer"
                  className="pointer-events-none absolute inset-0 z-30 overflow-hidden rounded-lg"
                >
                  {annotations
                    .filter(
                      (a) =>
                        a.format === "pdf" &&
                        a.pageNumber === pdfPage &&
                        Array.isArray(a.rects) &&
                        a.rects.length > 0
                    )
                    .map((ann) => {
                      const pal = getAnnotationStyle(ann.color, readerTheme);
                      const styleKind = getAnnotationStyleKind(ann);
                      const annNotes = getAnnotationNotes(ann);
                      const hasNote = annNotes.length > 0;
                      const lastRect = ann.rects![ann.rects!.length - 1];
                      return (
                        <div key={ann.id}>
                          {ann.rects!.map((rect, idx) => (
                            <button
                              key={`${ann.id}-${idx}`}
                              type="button"
                              data-testid="pdf-highlight-rect"
                              data-annotation-style={styleKind}
                              data-kindle-chrome="true"
                              aria-label={
                                hasNote
                                  ? `${styleKind === "underline" ? "Underline" : "Highlight"} with ${annNotes.length} ${annNotes.length === 1 ? "note" : "notes"}: ${ann.text.slice(0, 40)}`
                                  : `${styleKind === "underline" ? "Underline" : "Highlight"}: ${ann.text.slice(0, 40)}`
                              }
                              onClick={(e) => onInspectAnnotation(ann, e)}
                              style={{
                                left: `${rect.x * 100}%`,
                                top: `${rect.y * 100}%`,
                                width: `${rect.w * 100}%`,
                                height: `${rect.h * 100}%`,
                                backgroundColor:
                                  styleKind === "underline"
                                    ? "transparent"
                                    : pal.fillRgba,
                                borderBottom:
                                  styleKind === "underline" || hasNote
                                    ? `2px solid ${pal.border}`
                                    : undefined
                              }}
                              className="pointer-events-auto absolute rounded-[2px] transition-opacity hover:opacity-75"
                            />
                          ))}
                          {hasNote && lastRect && (
                            <button
                              type="button"
                              data-testid="pdf-note-badge"
                              data-annotation-id={ann.id}
                              data-kindle-chrome="true"
                              aria-label={`Open ${annNotes.length} ${annNotes.length === 1 ? "note" : "notes"} for ${ann.text.slice(0, 32)}`}
                              onClick={(e) => onInspectAnnotation(ann, e)}
                              style={{
                                left: `${Math.max(1.5, Math.min(89, (lastRect.x + lastRect.w) * 100))}%`,
                                top: `${Math.max(1.5, Math.min(93, lastRect.y * 100 - 0.8))}%`,
                                backgroundColor: pal.swatch
                              }}
                              className="pointer-events-auto absolute flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-full px-1 text-[9.5px] font-semibold text-white shadow-sm ring-1 ring-white/80 transition-opacity duration-150 hover:opacity-85"
                            >
                              <Note size={10} weight="fill" />
                              {annNotes.length > 1 && (
                                <span>{annNotes.length}</span>
                              )}
                            </button>
                          )}
                        </div>
                      );
                    })}
                </div>
              )}
              <div
                ref={pdfTextLayerRef}
                data-testid="pdf-text-layer"
                onMouseUp={onPdfTextSelection}
                onTouchEnd={onPdfTextSelection}
                className="pdf-text-layer z-20"
              />
            </div>
            {pdfPageText && (
              <details className="mt-5 w-[min(42rem,calc(100cqw-1.5rem))] rounded-xl border border-[var(--hairline)] bg-[var(--sheet)] p-3.5 text-left text-[var(--ink)]">
                <summary className="lbl cursor-pointer text-[var(--muted)]">
                  Selectable page text (highlight to save quote)
                </summary>
                <p
                  ref={pdfTextContainerRef}
                  data-testid="pdf-selectable-text"
                  onMouseUp={onPdfTextSelection}
                  onTouchEnd={onPdfTextSelection}
                  className="serif mt-2.5 select-text text-sm leading-relaxed [overflow-wrap:anywhere]"
                >
                  {pdfPageText}
                </p>
              </details>
            )}
          </div>
        </div>
      )}
    </>
  );
}
