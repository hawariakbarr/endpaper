import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  MAX_EBOOK_BYTES,
  createAbortError,
  isAbortError,
  isBlockedMetadataHost,
  parseSizeStringToBytes,
  readResponseBytesWithProgress,
  type StreamByteProgress
} from "@/lib/ebook-storage";
import type { EbookFormat, EbookMatch } from "@/types/library";
import { languageLabelSuffix, normalizeToIsoLanguage } from "@/lib/language";

const DEFAULT_ZLIB_DOMAIN = "https://z-lib.gd";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const EAPI_TIMEOUT_MS = 15_000;
const CDN_TIMEOUT_MS = 60_000;

export class ZlibInvalidRefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZlibInvalidRefError";
  }
}

export class ZlibAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZlibAuthError";
  }
}

export class ZlibQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZlibQuotaError";
  }
}

export class ZlibDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZlibDownloadError";
  }
}

export interface ZlibSourceRef {
  id: string;
  hash: string;
}

export interface ZlibSession {
  userid: string;
  userkey: string;
  domain: string;
  email: string;
  savedAt: number;
  expiresAt: number;
}

export type ZlibProgressEvent = StreamByteProgress;

export interface ResolveZlibOptions {
  progressIntervalMs?: number;
  onProgress?: (event: ZlibProgressEvent) => void;
  signal?: AbortSignal;
}

export interface ResolvedZlibBuffer {
  buffer: Buffer;
  format: EbookFormat;
  filename: string;
}

interface ZlibSearchBook {
  language?: string;
  id?: number | string;
  hash?: string;
  title?: string;
  author?: string;
  extension?: string;
  filesize?: number;
  filesizeString?: string;
  year?: number | string;
  cover?: string;
  md5?: string;
}

function getZlibDomain(): string {
  const raw = (process.env.ZLIB_DOMAIN || DEFAULT_ZLIB_DOMAIN).trim();
  return (raw || DEFAULT_ZLIB_DOMAIN).replace(/\/+$/, "");
}

function getSessionCachePath(): string {
  return (
    process.env.ZLIB_SESSION_CACHE_PATH ||
    path.join(process.cwd(), ".data", "zlib-session.json")
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const outerSignal = init.signal;
  if (outerSignal?.aborted) {
    throw createAbortError(outerSignal);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const combinedSignal = outerSignal
    ? AbortSignal.any([controller.signal, outerSignal])
    : controller.signal;
  try {
    return await fetch(url, { ...init, signal: combinedSignal });
  } finally {
    clearTimeout(timer);
  }
}

function formatBytesFallback(bytes?: number): string | undefined {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return undefined;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function normalizeCoverUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  if (trimmed.includes("cover-not-exists")) return undefined;
  return trimmed.replace(/^http:\/\//i, "https://");
}

function parseYearValue(raw?: number | string): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 1000 || n > 2100) return undefined;
  return n;
}

function parseAuthors(raw?: string): string[] {
  if (!raw || !raw.trim()) return ["Unknown Author"];
  const parts = raw
    .split(/;+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : ["Unknown Author"];
}

export function parseZlibSourceRef(ref: string): ZlibSourceRef {
  const trimmed = (ref || "").trim();
  const match = /^zlib:(\d+):([a-zA-Z0-9]{4,16})$/.exec(trimmed);
  if (!match) {
    throw new ZlibInvalidRefError(
      `Invalid Z-Library source reference: expected "zlib:<id>:<hash>".`
    );
  }
  return { id: match[1], hash: match[2] };
}

export function parseZlibSearchPayload(json: unknown): EbookMatch[] {
  if (!json || typeof json !== "object") return [];
  const record = json as { success?: number; books?: unknown };
  if (!Array.isArray(record.books)) return [];

  const matches: EbookMatch[] = [];
  const seen = new Set<string>();

  for (const item of record.books as ZlibSearchBook[]) {
    if (!item || typeof item !== "object") continue;

    const ext =
      typeof item.extension === "string"
        ? item.extension.trim().toLowerCase()
        : "";
    if (ext !== "epub" && ext !== "pdf") continue;

    const idStr =
      item.id !== undefined && item.id !== null ? String(item.id).trim() : "";
    const hashStr = typeof item.hash === "string" ? item.hash.trim() : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!/^\d+$/.test(idStr) || !/^[a-zA-Z0-9]{4,16}$/.test(hashStr) || !title) {
      continue;
    }

    const sizeBytes =
      parseSizeStringToBytes(item.filesize) ??
      parseSizeStringToBytes(item.filesizeString);
    if (sizeBytes !== null && sizeBytes > MAX_EBOOK_BYTES) {
      continue;
    }

    const downloadUrl = `zlib:${idStr}:${hashStr}`;
    if (seen.has(downloadUrl)) continue;
    seen.add(downloadUrl);

    const sizeStr =
      (typeof item.filesizeString === "string" && item.filesizeString.trim()) ||
      formatBytesFallback(item.filesize);
    const publishedYear = parseYearValue(item.year);
    const coverUrl = normalizeCoverUrl(item.cover);
    const language = normalizeToIsoLanguage(item.language);
    const label = `${
      sizeStr ? `Z-Library · ${ext} · ${sizeStr}` : `Z-Library · ${ext}`
    }${languageLabelSuffix(language)}`;

    matches.push({
      format: ext,
      source: "zlib",
      label,
      downloadUrl,
      title,
      authors: parseAuthors(item.author),
      ...(publishedYear ? { publishedYear } : {}),
      ...(language ? { language } : {}),
      ...(coverUrl ? { coverUrl } : {})
    });
  }

  return matches;
}

export async function searchZlib(
  query: string,
  timeoutMs = 2500
): Promise<EbookMatch[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  try {
    const body = new URLSearchParams({
      message: trimmed,
      order: "bestmatch",
      page: "1",
      limit: "10"
    }).toString();

    const res = await fetchWithTimeout(
      `${getZlibDomain()}/eapi/book/search`,
      {
        method: "POST",
        headers: {
          source: "android",
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body
      },
      timeoutMs
    );
    if (!res.ok) return [];
    const data: unknown = await res.json();
    return parseZlibSearchPayload(data).slice(0, 10);
  } catch {
    return [];
  }
}

const memorySessions = new Map<string, ZlibSession>();

async function readCachedSession(
  domain: string,
  email: string
): Promise<ZlibSession | null> {
  const cachePath = getSessionCachePath();
  const inMemory = memorySessions.get(cachePath);
  if (
    inMemory &&
    inMemory.domain === domain &&
    inMemory.email === email &&
    inMemory.expiresAt > Date.now()
  ) {
    return inMemory;
  }

  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ cachePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<ZlibSession>;
    if (
      typeof parsed.userid === "string" &&
      parsed.userid.length > 0 &&
      typeof parsed.userkey === "string" &&
      parsed.userkey.length > 0 &&
      parsed.domain === domain &&
      parsed.email === email &&
      typeof parsed.expiresAt === "number" &&
      parsed.expiresAt > Date.now()
    ) {
      const session = parsed as ZlibSession;
      memorySessions.set(cachePath, session);
      return session;
    }
    return null;
  } catch {
    return null;
  }
}

async function writeCachedSession(session: ZlibSession): Promise<void> {
  const cachePath = getSessionCachePath();
  memorySessions.set(cachePath, session);
  try {
    await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(cachePath), {
      recursive: true
    });
    const tmpPath = `${cachePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(/*turbopackIgnore: true*/ tmpPath, JSON.stringify(session), "utf8");
    await fs.rename(/*turbopackIgnore: true*/ tmpPath, cachePath);
  } catch {
    // Cache persistence is best-effort; never fail a valid session on FS errors.
  }
}

export async function loginZlib(signal?: AbortSignal): Promise<ZlibSession> {
  const email = process.env.ZLIB_EMAIL?.trim() || "";
  const password = process.env.ZLIB_PASSWORD?.trim() || "";
  if (!email || !password) {
    throw new ZlibAuthError(
      "Z-Library credentials are not configured. Set ZLIB_EMAIL and ZLIB_PASSWORD in .env.local."
    );
  }

  const domain = getZlibDomain();
  const body = new URLSearchParams({ email, password }).toString();

  let res: Response;
  try {
    res = await fetchWithTimeout(
      `${domain}/eapi/user/login`,
      {
        method: "POST",
        signal,
        headers: {
          source: "android",
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body
      },
      EAPI_TIMEOUT_MS
    );
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      throw signal?.aborted ? createAbortError(signal) : err;
    }
    throw new ZlibAuthError(
      `Could not reach Z-Library login endpoint: ${err instanceof Error ? err.message : "network error"}.`
    );
  }

  if (!res.ok) {
    throw new ZlibAuthError(`Z-Library login failed (HTTP ${res.status}).`);
  }

  const data = (await res.json().catch(() => null)) as {
    success?: number;
    error?: string;
    user?: { id?: number | string; remix_userkey?: string };
  } | null;

  const userid =
    data?.user?.id !== undefined && data.user.id !== null
      ? String(data.user.id).trim()
      : "";
  const userkey =
    typeof data?.user?.remix_userkey === "string"
      ? data.user.remix_userkey.trim()
      : "";

  if (!data || data.success !== 1 || !userid || !userkey) {
    const reason =
      typeof data?.error === "string" && data.error.trim()
        ? data.error.trim()
        : "Invalid login response";
    throw new ZlibAuthError(
      `Z-Library login failed: ${reason}. Verify ZLIB_EMAIL and ZLIB_PASSWORD in .env.local.`
    );
  }

  const now = Date.now();
  const session: ZlibSession = {
    userid,
    userkey,
    domain,
    email,
    savedAt: now,
    expiresAt: now + SESSION_TTL_MS
  };
  await writeCachedSession(session);
  return session;
}

export async function getZlibSession(
  opts: { forceRefresh?: boolean; signal?: AbortSignal } = {}
): Promise<ZlibSession> {
  const email = process.env.ZLIB_EMAIL?.trim() || "";
  const domain = getZlibDomain();

  if (!opts.forceRefresh && email) {
    const cached = await readCachedSession(domain, email);
    if (cached) return cached;
  }
  return loginZlib(opts.signal);
}

function isLoginRequiredError(status: number, errorText?: string): boolean {
  if (status === 401 || status === 403) return true;
  if (!errorText) return false;
  return /please\s*login|not\s*logged|unauthorized|session/i.test(errorText);
}

function isQuotaError(status: number, errorText?: string): boolean {
  if (status === 429) return true;
  if (!errorText) return false;
  return /limit|quota|daily|downloads.*reached|too many/i.test(errorText);
}

async function checkZlibQuota(
  session: ZlibSession,
  signal?: AbortSignal
): Promise<{ needsRelogin: boolean }> {
  const res = await fetchWithTimeout(
    `${session.domain}/eapi/user/profile`,
    {
      method: "GET",
      signal,
      headers: {
        source: "android",
        Cookie: `remix_userid=${session.userid}; remix_userkey=${session.userkey}`
      }
    },
    EAPI_TIMEOUT_MS
  );

  const data = (await res.json().catch(() => null)) as {
    success?: number;
    error?: string;
    downloads_today?: number;
    downloads_limit?: number;
    user?: {
      downloads_today?: number;
      downloads_limit?: number;
    };
  } | null;

  if (
    isLoginRequiredError(res.status, data?.error) ||
    (data && data.success === 0 && isLoginRequiredError(200, data.error))
  ) {
    return { needsRelogin: true };
  }

  const today = data?.user?.downloads_today ?? data?.downloads_today;
  const limit = data?.user?.downloads_limit ?? data?.downloads_limit;
  if (
    typeof today === "number" &&
    typeof limit === "number" &&
    limit > 0 &&
    today >= limit
  ) {
    throw new ZlibQuotaError(
      `Z-Library daily download limit reached (${today}/${limit}). Try again tomorrow.`
    );
  }

  return { needsRelogin: false };
}

function inferFilename(
  downloadLink: string,
  contentDisposition: string | null,
  description: string | undefined,
  id: string,
  format: EbookFormat
): string {
  if (contentDisposition) {
    const starMatch = /filename\*=UTF-8''([^;\r\n]+)/i.exec(contentDisposition);
    if (starMatch) {
      try {
        return decodeURIComponent(starMatch[1]);
      } catch {
        // fall through
      }
    }
    const plainMatch = /filename="?([^";\r\n]+)"?/i.exec(contentDisposition);
    if (plainMatch?.[1]) return plainMatch[1];
  }

  if (description && description.trim()) {
    const clean = description.trim();
    return clean.toLowerCase().endsWith(`.${format}`)
      ? clean
      : `${clean}.${format}`;
  }

  try {
    const base = path.posix.basename(new URL(downloadLink).pathname);
    if (base && base.includes(".")) {
      return decodeURIComponent(base);
    }
  } catch {
    // fall through
  }

  return `zlib-${id}.${format}`;
}

function inferFormat(
  reportedExt: string | undefined,
  downloadLink: string,
  buffer: Buffer
): EbookFormat {
  const ext = (reportedExt || "").trim().toLowerCase();
  if (ext === "epub" || ext === "pdf") return ext;

  const lowerUrl = downloadLink.toLowerCase();
  if (lowerUrl.includes(".epub")) return "epub";
  if (lowerUrl.includes(".pdf")) return "pdf";

  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return "epub";
  }
  return "pdf";
}

export async function resolveZlibBuffer(
  sourceRef: string,
  opts: ResolveZlibOptions = {}
): Promise<ResolvedZlibBuffer> {
  if (opts.signal?.aborted) {
    throw createAbortError(opts.signal);
  }
  const { id, hash } = parseZlibSourceRef(sourceRef);

  let downloadLink = "";
  let reportedExt: string | undefined;
  let description: string | undefined;

  for (let attempt = 0; attempt < 2; attempt++) {
    const session = await getZlibSession({
      forceRefresh: attempt > 0,
      signal: opts.signal
    });

    const quotaCheck = await checkZlibQuota(session, opts.signal);
    if (quotaCheck.needsRelogin) {
      if (attempt === 0) continue;
      throw new ZlibAuthError(
        "Z-Library session was rejected after re-login. Verify ZLIB_EMAIL and ZLIB_PASSWORD."
      );
    }

    const fileRes = await fetchWithTimeout(
      `${session.domain}/eapi/book/${encodeURIComponent(id)}/${encodeURIComponent(hash)}/file`,
      {
        method: "GET",
        signal: opts.signal,
        headers: {
          source: "android",
          Cookie: `remix_userid=${session.userid}; remix_userkey=${session.userkey}`
        }
      },
      EAPI_TIMEOUT_MS
    );

    const payload = (await fileRes.json().catch(() => null)) as {
      success?: number;
      error?: string;
      file?: {
        downloadLink?: string;
        extension?: string;
        description?: string;
      };
    } | null;

    if (isQuotaError(fileRes.status, payload?.error)) {
      throw new ZlibQuotaError(
        payload?.error || "Z-Library daily download limit reached."
      );
    }

    if (
      isLoginRequiredError(fileRes.status, payload?.error) ||
      (payload?.success === 0 && isLoginRequiredError(200, payload.error))
    ) {
      if (attempt === 0) continue;
      throw new ZlibAuthError(
        "Z-Library rejected the download session after re-login."
      );
    }

    if (!fileRes.ok || !payload || payload.success !== 1 || !payload.file?.downloadLink) {
      throw new ZlibDownloadError(
        payload?.error ||
          `Z-Library could not resolve download link (HTTP ${fileRes.status}).`
      );
    }

    downloadLink = payload.file.downloadLink;
    reportedExt = payload.file.extension;
    description = payload.file.description;
    break;
  }

  let parsedLink: URL;
  try {
    parsedLink = new URL(downloadLink);
  } catch {
    throw new ZlibDownloadError("Z-Library returned an invalid download URL.");
  }
  if (
    (parsedLink.protocol !== "https:" && parsedLink.protocol !== "http:") ||
    isBlockedMetadataHost(parsedLink.hostname)
  ) {
    throw new ZlibDownloadError("Z-Library returned a disallowed download URL.");
  }

  // Plain GET to the short-lived CDN URL with NO cookies
  let cdnRes: Response;
  try {
    cdnRes = await fetchWithTimeout(
      parsedLink.toString(),
      { method: "GET", signal: opts.signal },
      CDN_TIMEOUT_MS
    );
  } catch (err) {
    if (opts.signal?.aborted || isAbortError(err)) {
      throw opts.signal?.aborted ? createAbortError(opts.signal) : err;
    }
    throw new ZlibDownloadError(
      `Z-Library CDN download failed: ${err instanceof Error ? err.message : "network error"}.`
    );
  }
  if (!cdnRes.ok) {
    throw new ZlibDownloadError(
      `Z-Library CDN download failed (HTTP ${cdnRes.status}).`
    );
  }

  const buffer = await readResponseBytesWithProgress(cdnRes, {
    maxBytes: MAX_EBOOK_BYTES,
    progressIntervalMs: opts.progressIntervalMs,
    onProgress: opts.onProgress,
    signal: opts.signal
  });
  const format = inferFormat(reportedExt, downloadLink, buffer);
  const filename = inferFilename(
    downloadLink,
    cdnRes.headers.get("content-disposition"),
    description,
    id,
    format
  );

  return { buffer, format, filename };
}
