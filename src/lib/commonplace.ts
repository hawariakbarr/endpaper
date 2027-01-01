import type {
  Book,
  JournalPage,
  ReaderAnnotation
} from "@/types/library";
import { normalizeBookGenre } from "@/lib/categorization";
import {
  getAnnotationNotes,
  getAnnotationStyleKind
} from "@/lib/reader-annotations";
import { normalizeSearchText, tokenizeSearchText } from "@/lib/search/text";

export type CommonplaceKind = "highlight" | "underline" | "quote" | "journal";

export interface CommonplaceEntry {
  id: string;
  bookId: string;
  bookTitle: string;
  bookAuthors: string[];
  bookGenre?: string;
  spineColor: string;
  kind: CommonplaceKind;
  text: string;
  notes: string[];
  location?: string;
  pageId?: string;
  createdAt: string;
}

export type ReadNextMood =
  | "match_favorites"
  | "short_light"
  | "deep_immersion"
  | "cozy_evening"
  | "custom";

export interface ReadNextCandidate {
  bookId: string;
  title: string;
  authors: string[];
  genre?: string;
  pageCount?: number;
  status: Book["status"];
  spineColor: string;
  spineTextColor: string;
  reason: string;
  score: number;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function collectCommonplaceEntries(
  books: readonly Book[],
  journalPages: readonly JournalPage[],
  readerAnnotations: readonly ReaderAnnotation[] = []
): CommonplaceEntry[] {
  const bookById = new Map(books.map((b) => [b.id, b]));
  const entries: CommonplaceEntry[] = [];
  const seenKey = new Set<string>();

  for (const ann of readerAnnotations) {
    const book = bookById.get(ann.bookId);
    if (!book) continue;
    const text = (ann.text || "").trim();
    if (!text) continue;
    const key = `${book.id}:${text.toLowerCase().slice(0, 120)}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);

    const style = getAnnotationStyleKind(ann);
    const notes = getAnnotationNotes(ann)
      .map((n) => n.text.trim())
      .filter(Boolean);

    entries.push({
      id: `ann:${ann.id}`,
      bookId: book.id,
      bookTitle: book.title,
      bookAuthors: book.authors,
      bookGenre: normalizeBookGenre(book),
      spineColor: book.spineColor,
      kind: style === "underline" ? "underline" : "highlight",
      text,
      notes,
      location:
        ann.location || (ann.pageNumber ? `Page ${ann.pageNumber}` : undefined),
      createdAt: ann.createdAt || book.updatedAt
    });
  }

  for (const page of journalPages) {
    const book = bookById.get(page.bookId);
    if (!book) continue;

    for (const q of page.quotes || []) {
      const text = (q.text || "").trim();
      if (!text) continue;
      const key = `${book.id}:${text.toLowerCase().slice(0, 120)}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      entries.push({
        id: `quote:${q.id}`,
        bookId: book.id,
        bookTitle: book.title,
        bookAuthors: book.authors,
        bookGenre: normalizeBookGenre(book),
        spineColor: book.spineColor,
        kind: "quote",
        text,
        notes: [],
        location:
          q.location || (q.pageNumber ? `Page ${q.pageNumber}` : undefined),
        pageId: page.id,
        createdAt: q.createdAt || page.updatedAt
      });
    }

    const body = (page.bodyText || "").trim();
    if (body.length >= 24) {
      const key = `journal:${page.id}`;
      if (!seenKey.has(key)) {
        seenKey.add(key);
        entries.push({
          id: key,
          bookId: book.id,
          bookTitle: book.title,
          bookAuthors: book.authors,
          bookGenre: normalizeBookGenre(book),
          spineColor: book.spineColor,
          kind: "journal",
          text: body.slice(0, 600),
          notes: [],
          location: page.title || `Journal P.${page.pageNumber}`,
          pageId: page.id,
          createdAt: page.updatedAt || page.createdAt
        });
      }
    }
  }

  entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return entries;
}

/**
 * Picks up to `count` diverse daily resurface highlights/quotes using a
 * deterministic seed (e.g. today's ISO date + optional shuffle nonce).
 * Prefers distinct books so review cards feel fresh across the whole shelf.
 */
export function pickDailyResurfaceEntries(
  entries: readonly CommonplaceEntry[],
  count = 4,
  seedKey = new Date().toISOString().slice(0, 10)
): CommonplaceEntry[] {
  const uniqueByText: CommonplaceEntry[] = [];
  const seenTexts = new Set<string>();
  for (const entry of entries) {
    const textKey = entry.text.trim().toLowerCase().slice(0, 120);
    if (!textKey || seenTexts.has(textKey)) continue;
    seenTexts.add(textKey);
    uniqueByText.push(entry);
  }

  if (uniqueByText.length <= count) return uniqueByText;

  const ranked = uniqueByText
    .map((entry) => ({
      entry,
      rank: hashSeed(`${seedKey}:${entry.id}`)
    }))
    .sort((a, b) => a.rank - b.rank);

  const picked: CommonplaceEntry[] = [];
  const usedBooks = new Set<string>();

  for (const { entry } of ranked) {
    if (picked.length >= count) break;
    if (!usedBooks.has(entry.bookId)) {
      picked.push(entry);
      usedBooks.add(entry.bookId);
    }
  }

  if (picked.length < count) {
    const pickedIds = new Set(picked.map((p) => p.id));
    for (const { entry } of ranked) {
      if (picked.length >= count) break;
      if (!pickedIds.has(entry.id)) {
        picked.push(entry);
        pickedIds.add(entry.id);
      }
    }
  }

  return picked;
}

export function searchCommonplaceEntries(
  entries: readonly CommonplaceEntry[],
  query: string,
  options?: { bookId?: string; kind?: CommonplaceKind | "all"; limit?: number }
): CommonplaceEntry[] {
  const bookId = options?.bookId;
  const kind = options?.kind ?? "all";
  const tokens = tokenizeSearchText(query);

  const scoped = entries.filter((entry) => {
    if (bookId && bookId !== "all" && entry.bookId !== bookId) return false;
    if (kind !== "all" && entry.kind !== kind) return false;
    return true;
  });

  if (tokens.length === 0) {
    return options?.limit ? scoped.slice(0, options.limit) : scoped;
  }

  const scored = scoped
    .map((entry) => {
      const textNorm = normalizeSearchText(entry.text);
      const notesNorm = normalizeSearchText(entry.notes.join(" "));
      const metaNorm = normalizeSearchText(
        `${entry.bookTitle} ${entry.bookAuthors.join(" ")} ${entry.bookGenre || ""} ${entry.location || ""}`
      );
      let score = 0;
      for (const tok of tokens) {
        if (textNorm.includes(tok)) score += 3;
        if (notesNorm.includes(tok)) score += 2.5;
        if (metaNorm.includes(tok)) score += 1.5;
      }
      return { entry, score };
    })
    .filter((item) => item.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.entry.createdAt.localeCompare(a.entry.createdAt)
    )
    .map((item) => item.entry);

  return options?.limit ? scored.slice(0, options.limit) : scored;
}

/**
 * Formats a clean Obsidian/Notion-ready Markdown export for either a single book
 * or the entire library commonplace book.
 */
export function formatLibraryCommonplaceMarkdown(
  books: readonly Book[],
  journalPages: readonly JournalPage[],
  readerAnnotations: readonly ReaderAnnotation[] = [],
  options?: { bookId?: string; exportedAt?: string }
): string {
  const allEntries = collectCommonplaceEntries(
    books,
    journalPages,
    readerAnnotations
  );
  const filteredEntries =
    options?.bookId && options.bookId !== "all"
      ? allEntries.filter((e) => e.bookId === options.bookId)
      : allEntries;

  const exportedAt = (options?.exportedAt || new Date().toISOString()).slice(
    0,
    10
  );
  const bookById = new Map(books.map((b) => [b.id, b]));
  const grouped = new Map<string, CommonplaceEntry[]>();
  for (const entry of filteredEntries) {
    const list = grouped.get(entry.bookId) ?? [];
    list.push(entry);
    grouped.set(entry.bookId, list);
  }

  const singleBook =
    options?.bookId && options.bookId !== "all"
      ? bookById.get(options.bookId)
      : undefined;

  const lines: string[] = [
    "---",
    `title: "${(singleBook ? `${singleBook.title} — Reading Notes` : "Endpaper Commonplace Book").replace(/"/g, '\\"')}"`,
    `source: "Endpaper"`,
    `exported_at: "${exportedAt}"`,
    `books_count: ${grouped.size}`,
    `entries_count: ${filteredEntries.length}`,
    "---",
    "",
    singleBook
      ? `# ${singleBook.title}`
      : "# Endpaper Commonplace Book",
    ""
  ];

  if (singleBook) {
    const metaParts = [
      singleBook.authors.join(", "),
      normalizeBookGenre(singleBook),
      singleBook.publishedYear ? String(singleBook.publishedYear) : null
    ].filter(Boolean);
    if (metaParts.length > 0) {
      lines.push(`*${metaParts.join(" · ")}*`, "");
    }
  }

  if (grouped.size === 0) {
    lines.push("No highlights, quotes, or journal notes recorded yet.", "");
    return lines.join("\n");
  }

  for (const [bookId, entries] of grouped.entries()) {
    const book = bookById.get(bookId);
    if (!singleBook) {
      lines.push(`## ${book?.title || entries[0].bookTitle}`);
      const meta = [
        (book?.authors || entries[0].bookAuthors).join(", "),
        book ? normalizeBookGenre(book) : entries[0].bookGenre,
        book?.rating ? `${book.rating}/5` : null
      ].filter(Boolean);
      if (meta.length > 0) {
        lines.push(`*${meta.join(" · ")}*`);
      }
      lines.push("");
    }

    for (const entry of entries) {
      const tag =
        entry.kind === "journal"
          ? "Journal"
          : entry.kind === "quote"
            ? "Quote"
            : entry.kind === "underline"
              ? "Underline"
              : "Highlight";
      const loc = entry.location ? ` · ${entry.location}` : "";
      if (entry.kind === "journal") {
        lines.push(`### ${tag}${loc}`, "", entry.text, "");
      } else {
        lines.push(
          `> ${entry.text.replace(/\n+/g, "\n> ")}`,
          `> — *${tag}${loc}*`,
          ""
        );
        for (const note of entry.notes) {
          lines.push(`- **Note:** ${note}`);
        }
        if (entry.notes.length > 0) lines.push("");
      }
    }
  }

  return lines.join("\n").trimEnd() + "\n";
}

/**
 * Deterministically ranks books from the user's Want to Read (and Paused) shelf
 * for "What Should I Read Next?" based on favorite genres, length, and mood prompt.
 */
export function recommendNextReadsDeterministic(
  books: readonly Book[],
  options?: { mood?: ReadNextMood; prompt?: string; limit?: number }
): ReadNextCandidate[] {
  const mood = options?.mood ?? "match_favorites";
  const promptTokens = tokenizeSearchText(options?.prompt || "");
  const limit = options?.limit ?? 3;

  const candidates = books.filter(
    (b) =>
      !b.isPersonalJournal &&
      !b.isBirthdayEdition &&
      (b.status === "want_to_read" || b.status === "paused")
  );
  if (candidates.length === 0) return [];

  // Learn user's favorite genres from finished/favorite/high-rated books
  const favGenreScore = new Map<string, number>();
  for (const b of books) {
    if (b.isPersonalJournal || b.isBirthdayEdition) continue;
    const g = normalizeBookGenre(b);
    if (!g || g === "Other") continue;
    let weight = 0;
    if (b.isFavorite) weight += 3;
    if ((b.rating ?? 0) >= 4) weight += 2;
    if (b.status === "finished") weight += 1;
    if (weight > 0) {
      favGenreScore.set(g, (favGenreScore.get(g) ?? 0) + weight);
    }
  }

  const scored: ReadNextCandidate[] = candidates.map((book) => {
    const genre = normalizeBookGenre(book);
    const pages = book.pageCount || 0;
    let score = book.status === "want_to_read" ? 10 : 6;
    const reasons: string[] = [];

    if (book.ebookFormat) {
      score += 2;
      reasons.push(`ready to read (${book.ebookFormat.toUpperCase()})`);
    }

    const affinity = genre ? (favGenreScore.get(genre) ?? 0) : 0;

    if (mood === "match_favorites") {
      score += Math.min(12, affinity * 2);
      if (affinity > 0 && genre) {
        reasons.push(`matches your favorite genre (${genre})`);
      }
    } else if (mood === "short_light") {
      if (pages > 0 && pages <= 240) {
        score += 12;
        reasons.push(`quick read (${pages} pages)`);
      } else if (pages > 0 && pages <= 320) {
        score += 5;
      } else if (pages > 420) {
        score -= 4;
      }
      if (genre === "Poetry" || genre === "Essays" || genre === "Manga and Comics") {
        score += 5;
        reasons.push(`light pacing (${genre})`);
      }
    } else if (mood === "deep_immersion") {
      if (pages >= 380) {
        score += 12;
        reasons.push(`immersive volume (${pages} pages)`);
      } else if (pages >= 280) {
        score += 5;
      }
      if (
        genre === "Literary Fiction" ||
        genre === "Historical" ||
        genre === "Sci-Fi" ||
        genre === "Fantasy"
      ) {
        score += 5;
      }
    } else if (mood === "cozy_evening") {
      if (
        genre === "Japanese and Asian Lit" ||
        genre === "Essays" ||
        genre === "Romance" ||
        genre === "Literary Fiction"
      ) {
        score += 10;
        reasons.push(`warm evening fit (${genre})`);
      }
      if (pages > 0 && pages <= 340) score += 4;
    }

    if (promptTokens.length > 0) {
      const hay = normalizeSearchText(
        `${book.title} ${book.authors.join(" ")} ${genre || ""} ${book.synopsis || ""} ${book.categories.join(" ")}`
      );
      let hits = 0;
      for (const tok of promptTokens) {
        if (hay.includes(tok)) hits += 1;
      }
      if (hits > 0) {
        score += hits * 8;
        reasons.push("matches your mood prompt");
      }
    }

    if (reasons.length === 0) {
      reasons.push(
        book.status === "paused"
          ? "waiting to be resumed on your shelf"
          : genre
            ? `on your Want to Read shelf (${genre})`
            : "waiting on your Want to Read shelf"
      );
    }

    return {
      bookId: book.id,
      title: book.title,
      authors: book.authors,
      genre,
      pageCount: book.pageCount,
      status: book.status,
      spineColor: book.spineColor,
      spineTextColor: book.spineTextColor,
      reason: reasons.slice(0, 2).join(" · "),
      score
    };
  });

  return scored
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, limit);
}
