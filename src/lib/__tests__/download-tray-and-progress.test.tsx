import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DownloadTray } from "@/components/DownloadTray";
import {
  DownloadProgressBar,
  getDeterminatePercent
} from "@/components/DownloadProgressBar";
import type { EbookAttachJobSnapshot } from "@/types/library";

function makeJob(
  overrides: Partial<EbookAttachJobSnapshot>
): EbookAttachJobSnapshot {
  return {
    id: "job-1",
    bookId: "book-1",
    bookTitle: "Quiet Margins",
    source: "remote_url",
    status: "downloading",
    message: "Downloading...",
    receivedBytes: 512,
    totalBytes: 1024,
    percent: 50,
    speedBytesPerSec: 512,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides
  };
}

describe("DownloadProgressBar and DownloadTray controls", () => {
  it("clamps determinate percentages when totalBytes is positive and returns null otherwise", () => {
    expect(getDeterminatePercent(1024, 42.6)).toBe(43);
    expect(getDeterminatePercent(1024, -10)).toBe(0);
    expect(getDeterminatePercent(1024, 150)).toBe(100);
    expect(getDeterminatePercent(0, 50)).toBeNull();
    expect(getDeterminatePercent(undefined, 50)).toBeNull();
    expect(getDeterminatePercent(1024, undefined)).toBeNull();
  });

  it("renders determinate vs indeterminate progress bars accurately", () => {
    const detHtml = renderToStaticMarkup(
      <DownloadProgressBar
        ariaLabel="Ebook download progress"
        totalBytes={2048}
        percent={64.4}
      />
    );
    expect(detHtml).toContain('role="progressbar"');
    expect(detHtml).toContain('aria-valuenow="64"');
    expect(detHtml).toContain("transform:scaleX(0.64)");
    expect(detHtml).not.toContain("data-indeterminate");
    expect(detHtml).not.toContain("download-indeterminate-bar");

    const indetHtml = renderToStaticMarkup(
      <DownloadProgressBar
        ariaLabel="Ebook download progress"
        totalBytes={undefined}
        percent={undefined}
      />
    );
    expect(indetHtml).toContain('role="progressbar"');
    expect(indetHtml).toContain('data-indeterminate="true"');
    expect(indetHtml).toContain("download-indeterminate-bar");
    expect(indetHtml).not.toContain("aria-valuenow");
  });

  it("shows Retry + Dismiss only for failed jobs and Dismiss only for cancelled jobs", () => {
    const failedJob = makeJob({
      id: "job-failed",
      bookId: "book-failed",
      bookTitle: "Failed Book",
      status: "failed",
      error: "Upstream ebook download timed out. Please retry."
    });
    const cancelledJob = makeJob({
      id: "job-cancelled",
      bookId: "book-cancelled",
      bookTitle: "Cancelled Book",
      status: "cancelled",
      message: "Download cancelled."
    });

    const html = renderToStaticMarkup(
      <DownloadTray
        jobs={[failedJob, cancelledJob]}
        clockNow={1_700_000_000_000}
        onCancelJob={vi.fn()}
        onRetryJob={vi.fn()}
        onOpenBook={vi.fn()}
        onDismissJob={vi.fn()}
      />
    );

    expect(html).toContain('data-testid="download-tray-retry-book-failed"');
    expect(html).toContain('data-testid="download-tray-dismiss-book-failed"');
    expect(html).not.toContain(
      'data-testid="download-tray-retry-book-cancelled"'
    );
    expect(html).toContain(
      'data-testid="download-tray-dismiss-book-cancelled"'
    );
  });

  it("renders Clear button in DownloadTray header only when finished items exist", () => {
    const activeJob = makeJob({
      id: "job-active",
      bookId: "book-active",
      bookTitle: "Active Book",
      status: "downloading"
    });
    const completedJob = makeJob({
      id: "job-done",
      bookId: "book-done",
      bookTitle: "Done Book",
      status: "completed"
    });

    const activeOnlyHtml = renderToStaticMarkup(
      <DownloadTray
        jobs={[activeJob]}
        clockNow={1_700_000_000_000}
        onCancelJob={vi.fn()}
        onRetryJob={vi.fn()}
        onOpenBook={vi.fn()}
        onDismissJob={vi.fn()}
        onClearFinished={vi.fn()}
      />
    );
    expect(activeOnlyHtml).not.toContain('data-testid="download-tray-clear"');

    const withFinishedHtml = renderToStaticMarkup(
      <DownloadTray
        jobs={[activeJob, completedJob]}
        clockNow={1_700_000_000_000}
        onCancelJob={vi.fn()}
        onRetryJob={vi.fn()}
        onOpenBook={vi.fn()}
        onDismissJob={vi.fn()}
        onClearFinished={vi.fn()}
      />
    );
    expect(withFinishedHtml).toContain('data-testid="download-tray-clear"');
  });
});
