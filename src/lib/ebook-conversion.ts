import crypto from "node:crypto";
import { z } from "zod";
import { getOwnerUserId } from "@/lib/auth-db";
import { sanitizeAttachFileName } from "@/lib/ebook-attach-jobs";
import { readEbookFile, saveEbookFile } from "@/lib/ebook-storage";
import { openLibraryDb } from "@/lib/sqlite-store";
import { getLibrarySnapshot, updateBook } from "@/lib/storage";
import type {
  Book,
  PdfConversionJobSnapshot,
  PdfConversionMode,
  PdfConversionStatus
} from "@/types/library";

const ACTIVE_CONVERSION_STATUSES: ReadonlySet<PdfConversionStatus> = new Set([
  "queued",
  "classifying",
  "processing",
  "building",
  "validating"
]);

const ISO_TO_SUPPORTED_TESSERACT: Record<string, string> = {
  en: "eng",
  id: "ind"
};

const SUPPORTED_TESSERACT_LANGS: ReadonlySet<string> = new Set([
  "eng",
  "ind",
  "eng+ind",
  "ind+eng"
]);

export const pdfConversionModeSchema = z.enum(["auto", "text", "ocr", "image"]);

export class PdfConversionError extends Error {
  readonly code: "NOT_CONFIGURED" | "NO_PDF" | "NOT_FOUND";
  constructor(
    code: "NOT_CONFIGURED" | "NO_PDF" | "NOT_FOUND",
    message: string
  ) {
    super(message);
    this.name = "PdfConversionError";
    this.code = code;
  }
}

const remoteCreateSchema = z.object({
  job_id: z.string().min(1),
  state: z.string().optional(),
  detected_type: z.enum(["TEXT", "SCANNED", "MIXED"]).nullable().optional()
});

const remoteStatusSchema = z.object({
  job_id: z.string().min(1),
  state: z.string().min(1),
  detected_type: z.enum(["TEXT", "SCANNED", "MIXED"]).nullable().optional(),
  progress: z
    .object({
      phase: z.string().nullable().optional(),
      current: z.number().optional(),
      total: z.number().optional()
    })
    .optional(),
  pages: z.number().nullable().optional(),
  error_code: z.string().nullable().optional(),
  error_message: z.string().nullable().optional(),
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional()
    })
    .nullable()
    .optional()
});

const remoteErrorSchema = z.object({
  error: z
    .object({
      code: z.string().optional(),
      message: z.string().optional()
    })
    .optional(),
  detail: z.string().optional()
});

const sqlJobRowSchema = z.object({
  id: z.string(),
  book_id: z.string(),
  user_id: z.string(),
  remote_job_id: z.string().nullable(),
  mode: z.enum(["auto", "text", "ocr", "image"]),
  status: z.enum([
    "queued",
    "classifying",
    "processing",
    "building",
    "validating",
    "completed",
    "failed",
    "canceled"
  ]),
  phase: z.string().nullable(),
  progress_current: z.number(),
  progress_total: z.number(),
  detected_type: z.enum(["TEXT", "SCANNED", "MIXED"]).nullable(),
  message: z.string(),
  error_code: z.string().nullable(),
  error_message: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  finished_at: z.string().nullable()
});

type SqlJobRow = z.infer<typeof sqlJobRowSchema>;

const globalForConversion = globalThis as typeof globalThis & {
  __exLibrisConversionSyncInFlight?: Map<string, Promise<PdfConversionJobSnapshot | null>>;
  __exLibrisConversionPollTimers?: Map<string, ReturnType<typeof setTimeout>>;
};

function getSyncInFlight(): Map<string, Promise<PdfConversionJobSnapshot | null>> {
  if (!globalForConversion.__exLibrisConversionSyncInFlight) {
    globalForConversion.__exLibrisConversionSyncInFlight = new Map();
  }
  return globalForConversion.__exLibrisConversionSyncInFlight;
}

function getPollTimers(): Map<string, ReturnType<typeof setTimeout>> {
  if (!globalForConversion.__exLibrisConversionPollTimers) {
    globalForConversion.__exLibrisConversionPollTimers = new Map();
  }
  return globalForConversion.__exLibrisConversionPollTimers;
}

export interface PdfConversionConfig {
  baseUrl: string;
  apiKey: string;
  defaultLang: string;
  autoMaxMb: number;
  autoMaxPages: number;
  enabled: boolean;
}

export function getPdfConversionConfig(): PdfConversionConfig {
  const baseUrl = (process.env.PDF2EPUB_BASE_URL || "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.PDF2EPUB_API_KEY || "").trim();
  const defaultLang = (process.env.PDF2EPUB_DEFAULT_LANGS || "eng").trim() || "eng";
  const rawMaxMb = Number(process.env.PDF2EPUB_AUTO_MAX_MB ?? 60);
  const rawMaxPages = Number(process.env.PDF2EPUB_AUTO_MAX_PAGES ?? 500);
  return {
    baseUrl,
    apiKey,
    defaultLang,
    autoMaxMb: Number.isFinite(rawMaxMb) && rawMaxMb > 0 ? rawMaxMb : 60,
    autoMaxPages:
      Number.isFinite(rawMaxPages) && rawMaxPages > 0 ? rawMaxPages : 500,
    enabled: Boolean(baseUrl)
  };
}

export function isPdfConversionEnabled(): boolean {
  return getPdfConversionConfig().enabled;
}

export function mapBookLanguageToTesseract(
  rawLang: string | undefined,
  fallback = "eng"
): string {
  const safeFallback = SUPPORTED_TESSERACT_LANGS.has(fallback.toLowerCase())
    ? fallback.toLowerCase()
    : "eng";
  const clean = (rawLang || "").trim().toLowerCase();
  if (!clean) return safeFallback;
  if (SUPPORTED_TESSERACT_LANGS.has(clean)) return clean;
  const primary = clean.split(/[-_;\s]+/)[0] || "";
  if (primary in ISO_TO_SUPPORTED_TESSERACT) {
    return ISO_TO_SUPPORTED_TESSERACT[primary];
  }
  if (SUPPORTED_TESSERACT_LANGS.has(primary)) return primary;
  return safeFallback;
}

export function shouldAutoConvertBookPdf(
  book: Pick<Book, "genre" | "pageCount">,
  pdfSizeBytes: number
): { allowed: true } | { allowed: false; reason: string } {
  const cfg = getPdfConversionConfig();
  if (!cfg.enabled) {
    return { allowed: false, reason: "PDF conversion service is disabled." };
  }
  if (book.genre === "Manga and Comics") {
    return {
      allowed: false,
      reason: "Auto-skipped for Manga and Comics (use manual Image EPUB conversion)."
    };
  }
  const maxBytes = cfg.autoMaxMb * 1024 * 1024;
  if (pdfSizeBytes > maxBytes) {
    return {
      allowed: false,
      reason: `PDF exceeds auto-convert limit (${cfg.autoMaxMb} MB). Use manual Convert to EPUB.`
    };
  }
  if (typeof book.pageCount === "number" && book.pageCount > cfg.autoMaxPages) {
    return {
      allowed: false,
      reason: `PDF exceeds auto-convert page limit (${cfg.autoMaxPages} pages). Use manual Convert to EPUB.`
    };
  }
  return { allowed: true };
}

function rowToSnapshot(row: SqlJobRow, book?: Book): PdfConversionJobSnapshot {
  return {
    id: row.id,
    bookId: row.book_id,
    remoteJobId: row.remote_job_id ?? undefined,
    mode: row.mode,
    status: row.status,
    phase: row.phase ?? undefined,
    progressCurrent: row.progress_current,
    progressTotal: row.progress_total,
    detectedType: row.detected_type ?? undefined,
    message: row.message,
    errorCode: row.error_code ?? undefined,
    error: row.error_message ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at ?? undefined,
    ...(book ? { book } : {})
  };
}

function parseRow(raw: unknown): SqlJobRow | null {
  const parsed = sqlJobRowSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function resolveUserId(userId?: string): string {
  if (userId) return userId;
  const db = openLibraryDb();
  try {
    return getOwnerUserId(db);
  } finally {
    db.close();
  }
}

function buildAuthHeaders(cfg: PdfConversionConfig): Record<string, string> {
  if (!cfg.apiKey) return {};
  return { Authorization: `Bearer ${cfg.apiKey}` };
}

function mapRemoteState(remoteState: string): PdfConversionStatus {
  switch (remoteState.toUpperCase()) {
    case "QUEUED":
      return "queued";
    case "CLASSIFYING":
      return "classifying";
    case "PROCESSING":
      return "processing";
    case "BUILDING":
      return "building";
    case "VALIDATING":
      return "validating";
    case "DONE":
      return "completed";
    case "CANCELED":
      return "canceled";
    default:
      return "failed";
  }
}

function formatStatusMessage(
  status: PdfConversionStatus,
  current: number,
  total: number,
  mode: PdfConversionMode
): string {
  switch (status) {
    case "queued":
      return "Queued for PDF to EPUB conversion...";
    case "classifying":
      return "Inspecting PDF layout...";
    case "processing":
      if (total > 0 && current > 0) {
        return mode === "image"
          ? `Rendering pages (${current}/${total})...`
          : `Converting PDF to EPUB (${current}/${total} pages)...`;
      }
      return "Converting PDF to EPUB...";
    case "building":
      return "Packaging EPUB 3 file...";
    case "validating":
      return "Validating EPUB 3...";
    case "completed":
      return "EPUB ready to read (Source PDF preserved).";
    case "canceled":
      return "PDF conversion canceled.";
    case "failed":
      return "PDF conversion failed. Source PDF remains readable.";
  }
}

function buildConvertedSourceLabel(existingLabel?: string): string {
  const trimmed = (existingLabel || "").trim();
  if (!trimmed) return "Converted from PDF";
  if (/converted from pdf/i.test(trimmed)) return trimmed;
  return `${trimmed} · Converted from PDF`;
}

function clearPollTimer(jobId: string): void {
  const timers = getPollTimers();
  const existing = timers.get(jobId);
  if (existing) {
    clearTimeout(existing);
    timers.delete(jobId);
  }
}

function scheduleBackgroundPoll(
  jobId: string,
  userId: string,
  delayMs = 2500
): void {
  clearPollTimer(jobId);
  const timers = getPollTimers();
  const timer = setTimeout(() => {
    timers.delete(jobId);
    void syncPdfConversionJob(jobId, userId).then((snap) => {
      if (snap && ACTIVE_CONVERSION_STATUSES.has(snap.status)) {
        scheduleBackgroundPoll(jobId, userId, 3000);
      }
    });
  }, delayMs);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  timers.set(jobId, timer);
}

function readJobRowById(jobId: string, userId?: string): SqlJobRow | null {
  const targetUser = resolveUserId(userId);
  const db = openLibraryDb();
  try {
    const raw = db
      .prepare(
        "SELECT * FROM ebook_conversion_jobs WHERE id = ? AND user_id = ? LIMIT 1"
      )
      .get(jobId, targetUser);
    return parseRow(raw);
  } finally {
    db.close();
  }
}

function updateJobRow(
  jobId: string,
  patch: Partial<{
    remote_job_id: string | null;
    status: PdfConversionStatus;
    phase: string | null;
    progress_current: number;
    progress_total: number;
    detected_type: "TEXT" | "SCANNED" | "MIXED" | null;
    message: string;
    error_code: string | null;
    error_message: string | null;
    finished_at: string | null;
  }>
): SqlJobRow | null {
  const now = new Date().toISOString();
  const db = openLibraryDb();
  try {
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      sets.push(`${k} = ?`);
      values.push(v);
    }
    sets.push("updated_at = ?");
    values.push(now, jobId);

    db.prepare(
      `UPDATE ebook_conversion_jobs SET ${sets.join(", ")} WHERE id = ?`
    ).run(...values);

    const updated = db
      .prepare("SELECT * FROM ebook_conversion_jobs WHERE id = ? LIMIT 1")
      .get(jobId);
    return parseRow(updated);
  } finally {
    db.close();
  }
}

function markJobFailed(
  jobId: string,
  errorCode: string,
  errorMessage: string,
  extra?: Partial<{
    progress_current: number;
    progress_total: number;
    detected_type: "TEXT" | "SCANNED" | "MIXED" | null;
    message: string;
  }>
): PdfConversionJobSnapshot | null {
  clearPollTimer(jobId);
  const failed = updateJobRow(jobId, {
    status: "failed",
    phase: "failed",
    message: extra?.message ?? errorMessage,
    error_code: errorCode,
    error_message: errorMessage,
    finished_at: new Date().toISOString(),
    ...(extra?.progress_current !== undefined
      ? { progress_current: extra.progress_current }
      : {}),
    ...(extra?.progress_total !== undefined
      ? { progress_total: extra.progress_total }
      : {}),
    ...(extra?.detected_type !== undefined
      ? { detected_type: extra.detected_type }
      : {})
  });
  return failed ? rowToSnapshot(failed) : null;
}

export function getLatestConversionJobForBook(
  bookId: string,
  userId?: string
): PdfConversionJobSnapshot | null {
  const targetUser = resolveUserId(userId);
  const db = openLibraryDb();
  try {
    const raw = db
      .prepare(
        `SELECT * FROM ebook_conversion_jobs
         WHERE book_id = ? AND user_id = ?
         ORDER BY created_at DESC
         LIMIT 1`
      )
      .get(bookId, targetUser);
    const row = parseRow(raw);
    return row ? rowToSnapshot(row) : null;
  } finally {
    db.close();
  }
}

export async function listUserConversionJobs(
  userId?: string,
  options?: { syncActive?: boolean; fetchImpl?: typeof fetch }
): Promise<PdfConversionJobSnapshot[]> {
  const targetUser = resolveUserId(userId);
  const db = openLibraryDb();
  let rows: SqlJobRow[] = [];
  try {
    const rawRows = db
      .prepare(
        `SELECT * FROM ebook_conversion_jobs
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .all(targetUser);
    rows = rawRows
      .map(parseRow)
      .filter((r): r is SqlJobRow => r !== null);
  } finally {
    db.close();
  }

  // Keep latest job per bookId
  const latestByBook = new Map<string, SqlJobRow>();
  for (const row of rows) {
    if (!latestByBook.has(row.book_id)) {
      latestByBook.set(row.book_id, row);
    }
  }

  // Attach live Book snapshot for completed jobs so UI updates even if background poll finished first
  const hasCompletedWithoutSync = Array.from(latestByBook.values()).some(
    (row) => row.status === "completed"
  );
  const booksById = new Map<string, Book>();
  if (hasCompletedWithoutSync) {
    const snap = await getLibrarySnapshot(targetUser);
    for (const b of snap.books) {
      booksById.set(b.id, b);
    }
  }

  const results: PdfConversionJobSnapshot[] = [];
  for (const row of latestByBook.values()) {
    if (options?.syncActive && ACTIVE_CONVERSION_STATUSES.has(row.status)) {
      const synced = await syncPdfConversionJob(row.id, targetUser, {
        fetchImpl: options.fetchImpl
      });
      if (synced) {
        results.push(synced);
        continue;
      }
    }
    results.push(
      rowToSnapshot(
        row,
        row.status === "completed" ? booksById.get(row.book_id) : undefined
      )
    );
  }
  return results;
}

export async function cancelPdfConversionForBook(
  bookId: string,
  userId?: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<PdfConversionJobSnapshot | null> {
  const targetUser = resolveUserId(userId);
  const cfg = getPdfConversionConfig();
  const fetchFn = options?.fetchImpl ?? fetch;

  const db = openLibraryDb();
  let activeRows: SqlJobRow[] = [];
  try {
    const raw = db
      .prepare(
        `SELECT * FROM ebook_conversion_jobs
         WHERE book_id = ? AND user_id = ?
           AND status IN ('queued', 'classifying', 'processing', 'building', 'validating')
         ORDER BY created_at DESC`
      )
      .all(bookId, targetUser);
    activeRows = raw
      .map(parseRow)
      .filter((r): r is SqlJobRow => r !== null);
  } finally {
    db.close();
  }

  if (activeRows.length === 0) return null;

  const now = new Date().toISOString();
  let latestCanceled: PdfConversionJobSnapshot | null = null;

  for (const row of activeRows) {
    clearPollTimer(row.id);
    if (row.remote_job_id && cfg.enabled) {
      await fetchFn(
        `${cfg.baseUrl}/v1/jobs/${encodeURIComponent(row.remote_job_id)}`,
        {
          method: "DELETE",
          headers: buildAuthHeaders(cfg)
        }
      ).catch(() => undefined);
    }
    const updated = updateJobRow(row.id, {
      status: "canceled",
      phase: "canceled",
      message: "PDF conversion canceled.",
      finished_at: now
    });
    if (updated && !latestCanceled) {
      latestCanceled = rowToSnapshot(updated);
    }
  }

  return latestCanceled;
}

export interface StartPdfConversionParams {
  bookId: string;
  userId?: string;
  mode?: PdfConversionMode;
  manual?: boolean;
  /** True when the user explicitly opted into auto-convert in Add Book (overrides Manga auto-skip). */
  explicitOptIn?: boolean;
  fetchImpl?: typeof fetch;
  autoPoll?: boolean;
}

export async function startPdfConversionJob(
  params: StartPdfConversionParams
): Promise<PdfConversionJobSnapshot | null> {
  const cfg = getPdfConversionConfig();
  const targetUser = resolveUserId(params.userId);
  const fetchFn = params.fetchImpl ?? fetch;

  if (!cfg.enabled) {
    if (params.manual) {
      throw new PdfConversionError(
        "NOT_CONFIGURED",
        "PDF conversion service is not configured."
      );
    }
    return null;
  }

  const snapshot = await getLibrarySnapshot(targetUser);
  const book = snapshot.books.find((b) => b.id === params.bookId);
  if (!book) {
    throw new PdfConversionError("NOT_FOUND", "Book not found.");
  }

  const storedPdf = await readEbookFile(book.id, "pdf");
  if (!storedPdf) {
    if (params.manual) {
      throw new PdfConversionError(
        "NO_PDF",
        "No PDF file is attached to this book."
      );
    }
    return null;
  }

  if (!params.manual && !params.explicitOptIn) {
    const guard = shouldAutoConvertBookPdf(book, storedPdf.sizeBytes);
    if (!guard.allowed) {
      return null;
    }
  }

  const mode: PdfConversionMode =
    params.mode ??
    (book.genre === "Manga and Comics" ? "image" : "auto");

  // Cancel any in-flight conversion for this book first
  await cancelPdfConversionForBook(book.id, targetUser, { fetchImpl: fetchFn });

  const jobId = `conv-${crypto.randomBytes(8).toString("hex")}`;
  const now = new Date().toISOString();
  const db = openLibraryDb();
  try {
    db.prepare(
      `INSERT INTO ebook_conversion_jobs (
        id, book_id, user_id, remote_job_id, mode, status, phase,
        progress_current, progress_total, detected_type, message,
        error_code, error_message, created_at, updated_at, finished_at
      ) VALUES (?, ?, ?, NULL, ?, 'queued', 'queued', 0, ?, NULL, ?, NULL, NULL, ?, ?, NULL)`
    ).run(
      jobId,
      book.id,
      targetUser,
      mode,
      book.pageCount ?? 0,
      "Uploading PDF to conversion engine...",
      now,
      now
    );
  } finally {
    db.close();
  }

  const form = new FormData();
  const pdfFileName =
    book.sourcePdfFileName ||
    (book.ebookFormat === "pdf" ? book.ebookFileName : undefined) ||
    sanitizeAttachFileName(book.title, "pdf");
  const pdfBlob = new Blob([new Uint8Array(storedPdf.buffer)], {
    type: "application/pdf"
  });
  form.append("file", pdfBlob, pdfFileName);
  form.append("mode", mode);
  form.append(
    "lang",
    mapBookLanguageToTesseract(book.language, cfg.defaultLang)
  );
  if (book.title) form.append("title", book.title);
  if (book.authors.length > 0) form.append("author", book.authors.join(", "));
  form.append("dedupe", params.manual ? "false" : "true");

  try {
    const res = await fetchFn(`${cfg.baseUrl}/v1/jobs`, {
      method: "POST",
      headers: buildAuthHeaders(cfg),
      body: form
    });

    if (!res.ok) {
      const rawErr = await res.json().catch(() => ({}));
      const parsedErr = remoteErrorSchema.safeParse(rawErr);
      const code = parsedErr.success
        ? parsedErr.data.error?.code || `HTTP_${res.status}`
        : `HTTP_${res.status}`;
      const msg = parsedErr.success
        ? parsedErr.data.error?.message ||
          parsedErr.data.detail ||
          `Conversion service returned HTTP ${res.status}.`
        : `Conversion service returned HTTP ${res.status}.`;
      return markJobFailed(jobId, code, msg);
    }

    const rawBody: unknown = await res.json();
    const parsed = remoteCreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return markJobFailed(
        jobId,
        "INVALID_RESPONSE",
        "Invalid response from conversion service."
      );
    }

    const updated = updateJobRow(jobId, {
      remote_job_id: parsed.data.job_id,
      status: "queued",
      phase: "queued",
      detected_type: parsed.data.detected_type ?? null,
      message: formatStatusMessage("queued", 0, book.pageCount ?? 0, mode)
    });

    if (params.autoPoll !== false) {
      scheduleBackgroundPoll(jobId, targetUser, 2000);
    }

    return updated ? rowToSnapshot(updated) : null;
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : "PDF conversion service is unreachable.";
    return markJobFailed(jobId, "SIDECAR_UNREACHABLE", msg, {
      message: `PDF conversion failed: ${msg}`
    });
  }
}

async function syncPdfConversionJobInner(
  jobId: string,
  targetUser: string,
  fetchFn: typeof fetch
): Promise<PdfConversionJobSnapshot | null> {
  const row = readJobRowById(jobId, targetUser);
  if (!row) return null;
  if (!ACTIVE_CONVERSION_STATUSES.has(row.status)) {
    return rowToSnapshot(row);
  }

  const cfg = getPdfConversionConfig();
  if (!cfg.enabled || !row.remote_job_id) {
    return rowToSnapshot(row);
  }

  try {
    const res = await fetchFn(
      `${cfg.baseUrl}/v1/jobs/${encodeURIComponent(row.remote_job_id)}`,
      { headers: buildAuthHeaders(cfg) }
    );

    if (res.status === 404) {
      return markJobFailed(
        row.id,
        "REMOTE_NOT_FOUND",
        "Conversion job expired on engine."
      );
    }

    if (!res.ok) {
      return rowToSnapshot(row);
    }

    const parsed = remoteStatusSchema.safeParse(await res.json());
    if (!parsed.success) {
      return rowToSnapshot(row);
    }

    const remote = parsed.data;
    const mappedStatus = mapRemoteState(remote.state);
    const current = remote.progress?.current ?? row.progress_current;
    const total = remote.progress?.total ?? remote.pages ?? row.progress_total;
    const phase = remote.progress?.phase ?? mappedStatus;
    const detectedType = remote.detected_type ?? row.detected_type ?? null;

    if (mappedStatus === "failed") {
      const errCode = remote.error_code ?? remote.error?.code ?? "CONVERSION_FAILED";
      const errMsg =
        remote.error_message ??
        remote.error?.message ??
        "PDF conversion failed.";
      return markJobFailed(row.id, errCode, errMsg, {
        progress_current: current,
        progress_total: total,
        detected_type: detectedType
      });
    }

    if (mappedStatus === "canceled") {
      clearPollTimer(row.id);
      const canceled = updateJobRow(row.id, {
        status: "canceled",
        phase: "canceled",
        progress_current: current,
        progress_total: total,
        detected_type: detectedType,
        message: "PDF conversion canceled.",
        finished_at: new Date().toISOString()
      });
      return canceled ? rowToSnapshot(canceled) : null;
    }

    if (mappedStatus === "completed") {
      clearPollTimer(row.id);
      const dlRes = await fetchFn(
        `${cfg.baseUrl}/v1/jobs/${encodeURIComponent(row.remote_job_id)}/result`,
        { headers: buildAuthHeaders(cfg) }
      );
      if (!dlRes.ok) {
        return markJobFailed(
          row.id,
          `RESULT_HTTP_${dlRes.status}`,
          `Failed to download converted EPUB (HTTP ${dlRes.status}).`
        );
      }

      const epubBuffer = Buffer.from(await dlRes.arrayBuffer());
      const snapshot = await getLibrarySnapshot(targetUser);
      const book = snapshot.books.find((b) => b.id === row.book_id);
      if (!book) {
        return markJobFailed(
          row.id,
          "BOOK_DELETED",
          "Book was removed before conversion finished."
        );
      }

      // Check cancel again right before committing EPUB
      const latestCheck = readJobRowById(row.id, targetUser);
      if (!latestCheck || latestCheck.status === "canceled") {
        return latestCheck ? rowToSnapshot(latestCheck) : null;
      }

      const { sizeBytes: epubSizeBytes } = await saveEbookFile(
        book.id,
        "epub",
        epubBuffer,
        { preserveOtherFormat: true }
      );

      const storedPdf = await readEbookFile(book.id, "pdf");
      const sourcePdfFileName =
        book.sourcePdfFileName ||
        (book.ebookFormat === "pdf" ? book.ebookFileName : undefined) ||
        sanitizeAttachFileName(book.title, "pdf");
      const sourcePdfSizeBytes =
        book.sourcePdfSizeBytes ??
        (book.ebookFormat === "pdf" ? book.ebookSizeBytes : undefined) ??
        storedPdf?.sizeBytes;
      const sourcePdfBookmark =
        book.sourcePdfBookmark ??
        (book.ebookFormat === "pdf" ? book.ebookBookmark : undefined);

      const epubFileName = sanitizeAttachFileName(book.title, "epub");
      const updatedBook = await updateBook(
        book.id,
        {
          ebookFormat: "epub",
          ebookFileName: epubFileName,
          ebookSizeBytes: epubSizeBytes,
          ebookBookmark: book.ebookFormat === "epub" ? book.ebookBookmark : undefined,
          ebookSourceLabel: buildConvertedSourceLabel(book.ebookSourceLabel),
          sourcePdfFileName,
          sourcePdfSizeBytes,
          sourcePdfBookmark,
          format: book.format === "physical" ? "both" : book.format
        },
        targetUser
      );

      const completed = updateJobRow(row.id, {
        status: "completed",
        phase: "done",
        progress_current: total || current,
        progress_total: total || current,
        detected_type: detectedType,
        message: "EPUB ready to read (Source PDF preserved).",
        error_code: null,
        error_message: null,
        finished_at: new Date().toISOString()
      });

      return completed
        ? rowToSnapshot(completed, updatedBook ?? undefined)
        : null;
    }

    const updated = updateJobRow(row.id, {
      status: mappedStatus,
      phase,
      progress_current: current,
      progress_total: total,
      detected_type: detectedType,
      message: formatStatusMessage(mappedStatus, current, total, row.mode)
    });
    return updated ? rowToSnapshot(updated) : null;
  } catch {
    // Transient network error while polling: keep active so next poll retries
    return rowToSnapshot(row);
  }
}

export async function syncPdfConversionJob(
  jobId: string,
  userId?: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<PdfConversionJobSnapshot | null> {
  const targetUser = resolveUserId(userId);
  const fetchFn = options?.fetchImpl ?? fetch;
  const inFlight = getSyncInFlight();
  const existing = inFlight.get(jobId);
  if (existing) return existing;

  const promise = syncPdfConversionJobInner(jobId, targetUser, fetchFn).finally(
    () => {
      inFlight.delete(jobId);
    }
  );
  inFlight.set(jobId, promise);
  return promise;
}
