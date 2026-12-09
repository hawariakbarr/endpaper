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
import { searchOceanOfPdf } from "@/lib/ebook-sources/oceanofpdf";
import {
  searchInternetArchive,
  searchOpenStax,
  searchOpenTextbookLibrary,
  searchWikisource
} from "@/lib/ebook-sources/open-catalogs";
import { languageLabelSuffix, normalizeToIsoLanguage } from "@/lib/language";

interface GutendexBook {
  id: number;
  title?: string;
  authors?: Array<{ name?: string }>;
  languages?: string[];
  formats?: Record<string, string>;
}

function normalizeMatchKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/\bvol(?:ume)?\.?\s*(\d+)\b/g, "vol $1")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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

function detectFormatFromMimeOrHref(mime: string, href: string): EbookFormat | null {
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
    const authorRegex = /<author[^>]*>[\s\S]*?<name[^>]*>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi;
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
      if (relAttr && !relAttr.includes("acquisition") && !typeAttr.includes("epub") && !typeAttr.includes("pdf")) {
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

export async function searchGutendex(
  query: string,
  timeoutMs = 2400
): Promise<EbookMatch[]> {
  if (!query.trim()) return [];
  const url = `https://gutendex.com/books/?search=${encodeURIComponent(query.trim())}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) continue;
      const data = (await res.json()) as { results?: GutendexBook[] };
      return parseGutendexPayload(data).slice(0, 6);
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }
  return [];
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
  timeoutMs = 2400
): Promise<EbookMatch[]> {
  if (!query.trim()) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const encoded = encodeURIComponent(query.trim());
    const creds = (process.env.SE_OPDS_CREDENTIALS || "").trim();
    if (creds) {
      const opdsUrl = `https://standardebooks.org/feeds/opds/all?query=${encoded}`;
      const opdsRes = await fetch(opdsUrl, {
        signal: controller.signal,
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
      signal: controller.signal,
      headers: { Accept: "text/html,application/xhtml+xml" }
    });
    if (!htmlRes.ok) return [];
    const html = await htmlRes.text();
    return parseStandardEbooksCatalogHtml(html).slice(0, 4);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchPersonalOpds(
  opdsUrl: string,
  query: string,
  timeoutMs = 2600
): Promise<EbookMatch[]> {
  if (!opdsUrl.trim() || !query.trim()) return [];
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

  for (const targetUrl of candidates) {
    try {
      const buf = await fetchApprovedRemoteBuffer(targetUrl, {
        configuredOpdsUrl: opdsUrl.trim(),
        maxBytes: 2 * 1024 * 1024,
        timeoutMs,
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

const APPROVED_DOAB_DOWNLOAD_HOSTS = new Set([
  "directory.doabooks.org",
  "library.oapen.org"
]);

function isApprovedDoabDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" &&
      APPROVED_DOAB_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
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

interface DoabItemShape {
  handle?: string;
  name?: string;
  metadata?: Array<{ key?: string; value?: string }>;
  bitstreams?: Array<{
    name?: string;
    mimeType?: string;
    retrieveLink?: string;
    url?: string;
  }>;
}

/**
 * Pure parser for DOAB (Directory of Open Access Books) REST search payloads.
 * Strictly keeps only HTTPS EPUB/PDF downloads hosted on allowlisted DOAB/OAPEN domains.
 */
export function parseDoabPayload(payload: unknown): EbookMatch[] {
  const items: DoabItemShape[] = Array.isArray(payload)
    ? (payload as DoabItemShape[])
    : payload &&
        typeof payload === "object" &&
        Array.isArray((payload as { items?: unknown }).items)
      ? ((payload as { items: DoabItemShape[] }).items)
      : [];

  const matches: EbookMatch[] = [];

  for (const item of items) {
    const meta = Array.isArray(item.metadata) ? item.metadata : [];
    const getMetaValues = (...keys: string[]) =>
      meta
        .filter(
          (m) =>
            typeof m?.key === "string" &&
            typeof m?.value === "string" &&
            keys.includes(m.key.toLowerCase())
        )
        .map((m) => m.value!.trim())
        .filter(Boolean);

    const title =
      getMetaValues("dc.title")[0] ||
      (typeof item.name === "string" ? item.name.trim() : "");
    if (!title) continue;

    const rawAuthors = getMetaValues(
      "dc.contributor.author",
      "dc.contributor.editor"
    );
    const authors = rawAuthors
      .map(normalizeAuthorName)
      .filter(Boolean)
      .slice(0, 3);

    const yearRaw = getMetaValues("dc.date.issued", "dc.date")[0];
    const language = normalizeToIsoLanguage(getMetaValues("dc.language")[0]);
    const yearMatch = yearRaw?.match(/\b(1\d{3}|20\d{2})\b/);
    const publishedYear = yearMatch ? Number(yearMatch[1]) : undefined;

    const abstractRaw = getMetaValues("dc.description.abstract")[0];
    const synopsis = abstractRaw
      ? abstractRaw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500)
      : undefined;

    const isbnRaw = getMetaValues(
      "oapen.identifier.isbn",
      "dc.identifier.isbn",
      "dc.identifier"
    )
      .map((v) => v.replace(/[^0-9Xx]/g, ""))
      .find((d) => d.length === 13 || d.length === 10);

    const categories = Array.from(
      new Set(
        getMetaValues(
          "dc.subject.other",
          "dc.subject",
          "dc.subject.classification"
        )
      )
    ).slice(0, 4);

    // Collect allowlisted bitstreams first (prefer EPUB if available, otherwise PDF)
    const candidateLinks: Array<{ format: EbookFormat; url: string }> = [];
    for (const bs of Array.isArray(item.bitstreams) ? item.bitstreams : []) {
      const rawHref = (bs.retrieveLink || bs.url || "").trim();
      if (!rawHref) continue;
      const resolved = resolveHref(rawHref, "https://directory.doabooks.org/");
      if (!resolved || !isApprovedDoabDownloadUrl(resolved)) continue;
      const format = detectFormatFromMimeOrHref(
        bs.mimeType || "",
        `${bs.name || ""} ${resolved}`
      );
      if (!format) continue;
      candidateLinks.push({ format, url: resolved });
    }

    // Also inspect direct OAPEN/DOAB bitstream URLs present in metadata fields
    if (candidateLinks.length === 0) {
      for (const m of meta) {
        if (typeof m?.value !== "string") continue;
        const val = m.value.trim();
        if (!/^https?:\/\//i.test(val)) continue;
        if (!isApprovedDoabDownloadUrl(val)) continue;
        const format = detectFormatFromMimeOrHref("", val);
        if (!format) continue;
        candidateLinks.push({ format, url: val });
      }
    }

    if (candidateLinks.length === 0) continue;

    candidateLinks.sort((a, b) =>
      a.format === b.format ? 0 : a.format === "epub" ? -1 : 1
    );
    const chosen = candidateLinks[0];
    matches.push({
      format: chosen.format,
      source: "doab",
      label: `Open ${chosen.format.toUpperCase()} · DOAB / OAPEN${languageLabelSuffix(language)}`,
      downloadUrl: chosen.url,
      title,
      authors: authors.length ? authors : ["Unknown Author"],
      ...(synopsis ? { synopsis } : {}),
      ...(publishedYear ? { publishedYear } : {}),
      ...(language ? { language } : {}),
      ...(isbnRaw ? { isbn: isbnRaw } : {}),
      ...(categories.length > 0 ? { categories } : {})
    });
  }

  return matches;
}

export async function searchDoab(
  _query: string,
  _timeoutMs = 2500
): Promise<EbookMatch[]> {
  // Short-circuited (2026-11-29): DOAB /rest/* endpoints return HTTP 403 ("address not allowed")
  // and OAPEN /bitstream/* downloads are gated behind an Anubis anti-bot PoW challenge (403),
  // making server-side ebook attach impossible without shipping broken chips.
  return [];
}

export function isOceanOfPdfEnabled(): boolean {
  const raw = (process.env.OCEANOFPDF_ENABLED || "").trim().toLowerCase();
  return raw === "1" || raw === "true";
}

function matchDedupKey(match: Pick<EbookMatch, "downloadUrl" | "format">): string {
  return `${match.downloadUrl}::${match.format}`;
}

const LEGAL_SOURCE_PRIORITY: Record<EbookMatch["source"], number> = {
  personal_opds: 0,
  standard_ebooks: 1,
  doab: 2,
  gutendex: 3,
  openstax: 4,
  open_textbook_library: 5,
  wikisource: 6,
  internet_archive: 7,
  zlib: 8,
  welib: 9,
  libgen: 10,
  oceanofpdf: 11
};

function defaultSynopsisForLegalSource(source: EbookMatch["source"]): string {
  switch (source) {
    case "personal_opds":
      return "Found directly on your configured Personal OPDS library server.";
    case "doab":
      return "Open-access edition from the Directory of Open Access Books (DOAB / OAPEN).";
    case "standard_ebooks":
      return "Curated public-domain edition from Standard Ebooks.";
    case "gutendex":
      return "Public-domain edition from Project Gutenberg.";
    case "internet_archive":
      return "DRM-free open-access edition from the Internet Archive.";
    case "wikisource":
      return "Public-domain edition exported from Wikisource.";
    case "openstax":
      return "Peer-reviewed open textbook from OpenStax.";
    case "open_textbook_library":
      return "Faculty-reviewed open textbook from the Open Textbook Library.";
    case "zlib":
      return "Ebook edition from Z-Library.";
    case "welib":
      return "Ebook edition from WeLib.";
    case "libgen":
      return "Ebook edition from Library Genesis.";
    case "oceanofpdf":
      return "Ebook edition from OceanofPDF (aggregator — verify edition).";
    default:
      return "Open-access edition ready for Endpaper's built-in reader.";
  }
}

function confidenceNoteForLegalSource(source: EbookMatch["source"]): string {
  switch (source) {
    case "personal_opds":
      return "Direct match from your Personal OPDS library";
    case "doab":
      return "Open-access edition via DOAB / OAPEN";
    case "standard_ebooks":
      return "Public-domain edition via Standard Ebooks";
    case "gutendex":
      return "Public-domain edition via Project Gutenberg";
    case "internet_archive":
      return "DRM-free edition via Internet Archive";
    case "wikisource":
      return "Public-domain edition via Wikisource";
    case "openstax":
      return "Open textbook via OpenStax";
    case "open_textbook_library":
      return "Open textbook via Open Textbook Library";
    case "zlib":
      return "Catalog match via Z-Library";
    case "welib":
      return "Catalog match via WeLib";
    case "libgen":
      return "Catalog match via LibGen";
    case "oceanofpdf":
      return "OceanofPDF (aggregator — verify edition)";
    default:
      return "Open-access catalog match";
  }
}

/**
 * Promotes unmatched Personal OPDS (first priority) and approved open-access catalog
 * matches into standalone selectable BookSearchCandidate cards so books absent from
 * Google Books / Open Library still appear in Add Book search.
 */
export function promoteUnmatchedLegalMatches(
  candidates: BookSearchCandidate[],
  discovered: EbookMatch[],
  maxTotal = 12
): BookSearchCandidate[] {
  if (discovered.length === 0) return candidates.slice(0, maxTotal);

  const attachedUrls = new Set<string>();
  const existingKeys = new Set<string>();
  for (const c of candidates) {
    existingKeys.add(
      `${normalizeMatchKey(c.title)}::${normalizeMatchKey(c.authors[0] || "")}`
    );
    for (const m of c.ebookMatches || []) {
      attachedUrls.add(matchDedupKey(m));
    }
  }

  const ordered = [...discovered].sort(
    (a, b) =>
      (LEGAL_SOURCE_PRIORITY[a.source] ?? 9) -
      (LEGAL_SOURCE_PRIORITY[b.source] ?? 9)
  );

  const grouped = new Map<string, BookSearchCandidate>();
  let idx = 0;

  for (const match of ordered) {
    if (attachedUrls.has(matchDedupKey(match))) continue;
    const title = match.title?.trim();
    if (!title) continue;
    const authors =
      match.authors && match.authors.length > 0
        ? match.authors
        : ["Unknown Author"];
    const key = `${normalizeMatchKey(title)}::${normalizeMatchKey(authors[0] || "")}`;
    if (existingKeys.has(key)) continue;

    const existingGroup = grouped.get(key);
    if (existingGroup) {
      const existingMatches = existingGroup.ebookMatches || [];
      if (
        !existingMatches.some((m) => matchDedupKey(m) === matchDedupKey(match))
      ) {
        existingGroup.ebookMatches = [...existingMatches, match].slice(0, 3);
      }
      continue;
    }

    const candidateSource: BookSearchCandidate["source"] = match.source;

    grouped.set(key, {
      id: `legal-${match.source}-${idx++}`,
      title,
      authors,
      synopsis: match.synopsis || defaultSynopsisForLegalSource(match.source),
      publishedYear: match.publishedYear,
      isbn: match.isbn,
      categories: match.categories || [],
      coverUrl:
        match.coverUrl ||
        (match.isbn
          ? `https://covers.openlibrary.org/b/isbn/${match.isbn}-L.jpg`
          : undefined),
      source: candidateSource,
      confidenceNote: confidenceNoteForLegalSource(match.source),
      ebookMatches: [match]
    });
  }

  const standaloneAll = Array.from(grouped.values());
  const personalStandalone = standaloneAll.filter(
    (c) => c.source === "personal_opds"
  );
  const publicStandalone = standaloneAll.filter(
    (c) => c.source !== "personal_opds"
  );

  // Reserve space for standalone legal hits (Personal OPDS first, plus up to 3 public open-access hits)
  // so 10 unattached Google/OpenLibrary hits never starve DOAB / Standard Ebooks / Personal OPDS results.
  const reservedPublic = Math.min(publicStandalone.length, 3);
  const reservedPersonal = Math.min(personalStandalone.length, 4);
  const catalogBudget = Math.max(
    4,
    maxTotal - reservedPersonal - reservedPublic
  );
  const trimmedCatalog = candidates.slice(0, catalogBudget);

  return [
    ...personalStandalone.slice(0, reservedPersonal),
    ...trimmedCatalog,
    ...publicStandalone
  ].slice(0, maxTotal);
}

const ANTHOLOGY_TITLE_PATTERNS: RegExp[] = [
  /\bcomplete\s+(?:collection|series|trilogy|saga|set|works|novels|books)\b/i,
  /\b(?:box(?:ed)?\s*set|omnibus|anthology|compendium|bundle)\b/i,
  /\ball\s+\d+\s+books?\b/i,
  /\b\d+\s*[-\s]?\s*book\s+(?:set|collection|bundle|series|box)\b/i,
  /\b(?:books?|vols?\.?|volumes?)\s*\d+\s*(?:-|–|—|to|&|\+)\s*\d+\b/i,
  /\(\s*1\s*(?:-|–|—|to)\s*(?:[2-9]|1\d|20)\s*\)/i
];

function isAnthologyOrCollectionTitle(rawTitle: string): boolean {
  return ANTHOLOGY_TITLE_PATTERNS.some((re) => re.test(rawTitle));
}

function extractBaseTitle(rawTitle: string): string {
  const withoutParens = rawTitle
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ");
  const beforeSubtitle = withoutParens.split(/\s*(?::|—|–|\s-\s)\s*/)[0] || withoutParens;
  return normalizeMatchKey(beforeSubtitle);
}

function scoreTitleMatch(
  rawCandidateTitle: string,
  rawMatchTitle: string
): number {
  const cTitle = normalizeMatchKey(rawCandidateTitle);
  const mTitle = normalizeMatchKey(rawMatchTitle);
  if (!cTitle || !mTitle) return 0;

  if (
    isAnthologyOrCollectionTitle(rawCandidateTitle) !==
    isAnthologyOrCollectionTitle(rawMatchTitle)
  ) {
    return 0;
  }

  if (mTitle === cTitle) return 100;

  const cBase = extractBaseTitle(rawCandidateTitle);
  const mBase = extractBaseTitle(rawMatchTitle);
  if (cBase.length >= 3 && mBase === cBase) return 90;

  const cTokens = cTitle.split(" ");
  const mTokens = mTitle.split(" ");
  const cBaseTokens = cBase ? cBase.split(" ") : [];
  const mBaseTokens = mBase ? mBase.split(" ") : [];

  if (
    cBase.length >= 5 &&
    mTitle.startsWith(`${cBase} `) &&
    mTokens.length - cBaseTokens.length <= 4
  ) {
    return 75;
  }

  if (
    mBase.length >= 5 &&
    cTitle.startsWith(`${mBase} `) &&
    mBaseTokens.length / cTokens.length >= 0.75
  ) {
    return 70;
  }

  return 0;
}

/**
 * Matches discovered legal open-access / Personal OPDS ebook links onto
 * search candidates by normalized title (and author overlap when available).
 */
export function attachEbookMatchesToCandidates(
  candidates: BookSearchCandidate[],
  discovered: EbookMatch[]
): BookSearchCandidate[] {
  if (discovered.length === 0) return candidates;

  return candidates.map((candidate) => {
    const cAuthor = normalizeMatchKey(candidate.authors[0] || "");
    const existing = candidate.ebookMatches ? [...candidate.ebookMatches] : [];
    const seenKeys = new Set(existing.map((m) => matchDedupKey(m)));
    const scoredNew: Array<{ match: EbookMatch; score: number; order: number }> = [];

    for (let i = 0; i < discovered.length; i++) {
      const match = discovered[i];
      const dedupKey = matchDedupKey(match);
      if (seenKeys.has(dedupKey)) continue;
      if (!match.title) continue;

      const score = scoreTitleMatch(candidate.title, match.title);
      if (score === 0) continue;

      const mAuthor = normalizeMatchKey(match.authors?.[0] || "");
      const authorCompatible =
        !cAuthor ||
        cAuthor === "unknown author" ||
        !mAuthor ||
        mAuthor.includes(cAuthor.split(" ").pop() || "") ||
        cAuthor.includes(mAuthor.split(" ").pop() || "");
      if (!authorCompatible) continue;

      scoredNew.push({ match, score, order: i });
      seenKeys.add(dedupKey);
    }

    scoredNew.sort((a, b) => b.score - a.score || a.order - b.order);

    const diversifiedNew: EbookMatch[] = [];
    let idx = 0;
    while (idx < scoredNew.length) {
      const tierScore = scoredNew[idx].score;
      const tier: EbookMatch[] = [];
      while (idx < scoredNew.length && scoredNew[idx].score === tierScore) {
        tier.push(scoredNew[idx].match);
        idx += 1;
      }
      const seenTierSources = new Set<EbookMatch["source"]>();
      const overflow: EbookMatch[] = [];
      for (const match of tier) {
        if (!seenTierSources.has(match.source)) {
          seenTierSources.add(match.source);
          diversifiedNew.push(match);
        } else {
          overflow.push(match);
        }
      }
      diversifiedNew.push(...overflow);
    }

    const combined = [...existing, ...diversifiedNew];

    return combined.length > 0
      ? { ...candidate, ebookMatches: combined.slice(0, 3) }
      : candidate;
  });
}

function withSourceDeadline<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T | (() => T),
  onTimeout?: () => void
): Promise<T> {
  const resolveFallback = () =>
    typeof fallback === "function" ? (fallback as () => T)() : fallback;
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        onTimeout?.();
        resolve(resolveFallback());
      }
    }, ms);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(resolveFallback());
        }
      });
  });
}

export async function discoverLegalEbooks(
  query: string,
  opdsUrl?: string,
  deadlineMs = 4500
): Promise<EbookMatch[]> {
  const cap = (ms: number) => Math.max(100, Math.min(ms, deadlineMs));
  const oceanController = isOceanOfPdfEnabled() ? new AbortController() : null;
  const collectedOcean: EbookMatch[] = [];
  const [
    gutendex,
    standard,
    doab,
    internetArchive,
    wikisource,
    openStax,
    openTextbooks,
    personal,
    zlib,
    welib,
    libgen,
    oceanofpdf
  ] = await Promise.all([
    withSourceDeadline(searchGutendex(query, cap(2400)), deadlineMs, []),
    withSourceDeadline(searchStandardEbooks(query, cap(2400)), deadlineMs, []),
    withSourceDeadline(searchDoab(query, cap(2500)), deadlineMs, []),
    withSourceDeadline(searchInternetArchive(query, cap(2400)), deadlineMs, []),
    withSourceDeadline(searchWikisource(query, cap(2400)), deadlineMs, []),
    withSourceDeadline(searchOpenStax(query, cap(2400)), deadlineMs, []),
    withSourceDeadline(
      searchOpenTextbookLibrary(query, cap(2400)),
      deadlineMs,
      []
    ),
    opdsUrl
      ? withSourceDeadline(searchPersonalOpds(opdsUrl, query, cap(2600)), deadlineMs, [])
      : Promise.resolve([]),
    withSourceDeadline(searchZlib(query, cap(2500)), deadlineMs, []),
    withSourceDeadline(searchWelib(query, cap(2500)), deadlineMs, []),
    withSourceDeadline(searchLibgen(query, cap(4000)), deadlineMs, []),
    oceanController
      ? withSourceDeadline(
          searchOceanOfPdf(query, {
            signal: oceanController.signal,
            limit: 6,
            onMatch: (match) => collectedOcean.push(match)
          }),
          deadlineMs,
          () => collectedOcean.slice(0, 10),
          () => oceanController.abort()
        )
      : Promise.resolve([])
  ]);

  return [
    ...personal,
    ...standard,
    ...doab,
    ...gutendex,
    ...openStax,
    ...openTextbooks,
    ...wikisource,
    ...internetArchive,
    ...zlib.slice(0, 10),
    ...welib.slice(0, 10),
    ...libgen.slice(0, 10),
    ...oceanofpdf.slice(0, 10)
  ];
}
