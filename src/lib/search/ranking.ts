import type { BookSearchCandidate, EbookMatch } from "@/types/library";
import {
  buildOpenLibraryCoverUrl,
  countWholeTokenMatches,
  extractBaseTitle,
  extractQueryIsbn,
  extractVolumeTag,
  isAnthologyOrCollectionTitle,
  isCompatibleAuthor,
  normalizeAuthorName,
  normalizeIsbn13,
  normalizeSearchText,
  scoreTitleCompatibility,
  tokenizeSearchText
} from "@/lib/search/text";

export const SHADOW_EBOOK_SOURCES = new Set<EbookMatch["source"]>([
  "zlib",
  "welib",
  "libgen"
]);

export interface SourceMetaEntry {
  priority: number;
  synopsis: string;
  confidenceNote: string;
}

export function isPlaceholderSynopsis(text?: string): boolean {
  if (!text) return true;
  const clean = text.trim();
  if (clean.length < 25) return true;
  return (
    clean.startsWith("Open Library catalog entry.") ||
    clean.startsWith("No synopsis available yet.") ||
    clean.startsWith("Suggested by AI.")
  );
}

/**
 * Caps ebook matches while preserving language diversity for AddBookModal's language filter.
 * Pass 1 guarantees up to 1 top match per distinct language; Pass 2 fills up to maxPerLanguage
 * per language up to maxTotal overall.
 */
export function capEbookMatchesPreservingLanguages(
  matches: readonly EbookMatch[],
  maxPerLanguage = 3,
  maxTotal = 8
): EbookMatch[] {
  const deduped: EbookMatch[] = [];
  const seenUrls = new Set<string>();
  for (const m of matches) {
    if (seenUrls.has(m.downloadUrl)) continue;
    seenUrls.add(m.downloadUrl);
    deduped.push(m);
  }
  if (deduped.length <= maxTotal && maxPerLanguage >= deduped.length) {
    return deduped;
  }

  const chosen: EbookMatch[] = [];
  const chosenUrls = new Set<string>();
  const langCount = new Map<string, number>();

  // Pass 1: pick the highest-ranked match for each distinct language
  for (const m of deduped) {
    if (chosen.length >= maxTotal) break;
    const langKey = m.language || "__unspecified__";
    if ((langCount.get(langKey) ?? 0) === 0) {
      chosen.push(m);
      chosenUrls.add(m.downloadUrl);
      langCount.set(langKey, 1);
    }
  }

  // Pass 2: fill remaining slots in original rank order up to maxPerLanguage per language
  for (const m of deduped) {
    if (chosen.length >= maxTotal) break;
    if (chosenUrls.has(m.downloadUrl)) continue;
    const langKey = m.language || "__unspecified__";
    const count = langCount.get(langKey) ?? 0;
    if (count >= maxPerLanguage) continue;
    chosen.push(m);
    chosenUrls.add(m.downloadUrl);
    langCount.set(langKey, count + 1);
  }

  // Preserve original relative rank order among selected matches
  const rankMap = new Map(deduped.map((m, i) => [m.downloadUrl, i]));
  chosen.sort(
    (a, b) => (rankMap.get(a.downloadUrl) ?? 0) - (rankMap.get(b.downloadUrl) ?? 0)
  );
  return chosen;
}

function isSameWorkCluster(
  a: BookSearchCandidate,
  b: BookSearchCandidate
): boolean {
  const isbnA = normalizeIsbn13(a.isbn);
  const isbnB = normalizeIsbn13(b.isbn);
  if (isbnA && isbnB && isbnA === isbnB) {
    return true;
  }

  if (
    isAnthologyOrCollectionTitle(a.title) !==
    isAnthologyOrCollectionTitle(b.title)
  ) {
    return false;
  }

  const volA = extractVolumeTag(a.title);
  const volB = extractVolumeTag(b.title);
  if (volA && volB && volA !== volB) {
    return false;
  }

  const baseA = extractBaseTitle(a.title);
  const baseB = extractBaseTitle(b.title);
  if (!baseA || !baseB || baseA !== baseB) {
    return false;
  }

  return isCompatibleAuthor(a.authors, b.authors, {
    allowEmptyMatchAuthor: false
  });
}

function mergeTwoCandidates(
  existing: BookSearchCandidate,
  incoming: BookSearchCandidate
): BookSearchCandidate {
  const bestSynopsis = !isPlaceholderSynopsis(existing.synopsis)
    ? existing.synopsis
    : !isPlaceholderSynopsis(incoming.synopsis)
      ? incoming.synopsis
      : existing.synopsis;

  const mergedMatches = capEbookMatchesPreservingLanguages([
    ...(existing.ebookMatches || []),
    ...(incoming.ebookMatches || [])
  ]);

  const existingIsbn = normalizeIsbn13(existing.isbn);
  const incomingIsbn = normalizeIsbn13(incoming.isbn);

  return {
    ...existing,
    subtitle: existing.subtitle || incoming.subtitle,
    synopsis: bestSynopsis,
    publishedYear: existing.publishedYear || incoming.publishedYear,
    pageCount: existing.pageCount || incoming.pageCount,
    isbn: existingIsbn || incomingIsbn || existing.isbn || incoming.isbn,
    coverUrl: existing.coverUrl || incoming.coverUrl,
    categories: existing.categories.length
      ? existing.categories
      : incoming.categories,
    confidenceNote: existing.confidenceNote || incoming.confidenceNote,
    ...(mergedMatches.length > 0 ? { ebookMatches: mergedMatches } : {})
  };
}

export interface RankedListInput {
  sourceWeight: number;
  items: BookSearchCandidate[];
}

const RRF_K = 60;

/**
 * Deduplicates across providers using ISBN-13 or (baseTitle + volume + compatible authors)
 * and computes Reciprocal Rank Fusion (RRF) + explicit query-relevance boosts.
 */
export function mergeAndRankCandidates(
  rawQuery: string,
  rankedLists: readonly RankedListInput[],
  maxCandidates = 10
): BookSearchCandidate[] {
  interface Cluster {
    candidate: BookSearchCandidate;
    rrfScore: number;
    firstSeenOrder: number;
  }

  const clusters: Cluster[] = [];
  let seenCounter = 0;

  for (const list of rankedLists) {
    for (let rank = 0; rank < list.items.length; rank += 1) {
      const item = list.items[rank];
      const contribution = list.sourceWeight / (RRF_K + rank + 1);

      const match = clusters.find((cluster) =>
        isSameWorkCluster(cluster.candidate, item)
      );
      if (match) {
        match.candidate = mergeTwoCandidates(match.candidate, item);
        match.rrfScore += contribution;
      } else {
        clusters.push({
          candidate: item,
          rrfScore: contribution,
          firstSeenOrder: seenCounter++
        });
      }
    }
  }

  const queryIsbn = extractQueryIsbn(rawQuery);
  const normQuery = normalizeSearchText(rawQuery);
  const queryTokens = tokenizeSearchText(rawQuery, 2);

  const scored = clusters.map((cluster) => {
    const c = cluster.candidate;
    let score = cluster.rrfScore;

    // 1. Exact ISBN-13 boost
    const candIsbn13 = normalizeIsbn13(c.isbn);
    if (queryIsbn && candIsbn13 && candIsbn13 === queryIsbn.isbn13) {
      score += 10.0;
    }

    // 2. Title & author relevance boost
    if (normQuery) {
      const normTitle = normalizeSearchText(c.title);
      const baseTitle = extractBaseTitle(c.title);
      if (normTitle === normQuery) {
        score += 5.0;
      } else if (baseTitle && baseTitle === normQuery) {
        score += 3.5;
      } else if (normTitle && normTitle.startsWith(`${normQuery} `)) {
        score += 2.0;
      }
    }

    if (queryTokens.length > 0) {
      const titleHits = countWholeTokenMatches(
        `${c.title} ${c.subtitle || ""}`,
        queryTokens
      );
      const authorHits = countWholeTokenMatches(
        c.authors.map(normalizeAuthorName).join(" "),
        queryTokens
      );
      const combinedHits = countWholeTokenMatches(
        `${c.title} ${c.subtitle || ""} ${c.authors.map(normalizeAuthorName).join(" ")}`,
        queryTokens
      );
      const coverage = combinedHits / queryTokens.length;
      score += coverage * 2.5;
      if (titleHits > 0) score += (titleHits / queryTokens.length) * 1.2;
      if (authorHits > 0) score += (authorHits / queryTokens.length) * 0.8;
    }

    // 3. Mild tie-breaking metadata completeness boost
    if (c.coverUrl) score += 0.15;
    if (!isPlaceholderSynopsis(c.synopsis)) score += 0.1;
    if (c.source === "ai_resolved") score += 0.25;

    return {
      candidate: c,
      score,
      firstSeenOrder: cluster.firstSeenOrder
    };
  });

  scored.sort(
    (a, b) => b.score - a.score || a.firstSeenOrder - b.firstSeenOrder
  );

  return scored.slice(0, maxCandidates).map((entry) => entry.candidate);
}

/**
 * Matches discovered ebook links onto search candidates with strict title, volume,
 * anthology, and whole-token multi-author verification, preserving language diversity.
 */
export function attachEbookMatchesToCandidates(
  candidates: BookSearchCandidate[],
  discovered: EbookMatch[]
): BookSearchCandidate[] {
  if (discovered.length === 0) return candidates;

  return candidates.map((candidate) => {
    const existing = candidate.ebookMatches ? [...candidate.ebookMatches] : [];
    const seenUrls = new Set(existing.map((m) => m.downloadUrl));
    const scoredNew: Array<{ match: EbookMatch; score: number; order: number }> = [];

    for (let i = 0; i < discovered.length; i += 1) {
      const match = discovered[i];
      if (seenUrls.has(match.downloadUrl)) continue;
      if (!match.title) continue;

      const score = scoreTitleCompatibility(candidate.title, match.title);
      if (score === 0) continue;

      // Only allow empty match authors (e.g. Wikisource) on exact title matches (score === 100)
      const authorOk = isCompatibleAuthor(candidate.authors, match.authors, {
        allowEmptyMatchAuthor: score >= 100
      });
      if (!authorOk) continue;

      scoredNew.push({ match, score, order: i });
      seenUrls.add(match.downloadUrl);
    }

    scoredNew.sort((a, b) => b.score - a.score || a.order - b.order);
    const combined = capEbookMatchesPreservingLanguages([
      ...existing,
      ...scoredNew.map((entry) => entry.match)
    ]);

    return combined.length > 0
      ? { ...candidate, ebookMatches: combined }
      : candidate;
  });
}

function buildStandaloneGroupKey(match: EbookMatch, fallbackIdx: number): string {
  const normTitle = normalizeSearchText(match.title || "");
  const normAuthor = normalizeSearchText(
    normalizeAuthorName(match.authors?.[0] || "")
  );
  if (!normTitle) {
    return `raw::${match.downloadUrl || fallbackIdx}`;
  }
  return `${normTitle}::${normAuthor}`;
}

function scoreMatchQueryRelevance(match: EbookMatch, rawQuery: string): number {
  const normQuery = normalizeSearchText(rawQuery);
  if (!normQuery) return 0;
  const queryTokens = tokenizeSearchText(rawQuery, 2);
  let score = 0;
  const normTitle = normalizeSearchText(match.title || "");
  if (normTitle === normQuery) score += 5;
  else if (extractBaseTitle(match.title || "") === normQuery) score += 3.5;
  if (queryTokens.length > 0) {
    const combined = `${match.title || ""} ${(match.authors || []).join(" ")}`;
    score += (countWholeTokenMatches(combined, queryTokens) / queryTokens.length) * 2.5;
  }
  return score;
}

/**
 * Promotes unmatched Personal OPDS and open-access matches into standalone cards.
 * Shadow-library standalone matches only fill leftover slots and never evict catalog hits.
 */
export function promoteUnmatchedEbookMatches(
  candidates: BookSearchCandidate[],
  discovered: EbookMatch[],
  resolveSourceMeta: (match: EbookMatch) => SourceMetaEntry,
  maxTotal = 12,
  rawQuery = ""
): BookSearchCandidate[] {
  if (discovered.length === 0) return candidates.slice(0, maxTotal);

  const attachedUrls = new Set<string>();
  const existingKeys = new Set<string>();
  for (const c of candidates) {
    const normT = normalizeSearchText(c.title);
    const normA = normalizeSearchText(normalizeAuthorName(c.authors[0] || ""));
    if (normT) existingKeys.add(`${normT}::${normA}`);
    for (const m of c.ebookMatches || []) {
      attachedUrls.add(m.downloadUrl);
    }
  }

  const ordered = [...discovered].sort((a, b) => {
    if (rawQuery.trim()) {
      const relDiff =
        scoreMatchQueryRelevance(b, rawQuery) -
        scoreMatchQueryRelevance(a, rawQuery);
      if (Math.abs(relDiff) > 0.001) return relDiff;
    }
    return resolveSourceMeta(a).priority - resolveSourceMeta(b).priority;
  });

  const queryTokens = rawQuery.trim() ? tokenizeSearchText(rawQuery, 2) : [];
  const minStandaloneRelevance =
    queryTokens.length >= 2 ? 2.0 : queryTokens.length === 1 ? 0.1 : 0;

  const grouped = new Map<string, BookSearchCandidate>();
  let idx = 0;

  for (const match of ordered) {
    if (attachedUrls.has(match.downloadUrl)) continue;
    const title = match.title?.trim();
    if (!title) continue;
    if (
      minStandaloneRelevance > 0 &&
      match.source !== "personal_opds" &&
      scoreMatchQueryRelevance(match, rawQuery) < minStandaloneRelevance
    ) {
      continue;
    }
    const authors =
      match.authors && match.authors.length > 0
        ? match.authors
        : ["Unknown Author"];
    const key = buildStandaloneGroupKey(match, idx);
    if (existingKeys.has(key)) continue;

    const existingGroup = grouped.get(key);
    if (existingGroup) {
      existingGroup.ebookMatches = capEbookMatchesPreservingLanguages([
        ...(existingGroup.ebookMatches || []),
        match
      ]);
      continue;
    }

    const sourceMeta = resolveSourceMeta(match);
    const cleanIsbn = normalizeIsbn13(match.isbn);

    grouped.set(key, {
      id: `legal-${match.source}-${idx++}`,
      title,
      authors,
      synopsis: match.synopsis || sourceMeta.synopsis,
      publishedYear: match.publishedYear,
      isbn: cleanIsbn || match.isbn,
      categories: match.categories || [],
      coverUrl:
        match.coverUrl ||
        (cleanIsbn ? buildOpenLibraryCoverUrl("isbn", cleanIsbn) : undefined),
      source: match.source,
      confidenceNote: sourceMeta.confidenceNote,
      ebookMatches: [match]
    });
  }

  const standaloneAll = Array.from(grouped.values());
  const personalStandalone = standaloneAll.filter(
    (c) => c.source === "personal_opds"
  );
  const openAccessStandalone = standaloneAll.filter(
    (c) =>
      c.source !== "personal_opds" &&
      !SHADOW_EBOOK_SOURCES.has(c.source as EbookMatch["source"])
  );
  const shadowStandalone = standaloneAll.filter((c) =>
    SHADOW_EBOOK_SOURCES.has(c.source as EbookMatch["source"])
  );

  // Reserve slots for Personal OPDS (up to 4) and curated open-access hits (up to 3),
  // but NEVER let unmatched shadow-library results evict catalog hits.
  const reservedPersonal = Math.min(personalStandalone.length, 4);
  const reservedOpenAccess = Math.min(openAccessStandalone.length, 3);
  const catalogBudget = Math.max(
    4,
    maxTotal - reservedPersonal - reservedOpenAccess
  );
  const trimmedCatalog = candidates.slice(0, catalogBudget);

  const combined = [
    ...personalStandalone.slice(0, reservedPersonal),
    ...trimmedCatalog,
    ...openAccessStandalone,
    ...shadowStandalone
  ];

  return combined.slice(0, maxTotal);
}
