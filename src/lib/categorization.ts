import type {
  Book,
  BookGenre,
  Collection,
  ShelfScope,
  ShelfTabId
} from "@/types/library";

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
  hints?: { title?: string; authors?: string[]; language?: string }
): BookGenre {
  const haystack = normalizeRawText(rawSubjects || []);

  if (haystack) {
    for (const rule of GENRE_RULES) {
      if (rule.patterns.some((re) => re.test(haystack))) {
        return rule.genre;
      }
    }
  }

  // Clear fallback cues only when Raw Subjects yielded no match
  if (hints) {
    const titleText = (hints.title || "").toLowerCase();
    const authorText = (hints.authors || []).join(" ").toLowerCase();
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
      /\b(murakami|kawaguchi|yagisawa|yoshimoto|chudori|han kang|ogawa|sayaka murata)\b/.test(
        authorText
      )
    ) {
      return "Japanese and Asian Lit";
    }
  }

  return "Other";
}

export function normalizeBookGenre(
  book: Pick<
    Book,
    "isPersonalJournal" | "genre" | "categories" | "title" | "authors" | "language"
  >
): BookGenre | undefined {
  if (book.isPersonalJournal) return undefined;
  if (isValidBookGenre(book.genre)) return book.genre;
  return inferGenreFromRawSubjects(book.categories, {
    title: book.title,
    authors: book.authors,
    language: book.language
  });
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
  if (scope.kind === "collection") {
    scopedBooks = books.filter((b) =>
      getBookCollectionIds(b).includes(scope.collectionId)
    );
  } else if (scope.kind === "genre") {
    scopedBooks = books.filter(
      (b) => !b.isPersonalJournal && normalizeBookGenre(b) === scope.genre
    );
  } else {
    scopedBooks = books;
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

export function computeCategoryCounts(
  books: Book[],
  collections: Collection[]
): {
  collectionCounts: Record<string, number>;
  genreCounts: Array<{ genre: BookGenre; count: number }>;
} {
  const collectionCounts: Record<string, number> = {};
  for (const col of collections) {
    collectionCounts[col.id] = 0;
  }

  const genreMap = new Map<BookGenre, number>();

  for (const book of books) {
    const colIds = getBookCollectionIds(book);
    for (const cid of colIds) {
      if (cid in collectionCounts) {
        collectionCounts[cid] += 1;
      }
    }

    if (!book.isPersonalJournal) {
      const genre = normalizeBookGenre(book);
      if (genre) {
        genreMap.set(genre, (genreMap.get(genre) || 0) + 1);
      }
    }
  }

  const genreCounts = Array.from(genreMap.entries())
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre));

  return { collectionCounts, genreCounts };
}
