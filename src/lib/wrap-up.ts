import type {
  Book,
  BookGenre,
  JournalPage,
  ReaderAnnotation,
  ReadingSession
} from "@/types/library";
import { normalizeBookGenre } from "@/lib/categorization";
import {
  getAnnotationNotes,
  getAnnotationStyleKind
} from "@/lib/reader-annotations";
import {
  addDaysIso,
  formatLocalIsoDate,
  isValidIsoDate
} from "@/lib/reading-metrics";

export type WrapUpPeriod =
  | { kind: "year"; year: number }
  | { kind: "month"; year: number; month: number }
  | { kind: "all" };

export interface WrapUpBookStat {
  id: string;
  title: string;
  authors: string[];
  coverUrl?: string;
  spineColor: string;
  spineTextColor: string;
  status: Book["status"];
  pages: number;
  rating?: number;
  isFavorite: boolean;
  genre?: BookGenre;
  finishedAt?: string;
}

export interface WrapUpGenreStat {
  genre: BookGenre;
  count: number;
  percentage: number;
}

export interface WrapUpActivityBucket {
  key: string;
  label: string;
  pages: number;
  minutes: number;
  sessionsCount: number;
  booksFinished: number;
}

export interface WrapUpPersona {
  id: string;
  title: string;
  tagline: string;
  accent: "cobalt" | "terracotta" | "sage";
}

export interface WrapUpReadingAura {
  primaryHex: string;
  secondaryHex: string;
  tertiaryHex: string;
  label: string;
  moodDescription: string;
}

export interface WrapUpFunFacts {
  headlineHook: string;
  stackComparison: string;
  timeComparison: string;
  highlightTagline: string;
}

export interface WrapUpKeptLine {
  id: string;
  bookId: string;
  bookTitle: string;
  bookAuthors: string[];
  text: string;
  location?: string;
  notePreview?: string;
  kind: "highlight" | "underline" | "quote";
  createdAt: string;
}

export interface WrapUpSummary {
  period: WrapUpPeriod;
  periodLabel: string;
  periodSubLabel: string;
  isEarlyReader: boolean;
  hasAnyActivity: boolean;
  booksFinished: number;
  booksInProgress: number;
  totalPagesRead: number;
  totalMinutesRead: number;
  totalHoursFormatted: string;
  yearlyGoal: number;
  goalPct: number;
  topGenres: WrapUpGenreStat[];
  persona: WrapUpPersona;
  readingAura: WrapUpReadingAura;
  funFacts: WrapUpFunFacts;
  mosaicBooks: WrapUpBookStat[];
  longestBook: WrapUpBookStat | null;
  shortestBook: WrapUpBookStat | null;
  favoriteBook: WrapUpBookStat | null;
  activityBuckets: WrapUpActivityBucket[];
  peakBucket: WrapUpActivityBucket | null;
  longestStreakDays: number;
  activeDaysCount: number;
  pagesPerHour: number | null;
  avgMinutesPerActiveDay: number;
  keptLines: WrapUpKeptLine[];
  totalHighlightsCount: number;
  totalNotesCount: number;
}

export interface WrapUpDataInput {
  books: Book[];
  readingSessions: ReadingSession[];
  journalPages: JournalPage[];
  readerAnnotations?: ReaderAnnotation[];
}

export interface AvailableWrapUpPeriods {
  years: number[];
  months: string[];
}

export interface ComputeReadingWrapUpInput extends WrapUpDataInput {
  yearlyGoal: number;
  period: WrapUpPeriod;
  now?: Date;
}

const MONTH_SHORT_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec"
] as const;

const MONTH_LONG_LABELS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
] as const;

const DEFAULT_ESTIMATED_BOOK_PAGES = 280;

export function isEligibleWrapUpBook(book: Book): boolean {
  return !book.isPersonalJournal && !book.isBirthdayEdition;
}

function parseIsoDateOnly(raw?: string): string | null {
  if (!raw) return null;
  const candidate = raw.trim().slice(0, 10);
  return isValidIsoDate(candidate) ? candidate : null;
}

function matchesPeriod(isoDate: string | null, period: WrapUpPeriod): boolean {
  if (period.kind === "all") return true;
  if (!isoDate) return false;
  if (period.kind === "year") {
    return isoDate.startsWith(`${period.year}-`);
  }
  const monthPrefix = `${period.year}-${String(period.month).padStart(2, "0")}-`;
  return isoDate.startsWith(monthPrefix);
}

export function formatWrapUpDuration(totalMinutes: number): string {
  const safeMinutes = Math.max(0, Math.round(totalMinutes));
  if (safeMinutes === 0) return "0m";
  if (safeMinutes < 60) return `${safeMinutes}m`;
  const hours = Math.floor(safeMinutes / 60);
  const mins = safeMinutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

export function formatWrapUpPeriodLabel(period: WrapUpPeriod): {
  label: string;
  subLabel: string;
} {
  if (period.kind === "all") {
    return { label: "All Time", subLabel: "Complete Archive" };
  }
  if (period.kind === "year") {
    return { label: String(period.year), subLabel: "Year in Review" };
  }
  const monthIdx = Math.max(0, Math.min(11, period.month - 1));
  return {
    label: `${MONTH_LONG_LABELS[monthIdx]} ${period.year}`,
    subLabel: "Monthly Wrap-Up"
  };
}

function getFinishedBookPages(book: Book): number {
  return Math.max(0, book.pageCount || book.currentPage || 0);
}

function getReadingBookPages(book: Book): number {
  const hasKnownPages = typeof book.pageCount === "number" && book.pageCount > 0;
  const baseTotal = hasKnownPages
    ? book.pageCount!
    : DEFAULT_ESTIMATED_BOOK_PAGES;
  const fromPercent =
    book.percentComplete > 0
      ? Math.round((book.percentComplete / 100) * baseTotal)
      : 0;
  const raw = Math.max(book.currentPage || 0, fromPercent);
  const nonNegative = Math.max(0, raw);
  return hasKnownPages ? Math.min(book.pageCount!, nonNegative) : nonNegative;
}

function toWrapUpBookStat(book: Book): WrapUpBookStat {
  const pages =
    book.status === "finished"
      ? getFinishedBookPages(book)
      : book.pageCount && book.pageCount > 0
        ? book.pageCount
        : getReadingBookPages(book);

  return {
    id: book.id,
    title: book.title,
    authors: book.authors,
    coverUrl: book.coverUrl,
    spineColor: book.spineColor,
    spineTextColor: book.spineTextColor,
    status: book.status,
    pages,
    rating: book.rating,
    isFavorite: book.isFavorite,
    genre: normalizeBookGenre(book),
    finishedAt: book.finishedAt
  };
}

function computeLongestStreak(activeDatesSorted: string[]): number {
  if (activeDatesSorted.length === 0) return 0;
  let longest = 1;
  let run = 1;
  for (let i = 1; i < activeDatesSorted.length; i++) {
    if (addDaysIso(activeDatesSorted[i - 1], 1) === activeDatesSorted[i]) {
      run++;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }
  return longest;
}

/**
 * Computes top 4 normalized genres using largest-remainder (Hamilton) integer
 * percentages across all counted genres so <= 4 genres sum to exactly 100%.
 */
function computeTopGenres(books: Book[]): WrapUpGenreStat[] {
  if (books.length === 0) return [];
  const counts = new Map<BookGenre, number>();
  for (const book of books) {
    const genre = normalizeBookGenre(book) ?? "Other";
    counts.set(genre, (counts.get(genre) || 0) + 1);
  }

  const total = books.length;
  const entries = Array.from(counts.entries())
    .map(([genre, count]) => {
      const exact = (count / total) * 100;
      const floor = Math.floor(exact);
      return {
        genre,
        count,
        floor,
        remainder: exact - floor
      };
    })
    .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre));

  let remaining = 100 - entries.reduce((sum, e) => sum + e.floor, 0);
  const byRemainder = [...entries].sort(
    (a, b) =>
      b.remainder - a.remainder ||
      b.count - a.count ||
      a.genre.localeCompare(b.genre)
  );
  const bonus = new Map<BookGenre, number>();
  for (const item of byRemainder) {
    if (remaining <= 0) break;
    bonus.set(item.genre, 1);
    remaining--;
  }

  return entries.slice(0, 4).map((e) => ({
    genre: e.genre,
    count: e.count,
    percentage: e.floor + (bonus.get(e.genre) || 0)
  }));
}

function deriveReadingPersona(params: {
  booksFinished: number;
  activeBooks: Book[];
  totalPagesRead: number;
  totalMinutesRead: number;
  topGenres: WrapUpGenreStat[];
  totalHighlightsCount: number;
  totalNotesCount: number;
  longestStreakDays: number;
}): WrapUpPersona {
  const {
    booksFinished,
    activeBooks,
    totalPagesRead,
    totalMinutesRead,
    topGenres,
    totalHighlightsCount,
    totalNotesCount,
    longestStreakDays
  } = params;

  const totalKeptAndNotes = totalHighlightsCount + totalNotesCount;
  const activeCount = activeBooks.length;
  const annotationDensity =
    activeCount > 0 ? totalKeptAndNotes / activeCount : totalKeptAndNotes;

  if (
    booksFinished === 0 &&
    activeCount === 0 &&
    totalPagesRead === 0 &&
    totalMinutesRead === 0 &&
    totalKeptAndNotes === 0
  ) {
    return {
      id: "new-chapter",
      title: "The New Chapter",
      tagline: "Fresh pages await. Every quiet session adds to the story.",
      accent: "cobalt"
    };
  }

  if (booksFinished === 0 && totalKeptAndNotes < 5) {
    return {
      id: "new-chapter",
      title: "The New Chapter",
      tagline:
        "Mid-chapter and moving forward, one unhurried sitting at a time.",
      accent: "cobalt"
    };
  }

  if (
    totalKeptAndNotes >= 5 &&
    (activeCount === 0 || annotationDensity >= 3)
  ) {
    return {
      id: "margin-annotator",
      title: "The Margin Annotator",
      tagline:
        "You read with a pen nearby, keeping the lines worth returning to.",
      accent: "cobalt"
    };
  }

  const booksWithPages = activeBooks.filter(
    (b) => typeof b.pageCount === "number" && b.pageCount > 0
  );
  const avgPageCount =
    booksWithPages.length > 0
      ? booksWithPages.reduce((sum, b) => sum + (b.pageCount || 0), 0) /
        booksWithPages.length
      : 0;

  if (avgPageCount >= 380 && activeCount > 0) {
    return {
      id: "deep-dive-keeper",
      title: "The Deep-Dive Keeper",
      tagline:
        "You settle into sprawling worlds and unhurried, long-form chapters.",
      accent: "terracotta"
    };
  }

  if (longestStreakDays >= 5) {
    return {
      id: "steady-page-turner",
      title: "The Steady Page-Turner",
      tagline:
        "You return to the page day after day, turning small moments into momentum.",
      accent: "sage"
    };
  }

  const topGenre = topGenres[0]?.genre;
  if (
    topGenre === "Non-Fiction" ||
    topGenre === "Essays" ||
    topGenre === "Self-Growth"
  ) {
    return {
      id: "curious-essayist",
      title: "The Curious Essayist",
      tagline:
        "Drawn to lived ideas, sharp observations, and real-world craft.",
      accent: "sage"
    };
  }

  if (
    topGenre === "Fantasy" ||
    topGenre === "Sci-Fi" ||
    topGenre === "Manga and Comics"
  ) {
    return {
      id: "world-wanderer",
      title: "The World Wanderer",
      tagline:
        "Drawn to distant horizons, myth-making, and worlds built from scratch.",
      accent: "cobalt"
    };
  }

  if (topGenre === "Mystery and Thriller") {
    return {
      id: "midnight-sleuth",
      title: "The Midnight Sleuth",
      tagline:
        "Always one chapter ahead, following every clue past lights-out.",
      accent: "cobalt"
    };
  }

  if (
    topGenre === "Literary Fiction" ||
    topGenre === "Romance" ||
    topGenre === "Japanese and Asian Lit" ||
    topGenre === "Poetry" ||
    topGenre === "Historical" ||
    topGenre === "Children and YA"
  ) {
    return {
      id: "quiet-storyteller",
      title: "The Quiet Storyteller",
      tagline:
        "Drawn to intimate voices, atmospheric prose, and stories that linger.",
      accent: "terracotta"
    };
  }

  return {
    id: "steady-page-turner",
    title: "The Steady Page-Turner",
    tagline:
      "You return to the page day after day, turning small moments into momentum.",
    accent: "sage"
  };
}

interface GenreAuraToken {
  hex: string;
  colorName: string;
  mood: string;
  companionHex: string;
  companionName: string;
  tertiaryHex: string;
}

const GENRE_AURA_MAP: Record<BookGenre, GenreAuraToken> = {
  "Literary Fiction": {
    hex: "#6366F1",
    colorName: "Indigo",
    mood: "reflective",
    companionHex: "#EC4899",
    companionName: "Rose",
    tertiaryHex: "#FDE68A"
  },
  "Japanese and Asian Lit": {
    hex: "#F43F5E",
    colorName: "Blossom",
    mood: "atmospheric",
    companionHex: "#FB923C",
    companionName: "Persimmon",
    tertiaryHex: "#FDE68A"
  },
  Fantasy: {
    hex: "#8B5CF6",
    colorName: "Amethyst",
    mood: "mythic",
    companionHex: "#EC4899",
    companionName: "Starlight",
    tertiaryHex: "#FDE047"
  },
  Romance: {
    hex: "#EC4899",
    colorName: "Rose",
    mood: "tender",
    companionHex: "#FB7185",
    companionName: "Coral",
    tertiaryHex: "#FED7AA"
  },
  "Mystery and Thriller": {
    hex: "#0EA5E9",
    colorName: "Midnight Cyan",
    mood: "electric",
    companionHex: "#6366F1",
    companionName: "Cobalt",
    tertiaryHex: "#A5F3FC"
  },
  "Sci-Fi": {
    hex: "#06B6D4",
    colorName: "Nebula Teal",
    mood: "visionary",
    companionHex: "#8B5CF6",
    companionName: "Ultraviolet",
    tertiaryHex: "#A7F3D0"
  },
  Historical: {
    hex: "#D97706",
    colorName: "Gold",
    mood: "timeless",
    companionHex: "#B45309",
    companionName: "Sienna",
    tertiaryHex: "#FEF08A"
  },
  "Manga and Comics": {
    hex: "#F97316",
    colorName: "Electric Coral",
    mood: "kinetic",
    companionHex: "#EC4899",
    companionName: "Magenta",
    tertiaryHex: "#FDE047"
  },
  Essays: {
    hex: "#10B981",
    colorName: "Emerald",
    mood: "curious",
    companionHex: "#D97706",
    companionName: "Gold",
    tertiaryHex: "#FEF08A"
  },
  "Self-Growth": {
    hex: "#F59E0B",
    colorName: "Amber",
    mood: "radiant",
    companionHex: "#EA580C",
    companionName: "Tangerine",
    tertiaryHex: "#FEF3C7"
  },
  Poetry: {
    hex: "#C084FC",
    colorName: "Lavender",
    mood: "lyrical",
    companionHex: "#F472B6",
    companionName: "Petal",
    tertiaryHex: "#FDE68A"
  },
  "Non-Fiction": {
    hex: "#14B8A6",
    colorName: "Jade",
    mood: "grounded",
    companionHex: "#0EA5E9",
    companionName: "Azure",
    tertiaryHex: "#FDE68A"
  },
  "Children and YA": {
    hex: "#FB7185",
    colorName: "Coral",
    mood: "bright",
    companionHex: "#F59E0B",
    companionName: "Sunburst",
    tertiaryHex: "#FEF08A"
  },
  Other: {
    hex: "#E11D48",
    colorName: "Crimson",
    mood: "eclectic",
    companionHex: "#F59E0B",
    companionName: "Amber",
    tertiaryHex: "#FDE68A"
  }
};

const FALLBACK_READING_AURA: WrapUpReadingAura = {
  primaryHex: "#EA580C",
  secondaryHex: "#F59E0B",
  tertiaryHex: "#FDE68A",
  label: "Sunrise & Amber",
  moodDescription: "Warm, open-paged, and ready for the first chapter."
};

export function computeReadingAura(
  topGenres: WrapUpGenreStat[]
): WrapUpReadingAura {
  if (!topGenres || topGenres.length === 0) {
    return { ...FALLBACK_READING_AURA };
  }

  const primaryGenre = topGenres[0].genre;
  const primary = GENRE_AURA_MAP[primaryGenre] ?? GENRE_AURA_MAP.Other;

  if (topGenres.length === 1) {
    return {
      primaryHex: primary.hex,
      secondaryHex: primary.companionHex,
      tertiaryHex: primary.tertiaryHex,
      label: `${primary.colorName} & ${primary.companionName}`,
      moodDescription: `Deeply ${primary.mood}, with a signature pull toward ${primaryGenre}.`
    };
  }

  const secondaryGenre = topGenres[1].genre;
  const secondary = GENRE_AURA_MAP[secondaryGenre] ?? GENRE_AURA_MAP.Other;
  const secondName =
    secondary.colorName === primary.colorName
      ? primary.companionName
      : secondary.colorName;

  return {
    primaryHex: primary.hex,
    secondaryHex: secondary.hex,
    tertiaryHex: primary.tertiaryHex,
    label: `${primary.colorName} & ${secondName}`,
    moodDescription: `Equal parts ${primary.mood} and ${secondary.mood}, shaped by ${primaryGenre} and ${secondaryGenre}.`
  };
}

function formatCompactDecimal(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function computeWrapUpFunFacts(params: {
  totalPagesRead: number;
  totalMinutesRead: number;
  booksFinished: number;
  booksInProgress: number;
  totalHighlightsCount: number;
  totalNotesCount: number;
}): WrapUpFunFacts {
  const {
    totalPagesRead,
    totalMinutesRead,
    booksFinished,
    booksInProgress,
    totalHighlightsCount,
    totalNotesCount
  } = params;

  const safePages = Math.max(0, Math.round(totalPagesRead));
  const safeMinutes = Math.max(0, Math.round(totalMinutesRead));

  // 1. Headline hook
  let headlineHook: string;
  if (booksFinished >= 2) {
    headlineHook = `You didn't just read — you lived inside ${booksFinished} worlds.`;
  } else if (booksFinished === 1) {
    headlineHook =
      "One unforgettable cover closed — and the story is still echoing.";
  } else if (booksInProgress > 0) {
    headlineHook = `Mid-chapter across ${booksInProgress} ${booksInProgress === 1 ? "world" : "worlds"} — your reading era is underway.`;
  } else {
    headlineHook =
      "A fresh shelf awaits — your next favorite chapter starts with page one.";
  }

  // 2. Stack comparison (~180 pages = 1.5 cm spine => 120 pages/cm; coffee mug = 10 cm)
  let stackComparison: string;
  if (safePages <= 0) {
    stackComparison = "Your first book stack starts with the very next chapter.";
  } else {
    const heightCm = Math.max(1, Math.round(safePages / 120));
    const formattedPages = safePages.toLocaleString("en-US");
    if (heightCm >= 100) {
      const meters = formatCompactDecimal(heightCm / 100);
      stackComparison = `${formattedPages} pages stacked is ~${meters} m tall — taller than a cozy reading desk.`;
    } else if (heightCm >= 20) {
      const mugs = formatCompactDecimal(heightCm / 10);
      stackComparison = `${formattedPages} pages stacked is ~${heightCm} cm tall — about ${mugs} coffee mugs high.`;
    } else if (safePages >= 180) {
      const novels = Math.max(1, Math.round(safePages / 250));
      stackComparison = `${formattedPages} pages turned — a crisp ~${heightCm} cm paperback stack (${novels} ${novels === 1 ? "novel" : "novels"} deep).`;
    } else {
      stackComparison = `${formattedPages} pages turned — a warm start to your reading stack.`;
    }
  }

  // 3. Time comparison (Jakarta-Bali flight = 1h 45m = 105 minutes)
  let timeComparison: string;
  if (safeMinutes <= 0) {
    timeComparison =
      "Start the reading timer on your next sitting to track your hours in pages.";
  } else if (safeMinutes >= 105) {
    const flights = Math.round((safeMinutes / 105) * 10) / 10;
    const flightsLabel = formatCompactDecimal(flights);
    timeComparison = `That's ${flightsLabel} Jakarta–Bali ${flights === 1 ? "flight" : "flights"} spent lost in chapters.`;
  } else if (safeMinutes >= 45) {
    timeComparison =
      "Like a full unhurried café afternoon tucked inside a good book.";
  } else {
    timeComparison = `${safeMinutes} quiet ${safeMinutes === 1 ? "minute" : "minutes"} carved out just for the page.`;
  }

  // 4. Highlight & notes tagline
  let highlightTagline: string;
  if (totalHighlightsCount > 0 && totalNotesCount > 0) {
    highlightTagline = `${totalHighlightsCount} ${totalHighlightsCount === 1 ? "line" : "lines"} kept & ${totalNotesCount} ${totalNotesCount === 1 ? "note" : "notes"} tucked in the margins.`;
  } else if (totalHighlightsCount > 0) {
    highlightTagline = `${totalHighlightsCount} unforgettable ${totalHighlightsCount === 1 ? "line" : "lines"} saved to revisit later.`;
  } else if (totalNotesCount > 0) {
    highlightTagline = `${totalNotesCount} margin ${totalNotesCount === 1 ? "note" : "notes"} jotted down along the way.`;
  } else {
    highlightTagline =
      "Highlight a favorite sentence next time to build your keepsake quotes.";
  }

  return {
    headlineHook,
    stackComparison,
    timeComparison,
    highlightTagline
  };
}

function buildActivityBuckets(params: {
  period: WrapUpPeriod;
  sessionsInPeriod: ReadingSession[];
  finishedBooksInPeriod: Book[];
  readingBooksInPeriod: Book[];
  allYearsAsc: number[];
}): WrapUpActivityBucket[] {
  const {
    period,
    sessionsInPeriod,
    finishedBooksInPeriod,
    readingBooksInPeriod,
    allYearsAsc
  } = params;

  const buckets: WrapUpActivityBucket[] = [];
  const byKey = new Map<string, WrapUpActivityBucket>();

  const registerBucket = (key: string, label: string) => {
    const bucket: WrapUpActivityBucket = {
      key,
      label,
      pages: 0,
      minutes: 0,
      sessionsCount: 0,
      booksFinished: 0
    };
    buckets.push(bucket);
    byKey.set(key, bucket);
  };

  if (period.kind === "year") {
    for (let m = 1; m <= 12; m++) {
      const key = `${period.year}-${String(m).padStart(2, "0")}`;
      registerBucket(key, MONTH_SHORT_LABELS[m - 1]);
    }
  } else if (period.kind === "month") {
    const daysInMonth = new Date(
      Date.UTC(period.year, period.month, 0)
    ).getUTCDate();
    const weekCount = daysInMonth >= 29 ? 5 : 4;
    const prefix = `${period.year}-${String(period.month).padStart(2, "0")}`;
    for (let w = 1; w <= weekCount; w++) {
      registerBucket(`${prefix}-W${w}`, `Wk ${w}`);
    }
  } else {
    for (const year of allYearsAsc) {
      registerBucket(String(year), String(year));
    }
  }

  const resolveBucketKey = (isoDate: string | null): string | null => {
    if (!isoDate) return null;
    if (period.kind === "year") {
      return isoDate.slice(0, 7);
    }
    if (period.kind === "month") {
      const day = Number(isoDate.slice(8, 10));
      const week = Math.min(5, Math.max(1, Math.ceil(day / 7)));
      return `${isoDate.slice(0, 7)}-W${week}`;
    }
    return isoDate.slice(0, 4);
  };

  const sessionBookIds = new Set<string>();
  const bucketSeconds = new Map<string, number>();

  for (const session of sessionsInPeriod) {
    sessionBookIds.add(session.bookId);
    const iso = parseIsoDateOnly(session.sessionDate || session.createdAt);
    const key = resolveBucketKey(iso);
    if (!key) continue;
    const bucket = byKey.get(key);
    if (!bucket) continue;
    bucket.pages += Math.max(0, session.pagesDelta || 0);
    bucket.sessionsCount += 1;
    bucketSeconds.set(
      key,
      (bucketSeconds.get(key) || 0) + Math.max(0, session.durationSeconds || 0)
    );
  }

  for (const [key, secs] of bucketSeconds.entries()) {
    const bucket = byKey.get(key);
    if (bucket && secs > 0) {
      bucket.minutes = Math.max(1, Math.round(secs / 60));
    }
  }

  for (const book of finishedBooksInPeriod) {
    const iso = parseIsoDateOnly(book.finishedAt || book.updatedAt);
    const key = resolveBucketKey(iso);
    if (!key) continue;
    const bucket = byKey.get(key);
    if (!bucket) continue;
    bucket.booksFinished += 1;
    if (!sessionBookIds.has(book.id)) {
      bucket.pages += getFinishedBookPages(book);
    }
  }

  for (const book of readingBooksInPeriod) {
    if (sessionBookIds.has(book.id)) continue;
    const iso = parseIsoDateOnly(book.updatedAt || book.startedAt);
    const key = resolveBucketKey(iso);
    if (!key) continue;
    const bucket = byKey.get(key);
    if (!bucket) continue;
    bucket.pages += getReadingBookPages(book);
  }

  return buckets;
}

function pickPeakBucket(
  buckets: WrapUpActivityBucket[]
): WrapUpActivityBucket | null {
  const active = buckets.filter(
    (b) =>
      b.pages > 0 ||
      b.minutes > 0 ||
      b.booksFinished > 0 ||
      b.sessionsCount > 0
  );
  if (active.length === 0) return null;

  return [...active].sort(
    (a, b) =>
      b.pages - a.pages ||
      b.minutes - a.minutes ||
      b.booksFinished - a.booksFinished ||
      b.sessionsCount - a.sessionsCount
  )[0];
}

function collectDatesForPeriods(
  input: WrapUpDataInput,
  now: Date
): { years: Set<number>; months: Set<string> } {
  const years = new Set<number>([now.getFullYear()]);
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const months = new Set<string>([currentMonth]);

  const recordIso = (raw?: string) => {
    const iso = parseIsoDateOnly(raw);
    if (!iso) return;
    const year = Number(iso.slice(0, 4));
    if (year >= 1900 && year <= 2100) {
      years.add(year);
      months.add(iso.slice(0, 7));
    }
  };

  const bookMap = new Map(input.books.map((b) => [b.id, b]));
  const isBookIncluded = (bookId: string): boolean => {
    const book = bookMap.get(bookId);
    return !book || isEligibleWrapUpBook(book);
  };

  for (const book of input.books) {
    if (!isEligibleWrapUpBook(book)) continue;
    recordIso(book.finishedAt);
    recordIso(book.startedAt);
    recordIso(book.updatedAt);
    recordIso(book.createdAt);
  }

  for (const session of input.readingSessions) {
    if (!isBookIncluded(session.bookId)) continue;
    recordIso(session.sessionDate);
    recordIso(session.createdAt);
  }

  for (const page of input.journalPages) {
    if (!isBookIncluded(page.bookId)) continue;
    recordIso(page.entryDate);
    recordIso(page.createdAt);
    for (const quote of page.quotes || []) {
      recordIso(quote.createdAt);
    }
  }

  for (const ann of input.readerAnnotations || []) {
    if (!isBookIncluded(ann.bookId)) continue;
    recordIso(ann.createdAt);
    recordIso(ann.updatedAt);
  }

  return { years, months };
}

export function getAvailableWrapUpPeriods(
  input: WrapUpDataInput,
  now: Date = new Date()
): AvailableWrapUpPeriods {
  const { years, months } = collectDatesForPeriods(input, now);
  return {
    years: Array.from(years).sort((a, b) => b - a),
    months: Array.from(months).sort((a, b) => b.localeCompare(a))
  };
}

/**
 * Computes all Reading Wrap-Up metrics, top genres, deterministic persona,
 * bookshelf standouts, rhythm buckets, and kept lines for a given period.
 *
 * Page counting avoids double-counting: active books contribute their finished
 * pageCount (or capped in-progress pages), while sessions only add pages for
 * non-active books or when active book page counts are missing (`Math.max`).
 */
export function computeReadingWrapUp(
  input: ComputeReadingWrapUpInput
): WrapUpSummary {
  const now = input.now ?? new Date();
  const { period } = input;
  const allBooks = input.books || [];
  const eligibleBooks = allBooks.filter(isEligibleWrapUpBook);
  const allBookMap = new Map(allBooks.map((b) => [b.id, b]));
  const eligibleBookMap = new Map(eligibleBooks.map((b) => [b.id, b]));

  const isBookIncluded = (bookId: string): boolean => {
    const book = allBookMap.get(bookId);
    return !book || isEligibleWrapUpBook(book);
  };

  const sessionsInPeriod = (input.readingSessions || []).filter((s) => {
    if (!isBookIncluded(s.bookId)) return false;
    const iso = parseIsoDateOnly(s.sessionDate || s.createdAt);
    return matchesPeriod(iso, period);
  });

  const sessionBookIdsInPeriod = new Set(sessionsInPeriod.map((s) => s.bookId));

  const finishedBooksInPeriod = eligibleBooks
    .filter((book) => {
      if (book.status !== "finished") return false;
      if (period.kind === "all") return true;
      const iso = parseIsoDateOnly(book.finishedAt || book.updatedAt);
      return matchesPeriod(iso, period);
    })
    .sort((a, b) =>
      (b.finishedAt || b.updatedAt || "").localeCompare(
        a.finishedAt || a.updatedAt || ""
      )
    );

  const readingBooksInPeriod = eligibleBooks
    .filter((book) => {
      if (book.status !== "reading") return false;
      if (period.kind === "all") return true;
      const iso = parseIsoDateOnly(book.startedAt || book.updatedAt);
      return (
        matchesPeriod(iso, period) || sessionBookIdsInPeriod.has(book.id)
      );
    })
    .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));

  const activeBooksInPeriod = [...finishedBooksInPeriod, ...readingBooksInPeriod];
  const activeBookIdSet = new Set(activeBooksInPeriod.map((b) => b.id));

  // Pages read: combine finished/reading progress with non-active session pages,
  // using Math.max against total session pages logged so we never double-count.
  const finishedPages = finishedBooksInPeriod.reduce(
    (sum, b) => sum + getFinishedBookPages(b),
    0
  );
  const readingPages = readingBooksInPeriod.reduce(
    (sum, b) => sum + getReadingBookPages(b),
    0
  );
  const sessionPagesLogged = sessionsInPeriod.reduce(
    (sum, s) => sum + Math.max(0, s.pagesDelta || 0),
    0
  );
  const otherBookSessionPages = sessionsInPeriod.reduce(
    (sum, s) =>
      activeBookIdSet.has(s.bookId)
        ? sum
        : sum + Math.max(0, s.pagesDelta || 0),
    0
  );
  const totalPagesRead = Math.max(
    finishedPages + readingPages + otherBookSessionPages,
    sessionPagesLogged
  );

  // Reading time
  const totalSecondsRead = sessionsInPeriod.reduce(
    (sum, s) => sum + Math.max(0, s.durationSeconds || 0),
    0
  );
  const totalMinutesRead =
    totalSecondsRead > 0 ? Math.max(1, Math.round(totalSecondsRead / 60)) : 0;
  const totalHoursFormatted = formatWrapUpDuration(totalMinutesRead);

  // Goal
  const yearlyGoal = Math.max(1, Math.round(input.yearlyGoal || 1));
  const booksFinished = finishedBooksInPeriod.length;
  const booksInProgress = readingBooksInPeriod.length;
  const goalPct = Math.min(100, Math.round((booksFinished / yearlyGoal) * 100));

  // Kept lines + highlight/note counts
  const keptLines: WrapUpKeptLine[] = [];
  let totalHighlightsCount = 0;
  let totalNotesCount = 0;

  for (const ann of input.readerAnnotations || []) {
    if (!isBookIncluded(ann.bookId)) continue;
    const iso = parseIsoDateOnly(ann.createdAt || ann.updatedAt);
    if (!matchesPeriod(iso, period)) continue;
    const text = (ann.text || "").trim();
    if (!text) continue;

    const notes = getAnnotationNotes(ann);
    const kind = getAnnotationStyleKind(ann);
    totalHighlightsCount += 1;
    totalNotesCount += notes.length;

    const book = eligibleBookMap.get(ann.bookId);
    const location =
      ann.location?.trim() ||
      (ann.format === "pdf" && ann.pageNumber
        ? `Page ${ann.pageNumber}`
        : undefined);

    keptLines.push({
      id: ann.id,
      bookId: ann.bookId,
      bookTitle: book?.title || "Untitled Book",
      bookAuthors: book?.authors || [],
      text,
      location,
      notePreview: notes[0]?.text,
      kind,
      createdAt: ann.createdAt || ann.updatedAt
    });
  }

  for (const page of input.journalPages || []) {
    if (!isBookIncluded(page.bookId)) continue;
    const pageIso = parseIsoDateOnly(page.entryDate || page.createdAt);
    if (matchesPeriod(pageIso, period)) {
      if ((page.bodyText || "").trim().length > 0) {
        totalNotesCount += 1;
      }
      totalNotesCount += (page.spatialNotes || []).filter(
        (n) => (n.text || "").trim().length > 0
      ).length;
    }

    const book = eligibleBookMap.get(page.bookId);
    for (const quote of page.quotes || []) {
      const quoteIso = parseIsoDateOnly(
        quote.createdAt || page.entryDate || page.createdAt
      );
      if (!matchesPeriod(quoteIso, period)) continue;
      const text = (quote.text || "").trim();
      if (!text) continue;

      totalHighlightsCount += 1;
      const location =
        quote.location?.trim() ||
        (quote.pageNumber ? `Page ${quote.pageNumber}` : undefined);

      keptLines.push({
        id: quote.id,
        bookId: page.bookId,
        bookTitle: book?.title || "Untitled Book",
        bookAuthors: book?.authors || [],
        text,
        location,
        kind: "quote",
        createdAt: quote.createdAt || page.entryDate || page.createdAt
      });
    }
  }

  keptLines.sort(
    (a, b) =>
      b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
  );

  // Genres (prefer finished + reading in period; fall back to books with sessions)
  const genreSourceBooks =
    activeBooksInPeriod.length > 0
      ? activeBooksInPeriod
      : eligibleBooks.filter((b) => sessionBookIdsInPeriod.has(b.id));
  const topGenres = computeTopGenres(genreSourceBooks);

  // Activity rhythm, streak, pace
  const activeDatesSorted = Array.from(
    new Set(
      sessionsInPeriod
        .map((s) => parseIsoDateOnly(s.sessionDate || s.createdAt))
        .filter((d): d is string => d !== null)
    )
  ).sort();

  const activeDaysCount = activeDatesSorted.length;
  const longestStreakDays = computeLongestStreak(activeDatesSorted);

  const timedWithPages = sessionsInPeriod.filter(
    (s) => (s.durationSeconds || 0) >= 60 && s.pagesDelta > 0
  );
  const timedPagesSum = timedWithPages.reduce(
    (sum, s) => sum + s.pagesDelta,
    0
  );
  const timedHoursSum =
    timedWithPages.reduce((sum, s) => sum + (s.durationSeconds || 0), 0) / 3600;
  const pagesPerHour =
    timedHoursSum > 0 ? Math.round(timedPagesSum / timedHoursSum) : null;

  const timedDateSet = new Set(
    sessionsInPeriod
      .filter((s) => (s.durationSeconds || 0) > 0)
      .map((s) => parseIsoDateOnly(s.sessionDate || s.createdAt))
      .filter((d): d is string => d !== null)
  );
  const avgMinutesPerActiveDay =
    timedDateSet.size > 0
      ? Math.max(1, Math.round(totalMinutesRead / timedDateSet.size))
      : 0;

  const availableYearsAsc = [...getAvailableWrapUpPeriods(input, now).years].sort(
    (a, b) => a - b
  );
  const activityBuckets = buildActivityBuckets({
    period,
    sessionsInPeriod,
    finishedBooksInPeriod,
    readingBooksInPeriod,
    allYearsAsc: availableYearsAsc
  });
  const peakBucket = pickPeakBucket(activityBuckets);

  // Mosaic & standouts
  const mosaicBooks = activeBooksInPeriod.slice(0, 12).map(toWrapUpBookStat);
  const finishedStatsWithPages = finishedBooksInPeriod
    .map(toWrapUpBookStat)
    .filter((b) => b.pages > 0);
  const fallbackStatsWithPages = activeBooksInPeriod
    .map(toWrapUpBookStat)
    .filter((b) => b.pages > 0);
  const lengthCandidates =
    finishedStatsWithPages.length > 0
      ? finishedStatsWithPages
      : fallbackStatsWithPages;

  const longestBook =
    lengthCandidates.length > 0
      ? [...lengthCandidates].sort(
          (a, b) => b.pages - a.pages || a.title.localeCompare(b.title)
        )[0]
      : null;

  const shortestBook =
    lengthCandidates.length >= 2
      ? [...lengthCandidates]
          .filter((b) => b.id !== longestBook?.id)
          .sort(
            (a, b) => a.pages - b.pages || a.title.localeCompare(b.title)
          )[0] ?? null
      : null;

  const favoriteCandidates = activeBooksInPeriod
    .map(toWrapUpBookStat)
    .filter((b) => (b.rating && b.rating > 0) || b.isFavorite);
  const favoriteBook =
    favoriteCandidates.length > 0
      ? [...favoriteCandidates].sort((a, b) => {
          const ratingDiff = (b.rating || 0) - (a.rating || 0);
          if (ratingDiff !== 0) return ratingDiff;
          if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
          if (a.status !== b.status) return a.status === "finished" ? -1 : 1;
          return (b.finishedAt || "").localeCompare(a.finishedAt || "");
        })[0]
      : null;

  // Persona, Reading Aura & Fun Facts
  const persona = deriveReadingPersona({
    booksFinished,
    activeBooks: activeBooksInPeriod,
    totalPagesRead,
    totalMinutesRead,
    topGenres,
    totalHighlightsCount,
    totalNotesCount,
    longestStreakDays
  });

  const readingAura = computeReadingAura(topGenres);
  const funFacts = computeWrapUpFunFacts({
    totalPagesRead,
    totalMinutesRead,
    booksFinished,
    booksInProgress,
    totalHighlightsCount,
    totalNotesCount
  });

  const { label: periodLabel, subLabel: periodSubLabel } =
    formatWrapUpPeriodLabel(period);

  const isEarlyReader = booksFinished === 0;
  const hasAnyActivity =
    booksFinished > 0 ||
    booksInProgress > 0 ||
    totalPagesRead > 0 ||
    totalMinutesRead > 0 ||
    keptLines.length > 0 ||
    totalNotesCount > 0;

  // Fallback for reference date parameter sanity check (unused when valid)
  void formatLocalIsoDate(now);

  return {
    period,
    periodLabel,
    periodSubLabel,
    isEarlyReader,
    hasAnyActivity,
    booksFinished,
    booksInProgress,
    totalPagesRead,
    totalMinutesRead,
    totalHoursFormatted,
    yearlyGoal,
    goalPct,
    topGenres,
    persona,
    readingAura,
    funFacts,
    mosaicBooks,
    longestBook,
    shortestBook,
    favoriteBook,
    activityBuckets,
    peakBucket,
    longestStreakDays,
    activeDaysCount,
    pagesPerHour,
    avgMinutesPerActiveDay,
    keptLines,
    totalHighlightsCount,
    totalNotesCount
  };
}
