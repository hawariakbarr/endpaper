import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { BookSearchCandidate } from "@/types/library";
import { resolveFuzzyBookQuery, isAiConfigured } from "@/lib/ai";
import { searchCatalogIndex } from "@/lib/catalog-index";
import {
  attachEbookMatchesToCandidates,
  buildInternetArchiveMatch,
  discoverLegalEbooks,
  promoteUnmatchedLegalMatches
} from "@/lib/ebook-discovery";
import {
  BoundedLruCache,
  ProviderCircuitBreaker,
  Singleflight,
  createBudgetSignal,
  isAbortError,
  parseRetryAfterMs
} from "@/lib/search/federation";
import {
  isPlaceholderSynopsis,
  mergeAndRankCandidates
} from "@/lib/search/ranking";
import {
  buildCacheQueryKey,
  buildOpenLibraryCoverUrl,
  extractQueryIsbn,
  isCompatibleAuthor,
  normalizeIsbn13,
  scoreTitleCompatibility
} from "@/lib/search/text";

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

const OPEN_LIBRARY_USER_AGENT =
  "Endpaper/1.0 (https://github.com/hawariakbarr/endpaper)";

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
const NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX = 100;
const GOOGLE_429_COOLDOWN_MS = 5 * 60 * 1000;

interface CachedSearchValue {
  candidates: BookSearchCandidate[];
  usedAi: boolean;
  aiNote?: string;
}

const searchCache = new BoundedLruCache<CachedSearchValue>(SEARCH_CACHE_MAX);
const circuitBreakers = new ProviderCircuitBreaker(3, 60_000);
const searchSingleflight = new Singleflight<{
  candidates: BookSearchCandidate[];
  usedAi: boolean;
  aiNote?: string;
}>();

export function resetBookSearchCaches(): void {
  searchCache.clear();
  circuitBreakers.reset();
  searchSingleflight.clear();
}

function mapGoogleItems(items: GoogleBooksVolume[]): BookSearchCandidate[] {
  return items
    .filter((item) => item.volumeInfo?.title)
    .map((item) => {
      const info = item.volumeInfo!;
      const rawIsbn13 = info.industryIdentifiers?.find(
        (x) => x.type === "ISBN_13"
      )?.identifier;
      const rawIsbn10 = info.industryIdentifiers?.find(
        (x) => x.type === "ISBN_10"
      )?.identifier;
      const isbn = normalizeIsbn13(rawIsbn13) || normalizeIsbn13(rawIsbn10);
      const coverFromGoogle = bestGoogleCover(info.imageLinks);
      const coverUrl =
        coverFromGoogle ||
        (isbn ? buildOpenLibraryCoverUrl("isbn", isbn) : undefined);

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
}

async function fetchGoogleBooksQuery(
  q: string,
  limit: number,
  signal: AbortSignal
): Promise<{ status: number; items: GoogleBooksVolume[]; retryAfter: string | null }> {
  const params = new URLSearchParams({
    q,
    maxResults: String(limit),
    printType: "books"
  });
  if (process.env.GOOGLE_BOOKS_API_KEY) {
    params.set("key", process.env.GOOGLE_BOOKS_API_KEY);
  }

  const res = await fetch(
    `https://www.googleapis.com/books/v1/volumes?${params.toString()}`,
    { signal }
  );
  if (!res.ok) {
    return {
      status: res.status,
      items: [],
      retryAfter: res.headers.get("retry-after")
    };
  }
  const data = (await res.json()) as { items?: GoogleBooksVolume[] };
  return {
    status: res.status,
    items: data.items || [],
    retryAfter: null
  };
}

export async function searchGoogleBooks(
  query: string,
  limit = 5,
  timeoutMs = 3500,
  parentSignal?: AbortSignal
): Promise<BookSearchCandidate[]> {
  const trimmed = query.trim();
  if (!trimmed || parentSignal?.aborted) return [];
  if (
    !process.env.GOOGLE_BOOKS_API_KEY &&
    !circuitBreakers.canAttempt("google_books")
  ) {
    return [];
  }

  const queryIsbn = extractQueryIsbn(trimmed);
  const budget = createBudgetSignal(timeoutMs, parentSignal);

  try {
    const primaryQ = queryIsbn ? `isbn:${queryIsbn.isbn13}` : trimmed;
    let res = await fetchGoogleBooksQuery(primaryQ, limit, budget.signal);

    if (res.status === 429) {
      const retryMs = parseRetryAfterMs(res.retryAfter, GOOGLE_429_COOLDOWN_MS);
      circuitBreakers.openForRateLimit("google_books", retryMs);
      return [];
    }

    // Google Books isbn: operator intermittently returns 0 hits; fall back to unprefixed ISBN query
    if (
      res.status >= 200 &&
      res.status < 300 &&
      queryIsbn &&
      res.items.length === 0 &&
      budget.remainingMs() > 300
    ) {
      res = await fetchGoogleBooksQuery(queryIsbn.isbn13, limit, budget.signal);
      if (res.status === 429) {
        const retryMs = parseRetryAfterMs(res.retryAfter, GOOGLE_429_COOLDOWN_MS);
        circuitBreakers.openForRateLimit("google_books", retryMs);
        return [];
      }
    }

    if (res.status >= 500) {
      circuitBreakers.recordFailure("google_books");
      return [];
    }
    if (res.status < 200 || res.status >= 300) return [];

    circuitBreakers.recordSuccess("google_books");
    return mapGoogleItems(res.items);
  } catch (err) {
    if (!isAbortError(err)) {
      circuitBreakers.recordFailure("google_books");
    }
    return [];
  } finally {
    budget.cleanup();
  }
}

export async function searchOpenLibrary(
  query: string,
  limit = 6,
  timeoutMs = 3500,
  parentSignal?: AbortSignal
): Promise<BookSearchCandidate[]> {
  const trimmed = query.trim();
  if (!trimmed || parentSignal?.aborted) return [];
  if (!circuitBreakers.canAttempt("open_library")) return [];

  const queryIsbn = extractQueryIsbn(trimmed);
  const params = new URLSearchParams({
    q: queryIsbn ? `isbn:${queryIsbn.isbn13}` : trimmed,
    limit: String(limit),
    fields:
      "key,title,subtitle,author_name,first_publish_year,number_of_pages_median,isbn,subject,cover_i,first_sentence,ia,ebook_access"
  });

  const budget = createBudgetSignal(timeoutMs, parentSignal);

  try {
    const res = await fetch(
      `https://openlibrary.org/search.json?${params.toString()}`,
      {
        signal: budget.signal,
        headers: {
          "User-Agent": OPEN_LIBRARY_USER_AGENT,
          Accept: "application/json"
        }
      }
    );
    if (res.status === 429) {
      circuitBreakers.openForRateLimit(
        "open_library",
        parseRetryAfterMs(res.headers.get("retry-after"), 30_000)
      );
      return [];
    }
    if (res.status >= 500) {
      circuitBreakers.recordFailure("open_library");
      return [];
    }
    if (!res.ok) return [];

    circuitBreakers.recordSuccess("open_library");
    const data = (await res.json()) as { docs?: OpenLibraryDoc[] };
    const docs = data.docs || [];

    return docs
      .filter((doc) => doc.title)
      .map((doc, idx) => {
        const validIsbn =
          doc.isbn
            ?.map((raw) => normalizeIsbn13(raw))
            .find((val): val is string => Boolean(val)) ?? undefined;
        const coverUrl = doc.cover_i
          ? buildOpenLibraryCoverUrl("id", String(doc.cover_i))
          : validIsbn
            ? buildOpenLibraryCoverUrl("isbn", validIsbn)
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
          isbn: validIsbn,
          categories: (doc.subject || []).slice(0, 3),
          coverUrl,
          source: "open_library" as const,
          ...(publicIaId
            ? {
                ebookMatches: [
                  buildInternetArchiveMatch(
                    publicIaId,
                    doc.title!.trim(),
                    authors
                  )
                ]
              }
            : {})
        };
      });
  } catch (err) {
    if (!isAbortError(err)) {
      circuitBreakers.recordFailure("open_library");
    }
    return [];
  } finally {
    budget.cleanup();
  }
}

export type SearchStreamEvent =
  | {
      type: "partial";
      tier: "fast";
      candidates: BookSearchCandidate[];
      elapsedMs: number;
      pendingSources: string[];
    }
  | {
      type: "complete";
      candidates: BookSearchCandidate[];
      usedAi: boolean;
      aiNote?: string;
      elapsedMs: number;
      cached: boolean;
    }
  | {
      type: "error";
      error: string;
    };

/**
 * Low-latency federated hybrid search:
 * 1. Coalesces concurrent identical queries via Singleflight and caches with Unicode-safe LRU keys.
 * 2. Propagates one AbortSignal deadline into 9router AI, Open Library, Google Books, and Ebook Discovery.
 * 3. Optionally streams fast-tier catalog matches via onPartial before slow AI/ebook sources finish.
 * 4. Deduplicates across providers (ISBN-13 + verified title/author) and ranks via RRF + exact-match boosts.
 */
export async function searchBooksHybrid(
  rawQuery: string,
  opdsUrl?: string,
  opts: {
    totalBudgetMs?: number;
    aiTimeoutMs?: number;
    signal?: AbortSignal;
    onPartial?: (
      event: Extract<SearchStreamEvent, { type: "partial" }>
    ) => void;
  } = {}
): Promise<{
  candidates: BookSearchCandidate[];
  usedAi: boolean;
  aiNote?: string;
  elapsedMs: number;
  cached?: boolean;
}> {
  const t0 = Date.now();
  const query = rawQuery.trim();
  if (!query || opts.signal?.aborted) {
    return { candidates: [], usedAi: false, elapsedMs: 0 };
  }

  const cacheKey = `${buildCacheQueryKey(query)}::${opdsUrl?.trim() || ""}`;
  const cached = searchCache.get(cacheKey);
  if (cached) {
    return {
      ...cached,
      elapsedMs: Date.now() - t0,
      cached: true
    };
  }

  const totalBudgetMs = opts.totalBudgetMs ?? 9000;
  const fanoutBudgetMs = Math.max(
    150,
    Math.min(7000, totalBudgetMs > 1500 ? totalBudgetMs - 1200 : totalBudgetMs)
  );
  const aiTimeoutMs = Math.min(opts.aiTimeoutMs ?? 4500, fanoutBudgetMs);

  const runSearch = async (): Promise<CachedSearchValue> => {
    const overallBudget = createBudgetSignal(totalBudgetMs, opts.signal);
    const fanoutBudget = createBudgetSignal(fanoutBudgetMs, overallBudget.signal);

    try {
      const aiPromise = resolveFuzzyBookQuery(
        query,
        aiTimeoutMs,
        fanoutBudget.signal
      ).catch(() => []);
      const openLibPromise = searchOpenLibrary(
        query,
        6,
        Math.min(3500, fanoutBudgetMs),
        fanoutBudget.signal
      );
      const googlePromise = searchGoogleBooks(
        query,
        5,
        Math.min(3000, fanoutBudgetMs),
        fanoutBudget.signal
      );
      const legalEbooksPromise = discoverLegalEbooks(
        query,
        opdsUrl,
        Math.max(120, fanoutBudgetMs - 150),
        fanoutBudget.signal
      );

      let emittedPartial = false;
      const fastTierPromise = Promise.all([openLibPromise, googlePromise]).then(
        ([directOpenLib, directGoogle]) => {
          if (opts.onPartial && !overallBudget.signal.aborted && !emittedPartial) {
            emittedPartial = true;
            let localCatalogHits: ReturnType<typeof searchCatalogIndex> = [];
            try {
              localCatalogHits = searchCatalogIndex(query, 8);
            } catch {
              localCatalogHits = [];
            }
            const fastRanked = mergeAndRankCandidates(
              query,
              [
                { sourceWeight: 1.0, items: directGoogle },
                { sourceWeight: 1.0, items: directOpenLib }
              ],
              10
            );
            const fastAttached = attachEbookMatchesToCandidates(
              fastRanked,
              localCatalogHits
            );
            const fastMerged = promoteUnmatchedLegalMatches(
              fastAttached,
              localCatalogHits,
              20,
              query
            );
            if (fastMerged.length > 0) {
              const pendingSources = [
                ...(isAiConfigured() ? ["9router AI"] : []),
                "Ebook catalogs",
                ...(opdsUrl?.trim() ? ["Personal OPDS"] : [])
              ];
              opts.onPartial({
                type: "partial",
                tier: "fast",
                candidates: fastMerged,
                elapsedMs: Date.now() - t0,
                pendingSources
              });
            }
          }
          return [directOpenLib, directGoogle] as const;
        }
      );

      const [aiHints, [directOpenLib, directGoogle], legalEbooks] =
        await Promise.all([aiPromise, fastTierPromise, legalEbooksPromise]);

      const directCatalog = [...directGoogle, ...directOpenLib];

      // Build rich candidates from AI, merging verified catalog metadata ONLY when both title AND author match
      const aiCandidates: BookSearchCandidate[] = aiHints.map((hint) => {
        const authors =
          Array.isArray(hint.authors) && hint.authors.length > 0
            ? hint.authors.filter(Boolean)
            : hint.author
              ? [hint.author]
              : ["Unknown Author"];

        const hintIsbn = normalizeIsbn13(hint.isbn);
        const catalogMatch = directCatalog.find((c) => {
          const cIsbn = normalizeIsbn13(c.isbn);
          if (hintIsbn && cIsbn && hintIsbn === cIsbn) return true;
          const titleScore = scoreTitleCompatibility(hint.title, c.title);
          if (titleScore < 90) return false;
          return isCompatibleAuthor(authors, c.authors, {
            allowEmptyMatchAuthor: false
          });
        });

        const cleanIsbn = hintIsbn || normalizeIsbn13(catalogMatch?.isbn);
        const coverUrl =
          catalogMatch?.coverUrl ||
          (cleanIsbn ? buildOpenLibraryCoverUrl("isbn", cleanIsbn) : undefined);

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
          confidenceNote:
            hint.reason || "Resolved with full metadata via 9router AI"
        };
      });

      // Only fetch covers for up to 2 AI candidates if >= 1.5s remains in budget,
      // and strictly verify title + author compatibility before copying metadata.
      const missingCoverCandidates = aiCandidates
        .filter((c) => !c.coverUrl)
        .slice(0, 2);
      const remainingForCovers = overallBudget.remainingMs();
      if (
        missingCoverCandidates.length > 0 &&
        remainingForCovers >= 1500 &&
        !overallBudget.signal.aborted
      ) {
        const coverTimeoutMs = Math.min(1800, remainingForCovers - 200);
        await Promise.all(
          missingCoverCandidates.map(async (cand) => {
            const ol = await searchOpenLibrary(
              `${cand.title} ${cand.authors[0] || ""}`.trim(),
              3,
              coverTimeoutMs,
              overallBudget.signal
            );
            const match = ol.find(
              (item) =>
                scoreTitleCompatibility(cand.title, item.title) >= 90 &&
                isCompatibleAuthor(cand.authors, item.authors, {
                  allowEmptyMatchAuthor: false
                })
            );
            if (!match) return;
            cand.coverUrl = match.coverUrl;
            cand.isbn = cand.isbn || match.isbn;
            cand.pageCount = cand.pageCount || match.pageCount;
            cand.publishedYear = cand.publishedYear || match.publishedYear;
          })
        );
      }

      const rankedCatalog = mergeAndRankCandidates(
        query,
        [
          { sourceWeight: 1.25, items: aiCandidates },
          { sourceWeight: 1.0, items: directGoogle },
          { sourceWeight: 1.0, items: directOpenLib }
        ],
        10
      );

      const attached = attachEbookMatchesToCandidates(
        rankedCatalog,
        legalEbooks
      );
      const merged = promoteUnmatchedLegalMatches(
        attached,
        legalEbooks,
        20,
        query
      );

      const elapsedMs = Date.now() - t0;
      const aiNote =
        aiCandidates.length > 0
          ? `9router AI filled title, author, metadata & synopsis for ${aiCandidates.length} match${aiCandidates.length > 1 ? "es" : ""} in ${(elapsedMs / 1000).toFixed(1)}s.`
          : undefined;

      const value: CachedSearchValue = {
        candidates: merged,
        usedAi: aiCandidates.length > 0,
        aiNote
      };

      if (merged.length > 0) {
        searchCache.set(cacheKey, value, SEARCH_CACHE_TTL_MS);
      } else if (
        !overallBudget.signal.aborted &&
        circuitBreakers.canAttempt("google_books") &&
        circuitBreakers.canAttempt("open_library")
      ) {
        searchCache.set(cacheKey, value, NEGATIVE_CACHE_TTL_MS);
      }

      return value;
    } finally {
      fanoutBudget.cleanup();
      overallBudget.cleanup();
    }
  };

  // Bypass singleflight when caller provides a custom signal or partial stream callback
  const value =
    opts.signal || opts.onPartial
      ? await runSearch()
      : await searchSingleflight.run(cacheKey, runSearch);

  return {
    ...value,
    elapsedMs: Date.now() - t0,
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
 * Supabase Storage (production) or local .data/covers (dev fallback).
 * Returns undefined if a remote cover fails validation (e.g. 404 or 42-byte 1x1 GIF).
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
      const match = coverInput.match(
        /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/
      );
      if (!match) return undefined;
      contentType = match[1];
      bytes = Buffer.from(match[2], "base64");
      if (bytes.byteLength < 64) return undefined;
    } else if (/^https?:\/\//i.test(coverInput)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(coverInput, { signal: controller.signal });
        if (!res.ok) return undefined;
        const ct = res.headers.get("content-type") || "image/jpeg";
        if (!ct.startsWith("image/")) return undefined;
        contentType = ct.split(";")[0];
        const ab = await res.arrayBuffer();
        if (ab.byteLength < 1024 || ab.byteLength > 8 * 1024 * 1024) {
          return undefined;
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

    const dir = path.join(process.cwd(), ".data", "covers");
    await fs.mkdir(dir, { recursive: true });
    const filename = `${safeId}-${Date.now()}.${ext}`;
    await fs.writeFile(path.join(dir, filename), bytes);
    return `/api/covers/${filename}`;
  } catch {
    return /^https?:\/\//i.test(coverInput) ? undefined : coverInput;
  }
}
