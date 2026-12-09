import crypto from "node:crypto";
import {
  MAX_EBOOK_BYTES,
  fetchApprovedRemoteBuffer,
  isAbortError,
  isApprovedRemoteEbookUrl,
  saveEbookFile,
  type StreamByteProgress
} from "@/lib/ebook-storage";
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
import {
  OceanOfPdfDownloadError,
  OceanOfPdfInvalidRefError,
  OceanOfPdfSizeExceededError,
  parseOceanOfPdfBookUrl,
  resolveOceanOfPdfBuffer
} from "@/lib/ebook-sources/oceanofpdf";
import {
  cancelPdfConversionForBook,
  isPdfConversionEnabled,
  startPdfConversionJob
} from "@/lib/ebook-conversion";
import { updateBook } from "@/lib/storage";
import type {
  Book,
  BookFormat,
  EbookAttachJobSnapshot,
  EbookAttachJobSource,
  EbookFormat,
  PdfConversionMode
} from "@/types/library";

const JOB_TTL_MS = 15 * 60 * 1000;

interface StoredAttachJobRecord {
  snapshot: EbookAttachJobSnapshot;
  abortController: AbortController;
  retryParams: StartRemoteAttachJobParams;
  dismissed?: boolean;
}

interface JobRegistry {
  jobs: Map<string, StoredAttachJobRecord>;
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

function isTerminalStatus(status: EbookAttachJobSnapshot["status"]): boolean {
  return (
    status === "completed" || status === "failed" || status === "cancelled"
  );
}

function pruneExpiredJobs(registry: JobRegistry): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, record] of registry.jobs.entries()) {
    if (isTerminalStatus(record.snapshot.status) && record.snapshot.updatedAt < cutoff) {
      registry.jobs.delete(id);
      if (registry.latestByBookId.get(record.snapshot.bookId) === id) {
        registry.latestByBookId.delete(record.snapshot.bookId);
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

export class EbookRetryConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EbookRetryConflictError";
  }
}

export function mapAttachError(err: unknown): { message: string; status: number } {
  if (err instanceof EbookRetryConflictError) {
    return { message: err.message, status: 409 };
  }
  if (
    isAbortError(err) ||
    (typeof err === "object" &&
      err !== null &&
      (err as { name?: string }).name === "TimeoutError")
  ) {
    return {
      message: "Upstream ebook download timed out. Please retry.",
      status: 504
    };
  }
  if (err instanceof ZlibQuotaError || err instanceof WeLibRateLimitError) {
    return { message: err.message, status: 429 };
  }
  if (err instanceof ZlibAuthError || err instanceof ZlibDownloadError) {
    return { message: err.message, status: 502 };
  }
  if (err instanceof WeLibCookieExpiredError) {
    return { message: err.message, status: 503 };
  }
  if (err instanceof OceanOfPdfSizeExceededError) {
    return { message: err.message, status: 413 };
  }
  if (
    err instanceof WeLibDownloadError ||
    err instanceof LibgenDownloadError ||
    err instanceof OceanOfPdfDownloadError
  ) {
    return { message: err.message, status: 502 };
  }
  if (
    err instanceof ZlibInvalidRefError ||
    err instanceof WeLibInvalidRefError ||
    err instanceof LibgenInvalidRefError ||
    err instanceof OceanOfPdfInvalidRefError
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
  source: EbookAttachJobSource;
  sourceRef: string;
  format?: EbookFormat;
  configuredOpdsUrl?: string;
  requestedFileName?: string;
  sourceLabel?: string;
  language?: string;
  autoConvert?: boolean;
  conversionMode?: PdfConversionMode;
  deps?: {
    resolveZlib?: typeof resolveZlibBuffer;
    resolveWelib?: typeof resolveWelibBuffer;
    resolveLibgen?: typeof resolveLibgenBuffer;
    resolveOceanOfPdf?: typeof resolveOceanOfPdfBuffer;
    fetchRemoteUrl?: typeof fetchApprovedRemoteBuffer;
    saveFile?: typeof saveEbookFile;
    updateBook?: typeof updateBook;
  };
}

export function startRemoteAttachJob(
  params: StartRemoteAttachJobParams
): EbookAttachJobSnapshot {
  // Validate sourceRef / ADR-0002 allowlist synchronously so invalid requests fail immediately on POST
  const parsedWelibMd5 =
    params.source === "welib" ? parseWelibSourceRef(params.sourceRef) : null;
  const parsedOceanOfPdfUrl =
    params.source === "oceanofpdf"
      ? parseOceanOfPdfBookUrl(params.sourceRef)
      : null;
  if (params.source === "zlib") {
    parseZlibSourceRef(params.sourceRef);
  }
  if (params.source === "libgen") {
    parseLibgenSourceRef(params.sourceRef);
  }
  if (
    params.source === "remote_url" &&
    !isApprovedRemoteEbookUrl(params.sourceRef, params.configuredOpdsUrl)
  ) {
    throw new Error(
      "Only approved open-access hosts (Project Gutenberg, Standard Ebooks, Internet Archive, DOAB / OAPEN) or your configured Personal OPDS server are allowed."
    );
  }

  const registry = getRegistry();
  pruneExpiredJobs(registry);

  const now = Date.now();
  const job: EbookAttachJobSnapshot = {
    id: `job-${crypto.randomBytes(8).toString("hex")}`,
    bookId: params.bookId,
    ...(params.userId ? { userId: params.userId } : {}),
    bookTitle: params.bookTitle,
    source: params.source,
    status: "queued",
    message:
      params.source === "welib"
        ? "Starting WeLib download..."
        : params.source === "libgen"
          ? "Starting LibGen download..."
          : params.source === "zlib"
            ? "Starting Z-Library download..."
            : params.source === "oceanofpdf"
              ? "Starting OceanofPDF download..."
              : "Starting ebook download...",
    receivedBytes: 0,
    speedBytesPerSec: 0,
    createdAt: now,
    updatedAt: now
  };

  const previousJobId = registry.latestByBookId.get(params.bookId);
  if (previousJobId) {
    const prev = registry.jobs.get(previousJobId);
    if (prev && !isTerminalStatus(prev.snapshot.status)) {
      Object.assign(prev.snapshot, {
        status: "failed",
        error: "Superseded by a newer ebook download.",
        errorStatus: 409,
        message: "Superseded by a newer ebook download.",
        waitSeconds: undefined,
        countdownEndsAt: undefined,
        updatedAt: now
      });
      prev.abortController.abort(
        new DOMException("Superseded by a newer ebook download.", "AbortError")
      );
    }
  }

  const abortController = new AbortController();
  const record: StoredAttachJobRecord = {
    snapshot: job,
    abortController,
    retryParams: { ...params }
  };
  registry.jobs.set(job.id, record);
  registry.latestByBookId.set(params.bookId, job.id);

  const resolveZlibFn = params.deps?.resolveZlib ?? resolveZlibBuffer;
  const resolveWelibFn = params.deps?.resolveWelib ?? resolveWelibBuffer;
  const resolveLibgenFn = params.deps?.resolveLibgen ?? resolveLibgenBuffer;
  const resolveOceanOfPdfFn =
    params.deps?.resolveOceanOfPdf ?? resolveOceanOfPdfBuffer;
  const fetchRemoteUrlFn =
    params.deps?.fetchRemoteUrl ?? fetchApprovedRemoteBuffer;
  const saveFileFn = params.deps?.saveFile ?? saveEbookFile;
  const updateBookFn = params.deps?.updateBook ?? updateBook;

  const isAbortedOrTerminal = (): boolean =>
    abortController.signal.aborted || isTerminalStatus(job.status);

  const patchJob = (patch: Partial<EbookAttachJobSnapshot>) => {
    if (isTerminalStatus(job.status)) return;
    Object.assign(job, patch, { updatedAt: Date.now() });
  };

  const applyByteProgress = (label: string, ev: StreamByteProgress) => {
    if (isAbortedOrTerminal()) return;
    if (registry.latestByBookId.get(params.bookId) !== job.id) return;
    const hasTotal =
      typeof ev.totalBytes === "number" &&
      Number.isFinite(ev.totalBytes) &&
      ev.totalBytes > 0;
    const percent = hasTotal
      ? Math.max(
          0,
          Math.min(100, Math.round((ev.receivedBytes / ev.totalBytes!) * 100))
        )
      : undefined;
    const recvMb = (ev.receivedBytes / (1024 * 1024)).toFixed(1);
    const speedKb = Math.max(1, Math.round(ev.speedBytesPerSec / 1024));
    const message = hasTotal
      ? `Downloading from ${label} (${recvMb} / ${(ev.totalBytes! / (1024 * 1024)).toFixed(1)} MB · ${speedKb} KB/s)...`
      : `Downloading from ${label} (${recvMb} MB · ${speedKb} KB/s)...`;
    patchJob({
      status: "downloading",
      message,
      receivedBytes: ev.receivedBytes,
      totalBytes: hasTotal ? ev.totalBytes : undefined,
      percent,
      speedBytesPerSec: ev.speedBytesPerSec,
      waitSeconds: undefined,
      countdownEndsAt: undefined
    });
  };

  const failIfSuperseded = (): boolean => {
    if (isAbortedOrTerminal()) return true;
    if (registry.latestByBookId.get(params.bookId) === job.id) return false;
    patchJob({
      status: "failed",
      error: "Superseded by a newer ebook download.",
      errorStatus: 409,
      message: "Superseded by a newer ebook download."
    });
    return true;
  };

  const run = async () => {
    try {
      if (isAbortedOrTerminal()) return;
      let resolved: { buffer: Buffer; format: EbookFormat; filename: string };

      if (params.source === "welib") {
        resolved = await resolveWelibFn(parsedWelibMd5!, {
          signal: abortController.signal,
          onProgress: (ev) => {
            if (isAbortedOrTerminal()) return;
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
              if (typeof ev.receivedBytes === "number") {
                applyByteProgress("WeLib", {
                  receivedBytes: ev.receivedBytes,
                  totalBytes: ev.totalBytes,
                  speedBytesPerSec: ev.speedBytesPerSec ?? 0
                });
              } else {
                patchJob({
                  status: "downloading",
                  message: "Downloading ebook from WeLib...",
                  waitSeconds: undefined,
                  countdownEndsAt: undefined
                });
              }
            }
          }
        });
      } else if (params.source === "libgen") {
        patchJob({
          status: "downloading",
          message: "Downloading ebook from LibGen..."
        });
        resolved = await resolveLibgenFn(params.sourceRef, {
          signal: abortController.signal,
          onProgress: (ev) => applyByteProgress("LibGen", ev)
        });
      } else if (params.source === "zlib") {
        patchJob({
          status: "downloading",
          message: "Downloading ebook from Z-Library..."
        });
        resolved = await resolveZlibFn(params.sourceRef, {
          signal: abortController.signal,
          onProgress: (ev) => applyByteProgress("Z-Library", ev)
        });
      } else if (params.source === "oceanofpdf") {
        resolved = await resolveOceanOfPdfFn(
          parsedOceanOfPdfUrl!,
          params.format ?? "epub",
          {
            signal: abortController.signal,
            onProgress: (ev) => {
              if (isAbortedOrTerminal()) return;
              if (registry.latestByBookId.get(params.bookId) !== job.id) return;
              if (ev.stage === "fetching_token") {
                patchJob({
                  status: "fetching_token",
                  message: "Preparing OceanofPDF download...",
                  waitSeconds: undefined,
                  countdownEndsAt: undefined
                });
              } else if (ev.stage === "waiting_countdown") {
                patchJob({
                  status: "waiting_countdown",
                  message: "Resolving OceanofPDF download link...",
                  waitSeconds: undefined,
                  countdownEndsAt: undefined
                });
              } else if (ev.stage === "downloading") {
                if (typeof ev.receivedBytes === "number") {
                  applyByteProgress("OceanofPDF", {
                    receivedBytes: ev.receivedBytes,
                    totalBytes: ev.totalBytes,
                    speedBytesPerSec: ev.speedBytesPerSec ?? 0
                  });
                } else {
                  patchJob({
                    status: "downloading",
                    message: "Downloading ebook from OceanofPDF...",
                    waitSeconds: undefined,
                    countdownEndsAt: undefined
                  });
                }
              } else if (ev.stage === "saving") {
                patchJob({
                  status: "saving",
                  message: "Validating and saving ebook...",
                  speedBytesPerSec: 0,
                  waitSeconds: undefined,
                  countdownEndsAt: undefined
                });
              }
            }
          }
        );
      } else {
        const remoteLabel = params.sourceLabel || "Open-Access Library";
        patchJob({
          status: "downloading",
          message: `Downloading ebook from ${remoteLabel}...`
        });
        const buffer = await fetchRemoteUrlFn(params.sourceRef, {
          configuredOpdsUrl: params.configuredOpdsUrl,
          maxBytes: MAX_EBOOK_BYTES,
          timeoutMs: 25000,
          signal: abortController.signal,
          onProgress: (ev) => applyByteProgress(remoteLabel, ev)
        });
        resolved = {
          buffer,
          format: params.format ?? "epub",
          filename: params.requestedFileName || params.bookTitle
        };
      }

      if (failIfSuperseded()) return;

      patchJob({
        status: "saving",
        message: "Validating and saving ebook...",
        receivedBytes: resolved.buffer.length,
        ...(typeof job.totalBytes === "number" && job.totalBytes > 0
          ? { percent: 100 }
          : {}),
        speedBytesPerSec: 0,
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
            : params.source === "zlib"
              ? "Z-Library"
              : params.source === "oceanofpdf"
                ? "OceanofPDF (aggregator — verify edition)"
                : "Open-Access Library");

      if (!params.deps?.saveFile) {
        await cancelPdfConversionForBook(params.bookId, params.userId).catch(
          () => undefined
        );
      }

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
          sourcePdfFileName: undefined,
          sourcePdfSizeBytes: undefined,
          sourcePdfBookmark: undefined,
          format: params.bookFormat === "physical" ? "both" : params.bookFormat,
          ...(params.language ? { language: params.language } : {})
        },
        params.userId
      );

      if (isAbortedOrTerminal()) return;

      if (!updated) {
        patchJob({
          status: "failed",
          error: "Book no longer exists on the shelf.",
          errorStatus: 404,
          message: "Book no longer exists on the shelf."
        });
        return;
      }

      // Automatically queue PDF-to-EPUB conversion for downloaded PDFs when configured
      if (
        format === "pdf" &&
        params.autoConvert !== false &&
        !params.deps?.saveFile &&
        isPdfConversionEnabled()
      ) {
        void startPdfConversionJob({
          bookId: params.bookId,
          userId: params.userId,
          mode: params.conversionMode,
          manual: false,
          explicitOptIn: params.autoConvert === true
        }).catch(() => undefined);
      }

      patchJob({
        status: "completed",
        message: "Ebook attached and ready to read.",
        receivedBytes: sizeBytes,
        ...(typeof job.totalBytes === "number" && job.totalBytes > 0
          ? { percent: 100 }
          : {}),
        speedBytesPerSec: 0,
        book: updated
      });
    } catch (err) {
      if (isTerminalStatus(job.status)) return;
      if (
        abortController.signal.aborted &&
        registry.latestByBookId.get(params.bookId) === job.id
      ) {
        patchJob({
          status: "cancelled",
          message: "Download cancelled.",
          speedBytesPerSec: 0,
          waitSeconds: undefined,
          countdownEndsAt: undefined,
          error: undefined,
          errorStatus: undefined
        });
        return;
      }
      const mapped = mapAttachError(err);
      patchJob({
        status: "failed",
        error: mapped.message,
        errorStatus: mapped.status,
        message: mapped.message,
        speedBytesPerSec: 0,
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
  bookId: string,
  userId?: string
): EbookAttachJobSnapshot | null {
  const registry = getRegistry();
  pruneExpiredJobs(registry);
  const record = registry.jobs.get(jobId);
  if (!record || record.snapshot.bookId !== bookId) return null;
  if (userId !== undefined && record.snapshot.userId !== userId) return null;
  return { ...record.snapshot };
}

/**
 * Lists all active and unexpired terminal Ebook Download jobs belonging to `userId`,
 * pruning expired terminal jobs first and sorting newest first by `createdAt`.
 */
export function listRemoteAttachJobsForUser(
  userId: string
): EbookAttachJobSnapshot[] {
  const registry = getRegistry();
  pruneExpiredJobs(registry);
  const matching: EbookAttachJobSnapshot[] = [];
  for (const record of registry.jobs.values()) {
    if (record.snapshot.userId === userId && !record.dismissed) {
      matching.push({ ...record.snapshot });
    }
  }
  matching.reverse();
  matching.sort((a, b) => b.createdAt - a.createdAt);
  return matching;
}

/**
 * Marks terminal Ebook Download jobs belonging to `userId` as dismissed so they
 * no longer reappear in `listRemoteAttachJobsForUser` across page reloads or tabs.
 * Active (non-terminal) jobs are never dismissed.
 */
export function dismissRemoteAttachJobsForUser(
  userId: string,
  jobIds?: string[]
): string[] {
  const registry = getRegistry();
  pruneExpiredJobs(registry);
  const dismissedIds: string[] = [];

  if (jobIds !== undefined) {
    const requested = new Set(jobIds);
    for (const id of requested) {
      const record = registry.jobs.get(id);
      if (
        record &&
        record.snapshot.userId === userId &&
        isTerminalStatus(record.snapshot.status) &&
        !record.dismissed
      ) {
        record.dismissed = true;
        dismissedIds.push(id);
      }
    }
    return dismissedIds;
  }

  for (const [id, record] of registry.jobs.entries()) {
    if (
      record.snapshot.userId === userId &&
      isTerminalStatus(record.snapshot.status) &&
      !record.dismissed
    ) {
      record.dismissed = true;
      dismissedIds.push(id);
    }
  }
  return dismissedIds;
}

/**
 * Cancels an active Ebook Download job belonging to `bookId` and `userId`,
 * aborting its underlying AbortController and transitioning it cleanly to "cancelled".
 */
export function cancelRemoteAttachJob(
  jobId: string,
  bookId: string,
  userId?: string
): EbookAttachJobSnapshot | null {
  const registry = getRegistry();
  pruneExpiredJobs(registry);
  const record = registry.jobs.get(jobId);
  if (!record || record.snapshot.bookId !== bookId) return null;
  if (userId !== undefined && record.snapshot.userId !== userId) return null;

  if (!isTerminalStatus(record.snapshot.status)) {
    Object.assign(record.snapshot, {
      status: "cancelled",
      message: "Download cancelled.",
      speedBytesPerSec: 0,
      waitSeconds: undefined,
      countdownEndsAt: undefined,
      error: undefined,
      errorStatus: undefined,
      updatedAt: Date.now()
    });
    record.abortController.abort(
      new DOMException("Download cancelled.", "AbortError")
    );
  }
  return { ...record.snapshot };
}

/**
 * Restarts a previous Ebook Download job using only server-stored source and
 * transfer metadata (never trusting client retry payloads for upstream refs).
 */
export function retryRemoteAttachJob(
  jobId: string,
  bookId: string,
  userId?: string,
  overrides?: {
    bookTitle?: string;
    bookFormat?: BookFormat;
    configuredOpdsUrl?: string;
    deps?: StartRemoteAttachJobParams["deps"];
  }
): EbookAttachJobSnapshot | null {
  const registry = getRegistry();
  pruneExpiredJobs(registry);
  const record = registry.jobs.get(jobId);
  if (!record || record.snapshot.bookId !== bookId) return null;
  if (userId !== undefined && record.snapshot.userId !== userId) return null;
  if (record.snapshot.status !== "failed") {
    throw new EbookRetryConflictError(
      "Only failed ebook downloads can be retried."
    );
  }

  record.dismissed = true;
  const base = record.retryParams;
  return startRemoteAttachJob({
    ...base,
    ...(overrides?.bookTitle !== undefined ? { bookTitle: overrides.bookTitle } : {}),
    ...(overrides?.bookFormat !== undefined ? { bookFormat: overrides.bookFormat } : {}),
    ...(overrides?.configuredOpdsUrl !== undefined
      ? { configuredOpdsUrl: overrides.configuredOpdsUrl }
      : {}),
    ...(overrides?.deps !== undefined ? { deps: overrides.deps } : {})
  });
}

export function resetAttachJobsForTests(): void {
  const registry = getRegistry();
  for (const record of registry.jobs.values()) {
    if (!record.abortController.signal.aborted) {
      record.abortController.abort(
        new DOMException("Test reset", "AbortError")
      );
    }
  }
  registry.jobs.clear();
  registry.latestByBookId.clear();
}
