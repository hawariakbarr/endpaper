import { describe, expect, it } from "vitest";
import {
  formatByteProgress,
  formatByteSize,
  formatDownloadMetricsLine,
  formatStageLabel,
  formatTransferSpeed
} from "@/lib/download-format";
import { getNextPollDelayMs } from "@/lib/ebook-attach-poll";

describe("download-format", () => {
  it("formats byte sizes cleanly in B, KB (< 1 MB), and MB (>= 1 MB)", () => {
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(420 * 1024)).toBe("420 KB");
    expect(formatByteSize(1024 * 1024)).toBe("1.0 MB");
    expect(formatByteSize(Math.round(1.4 * 1024 * 1024))).toBe("1.4 MB");
  });

  it("formats paired byte progress in KB when total < 1 MB and MB when total >= 1 MB", () => {
    expect(formatByteProgress(420 * 1024, 860 * 1024)).toBe("420 / 860 KB");
    expect(
      formatByteProgress(
        Math.round(1.4 * 1024 * 1024),
        Math.round(5.2 * 1024 * 1024)
      )
    ).toBe("1.4 / 5.2 MB");
    expect(
      formatByteProgress(512 * 1024, Math.round(5.2 * 1024 * 1024))
    ).toBe("0.5 / 5.2 MB");
  });

  it("formats unknown-length byte progress without total or fake percentages", () => {
    expect(formatByteProgress(Math.round(1.4 * 1024 * 1024), null)).toBe(
      "1.4 MB"
    );
    expect(formatByteProgress(420 * 1024, undefined)).toBe("420 KB");
    expect(
      formatDownloadMetricsLine({
        receivedBytes: Math.round(1.4 * 1024 * 1024),
        totalBytes: null,
        percent: null,
        speedBytesPerSec: 320 * 1024
      })
    ).toBe("1.4 MB · 320 KB/s");
  });

  it("formats determinate metrics line with bytes, percentage, and speed", () => {
    expect(
      formatDownloadMetricsLine({
        receivedBytes: Math.round(1.4 * 1024 * 1024),
        totalBytes: Math.round(5.2 * 1024 * 1024),
        percent: 27,
        speedBytesPerSec: 480 * 1024
      })
    ).toBe("1.4 / 5.2 MB · 27% · 480 KB/s");
  });

  it("formats transfer speeds in KB/s and MB/s", () => {
    expect(formatTransferSpeed(0)).toBeNull();
    expect(formatTransferSpeed(null)).toBeNull();
    expect(formatTransferSpeed(320 * 1024)).toBe("320 KB/s");
    expect(formatTransferSpeed(Math.round(2.5 * 1024 * 1024))).toBe("2.5 MB/s");
  });

  it("maps every EbookAttachJobStage to a clear reader-facing label", () => {
    expect(formatStageLabel("queued")).toBe("Queued");
    expect(formatStageLabel("fetching_token")).toBe("Preparing download");
    expect(formatStageLabel("waiting_countdown")).toBe("Waiting for countdown");
    expect(formatStageLabel("downloading")).toBe("Downloading");
    expect(formatStageLabel("saving")).toBe("Validating and saving");
    expect(formatStageLabel("completed")).toBe("Ready");
    expect(formatStageLabel("failed")).toBe("Failed");
    expect(formatStageLabel("cancelled")).toBe("Cancelled");
  });
});

describe("ebook-attach-poll adaptive cadence", () => {
  it("polls at 500ms during downloading/saving and 1500ms during queued/countdown", () => {
    expect(getNextPollDelayMs("downloading")).toBe(500);
    expect(getNextPollDelayMs("saving")).toBe(500);
    expect(getNextPollDelayMs("queued")).toBe(1500);
    expect(getNextPollDelayMs("fetching_token")).toBe(1500);
    expect(getNextPollDelayMs("waiting_countdown")).toBe(1500);
  });
});
