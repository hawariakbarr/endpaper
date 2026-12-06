import type { EbookAttachJobStage } from "@/types/library";

const KB = 1024;
const MB = 1024 * 1024;

/** Formats a byte count cleanly in B, KB (< 1 MB), or MB (>= 1 MB). */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < KB) return `${Math.round(bytes)} B`;
  if (bytes < MB) return `${Math.round(bytes / KB)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}

/**
 * Formats transferred bytes against an optional total byte count, keeping units
 * consistent across the pair (KB below 1 MB, MB at or above 1 MB).
 */
export function formatByteProgress(
  receivedBytes: number,
  totalBytes?: number | null
): string {
  const safeReceived =
    Number.isFinite(receivedBytes) && receivedBytes > 0 ? receivedBytes : 0;
  if (
    typeof totalBytes === "number" &&
    Number.isFinite(totalBytes) &&
    totalBytes > 0
  ) {
    if (totalBytes < KB) {
      return `${Math.round(safeReceived)} / ${Math.round(totalBytes)} B`;
    }
    if (totalBytes < MB) {
      return `${Math.round(safeReceived / KB)} / ${Math.round(totalBytes / KB)} KB`;
    }
    return `${(safeReceived / MB).toFixed(1)} / ${(totalBytes / MB).toFixed(1)} MB`;
  }
  return formatByteSize(safeReceived);
}

/** Formats transfer rate in KB/s or MB/s, or returns null when inactive/zero. */
export function formatTransferSpeed(
  speedBytesPerSec?: number | null
): string | null {
  if (
    typeof speedBytesPerSec !== "number" ||
    !Number.isFinite(speedBytesPerSec) ||
    speedBytesPerSec <= 0
  ) {
    return null;
  }
  if (speedBytesPerSec >= MB) {
    return `${(speedBytesPerSec / MB).toFixed(1)} MB/s`;
  }
  return `${Math.max(1, Math.round(speedBytesPerSec / KB))} KB/s`;
}

const STAGE_LABELS: Record<EbookAttachJobStage, string> = {
  queued: "Queued",
  fetching_token: "Preparing download",
  waiting_countdown: "Waiting for countdown",
  downloading: "Downloading",
  saving: "Validating and saving",
  completed: "Ready",
  failed: "Failed",
  cancelled: "Cancelled"
};

/** Maps a server Ebook Download stage to a concise reader-facing label. */
export function formatStageLabel(status: EbookAttachJobStage): string {
  return STAGE_LABELS[status] ?? "Downloading";
}

/**
 * Formats the combined byte, percentage, and speed readout line, omitting fake
 * percentages when totalBytes is unknown.
 */
export function formatDownloadMetricsLine(metrics: {
  receivedBytes: number;
  totalBytes?: number | null;
  percent?: number | null;
  speedBytesPerSec?: number | null;
}): string {
  const hasTotal =
    typeof metrics.totalBytes === "number" &&
    Number.isFinite(metrics.totalBytes) &&
    metrics.totalBytes > 0;
  const speedText = formatTransferSpeed(metrics.speedBytesPerSec);

  if (metrics.receivedBytes <= 0 && !hasTotal && !speedText) {
    return "";
  }

  const parts: string[] = [
    formatByteProgress(metrics.receivedBytes, metrics.totalBytes)
  ];

  if (
    hasTotal &&
    typeof metrics.percent === "number" &&
    Number.isFinite(metrics.percent)
  ) {
    parts.push(`${Math.max(0, Math.min(100, Math.round(metrics.percent)))}%`);
  }

  if (speedText) {
    parts.push(speedText);
  }

  return parts.join(" · ");
}
