import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { EbookFormat } from "@/types/library";

export const MAX_EBOOK_MB = 150;
export const MAX_EBOOK_BYTES = MAX_EBOOK_MB * 1024 * 1024; // 150 MB max per ebook
export const REMOTE_EBOOK_SIZE_ERROR = `Remote ebook exceeds the ${MAX_EBOOK_MB} MB size limit.`;
export const APPROVED_REMOTE_EBOOK_HOST_ERROR =
  "Only approved public HTTPS ebook URLs or your configured Personal OPDS server are allowed.";

export function parseSizeStringToBytes(
  raw?: string | number | null
): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }
  const match = /(\d+(?:[.,]\d+)?)\s*(GB|GIB|MB|MIB|KB|KIB|B)\b/i.exec(trimmed);
  if (!match) return null;
  const value = Number(match[1].replace(",", "."));
  if (!Number.isFinite(value) || value < 0) return null;
  const unit = match[2].toUpperCase();
  if (unit === "GB" || unit === "GIB") return Math.round(value * 1024 * 1024 * 1024);
  if (unit === "MB" || unit === "MIB") return Math.round(value * 1024 * 1024);
  if (unit === "KB" || unit === "KIB") return Math.round(value * 1024);
  return Math.round(value);
}

function getEbooksDir(): string {
  return path.join(process.cwd(), ".data", "ebooks");
}
const EBOOKS_BUCKET = "ebooks";

function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

function safeBookSlug(bookId: string): string {
  const clean = bookId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!clean) throw new Error("Invalid book identifier.");
  return clean;
}

function isPrivateOrLoopbackIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const host = rawHost
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (!host) return true;

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host === "0:0:0:0:0:0:0:1" ||
    host === "0:0:0:0:0:0:0:0"
  ) {
    return true;
  }

  // Standard dotted IPv4
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.every((n) => n >= 0 && n <= 255)) {
      return isPrivateOrLoopbackIpv4Octets(octets[0], octets[1]);
    }
  }

  // IPv4-mapped IPv6 in dotted form (e.g. ::ffff:127.0.0.1)
  const mappedDotted =
    /^(?:::ffff:|0:0:0:0:0:ffff:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(
      host
    );
  if (mappedDotted) {
    const octets = mappedDotted.slice(1).map(Number);
    if (octets.every((n) => n >= 0 && n <= 255)) {
      return isPrivateOrLoopbackIpv4Octets(octets[0], octets[1]);
    }
  }

  // IPv4-mapped IPv6 in URL-canonicalized hex form (e.g. ::ffff:7f00:1)
  const mappedHex =
    /^(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const a = (hi >> 8) & 0xff;
    const b = hi & 0xff;
    return isPrivateOrLoopbackIpv4Octets(a, b);
  }

  // IPv6 Unique Local Addresses (fc00::/7 -> fc00::..fdff::) & Link-Local (fe80::/10)
  if (
    /^f[cd][0-9a-f]{2}:/.test(host) ||
    /^fe[89ab][0-9a-f]:/.test(host)
  ) {
    return true;
  }

  return false;
}

export function isBlockedMetadataHost(rawHost: string): boolean {
  const host = rawHost
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (
    host === "169.254.169.254" ||
    host.startsWith("169.254.") ||
    host === "metadata.google.internal" ||
    host === "metadata.goog" ||
    host === "fd00:ec2::254" ||
    host.startsWith("fe80:")
  ) {
    return true;
  }
  // IPv4-mapped IPv6 forms (e.g. ::ffff:169.254.169.254 or ::ffff:a9fe:a9fe)
  if (
    host.includes("::ffff:169.254.") ||
    host.includes("::ffff:a9fe:") ||
    host === "0:0:0:0:0:ffff:a9fe:a9fe"
  ) {
    return true;
  }
  return false;
}

export function validateEbookMagicBytes(
  buffer: Buffer,
  format: EbookFormat
): boolean {
  if (buffer.length < 16) return false;
  if (format === "epub") {
    // ZIP local file header: PK\x03\x04
    return (
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      buffer[2] === 0x03 &&
      buffer[3] === 0x04
    );
  }
  // PDF specification allows `%PDF-X.Y` anywhere within the first 1024 bytes;
  // reject HTML/script polyglot prefixes ahead of the PDF header.
  const head = buffer
    .subarray(0, Math.min(buffer.length, 1024))
    .toString("latin1");
  const match = /%PDF-\d\.\d/.exec(head);
  if (!match) return false;
  const prefix = head.slice(0, match.index).toLowerCase();
  if (/<(?:!doctype|html|script|svg|body|head)\b/.test(prefix)) {
    return false;
  }
  return true;
}

/**
 * Validates that a remote ebook fetch URL is either a public HTTPS URL (blocking
 * cloud metadata, loopback, and private RFC1918 addresses) or matches the user's
 * configured Personal OPDS origin.
 */
export function isApprovedRemoteEbookUrl(
  rawUrl: string,
  configuredOpdsUrl?: string
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  const proto = parsed.protocol.toLowerCase();
  if (proto !== "https:" && proto !== "http:") return false;

  const host = parsed.hostname.toLowerCase();
  if (isBlockedMetadataHost(host)) return false;

  // Exact origin match for the user's own configured Calibre-Web / Kavita OPDS server
  if (configuredOpdsUrl) {
    try {
      const opdsParsed = new URL(configuredOpdsUrl);
      if (
        !isBlockedMetadataHost(opdsParsed.hostname) &&
        parsed.origin.toLowerCase() === opdsParsed.origin.toLowerCase()
      ) {
        return true;
      }
    } catch {
      // ignore malformed opdsUrl
    }
  }

  if (proto !== "https:") return false;
  if (isPrivateOrLoopbackHost(host)) return false;

  return true;
}

export interface StreamByteProgress {
  receivedBytes: number;
  totalBytes?: number;
  speedBytesPerSec: number;
}

const DEFAULT_PROGRESS_INTERVAL_MS = 200;

export function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error && reason.name === "AbortError") {
    return reason;
  }
  const message =
    typeof reason === "string" && reason.trim()
      ? reason
      : reason instanceof Error && reason.message
        ? reason.message
        : "The operation was aborted.";
  return new DOMException(message, "AbortError");
}

export function isAbortError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { name?: string }).name === "AbortError"
  );
}

/**
 * Wraps `fetch` with a request timeout while still honoring an optional caller
 * `AbortSignal` so either timeout or caller cancellation aborts promptly.
 */
export async function fetchWithTimeout(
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

/**
 * Reads a fetch Response body up to `maxBytes` while emitting throttled
 * byte-level progress callbacks (~200 ms by default, plus first chunk and final).
 */
export async function readResponseBytesWithProgress(
  res: Response,
  opts: {
    maxBytes?: number;
    progressIntervalMs?: number;
    onProgress?: (event: StreamByteProgress) => void;
    signal?: AbortSignal;
  } = {}
): Promise<Buffer> {
  if (opts.signal?.aborted) {
    throw createAbortError(opts.signal);
  }
  const maxBytes = opts.maxBytes ?? MAX_EBOOK_BYTES;
  const progressIntervalMs =
    opts.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS;
  const onProgress = opts.onProgress;

  const rawLen = res.headers.get("content-length");
  const parsedLen = rawLen ? Number(rawLen) : NaN;
  const totalBytes =
    Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : undefined;
  if (totalBytes !== undefined && totalBytes > maxBytes) {
    throw new Error(REMOTE_EBOOK_SIZE_ERROR);
  }

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (opts.signal?.aborted) {
      throw createAbortError(opts.signal);
    }
    if (ab.byteLength > maxBytes) {
      throw new Error(REMOTE_EBOOK_SIZE_ERROR);
    }
    if (onProgress) {
      onProgress({
        receivedBytes: ab.byteLength,
        ...(totalBytes !== undefined ? { totalBytes } : {}),
        speedBytesPerSec: ab.byteLength
      });
    }
    return Buffer.from(ab);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  const startedAt = Date.now();
  let lastProgressAt = 0;
  let lastEmittedBytes = -1;
  let total = 0;

  const emitProgress = (force = false) => {
    if (!onProgress) return;
    if (force && total === lastEmittedBytes) return;
    const now = Date.now();
    if (
      !force &&
      progressIntervalMs > 0 &&
      lastProgressAt > 0 &&
      now - lastProgressAt < progressIntervalMs
    ) {
      return;
    }
    lastProgressAt = now;
    lastEmittedBytes = total;
    const elapsedSec = Math.max((now - startedAt) / 1000, 0.001);
    onProgress({
      receivedBytes: total,
      ...(totalBytes !== undefined ? { totalBytes } : {}),
      speedBytesPerSec: total / elapsedSec
    });
  };

  const readNextChunk = async () => {
    if (!opts.signal) return reader.read();
    if (opts.signal.aborted) {
      await reader.cancel().catch(() => undefined);
      throw createAbortError(opts.signal);
    }
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          onAbort = () => {
            void reader.cancel().catch(() => undefined);
            reject(createAbortError(opts.signal));
          };
          opts.signal!.addEventListener("abort", onAbort, { once: true });
        })
      ]);
    } finally {
      if (onAbort) {
        opts.signal.removeEventListener("abort", onAbort);
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await readNextChunk();
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error(REMOTE_EBOOK_SIZE_ERROR);
        }
        chunks.push(value);
        emitProgress(false);
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    if (opts.signal?.aborted) {
      throw createAbortError(opts.signal);
    }
    throw err;
  }
  emitProgress(true);
  return Buffer.concat(chunks, total);
}

const IA_DOWNLOAD_PATH_RE = /^\/download\/([^/]+)\/.+\.(epub|pdf)$/i;

interface InternetArchiveMetadataFile {
  name?: string;
  format?: string;
  size?: string | number;
}

function scoreInternetArchiveFile(
  file: InternetArchiveMetadataFile,
  format: EbookFormat,
  maxBytes: number
): number {
  const name = (file.name ?? "").trim();
  const fmt = (file.format ?? "").trim().toLowerCase();
  if (!name) return -1;
  if (fmt.includes("encrypted") || fmt.includes("acs") || fmt.includes("lcp")) {
    return -1;
  }
  const extRe = format === "epub" ? /\.epub$/i : /\.pdf$/i;
  if (!extRe.test(name)) return -1;

  const sizeNum =
    typeof file.size === "number"
      ? file.size
      : typeof file.size === "string"
        ? Number(file.size)
        : NaN;
  if (Number.isFinite(sizeNum) && sizeNum > maxBytes) {
    return -1;
  }

  let score = 10;
  if (format === "pdf") {
    if (fmt === "text pdf") score += 20;
    else if (fmt === "additional text pdf") score += 12;
    else if (fmt === "image container pdf") score += 8;
    if (/_bw\.pdf$/i.test(name)) score -= 4;
  } else if (fmt === "epub") {
    score += 20;
  }
  if (!name.includes("/")) score += 3;
  return score;
}

async function resolveInternetArchiveFallbackUrl(
  initialUrl: string,
  maxBytes: number,
  signal: AbortSignal
): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(initialUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "archive.org" && host !== "www.archive.org") return null;

  const match = IA_DOWNLOAD_PATH_RE.exec(parsed.pathname);
  if (!match) return null;

  const identifier = decodeURIComponent(match[1]);
  const format: EbookFormat = match[2].toLowerCase() === "epub" ? "epub" : "pdf";
  const metaUrl = `https://archive.org/metadata/${encodeURIComponent(identifier)}/files`;

  try {
    const metaRes = await fetch(metaUrl, {
      signal,
      headers: { Accept: "application/json" }
    });
    if (!metaRes.ok) return null;
    const payload = (await metaRes.json()) as {
      result?: InternetArchiveMetadataFile[];
    };
    const files = Array.isArray(payload.result) ? payload.result : [];
    let bestFile: InternetArchiveMetadataFile | null = null;
    let bestScore = -1;
    for (const file of files) {
      const score = scoreInternetArchiveFile(file, format, maxBytes);
      if (score > bestScore) {
        bestScore = score;
        bestFile = file;
      }
    }
    if (!bestFile?.name) return null;

    const encodedFilePath = bestFile.name
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    const fallbackUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedFilePath}`;
    return fallbackUrl === initialUrl ? null : fallbackUrl;
  } catch {
    return null;
  }
}

/**
 * Performs an SSRF-safe bounded remote download with manual redirect validation
 * before every hop and streaming byte-limit enforcement (never buffers > maxBytes).
 */
export async function fetchApprovedRemoteBuffer(
  initialUrl: string,
  opts: {
    configuredOpdsUrl?: string;
    maxBytes?: number;
    timeoutMs?: number;
    headers?: Record<string, string>;
    progressIntervalMs?: number;
    onProgress?: (event: StreamByteProgress) => void;
    signal?: AbortSignal;
  } = {}
): Promise<Buffer> {
  if (opts.signal?.aborted) {
    throw createAbortError(opts.signal);
  }
  const maxBytes = opts.maxBytes ?? MAX_EBOOK_BYTES;
  const timeoutMs = opts.timeoutMs ?? 25000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onOuterAbort = () => {
    controller.abort(createAbortError(opts.signal));
  };
  opts.signal?.addEventListener("abort", onOuterAbort, { once: true });

  const fetchFollowingApprovedRedirects = async (
    startUrl: string
  ): Promise<Response> => {
    let currentUrl = startUrl;
    let res: Response | null = null;

    for (let hop = 0; hop < 5; hop++) {
      if (!isApprovedRemoteEbookUrl(currentUrl, opts.configuredOpdsUrl)) {
        throw new Error(APPROVED_REMOTE_EBOOK_HOST_ERROR);
      }
      res = await fetch(currentUrl, {
        signal: controller.signal,
        redirect: "manual",
        headers: opts.headers
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) throw new Error("Remote host sent redirect without location.");
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      break;
    }

    if (!res) throw new Error("No response from remote ebook host.");
    if (res.status >= 300 && res.status < 400) {
      throw new Error("Too many redirects while fetching remote ebook.");
    }
    return res;
  };

  try {
    let res = await fetchFollowingApprovedRedirects(initialUrl);

    if (res.status === 404) {
      const fallbackUrl = await resolveInternetArchiveFallbackUrl(
        initialUrl,
        maxBytes,
        controller.signal
      );
      if (fallbackUrl) {
        res = await fetchFollowingApprovedRedirects(fallbackUrl);
      }
    }

    if (!res.ok) {
      throw new Error(`Could not download remote ebook (HTTP ${res.status}).`);
    }

    return await readResponseBytesWithProgress(res, {
      maxBytes,
      progressIntervalMs: opts.progressIntervalMs,
      onProgress: opts.onProgress,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onOuterAbort);
  }
}

export async function saveEbookFile(
  bookId: string,
  format: EbookFormat,
  buffer: Buffer,
  options?: { preserveOtherFormat?: boolean }
): Promise<{ sizeBytes: number }> {
  if (buffer.length === 0) {
    throw new Error("Ebook file is empty.");
  }
  if (buffer.length > MAX_EBOOK_BYTES) {
    throw new Error(`Ebook file exceeds the ${MAX_EBOOK_MB} MB size limit.`);
  }
  if (!validateEbookMagicBytes(buffer, format)) {
    throw new Error(
      `File does not look like a valid ${format.toUpperCase()} document.`
    );
  }

  const slug = safeBookSlug(bookId);
  const fileName = `${slug}.${format}`;
  const otherFormat: EbookFormat = format === "epub" ? "pdf" : "epub";
  const otherFileName = `${slug}.${otherFormat}`;
  const preserveOther = Boolean(options?.preserveOtherFormat);

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const contentType =
      format === "epub" ? "application/epub+zip" : "application/pdf";
    const { error } = await supabase.storage
      .from(EBOOKS_BUCKET)
      .upload(fileName, buffer, {
        contentType,
        upsert: true
      });
    if (error) {
      throw new Error(`Supabase ebook upload failed: ${error.message}`);
    }
    if (!preserveOther) {
      await supabase.storage
        .from(EBOOKS_BUCKET)
        .remove([otherFileName])
        .catch(() => undefined);
    }
    return { sizeBytes: buffer.length };
  }

  const ebooksDir = getEbooksDir();
  await fs.mkdir(ebooksDir, { recursive: true });
  const targetPath = path.join(ebooksDir, fileName);
  const tempPath = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(tempPath, buffer);
  await fs.rename(tempPath, targetPath);
  if (!preserveOther) {
    await fs
      .unlink(path.join(ebooksDir, otherFileName))
      .catch(() => undefined);
  }

  return { sizeBytes: buffer.length };
}

export async function readEbookFile(
  bookId: string,
  format: EbookFormat
): Promise<{ buffer: Buffer; sizeBytes: number } | null> {
  const slug = safeBookSlug(bookId);
  const fileName = `${slug}.${format}`;

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data, error } = await supabase.storage
      .from(EBOOKS_BUCKET)
      .download(fileName);
    if (error || !data) return null;
    const ab = await data.arrayBuffer();
    const buffer = Buffer.from(ab);
    return { buffer, sizeBytes: buffer.length };
  }

  try {
    const targetPath = path.join(getEbooksDir(), fileName);
    const buffer = await fs.readFile(targetPath);
    return { buffer, sizeBytes: buffer.length };
  } catch {
    return null;
  }
}

export async function deleteEbookFile(bookId: string): Promise<void> {
  let slug: string;
  try {
    slug = safeBookSlug(bookId);
  } catch {
    return;
  }

  const files = [`${slug}.epub`, `${slug}.pdf`];
  const supabase = getSupabaseAdmin();
  if (supabase) {
    await supabase.storage
      .from(EBOOKS_BUCKET)
      .remove(files)
      .catch(() => undefined);
    return;
  }

  const ebooksDir = getEbooksDir();
  await Promise.all(
    files.map((f) => fs.unlink(path.join(ebooksDir, f)).catch(() => undefined))
  );
}
