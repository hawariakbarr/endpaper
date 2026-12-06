import type {
  EbookAttachJobSnapshot,
  EbookAttachJobStage
} from "@/types/library";

const FAST_POLL_INTERVAL_MS = 500;
const SLOW_POLL_INTERVAL_MS = 1500;
const MAX_POLL_DURATION_MS = 180_000;

/**
 * Returns the adaptive polling interval: 500ms while bytes are actively
 * streaming or saving, and 1500ms while queued or waiting on countdowns.
 */
export function getNextPollDelayMs(status: EbookAttachJobStage): number {
  return status === "downloading" || status === "saving"
    ? FAST_POLL_INTERVAL_MS
    : SLOW_POLL_INTERVAL_MS;
}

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
  if (job.status === "cancelled") {
    return job.message || "Download cancelled.";
  }
  return job.message || "Fetching ebook...";
}

export interface AttachJobPollCallbacks {
  onUpdate: (job: EbookAttachJobSnapshot) => void;
  onCompleted: (job: EbookAttachJobSnapshot) => void;
  onFailed: (message: string) => void;
  onCancelled?: (job: EbookAttachJobSnapshot) => void;
  timeoutMessage: string;
  fallbackErrorMessage: string;
  initialStatus?: EbookAttachJobStage;
}

/**
 * Polls GET /api/books/[bookId]/ebook?jobId=... until the server-side attach job
 * reaches a terminal state (completed, failed, or cancelled) or times out.
 * Returns a cancel function safe to call from React useEffect cleanup.
 */
export function startAttachJobPoll(
  bookId: string,
  jobId: string,
  callbacks: AttachJobPollCallbacks
): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let currentDelayMs = getNextPollDelayMs(callbacks.initialStatus ?? "queued");
  const deadline = Date.now() + MAX_POLL_DURATION_MS;

  const scheduleNext = (delayMs: number) => {
    if (cancelled) return;
    timer = globalThis.setTimeout(() => void poll(), delayMs);
  };

  const poll = async () => {
    if (cancelled) return;
    if (Date.now() > deadline) {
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
          // Transient proxy/upstream poll error: retry on current cadence
          scheduleNext(currentDelayMs);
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
      if (latest.status === "cancelled") {
        if (callbacks.onCancelled) {
          callbacks.onCancelled(latest);
        } else {
          callbacks.onFailed(latest.message || "Download cancelled.");
        }
        return;
      }

      currentDelayMs = getNextPollDelayMs(latest.status);
      callbacks.onUpdate(latest);
    } catch {
      // Transient client poll error: retry on current cadence
    }

    scheduleNext(currentDelayMs);
  };

  scheduleNext(currentDelayMs);
  return () => {
    cancelled = true;
    if (timer !== null) {
      globalThis.clearTimeout(timer);
      timer = null;
    }
  };
}
