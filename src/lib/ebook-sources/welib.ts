import path from "node:path";
import zlib from "node:zlib";
import {
  MAX_EBOOK_BYTES,
  createAbortError,
  isBlockedMetadataHost,
  parseSizeStringToBytes,
  readResponseBytesWithProgress
} from "@/lib/ebook-storage";
import type { EbookFormat, EbookMatch } from "@/types/library";
import { languageLabelSuffix, normalizeToIsoLanguage } from "@/lib/language";

const WELIB_BASE = "https://welib.gl";
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SLOW_DOWNLOAD_TIMEOUT_MS = 20_000;
const CDN_TIMEOUT_MS = 60_000;
const MD5_RETRY_SLEEP_MS = 60_000;
const MAX_COUNTDOWN_SLEEP_SECONDS = 35;

export class WeLibCookieExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WeLibCookieExpiredError";
  }
}

export class WeLibInvalidRefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WeLibInvalidRefError";
  }
}

export class WeLibDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WeLibDownloadError";
  }
}

export class WeLibRateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WeLibRateLimitError";
  }
}

export type WelibSlowDownloadParseResult =
  | { type: "countdown"; waitSeconds: number }
  | { type: "final"; url: string }
  | { type: "redirected_to_md5" };

export type WelibProgressEvent =
  | { stage: "fetching_token" }
  | { stage: "waiting_countdown"; waitSeconds: number }
  | {
      stage: "downloading";
      receivedBytes?: number;
      totalBytes?: number;
      speedBytesPerSec?: number;
    };

export interface ResolvedWelibBuffer {
  buffer: Buffer;
  format: EbookFormat;
  filename: string;
}

// Module-level cookie jar seeded from WELIB_COOKIE and refreshed from Set-Cookie on every response
let cookieJar = new Map<string, string>();
let cookieJarSeed: string | null = null;

function getCookieJar(): Map<string, string> | null {
  const raw = (process.env.WELIB_COOKIE || "").trim();
  if (!raw) {
    cookieJar.clear();
    cookieJarSeed = null;
    return null;
  }
  if (raw !== cookieJarSeed) {
    const next = new Map<string, string>();
    for (const part of raw.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (name) next.set(name, value);
    }
    cookieJar = next;
    cookieJarSeed = raw;
  }
  return cookieJar.size > 0 ? cookieJar : null;
}

function serializeCookieJar(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function updateCookieJarFromResponse(
  jar: Map<string, string>,
  res: Response
): void {
  const headersWithGetSetCookie = res.headers as Headers & {
    getSetCookie?: () => string[];
  };
  let setCookies: string[] = [];
  if (typeof headersWithGetSetCookie.getSetCookie === "function") {
    setCookies = headersWithGetSetCookie.getSetCookie();
  }
  if (setCookies.length === 0) {
    const fallback = res.headers.get("set-cookie");
    if (fallback) setCookies = [fallback];
  }

  for (const raw of setCookies) {
    const firstPair = raw.split(";")[0]?.trim() || "";
    const eq = firstPair.indexOf("=");
    if (eq <= 0) continue;
    const name = firstPair.slice(0, eq).trim();
    const value = firstPair.slice(eq + 1).trim();
    if (name) jar.set(name, value);
  }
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

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([a-f0-9]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function stripTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeAuthorName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.includes(",")) {
    const [last, first] = trimmed.split(",").map((s) => s.trim());
    return first && last ? `${first} ${last}` : trimmed;
  }
  return trimmed;
}

function parseAuthors(raw: string): string[] {
  const parts = raw
    .split(/;+/)
    .map(normalizeAuthorName)
    .filter(Boolean);
  return parts.length > 0 ? parts : ["Unknown Author"];
}

function isCaptchaHtml(html: string): boolean {
  return (
    html.includes("/verify_captcha") ||
    html.includes("hcaptcha.com/1/api.js")
  );
}

export function parseWelibSourceRef(ref: string): string {
  const trimmed = (ref || "").trim();
  const match = /^welib:([a-f0-9]{32})$/i.exec(trimmed);
  if (!match) {
    throw new WeLibInvalidRefError(
      `Invalid WeLib source reference: expected "welib:<32-char md5>".`
    );
  }
  return match[1].toLowerCase();
}

export function parseWelibSearchHtml(html: string): EbookMatch[] {
  if (!html) return [];

  const cards = html.split(/<div[^>]*\bbook-card\b[^>]*>/i).slice(1);
  if (cards.length === 0) return [];

  const matches: EbookMatch[] = [];
  const seenMd5 = new Set<string>();

  for (const card of cards) {
    const md5Match = /href=["']\/md5\/([a-f0-9]{32})["']/i.exec(card);
    if (!md5Match) continue;
    const md5 = md5Match[1].toLowerCase();
    if (seenMd5.has(md5)) continue;

    // Extract format / year / size tokens from the metadata strip
    const metaDivMatch =
      /<div[^>]*overflow-x-auto[^>]*>([\s\S]*?)<\/div>/i.exec(card);
    const spanTexts: string[] = [];
    if (metaDivMatch) {
      const spanRe = /<span[^>]*>([\s\S]*?)<\/span>/gi;
      let sm: RegExpExecArray | null;
      while ((sm = spanRe.exec(metaDivMatch[1])) !== null) {
        const cleaned = stripTags(sm[1]);
        if (cleaned) spanTexts.push(cleaned);
      }
      if (spanTexts.length === 0) {
        const fallbackText = stripTags(metaDivMatch[1]);
        if (fallbackText) spanTexts.push(fallbackText);
      }
    }

    const tokens = spanTexts
      .join(" · ")
      .split("·")
      .map((t) => t.trim())
      .filter(Boolean);

    // Native format is always the first token (e.g. "epub" in "epub · PDF", or "pdf").
    // Skip mobi/azw3/lit/archive cards because /slow_download/<md5>/0/0 returns the native format.
    const nativeFormat = (tokens[0] || "").toLowerCase();
    if (nativeFormat !== "epub" && nativeFormat !== "pdf") continue;
    const format: EbookFormat = nativeFormat;

    const sizeToken = tokens.find((t) =>
      /^\d+(?:\.\d+)?\s*(?:KB|MB|GB|B)$/i.test(t)
    );
    const sizeBytes = parseSizeStringToBytes(sizeToken);
    if (sizeBytes !== null && sizeBytes > MAX_EBOOK_BYTES) {
      continue;
    }
    const yearToken = tokens.find((t) => /^(1\d{3}|20\d{2})$/.test(t));
    const publishedYear = yearToken ? Number(yearToken) : undefined;
    const languageToken = tokens.find(
      (t) =>
        !/^(epub|pdf|mobi|azw3|fb2|djvu)$/i.test(t) &&
        !/^\d+(?:\.\d+)?\s*(?:KB|MB|GB|B)$/i.test(t) &&
        !/^(1\d{3}|20\d{2})$/.test(t) &&
        /^[A-Za-z][A-Za-z /-]{1,30}$/.test(t)
    );
    const language = normalizeToIsoLanguage(languageToken);

    const h2Match = /<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(card);
    const dataTitleMatch = /data-title=["']([^"']+)["']/i.exec(card);
    const title = h2Match
      ? stripTags(h2Match[1])
      : dataTitleMatch
        ? decodeHtmlEntities(dataTitleMatch[1]).trim()
        : "";
    if (!title) continue;

    const authorAnchorMatch =
      /<a[^>]*href=["']\/search\?q=[^"']*["'][^>]*>([\s\S]*?)<\/a>/i.exec(
        card
      );
    const dataAuthorMatch = /data-author=["']([^"']+)["']/i.exec(card);
    const rawAuthor = authorAnchorMatch
      ? stripTags(authorAnchorMatch[1])
      : dataAuthorMatch
        ? decodeHtmlEntities(dataAuthorMatch[1]).trim()
        : "";
    const authors = parseAuthors(rawAuthor);

    const coverMatch =
      /<img[^>]+src=["'](https:\/\/img\.y-cdn-y\.com\/covers\/[^"']+)["']/i.exec(
        card
      );
    const coverUrl = coverMatch
      ? decodeHtmlEntities(coverMatch[1]).trim()
      : undefined;

    seenMd5.add(md5);
    matches.push({
      format,
      source: "welib",
      label: `${
        sizeToken ? `WeLib · ${format} · ${sizeToken}` : `WeLib · ${format}`
      }${languageLabelSuffix(language)}`,
      downloadUrl: `welib:${md5}`,
      title,
      authors,
      ...(publishedYear ? { publishedYear } : {}),
      ...(language ? { language } : {}),
      ...(coverUrl ? { coverUrl } : {})
    });
  }

  return matches;
}

export async function searchWelib(
  query: string,
  timeoutMs = 2500
): Promise<EbookMatch[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const jar = getCookieJar();
  if (!jar) return [];

  try {
    const res = await fetchWithTimeout(
      `${WELIB_BASE}/search?q=${encodeURIComponent(trimmed)}`,
      {
        method: "GET",
        redirect: "manual",
        headers: {
          Cookie: serializeCookieJar(jar),
          "User-Agent": BROWSER_UA,
          Accept: "text/html,application/xhtml+xml"
        }
      },
      timeoutMs
    );

    updateCookieJarFromResponse(jar, res);

    if (res.status >= 300 && res.status < 400) {
      return [];
    }
    if (!res.ok) return [];

    const html = await res.text();
    if (isCaptchaHtml(html)) return [];

    const parsed = parseWelibSearchHtml(html);
    // Prefer epub cards ahead of pdf cards and cap at 10
    const epubs = parsed.filter((m) => m.format === "epub");
    const pdfs = parsed.filter((m) => m.format === "pdf");
    return [...epubs, ...pdfs].slice(0, 10);
  } catch {
    return [];
  }
}

export function parseWelibDownloadToken(html: string): string | null {
  if (!html) return null;
  const match = /document\.cookie\s*=\s*["']download_token=([^;"'\s]+)/i.exec(
    html
  );
  const token = match?.[1]?.trim();
  return token ? token : null;
}

/**
 * Decodes public Flask `_flashes` alerts from a `session` cookie payload
 * (leading `.` indicates zlib-compressed base64url JSON). Returns clean
 * plain-text alert messages, or [] if absent or unreadable.
 */
export function parseFlaskSessionFlashes(
  sessionCookieValue: string | undefined
): string[] {
  if (!sessionCookieValue) return [];
  try {
    const compressed = sessionCookieValue.startsWith(".");
    const payloadPart = (
      compressed ? sessionCookieValue.slice(1) : sessionCookieValue
    ).split(".")[0];
    if (!payloadPart) return [];
    const buf = Buffer.from(payloadPart, "base64url");
    const jsonText = compressed
      ? zlib.inflateSync(buf).toString("utf8")
      : buf.toString("utf8");
    const parsed = JSON.parse(jsonText) as { _flashes?: unknown };
    if (!Array.isArray(parsed._flashes)) return [];

    const messages: string[] = [];
    for (const entry of parsed._flashes) {
      let tuple: unknown[] | null = null;
      if (Array.isArray(entry)) {
        tuple = entry;
      } else if (entry && typeof entry === "object") {
        const tagged = (entry as Record<string, unknown>)[" t"];
        if (Array.isArray(tagged)) tuple = tagged;
      }
      if (!tuple) continue;
      const rawMsg =
        typeof tuple[1] === "string"
          ? tuple[1]
          : typeof tuple[0] === "string"
            ? tuple[0]
            : "";
      const clean = stripTags(rawMsg).replace(/^[^\p{L}\p{N}]+/u, "").trim();
      if (clean) messages.push(clean);
    }
    return messages;
  } catch {
    return [];
  }
}

export function parseWelibSlowDownloadPage(
  html: string
): WelibSlowDownloadParseResult {
  const linkMatch =
    /href=["'](https:\/\/y-cdn-y\.com\/hs7\/[^"']+)["']/i.exec(html);
  if (linkMatch?.[1]) {
    return {
      type: "final",
      url: decodeHtmlEntities(linkMatch[1])
    };
  }

  if (html.includes("js-partner-countdown")) {
    const spanMatch =
      /class=["'][^"']*js-partner-countdown[^"']*["'][^>]*>\s*(\d+)\s*</i.exec(
        html
      );
    const scriptMatch = /const\s+waitSeconds\s*=\s*(\d+)/i.exec(html);
    const rawSeconds = Number(spanMatch?.[1] || scriptMatch?.[1] || "30");
    const waitSeconds =
      Number.isFinite(rawSeconds) && rawSeconds > 0 ? rawSeconds : 30;
    return { type: "countdown", waitSeconds };
  }

  return { type: "redirected_to_md5" };
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function sleepWithSignal(
  sleepFn: (ms: number) => Promise<void>,
  ms: number,
  signal?: AbortSignal
): Promise<void> {
  if (!signal) {
    await sleepFn(ms);
    return;
  }
  if (signal.aborted) {
    throw createAbortError(signal);
  }
  if (sleepFn === defaultSleep) {
    await defaultSleep(ms, signal);
    return;
  }
  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      sleepFn(ms),
      new Promise<never>((_, reject) => {
        onAbort = () => reject(createAbortError(signal));
        signal.addEventListener("abort", onAbort, { once: true });
      })
    ]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

function normalizeMd5Input(md5OrRef: string): string {
  const trimmed = (md5OrRef || "").trim();
  if (/^welib:/i.test(trimmed)) {
    return parseWelibSourceRef(trimmed);
  }
  if (/^[a-f0-9]{32}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  throw new WeLibInvalidRefError(
    `Invalid WeLib MD5 or reference: expected 32-char hex MD5 or "welib:<md5>".`
  );
}

function inferFormat(finalUrl: string, buffer: Buffer): EbookFormat {
  try {
    const lowerPath = new URL(finalUrl).pathname.toLowerCase();
    if (lowerPath.endsWith(".epub")) return "epub";
    if (lowerPath.endsWith(".pdf")) return "pdf";
  } catch {
    // fall through to magic bytes
  }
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

function inferFilename(
  finalUrl: string,
  md5: string,
  format: EbookFormat
): string {
  try {
    const base = path.posix.basename(new URL(finalUrl).pathname);
    if (base && base.includes(".")) {
      return decodeURIComponent(base);
    }
  } catch {
    // fall through
  }
  return `welib-${md5}.${format}`;
}

async function refreshWelibDownloadToken(
  md5: string,
  jar: Map<string, string>,
  onProgress?: (event: WelibProgressEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  onProgress?.({ stage: "fetching_token" });
  const md5Url = `${WELIB_BASE}/md5/${md5}`;
  const res = await fetchWithTimeout(
    md5Url,
    {
      method: "GET",
      redirect: "manual",
      signal,
      headers: {
        Cookie: serializeCookieJar(jar),
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      }
    },
    SLOW_DOWNLOAD_TIMEOUT_MS
  );

  updateCookieJarFromResponse(jar, res);

  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get("location") || "";
    if (loc.includes("/verify_captcha")) {
      throw new WeLibCookieExpiredError(
        "WeLib session cookie expired (captcha required). Solve hCaptcha on welib.gl and re-export WELIB_COOKIE in .env.local."
      );
    }
    throw new WeLibDownloadError(
      `Unexpected WeLib redirect on detail page (${loc || "missing location"}).`
    );
  }

  if (!res.ok) {
    throw new WeLibDownloadError(
      `WeLib detail page request failed (HTTP ${res.status}).`
    );
  }

  const html = await res.text();
  if (isCaptchaHtml(html)) {
    throw new WeLibCookieExpiredError(
      "WeLib session cookie expired (captcha required). Solve hCaptcha on welib.gl and re-export WELIB_COOKIE in .env.local."
    );
  }

  const token = parseWelibDownloadToken(html);
  if (token) {
    jar.set("download_token", token);
  }
}

export async function resolveWelibBuffer(
  md5OrRef: string,
  opts: {
    sleepFn?: (ms: number) => Promise<void>;
    progressIntervalMs?: number;
    onProgress?: (event: WelibProgressEvent) => void;
    signal?: AbortSignal;
  } = {}
): Promise<ResolvedWelibBuffer> {
  if (opts.signal?.aborted) {
    throw createAbortError(opts.signal);
  }
  const md5 = normalizeMd5Input(md5OrRef);
  const sharedJar = getCookieJar();
  if (!sharedJar) {
    throw new WeLibCookieExpiredError(
      "WeLib cookie is not configured. Log in to welib.gl, solve hCaptcha, and re-export WELIB_COOKIE in .env.local."
    );
  }
  // Isolate download_token per concurrent download so parallel WeLib jobs never overwrite each other's token
  const jar = new Map(sharedJar);

  const sleep = opts.sleepFn ?? defaultSleep;
  const md5Url = `${WELIB_BASE}/md5/${md5}`;
  const slowUrl = `${WELIB_BASE}/slow_download/${md5}/0/0`;
  let finalUrl = "";

  // Fetch /md5/<md5> first so inline JS download_token and Flask session are fresh
  await refreshWelibDownloadToken(md5, jar, opts.onProgress, opts.signal);
  const refreshedSession = jar.get("session");
  if (refreshedSession) sharedJar.set("session", refreshedSession);

  // Happy path = 2 GETs (countdown -> final). 3rd consecutive non-final = failure.
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchWithTimeout(
      slowUrl,
      {
        method: "GET",
        redirect: "manual",
        signal: opts.signal,
        headers: {
          Cookie: serializeCookieJar(jar),
          "User-Agent": BROWSER_UA,
          Referer: md5Url,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
        }
      },
      SLOW_DOWNLOAD_TIMEOUT_MS
    );

    updateCookieJarFromResponse(jar, res);

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location") || "";
      if (loc.includes("/verify_captcha")) {
        throw new WeLibCookieExpiredError(
          "WeLib session cookie expired (captcha required). Solve hCaptcha on welib.gl and re-export WELIB_COOKIE in .env.local."
        );
      }
      if (loc.includes("/md5/")) {
        const flashes = parseFlaskSessionFlashes(jar.get("session"));
        const rateLimitFlash = flashes.find((m) =>
          /per hour|limit|quota|wait until|too many/i.test(m)
        );
        if (rateLimitFlash) {
          throw new WeLibRateLimitError(`WeLib rate limit: ${rateLimitFlash}`);
        }
        if (flashes.length > 0) {
          throw new WeLibDownloadError(`WeLib rejected download: ${flashes[0]}`);
        }
        if (attempt < 2) {
          await sleepWithSignal(sleep, MD5_RETRY_SLEEP_MS, opts.signal);
          await refreshWelibDownloadToken(md5, jar, opts.onProgress, opts.signal);
          continue;
        }
        throw new WeLibDownloadError(
          "WeLib download window unavailable after retries."
        );
      }
      throw new WeLibDownloadError(
        `Unexpected WeLib redirect during download (${loc || "missing location"}).`
      );
    }

    if (!res.ok) {
      throw new WeLibDownloadError(
        `WeLib slow_download request failed (HTTP ${res.status}).`
      );
    }

    const html = await res.text();
    if (isCaptchaHtml(html)) {
      throw new WeLibCookieExpiredError(
        "WeLib session cookie expired (captcha required). Solve hCaptcha on welib.gl and re-export WELIB_COOKIE in .env.local."
      );
    }

    const parsed = parseWelibSlowDownloadPage(html);
    if (parsed.type === "final") {
      finalUrl = parsed.url;
      break;
    }

    if (parsed.type === "countdown") {
      if (attempt < 2) {
        const waitSec = Math.min(
          parsed.waitSeconds + 2,
          MAX_COUNTDOWN_SLEEP_SECONDS
        );
        opts.onProgress?.({ stage: "waiting_countdown", waitSeconds: waitSec });
        await sleepWithSignal(sleep, waitSec * 1000, opts.signal);
        continue;
      }
      throw new WeLibDownloadError(
        "WeLib countdown did not yield a download link after retries."
      );
    }

    // redirected_to_md5 body
    if (attempt < 2) {
      await sleepWithSignal(sleep, MD5_RETRY_SLEEP_MS, opts.signal);
      await refreshWelibDownloadToken(md5, jar, opts.onProgress, opts.signal);
      continue;
    }
    throw new WeLibDownloadError(
      "WeLib download window unavailable after retries."
    );
  }

  if (!finalUrl) {
    throw new WeLibDownloadError(
      "WeLib did not return a download link after retries."
    );
  }

  let parsedFinal: URL;
  try {
    parsedFinal = new URL(finalUrl);
  } catch {
    throw new WeLibDownloadError("WeLib returned an invalid CDN URL.");
  }
  if (
    parsedFinal.protocol !== "https:" ||
    isBlockedMetadataHost(parsedFinal.hostname)
  ) {
    throw new WeLibDownloadError("WeLib returned a disallowed CDN URL.");
  }

  // GET 2: Plain GET on y-cdn-y.com with NO cookies
  opts.onProgress?.({ stage: "downloading" });
  const fileRes = await fetchWithTimeout(
    parsedFinal.toString(),
    { method: "GET", signal: opts.signal },
    CDN_TIMEOUT_MS
  );
  if (!fileRes.ok) {
    throw new WeLibDownloadError(
      `WeLib CDN download failed (HTTP ${fileRes.status}).`
    );
  }

  const buffer = await readResponseBytesWithProgress(fileRes, {
    maxBytes: MAX_EBOOK_BYTES,
    progressIntervalMs: opts.progressIntervalMs,
    signal: opts.signal,
    onProgress: opts.onProgress
      ? (ev) =>
          opts.onProgress?.({
            stage: "downloading",
            receivedBytes: ev.receivedBytes,
            ...(ev.totalBytes !== undefined ? { totalBytes: ev.totalBytes } : {}),
            speedBytesPerSec: ev.speedBytesPerSec
          })
      : undefined
  });
  const format = inferFormat(finalUrl, buffer);
  const filename = inferFilename(finalUrl, md5, format);

  return { buffer, format, filename };
}
