"use client";

import { X } from "@phosphor-icons/react";
import { formatDownloadMetricsLine } from "@/lib/download-format";
import type { UploadProgressSnapshot } from "@/lib/upload-xhr";

interface UploadProgressCardProps {
  fileName?: string;
  progress: UploadProgressSnapshot;
  ariaLabel: string;
  statusMessage?: string;
  onCancel: () => void;
  testId?: string;
}

/**
 * Shared determinate upload progress card used by Add Book local uploads and
 * the EbookReaderPane attach/replace flows.
 */
export function UploadProgressCard({
  fileName,
  progress,
  ariaLabel,
  statusMessage,
  onCancel,
  testId = "local-upload-progress"
}: UploadProgressCardProps) {
  const hasTotal =
    typeof progress.totalBytes === "number" &&
    Number.isFinite(progress.totalBytes) &&
    progress.totalBytes > 0;
  const determinatePercent =
    hasTotal &&
    typeof progress.percent === "number" &&
    Number.isFinite(progress.percent)
      ? Math.max(0, Math.min(100, Math.round(progress.percent)))
      : null;

  const metricsLine = formatDownloadMetricsLine({
    receivedBytes: progress.loadedBytes,
    totalBytes: progress.totalBytes,
    percent: progress.percent,
    speedBytesPerSec: progress.speedBytesPerSec
  });

  return (
    <div
      data-testid={testId}
      className="mx-auto w-full min-w-0 max-w-md space-y-2.5 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3.5 text-left sm:p-4"
    >
      {fileName && (
        <p
          title={fileName}
          className="truncate text-xs font-medium text-[var(--ink)]"
        >
          {fileName}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          data-testid="upload-progress-stage"
          className="lbl rounded-full border border-[var(--hairline)] bg-[var(--sheet)] px-2.5 py-0.5 text-[10px] text-[var(--cobalt)]"
        >
          Uploading
        </span>
        {metricsLine && (
          <span
            data-testid="upload-progress-metrics"
            className="mono min-w-0 text-[11px] text-[var(--muted)]"
          >
            {metricsLine}
          </span>
        )}
      </div>

      <div
        role="progressbar"
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(determinatePercent !== null
          ? { "aria-valuenow": determinatePercent }
          : { "data-indeterminate": "true" })}
        className="h-2 w-full overflow-hidden rounded-full bg-[var(--hairline)]"
      >
        {determinatePercent !== null ? (
          <div
            className="h-full rounded-full bg-[var(--cobalt)] transition-[width] duration-150 ease-out"
            style={{ width: `${determinatePercent}%` }}
          />
        ) : (
          <div className="download-indeterminate-bar h-full rounded-full bg-[var(--cobalt)]" />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <p className="min-w-0 flex-1 text-xs text-[var(--muted)]">
          {statusMessage || "Uploading file..."}
        </p>
        <button
          type="button"
          onClick={onCancel}
          data-testid="upload-cancel-button"
          className="lbl box-btn h-8 shrink-0 px-3 text-[10.5px]"
        >
          <X size={12} weight="bold" />
          Cancel
        </button>
      </div>
    </div>
  );
}
