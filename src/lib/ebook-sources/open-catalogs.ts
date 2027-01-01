import type { EbookFormat, EbookMatch } from "@/types/library";
import { isApprovedRemoteEbookUrl } from "@/lib/ebook-storage";
import { normalizeToIsoLanguage } from "@/lib/language";
import {
  BoundedLruCache,
  createBudgetSignal
} from "@/lib/search/federation";
import {
  countWholeTokenMatches,
  normalizeSearchText,
  tokenizeSearchText
} from "@/lib/search/text";

const DEFAULT_TIMEOUT_MS = 2400;
const CATALOG_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const OTL_CACHE_MAX_ENTRIES = 100;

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

export type WikisourceLang = "en" | "id" | "fr" | "de" | "es" | "ja";

export interface MitOcwContentFile {
  key?: string;
  url?: string;
  file_type?: string;
  content_type?: string;
  title?: string;
}

interface MitOcwRun {
  instructors?: Array<
    { full_name?: string; first_name?: string; last_name?: string } | string
  >;
}

interface MitOcwResourceItem {
  id?: number | string;
  title?: string;
  description?: string;
  image?: { url?: string };
  departments?: Array<{ name?: string } | string>;
  topics?: Array<{ name?: string } | string>;
  runs?: MitOcwRun[];
  content_files?: MitOcwContentFile[];
}

let openStaxCache: CacheEntry<OpenStaxApiItem[]> | null = null;
let mitOcwCache: CacheEntry<MitOcwResourceItem[]> | null = null;
const otlQueryCache = new BoundedLruCache<OpenTextbookItem[]>(
  OTL_CACHE_MAX_ENTRIES
);

export function clearOpenCatalogCaches(): void {
  openStaxCache = null;
  mitOcwCache = null;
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
  return tokenizeSearchText(value, 2);
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  parentSignal?: AbortSignal
): Promise<T | null> {
  if (parentSignal?.aborted) return null;
  const budget = createBudgetSignal(timeoutMs, parentSignal);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "ExLibrisMila/1.0 (https://github.com/hawariakbarr/endpaper)"
      },
      signal: budget.signal
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    budget.cleanup();
  }
}

export async function searchInternetArchive(
  query: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal?: AbortSignal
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
  }>(`https://archive.org/advancedsearch.php?${params.toString()}`, timeoutMs, signal);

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

const FRENCH_HINT_RE =
  /\b(?:le|la|les|du|des|un|une|dans|sur|pour|avec|et|ou|d|l)\b/i;

export function selectWikisourceLanguages(
  query: string
): readonly WikisourceLang[] {
  if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(query)) return ["ja", "en"];
  if (/[äöüßÄÖÜ]/.test(query)) return ["de", "en"];
  if (/[ñ¡¿]/.test(query)) return ["es", "en"];
  if (/[èêëàâùûçœæÈÊËÀÂÙÛÇŒÆ]/.test(query)) return ["fr", "en"];
  if (/[áíóúÁÍÓÚ]/.test(query)) return ["es", "en"];
  if (/[éÉ]/.test(query)) {
    return FRENCH_HINT_RE.test(query) ? ["fr", "en"] : ["es", "fr", "en"];
  }
  return ["en", "id"];
}

export async function searchWikisource(
  query: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<EbookMatch[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const langs = selectWikisourceLanguages(trimmed);
  const perLang = await Promise.all(
    langs.map(async (lang): Promise<EbookMatch[]> => {
      const params = new URLSearchParams({
        action: "query",
        list: "search",
        srsearch: trimmed,
        srnamespace: "0",
        srlimit: lang === "en" ? "6" : "4",
        format: "json"
      });

      const data = await fetchJsonWithTimeout<{
        query?: {
          search?: Array<{
            title?: string;
            snippet?: string;
          }>;
        };
      }>(`https://${lang}.wikisource.org/w/api.php?${params.toString()}`, timeoutMs, signal);

      const hits = data?.query?.search ?? [];
      const langMatches: EbookMatch[] = [];

      for (const hit of hits) {
        const title = hit.title?.trim();
        if (!title) continue;
        const slug = title.replace(/\s+/g, "_");
        const downloadUrl = `https://ws-export.wmcloud.org/?format=epub&lang=${lang}&page=${encodeURIComponent(slug)}`;

        langMatches.push({
          format: "epub",
          source: "wikisource",
          label:
            lang === "en"
              ? "EPUB · Wikisource"
              : `EPUB · Wikisource (${lang.toUpperCase()})`,
          downloadUrl,
          title,
          authors: [],
          synopsis: stripHtmlTags(hit.snippet),
          language: lang
        });
      }

      return langMatches;
    })
  );

  const seen = new Set<string>();
  const merged: EbookMatch[] = [];
  for (const langMatches of perLang) {
    for (const match of langMatches) {
      const key = `${match.language ?? "en"}::${(match.title ?? "").toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(match);
      if (merged.length >= 8) return merged;
    }
  }

  return merged;
}

export async function searchOpenStax(
  query: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal?: AbortSignal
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
      timeoutMs,
      signal
    );
    if (!data?.items) return [];
    items = data.items;
    if (items.length > 0) {
      openStaxCache = {
        expiresAt: now + CATALOG_CACHE_TTL_MS,
        data: items
      };
    }
  }

  const normQuery = normalizeSearchText(query);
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
    const haystack = `${title} ${authors.join(" ")} ${synopsis ?? ""}`;
    const hits = countWholeTokenMatches(haystack, queryTokens);
    if (hits === 0) continue;

    const normTitle = normalizeSearchText(title);
    scored.push({
      score:
        hits +
        (normTitle === normQuery
          ? 5
          : normQuery && normTitle.includes(normQuery)
            ? 3
            : 0),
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

const MIT_OCW_PDF_KEY_RE = /^(courses\/[^/]+)\/resources\/([^/]+)_pdf\/?$/i;
const MIT_OCW_CATALOG_URL =
  "https://api.learn.mit.edu/api/v1/learning_resources_search/?offered_by=ocw&resource_type=document&course_feature=Open%20Textbooks&limit=100";

export function resolveMitOcwPdfUrl(
  files?: MitOcwContentFile[]
): string | null {
  if (!Array.isArray(files) || files.length === 0) return null;

  for (const file of files) {
    if (!file || typeof file !== "object") continue;

    const rawKey =
      typeof file.key === "string" ? file.key.trim().replace(/^\/+/, "") : "";
    if (rawKey) {
      const match = MIT_OCW_PDF_KEY_RE.exec(rawKey);
      if (match && !match[1].includes("..") && !match[2].includes("..")) {
        const candidate = `https://ocw.mit.edu/${match[1]}/${match[2]}.pdf`;
        if (isApprovedRemoteEbookUrl(candidate)) {
          return candidate;
        }
      }
    }

    const rawUrl = typeof file.url === "string" ? file.url.trim() : "";
    if (rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        if (
          parsed.protocol === "https:" &&
          parsed.hostname.toLowerCase() === "ocw.mit.edu" &&
          /\.pdf$/i.test(parsed.pathname) &&
          isApprovedRemoteEbookUrl(rawUrl)
        ) {
          return rawUrl;
        }
      } catch {
        // ignore malformed URL
      }
    }
  }

  return null;
}

function extractNamedList(
  items?: Array<{ name?: string } | string>
): string[] {
  return (items ?? [])
    .map((entry) =>
      typeof entry === "string" ? entry.trim() : entry?.name?.trim() ?? ""
    )
    .filter(Boolean);
}

export async function searchMitOcw(
  query: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<EbookMatch[]> {
  const queryTokens = normalizeTokens(query);
  if (queryTokens.length === 0) return [];

  const now = Date.now();
  let items: MitOcwResourceItem[] | null =
    mitOcwCache && mitOcwCache.expiresAt > now ? mitOcwCache.data : null;

  if (!items) {
    const data = await fetchJsonWithTimeout<{ results?: MitOcwResourceItem[] }>(
      MIT_OCW_CATALOG_URL,
      timeoutMs,
      signal
    );
    if (!data?.results) return [];
    items = data.results;
    if (items.length > 0) {
      mitOcwCache = {
        expiresAt: now + CATALOG_CACHE_TTL_MS,
        data: items
      };
    }
  }

  const normalizedQuery = normalizeSearchText(query);
  const scored: Array<{ score: number; match: EbookMatch }> = [];

  for (const item of items) {
    const title = item.title?.trim();
    const pdfUrl = resolveMitOcwPdfUrl(item.content_files);
    if (!title || !pdfUrl) continue;

    const rawInstructors = item.runs?.[0]?.instructors ?? [];
    const instructors = rawInstructors
      .map((inst) => {
        if (typeof inst === "string") return inst.trim();
        return (
          inst.full_name?.trim() ||
          [inst.first_name, inst.last_name].filter(Boolean).join(" ").trim()
        );
      })
      .filter(Boolean);
    const authors =
      instructors.length > 0 ? instructors : ["MIT OpenCourseWare"];

    const departments = extractNamedList(item.departments);
    const topics = extractNamedList(item.topics);
    const synopsis = stripHtmlTags(item.description);
    const haystack = `${title} ${authors.join(" ")} ${departments.join(" ")} ${topics.join(" ")} ${synopsis ?? ""}`;
    const hits = countWholeTokenMatches(haystack, queryTokens);
    if (hits === 0) continue;

    const normTitle = normalizeSearchText(title);
    const coverUrl = item.image?.url?.trim() || undefined;
    scored.push({
      score:
        hits +
        (normTitle === normalizedQuery
          ? 5
          : normalizedQuery && normTitle.includes(normalizedQuery)
            ? 3
            : 0),
      match: {
        format: "pdf",
        source: "mit_ocw",
        label: "PDF · MIT OpenCourseWare",
        downloadUrl: pdfUrl,
        title,
        authors,
        ...(synopsis ? { synopsis } : {}),
        ...(coverUrl ? { coverUrl } : {}),
        language: "en"
      }
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 6).map((s) => s.match);
}

export async function searchOpenTextbookLibrary(
  query: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<EbookMatch[]> {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];

  let rows = otlQueryCache.get(trimmed);
  if (!rows) {
    const data = await fetchJsonWithTimeout<{ data?: OpenTextbookItem[] }>(
      `https://open.umn.edu/opentextbooks/textbooks.json?q=${encodeURIComponent(trimmed)}`,
      timeoutMs,
      signal
    );
    if (!data?.data) return [];
    rows = data.data;
    if (rows.length > 0) {
      otlQueryCache.set(trimmed, rows, CATALOG_CACHE_TTL_MS);
    }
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
