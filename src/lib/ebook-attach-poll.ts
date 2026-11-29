import type { EbookAttachJobSnapshot } from "@/types/library";

const INITIAL_POLL_DELAY_MS = 1500;
const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 90;

export function formatAttachJobStatus(
  job: EbookAttachJobSnapshot,
  nowMs = Date.now()
): string {
  if (job.status === "waiting_countdown" && job.countdownEndsAt) {
    const remaining = Math.max(
      0,
      Math.ceil((job.countdownEndsAt - nowMs) / 1000)
    );
    return remaining > 0
      ? `Waiting for WeLib countdown (~${remaining}s remaining)...`
      : "Countdown finished, requesting download link...";
  }
  return job.message || "Fetching ebook...";
}

export interface AttachJobPollCallbacks {
  onUpdate: (job: EbookAttachJobSnapshot) => void;
  onCompleted: (job: EbookAttachJobSnapshot) => void;
  onFailed: (message: string) => void;
  timeoutMessage: string;
  fallbackErrorMessage: string;
}

/**
 * Polls GET /api/books/[bookId]/ebook?jobId=... until the server-side attach job
 * reaches a terminal state (completed or failed) or times out. Returns a cancel
 * function safe to call from React useEffect cleanup.
 */
export function startAttachJobPoll(
  bookId: string,
  jobId: string,
  callbacks: AttachJobPollCallbacks
): () => void {
  let cancelled = false;
  let pollCount = 0;
  let timer: number | null = null;

  const poll = async () => {
    if (cancelled) return;
    pollCount++;
    if (pollCount > MAX_POLL_ATTEMPTS) {
      callbacks.onFailed(callbacks.timeoutMessage);
      return;
    }

    try {
      const res = await fetch(
        `/api/books/${encodeURIComponent(bookId)}/ebook?jobId=${encodeURIComponent(jobId)}`,
        { cache: "no-store" }
      );
      if (cancelled) return;
      if (!res.ok) {
        if (res.status >= 500 || res.status === 429 || res.status === 408) {
          // Transient proxy/upstream poll error: retry on next interval
          if (!cancelled) {
            timer = window.setTimeout(() => void poll(), POLL_INTERVAL_MS);
          }
          return;
        }
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        callbacks.onFailed(data.error || callbacks.fallbackErrorMessage);
        return;
      }

      const data = (await res.json().catch(() => ({}))) as {
        job?: EbookAttachJobSnapshot;
        error?: string;
      };
      if (!data.job) {
        callbacks.onFailed(data.error || callbacks.fallbackErrorMessage);
        return;
      }

      const latest = data.job;
      if (latest.status === "completed" && latest.book) {
        callbacks.onCompleted(latest);
        return;
      }
      if (latest.status === "failed") {
        callbacks.onFailed(latest.error || callbacks.fallbackErrorMessage);
        return;
      }

      callbacks.onUpdate(latest);
    } catch {
      // Transient client poll error: retry on next interval
    }

    if (!cancelled) {
      timer = window.setTimeout(() => void poll(), POLL_INTERVAL_MS);
    }
  };

  timer = window.setTimeout(() => void poll(), INITIAL_POLL_DELAY_MS);
  return () => {
    cancelled = true;
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };
}
