import type {
  Book,
  Collection,
  JournalPage,
  ReaderAnnotation
} from "@/types/library";
import { getBookCollectionIds, normalizeBookGenre } from "@/lib/categorization";
import {
  extractQueryIsbn,
  normalizeIsbn13,
  normalizeSearchText,
  tokenizeSearchText
} from "@/lib/search/text";

export interface LocalSearchHit {
  key: string;
  book: Book;
  kind: "book" | "journal" | "pen_note" | "quote" | "highlight" | "note";
  snippet: string;
  pageId?: string;
  initialView?: "notes" | "read";
  score: number;
}

export interface LocalSearchResult {
  hits: LocalSearchHit[];
  totalMatches: number;
}

export interface LocalLibrarySearchInput {
  books: readonly Book[];
  collections: readonly Collection[];
  journalPages: readonly JournalPage[];
  readerAnnotations?: readonly ReaderAnnotation[];
}

function allTokensMatch(haystack: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  for (const token of tokens) {
    if (!haystack.includes(token)) return false;
  }
  return true;
}

function scoreBookFields(
  book: Book,
  colNames: readonly string[],
  normQuery: string,
  tokens: readonly string[],
  queryIsbn13: string | undefined
): number {
  const normTitle = normalizeSearchText(book.title);
  const normSubtitle = normalizeSearchText(book.subtitle || "");
  const normAuthors = normalizeSearchText(book.authors.join(" "));
  const normCategories = normalizeSearchText(book.categories.join(" "));
  const normGenre = normalizeSearchText(normalizeBookGenre(book) || "");
  const normCols = normalizeSearchText(colNames.join(" "));
  const normSynopsis = normalizeSearchText(book.synopsis || "");
  const bookIsbn13 = normalizeIsbn13(book.isbn);
  const normIsbnRaw = normalizeSearchText(book.isbn || "");

  let best = 0;

  if (queryIsbn13 && bookIsbn13 && bookIsbn13 === queryIsbn13) {
    best = Math.max(best, 950);
  } else if (normIsbnRaw && normQuery && normIsbnRaw.includes(normQuery.replace(/\s+/g, ""))) {
    best = Math.max(best, 900);
  }

  if (normTitle === normQuery) {
    best = Math.max(best, 1000);
  } else if (normTitle.startsWith(normQuery)) {
    best = Math.max(best, 800);
  } else if (allTokensMatch(normTitle, tokens)) {
    best = Math.max(best, 700);
  }

  const titleAndSub = `${normTitle} ${normSubtitle}`.trim();
  if (normSubtitle && allTokensMatch(normSubtitle, tokens)) {
    best = Math.max(best, 620);
  } else if (allTokensMatch(titleAndSub, tokens)) {
    best = Math.max(best, 600);
  }

  if (allTokensMatch(normAuthors, tokens)) {
    best = Math.max(best, 560);
  }

  const identityText = `${titleAndSub} ${normAuthors} ${normIsbnRaw} ${bookIsbn13 || ""}`.trim();
  if (allTokensMatch(identityText, tokens)) {
    best = Math.max(best, 500);
  }

  const taxonomyText = `${normCategories} ${normGenre} ${normCols}`.trim();
  if (allTokensMatch(taxonomyText, tokens)) {
    best = Math.max(best, 320);
  }

  if (normSynopsis && allTokensMatch(normSynopsis, tokens)) {
    best = Math.max(best, 260);
  }

  const fullBookText = `${identityText} ${taxonomyText} ${normSynopsis}`.trim();
  if (best === 0 && allTokensMatch(fullBookText, tokens)) {
    best = 240;
  }

  return best;
}

function scoreTextSnippet(
  rawText: string,
  normQuery: string,
  tokens: readonly string[],
  baseScore: number
): number {
  const norm = normalizeSearchText(rawText);
  if (!norm || !allTokensMatch(norm, tokens)) return 0;
  return baseScore + (norm.includes(normQuery) ? 40 : 0);
}

/**
 * Unified local library search used by QuickJumpModal.
 * Supports multi-word cross-field queries, NFKD diacritic folding, ISBN-10/13,
 * subtitles, synopses, journal pages, quotes, pen notes, and reader annotations.
 */
export function searchLocalLibrary(
  rawQuery: string,
  input: LocalLibrarySearchInput,
  options: { limit?: number } = {}
): LocalSearchResult {
  const limit = options.limit ?? 12;
  const { books, collections, journalPages, readerAnnotations = [] } = input;
  const trimmed = rawQuery.trim();

  if (!trimmed) {
    const initial: LocalSearchHit[] = books.slice(0, Math.min(limit, 8)).map((book) => ({
      key: `book-${book.id}`,
      book,
      kind: "book",
      snippet: book.authors.join(", "),
      score: 0
    }));
    return { hits: initial, totalMatches: books.length };
  }

  const normQuery = normalizeSearchText(trimmed);
  const tokens = tokenizeSearchText(trimmed, 1);
  const queryIsbn13 = extractQueryIsbn(trimmed)?.isbn13;
  if (!normQuery || tokens.length === 0) {
    return { hits: [], totalMatches: 0 };
  }

  const bookMap = new Map(books.map((b) => [b.id, b]));
  const collectionNameMap = new Map(collections.map((c) => [c.id, c.name]));
  const results: LocalSearchHit[] = [];

  for (const book of books) {
    const genre = normalizeBookGenre(book) || "";
    const colNames = getBookCollectionIds(book)
      .map((cid) => collectionNameMap.get(cid) || "")
      .filter(Boolean);

    const score = scoreBookFields(book, colNames, normQuery, tokens, queryIsbn13);
    if (score > 0) {
      const metaParts = [
        book.authors.join(", "),
        genre || book.status.replace(/_/g, " "),
        ...colNames.slice(0, 2)
      ].filter(Boolean);
      results.push({
        key: `book-${book.id}`,
        book,
        kind: "book",
        snippet: metaParts.join(" · "),
        score
      });
    }
  }

  for (const page of journalPages) {
    const book = bookMap.get(page.bookId);
    if (!book) continue;

    const pageScore = scoreTextSnippet(
      `${page.title} ${page.bodyText}`,
      normQuery,
      tokens,
      220
    );
    if (pageScore > 0) {
      results.push({
        key: `page-${page.id}`,
        book,
        kind: "journal",
        pageId: page.id,
        snippet: page.bodyText.slice(0, 120) || page.title,
        score: pageScore
      });
    }

    for (const note of page.spatialNotes) {
      const noteScore = scoreTextSnippet(note.text, normQuery, tokens, 210);
      if (noteScore > 0) {
        results.push({
          key: `note-${note.id}`,
          book,
          kind: "pen_note",
          pageId: page.id,
          snippet: note.text,
          score: noteScore
        });
      }
    }

    for (const quote of page.quotes) {
      const quoteScore = scoreTextSnippet(quote.text, normQuery, tokens, 215);
      if (quoteScore > 0) {
        results.push({
          key: `quote-${quote.id}`,
          book,
          kind: "quote",
          pageId: page.id,
          snippet: quote.text,
          score: quoteScore
        });
      }
    }
  }

  for (const ann of readerAnnotations) {
    const book = bookMap.get(ann.bookId);
    if (!book) continue;

    const hlScore = scoreTextSnippet(ann.text, normQuery, tokens, 230);
    if (hlScore > 0) {
      results.push({
        key: `ann-${ann.id}`,
        book,
        kind: "highlight",
        initialView: "notes",
        snippet: ann.text,
        score: hlScore
      });
    }

    if (ann.notes && ann.notes.length > 0) {
      for (const note of ann.notes) {
        const annNoteScore = scoreTextSnippet(note.text, normQuery, tokens, 225);
        if (annNoteScore > 0) {
          results.push({
            key: `ann-note-${note.id}`,
            book,
            kind: "note",
            initialView: "notes",
            snippet: note.text,
            score: annNoteScore
          });
        }
      }
    } else if (ann.note) {
      const legacyScore = scoreTextSnippet(ann.note, normQuery, tokens, 225);
      if (legacyScore > 0) {
        results.push({
          key: `ann-note-${ann.id}`,
          book,
          kind: "note",
          initialView: "notes",
          snippet: ann.note,
          score: legacyScore
        });
      }
    }
  }

  results.sort((a, b) => b.score - a.score);

  return {
    hits: results.slice(0, limit),
    totalMatches: results.length
  };
}

/**
 * Filters and ranks books for IndexCatalogView with full parity to QuickJumpModal
 * (multi-word cross-field, diacritics, ISBN, subtitle, synopsis, journal pages, and reader annotations).
 */
export function filterAndRankLocalBooks(
  rawQuery: string,
  books: readonly Book[],
  input: {
    collections: readonly Collection[];
    journalPages: readonly JournalPage[];
    readerAnnotations?: readonly ReaderAnnotation[];
  }
): Book[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [...books];

  const normQuery = normalizeSearchText(trimmed);
  const tokens = tokenizeSearchText(trimmed, 1);
  const queryIsbn13 = extractQueryIsbn(trimmed)?.isbn13;
  if (!normQuery || tokens.length === 0) return [];

  const collectionNameMap = new Map(input.collections.map((c) => [c.id, c.name]));

  const pagesByBook = new Map<string, JournalPage[]>();
  for (const page of input.journalPages) {
    const list = pagesByBook.get(page.bookId) || [];
    list.push(page);
    pagesByBook.set(page.bookId, list);
  }

  const annotationsByBook = new Map<string, ReaderAnnotation[]>();
  for (const ann of input.readerAnnotations ?? []) {
    const list = annotationsByBook.get(ann.bookId) || [];
    list.push(ann);
    annotationsByBook.set(ann.bookId, list);
  }

  const scored: Array<{ book: Book; score: number; index: number }> = [];

  for (let i = 0; i < books.length; i += 1) {
    const book = books[i];
    const colNames = getBookCollectionIds(book)
      .map((cid) => collectionNameMap.get(cid) || "")
      .filter(Boolean);

    let bestScore = scoreBookFields(book, colNames, normQuery, tokens, queryIsbn13);

    const pages = pagesByBook.get(book.id) || [];
    for (const page of pages) {
      bestScore = Math.max(
        bestScore,
        scoreTextSnippet(`${page.title} ${page.bodyText}`, normQuery, tokens, 220)
      );
      for (const note of page.spatialNotes) {
        bestScore = Math.max(
          bestScore,
          scoreTextSnippet(note.text, normQuery, tokens, 210)
        );
      }
      for (const quote of page.quotes) {
        bestScore = Math.max(
          bestScore,
          scoreTextSnippet(quote.text, normQuery, tokens, 215)
        );
      }
    }

    const anns = annotationsByBook.get(book.id) || [];
    for (const ann of anns) {
      bestScore = Math.max(
        bestScore,
        scoreTextSnippet(ann.text, normQuery, tokens, 230)
      );
      if (ann.notes && ann.notes.length > 0) {
        for (const note of ann.notes) {
          bestScore = Math.max(
            bestScore,
            scoreTextSnippet(note.text, normQuery, tokens, 225)
          );
        }
      } else if (ann.note) {
        bestScore = Math.max(
          bestScore,
          scoreTextSnippet(ann.note, normQuery, tokens, 225)
        );
      }
    }

    if (bestScore > 0) {
      scored.push({ book, score: bestScore, index: i });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.book);
}
