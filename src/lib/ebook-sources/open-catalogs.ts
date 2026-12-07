import type { EbookFormat, EbookMatch } from "@/types/library";
import { isApprovedRemoteEbookUrl } from "@/lib/ebook-storage";
import { normalizeToIsoLanguage } from "@/lib/language";

const DEFAULT_TIMEOUT_MS = 2400;
const CATALOG_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

const IA_ENCRYPTED_FORMATS = new Set([
  "ACS Encrypted EPUB",
  "ACS Encrypted PDF",
  "LCP Encrypted EPUB",
  "LCP Encrypted PDF"
]);

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

interface OpenStaxApiItem {
  id?: number;
  title?: string;
  description?: string;
  cover_url?: string;
  authors?: Array<{ name?: string; first_name?: string; last_name?: string } | string>;
  pdf_url?: string;
  high_resolution_pdf_url?: string;
}

interface OpenTextbookItem {
  id?: number;
  title?: string;
  copyright_year?: number;
  isbn13?: string;
  isbn10?: string;
  language?: string;
  description?: string;
  contributors?: Array<{
    first_name?: string;
    last_name?: string;
    name?: string;
  }>;
  formats?: Array<{
    type?: string;
    url?: string;
  }>;
}

let openStaxCache: CacheEntry<OpenStaxApiItem[]> | null = null;
const otlQueryCache = new Map<string, CacheEntry<OpenTextbookItem[]>>();

export function clearOpenCatalogCaches(): void {
  openStaxCache = null;
  otlQueryCache.clear();
}

function stripHtmlTags(raw?: string): string | undefined {
  if (!raw) return undefined;
  const text = raw
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
  return text || undefined;
}

function normalizeTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "ExLibrisMila/1.0 (https://github.com/hawariakbarr/endpaper)"
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function searchInternetArchive(
  query: string,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<EbookMatch[]> {
  const tokens = normalizeTokens(query).slice(0, 6);
  if (tokens.length === 0) return [];

  const titleExpr = tokens.join(" ");
  const solrQuery = `(${titleExpr}) AND mediatype:(texts) AND NOT collection:(inlibrary OR printdisabled)`;
  const params = new URLSearchParams({
    q: solrQuery,
    rows: "8",
    output: "json"
  });
  for (const field of ["identifier", "title", "creator", "year", "format", "language"]) {
    params.append("fl[]", field);
  }

  const data = await fetchJsonWithTimeout<{
    response?: {
      docs?: Array<{
        identifier?: string;
        title?: string;
        creator?: string | string[];
        year?: string | number;
        format?: string | string[];
        language?: string | string[];
      }>;
    };
  }>(`https://archive.org/advancedsearch.php?${params.toString()}`, timeoutMs);

  const docs = data?.response?.docs ?? [];
  const matches: EbookMatch[] = [];

  for (const doc of docs) {
    const id = doc.identifier?.trim();
    const title = doc.title?.trim();
    if (!id || !title) continue;

    const formats = Array.isArray(doc.format)
      ? doc.format
      : doc.format
        ? [doc.format]
        : [];
    if (formats.some((f) => IA_ENCRYPTED_FORMATS.has(f))) {
      continue;
    }

    const hasEpub = formats.includes("EPUB");
    const hasPdf = formats.includes("Text PDF") || formats.includes("PDF");
    if (!hasEpub && !hasPdf) continue;

    const authors = Array.isArray(doc.creator)
      ? doc.creator.map((a) => a.trim()).filter(Boolean)
      : doc.creator
        ? [doc.creator.trim()].filter(Boolean)
        : [];
    const parsedYear = doc.year ? Number(doc.year) : undefined;
    const publishedYear =
      parsedYear && Number.isFinite(parsedYear) ? parsedYear : undefined;
    const rawLang = Array.isArray(doc.language)
      ? doc.language[0]
      : doc.language;
    const language = normalizeToIsoLanguage(rawLang);
    const safeId = encodeURIComponent(id);
    const coverUrl = `https://archive.org/services/img/${safeId}`;

    if (hasEpub) {
      matches.push({
        format: "epub",
        source: "internet_archive",
        label: "EPUB · Internet Archive",
        downloadUrl: `https://archive.org/download/${safeId}/${safeId}.epub`,
        title,
        authors,
        publishedYear,
        coverUrl,
        language
      });
    }
    if (hasPdf) {
      matches.push({
        format: "pdf",
        source: "internet_archive",
        label: "PDF · Internet Archive",
        downloadUrl: `https://archive.org/download/${safeId}/${safeId}.pdf`,
        title,
        authors,
        publishedYear,
        coverUrl,
        language
      });
    }
  }

  return matches.slice(0, 8);
}

export async function searchWikisource(
  query: string,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<EbookMatch[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const params = new URLSearchParams({
    action: "query",
    list: "search",
    srsearch: trimmed,
    srnamespace: "0",
    srlimit: "6",
    format: "json"
  });

  const data = await fetchJsonWithTimeout<{
    query?: {
      search?: Array<{
        title?: string;
        snippet?: string;
      }>;
    };
  }>(`https://en.wikisource.org/w/api.php?${params.toString()}`, timeoutMs);

  const hits = data?.query?.search ?? [];
  const matches: EbookMatch[] = [];

  for (const hit of hits) {
    const title = hit.title?.trim();
    if (!title) continue;
    const slug = title.replace(/\s+/g, "_");
    const downloadUrl = `https://ws-export.wmcloud.org/?format=epub&lang=en&page=${encodeURIComponent(slug)}`;

    matches.push({
      format: "epub",
      source: "wikisource",
      label: "EPUB · Wikisource",
      downloadUrl,
      title,
      authors: [],
      synopsis: stripHtmlTags(hit.snippet),
      language: "en"
    });
  }

  return matches;
}

export async function searchOpenStax(
  query: string,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<EbookMatch[]> {
  const queryTokens = normalizeTokens(query);
  if (queryTokens.length === 0) return [];

  const now = Date.now();
  let items: OpenStaxApiItem[] | null =
    openStaxCache && openStaxCache.expiresAt > now ? openStaxCache.data : null;

  if (!items) {
    const url =
      "https://openstax.org/apps/cms/api/v2/pages/?type=books.Book&fields=title,description,cover_url,authors,pdf_url,high_resolution_pdf_url&limit=200";
    const data = await fetchJsonWithTimeout<{ items?: OpenStaxApiItem[] }>(
      url,
      timeoutMs
    );
    if (!data?.items) return [];
    items = data.items;
    openStaxCache = {
      expiresAt: now + CATALOG_CACHE_TTL_MS,
      data: items
    };
  }

  const scored: Array<{ score: number; match: EbookMatch }> = [];

  for (const item of items) {
    const title = item.title?.trim();
    const pdfUrl = item.high_resolution_pdf_url || item.pdf_url;
    if (!title || !pdfUrl || !isApprovedRemoteEbookUrl(pdfUrl)) continue;

    const authors = (item.authors ?? [])
      .map((a) => {
        if (typeof a === "string") return a.trim();
        return (
          a.name?.trim() ||
          [a.first_name, a.last_name].filter(Boolean).join(" ").trim()
        );
      })
      .filter(Boolean);
    const synopsis = stripHtmlTags(item.description);
    const haystack = `${title} ${authors.join(" ")} ${synopsis ?? ""}`.toLowerCase();

    let hits = 0;
    for (const tok of queryTokens) {
      if (haystack.includes(tok)) hits += 1;
    }
    if (hits === 0) continue;

    scored.push({
      score: hits + (title.toLowerCase().includes(query.trim().toLowerCase()) ? 3 : 0),
      match: {
        format: "pdf",
        source: "openstax",
        label: "PDF · OpenStax",
        downloadUrl: pdfUrl,
        title,
        authors,
        synopsis,
        coverUrl: item.cover_url,
        language: "en"
      }
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 6).map((s) => s.match);
}

export async function searchOpenTextbookLibrary(
  query: string,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<EbookMatch[]> {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];

  const now = Date.now();
  const cached = otlQueryCache.get(trimmed);
  let rows: OpenTextbookItem[] | null =
    cached && cached.expiresAt > now ? cached.data : null;

  if (!rows) {
    const data = await fetchJsonWithTimeout<{ data?: OpenTextbookItem[] }>(
      `https://open.umn.edu/opentextbooks/textbooks.json?q=${encodeURIComponent(trimmed)}`,
      timeoutMs
    );
    if (!data?.data) return [];
    rows = data.data;
    otlQueryCache.set(trimmed, {
      expiresAt: now + CATALOG_CACHE_TTL_MS,
      data: rows
    });
  }

  const matches: EbookMatch[] = [];

  for (const row of rows) {
    const title = row.title?.trim();
    if (!title) continue;

    const authors = (row.contributors ?? [])
      .map((c) => c.name?.trim() || [c.first_name, c.last_name].filter(Boolean).join(" ").trim())
      .filter(Boolean);
    const language = normalizeToIsoLanguage(row.language);
    const synopsis = stripHtmlTags(row.description);

    for (const fmt of row.formats ?? []) {
      const typeLower = (fmt.type ?? "").toLowerCase();
      const rawUrl = fmt.url?.trim();
      if (!rawUrl) continue;
      if (typeLower !== "pdf" && typeLower !== "epub") continue;
      if (!isApprovedRemoteEbookUrl(rawUrl)) continue;
      if (!/\.(pdf|epub)(?:$|[?#])/i.test(rawUrl)) continue;

      const format: EbookFormat = typeLower === "epub" ? "epub" : "pdf";
      matches.push({
        format,
        source: "open_textbook_library",
        label: `${format.toUpperCase()} · Open Textbook Library`,
        downloadUrl: rawUrl,
        title,
        authors,
        synopsis,
        publishedYear: row.copyright_year,
        isbn: row.isbn13 || row.isbn10 || undefined,
        language
      });
    }
  }

  return matches.slice(0, 6);
}
