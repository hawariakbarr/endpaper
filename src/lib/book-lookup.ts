import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { BookSearchCandidate } from "@/types/library";
import { resolveFuzzyBookQuery } from "@/lib/ai";
import {
  attachEbookMatchesToCandidates,
  buildInternetArchiveMatch,
  discoverLegalEbooks,
  promoteUnmatchedLegalMatches
} from "@/lib/ebook-discovery";

interface GoogleBooksVolume {
  id: string;
  volumeInfo?: {
    title?: string;
    subtitle?: string;
    authors?: string[];
    description?: string;
    publishedDate?: string;
    pageCount?: number;
    categories?: string[];
    industryIdentifiers?: Array<{ type?: string; identifier?: string }>;
    imageLinks?: {
      extraLarge?: string;
      large?: string;
      medium?: string;
      small?: string;
      thumbnail?: string;
      smallThumbnail?: string;
    };
  };
}

interface OpenLibraryDoc {
  key?: string;
  title?: string;
  subtitle?: string;
  author_name?: string[];
  first_publish_year?: number;
  number_of_pages_median?: number;
  isbn?: string[];
  subject?: string[];
  cover_i?: number;
  first_sentence?: string[] | string;
  ia?: string[];
  ebook_access?: string;
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseYear(raw?: string): number | undefined {
  if (!raw) return undefined;
  const match = raw.match(/\b(1\d{3}|20\d{2})\b/);
  return match ? Number(match[1]) : undefined;
}

function bestGoogleCover(
  links?: NonNullable<GoogleBooksVolume["volumeInfo"]>["imageLinks"]
): string | undefined {
  const picked =
    links?.large ||
    links?.medium ||
    links?.thumbnail ||
    links?.small ||
    links?.smallThumbnail;
  if (!picked) return undefined;
  return picked
    .replace(/^http:\/\//i, "https://")
    .replace("&edge=curl", "");
}

const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const SEARCH_CACHE_MAX = 100;
const GOOGLE_429_COOLDOWN_MS = 5 * 60 * 1000;

let googleBooksCooldownUntil = 0;

interface CachedSearchEntry {
  expiresAt: number;
  value: {
    candidates: BookSearchCandidate[];
    usedAi: boolean;
    aiNote?: string;
  };
}

const searchCache = new Map<string, CachedSearchEntry>();

export function resetBookSearchCaches(): void {
  searchCache.clear();
  googleBooksCooldownUntil = 0;
}

function isPlaceholderSynopsis(text?: string): boolean {
  if (!text) return true;
  const clean = text.trim();
  if (clean.length < 25) return true;
  return (
    clean.startsWith("Open Library catalog entry.") ||
    clean.startsWith("No synopsis available yet.") ||
    clean.startsWith("Suggested by AI.")
  );
}

function sanitizeIsbn(raw?: string): string | undefined {
  if (!raw) return undefined;
  const digits = raw.replace(/[^0-9Xx]/g, "");
  return digits.length === 13 || digits.length === 10 ? digits : undefined;
}

export async function searchGoogleBooks(
  query: string,
  limit = 5,
  timeoutMs = 3500
): Promise<BookSearchCandidate[]> {
  if (!query.trim()) return [];
  if (!process.env.GOOGLE_BOOKS_API_KEY && Date.now() < googleBooksCooldownUntil) {
    return [];
  }

  const params = new URLSearchParams({
    q: query.trim(),
    maxResults: String(limit),
    printType: "books"
  });
  if (process.env.GOOGLE_BOOKS_API_KEY) {
    params.set("key", process.env.GOOGLE_BOOKS_API_KEY);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `https://www.googleapis.com/books/v1/volumes?${params.toString()}`,
      { signal: controller.signal }
    );
    if (res.status === 429) {
      googleBooksCooldownUntil = Date.now() + GOOGLE_429_COOLDOWN_MS;
      return [];
    }
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: GoogleBooksVolume[] };
    const items = data.items || [];

    return items
      .filter((item) => item.volumeInfo?.title)
      .map((item) => {
        const info = item.volumeInfo!;
        const isbn13 = info.industryIdentifiers?.find(
          (x) => x.type === "ISBN_13"
        )?.identifier;
        const isbn10 = info.industryIdentifiers?.find(
          (x) => x.type === "ISBN_10"
        )?.identifier;
        const isbn = isbn13 || isbn10;
        const coverFromGoogle = bestGoogleCover(info.imageLinks);
        const coverUrl =
          coverFromGoogle ||
          (isbn ? `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg` : undefined);

        return {
          id: `gb-${item.id}`,
          title: info.title!.trim(),
          subtitle: info.subtitle?.trim(),
          authors: info.authors?.length ? info.authors : ["Unknown Author"],
          synopsis:
            info.description?.replace(/<[^>]+>/g, "").trim() ||
            "No synopsis available yet. Add your own notes in the journal.",
          publishedYear: parseYear(info.publishedDate),
          pageCount: info.pageCount,
          isbn,
          categories: (info.categories || []).slice(0, 3),
          coverUrl,
          source: "google_books" as const
        };
      });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchOpenLibrary(
  query: string,
  limit = 6,
  timeoutMs = 3500
): Promise<BookSearchCandidate[]> {
  if (!query.trim()) return [];
  const params = new URLSearchParams({
    q: query.trim(),
    limit: String(limit),
    fields:
      "key,title,subtitle,author_name,first_publish_year,number_of_pages_median,isbn,subject,cover_i,first_sentence,ia,ebook_access"
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `https://openlibrary.org/search.json?${params.toString()}`,
      { signal: controller.signal }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { docs?: OpenLibraryDoc[] };
    const docs = data.docs || [];

    return docs
      .filter((doc) => doc.title)
      .map((doc, idx) => {
        const isbn = doc.isbn?.find((id) => id.length === 13) || doc.isbn?.[0];
        const coverUrl = doc.cover_i
          ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg`
          : isbn
            ? `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg`
            : undefined;
        const firstSentence = Array.isArray(doc.first_sentence)
          ? doc.first_sentence[0]
          : doc.first_sentence;
        const publicIaId =
          doc.ebook_access === "public" && Array.isArray(doc.ia) && doc.ia[0]
            ? doc.ia[0]
            : undefined;
        const authors = doc.author_name?.slice(0, 2) || ["Unknown Author"];

        return {
          id: `ol-${doc.key?.replace(/\//g, "-") || idx}`,
          title: doc.title!.trim(),
          subtitle: doc.subtitle?.trim(),
          authors,
          synopsis:
            firstSentence?.trim() ||
            "Open Library catalog entry. Add your own reading notes inside the journal.",
          publishedYear: doc.first_publish_year,
          pageCount: doc.number_of_pages_median,
          isbn,
          categories: (doc.subject || []).slice(0, 3),
          coverUrl,
          source: "open_library" as const,
          ...(publicIaId
            ? {
                ebookMatches: [
                  buildInternetArchiveMatch(publicIaId, doc.title!.trim(), authors)
                ]
              }
            : {})
        };
      });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function deduplicateCandidates(
  list: BookSearchCandidate[]
): BookSearchCandidate[] {
  const seen = new Map<string, BookSearchCandidate>();
  for (const item of list) {
    const key = `${normalizeText(item.title)}::${normalizeText(item.authors[0] || "")}`;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, item);
      continue;
    }
    const bestSynopsis = !isPlaceholderSynopsis(existing.synopsis)
      ? existing.synopsis
      : !isPlaceholderSynopsis(item.synopsis)
        ? item.synopsis
        : existing.synopsis;

    const mergedMatches = [
      ...(existing.ebookMatches || []),
      ...(item.ebookMatches || [])
    ].filter(
      (m, idx, arr) =>
        arr.findIndex(
          (x) => x.downloadUrl === m.downloadUrl && x.format === m.format
        ) === idx
    );

    const merged: BookSearchCandidate = {
      ...existing,
      subtitle: existing.subtitle || item.subtitle,
      synopsis: bestSynopsis,
      publishedYear: existing.publishedYear || item.publishedYear,
      pageCount: existing.pageCount || item.pageCount,
      isbn: existing.isbn || item.isbn,
      coverUrl: existing.coverUrl || item.coverUrl,
      categories: existing.categories.length
        ? existing.categories
        : item.categories,
      confidenceNote: existing.confidenceNote || item.confidenceNote,
      ...(mergedMatches.length > 0 ? { ebookMatches: mergedMatches.slice(0, 3) } : {})
    };
    seen.set(key, merged);
  }
  return Array.from(seen.values());
}

function withDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T
): Promise<T> {
  if (timeoutMs <= 0) return Promise.resolve(fallback);
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, timeoutMs);
    promise
      .then((value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

/**
 * Low-latency hybrid search:
 * 1. Runs fast 9router AI (reasoning_effort="none", full metadata + synopsis) in parallel
 *    with Open Library (+ Google Books when not rate-limited) and Ebook Source discovery,
 *    bounded within a ~7s overall latency budget so reverse proxies never time out at 10s.
 * 2. Merges verified covers/ISBNs from the parallel catalog results in 0ms while preserving
 *    AI's rich synopsis and canonical title.
 * 3. Only runs a bounded parallel cover lookup when enough budget remains.
 */
export async function searchBooksHybrid(
  rawQuery: string,
  opdsUrl?: string,
  opts: { totalBudgetMs?: number; aiTimeoutMs?: number } = {}
): Promise<{
  candidates: BookSearchCandidate[];
  usedAi: boolean;
  aiNote?: string;
  elapsedMs: number;
  cached?: boolean;
}> {
  const t0 = Date.now();
  const query = rawQuery.trim();
  if (!query) return { candidates: [], usedAi: false, elapsedMs: 0 };

  const cacheKey = `${normalizeText(query)}::${opdsUrl || ""}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      ...cached.value,
      elapsedMs: Date.now() - t0,
      cached: true
    };
  }

  const totalBudgetMs = opts.totalBudgetMs ?? 7000;
  const deadline = t0 + totalBudgetMs;
  const fanoutBudgetMs = Math.max(
    150,
    Math.min(5000, totalBudgetMs > 1500 ? totalBudgetMs - 1200 : totalBudgetMs)
  );
  const aiTimeoutMs = Math.min(opts.aiTimeoutMs ?? 4500, fanoutBudgetMs);

  const [aiHints, directOpenLib, directGoogle, legalEbooks] = await Promise.all([
    withDeadline(resolveFuzzyBookQuery(query, aiTimeoutMs), fanoutBudgetMs, []),
    withDeadline(
      searchOpenLibrary(query, 6, Math.min(3500, fanoutBudgetMs)),
      fanoutBudgetMs,
      []
    ),
    withDeadline(
      searchGoogleBooks(query, 5, Math.min(3000, fanoutBudgetMs)),
      fanoutBudgetMs,
      []
    ),
    withDeadline(
      discoverLegalEbooks(query, opdsUrl, Math.max(120, fanoutBudgetMs - 150)),
      fanoutBudgetMs,
      []
    )
  ]);

  const directCatalog = [...directGoogle, ...directOpenLib];

  // Build rich candidates directly from AI, merging covers from already-fetched catalog hits in 0ms
  const aiCandidates: BookSearchCandidate[] = aiHints.map((hint) => {
    const authors =
      Array.isArray(hint.authors) && hint.authors.length > 0
        ? hint.authors.filter(Boolean)
        : hint.author
          ? [hint.author]
          : ["Unknown Author"];
    const normTitle = normalizeText(hint.title);
    const normAuthor = normalizeText(authors[0] || "");

    const catalogMatch = directCatalog.find((c) => {
      const ct = normalizeText(c.title);
      const ca = normalizeText(c.authors[0] || "");
      return (
        ct === normTitle ||
        (ct.includes(normTitle) && (!normAuthor || ca.includes(normAuthor)))
      );
    });

    const cleanIsbn = sanitizeIsbn(hint.isbn) || sanitizeIsbn(catalogMatch?.isbn);
    const coverUrl =
      catalogMatch?.coverUrl ||
      (cleanIsbn
        ? `https://covers.openlibrary.org/b/isbn/${cleanIsbn}-L.jpg`
        : undefined);

    const aiSynopsis = hint.synopsis?.trim();
    const synopsis = !isPlaceholderSynopsis(aiSynopsis)
      ? aiSynopsis!
      : catalogMatch && !isPlaceholderSynopsis(catalogMatch.synopsis)
        ? catalogMatch.synopsis
        : aiSynopsis ||
          hint.reason ||
          "No synopsis available yet. Add your own notes in the journal.";

    const publishedYear =
      typeof hint.publishedYear === "number" &&
      hint.publishedYear >= 1000 &&
      hint.publishedYear <= 2100
        ? Math.round(hint.publishedYear)
        : catalogMatch?.publishedYear;

    const pageCount =
      typeof hint.pageCount === "number" && hint.pageCount > 0
        ? Math.round(hint.pageCount)
        : catalogMatch?.pageCount;

    const categories =
      Array.isArray(hint.categories) && hint.categories.length > 0
        ? hint.categories.slice(0, 3)
        : catalogMatch?.categories || [];

    return {
      id: `ai-${crypto.randomBytes(4).toString("hex")}`,
      title: hint.title.trim(),
      subtitle: hint.subtitle?.trim() || catalogMatch?.subtitle,
      authors,
      synopsis,
      publishedYear,
      pageCount,
      isbn: cleanIsbn,
      categories,
      coverUrl,
      source: "ai_resolved" as const,
      confidenceNote: hint.reason || "Resolved with full metadata via 9router AI"
    };
  });

  // Only fetch covers for up to 2 AI candidates if >= 1.5s remains in the total search budget
  const missingCoverCandidates = aiCandidates
    .filter((c) => !c.coverUrl)
    .slice(0, 2);
  const remainingForCovers = deadline - Date.now();
  if (missingCoverCandidates.length > 0 && remainingForCovers >= 1500) {
    const coverTimeoutMs = Math.min(1800, remainingForCovers - 200);
    await withDeadline(
      Promise.all(
        missingCoverCandidates.map(async (cand) => {
          const ol = await searchOpenLibrary(
            `${cand.title} ${cand.authors[0] || ""}`.trim(),
            1,
            coverTimeoutMs
          );
          const match = ol[0];
          if (!match) return;
          cand.coverUrl = match.coverUrl;
          cand.isbn = cand.isbn || match.isbn;
          cand.pageCount = cand.pageCount || match.pageCount;
          cand.publishedYear = cand.publishedYear || match.publishedYear;
        })
      ),
      coverTimeoutMs + 100,
      undefined
    );
  }

  const attached = attachEbookMatchesToCandidates(
    deduplicateCandidates([...aiCandidates, ...directCatalog]).slice(0, 10),
    legalEbooks
  );
  const merged = promoteUnmatchedLegalMatches(attached, legalEbooks, 12);

  const elapsedMs = Date.now() - t0;
  const aiNote =
    aiCandidates.length > 0
      ? `9router AI filled title, author, metadata & synopsis for ${aiCandidates.length} match${aiCandidates.length > 1 ? "es" : ""} in ${(elapsedMs / 1000).toFixed(1)}s.`
      : undefined;

  if (merged.length > 0) {
    if (searchCache.size >= SEARCH_CACHE_MAX) {
      const oldestKey = searchCache.keys().next().value;
      if (oldestKey) searchCache.delete(oldestKey);
    }
    searchCache.set(cacheKey, {
      expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
      value: { candidates: merged, usedAi: aiCandidates.length > 0, aiNote }
    });
  }

  return {
    candidates: merged,
    usedAi: aiCandidates.length > 0,
    aiNote,
    elapsedMs,
    cached: false
  };
}

function extensionForMime(contentType: string): string {
  if (contentType.includes("png")) return "png";
  if (contentType.includes("webp")) return "webp";
  if (contentType.includes("gif")) return "gif";
  return "jpg";
}

/**
 * Fetches an external cover URL or decodes a base64 data URL and caches it in
 * Supabase Storage (production) or local public/uploads/covers (dev fallback).
 */
export async function cacheCoverAsset(
  coverInput: string | undefined,
  bookId: string
): Promise<string | undefined> {
  if (!coverInput) return undefined;

  let bytes: Buffer;
  let contentType = "image/jpeg";

  try {
    if (coverInput.startsWith("data:image/")) {
      const match = coverInput.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (!match) return coverInput;
      contentType = match[1];
      bytes = Buffer.from(match[2], "base64");
    } else if (/^https?:\/\//i.test(coverInput)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(coverInput, { signal: controller.signal });
        if (!res.ok) return coverInput;
        const ct = res.headers.get("content-type") || "image/jpeg";
        if (!ct.startsWith("image/")) return coverInput;
        contentType = ct.split(";")[0];
        const ab = await res.arrayBuffer();
        if (ab.byteLength < 1024 || ab.byteLength > 8 * 1024 * 1024) {
          return coverInput;
        }
        bytes = Buffer.from(ab);
      } finally {
        clearTimeout(timer);
      }
    } else {
      return coverInput;
    }

    const ext = extensionForMime(contentType);
    const safeId = bookId.replace(/[^a-zA-Z0-9_-]/g, "");
    const objectKey = `covers/${safeId}-${Date.now()}.${ext}`;

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const bucket = process.env.SUPABASE_STORAGE_BUCKET || "book-assets";

    if (supabaseUrl && supabaseKey) {
      const supabase = createClient(supabaseUrl, supabaseKey);
      const { error } = await supabase.storage
        .from(bucket)
        .upload(objectKey, bytes, {
          contentType,
          upsert: true
        });
      if (!error) {
        const { data } = supabase.storage.from(bucket).getPublicUrl(objectKey);
        if (data?.publicUrl) return data.publicUrl;
      }
    }

    // Local filesystem cache fallback served dynamically via /api/covers/[filename]
    // (Next.js production `next start` does not serve files added to public/ after build)
    const dir = path.join(process.cwd(), ".data", "covers");
    await fs.mkdir(dir, { recursive: true });
    const filename = `${safeId}-${Date.now()}.${ext}`;
    await fs.writeFile(path.join(dir, filename), bytes);
    return `/api/covers/${filename}`;
  } catch {
    return coverInput;
  }
}
