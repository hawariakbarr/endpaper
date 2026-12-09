import type { EbookFormat, EbookMatch } from "@/types/library";
import {
  MAX_EBOOK_BYTES,
  REMOTE_EBOOK_SIZE_ERROR,
  createAbortError,
  isAbortError,
  isAllowedEbookHost,
  isBlockedMetadataHost,
  parseSizeStringToBytes,
  readResponseBytesWithProgress,
  validateEbookMagicBytes
} from "@/lib/ebook-storage";
import { languageLabelSuffix, normalizeToIsoLanguage } from "@/lib/language";

// OceanofPDF robots.txt declares Cloudflare content signals
// (`search=yes, ai-train=no, use=reference`) with `User-agent: *` -> `Allow: /`
// and named AI crawlers disallowed; a plain browser User-Agent falls under `*`.
const OCEANOFPDF_ORIGIN = "https://oceanofpdf.com";
export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_REDIRECT_HOPS = 5;
const MAX_SEARCH_PAGES = 3;
const DEFAULT_SEARCH_LIMIT = 10;
const DEFAULT_MIN_HOST_INTERVAL_MS = 300;
const DEFAULT_SEARCH_TIMEOUT_MS = 10_000;
const DEFAULT_PAGE_TIMEOUT_MS = 15_000;
const DEFAULT_CDN_TIMEOUT_MS = 60_000;
const DEFAULT_STALL_TIMEOUT_MS = 25_000;
const DEFAULT_BODY_TIMEOUT_MS = 120_000;
const DEFAULT_PROGRESS_INTERVAL_MS = 200;

const BOOK_PAGE_PATH_RE = /^\/authors\/[^/]+\/[^/]+-download\/?$/i;
const INTERSTITIAL_HOST_RE = /^degital\d+\.com$/i;

export class OceanOfPdfInvalidRefError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OceanOfPdfInvalidRefError";
  }
}

export class OceanOfPdfDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OceanOfPdfDownloadError";
  }
}

export class OceanOfPdfNoInterstitialError extends OceanOfPdfDownloadError {
  constructor(message: string) {
    super(message);
    this.name = "OceanOfPdfNoInterstitialError";
  }
}

export class OceanOfPdfNoDownloadUrlError extends OceanOfPdfDownloadError {
  constructor(message: string) {
    super(message);
    this.name = "OceanOfPdfNoDownloadUrlError";
  }
}

export class OceanOfPdfMagicBytesError extends OceanOfPdfDownloadError {
  constructor(message: string) {
    super(message);
    this.name = "OceanOfPdfMagicBytesError";
  }
}

export class OceanOfPdfSizeExceededError extends OceanOfPdfDownloadError {
  constructor(message: string) {
    super(message);
    this.name = "OceanOfPdfSizeExceededError";
  }
}

export type OceanOfPdfProgressEvent =
  | { stage: "fetching_token" }
  | { stage: "waiting_countdown" }
  | {
      stage: "downloading";
      receivedBytes?: number;
      totalBytes?: number;
      speedBytesPerSec?: number;
    }
  | { stage: "saving" };

export interface SearchOceanOfPdfOptions {
  signal?: AbortSignal;
  limit?: number;
  minHostIntervalMs?: number;
  onMatch?: (match: EbookMatch) => void;
}

export interface ResolveOceanOfPdfOptions {
  stallTimeoutMs?: number;
  bodyTimeoutMs?: number;
  progressIntervalMs?: number;
  onProgress?: (event: OceanOfPdfProgressEvent) => void;
  signal?: AbortSignal;
  minHostIntervalMs?: number;
}

export interface ResolvedOceanOfPdfBuffer {
  buffer: Buffer;
  format: EbookFormat;
  filename: string;
}

let requestQueueTail: Promise<void> = Promise.resolve();
const lastHostHitAt = new Map<string, number>();

export function resetOceanOfPdfRateLimiterForTests(): void {
  lastHostHitAt.clear();
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) throw createAbortError(signal);
  await new Promise<void>((resolve, reject) => {
    let onAbort: (() => void) | undefined;
    const timer = setTimeout(() => {
      if (onAbort && signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal) {
      onAbort = () => {
        clearTimeout(timer);
        reject(createAbortError(signal));
      };
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

async function waitForQueueTurn(
  prev: Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) throw createAbortError(signal);
  if (!signal) {
    await prev;
    return;
  }
  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      prev,
      new Promise<never>((_, reject) => {
        onAbort = () => reject(createAbortError(signal));
        signal.addEventListener("abort", onAbort, { once: true });
      })
    ]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

function releaseTurnAfterPredecessor(
  predecessor: Promise<void>,
  release: () => void
): void {
  void predecessor.then(release, release);
}

async function runRateLimited<T>(
  host: string,
  minHostIntervalMs: number,
  signal: AbortSignal | undefined,
  task: () => Promise<T>
): Promise<T> {
  if (signal?.aborted) {
    throw createAbortError(signal);
  }
  const prev = requestQueueTail;
  let release!: () => void;
  requestQueueTail = new Promise<void>((resolve) => {
    release = resolve;
  });

  const normalizedHost = host.toLowerCase();
  let acquired = false;
  try {
    await waitForQueueTurn(prev, signal);
    acquired = true;

    const interval = Math.max(0, minHostIntervalMs);
    if (interval > 0) {
      const prevAt = lastHostHitAt.get(normalizedHost);
      if (prevAt !== undefined) {
        const waitMs = interval - (Date.now() - prevAt);
        if (waitMs > 0) {
          await sleepWithAbort(waitMs, signal);
        }
      }
    }
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    lastHostHitAt.set(normalizedHost, Date.now());
    return await task();
  } finally {
    if (acquired) {
      lastHostHitAt.set(normalizedHost, Date.now());
      release();
    } else {
      releaseTurnAfterPredecessor(prev, release);
    }
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit & { timeoutMs: number }
): Promise<Response> {
  const { timeoutMs, signal: outerSignal, ...rest } = init;
  if (outerSignal?.aborted) {
    throw createAbortError(outerSignal);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const combinedSignal = outerSignal
    ? AbortSignal.any([controller.signal, outerSignal])
    : controller.signal;
  try {
    return await fetch(url, { ...rest, signal: combinedSignal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  init: {
    timeoutMs: number;
    headers?: Record<string, string>;
    signal?: AbortSignal;
    minHostIntervalMs: number;
  }
): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      throw new OceanOfPdfDownloadError(
        `OceanofPDF request used an invalid URL: ${currentUrl}`
      );
    }
    if (parsed.protocol !== "https:") {
      throw new OceanOfPdfDownloadError(
        `OceanofPDF redirect used unsupported protocol: ${parsed.protocol}`
      );
    }
    if (isBlockedMetadataHost(parsed.hostname)) {
      throw new OceanOfPdfDownloadError(
        `OceanofPDF host blocked: ${parsed.hostname}.`
      );
    }
    if (!isAllowedEbookHost(parsed.hostname)) {
      throw new OceanOfPdfDownloadError(
        `OceanofPDF host not allowlisted: ${parsed.hostname}.`
      );
    }

    let res: Response;
    try {
      res = await runRateLimited(
        parsed.hostname,
        init.minHostIntervalMs,
        init.signal,
        () =>
          fetchWithTimeout(currentUrl, {
            timeoutMs: init.timeoutMs,
            headers: init.headers,
            signal: init.signal,
            redirect: "manual"
          })
      );
    } catch (err) {
      if (init.signal?.aborted) throw createAbortError(init.signal);
      if (isAbortError(err)) {
        throw new OceanOfPdfDownloadError("OceanofPDF request timed out.");
      }
      if (err instanceof OceanOfPdfDownloadError) throw err;
      throw new OceanOfPdfDownloadError(
        `OceanofPDF request failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel().catch(() => undefined);
      if (!location) {
        throw new OceanOfPdfDownloadError(
          `OceanofPDF redirect (HTTP ${res.status}) missing Location header.`
        );
      }
      if (hop === MAX_REDIRECT_HOPS) {
        throw new OceanOfPdfDownloadError(
          "OceanofPDF download exceeded maximum redirect hops."
        );
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return res;
  }

  throw new OceanOfPdfDownloadError(
    "OceanofPDF download exceeded maximum redirect hops."
  );
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&ndash;/gi, "-")
    .replace(/&mdash;/gi, "-")
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = Number(dec);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : "";
    });
}

function stripTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function htmlToLines(html: string): string {
  const withoutScripts = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, "\n")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "\n");
  const withBreaks = withoutScripts
    .replace(/<\/(?:p|div|li|tr|h[1-6]|dd|dt|section|article)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(withBreaks)
    .replace(/[ \t\r]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function isCloudflareChallengeHtml(html: string): boolean {
  return (
    /<title[^>]*>\s*Just a moment\.{0,3}\s*<\/title>/i.test(html) ||
    /challenges\.cloudflare\.com/i.test(html)
  );
}

function isCloudflareChallengeResponse(res: Response): boolean {
  return res.headers.get("cf-mitigated")?.toLowerCase() === "challenge";
}

function humanizeSlug(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function extractBookSlug(bookPageUrl: string): string {
  try {
    const parsed = new URL(bookPageUrl);
    const parts = parsed.pathname.split("/").filter(Boolean);
    const last = parts[parts.length - 1] || "oceanofpdf-book";
    return last.replace(/-download$/i, "") || "oceanofpdf-book";
  } catch {
    return "oceanofpdf-book";
  }
}

function extractAuthorSlug(bookPageUrl: string): string | undefined {
  try {
    const parsed = new URL(bookPageUrl);
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts[0]?.toLowerCase() === "authors" && parts[1]) {
      return decodeURIComponent(parts[1]);
    }
  } catch {
  }
  return undefined;
}

function cleanBookTitleFromH1(rawH1: string): string {
  let title = stripTags(rawH1);
  title = title.replace(/^(?:\[\s*(?:pdf|epub)\s*\]\s*)+/i, "");
  title = title.replace(/\s+(?:free\s+)?download\s*$/i, "");
  return title.replace(/\s+/g, " ").trim();
}

function sanitizeBaseFileName(raw: string): string {
  const trimmed = raw.trim().replace(/^["']|["']$/g, "");
  const parts = trimmed.split(/[\\/]/);
  return (parts[parts.length - 1] || "").trim();
}

function extractDeclaredFilenames(
  html: string,
  plainText: string
): { epub?: string; pdf?: string } {
  const result: { epub?: string; pdf?: string } = {};

  const recordFilename = (raw: string) => {
    const base = sanitizeBaseFileName(raw);
    if (!base) return;
    if (/\.epub$/i.test(base) && !result.epub) {
      result.epub = base;
    } else if (/\.pdf$/i.test(base) && !result.pdf) {
      result.pdf = base;
    }
  };

  const inputRe = /<input\b[^>]*>/gi;
  let inputMatch: RegExpExecArray | null;
  while ((inputMatch = inputRe.exec(html)) !== null) {
    const tag = inputMatch[0];
    const valueMatch = /\bvalue=["']([^"']+\.(?:epub|pdf))["']/i.exec(tag);
    if (valueMatch) {
      recordFilename(decodeHtmlEntities(valueMatch[1]));
    }
  }

  const lines = plainText.split("\n");
  for (const line of lines) {
    const fnLine = /File\s*Names?\s*[:#-]?\s*(.+)$/i.exec(line);
    if (!fnLine) continue;
    const rawValue = fnLine[1].trim();
    const fileTokenRe = /([^;|]+?\.(?:epub|pdf))(?=\s*(?:[,;|]|$))/gi;
    let fileMatch: RegExpExecArray | null;
    while ((fileMatch = fileTokenRe.exec(rawValue)) !== null) {
      const cleaned = fileMatch[1].replace(/^[\s,;|]+/, "").trim();
      if (cleaned) recordFilename(cleaned);
    }
  }

  if (!result.epub || !result.pdf) {
    const tokenRe = /\b([A-Za-z0-9][A-Za-z0-9._()-]*\.(?:epub|pdf))\b/gi;
    let tokenMatch: RegExpExecArray | null;
    while ((tokenMatch = tokenRe.exec(plainText)) !== null) {
      recordFilename(tokenMatch[1]);
    }
  }

  return result;
}

function extractDeclaredSizes(
  plainText: string,
  hasEpub: boolean,
  hasPdf: boolean
): { epubToken?: string; pdfToken?: string } {
  const result: { epubToken?: string; pdfToken?: string } = {};
  const sizeUnitPattern =
    "([0-9]+(?:[.,][0-9]+)?\\s*(?:GB|GiB|MB|MiB|KB|KiB|B))\\b";

  const epubSpecific = new RegExp(
    `\\bEPUB\\s+(?:File\\s+)?Size\\s*[:#-]?\\s*${sizeUnitPattern}`,
    "i"
  ).exec(plainText);
  if (epubSpecific) result.epubToken = epubSpecific[1].trim();

  const pdfSpecific = new RegExp(
    `\\bPDF\\s+(?:File\\s+)?Size\\s*[:#-]?\\s*${sizeUnitPattern}`,
    "i"
  ).exec(plainText);
  if (pdfSpecific) result.pdfToken = pdfSpecific[1].trim();

  const combinedMatch =
    /\b(PDF|EPUB)\s*\/\s*(PDF|EPUB)\s+(?:File\s+)?Size\s*[:#-]?\s*([^\n]+)/i.exec(
      plainText
    );
  if (combinedMatch) {
    const firstFmt = combinedMatch[1].toLowerCase();
    const secondFmt = combinedMatch[2].toLowerCase();
    const tokens = Array.from(
      combinedMatch[3].matchAll(new RegExp(sizeUnitPattern, "gi")),
      (m) => m[1].trim()
    );
    if (tokens.length >= 2) {
      if (firstFmt === "pdf" && !result.pdfToken) result.pdfToken = tokens[0];
      if (firstFmt === "epub" && !result.epubToken) result.epubToken = tokens[0];
      if (secondFmt === "pdf" && !result.pdfToken) result.pdfToken = tokens[1];
      if (secondFmt === "epub" && !result.epubToken) result.epubToken = tokens[1];
    } else if (tokens.length === 1) {
      if (hasEpub && !result.epubToken) result.epubToken = tokens[0];
      if (hasPdf && !result.pdfToken) result.pdfToken = tokens[0];
    }
  }

  if (!result.epubToken) {
    const m = new RegExp(
      `\\.epub\\s*[\\(\\[]\\s*${sizeUnitPattern}\\s*[\\)\\]]`,
      "i"
    ).exec(plainText);
    if (m) result.epubToken = m[1].trim();
  }
  if (!result.pdfToken) {
    const m = new RegExp(
      `\\.pdf\\s*[\\(\\[]\\s*${sizeUnitPattern}\\s*[\\)\\]]`,
      "i"
    ).exec(plainText);
    if (m) result.pdfToken = m[1].trim();
  }

  if ((hasEpub && !result.epubToken) || (hasPdf && !result.pdfToken)) {
    const generic = new RegExp(
      `\\bFile\\s+Size\\s*[:#-]?\\s*${sizeUnitPattern}`,
      "i"
    ).exec(plainText);
    if (generic) {
      const token = generic[1].trim();
      if (hasEpub && !result.epubToken) result.epubToken = token;
      if (hasPdf && !result.pdfToken) result.pdfToken = token;
    }
  }

  return result;
}

function extractAuthors(
  html: string,
  plainText: string,
  bookPageUrl: string
): string[] {
  const metaMatch =
    /(?:^|\n)\s*Authors?(?:\s+Name)?\s*[:#-]\s*([^\n]{2,120})/i.exec(plainText);
  if (metaMatch) {
    const cleaned = metaMatch[1].trim();
    if (cleaned) {
      const split = cleaned
        .split(/\s*(?:;|,(?=\s+[A-Z]))\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (split.length > 0) return split.slice(0, 3);
    }
  }

  const authorLinkRe =
    /<a\b[^>]*href=["'](?:https?:\/\/(?:www\.)?oceanofpdf\.com)?\/authors\/([^/"']+)\/?["'][^>]*>([\s\S]*?)<\/a>/gi;
  let linkMatch: RegExpExecArray | null;
  const fromLinks: string[] = [];
  while ((linkMatch = authorLinkRe.exec(html)) !== null) {
    const name = stripTags(linkMatch[2]);
    if (name && !fromLinks.includes(name)) {
      fromLinks.push(name);
    }
  }
  if (fromLinks.length > 0) return fromLinks.slice(0, 3);

  const slug = extractAuthorSlug(bookPageUrl);
  if (slug) {
    const humanized = humanizeSlug(slug);
    if (humanized) return [humanized];
  }

  return [];
}

function extractSynopsis(html: string): string | undefined {
  const withoutScripts = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "");
  const scopeMatch =
    /<div\b[^>]*class=["'][^"']*entry-content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(
      withoutScripts
    );
  const scope = scopeMatch ? scopeMatch[1] : withoutScripts;
  const pRe = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let pMatch: RegExpExecArray | null;
  const paragraphs: string[] = [];
  while ((pMatch = pRe.exec(scope)) !== null) {
    const text = stripTags(pMatch[1]);
    if (text.length < 40) continue;
    if (
      /^(?:Full Book Name|Author(?: Name)?|Book Genre|ISBN|Edition Language|Date of Publication|PDF|EPUB|File Name|File Size|Click (?:on|the) below|Download\b)/i.test(
        text
      )
    ) {
      continue;
    }
    paragraphs.push(text);
    if (paragraphs.length >= 2) break;
  }
  if (paragraphs.length === 0) return undefined;
  return paragraphs.join(" ").slice(0, 1200);
}

function extractOptionalMetadata(
  html: string,
  plainText: string
): {
  synopsis?: string;
  publishedYear?: number;
  isbn?: string;
  coverUrl?: string;
  language?: string;
} {
  const synopsis = extractSynopsis(html);

  const yearMatch =
    /(?:Date of Publication|Publication Date|Published|Release Date|Year)\s*[:#-]?\s*[^\n]*?\b(1\d{3}|20\d{2})\b/i.exec(
      plainText
    );
  const publishedYear = yearMatch ? Number(yearMatch[1]) : undefined;

  const isbnMatch =
    /\bISBN(?:-?(?:10|13))?\s*[:#-]?\s*([0-9Xx][0-9Xx\s-]{8,18}[0-9Xx])\b/i.exec(
      plainText
    );
  const isbnDigits = isbnMatch
    ? isbnMatch[1].replace(/[^0-9Xx]/g, "")
    : undefined;
  const isbn =
    isbnDigits && (isbnDigits.length === 10 || isbnDigits.length === 13)
      ? isbnDigits.toUpperCase()
      : undefined;

  const coverMatch =
    /<img\b[^>]*\b(?:src|data-src|data-lazy-src)=["'](https:\/\/media\.oceanofpdf\.com\/[^"']+)["']/i.exec(
      html
    );
  let coverUrl: string | undefined;
  if (coverMatch) {
    try {
      const candidate = new URL(decodeHtmlEntities(coverMatch[1]));
      if (
        candidate.protocol === "https:" &&
        candidate.hostname.toLowerCase() === "media.oceanofpdf.com"
      ) {
        coverUrl = candidate.toString();
      }
    } catch {
    }
  }

  const langMatch =
    /(?:Edition\s+)?Language\s*[:#-]?\s*([A-Za-z][A-Za-z/\s-]{1,24})/i.exec(
      plainText
    );
  let language: string | undefined;
  if (langMatch) {
    const rawLang = langMatch[1].trim();
    language =
      normalizeToIsoLanguage(rawLang) ||
      normalizeToIsoLanguage(rawLang.split(/[\s,/]+/)[0]);
  }

  return {
    ...(synopsis ? { synopsis } : {}),
    ...(publishedYear ? { publishedYear } : {}),
    ...(isbn ? { isbn } : {}),
    ...(coverUrl ? { coverUrl } : {}),
    ...(language ? { language } : {})
  };
}

interface ParsedBookPage {
  title: string;
  authors: string[];
  filenames: { epub?: string; pdf?: string };
  sizeTokens: { epubToken?: string; pdfToken?: string };
  sizeBytes: { epub?: number | null; pdf?: number | null };
  synopsis?: string;
  publishedYear?: number;
  isbn?: string;
  coverUrl?: string;
  language?: string;
}

function parseOceanOfPdfBookPage(
  html: string,
  bookPageUrl: string
): ParsedBookPage | null {
  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  if (!h1Match) return null;
  const title = cleanBookTitleFromH1(h1Match[1]);
  if (!title) return null;

  const plainText = htmlToLines(html);
  const authors = extractAuthors(html, plainText, bookPageUrl);
  const filenames = extractDeclaredFilenames(html, plainText);
  const sizeTokens = extractDeclaredSizes(
    plainText,
    Boolean(filenames.epub),
    Boolean(filenames.pdf)
  );
  const sizeBytes = {
    epub: sizeTokens.epubToken
      ? parseSizeStringToBytes(sizeTokens.epubToken)
      : null,
    pdf: sizeTokens.pdfToken
      ? parseSizeStringToBytes(sizeTokens.pdfToken)
      : null
  };
  const optional = extractOptionalMetadata(html, plainText);

  return {
    title,
    authors,
    filenames,
    sizeTokens,
    sizeBytes,
    ...optional
  };
}

function buildMatchesFromBookPage(
  parsed: ParsedBookPage,
  normalizedBookUrl: string
): EbookMatch[] {
  const matches: EbookMatch[] = [];
  const formats: EbookFormat[] = ["epub", "pdf"];

  for (const format of formats) {
    const declaredFile = parsed.filenames[format];
    if (!declaredFile) continue;

    const declaredBytes = parsed.sizeBytes[format] ?? null;
    if (declaredBytes !== null && declaredBytes > MAX_EBOOK_BYTES) {
      continue;
    }

    const sizeToken =
      format === "epub" ? parsed.sizeTokens.epubToken : parsed.sizeTokens.pdfToken;
    const label = `OceanofPDF (${format.toUpperCase()})${
      sizeToken ? ` · ${sizeToken}` : ""
    }${languageLabelSuffix(parsed.language)}`;

    matches.push({
      format,
      source: "oceanofpdf",
      label,
      downloadUrl: normalizedBookUrl,
      title: parsed.title,
      ...(parsed.authors.length > 0 ? { authors: parsed.authors } : {}),
      ...(parsed.synopsis ? { synopsis: parsed.synopsis } : {}),
      ...(parsed.publishedYear ? { publishedYear: parsed.publishedYear } : {}),
      ...(parsed.isbn ? { isbn: parsed.isbn } : {}),
      ...(parsed.coverUrl ? { coverUrl: parsed.coverUrl } : {}),
      ...(parsed.language ? { language: parsed.language } : {})
    });
  }

  return matches;
}

function extractSearchBookUrls(html: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const hrefRe = /\bhref=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(html)) !== null) {
    const rawHref = decodeHtmlEntities(match[1].trim());
    if (!rawHref) continue;
    let resolved: string;
    try {
      resolved = new URL(rawHref, `${OCEANOFPDF_ORIGIN}/`).toString();
    } catch {
      continue;
    }
    try {
      const normalized = parseOceanOfPdfBookUrl(resolved);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        urls.push(normalized);
      }
    } catch {
    }
  }
  return urls;
}

function hasNextSearchPage(html: string, currentPage: number): boolean {
  const nextPage = currentPage + 1;
  const hrefRe = /\bhref=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(html)) !== null) {
    const rawHref = decodeHtmlEntities(match[1].trim());
    if (!rawHref) continue;
    try {
      const resolved = new URL(rawHref, `${OCEANOFPDF_ORIGIN}/`);
      const host = resolved.hostname.toLowerCase();
      if (host !== "oceanofpdf.com" && host !== "www.oceanofpdf.com") {
        continue;
      }
      if (new RegExp(`^/page/${nextPage}/?$`, "i").test(resolved.pathname)) {
        return true;
      }
    } catch {
      continue;
    }
  }
  return false;
}

function isValidInterstitialUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:") return null;
    if (isBlockedMetadataHost(host)) return null;
    if (!INTERSTITIAL_HOST_RE.test(host) || !isAllowedEbookHost(host)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractInterstitialUrl(
  html: string,
  format: EbookFormat
): string | null {
  const candidates: Array<{ url: string; score: number }> = [];
  const seen = new Set<string>();
  const otherFormat: EbookFormat = format === "epub" ? "pdf" : "epub";
  const targetRe = new RegExp(`\\b${format}\\b`, "i");
  const otherRe = new RegExp(`\\b${otherFormat}\\b`, "i");

  const scoreLink = (
    url: string,
    ownContext: string,
    surroundingContext: string
  ): number => {
    const own = `${url} ${ownContext}`;
    const ownHasTarget =
      targetRe.test(own) || own.toLowerCase().includes(`.${format}`);
    const ownHasOther =
      otherRe.test(own) || own.toLowerCase().includes(`.${otherFormat}`);
    if (ownHasTarget && !ownHasOther) return 4;
    if (ownHasTarget) return 2;
    if (ownHasOther) return -2;

    const nearHasTarget =
      targetRe.test(surroundingContext) ||
      surroundingContext.toLowerCase().includes(`.${format}`);
    const nearHasOther =
      otherRe.test(surroundingContext) ||
      surroundingContext.toLowerCase().includes(`.${otherFormat}`);
    if (nearHasTarget && !nearHasOther) return 1;
    return 0;
  };

  const anchorRe =
    /<a\b([^>]*\bhref=["'](https:\/\/degital\d+\.com\/[^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let aMatch: RegExpExecArray | null;
  while ((aMatch = anchorRe.exec(html)) !== null) {
    const decoded = decodeHtmlEntities(aMatch[2].trim());
    const valid = isValidInterstitialUrl(decoded);
    if (!valid || seen.has(valid)) continue;
    seen.add(valid);
    const start = Math.max(0, aMatch.index - 80);
    const end = Math.min(html.length, aMatch.index + aMatch[0].length + 80);
    const ownContext = `${aMatch[1]} ${stripTags(aMatch[3])}`;
    const surrounding = stripTags(html.slice(start, end));
    candidates.push({
      url: valid,
      score: scoreLink(valid, ownContext, surrounding)
    });
  }

  const bareRe = /\bhref=["'](https:\/\/degital\d+\.com\/[^"']+)["']/gi;
  let bMatch: RegExpExecArray | null;
  while ((bMatch = bareRe.exec(html)) !== null) {
    const decoded = decodeHtmlEntities(bMatch[1].trim());
    const valid = isValidInterstitialUrl(decoded);
    if (!valid || seen.has(valid)) continue;
    seen.add(valid);
    const start = Math.max(0, bMatch.index - 80);
    const end = Math.min(html.length, bMatch.index + bMatch[0].length + 80);
    const surrounding = stripTags(html.slice(start, end));
    candidates.push({
      url: valid,
      score: scoreLink(valid, "", surrounding)
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].url;
}

function extractSignedDownloadUrl(interstitialHtml: string): string | null {
  const match = /DOWNLOAD_URL\s*=\s*["']([^"']+)["']/.exec(interstitialHtml);
  if (!match) return null;
  const decoded = match[1]
    .replace(/\\u0026/gi, "&")
    .replace(/&amp;/gi, "&")
    .trim();
  try {
    const parsed = new URL(decoded);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:") return null;
    if (isBlockedMetadataHost(host)) return null;
    if (!isAllowedEbookHost(host)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function resolveFilenameFromSignedUrl(
  signedUrl: string,
  format: EbookFormat
): string | undefined {
  try {
    const parsed = new URL(signedUrl);
    const rawBase = parsed.pathname.split("/").filter(Boolean).pop();
    if (!rawBase) return undefined;
    const decoded = sanitizeBaseFileName(decodeURIComponent(rawBase));
    if (decoded.toLowerCase().endsWith(`.${format}`)) {
      return decoded;
    }
  } catch {
  }
  return undefined;
}

/**
 * Pure: validate and normalize an OceanofPDF book-download page URL.
 * Requires https:// on oceanofpdf.com or www.oceanofpdf.com with pathname
 * matching `/authors/<author>/<slug>-download/`.
 */
export function parseOceanOfPdfBookUrl(rawUrl: string): string {
  const trimmed = (rawUrl || "").trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new OceanOfPdfInvalidRefError(
      "Invalid OceanofPDF book URL: expected https://oceanofpdf.com/authors/<author>/<slug>-download/."
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== "https:" ||
    isBlockedMetadataHost(host) ||
    (host !== "oceanofpdf.com" && host !== "www.oceanofpdf.com") ||
    !BOOK_PAGE_PATH_RE.test(parsed.pathname)
  ) {
    throw new OceanOfPdfInvalidRefError(
      "Invalid OceanofPDF book URL: expected https://oceanofpdf.com/authors/<author>/<slug>-download/."
    );
  }

  const normalizedPath = parsed.pathname.endsWith("/")
    ? parsed.pathname
    : `${parsed.pathname}/`;
  return `${OCEANOFPDF_ORIGIN}${normalizedPath}`;
}

/**
 * Search OceanofPDF paginated search pages (up to 3 pages) and hydrate book
 * pages into EbookMatch entries (EPUB first, then PDF).
 */
export async function searchOceanOfPdf(
  query: string,
  opts?: SearchOceanOfPdfOptions
): Promise<EbookMatch[]> {
  if (opts?.signal?.aborted) {
    throw createAbortError(opts.signal);
  }
  const trimmed = query.trim();
  if (!trimmed) return [];

  const limit = opts?.limit ?? DEFAULT_SEARCH_LIMIT;
  if (limit <= 0) return [];

  const minHostIntervalMs =
    opts?.minHostIntervalMs ?? DEFAULT_MIN_HOST_INTERVAL_MS;
  const encoded = encodeURIComponent(trimmed);
  const seenBookUrls = new Set<string>();
  const matches: EbookMatch[] = [];

  for (let page = 1; page <= MAX_SEARCH_PAGES; page++) {
    if (opts?.signal?.aborted) {
      throw createAbortError(opts.signal);
    }
    const searchUrl =
      page === 1
        ? `${OCEANOFPDF_ORIGIN}/?s=${encoded}`
        : `${OCEANOFPDF_ORIGIN}/page/${page}/?s=${encoded}`;

    let searchHtml: string;
    try {
      const res = await fetchWithSafeRedirects(searchUrl, {
        timeoutMs: DEFAULT_SEARCH_TIMEOUT_MS,
        headers: {
          "user-agent": BROWSER_UA,
          accept: "text/html,application/xhtml+xml"
        },
        signal: opts?.signal,
        minHostIntervalMs
      });
      if (opts?.signal?.aborted) {
        throw createAbortError(opts.signal);
      }
      if (isCloudflareChallengeResponse(res)) {
        await res.body?.cancel().catch(() => undefined);
        return matches.slice(0, limit);
      }
      searchHtml = await res.text();
      if (isCloudflareChallengeHtml(searchHtml)) {
        return matches.slice(0, limit);
      }
      if (!res.ok) {
        break;
      }
    } catch (err) {
      if (opts?.signal?.aborted || isAbortError(err)) {
        throw opts?.signal?.aborted ? createAbortError(opts.signal) : err;
      }
      console.warn(
        `[oceanofpdf] Search page ${page} failed:`,
        err instanceof Error ? err.message : String(err)
      );
      break;
    }

    const pageBookUrls = extractSearchBookUrls(searchHtml);
    for (const bookUrl of pageBookUrls) {
      if (matches.length >= limit) break;
      if (seenBookUrls.has(bookUrl)) continue;
      seenBookUrls.add(bookUrl);

      if (opts?.signal?.aborted) {
        throw createAbortError(opts.signal);
      }

      try {
        const bookRes = await fetchWithSafeRedirects(bookUrl, {
          timeoutMs: DEFAULT_PAGE_TIMEOUT_MS,
          headers: {
            "user-agent": BROWSER_UA,
            accept: "text/html,application/xhtml+xml"
          },
          signal: opts?.signal,
          minHostIntervalMs
        });
        if (opts?.signal?.aborted) {
          throw createAbortError(opts.signal);
        }
        if (isCloudflareChallengeResponse(bookRes)) {
          await bookRes.body?.cancel().catch(() => undefined);
          return matches.slice(0, limit);
        }
        const bookHtml = await bookRes.text();
        if (isCloudflareChallengeHtml(bookHtml)) {
          return matches.slice(0, limit);
        }
        if (!bookRes.ok) {
          console.warn(
            `[oceanofpdf] Book page ${bookUrl} returned HTTP ${bookRes.status}`
          );
          continue;
        }
        const parsed = parseOceanOfPdfBookPage(bookHtml, bookUrl);
        if (!parsed) continue;
        const bookMatches = buildMatchesFromBookPage(parsed, bookUrl);
        for (const m of bookMatches) {
          matches.push(m);
          opts?.onMatch?.(m);
          if (matches.length >= limit) break;
        }
      } catch (err) {
        if (opts?.signal?.aborted || isAbortError(err)) {
          throw opts?.signal?.aborted ? createAbortError(opts.signal) : err;
        }
        console.warn(
          `[oceanofpdf] Failed to parse book page ${bookUrl}:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    if (matches.length >= limit || !hasNextSearchPage(searchHtml, page)) {
      break;
    }
  }

  return matches.slice(0, limit);
}

/**
 * Resolve an OceanofPDF book page URL to validated EPUB or PDF file bytes:
 *   Stage 1: GET book page -> extract degital*.com interstitial link + declared filename/size
 *   Stage 2: GET interstitial (Referer: book page) -> extract signed DOWNLOAD_URL
 *   Stage 3: GET signed URL (Referer: interstitial) -> stream bytes (1 retry on 403)
 */
export async function resolveOceanOfPdfBuffer(
  bookPageUrl: string,
  format: EbookFormat,
  opts?: ResolveOceanOfPdfOptions
): Promise<ResolvedOceanOfPdfBuffer> {
  if (opts?.signal?.aborted) {
    throw createAbortError(opts.signal);
  }

  const normalizedBookPageUrl = parseOceanOfPdfBookUrl(bookPageUrl);
  const minHostIntervalMs =
    opts?.minHostIntervalMs ?? DEFAULT_MIN_HOST_INTERVAL_MS;
  const stallTimeoutMs = opts?.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;
  const bodyTimeoutMs = opts?.bodyTimeoutMs ?? DEFAULT_BODY_TIMEOUT_MS;
  const progressIntervalMs =
    opts?.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS;

  const resolveSignedLink = async (): Promise<{
    interstitialUrl: string;
    signedUrl: string;
    declaredFilename?: string;
  }> => {
    opts?.onProgress?.({ stage: "fetching_token" });
    const bookRes = await fetchWithSafeRedirects(normalizedBookPageUrl, {
      timeoutMs: DEFAULT_PAGE_TIMEOUT_MS,
      headers: {
        "user-agent": BROWSER_UA,
        accept: "text/html,application/xhtml+xml"
      },
      signal: opts?.signal,
      minHostIntervalMs
    });
    if (opts?.signal?.aborted) {
      throw createAbortError(opts.signal);
    }
    if (isCloudflareChallengeResponse(bookRes)) {
      await bookRes.body?.cancel().catch(() => undefined);
      throw new OceanOfPdfDownloadError(
        "OceanofPDF blocked by Cloudflare challenge."
      );
    }
    if (!bookRes.ok) {
      await bookRes.body?.cancel().catch(() => undefined);
      throw new OceanOfPdfDownloadError(
        `OceanofPDF book page request failed with HTTP ${bookRes.status}.`
      );
    }
    const bookHtml = await bookRes.text();
    if (isCloudflareChallengeHtml(bookHtml)) {
      throw new OceanOfPdfDownloadError(
        "OceanofPDF blocked by Cloudflare challenge."
      );
    }
    const parsedBook = parseOceanOfPdfBookPage(bookHtml, normalizedBookPageUrl);
    const declaredSizeBytes = parsedBook?.sizeBytes[format] ?? null;
    if (declaredSizeBytes !== null && declaredSizeBytes > MAX_EBOOK_BYTES) {
      throw new OceanOfPdfSizeExceededError(REMOTE_EBOOK_SIZE_ERROR);
    }
    const declaredFilename = parsedBook?.filenames[format];

    const interstitialUrl = extractInterstitialUrl(bookHtml, format);
    if (!interstitialUrl) {
      throw new OceanOfPdfNoInterstitialError(
        "OceanofPDF book page did not expose an interstitial download link."
      );
    }

    opts?.onProgress?.({ stage: "waiting_countdown" });
    const interstitialRes = await fetchWithSafeRedirects(interstitialUrl, {
      timeoutMs: DEFAULT_PAGE_TIMEOUT_MS,
      headers: {
        "user-agent": BROWSER_UA,
        referer: normalizedBookPageUrl,
        accept: "text/html,application/xhtml+xml"
      },
      signal: opts?.signal,
      minHostIntervalMs
    });
    if (opts?.signal?.aborted) {
      throw createAbortError(opts.signal);
    }
    if (isCloudflareChallengeResponse(interstitialRes)) {
      await interstitialRes.body?.cancel().catch(() => undefined);
      throw new OceanOfPdfDownloadError(
        "OceanofPDF interstitial blocked by Cloudflare challenge."
      );
    }
    if (!interstitialRes.ok) {
      await interstitialRes.body?.cancel().catch(() => undefined);
      throw new OceanOfPdfNoDownloadUrlError(
        `OceanofPDF interstitial request failed with HTTP ${interstitialRes.status}.`
      );
    }
    const interstitialHtml = await interstitialRes.text();
    if (isCloudflareChallengeHtml(interstitialHtml)) {
      throw new OceanOfPdfDownloadError(
        "OceanofPDF interstitial blocked by Cloudflare challenge."
      );
    }
    const signedUrl = extractSignedDownloadUrl(interstitialHtml);
    if (!signedUrl) {
      throw new OceanOfPdfNoDownloadUrlError(
        "OceanofPDF interstitial page did not expose a valid DOWNLOAD_URL."
      );
    }

    return { interstitialUrl, signedUrl, declaredFilename };
  };

  let resolvedLink = await resolveSignedLink();

  const fetchCdn = async (link: {
    interstitialUrl: string;
    signedUrl: string;
  }): Promise<Response> => {
    opts?.onProgress?.({ stage: "downloading" });
    return fetchWithSafeRedirects(link.signedUrl, {
      timeoutMs: DEFAULT_CDN_TIMEOUT_MS,
      headers: {
        "user-agent": BROWSER_UA,
        referer: link.interstitialUrl
      },
      signal: opts?.signal,
      minHostIntervalMs
    });
  };

  let cdnRes = await fetchCdn(resolvedLink);
  if (isCloudflareChallengeResponse(cdnRes)) {
    await cdnRes.body?.cancel().catch(() => undefined);
    throw new OceanOfPdfDownloadError(
      "OceanofPDF CDN blocked by Cloudflare challenge."
    );
  }
  if (cdnRes.status === 403) {
    await cdnRes.body?.cancel().catch(() => undefined);
    resolvedLink = await resolveSignedLink();
    cdnRes = await fetchCdn(resolvedLink);
    if (isCloudflareChallengeResponse(cdnRes)) {
      await cdnRes.body?.cancel().catch(() => undefined);
      throw new OceanOfPdfDownloadError(
        "OceanofPDF CDN blocked by Cloudflare challenge."
      );
    }
  }

  if (opts?.signal?.aborted) {
    await cdnRes.body?.cancel().catch(() => undefined);
    throw createAbortError(opts.signal);
  }

  if (!cdnRes.ok) {
    await cdnRes.body?.cancel().catch(() => undefined);
    throw new OceanOfPdfDownloadError(
      `OceanofPDF CDN request failed with HTTP ${cdnRes.status}.`
    );
  }

  const rawContentLen = cdnRes.headers.get("content-length");
  const parsedContentLen = rawContentLen ? Number(rawContentLen) : NaN;
  if (Number.isFinite(parsedContentLen) && parsedContentLen > MAX_EBOOK_BYTES) {
    await cdnRes.body?.cancel().catch(() => undefined);
    throw new OceanOfPdfSizeExceededError(REMOTE_EBOOK_SIZE_ERROR);
  }

  const streamController = new AbortController();
  let timeoutErr: OceanOfPdfDownloadError | null = null;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  let bodyTimer: ReturnType<typeof setTimeout> | undefined;

  const armStallTimer = () => {
    if (stallTimer !== undefined) clearTimeout(stallTimer);
    if (stallTimeoutMs > 0 && Number.isFinite(stallTimeoutMs)) {
      stallTimer = setTimeout(() => {
        timeoutErr = new OceanOfPdfDownloadError(
          "OceanofPDF download stalled before completing."
        );
        streamController.abort(timeoutErr);
      }, stallTimeoutMs);
    }
  };

  if (bodyTimeoutMs > 0 && Number.isFinite(bodyTimeoutMs)) {
    bodyTimer = setTimeout(() => {
      timeoutErr = new OceanOfPdfDownloadError(
        "OceanofPDF download exceeded body timeout."
      );
      streamController.abort(timeoutErr);
    }, bodyTimeoutMs);
  }

  const onOuterAbort = () => {
    streamController.abort(createAbortError(opts?.signal));
  };
  opts?.signal?.addEventListener("abort", onOuterAbort, { once: true });
  armStallTimer();

  let buffer: Buffer;
  try {
    buffer = await readResponseBytesWithProgress(cdnRes, {
      maxBytes: MAX_EBOOK_BYTES,
      progressIntervalMs,
      signal: streamController.signal,
      onProgress: (ev) => {
        armStallTimer();
        opts?.onProgress?.({
          stage: "downloading",
          receivedBytes: ev.receivedBytes,
          ...(ev.totalBytes !== undefined ? { totalBytes: ev.totalBytes } : {}),
          speedBytesPerSec: ev.speedBytesPerSec
        });
      }
    });
  } catch (err) {
    if (opts?.signal?.aborted) {
      throw createAbortError(opts.signal);
    }
    if (timeoutErr) {
      throw timeoutErr;
    }
    if (err instanceof OceanOfPdfDownloadError) {
      throw err;
    }
    if (err instanceof Error && err.message === REMOTE_EBOOK_SIZE_ERROR) {
      throw new OceanOfPdfSizeExceededError(REMOTE_EBOOK_SIZE_ERROR);
    }
    throw new OceanOfPdfDownloadError(
      `OceanofPDF download stream failed: ${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    if (stallTimer !== undefined) clearTimeout(stallTimer);
    if (bodyTimer !== undefined) clearTimeout(bodyTimer);
    opts?.signal?.removeEventListener("abort", onOuterAbort);
  }

  if (buffer.length > MAX_EBOOK_BYTES) {
    throw new OceanOfPdfSizeExceededError(REMOTE_EBOOK_SIZE_ERROR);
  }

  if (!validateEbookMagicBytes(buffer, format)) {
    throw new OceanOfPdfMagicBytesError(
      `OceanofPDF response did not match valid ${format.toUpperCase()} magic bytes.`
    );
  }

  opts?.onProgress?.({ stage: "saving" });

  const declaredMatchesFormat =
    resolvedLink.declaredFilename &&
    resolvedLink.declaredFilename.toLowerCase().endsWith(`.${format}`)
      ? resolvedLink.declaredFilename
      : undefined;
  const filename =
    declaredMatchesFormat ||
    resolveFilenameFromSignedUrl(resolvedLink.signedUrl, format) ||
    `${extractBookSlug(normalizedBookPageUrl)}.${format}`;

  return { buffer, format, filename };
}
