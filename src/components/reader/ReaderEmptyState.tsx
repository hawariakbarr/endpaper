"use client";

import { BookOpenText, UploadSimple, X } from "@phosphor-icons/react";
import type { Book, EbookAttachJobSnapshot } from "@/types/library";
import { DownloadProgressBar } from "@/components/DownloadProgressBar";
import { UploadProgressCard } from "@/components/UploadProgressCard";
import {
  formatDownloadMetricsLine,
  formatStageLabel
} from "@/lib/download-format";
import {
  formatAttachJobStatus,
  isTerminalAttachStatus
} from "@/lib/ebook-attach-poll";
import type { UploadProgressSnapshot } from "@/lib/upload-xhr";

export interface ReaderEmptyStateProps {
  book: Book;
  uploading: boolean;
  uploadProgress: { fileName: string; progress: UploadProgressSnapshot } | null;
  error: string | null;
  activeDownloadJob?: EbookAttachJobSnapshot | null;
  downloadClockNow?: number;
  cancellingDownloadJob?: boolean;
  onCancelUpload: () => void;
  onCancelDownloadJob?: (job: EbookAttachJobSnapshot) => void;
  onTriggerFilePicker: () => void;
}

export function ReaderEmptyState({
  book,
  uploading,
  uploadProgress,
  error,
  activeDownloadJob,
  downloadClockNow,
  cancellingDownloadJob,
  onCancelUpload,
  onCancelDownloadJob,
  onTriggerFilePicker
}: ReaderEmptyStateProps) {
  const isRemoteDownloading = Boolean(
    activeDownloadJob && !isTerminalAttachStatus(activeDownloadJob.status)
  );

  return (
    <div className="flex h-full w-full flex-1 overflow-y-auto overscroll-contain px-4 py-8">
      <div className="stationery-card m-auto flex w-full max-w-2xl flex-col items-center p-6 text-center sm:p-10">
        {uploading && uploadProgress ? (
          <>
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--sage-soft)] text-[var(--sage)]">
              <BookOpenText size={26} />
            </div>
            <h3 className="serif mt-5 max-w-full text-2xl font-normal text-[var(--ink)] [overflow-wrap:anywhere]">
              Read {book.title} in your built-in reader
            </h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--muted)]">
              Attach your own EPUB or PDF file (up to 150 MB). It stays private
              in your library, caches offline in your browser, syncs your page
              bookmark automatically, and saves highlights straight into your
              Quotes.
            </p>
            {error && (
              <p
                role="alert"
                className="mt-4 max-w-full rounded-xl bg-[var(--danger-soft)] px-4 py-2 text-xs text-[var(--danger)] [overflow-wrap:anywhere]"
              >
                {error}
              </p>
            )}
            <div className="mt-5 w-full">
              <UploadProgressCard
                fileName={uploadProgress.fileName}
                progress={uploadProgress.progress}
                ariaLabel={`Ebook upload progress for ${book.title}`}
                statusMessage={
                  uploadProgress.progress.percent === 100
                    ? "Validating and saving ebook..."
                    : "Uploading file to your private library..."
                }
                onCancel={onCancelUpload}
                testId="reader-upload-progress"
              />
            </div>
          </>
        ) : isRemoteDownloading && activeDownloadJob ? (
          (() => {
            const metricsLine = formatDownloadMetricsLine({
              receivedBytes: activeDownloadJob.receivedBytes,
              totalBytes: activeDownloadJob.totalBytes,
              percent: activeDownloadJob.percent,
              speedBytesPerSec: activeDownloadJob.speedBytesPerSec
            });

            return (
              <>
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--cobalt-soft,rgba(79,116,168,0.12))] text-[var(--cobalt)]">
                  <BookOpenText size={26} />
                </div>
                <h3 className="serif mt-5 max-w-full text-2xl font-normal text-[var(--ink)] [overflow-wrap:anywhere]">
                  Downloading {book.title}
                </h3>
                <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--muted)]">
                  Fetching your ebook to your private library. The reader will
                  open automatically once the file finishes saving.
                </p>

                <div
                  data-testid="reader-download-progress"
                  className="mt-6 w-full max-w-md space-y-2.5 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4 text-left"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      data-testid="reader-download-stage"
                      className="lbl rounded-full border border-[var(--hairline)] bg-[var(--sheet)] px-2.5 py-0.5 text-[10px] text-[var(--cobalt)]"
                    >
                      {formatStageLabel(activeDownloadJob.status)}
                    </span>
                    {metricsLine && (
                      <span
                        data-testid="reader-download-metrics"
                        className="mono text-[11px] text-[var(--muted)]"
                      >
                        {metricsLine}
                      </span>
                    )}
                  </div>

                  <DownloadProgressBar
                    ariaLabel={`Ebook download progress for ${book.title}`}
                    totalBytes={activeDownloadJob.totalBytes}
                    percent={activeDownloadJob.percent}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <p
                      data-testid="reader-download-status"
                      className="min-w-0 flex-1 text-xs text-[var(--muted)] [overflow-wrap:anywhere]"
                    >
                      {formatAttachJobStatus(
                        activeDownloadJob,
                        downloadClockNow
                      )}
                    </p>
                    {onCancelDownloadJob && (
                      <button
                        type="button"
                        disabled={cancellingDownloadJob}
                        onClick={() => onCancelDownloadJob(activeDownloadJob)}
                        data-testid="reader-download-cancel"
                        className="lbl box-btn h-8 shrink-0 border-[var(--danger)]/40 px-3 text-[10.5px] text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-50"
                      >
                        <X size={12} weight="bold" />
                        {cancellingDownloadJob ? "Cancelling..." : "Cancel"}
                      </button>
                    )}
                  </div>
                </div>
              </>
            );
          })()
        ) : (
          <>
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--sage-soft)] text-[var(--sage)]">
              <BookOpenText size={26} />
            </div>
            <h3 className="serif mt-5 max-w-full text-2xl font-normal text-[var(--ink)] [overflow-wrap:anywhere]">
              Read {book.title} in your built-in reader
            </h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--muted)]">
              Attach your own EPUB or PDF file (up to 150 MB). It stays private
              in your library, caches offline in your browser, syncs your page
              bookmark automatically, and saves highlights straight into your
              Quotes.
            </p>

            {error && (
              <p
                role="alert"
                className="mt-4 max-w-full rounded-xl bg-[var(--danger-soft)] px-4 py-2 text-xs text-[var(--danger)] [overflow-wrap:anywhere]"
              >
                {error}
              </p>
            )}

            <button
              type="button"
              disabled={uploading}
              onClick={onTriggerFilePicker}
              className="lbl box-btn box-btn-solid mt-6 h-11 px-6"
            >
              <UploadSimple size={15} weight="bold" />
              Attach EPUB or PDF
            </button>
          </>
        )}
      </div>
    </div>
  );
}
