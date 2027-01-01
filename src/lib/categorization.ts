import type {
  Book,
  BookGenre,
  BookLengthBucket,
  Collection,
  ShelfScope,
  ShelfTabId
} from "@/types/library";
import { languageDisplayName } from "@/lib/language";

export const BOOK_GENRES: readonly BookGenre[] = [
  "Literary Fiction",
  "Japanese and Asian Lit",
  "Fantasy",
  "Romance",
  "Mystery and Thriller",
  "Sci-Fi",
  "Historical",
  "Manga and Comics",
  "Essays",
  "Self-Growth",
  "Poetry",
  "Non-Fiction",
  "Children and YA",
  "Other"
] as const;

const BOOK_GENRE_SET = new Set<string>(BOOK_GENRES);

export const COLLECTION_DOT_SWATCHES = [
  { name: "Terracotta", hex: "#B85D3B" },
  { name: "Sage", hex: "#4D6B57" },
  { name: "Slate Navy", hex: "#263B59" },
  { name: "Cobalt Ink", hex: "#1F3FB0" },
  { name: "Ochre", hex: "#9A6B2F" },
  { name: "Plum Folio", hex: "#553852" },
  { name: "Warm Graphite", hex: "#645D55" }
] as const;

export const DEFAULT_COLLECTION_COLOR = "#645D55";

export function isValidBookGenre(value: unknown): value is BookGenre {
  return typeof value === "string" && BOOK_GENRE_SET.has(value);
}

export function deterministicCollectionColor(name: string): string {
  const norm = name.trim().toLowerCase();
  if (!norm) return DEFAULT_COLLECTION_COLOR;
  let hash = 2166136261;
  for (let i = 0; i < norm.length; i++) {
    hash ^= norm.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return COLLECTION_DOT_SWATCHES[Math.abs(hash) % COLLECTION_DOT_SWATCHES.length]
    .hex;
}

export function getBookCollectionIds(book: Pick<Book, "collectionIds">): string[] {
  return Array.isArray(book.collectionIds) ? book.collectionIds : [];
}

interface GenreRule {
  genre: BookGenre;
  patterns: RegExp[];
}

const GENRE_RULES: GenreRule[] = [
  {
    genre: "Manga and Comics",
    patterns: [
      /\bmanga\b/,
      /\bcomics?\b/,
      /\bgraphic novels?\b/,
      /\bmanhwa\b/,
      /\bmanhua\b/,
      /\bwebtoon\b/,
      /\bbande dessinee\b/
    ]
  },
  {
    genre: "Poetry",
    patterns: [/\bpoetry\b/, /\bpoems?\b/, /\bhaiku\b/, /\bverse\b/, /\bsonnets?\b/]
  },
  {
    genre: "Japanese and Asian Lit",
    patterns: [
      /\bjapanese\b/,
      /\bindonesian\b/,
      /\bkorean\b/,
      /\bchinese\b/,
      /\basian lit/,
      /\beast asian\b/,
      /\bsoutheast asian\b/,
      /\bsastra indonesia\b/
    ]
  },
  {
    genre: "Mystery and Thriller",
    patterns: [
      /\bmystery\b/,
      /\bthrillers?\b/,
      /\bdetective\b/,
      /\bcrime\b/,
      /\bsuspense\b/,
      /\bnoir\b/,
      /\bmurder\b/,
      /\bespionage\b/,
      /\bwhodunit\b/
    ]
  },
  {
    genre: "Sci-Fi",
    patterns: [
      /\bscience fiction\b/,
      /\bsci[- ]?fi\b/,
      /\bcyberpunk\b/,
      /\bdystopi/,
      /\bspace opera\b/,
      /\bspeculative fiction\b/,
      /\btime travel\b/
    ]
  },
  {
    genre: "Fantasy",
    patterns: [
      /\bfantasy\b/,
      /\bmagical realism\b/,
      /\bmagic\b/,
      /\bmythology\b/,
      /\bfairy tales?\b/,
      /\bfolklore\b/,
      /\bparanormal\b/,
      /\bdragons?\b/,
      /\bwizard\b/
    ]
  },
  {
    genre: "Romance",
    patterns: [/\bromance\b/, /\blove stor/, /\bromantic\b/, /\bchick lit\b/]
  },
  {
    genre: "Historical",
    patterns: [
      /\bhistorical\b/,
      /\bhistory\b/,
      /\bworld war\b/,
      /\bancient\b/,
      /\bmedieval\b/
    ]
  },
  {
    genre: "Children and YA",
    patterns: [
      /\byoung adult\b/,
      /\bjuvenile\b/,
      /\bchildren(?:'s)?\b/,
      /\bmiddle grade\b/,
      /\bpicture books?\b/,
      /\bcoming of age\b/,
      /\bya fiction\b/
    ]
  },
  {
    genre: "Essays",
    patterns: [
      /\bessays?\b/,
      /\bliterary collections?\b/,
      /\bcriticism\b/,
      /\bantholog/,
      /\bcolumns?\b/,
      /\bletters\b/
    ]
  },
  {
    genre: "Self-Growth",
    patterns: [
      /\bself[- ]?help\b/,
      /\bpersonal growth\b/,
      /\bself[- ]?improvement\b/,
      /\bself[- ]?growth\b/,
      /\bproductivity\b/,
      /\bhabits?\b/,
      /\bmindfulness\b/,
      /\bstoicism\b/,
      /\bpsychology\b/,
      /\bmotivation\b/,
      /\bleadership\b/,
      /\bpersonal finance\b/
    ]
  },
  {
    genre: "Non-Fiction",
    patterns: [
      /\bnon[- ]?fiction\b/,
      /\bbiograph/,
      /\bautobiograph/,
      /\bmemoirs?\b/,
      /\bphilosophy\b/,
      /\bscience\b/,
      /\bnature\b/,
      /\btravel\b/,
      /\bcooking\b/,
      /\bfood\b/,
      /\bart\b/,
      /\bdesign\b/,
      /\barchitecture\b/,
      /\bpolitics\b/,
      /\beconomics\b/,
      /\bsociology\b/,
      /\breligion\b/,
      /\btechnology\b/,
      /\bcomputers?\b/,
      /\bbusiness\b/,
      /\beducation\b/,
      /\bhealth\b/,
      /\bmusic\b/,
      /\bphotography\b/,
      /\bculture\b/,
      /\bjournalism\b/,
      /\breference\b/,
      /\burban\b/
    ]
  },
  {
    genre: "Literary Fiction",
    patterns: [
      /\bliterary\b/,
      /\bclassics?\b/,
      /\bfiction\b/,
      /\bnovels?\b/,
      /\bshort stories\b/,
      /\bdrama\b/,
      /\bsatire\b/,
      /\bbooks about books\b/
    ]
  }
];

function normalizeRawText(values: string[]): string {
  return values
    .join(" | ")
    .toLowerCase()
    .replace(/[_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function inferGenreFromRawSubjects(
  rawSubjects: string[],
  hints?: {
    title?: string;
    authors?: string[];
    language?: string;
    synopsis?: string;
  }
): BookGenre {
  const haystack = normalizeRawText(rawSubjects || []);

  if (haystack) {
    for (const rule of GENRE_RULES) {
      if (rule.patterns.some((re) => re.test(haystack))) {
        return rule.genre;
      }
    }
  }

  // Clear fallback cues when Raw Subjects yielded no match
  if (hints) {
    const titleText = (hints.title || "").toLowerCase();
    const authorText = (hints.authors || []).join(" ").toLowerCase();
    const synopsisText = (hints.synopsis || "").toLowerCase();
    const lang = (hints.language || "").toLowerCase().trim();
    if (/\bmanga\b|\bcomic\b/.test(titleText)) return "Manga and Comics";
    if (/\bpoems?\b|\bpoetry\b|\bhaiku\b/.test(titleText)) return "Poetry";
    if (/\bessays?\b/.test(titleText)) return "Essays";
    if (
      lang === "ja" ||
      lang === "id" ||
      lang === "ko" ||
      lang === "zh" ||
      /\b(tokyo|kyoto|jakarta|seoul|osaka)\b/.test(titleText) ||
      /\b(murakami|kawaguchi|yagisawa|yoshimoto|chudori|han kang|ogawa|sayaka murata|pramoedya|tereliye|tere liye|hirata|dee lestari|eka kurniawan)\b/.test(
        authorText
      )
    ) {
      return "Japanese and Asian Lit";
    }
    if (synopsisText) {
      for (const rule of GENRE_RULES) {
        if (rule.patterns.some((re) => re.test(synopsisText))) {
          return rule.genre;
        }
      }
    }
  }

  return "Other";
}

export function normalizeBookGenre(
  book: Pick<
    Book,
    | "isPersonalJournal"
    | "genre"
    | "categories"
    | "title"
    | "authors"
    | "language"
    | "synopsis"
  >
): BookGenre | undefined {
  if (book.isPersonalJournal) return undefined;
  if (isValidBookGenre(book.genre)) return book.genre;
  return inferGenreFromRawSubjects(book.categories, {
    title: book.title,
    authors: book.authors,
    language: book.language,
    synopsis: book.synopsis
  });
}

export function getBookDecade(publishedYear?: number): string | undefined {
  if (!publishedYear || !Number.isFinite(publishedYear)) return undefined;
  const year = Math.trunc(publishedYear);
  if (year < 1000 || year > 2100) return undefined;
  if (year < 1950) return "Classic (<1950)";
  const decade = Math.floor(year / 10) * 10;
  return `${decade}s`;
}

export function getBookLengthBucket(
  pageCount?: number
): BookLengthBucket | undefined {
  if (!pageCount || !Number.isFinite(pageCount) || pageCount <= 0) {
    return undefined;
  }
  if (pageCount < 220) return "short";
  if (pageCount <= 420) return "medium";
  return "long";
}

export function formatLengthBucketLabel(bucket: BookLengthBucket): string {
  if (bucket === "short") return "Short (<220p)";
  if (bucket === "medium") return "Medium (220–420p)";
  return "Long (420p+)";
}

export function formatShelfFormatLabel(
  format: "physical" | "kindle" | "ebook"
): string {
  if (format === "ebook") return "Attached Ebook";
  if (format === "kindle") return "Kindle";
  return "Physical";
}

export function shelfScopeKey(scope: ShelfScope): string {
  switch (scope.kind) {
    case "all":
      return "all";
    case "collection":
      return `col:${scope.collectionId}`;
    case "genre":
      return `genre:${scope.genre}`;
    case "author":
      return `author:${scope.author.toLowerCase()}`;
    case "format":
      return `format:${scope.format}`;
    case "language":
      return `lang:${scope.language.toLowerCase()}`;
    case "decade":
      return `decade:${scope.decade}`;
    case "length":
      return `length:${scope.length}`;
  }
}

export function formatShelfScopeLabel(
  scope: ShelfScope,
  collections: Collection[]
): string {
  switch (scope.kind) {
    case "all":
      return "All Books";
    case "collection":
      return (
        collections.find((c) => c.id === scope.collectionId)?.name ||
        "Collection"
      );
    case "genre":
      return scope.genre;
    case "author":
      return scope.author;
    case "format":
      return formatShelfFormatLabel(scope.format);
    case "language":
      return languageDisplayName(scope.language) || scope.language.toUpperCase();
    case "decade":
      return scope.decade;
    case "length":
      return formatLengthBucketLabel(scope.length);
  }
}

const BUILTIN_CSV_STATUS_SHELVES = new Set([
  "read",
  "finished",
  "currently-reading",
  "currently reading",
  "reading",
  "to-read",
  "to read",
  "want-to-read",
  "want to read",
  "did-not-finish",
  "did not finish",
  "dnf",
  "paused"
]);

function toEditorialTitleCase(raw: string): string {
  return raw
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

export function extractCustomCsvShelves(rawCell: string): string[] {
  if (!rawCell || !rawCell.trim()) return [];
  const parts = rawCell
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of parts) {
    const lower = part.toLowerCase().replace(/\s+/g, " ");
    const hyphenNorm = lower.replace(/[_]+/g, "-");
    if (
      BUILTIN_CSV_STATUS_SHELVES.has(lower) ||
      BUILTIN_CSV_STATUS_SHELVES.has(hyphenNorm)
    ) {
      continue;
    }
    const cleanName = toEditorialTitleCase(part).slice(0, 60);
    if (!cleanName) continue;
    const dedupeKey = cleanName.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push(cleanName);
    if (result.length >= 12) break;
  }

  return result;
}

export function filterBooksForShelfView(
  books: Book[],
  scope: ShelfScope,
  activeTab: ShelfTabId
): {
  scopedBooks: Book[];
  books: Book[];
  tabCounts: Record<ShelfTabId, number>;
} {
  let scopedBooks: Book[];
  switch (scope.kind) {
    case "all":
      scopedBooks = books;
      break;
    case "collection":
      scopedBooks = books.filter((b) =>
        getBookCollectionIds(b).includes(scope.collectionId)
      );
      break;
    case "genre":
      scopedBooks = books.filter(
        (b) => !b.isPersonalJournal && normalizeBookGenre(b) === scope.genre
      );
      break;
    case "author": {
      const target = scope.author.trim().toLowerCase();
      scopedBooks = books.filter(
        (b) =>
          !b.isPersonalJournal &&
          b.authors.some((a) => a.trim().toLowerCase() === target)
      );
      break;
    }
    case "format":
      scopedBooks = books.filter((b) => {
        if (b.isPersonalJournal) return false;
        if (scope.format === "ebook") return Boolean(b.ebookFormat);
        if (scope.format === "physical") {
          return b.format === "physical" || b.format === "both";
        }
        return b.format === "kindle" || b.format === "both";
      });
      break;
    case "language": {
      const target = scope.language.trim().toLowerCase();
      scopedBooks = books.filter(
        (b) =>
          !b.isPersonalJournal &&
          (b.language || "").trim().toLowerCase() === target
      );
      break;
    }
    case "decade":
      scopedBooks = books.filter(
        (b) =>
          !b.isPersonalJournal && getBookDecade(b.publishedYear) === scope.decade
      );
      break;
    case "length":
      scopedBooks = books.filter(
        (b) =>
          !b.isPersonalJournal &&
          getBookLengthBucket(b.pageCount) === scope.length
      );
      break;
  }

  const tabCounts: Record<ShelfTabId, number> = {
    all: scopedBooks.length,
    reading: scopedBooks.filter((b) => b.status === "reading").length,
    finished: scopedBooks.filter((b) => b.status === "finished").length,
    want_to_read: scopedBooks.filter((b) => b.status === "want_to_read").length,
    paused: scopedBooks.filter((b) => b.status === "paused").length,
    favorites: scopedBooks.filter((b) => b.isFavorite).length
  };

  let visible: Book[];
  if (activeTab === "all") {
    visible = scopedBooks;
  } else if (activeTab === "favorites") {
    visible = scopedBooks.filter((b) => b.isFavorite);
  } else {
    visible = scopedBooks.filter((b) => b.status === activeTab);
  }

  return { scopedBooks, books: visible, tabCounts };
}

export interface ShelfFacetCounts {
  collectionCounts: Record<string, number>;
  genreCounts: Array<{ genre: BookGenre; count: number }>;
  authorCounts: Array<{ author: string; count: number }>;
  formatCounts: Array<{
    format: "physical" | "kindle" | "ebook";
    label: string;
    count: number;
  }>;
  languageCounts: Array<{ language: string; label: string; count: number }>;
  decadeCounts: Array<{ decade: string; count: number }>;
  lengthCounts: Array<{
    length: BookLengthBucket;
    label: string;
    count: number;
  }>;
}

export function computeCategoryCounts(
  books: Book[],
  collections: Collection[]
): ShelfFacetCounts {
  const collectionCounts: Record<string, number> = {};
  for (const col of collections) {
    collectionCounts[col.id] = 0;
  }

  const genreMap = new Map<BookGenre, number>();
  const authorMap = new Map<string, { label: string; count: number }>();
  const formatMap: Record<"physical" | "kindle" | "ebook", number> = {
    ebook: 0,
    physical: 0,
    kindle: 0
  };
  const languageMap = new Map<string, number>();
  const decadeMap = new Map<string, number>();
  const lengthMap = new Map<BookLengthBucket, number>();

  for (const book of books) {
    const colIds = getBookCollectionIds(book);
    for (const cid of colIds) {
      if (cid in collectionCounts) {
        collectionCounts[cid] += 1;
      }
    }

    if (book.isPersonalJournal) continue;

    const genre = normalizeBookGenre(book);
    if (genre) {
      genreMap.set(genre, (genreMap.get(genre) || 0) + 1);
    }

    const seenAuthors = new Set<string>();
    for (const rawAuthor of book.authors) {
      const trimmed = rawAuthor.trim();
      const key = trimmed.toLowerCase();
      if (!trimmed || key === "unknown" || seenAuthors.has(key)) continue;
      seenAuthors.add(key);
      const prev = authorMap.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        authorMap.set(key, { label: trimmed, count: 1 });
      }
    }

    if (book.ebookFormat) formatMap.ebook += 1;
    if (book.format === "physical" || book.format === "both") {
      formatMap.physical += 1;
    }
    if (book.format === "kindle" || book.format === "both") {
      formatMap.kindle += 1;
    }

    const lang = (book.language || "").trim().toLowerCase();
    if (lang) {
      languageMap.set(lang, (languageMap.get(lang) || 0) + 1);
    }

    const decade = getBookDecade(book.publishedYear);
    if (decade) {
      decadeMap.set(decade, (decadeMap.get(decade) || 0) + 1);
    }

    const length = getBookLengthBucket(book.pageCount);
    if (length) {
      lengthMap.set(length, (lengthMap.get(length) || 0) + 1);
    }
  }

  const genreCounts = Array.from(genreMap.entries())
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre));

  const authorCounts = Array.from(authorMap.values())
    .map(({ label, count }) => ({ author: label, count }))
    .sort((a, b) => b.count - a.count || a.author.localeCompare(b.author));

  const formatOrder: Array<"ebook" | "physical" | "kindle"> = [
    "ebook",
    "physical",
    "kindle"
  ];
  const formatCounts = formatOrder
    .filter((f) => formatMap[f] > 0)
    .map((format) => ({
      format,
      label: formatShelfFormatLabel(format),
      count: formatMap[format]
    }));

  const languageCounts = Array.from(languageMap.entries())
    .map(([language, count]) => ({
      language,
      label: languageDisplayName(language) || language.toUpperCase(),
      count
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const decadeCounts = Array.from(decadeMap.entries())
    .map(([decade, count]) => ({ decade, count }))
    .sort((a, b) => {
      if (a.decade.startsWith("Classic")) return 1;
      if (b.decade.startsWith("Classic")) return -1;
      return b.decade.localeCompare(a.decade);
    });

  const lengthOrder: BookLengthBucket[] = ["short", "medium", "long"];
  const lengthCounts = lengthOrder
    .filter((l) => (lengthMap.get(l) || 0) > 0)
    .map((length) => ({
      length,
      label: formatLengthBucketLabel(length),
      count: lengthMap.get(length) || 0
    }));

  return {
    collectionCounts,
    genreCounts,
    authorCounts,
    formatCounts,
    languageCounts,
    decadeCounts,
    lengthCounts
  };
}
