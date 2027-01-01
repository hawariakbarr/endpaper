"use client";

/**
 * Clamps a determinate percentage into [0, 100] when `totalBytes` is known
 * and positive; returns `null` when indeterminate.
 */
export function getDeterminatePercent(
  totalBytes?: number | null,
  percent?: number | null
): number | null {
  const hasTotal =
    typeof totalBytes === "number" &&
    Number.isFinite(totalBytes) &&
    totalBytes > 0;
  if (
    hasTotal &&
    typeof percent === "number" &&
    Number.isFinite(percent)
  ) {
    return Math.max(0, Math.min(100, Math.round(percent)));
  }
  return null;
}

interface DownloadProgressBarProps {
  ariaLabel: string;
  totalBytes?: number | null;
  percent?: number | null;
  trackClassName?: string;
  barClassName?: string;
}

/**
 * Shared determinate/indeterminate progress bar used across DownloadTray,
 * UploadProgressCard, AddBookModal, and EbookReaderPane.
 */
export function DownloadProgressBar({
  ariaLabel,
  totalBytes,
  percent,
  trackClassName = "h-2",
  barClassName = "duration-200"
}: DownloadProgressBarProps) {
  const determinatePercent = getDeterminatePercent(totalBytes, percent);

  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(determinatePercent !== null
        ? { "aria-valuenow": determinatePercent }
        : { "data-indeterminate": "true" })}
      className={`${trackClassName} w-full overflow-hidden rounded-full bg-[var(--hairline)]`}
    >
      {determinatePercent !== null ? (
        <div
          className={`h-full w-full origin-left rounded-full bg-[var(--cobalt)] transition-transform ease-[var(--ease-out)] ${barClassName}`}
          style={{ transform: `scaleX(${determinatePercent / 100})` }}
        />
      ) : (
        <div className="download-indeterminate-bar h-full rounded-full bg-[var(--cobalt)]" />
      )}
    </div>
  );
}
