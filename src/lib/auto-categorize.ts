import {
  BOOK_GENRES,
  deterministicCollectionColor,
  getBookCollectionIds,
  inferGenreFromRawSubjects,
  isValidBookGenre
} from "@/lib/categorization";
import { getAiConfig } from "@/lib/ai";
import type { Book, BookGenre, Collection } from "@/types/library";

export interface AutoCategorizeGenreSuggestion {
  bookId: string;
  title: string;
  authors: string[];
  currentGenre?: BookGenre;
  suggestedGenre: BookGenre;
  reason: string;
  source: "ai" | "rules";
}

export interface AutoCategorizeCollectionSuggestion {
  name: string;
  color: string;
  reason: string;
  bookIds: string[];
  existingCollectionId?: string;
  source: "ai" | "rules";
}

export interface AutoCategorizePreview {
  usedAi: boolean;
  aiConfigured: boolean;
  modelName?: string;
  fallbackNote?: string;
  scannedBooksCount: number;
  genreUpdates: AutoCategorizeGenreSuggestion[];
  collectionSuggestions: AutoCategorizeCollectionSuggestion[];
}

function isCategorizableBook(book: Book): boolean {
  return !book.isPersonalJournal && !book.isBirthdayEdition;
}

/**
 * Pure deterministic categorization plan (0ms, zero network, works offline):
 * - Re-infers genre for books missing a valid genre or currently marked "Other"
 *   using raw subjects, title, authors, language, and synopsis.
 * - Suggests author-based or genre-based collections when an author has >= 2 books
 *   not yet grouped under a matching collection.
 */
export function buildDeterministicCategorizationPlan(
  books: Book[],
  collections: Collection[]
): {
  genreUpdates: AutoCategorizeGenreSuggestion[];
  collectionSuggestions: AutoCategorizeCollectionSuggestion[];
} {
  const eligible = books.filter(isCategorizableBook);
  const genreUpdates: AutoCategorizeGenreSuggestion[] = [];

  for (const book of eligible) {
    const current = isValidBookGenre(book.genre) ? book.genre : undefined;
    if (current && current !== "Other") continue;

    const inferred = inferGenreFromRawSubjects(book.categories, {
      title: book.title,
      authors: book.authors,
      language: book.language,
      synopsis: book.synopsis
    });

    if (inferred !== "Other") {
      genreUpdates.push({
        bookId: book.id,
        title: book.title,
        authors: book.authors,
        currentGenre: current,
        suggestedGenre: inferred,
        reason:
          book.categories.length > 0
            ? `Matched subject metadata (${book.categories.slice(0, 2).join(", ")})`
            : "Matched title, author, language, or synopsis cues",
        source: "rules"
      });
    }
  }

  // Suggest author shelf collections when an author has >= 2 books
  const byAuthor = new Map<string, { display: string; books: Book[] }>();
  for (const book of eligible) {
    const primary = (book.authors[0] || "").trim();
    const key = primary.toLowerCase();
    if (!primary || key === "unknown") continue;
    const entry = byAuthor.get(key);
    if (entry) entry.books.push(book);
    else byAuthor.set(key, { display: primary, books: [book] });
  }

  const existingByName = new Map(
    collections.map((c) => [c.name.trim().toLowerCase(), c])
  );

  const collectionSuggestions: AutoCategorizeCollectionSuggestion[] = [];
  const multiBookAuthors = Array.from(byAuthor.values())
    .filter((a) => a.books.length >= 2)
    .sort((a, b) => b.books.length - a.books.length || a.display.localeCompare(b.display))
    .slice(0, 4);

  for (const group of multiBookAuthors) {
    const existing = existingByName.get(group.display.toLowerCase());
    const missingIds = existing
      ? group.books
          .filter((b) => !getBookCollectionIds(b).includes(existing.id))
          .map((b) => b.id)
      : group.books.map((b) => b.id);
    if (missingIds.length === 0) continue;
    collectionSuggestions.push({
      name: existing ? existing.name : group.display,
      color: existing?.color || deterministicCollectionColor(group.display),
      reason: `${group.books.length} books by ${group.display}`,
      bookIds: missingIds,
      existingCollectionId: existing?.id,
      source: "rules"
    });
  }

  return { genreUpdates, collectionSuggestions };
}

interface RawAiCategorizationPayload {
  genres?: Array<{
    bookId?: string;
    genre?: string;
    reason?: string;
  }>;
  collections?: Array<{
    name?: string;
    reason?: string;
    bookIds?: string[];
  }>;
}

export function parseAiCategorizationPayload(
  rawText: string,
  eligibleBooks: Book[],
  existingCollections: Collection[]
): {
  genreUpdates: AutoCategorizeGenreSuggestion[];
  collectionSuggestions: AutoCategorizeCollectionSuggestion[];
} | null {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: RawAiCategorizationPayload | null = null;
  try {
    parsed = JSON.parse(cleaned) as RawAiCategorizationPayload;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        parsed = JSON.parse(
          cleaned.slice(start, end + 1)
        ) as RawAiCategorizationPayload;
      } catch {
        return null;
      }
    }
  }

  if (!parsed || typeof parsed !== "object") return null;

  const bookById = new Map(eligibleBooks.map((b) => [b.id, b]));
  const existingByName = new Map(
    existingCollections.map((c) => [c.name.trim().toLowerCase(), c])
  );

  const seenBookIds = new Set<string>();
  const genreUpdates: AutoCategorizeGenreSuggestion[] = [];

  for (const item of parsed.genres || []) {
    if (!item || typeof item.bookId !== "string") continue;
    if (seenBookIds.has(item.bookId)) continue;
    const book = bookById.get(item.bookId);
    if (!book) continue;
    if (!isValidBookGenre(item.genre)) continue;

    const current = isValidBookGenre(book.genre) ? book.genre : undefined;
    if (item.genre === current) continue;

    seenBookIds.add(item.bookId);
    genreUpdates.push({
      bookId: book.id,
      title: book.title,
      authors: book.authors,
      currentGenre: current,
      suggestedGenre: item.genre,
      reason:
        typeof item.reason === "string" && item.reason.trim()
          ? item.reason.trim().slice(0, 120)
          : `Classified as ${item.genre}`,
      source: "ai"
    });
  }

  const seenColNames = new Set<string>();
  const collectionSuggestions: AutoCategorizeCollectionSuggestion[] = [];

  for (const col of parsed.collections || []) {
    if (!col || typeof col.name !== "string") continue;
    const trimmedName = col.name.trim().replace(/\s+/g, " ").slice(0, 48);
    const key = trimmedName.toLowerCase();
    if (!trimmedName || seenColNames.has(key)) continue;

    const validBookIds = Array.from(
      new Set(
        (col.bookIds || []).filter(
          (id): id is string => typeof id === "string" && bookById.has(id)
        )
      )
    );
    if (validBookIds.length < 2) continue;

    const existing = existingByName.get(key);
    const missingIds = existing
      ? validBookIds.filter((id) => {
          const b = bookById.get(id);
          return b ? !getBookCollectionIds(b).includes(existing.id) : false;
        })
      : validBookIds;

    if (missingIds.length === 0) continue;

    seenColNames.add(key);
    collectionSuggestions.push({
      name: existing ? existing.name : trimmedName,
      color: existing?.color || deterministicCollectionColor(trimmedName),
      reason:
        typeof col.reason === "string" && col.reason.trim()
          ? col.reason.trim().slice(0, 120)
          : `Curated theme across ${validBookIds.length} books`,
      bookIds: missingIds,
      existingCollectionId: existing?.id,
      source: "ai"
    });

    if (collectionSuggestions.length >= 5) break;
  }

  return { genreUpdates, collectionSuggestions };
}

export async function buildAutoCategorizePreview(
  books: Book[],
  collections: Collection[],
  options?: { useAi?: boolean; includeCollections?: boolean }
): Promise<AutoCategorizePreview> {
  const eligible = books.filter(isCategorizableBook);
  const aiConfig = getAiConfig();
  const wantAi = options?.useAi !== false && aiConfig.configured;
  const includeCollections = options?.includeCollections !== false;

  const deterministic = buildDeterministicCategorizationPlan(eligible, collections);

  if (!wantAi || eligible.length === 0) {
    return {
      usedAi: false,
      aiConfigured: aiConfig.configured,
      modelName: aiConfig.configured ? aiConfig.textModel : undefined,
      fallbackNote:
        options?.useAi !== false && !aiConfig.configured
          ? "AI is not configured; using instant metadata rules."
          : undefined,
      scannedBooksCount: eligible.length,
      genreUpdates: deterministic.genreUpdates,
      collectionSuggestions: includeCollections
        ? deterministic.collectionSuggestions
        : []
    };
  }

  // Keep payload compact and safe for small VPS latency (<25 books per request)
  const batch = eligible.slice(0, 25).map((b) => ({
    id: b.id,
    title: b.title,
    authors: b.authors.slice(0, 2),
    currentGenre: b.genre || "Other",
    language: b.language || "",
    publishedYear: b.publishedYear || null,
    subjects: b.categories.slice(0, 4),
    synopsis: (b.synopsis || "").slice(0, 180)
  }));

  const existingCollectionNames = collections.map((c) => c.name);
  const systemPrompt = [
    "You organize a calm, editorial personal library.",
    `Allowed genres (choose EXACT string only): ${BOOK_GENRES.join(", ")}.`,
    "Return strictly valid JSON with keys `genres` and `collections`.",
    "1. `genres`: include ONLY books whose `currentGenre` is missing, \"Other\", or clearly wrong. Format: [{\"bookId\":\"...\",\"genre\":\"...\",\"reason\":\"short 6-10 word reason\"}].",
    includeCollections
      ? `2. \`collections\`: propose up to 4 calm, meaningful thematic collections (each with >= 2 books, concise 2-3 word editorial names like "Cozy Tokyo" or "Indonesian Fiction"). Reuse existing collection names when fitting (${existingCollectionNames.join(", ") || "none yet"}). Format: [{"name":"...","reason":"short reason","bookIds":["..."]}].`
      : "2. `collections`: return [].",
    "Never invent bookIds. Output JSON only, no markdown fences."
  ].join("\n");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18_000);

  try {
    const res = await fetch(`${aiConfig.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${aiConfig.apiKey}`
      },
      body: JSON.stringify({
        model: aiConfig.textModel,
        temperature: 0.2,
        max_tokens: 1400,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: JSON.stringify({ books: batch }) }
        ]
      }),
      signal: controller.signal
    });

    if (!res.ok) {
      throw new Error(`AI provider returned HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content || "";
    const parsed = parseAiCategorizationPayload(content, eligible, collections);

    if (!parsed) {
      throw new Error("AI response could not be parsed as valid JSON");
    }

    // Merge AI genre updates with deterministic fallback for any untouched "Other" books
    const aiBookIds = new Set(parsed.genreUpdates.map((g) => g.bookId));
    const mergedGenres = [
      ...parsed.genreUpdates,
      ...deterministic.genreUpdates.filter((g) => !aiBookIds.has(g.bookId))
    ];

    // Merge AI collections with deterministic author collections (deduped by lowercase name)
    const seenCols = new Set(
      parsed.collectionSuggestions.map((c) => c.name.toLowerCase())
    );
    const mergedCols = includeCollections
      ? [
          ...parsed.collectionSuggestions,
          ...deterministic.collectionSuggestions.filter(
            (c) => !seenCols.has(c.name.toLowerCase())
          )
        ].slice(0, 5)
      : [];

    return {
      usedAi: true,
      aiConfigured: true,
      modelName: aiConfig.textModel,
      scannedBooksCount: eligible.length,
      genreUpdates: mergedGenres,
      collectionSuggestions: mergedCols
    };
  } catch (err) {
    return {
      usedAi: false,
      aiConfigured: true,
      modelName: aiConfig.textModel,
      fallbackNote:
        err instanceof Error
          ? `AI unavailable (${err.message}); showing instant rule-based suggestions.`
          : "AI unavailable; showing instant rule-based suggestions.",
      scannedBooksCount: eligible.length,
      genreUpdates: deterministic.genreUpdates,
      collectionSuggestions: includeCollections
        ? deterministic.collectionSuggestions
        : []
    };
  } finally {
    clearTimeout(timeout);
  }
}
