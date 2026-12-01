export interface TextSnippet {
  before: string;
  match: string;
  after: string;
  excerpt: string;
}

export interface PdfSearchHit {
  id: string;
  pageNumber: number;
  matchIndexInPage: number;
  excerpt: string;
  before: string;
  match: string;
  after: string;
}

export interface InBookSearchHit {
  id: string;
  index: number;
  format: "epub" | "pdf";
  pageNumber?: number;
  cfi?: string;
  locationLabel: string;
  excerpt: string;
  before: string;
  match: string;
  after: string;
}

export const DEFAULT_SNIPPET_RADIUS = 45;
export const MAX_IN_BOOK_SEARCH_HITS = 200;

/**
 * Extracts a clean contextual snippet around a matched substring.
 */
export function extractSnippet(
  text: string,
  matchStart: number,
  matchLength: number,
  radius: number = DEFAULT_SNIPPET_RADIUS
): TextSnippet {
  if (!text) {
    return { before: "", match: "", after: "", excerpt: "" };
  }

  const safeStart = Math.max(0, Math.min(text.length, matchStart));
  const safeLength = Math.max(0, Math.min(text.length - safeStart, matchLength));
  const safeRadius = Math.max(0, radius);

  const sliceStart = Math.max(0, safeStart - safeRadius);
  const sliceEnd = Math.min(text.length, safeStart + safeLength + safeRadius);

  const rawBefore = text.slice(sliceStart, safeStart);
  const match = text.slice(safeStart, safeStart + safeLength);
  const rawAfter = text.slice(safeStart + safeLength, sliceEnd);

  const before = `${sliceStart > 0 ? "…" : ""}${rawBefore}`;
  const after = `${rawAfter}${sliceEnd < text.length ? "…" : ""}`;

  return {
    before,
    match,
    after,
    excerpt: `${before}${match}${after}`
  };
}

/**
 * Finds all case-insensitive non-overlapping occurrences of `query` in `pageText`,
 * capped safely at `maxHits` (default 200).
 */
export function findTextOccurrencesInPage(
  pageText: string,
  query: string,
  pageNumber: number,
  maxHits: number = MAX_IN_BOOK_SEARCH_HITS,
  radius: number = DEFAULT_SNIPPET_RADIUS
): PdfSearchHit[] {
  const trimmed = query.trim();
  if (!trimmed || !pageText || maxHits <= 0) {
    return [];
  }

  const haystack = pageText.toLowerCase();
  const needle = trimmed.toLowerCase();
  const hits: PdfSearchHit[] = [];

  let cursor = 0;
  let matchIndexInPage = 0;

  while (cursor <= haystack.length - needle.length && hits.length < maxHits) {
    const idx = haystack.indexOf(needle, cursor);
    if (idx === -1) break;

    const snippet = extractSnippet(pageText, idx, needle.length, radius);
    hits.push({
      id: `pdf-${pageNumber}-${matchIndexInPage}`,
      pageNumber,
      matchIndexInPage,
      excerpt: snippet.excerpt,
      before: snippet.before,
      match: snippet.match,
      after: snippet.after
    });

    matchIndexInPage += 1;
    cursor = idx + Math.max(1, needle.length);
  }

  return hits;
}

/**
 * Splits an EPUB search excerpt into `{ before, match, after, excerpt }`
 * around the first case-insensitive occurrence of `query`.
 */
export function splitExcerptForQuery(
  excerpt: string,
  query: string
): TextSnippet {
  const clean = excerpt.replace(/\s+/g, " ").trim();
  const trimmed = query.trim();
  if (!clean || !trimmed) {
    return { before: clean, match: "", after: "", excerpt: clean };
  }

  const idx = clean.toLowerCase().indexOf(trimmed.toLowerCase());
  if (idx === -1) {
    return { before: clean, match: "", after: "", excerpt: clean };
  }

  const before = clean.slice(0, idx);
  const match = clean.slice(idx, idx + trimmed.length);
  const after = clean.slice(idx + trimmed.length);
  return { before, match, after, excerpt: clean };
}

/**
 * Steps circularly through `0 .. total - 1` for "Match X of Y" navigation.
 * Returns -1 when `total <= 0`.
 */
export function stepSearchMatchIndex(
  currentIndex: number,
  delta: 1 | -1,
  total: number
): number {
  if (total <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= total) {
    return delta === 1 ? 0 : total - 1;
  }
  return (((currentIndex + delta) % total) + total) % total;
}
