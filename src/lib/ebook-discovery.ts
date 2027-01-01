import type {
  BookSearchCandidate,
  EbookFormat,
  EbookMatch
} from "@/types/library";
import {
  fetchApprovedRemoteBuffer,
  isBlockedMetadataHost
} from "@/lib/ebook-storage";
import { searchZlib } from "@/lib/ebook-sources/zlib";
import { searchWelib } from "@/lib/ebook-sources/welib";
import { searchLibgen } from "@/lib/ebook-sources/libgen";
import {
  searchInternetArchive,
  searchMitOcw,
  searchOpenStax,
  searchOpenTextbookLibrary,
  searchWikisource
} from "@/lib/ebook-sources/open-catalogs";
import { searchCatalogIndex } from "@/lib/catalog-index";
import { languageLabelSuffix, normalizeToIsoLanguage } from "@/lib/language";
import { createBudgetSignal } from "@/lib/search/federation";
import {
  attachEbookMatchesToCandidates,
  promoteUnmatchedEbookMatches,
  type SourceMetaEntry
} from "@/lib/search/ranking";
import { normalizeAuthorName } from "@/lib/search/text";
import {
  getSourceRecord,
  isRegistrySourceEnabled
} from "@/lib/source-registry";

export { attachEbookMatchesToCandidates };

interface GutendexBook {
  id: number;
  title?: string;
  authors?: Array<{ name?: string }>;
  languages?: string[];
  formats?: Record<string, string>;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function decodeHtmlEntities(raw: string): string {
  return decodeXmlEntities(raw)
    .replace(/&nbsp;/g, " ")
    .replace(/&ndash;/g, "-")
    .replace(/&mdash;/g, "-")
    .replace(/&lsquo;|&rsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(Number(dec))
    )
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16))
    );
}

function resolveHref(href: string, baseUrl: string): string | null {
  try {
    return new URL(decodeXmlEntities(href.trim()), baseUrl).toString();
  } catch {
    return null;
  }
}

function detectFormatFromMimeOrHref(
  mime: string,
  href: string
): EbookFormat | null {
  const m = mime.toLowerCase();
  const h = href.toLowerCase();
  if (m.includes("epub") || h.endsWith(".epub") || h.includes(".epub?")) {
    return "epub";
  }
  if (m.includes("pdf") || h.endsWith(".pdf") || h.includes(".pdf?")) {
    return "pdf";
  }
  return null;
}

/**
 * Pure parser for both OPDS 1.2 (Atom XML — Calibre-Web, Kavita, Komga, Standard Ebooks)
 * and OPDS 2.0 (JSON) feeds. Extracts acquisition links for EPUB and PDF files.
 */
export function parseOpdsFeed(
  rawText: string,
  baseUrl: string,
  source: "standard_ebooks" | "personal_opds",
  labelPrefix: string
): EbookMatch[] {
  const trimmed = rawText.trim();
  const matches: EbookMatch[] = [];

  // OPDS 2.0 JSON format
  if (trimmed.startsWith("{")) {
    try {
      const json = JSON.parse(trimmed) as {
        publications?: Array<{
          metadata?: {
            title?: string;
            author?: Array<{ name?: string }> | { name?: string };
          };
          links?: Array<{ rel?: string; type?: string; href?: string }>;
        }>;
      };
      for (const pub of json.publications || []) {
        const title = pub.metadata?.title?.trim();
        const rawAuthor = pub.metadata?.author;
        const authors = Array.isArray(rawAuthor)
          ? rawAuthor.map((a) => a.name || "").filter(Boolean)
          : rawAuthor?.name
            ? [rawAuthor.name]
            : [];

        for (const link of pub.links || []) {
          if (!link.href) continue;
          const format = detectFormatFromMimeOrHref(link.type || "", link.href);
          if (!format) continue;
          const downloadUrl = resolveHref(link.href, baseUrl);
          if (!downloadUrl) continue;
          matches.push({
            format,
            source,
            label: `${labelPrefix} (${format.toUpperCase()})`,
            downloadUrl,
            title,
            authors
          });
          break;
        }
      }
      return matches;
    } catch {
      return [];
    }
  }

  // OPDS 1.2 Atom XML format
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let entryMatch: RegExpExecArray | null;
  while ((entryMatch = entryRegex.exec(trimmed)) !== null) {
    const block = entryMatch[1];
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch
      ? decodeXmlEntities(titleMatch[1].replace(/<[^>]+>/g, "").trim())
      : undefined;

    const authors: string[] = [];
    const authorRegex =
      /<author[^>]*>[\s\S]*?<name[^>]*>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi;
    let aMatch: RegExpExecArray | null;
    while ((aMatch = authorRegex.exec(block)) !== null) {
      const name = decodeXmlEntities(aMatch[1].trim());
      if (name) authors.push(name);
    }

    const summaryMatch =
      block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i) ||
      block.match(/<content[^>]*>([\s\S]*?)<\/content>/i);
    const rawSynopsis = summaryMatch
      ? decodeXmlEntities(summaryMatch[1])
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
      : "";
    const synopsis = rawSynopsis ? rawSynopsis.slice(0, 1200) : undefined;

    const langMatch = block.match(
      /<(?:dc|dcterms):language[^>]*>([\s\S]*?)<\/(?:dc|dcterms):language>/i
    );
    const language = langMatch
      ? normalizeToIsoLanguage(decodeXmlEntities(langMatch[1].trim()))
      : undefined;

    const issuedMatch =
      block.match(
        /<(?:dc|dcterms):issued[^>]*>([\s\S]*?)<\/(?:dc|dcterms):issued>/i
      ) || block.match(/<published[^>]*>([\s\S]*?)<\/published>/i);
    const yearHit = issuedMatch?.[1]?.match(/\b(1\d{3}|20\d{2})\b/);
    const publishedYear = yearHit ? Number(yearHit[1]) : undefined;

    const linkRegex = /<link\b([^>]+?)\/?\s*>/gi;
    let lMatch: RegExpExecArray | null;
    while ((lMatch = linkRegex.exec(block)) !== null) {
      const attrs = lMatch[1];
      const hrefAttr = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
      const typeAttr = attrs.match(/\btype=["']([^"']+)["']/i)?.[1] || "";
      const relAttr = attrs.match(/\brel=["']([^"']+)["']/i)?.[1] || "";
      if (!hrefAttr) continue;
      if (
        relAttr &&
        !relAttr.includes("acquisition") &&
        !typeAttr.includes("epub") &&
        !typeAttr.includes("pdf")
      ) {
        continue;
      }
      const format = detectFormatFromMimeOrHref(typeAttr, hrefAttr);
      if (!format) continue;
      const downloadUrl = resolveHref(hrefAttr, baseUrl);
      if (!downloadUrl) continue;
      matches.push({
        format,
        source,
        label: `${labelPrefix} (${format.toUpperCase()})`,
        downloadUrl,
        title,
        authors,
        ...(synopsis ? { synopsis } : {}),
        ...(language ? { language } : {}),
        ...(publishedYear ? { publishedYear } : {})
      });
      break;
    }
  }

  return matches;
}

/**
 * Pure parser for Gutendex JSON API responses (75,000+ Project Gutenberg public-domain books).
 */
export function parseGutendexPayload(data: {
  results?: GutendexBook[];
}): EbookMatch[] {
  const results = data.results || [];
  const matches: EbookMatch[] = [];

  for (const book of results) {
    const formats = book.formats || {};
    const epubUrl =
      formats["application/epub+zip"] ||
      Object.entries(formats).find(([mime]) =>
        mime.toLowerCase().includes("epub")
      )?.[1];
    if (!epubUrl) continue;

    const authors = (book.authors || [])
      .map((a) => normalizeAuthorName(a.name || ""))
      .filter(Boolean);

    const language = book.languages?.length
      ? normalizeToIsoLanguage(book.languages[0])
      : undefined;

    matches.push({
      format: "epub",
      source: "gutendex",
      label: `Free EPUB · Project Gutenberg${languageLabelSuffix(language)}`,
      downloadUrl: epubUrl.replace(/^http:\/\//i, "https://"),
      title: book.title?.trim(),
      authors,
      ...(language ? { language } : {})
    });
  }

  return matches;
}

/**
 * Searches Gutendex within one shared deadline (at most 1 retry on fast transient errors;
 * never launches a retry once the shared budget or parent AbortSignal expires).
 */
export async function searchGutendex(
  query: string,
  timeoutMs = 2400,
  parentSignal?: AbortSignal
): Promise<EbookMatch[]> {
  if (!query.trim() || parentSignal?.aborted) return [];
  const url = `https://gutendex.com/books/?search=${encodeURIComponent(query.trim())}`;
  const budget = createBudgetSignal(timeoutMs, parentSignal);

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (budget.signal.aborted || budget.remainingMs() < 20) {
        return [];
      }
      try {
        const res = await fetch(url, { signal: budget.signal });
        if (!res.ok) continue;
        const data = (await res.json()) as { results?: GutendexBook[] };
        return parseGutendexPayload(data).slice(0, 6);
      } catch {
        if (budget.signal.aborted) return [];
        continue;
      }
    }
    return [];
  } finally {
    budget.cleanup();
  }
}

/**
 * Pure parser for Standard Ebooks public /ebooks?query=... Schema.org HTML catalog pages.
 * Builds direct ?source=download EPUB URLs that stream real EPUB archives anonymously.
 */
export function parseStandardEbooksCatalogHtml(html: string): EbookMatch[] {
  const matches: EbookMatch[] = [];
  const seen = new Set<string>();
  const itemRegex =
    /<li\b[^>]*\btypeof=["']schema:Book["'][^>]*>([\s\S]*?)<\/li>/gi;
  let itemMatch: RegExpExecArray | null;

  while ((itemMatch = itemRegex.exec(html)) !== null) {
    const fullItem = itemMatch[0];
    const inner = itemMatch[1];
    const openTag = /^<li\b[^>]*>/i.exec(fullItem)?.[0] || "";
    if (
      /\b(?:not-pd|in-progress|wanted)\b/i.test(openTag) ||
      /\bplaceholder-cover\b/i.test(inner)
    ) {
      continue;
    }

    const aboutMatch = /\babout=["']\/ebooks\/([^"'?#]+)["']/i.exec(fullItem);
    if (!aboutMatch) continue;
    const segments = aboutMatch[1]
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);
    if (
      segments.length < 2 ||
      !segments.every((s) => /^[a-z0-9_-]+$/i.test(s))
    ) {
      continue;
    }
    const ebookPath = segments.join("/");
    if (seen.has(ebookPath)) continue;

    const imgMatch =
      /<img\b[^>]*src=["'](\/images\/covers\/[^"']+)["']/i.exec(inner);
    if (!imgMatch) continue;
    const coverUrl = `https://standardebooks.org${decodeXmlEntities(imgMatch[1])}`;

    const titleMatch =
      /<a\b[^>]*href=["']\/ebooks\/[^"']+["'][^>]*>\s*<span\b[^>]*property=["']schema:name["'][^>]*>([\s\S]*?)<\/span>/i.exec(
        inner
      );
    const title = titleMatch
      ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, "")).trim()
      : "";
    if (!title) continue;

    const authors: string[] = [];
    const authorBlockRegex =
      /<p\b[^>]*property=["']schema:author["'][^>]*>([\s\S]*?)<\/p>/gi;
    let abMatch: RegExpExecArray | null;
    while ((abMatch = authorBlockRegex.exec(inner)) !== null) {
      const nameRegex =
        /<span\b[^>]*property=["']schema:name["'][^>]*>([\s\S]*?)<\/span>/gi;
      let nMatch: RegExpExecArray | null;
      while ((nMatch = nameRegex.exec(abMatch[1])) !== null) {
        const cleaned = normalizeAuthorName(
          decodeHtmlEntities(nMatch[1].replace(/<[^>]+>/g, ""))
        );
        if (cleaned) authors.push(cleaned);
      }
    }

    const fileStem = segments.join("_");
    const downloadUrl = `https://standardebooks.org/ebooks/${ebookPath}/downloads/${fileStem}.epub?source=download`;
    seen.add(ebookPath);
    matches.push({
      format: "epub",
      source: "standard_ebooks",
      label: "Free EPUB · Standard Ebooks (EPUB)",
      downloadUrl,
      title,
      authors,
      coverUrl
    });
  }

  return matches;
}

export async function searchStandardEbooks(
  query: string,
  timeoutMs = 2400,
  parentSignal?: AbortSignal
): Promise<EbookMatch[]> {
  if (!query.trim() || parentSignal?.aborted) return [];
  const budget = createBudgetSignal(timeoutMs, parentSignal);
  try {
    const encoded = encodeURIComponent(query.trim());
    const creds = (process.env.SE_OPDS_CREDENTIALS || "").trim();
    if (creds) {
      const opdsUrl = `https://standardebooks.org/feeds/opds/all?query=${encoded}`;
      const opdsRes = await fetch(opdsUrl, {
        signal: budget.signal,
        headers: {
          Accept: "application/atom+xml, application/opds+json, text/xml",
          Authorization: `Basic ${Buffer.from(creds).toString("base64")}`
        }
      });
      if (opdsRes.ok) {
        const text = await opdsRes.text();
        return parseOpdsFeed(
          text,
          opdsUrl,
          "standard_ebooks",
          "Free EPUB · Standard Ebooks"
        ).slice(0, 4);
      }
    }

    const catalogUrl = `https://standardebooks.org/ebooks?query=${encoded}`;
    const htmlRes = await fetch(catalogUrl, {
      signal: budget.signal,
      headers: { Accept: "text/html,application/xhtml+xml" }
    });
    if (!htmlRes.ok) return [];
    const html = await htmlRes.text();
    return parseStandardEbooksCatalogHtml(html).slice(0, 4);
  } catch {
    return [];
  } finally {
    budget.cleanup();
  }
}

export async function searchPersonalOpds(
  opdsUrl: string,
  query: string,
  timeoutMs = 2600,
  parentSignal?: AbortSignal
): Promise<EbookMatch[]> {
  if (!opdsUrl.trim() || !query.trim() || parentSignal?.aborted) return [];
  let targetUrl: string;
  try {
    const parsed = new URL(opdsUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isBlockedMetadataHost(parsed.hostname)) return [];
    if (parsed.toString().includes("{searchTerms}")) {
      targetUrl = parsed
        .toString()
        .replace("{searchTerms}", encodeURIComponent(query.trim()));
    } else {
      parsed.searchParams.set("query", query.trim());
      targetUrl = parsed.toString();
    }
  } catch {
    return [];
  }

  try {
    const buf = await fetchApprovedRemoteBuffer(targetUrl, {
      configuredOpdsUrl: opdsUrl.trim(),
      maxBytes: 2 * 1024 * 1024,
      timeoutMs,
      signal: parentSignal,
      headers: {
        Accept:
          "application/atom+xml, application/opds+json, application/xml, text/xml"
      }
    });
    const text = buf.toString("utf8");
    return parseOpdsFeed(
      text,
      targetUrl,
      "personal_opds",
      "Personal OPDS"
    ).slice(0, 6);
  } catch {
    return [];
  }
}

export function deriveOpdsBrowseUrls(opdsUrl: string): string[] {
  const raw = opdsUrl.trim().replace(/\{searchTerms\}/gi, "");
  if (!raw) return [];
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return [];
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
  if (isBlockedMetadataHost(parsed.hostname)) return [];

  parsed.searchParams.delete("query");
  parsed.searchParams.delete("q");
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const candidates: string[] = [];

  const pushUnique = (u: string) => {
    if (!candidates.includes(u)) candidates.push(u);
  };

  if (/\/opds\/search$/i.test(cleanPath)) {
    const baseOpds = cleanPath.replace(/\/search$/i, "");
    pushUnique(`${parsed.origin}${baseOpds}/new`);
    pushUnique(`${parsed.origin}${baseOpds}/books`);
  } else if (/\/opds$/i.test(cleanPath)) {
    pushUnique(`${parsed.origin}${cleanPath}/new`);
    pushUnique(`${parsed.origin}${cleanPath}/books`);
  }

  pushUnique(parsed.toString());
  return candidates;
}

export async function browsePersonalOpds(
  opdsUrl: string,
  limit = 100,
  timeoutMs = 4000
): Promise<EbookMatch[]> {
  const candidates = deriveOpdsBrowseUrls(opdsUrl);
  if (candidates.length === 0) return [];

  const deadline = Date.now() + timeoutMs;
  for (const targetUrl of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 50) break;
    try {
      const buf = await fetchApprovedRemoteBuffer(targetUrl, {
        configuredOpdsUrl: opdsUrl.trim(),
        maxBytes: 2 * 1024 * 1024,
        timeoutMs: remaining,
        headers: {
          Accept:
            "application/atom+xml, application/opds+json, application/xml, text/xml"
        }
      });
      const items = parseOpdsFeed(
        buf.toString("utf8"),
        targetUrl,
        "personal_opds",
        "Personal OPDS"
      );
      if (items.length > 0) {
        return items.slice(0, limit);
      }
    } catch {
      // try next candidate URL
    }
  }
  return [];
}

export function buildInternetArchiveMatch(
  iaId: string,
  title?: string,
  authors?: string[]
): EbookMatch {
  const safeIa = encodeURIComponent(iaId.trim());
  return {
    format: "pdf",
    source: "internet_archive",
    label: "Open PDF · Internet Archive",
    downloadUrl: `https://archive.org/download/${safeIa}/${safeIa}.pdf`,
    title,
    authors
  };
}

const FALLBACK_SOURCE_META: Record<EbookMatch["source"], SourceMetaEntry> = {
  personal_opds: {
    priority: 0,
    synopsis: "Found directly on your configured Personal OPDS library server.",
    confidenceNote: "Direct match from your Personal OPDS library"
  },
  standard_ebooks: {
    priority: 10,
    synopsis: "Curated public-domain edition from Standard Ebooks.",
    confidenceNote: "Public-domain edition via Standard Ebooks"
  },
  gutendex: {
    priority: 20,
    synopsis: "Public-domain edition from Project Gutenberg.",
    confidenceNote: "Public-domain edition via Project Gutenberg"
  },
  openstax: {
    priority: 30,
    synopsis: "Peer-reviewed open textbook from OpenStax.",
    confidenceNote: "Open textbook via OpenStax"
  },
  mit_ocw: {
    priority: 40,
    synopsis: "Open course textbook from MIT OpenCourseWare.",
    confidenceNote: "Open textbook via MIT OpenCourseWare"
  },
  open_textbook_library: {
    priority: 50,
    synopsis: "Faculty-reviewed open textbook from the Open Textbook Library.",
    confidenceNote: "Open textbook via Open Textbook Library"
  },
  wikisource: {
    priority: 60,
    synopsis: "Public-domain edition exported from Wikisource.",
    confidenceNote: "Public-domain edition via Wikisource"
  },
  internet_archive: {
    priority: 70,
    synopsis: "DRM-free open-access edition from the Internet Archive.",
    confidenceNote: "DRM-free edition via Internet Archive"
  },
  bne_digital: {
    priority: 71,
    synopsis:
      "Open-access Spanish public-domain edition from Biblioteca Nacional de España.",
    confidenceNote: "Public-domain edition via BNE Digital"
  },
  gallica: {
    priority: 72,
    synopsis:
      "Open-access French public-domain edition from Gallica (Bibliothèque nationale de France).",
    confidenceNote: "Public-domain edition via Gallica (BnF)"
  },
  manybooks: {
    priority: 73,
    synopsis: "Free public-domain edition harvested from ManyBooks.",
    confidenceNote: "Public-domain edition via ManyBooks"
  },
  feedbooks: {
    priority: 74,
    synopsis: "Public-domain EPUB edition from Feedbooks Public Domain.",
    confidenceNote: "Public-domain edition via Feedbooks"
  },
  catalog_index: {
    priority: 75,
    synopsis: "Open-access edition from the local harvested catalog index.",
    confidenceNote: "Open-access edition via local catalog index"
  },
  doab: {
    priority: 80,
    synopsis:
      "Open-access edition from the Directory of Open Access Books (DOAB / OAPEN).",
    confidenceNote: "Open-access edition via DOAB / OAPEN"
  },
  zlib: {
    priority: 90,
    synopsis: "Ebook edition from Z-Library.",
    confidenceNote: "Catalog match via Z-Library"
  },
  welib: {
    priority: 95,
    synopsis: "Ebook edition from WeLib.",
    confidenceNote: "Catalog match via WeLib"
  },
  libgen: {
    priority: 100,
    synopsis: "Ebook edition from Library Genesis.",
    confidenceNote: "Catalog match via LibGen"
  }
};

/**
 * Single source of truth for source priority and metadata: reads config/sources.yaml
 * first and falls back to static defaults only for non-YAML built-ins (personal_opds, catalog_index).
 */
export function resolveSourceMeta(match: EbookMatch): SourceMetaEntry {
  const fallback = FALLBACK_SOURCE_META[match.source];
  const registryId = match.registrySourceId ?? match.source;
  try {
    const record = getSourceRecord(registryId);
    if (record) {
      return {
        priority: record.priority,
        synopsis: record.synopsis ?? fallback.synopsis,
        confidenceNote: record.confidence_note ?? fallback.confidenceNote
      };
    }
  } catch {
    // Fall back to static metadata if registry cannot be read
  }
  return fallback;
}

export function promoteUnmatchedLegalMatches(
  candidates: BookSearchCandidate[],
  discovered: EbookMatch[],
  maxTotal = 12,
  rawQuery = ""
): BookSearchCandidate[] {
  return promoteUnmatchedEbookMatches(
    candidates,
    discovered,
    resolveSourceMeta,
    maxTotal,
    rawQuery
  );
}

function safeSearchCatalogIndex(query: string, limit = 8): EbookMatch[] {
  try {
    return searchCatalogIndex(query, limit);
  } catch {
    return [];
  }
}

function safeIsRegistryEnabled(sourceId: string): boolean {
  try {
    return isRegistrySourceEnabled(sourceId);
  } catch {
    return true;
  }
}

/**
 * Discovers downloadable ebooks across Personal OPDS, open-access catalogs,
 * local SQLite FTS5 catalog_index, and registry-gated shadow connectors
 * under one shared AbortSignal budget (zero leaked retries after return).
 */
export async function discoverLegalEbooks(
  query: string,
  opdsUrl?: string,
  deadlineMs = 4500,
  parentSignal?: AbortSignal
): Promise<EbookMatch[]> {
  if (!query.trim() || parentSignal?.aborted) return [];

  const budget = createBudgetSignal(deadlineMs, parentSignal);
  const cap = (ms: number) => Math.max(100, Math.min(ms, deadlineMs));
  const catalogIndexed = safeSearchCatalogIndex(query, 8);

  const runAdapter = (fn: () => Promise<EbookMatch[]>): Promise<EbookMatch[]> =>
    fn().catch(() => []);

  try {
    const [
      gutendex,
      standard,
      internetArchive,
      wikisource,
      openStax,
      mitOcw,
      openTextbooks,
      personal,
      zlib,
      welib,
      libgen
    ] = await Promise.all([
      safeIsRegistryEnabled("gutendex")
        ? runAdapter(() => searchGutendex(query, cap(2400), budget.signal))
        : Promise.resolve([]),
      safeIsRegistryEnabled("standard_ebooks")
        ? runAdapter(() => searchStandardEbooks(query, cap(2400), budget.signal))
        : Promise.resolve([]),
      safeIsRegistryEnabled("internet_archive")
        ? runAdapter(() =>
            searchInternetArchive(query, cap(2400), budget.signal)
          )
        : Promise.resolve([]),
      safeIsRegistryEnabled("wikisource")
        ? runAdapter(() => searchWikisource(query, cap(2400), budget.signal))
        : Promise.resolve([]),
      safeIsRegistryEnabled("openstax")
        ? runAdapter(() => searchOpenStax(query, cap(2400), budget.signal))
        : Promise.resolve([]),
      safeIsRegistryEnabled("mit_ocw")
        ? runAdapter(() => searchMitOcw(query, cap(2400), budget.signal))
        : Promise.resolve([]),
      safeIsRegistryEnabled("open_textbook_library")
        ? runAdapter(() =>
            searchOpenTextbookLibrary(query, cap(2400), budget.signal)
          )
        : Promise.resolve([]),
      opdsUrl
        ? runAdapter(() =>
            searchPersonalOpds(opdsUrl, query, cap(2600), budget.signal)
          )
        : Promise.resolve([]),
      safeIsRegistryEnabled("zlib")
        ? runAdapter(() => searchZlib(query, cap(2500), budget.signal))
        : Promise.resolve([]),
      safeIsRegistryEnabled("welib")
        ? runAdapter(() => searchWelib(query, cap(2500), budget.signal))
        : Promise.resolve([]),
      safeIsRegistryEnabled("libgen")
        ? runAdapter(() => searchLibgen(query, cap(4000), budget.signal))
        : Promise.resolve([])
    ]);

    return [
      ...personal,
      ...standard,
      ...gutendex,
      ...openStax,
      ...mitOcw,
      ...openTextbooks,
      ...wikisource,
      ...internetArchive,
      ...catalogIndexed,
      ...zlib.slice(0, 10),
      ...welib.slice(0, 10),
      ...libgen.slice(0, 10)
    ];
  } finally {
    budget.cleanup();
  }
}
