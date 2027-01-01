"use client";

import { useState } from "react";
import {
  ArrowClockwise,
  CaretDown,
  CaretUp,
  DownloadSimple,
  X
} from "@phosphor-icons/react";
import {
  formatByteSize,
  formatDownloadMetricsLine,
  formatStageLabel
} from "@/lib/download-format";
import {
  DownloadProgressBar,
  getDeterminatePercent
} from "@/components/DownloadProgressBar";
import {
  formatAttachJobStatus,
  isTerminalAttachStatus
} from "@/lib/ebook-attach-poll";
import type { EbookAttachJobSnapshot } from "@/types/library";

interface DownloadTrayProps {
  jobs: EbookAttachJobSnapshot[];
  clockNow: number;
  cancellingJobIds?: Set<string>;
  retryingJobIds?: Set<string>;
  onCancelJob: (job: EbookAttachJobSnapshot) => void;
  onRetryJob: (job: EbookAttachJobSnapshot) => void;
  onOpenBook: (bookId: string, jobId: string) => void;
  onDismissJob: (jobId: string) => void;
  onClearFinished?: () => void;
}

/**
 * Collapsible floating tray displaying all active and recent background Ebook
 * Downloads for the signed-in reader, positioned cleanly above the mobile dock.
 */
export function DownloadTray({
  jobs,
  clockNow,
  cancellingJobIds,
  retryingJobIds,
  onCancelJob,
  onRetryJob,
  onOpenBook,
  onDismissJob,
  onClearFinished
}: DownloadTrayProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (jobs.length === 0) return null;

  const activeJobs = jobs.filter((job) => !isTerminalAttachStatus(job.status));
  const finishedCount = jobs.length - activeJobs.length;
  const completedCount = jobs.filter((j) => j.status === "completed").length;
  const failedCount = jobs.filter((j) => j.status === "failed").length;
  const topActive = activeJobs[0];

  const collapsedSummary = (() => {
    if (activeJobs.length > 0 && topActive) {
      const pct = getDeterminatePercent(topActive.totalBytes, topActive.percent);
      const topMetric =
        pct !== null
          ? `${pct}%`
          : topActive.receivedBytes > 0
            ? formatByteSize(topActive.receivedBytes)
            : formatStageLabel(topActive.status);
      return `${activeJobs.length} ${activeJobs.length === 1 ? "download" : "downloads"} · ${topMetric}`;
    }
    if (failedCount > 0 && completedCount > 0) {
      return `${completedCount} ready · ${failedCount} failed`;
    }
    if (failedCount > 0) {
      return `${failedCount} failed`;
    }
    if (completedCount > 0) {
      return `${completedCount} ready`;
    }
    return `${jobs.length} ${jobs.length === 1 ? "download" : "downloads"}`;
  })();

  if (collapsed) {
    return (
      <div
        data-testid="download-tray"
        data-collapsed="true"
        role="region"
        aria-label="Background ebook downloads"
        className="motion-tray fixed right-4 bottom-20 z-[65] max-w-[calc(100vw-2rem)] md:bottom-5"
      >
        <button
          type="button"
          data-testid="download-tray-toggle"
          aria-expanded={false}
          aria-label="Expand download tray"
          onClick={() => setCollapsed(false)}
          className="flex items-center gap-2.5 rounded-full border border-[var(--hairline)] bg-[var(--sheet)] px-3.5 py-2 text-xs text-[var(--ink)] shadow-lg transition-colors hover:bg-[var(--surface)]"
        >
          <DownloadSimple
            size={14}
            weight="bold"
            className="shrink-0 text-[var(--cobalt)]"
          />
          <span className="truncate font-medium">{collapsedSummary}</span>
          <CaretUp size={13} weight="bold" className="shrink-0 text-[var(--muted)]" />
        </button>
      </div>
    );
  }

  return (
    <section
      data-testid="download-tray"
      data-collapsed="false"
      aria-label="Background ebook downloads"
      className="motion-tray fixed right-4 bottom-20 z-[65] flex max-h-[calc(100dvh-6.5rem)] w-[min(23rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] shadow-lg md:bottom-5"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--hairline)] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <DownloadSimple
            size={14}
            weight="bold"
            className="shrink-0 text-[var(--cobalt)]"
          />
          <span className="lbl truncate text-[var(--cobalt)]">Downloads</span>
          <span className="lbl rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-2 py-0.5 text-[9.5px] text-[var(--muted)]">
            {activeJobs.length > 0
              ? `${activeJobs.length} active`
              : `${jobs.length} recent`}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {finishedCount > 0 && onClearFinished && (
            <button
              type="button"
              data-testid="download-tray-clear"
              aria-label="Clear finished downloads"
              onClick={onClearFinished}
              className="lbl rounded-full px-2 py-1 text-[10px] text-[var(--muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--ink)]"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            data-testid="download-tray-toggle"
            aria-expanded={true}
            aria-label="Collapse download tray"
            onClick={() => setCollapsed(true)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--ink)]"
          >
            <CaretDown size={13} weight="bold" />
          </button>
        </div>
      </div>

      {/* Scrollable list of tracked Book downloads */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-3">
        {jobs.map((job) => {
          const isActive = !isTerminalAttachStatus(job.status);
          const metricsLine = formatDownloadMetricsLine({
            receivedBytes: job.receivedBytes,
            totalBytes: job.totalBytes,
            percent: job.percent,
            speedBytesPerSec: job.speedBytesPerSec
          });
          const isCancelling = Boolean(cancellingJobIds?.has(job.id));
          const isRetrying = Boolean(retryingJobIds?.has(job.id));

          const stageColor =
            job.status === "completed"
              ? "text-[var(--sage)]"
              : job.status === "failed"
                ? "text-[var(--danger)]"
                : job.status === "cancelled"
                  ? "text-[var(--muted)]"
                  : "text-[var(--cobalt)]";

          return (
            <div
              key={job.id}
              data-testid={`download-tray-item-${job.bookId}`}
              data-job-id={job.id}
              data-job-status={job.status}
              className="space-y-2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <p
                  title={job.bookTitle}
                  className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--ink)]"
                >
                  {job.bookTitle}
                </p>
                <span
                  data-testid={`download-tray-stage-${job.bookId}`}
                  className={`lbl shrink-0 rounded-full border border-[var(--hairline)] bg-[var(--sheet)] px-2 py-0.5 text-[9.5px] ${stageColor}`}
                >
                  {formatStageLabel(job.status)}
                </span>
              </div>

              {isActive && (
                <DownloadProgressBar
                  ariaLabel={`Ebook download progress for ${job.bookTitle}`}
                  totalBytes={job.totalBytes}
                  percent={job.percent}
                  trackClassName="h-1.5"
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  data-testid={`download-tray-metrics-${job.bookId}`}
                  className={`min-w-0 flex-1 text-[11px] leading-snug [overflow-wrap:anywhere] ${
                    job.status === "failed"
                      ? "text-[var(--danger)]"
                      : job.status === "completed"
                        ? "text-[var(--sage)]"
                        : "text-[var(--muted)]"
                  }`}
                >
                  {isActive ? (
                    metricsLine ? (
                      <span className="mono">{metricsLine}</span>
                    ) : (
                      formatAttachJobStatus(job, clockNow)
                    )
                  ) : job.status === "failed" ? (
                    job.error || job.message
                  ) : job.status === "completed" ? (
                    job.receivedBytes > 0 ? (
                      `${formatByteSize(job.receivedBytes)} · Ready to read`
                    ) : (
                      "Ready to read"
                    )
                  ) : (
                    job.message || "Download cancelled."
                  )}
                </span>

                <div className="flex shrink-0 items-center gap-1.5">
                  {isActive && (
                    <button
                      type="button"
                      disabled={isCancelling}
                      onClick={() => onCancelJob(job)}
                      data-testid={`download-tray-cancel-${job.bookId}`}
                      aria-label={`Cancel download for ${job.bookTitle}`}
                      className="lbl box-btn h-7 border-[var(--danger)]/40 px-2.5 text-[10px] text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-50"
                    >
                      <X size={11} weight="bold" />
                      {isCancelling ? "Cancelling..." : "Cancel"}
                    </button>
                  )}

                  {job.status === "failed" && (
                    <>
                      <button
                        type="button"
                        disabled={isRetrying}
                        onClick={() => onRetryJob(job)}
                        data-testid={`download-tray-retry-${job.bookId}`}
                        aria-label={`Retry download for ${job.bookTitle}`}
                        className="lbl box-btn box-btn-solid h-7 px-2.5 text-[10px] disabled:opacity-50"
                      >
                        <ArrowClockwise size={11} weight="bold" />
                        {isRetrying ? "Retrying..." : "Retry"}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDismissJob(job.id)}
                        data-testid={`download-tray-dismiss-${job.bookId}`}
                        aria-label={`Dismiss download for ${job.bookTitle}`}
                        className="lbl box-btn h-7 px-2 text-[10px] text-[var(--muted)]"
                      >
                        Dismiss
                      </button>
                    </>
                  )}

                  {job.status === "cancelled" && (
                    <button
                      type="button"
                      onClick={() => onDismissJob(job.id)}
                      data-testid={`download-tray-dismiss-${job.bookId}`}
                      aria-label={`Dismiss download for ${job.bookTitle}`}
                      className="lbl box-btn h-7 px-2 text-[10px] text-[var(--muted)]"
                    >
                      Dismiss
                    </button>
                  )}

                  {job.status === "completed" && (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenBook(job.bookId, job.id)}
                        data-testid={`download-tray-open-${job.bookId}`}
                        aria-label={`Open ${job.bookTitle} in reader`}
                        className="lbl box-btn box-btn-solid h-7 px-2.5 text-[10px]"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => onDismissJob(job.id)}
                        data-testid={`download-tray-dismiss-${job.bookId}`}
                        aria-label={`Dismiss download for ${job.bookTitle}`}
                        className="lbl box-btn h-7 px-2 text-[10px] text-[var(--muted)]"
                      >
                        Dismiss
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
