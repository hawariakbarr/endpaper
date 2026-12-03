import crypto from "node:crypto";
import { saveEbookFile } from "@/lib/ebook-storage";
import {
  ZlibAuthError,
  ZlibDownloadError,
  ZlibInvalidRefError,
  ZlibQuotaError,
  parseZlibSourceRef,
  resolveZlibBuffer
} from "@/lib/ebook-sources/zlib";
import {
  WeLibCookieExpiredError,
  WeLibDownloadError,
  WeLibInvalidRefError,
  WeLibRateLimitError,
  parseWelibSourceRef,
  resolveWelibBuffer
} from "@/lib/ebook-sources/welib";
import {
  LibgenDownloadError,
  LibgenInvalidRefError,
  parseLibgenSourceRef,
  resolveLibgenBuffer
} from "@/lib/ebook-sources/libgen";
import { updateBook } from "@/lib/storage";
import type {
  Book,
  BookFormat,
  EbookAttachJobSnapshot,
  EbookFormat
} from "@/types/library";

const JOB_TTL_MS = 15 * 60 * 1000;

interface JobRegistry {
  jobs: Map<string, EbookAttachJobSnapshot>;
  latestByBookId: Map<string, string>;
}

const globalForJobs = globalThis as typeof globalThis & {
  __exLibrisAttachJobRegistry?: JobRegistry;
};

function getRegistry(): JobRegistry {
  if (!globalForJobs.__exLibrisAttachJobRegistry) {
    globalForJobs.__exLibrisAttachJobRegistry = {
      jobs: new Map(),
      latestByBookId: new Map()
    };
  }
  return globalForJobs.__exLibrisAttachJobRegistry;
}

function pruneExpiredJobs(registry: JobRegistry): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of registry.jobs.entries()) {
    if (
      (job.status === "completed" || job.status === "failed") &&
      job.updatedAt < cutoff
    ) {
      registry.jobs.delete(id);
      if (registry.latestByBookId.get(job.bookId) === id) {
        registry.latestByBookId.delete(job.bookId);
      }
    }
  }
}

export function sanitizeAttachFileName(
  raw: string,
  format: EbookFormat
): string {
  const clean = raw
    .replace(/[^a-zA-Z0-9._\s-]/g, "")
    .trim()
    .slice(0, 140);
  if (!clean) return `book.${format}`;
  return clean.toLowerCase().endsWith(`.${format}`)
    ? clean
    : `${clean}.${format}`;
}

export function mapAttachError(err: unknown): { message: string; status: number } {
  if (err instanceof ZlibQuotaError || err instanceof WeLibRateLimitError) {
    return { message: err.message, status: 429 };
  }
  if (err instanceof ZlibAuthError || err instanceof ZlibDownloadError) {
    return { message: err.message, status: 502 };
  }
  if (err instanceof WeLibCookieExpiredError) {
    return { message: err.message, status: 503 };
  }
  if (err instanceof WeLibDownloadError || err instanceof LibgenDownloadError) {
    return { message: err.message, status: 502 };
  }
  if (
    err instanceof ZlibInvalidRefError ||
    err instanceof WeLibInvalidRefError ||
    err instanceof LibgenInvalidRefError
  ) {
    return { message: err.message, status: 400 };
  }
  const msg = err instanceof Error ? err.message : "Failed to attach ebook";
  const status = msg.includes("approved")
    ? 403
    : /size limit|ebook limit|upload limit/i.test(msg)
      ? 413
      : 400;
  return { message: msg, status };
}

export interface StartRemoteAttachJobParams {
  bookId: string;
  userId?: string;
  bookTitle: string;
  bookFormat: BookFormat;
  source: "zlib" | "welib" | "libgen";
  sourceRef: string;
  requestedFileName?: string;
  sourceLabel?: string;
  language?: string;
  deps?: {
    resolveZlib?: typeof resolveZlibBuffer;
    resolveWelib?: typeof resolveWelibBuffer;
    resolveLibgen?: typeof resolveLibgenBuffer;
    saveFile?: typeof saveEbookFile;
    updateBook?: typeof updateBook;
  };
}

export function startRemoteAttachJob(
  params: StartRemoteAttachJobParams
): EbookAttachJobSnapshot {
  // Validate sourceRef synchronously so malformed refs fail immediately with 400 on POST
  const parsedWelibMd5 =
    params.source === "welib" ? parseWelibSourceRef(params.sourceRef) : null;
  if (params.source === "zlib") {
    parseZlibSourceRef(params.sourceRef);
  }
  if (params.source === "libgen") {
    parseLibgenSourceRef(params.sourceRef);
  }

  const registry = getRegistry();
  pruneExpiredJobs(registry);

  const now = Date.now();
  const job: EbookAttachJobSnapshot = {
    id: `job-${crypto.randomBytes(8).toString("hex")}`,
    bookId: params.bookId,
    source: params.source,
    status: "queued",
    message:
      params.source === "welib"
        ? "Starting WeLib download..."
        : params.source === "libgen"
          ? "Starting LibGen download..."
          : "Starting Z-Library download...",
    createdAt: now,
    updatedAt: now
  };

  const previousJobId = registry.latestByBookId.get(params.bookId);
  if (previousJobId) {
    const prev = registry.jobs.get(previousJobId);
    if (prev && prev.status !== "completed" && prev.status !== "failed") {
      Object.assign(prev, {
        status: "failed",
        error: "Superseded by a newer attach request for this book.",
        errorStatus: 409,
        message: "Superseded by a newer attach request.",
        waitSeconds: undefined,
        countdownEndsAt: undefined,
        updatedAt: now
      });
    }
  }

  registry.jobs.set(job.id, job);
  registry.latestByBookId.set(params.bookId, job.id);

  const resolveZlibFn = params.deps?.resolveZlib ?? resolveZlibBuffer;
  const resolveWelibFn = params.deps?.resolveWelib ?? resolveWelibBuffer;
  const resolveLibgenFn = params.deps?.resolveLibgen ?? resolveLibgenBuffer;
  const saveFileFn = params.deps?.saveFile ?? saveEbookFile;
  const updateBookFn = params.deps?.updateBook ?? updateBook;

  const patchJob = (patch: Partial<EbookAttachJobSnapshot>) => {
    Object.assign(job, patch, { updatedAt: Date.now() });
  };

  const failIfSuperseded = (): boolean => {
    if (registry.latestByBookId.get(params.bookId) === job.id) return false;
    patchJob({
      status: "failed",
      error: "Superseded by a newer attach request for this book.",
      errorStatus: 409,
      message: "Superseded by a newer attach request."
    });
    return true;
  };

  const run = async () => {
    try {
      let resolved: { buffer: Buffer; format: EbookFormat; filename: string };

      if (params.source === "welib") {
        resolved = await resolveWelibFn(parsedWelibMd5!, {
          onProgress: (ev) => {
            if (registry.latestByBookId.get(params.bookId) !== job.id) return;
            if (ev.stage === "fetching_token") {
              patchJob({
                status: "fetching_token",
                message: "Preparing WeLib download...",
                waitSeconds: undefined,
                countdownEndsAt: undefined
              });
            } else if (ev.stage === "waiting_countdown") {
              patchJob({
                status: "waiting_countdown",
                message: `Waiting for WeLib countdown (~${ev.waitSeconds}s)...`,
                waitSeconds: ev.waitSeconds,
                countdownEndsAt: Date.now() + ev.waitSeconds * 1000
              });
            } else if (ev.stage === "downloading") {
              patchJob({
                status: "downloading",
                message: "Downloading ebook from WeLib...",
                waitSeconds: undefined,
                countdownEndsAt: undefined
              });
            }
          }
        });
      } else if (params.source === "libgen") {
        patchJob({
          status: "downloading",
          message: "Downloading ebook from LibGen..."
        });
        resolved = await resolveLibgenFn(params.sourceRef, {
          onProgress: (ev) => {
            if (registry.latestByBookId.get(params.bookId) !== job.id) return;
            const recvMb = (ev.receivedBytes / (1024 * 1024)).toFixed(1);
            const speedKb = Math.max(1, Math.round(ev.speedBytesPerSec / 1024));
            const message = ev.totalBytes
              ? `Downloading from LibGen (${recvMb} / ${(ev.totalBytes / (1024 * 1024)).toFixed(1)} MB · ${speedKb} KB/s)...`
              : `Downloading from LibGen (${recvMb} MB)...`;
            patchJob({
              status: "downloading",
              message
            });
          }
        });
      } else {
        patchJob({
          status: "downloading",
          message: "Downloading ebook from Z-Library..."
        });
        resolved = await resolveZlibFn(params.sourceRef);
      }

      if (failIfSuperseded()) return;

      patchJob({
        status: "saving",
        message: "Validating and saving ebook...",
        waitSeconds: undefined,
        countdownEndsAt: undefined
      });

      const format = resolved.format;
      const fileName = sanitizeAttachFileName(
        params.requestedFileName || resolved.filename || params.bookTitle,
        format
      );
      const sourceLabel =
        params.sourceLabel ||
        (params.source === "welib"
          ? "WeLib"
          : params.source === "libgen"
            ? "LibGen"
            : "Z-Library");

      const { sizeBytes } = await saveFileFn(
        params.bookId,
        format,
        resolved.buffer
      );

      if (failIfSuperseded()) return;

      const updated: Book | null = await updateBookFn(
        params.bookId,
        {
          ebookFormat: format,
          ebookFileName: fileName,
          ebookSizeBytes: sizeBytes,
          ebookBookmark: undefined,
          ebookSourceLabel: sourceLabel,
          format: params.bookFormat === "physical" ? "both" : params.bookFormat,
          ...(params.language ? { language: params.language } : {})
        },
        params.userId
      );

      if (!updated) {
        patchJob({
          status: "failed",
          error: "Book no longer exists on the shelf.",
          errorStatus: 404,
          message: "Book no longer exists on the shelf."
        });
        return;
      }

      patchJob({
        status: "completed",
        message: "Ebook attached and ready to read.",
        book: updated
      });
    } catch (err) {
      const mapped = mapAttachError(err);
      patchJob({
        status: "failed",
        error: mapped.message,
        errorStatus: mapped.status,
        message: mapped.message,
        waitSeconds: undefined,
        countdownEndsAt: undefined
      });
    }
  };

  const initialSnapshot: EbookAttachJobSnapshot = { ...job };
  queueMicrotask(() => {
    void run();
  });
  return initialSnapshot;
}

export function getRemoteAttachJob(
  jobId: string,
  bookId: string
): EbookAttachJobSnapshot | null {
  const registry = getRegistry();
  pruneExpiredJobs(registry);
  const job = registry.jobs.get(jobId);
  if (!job || job.bookId !== bookId) return null;
  return { ...job };
}

export function resetAttachJobsForTests(): void {
  const registry = getRegistry();
  registry.jobs.clear();
  registry.latestByBookId.clear();
}
