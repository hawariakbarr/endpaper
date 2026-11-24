import type { Book, JournalPage, ReadingSession } from "@/types/library";

export type StampTier = "glancer" | "keeper";
export type StampGlyph =
  | "book"
  | "leaf"
  | "nib"
  | "clock"
  | "spark"
  | "pages"
  | "quote"
  | "shelf";

export interface StampDefinition {
  id: string;
  tier: StampTier;
  title: string;
  requirement: string;
  accent: "cobalt" | "terracotta";
  glyph: StampGlyph;
  evaluate: (ctx: StampEvalContext) => string | null;
}

export interface EvaluatedStamp {
  id: string;
  tier: StampTier;
  title: string;
  requirement: string;
  accent: "cobalt" | "terracotta";
  glyph: StampGlyph;
  earned: boolean;
  earnedDate: string | null;
}

export interface WeekDayStatus {
  label: string;
  isoDate: string;
  dayNum: number;
  active: boolean;
  isToday: boolean;
}

export interface ReadingRecordSummary {
  memberNumber: string;
  memberSince: string;
  booksCount: number;
  booksFinished: number;
  totalPagesRead: number;
  totalMinutesRead: number;
  pagesPerHour: number | null;
  avgMinutesPerDay: number;
  currentStreakDays: number;
  activeDaysCount: number;
  weekDays: WeekDayStatus[];
  stamps: EvaluatedStamp[];
}

interface StampEvalContext {
  realBooks: Book[];
  finishedBooks: Book[];
  journalPages: JournalPage[];
  sessions: ReadingSession[];
  totalPagesRead: number;
  activeDateList: string[];
  longestStreak: number;
  todayIso: string;
}

export function formatLocalIsoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isValidIsoDate(iso: string): boolean {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d
  );
}

function isoDateOnly(raw: string | undefined, fallbackIso: string): string {
  if (!raw) return fallbackIso;
  const candidate = raw.slice(0, 10);
  return isValidIsoDate(candidate) ? candidate : fallbackIso;
}

export function addDaysIso(baseIso: string, deltaDays: number): string {
  const safeBase = isValidIsoDate(baseIso) ? baseIso : formatLocalIsoDate();
  const d = new Date(`${safeBase}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function computeStreakStats(activeDatesSorted: string[], todayIso: string): {
  currentStreakDays: number;
  longestStreak: number;
} {
  if (activeDatesSorted.length === 0) {
    return { currentStreakDays: 0, longestStreak: 0 };
  }
  const set = new Set(activeDatesSorted);

  // Longest streak across history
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

  // Current streak ending today or yesterday
  let cursor = set.has(todayIso)
    ? todayIso
    : set.has(addDaysIso(todayIso, -1))
      ? addDaysIso(todayIso, -1)
      : null;

  let current = 0;
  while (cursor && set.has(cursor)) {
    current++;
    cursor = addDaysIso(cursor, -1);
  }

  return { currentStreakDays: current, longestStreak: longest };
}

export const STAMP_REGISTRY: readonly StampDefinition[] = [
  {
    id: "the-arrival",
    tier: "glancer",
    title: "The Arrival",
    requirement: "Place your first book on the shelf.",
    accent: "cobalt",
    glyph: "book",
    evaluate: ({ realBooks, todayIso }) => {
      if (realBooks.length === 0) return null;
      const earliest = [...realBooks].sort((a, b) =>
        isoDateOnly(a.createdAt, todayIso).localeCompare(
          isoDateOnly(b.createdAt, todayIso)
        )
      )[0];
      return isoDateOnly(earliest.createdAt, todayIso);
    }
  },
  {
    id: "first-leaf",
    tier: "glancer",
    title: "First Leaf",
    requirement: "Finish your first book.",
    accent: "terracotta",
    glyph: "leaf",
    evaluate: ({ finishedBooks, todayIso }) => {
      if (finishedBooks.length === 0) return null;
      const earliest = [...finishedBooks].sort((a, b) =>
        isoDateOnly(a.finishedAt || a.updatedAt, todayIso).localeCompare(
          isoDateOnly(b.finishedAt || b.updatedAt, todayIso)
        )
      )[0];
      return isoDateOnly(earliest.finishedAt || earliest.updatedAt, todayIso);
    }
  },
  {
    id: "first-margin",
    tier: "glancer",
    title: "First Margin",
    requirement: "Write a journal entry or pen margin note.",
    accent: "cobalt",
    glyph: "nib",
    evaluate: ({ journalPages, todayIso }) => {
      const written = journalPages
        .filter(
          (p) =>
            p.bodyText.trim().length > 0 ||
            p.spatialNotes.length > 0 ||
            p.inkStrokes.length > 0
        )
        .sort((a, b) =>
          isoDateOnly(a.entryDate || a.createdAt, todayIso).localeCompare(
            isoDateOnly(b.entryDate || b.createdAt, todayIso)
          )
        );
      return written.length > 0
        ? isoDateOnly(written[0].entryDate || written[0].createdAt, todayIso)
        : null;
    }
  },
  {
    id: "pocket-time",
    tier: "glancer",
    title: "Pocket Time",
    requirement: "Complete your first timed reading session.",
    accent: "terracotta",
    glyph: "clock",
    evaluate: ({ sessions, todayIso }) => {
      const timed = sessions
        .filter((s) => (s.durationSeconds || 0) >= 10)
        .sort((a, b) =>
          isoDateOnly(a.sessionDate || a.createdAt, todayIso).localeCompare(
            isoDateOnly(b.sessionDate || b.createdAt, todayIso)
          )
        );
      return timed.length > 0
        ? isoDateOnly(timed[0].sessionDate || timed[0].createdAt, todayIso)
        : null;
    }
  },
  {
    id: "the-spark",
    tier: "keeper",
    title: "The Spark",
    requirement: "Log reading sessions on 3 or more days.",
    accent: "cobalt",
    glyph: "spark",
    evaluate: ({ activeDateList }) =>
      activeDateList.length >= 3 ? activeDateList[2] : null
  },
  {
    id: "paper-trail",
    tier: "keeper",
    title: "Paper Trail",
    requirement: "Read 500 or more total pages.",
    accent: "terracotta",
    glyph: "pages",
    evaluate: ({ totalPagesRead, finishedBooks, sessions, todayIso }) => {
      if (totalPagesRead < 500) return null;
      // Deterministically find the date cumulative finished/book pages or sessions crossed 500
      const finishedSorted = [...finishedBooks].sort((a, b) =>
        isoDateOnly(a.finishedAt || a.updatedAt, todayIso).localeCompare(
          isoDateOnly(b.finishedAt || b.updatedAt, todayIso)
        )
      );
      let running = 0;
      for (const b of finishedSorted) {
        running += b.pageCount || b.currentPage || 0;
        if (running >= 500) {
          return isoDateOnly(b.finishedAt || b.updatedAt, todayIso);
        }
      }
      const sessionsChrono = [...sessions].sort((a, b) =>
        isoDateOnly(a.sessionDate, todayIso).localeCompare(
          isoDateOnly(b.sessionDate, todayIso)
        )
      );
      const latestSession = sessionsChrono[sessionsChrono.length - 1];
      return latestSession
        ? isoDateOnly(latestSession.sessionDate, todayIso)
        : todayIso;
    }
  },
  {
    id: "kindle-keeper",
    tier: "keeper",
    title: "Kindle Keeper",
    requirement: "Save 3 or more quotes or Kindle highlights.",
    accent: "cobalt",
    glyph: "quote",
    evaluate: ({ journalPages, todayIso }) => {
      const allQuotes = journalPages
        .flatMap((p) => p.quotes)
        .sort((a, b) =>
          isoDateOnly(a.createdAt, todayIso).localeCompare(
            isoDateOnly(b.createdAt, todayIso)
          )
        );
      if (allQuotes.length < 3) return null;
      return isoDateOnly(allQuotes[2].createdAt, todayIso);
    }
  },
  {
    id: "the-shelf",
    tier: "keeper",
    title: "The Shelf",
    requirement: "Build a library of 5 or more books.",
    accent: "terracotta",
    glyph: "shelf",
    evaluate: ({ realBooks, todayIso }) => {
      if (realBooks.length < 5) return null;
      const sorted = [...realBooks].sort((a, b) =>
        isoDateOnly(a.createdAt, todayIso).localeCompare(
          isoDateOnly(b.createdAt, todayIso)
        )
      );
      return isoDateOnly(sorted[4].createdAt, todayIso);
    }
  }
];

const WEEK_LABELS = ["M", "T", "W", "T", "F", "S", "S"];

export function computeReadingRecord(
  books: Book[],
  journalPages: JournalPage[],
  sessions: ReadingSession[],
  referenceDateIso?: string
): ReadingRecordSummary {
  const todayIso =
    referenceDateIso && isValidIsoDate(referenceDateIso)
      ? referenceDateIso
      : formatLocalIsoDate();
  const realBooks = books.filter((b) => !b.isPersonalJournal);
  const finishedBooks = realBooks.filter((b) => b.status === "finished");

  // Compute total pages read from book progress + finished page counts (never double-count sessions)
  const totalPagesRead = realBooks.reduce((sum, b) => {
    if (b.status === "finished") {
      return sum + (b.pageCount || b.currentPage || 0);
    }
    if (b.progressMode === "percent" && b.pageCount) {
      return sum + Math.round((b.percentComplete / 100) * b.pageCount);
    }
    return sum + (b.currentPage || 0);
  }, 0);

  const totalSecondsRead = sessions.reduce(
    (sum, s) => sum + Math.max(0, s.durationSeconds || 0),
    0
  );
  const totalMinutesRead =
    totalSecondsRead > 0 ? Math.max(1, Math.round(totalSecondsRead / 60)) : 0;

  // Pages/hr calculated strictly across timed sessions that recorded both duration & pages
  const timedWithPages = sessions.filter(
    (s) => (s.durationSeconds || 0) >= 60 && s.pagesDelta > 0
  );
  const timedPagesSum = timedWithPages.reduce((a, s) => a + s.pagesDelta, 0);
  const timedHoursSum =
    timedWithPages.reduce((a, s) => a + (s.durationSeconds || 0), 0) / 3600;
  const pagesPerHour =
    timedHoursSum > 0 ? Math.round(timedPagesSum / timedHoursSum) : null;

  const activeDateSet = new Set(
    sessions.map((s) => isoDateOnly(s.sessionDate, todayIso))
  );
  const activeDateList = Array.from(activeDateSet).sort();
  const { currentStreakDays, longestStreak } = computeStreakStats(
    activeDateList,
    todayIso
  );

  // Average minutes per timed reading day (ignore untimed 0-second progress logs)
  const timedDateSet = new Set(
    sessions
      .filter((s) => (s.durationSeconds || 0) > 0)
      .map((s) => isoDateOnly(s.sessionDate, todayIso))
  );
  const avgMinutesPerDay =
    timedDateSet.size > 0
      ? Math.max(1, Math.round(totalMinutesRead / timedDateSet.size))
      : 0;

  // Build Monday..Sunday week strip around todayIso
  const refDate = new Date(`${todayIso}T12:00:00Z`);
  const jsDay = refDate.getUTCDay(); // 0=Sun..6=Sat
  const mondayOffset = jsDay === 0 ? -6 : 1 - jsDay;
  const mondayIso = addDaysIso(todayIso, mondayOffset);

  const weekDays: WeekDayStatus[] = WEEK_LABELS.map((label, idx) => {
    const iso = addDaysIso(mondayIso, idx);
    const dayNum = Number(iso.slice(8, 10));
    return {
      label,
      isoDate: iso,
      dayNum,
      active: activeDateSet.has(iso),
      isToday: iso === todayIso
    };
  });

  // Earliest date across books & sessions for Member Since
  const allDates = [
    ...realBooks.map((b) => isoDateOnly(b.startedAt || b.createdAt, todayIso)),
    ...activeDateList
  ].sort();
  const earliestIso = allDates[0] || todayIso;
  const earliestDate = new Date(`${earliestIso}T12:00:00Z`);
  const memberSince = earliestDate.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  });

  const evalCtx: StampEvalContext = {
    realBooks,
    finishedBooks,
    journalPages,
    sessions,
    totalPagesRead,
    activeDateList,
    longestStreak,
    todayIso
  };

  const stamps: EvaluatedStamp[] = STAMP_REGISTRY.map((def) => {
    const earnedDate = def.evaluate(evalCtx);
    return {
      id: def.id,
      tier: def.tier,
      title: def.title,
      requirement: def.requirement,
      accent: def.accent,
      glyph: def.glyph,
      earned: earnedDate !== null,
      earnedDate
    };
  });

  return {
    memberNumber: `NO. ${earliestIso.replace(/-/g, "").slice(0, 6)}-M`,
    memberSince,
    booksCount: realBooks.length,
    booksFinished: finishedBooks.length,
    totalPagesRead,
    totalMinutesRead,
    pagesPerHour,
    avgMinutesPerDay,
    currentStreakDays,
    activeDaysCount: activeDateList.length,
    weekDays,
    stamps
  };
}
