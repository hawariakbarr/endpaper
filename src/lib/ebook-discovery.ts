import type {
  BookSearchCandidate,
  EbookFormat,
  EbookMatch
} from "@/types/library";
import {
  fetchApprovedRemoteBuffer,
  isBlockedMetadataHost
} from "@/lib/ebook-storage";

interface GutendexBook {
  id: number;
  title?: string;
  authors?: Array<{ name?: string }>;
  formats?: Record<string, string>;
}

function normalizeMatchKey(value: string): string {
  return value
    .toLowerCase()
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
        authors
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
      .map((a) => {
        const raw = (a.name || "").trim();
        // Gutendex often formats authors as "Austen, Jane"
        if (raw.includes(",")) {
          const [last, first] = raw.split(",").map((s) => s.trim());
          return first && last ? `${first} ${last}` : raw;
        }
        return raw;
      })
      .filter(Boolean);

    matches.push({
      format: "epub",
      source: "gutendex",
      label: "Free EPUB · Project Gutenberg",
      downloadUrl: epubUrl.replace(/^http:\/\//i, "https://"),
      title: book.title?.trim(),
      authors
    });
  }

  return matches;
}

export async function searchGutendex(
  query: string,
  timeoutMs = 2400
): Promise<EbookMatch[]> {
  if (!query.trim()) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://gutendex.com/books/?search=${encodeURIComponent(query.trim())}`,
      { signal: controller.signal }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: GutendexBook[] };
    return parseGutendexPayload(data).slice(0, 6);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchStandardEbooks(
  query: string,
  timeoutMs = 2400
): Promise<EbookMatch[]> {
  if (!query.trim()) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `https://standardebooks.org/feeds/opds/all?query=${encodeURIComponent(query.trim())}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/atom+xml, application/opds+json, text/xml"
      }
    });
    if (!res.ok) return [];
    const text = await res.text();
    return parseOpdsFeed(
      text,
      url,
      "standard_ebooks",
      "Free EPUB · Standard Ebooks"
    ).slice(0, 4);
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
    const cTitle = normalizeMatchKey(candidate.title);
    const cAuthor = normalizeMatchKey(candidate.authors[0] || "");
    const existing = candidate.ebookMatches ? [...candidate.ebookMatches] : [];
    const seenUrls = new Set(existing.map((m) => m.downloadUrl));

    for (const match of discovered) {
      if (seenUrls.has(match.downloadUrl)) continue;
      const mTitle = normalizeMatchKey(match.title || "");
      if (!mTitle) continue;
      const titleHit =
        mTitle === cTitle ||
        (cTitle.length >= 5 && mTitle.includes(cTitle)) ||
        (mTitle.length >= 5 && cTitle.includes(mTitle));
      if (!titleHit) continue;

      const mAuthor = normalizeMatchKey(match.authors?.[0] || "");
      const authorCompatible =
        !cAuthor ||
        cAuthor === "unknown author" ||
        !mAuthor ||
        mAuthor.includes(cAuthor.split(" ").pop() || "") ||
        cAuthor.includes(mAuthor.split(" ").pop() || "");
      if (!authorCompatible) continue;

      existing.push(match);
      seenUrls.add(match.downloadUrl);
    }

    return existing.length > 0
      ? { ...candidate, ebookMatches: existing.slice(0, 3) }
      : candidate;
  });
}

export async function discoverLegalEbooks(
  query: string,
  opdsUrl?: string
): Promise<EbookMatch[]> {
  const [gutendex, standard, personal] = await Promise.all([
    searchGutendex(query, 2400),
    searchStandardEbooks(query, 2400),
    opdsUrl ? searchPersonalOpds(opdsUrl, query, 2600) : Promise.resolve([])
  ]);

  // Prioritize Personal OPDS first (user's own modern library), then Standard Ebooks, then Project Gutenberg
  return [...personal, ...standard, ...gutendex];
}
