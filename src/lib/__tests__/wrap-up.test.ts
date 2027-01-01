import { describe, expect, it } from "vitest";
import {
  computeReadingAura,
  computeReadingWrapUp,
  formatWrapUpDuration,
  getAvailableWrapUpPeriods
} from "@/lib/wrap-up";
import type {
  Book,
  BookGenre,
  JournalPage,
  ReaderAnnotation,
  ReadingSession
} from "@/types/library";

function makeBook(overrides: Partial<Book> & { id: string }): Book {
  return {
    title: `Book ${overrides.id}`,
    authors: ["Author Name"],
    synopsis: "",
    categories: [],
    spineColor: "#263B59",
    spineTextColor: "#F6F2EA",
    status: "finished",
    format: "physical",
    isFavorite: false,
    isPersonalJournal: false,
    progressMode: "pages",
    currentPage: 0,
    percentComplete: 0,
    source: "manual",
    createdAt: "2026-01-05T10:00:00Z",
    updatedAt: "2026-01-10T10:00:00Z",
    ...overrides
  };
}

function makeSession(
  overrides: Partial<ReadingSession> & { id: string; bookId: string }
): ReadingSession {
  return {
    sessionDate: "2026-03-10",
    pagesDelta: 30,
    percentDelta: 10,
    durationSeconds: 1800,
    createdAt: "2026-03-10T20:00:00Z",
    ...overrides
  };
}

function makeJournalPage(
  overrides: Partial<JournalPage> & { id: string; bookId: string }
): JournalPage {
  return {
    pageNumber: 1,
    entryDate: "2026-03-12",
    title: "Notes",
    paperStyle: "plain",
    bodyText: "",
    inkStrokes: [],
    spatialNotes: [],
    quotes: [],
    createdAt: "2026-03-12T12:00:00Z",
    updatedAt: "2026-03-12T12:00:00Z",
    ...overrides
  };
}

function makeAnnotation(
  overrides: Partial<ReaderAnnotation> & { id: string; bookId: string }
): ReaderAnnotation {
  return {
    format: "epub",
    color: "amber",
    text: "A line worth remembering.",
    createdAt: "2026-03-15T14:00:00Z",
    updatedAt: "2026-03-15T14:00:00Z",
    ...overrides
  };
}

describe("wrap-up metrics and persona engine", () => {
  it("formats compact durations cleanly", () => {
    expect(formatWrapUpDuration(0)).toBe("0m");
    expect(formatWrapUpDuration(45)).toBe("45m");
    expect(formatWrapUpDuration(60)).toBe("1h");
    expect(formatWrapUpDuration(85)).toBe("1h 25m");
  });

  it("collects available years and YYYY-MM months including now and excluding journal/birthday books", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    const empty = getAvailableWrapUpPeriods(
      { books: [], readingSessions: [], journalPages: [] },
      now
    );
    expect(empty.years).toEqual([2026]);
    expect(empty.months).toEqual(["2026-12"]);

    const periods = getAvailableWrapUpPeriods(
      {
        books: [
          makeBook({
            id: "b1",
            finishedAt: "2025-11-10",
            startedAt: "2025-10-01",
            createdAt: "2025-10-01T00:00:00Z",
            updatedAt: "2025-11-10T00:00:00Z"
          }),
          makeBook({
            id: "journal",
            isPersonalJournal: true,
            createdAt: "2021-01-01T00:00:00Z",
            updatedAt: "2021-01-01T00:00:00Z"
          }),
          makeBook({
            id: "bday",
            isBirthdayEdition: true,
            createdAt: "2020-05-05T00:00:00Z",
            updatedAt: "2020-05-05T00:00:00Z"
          })
        ],
        readingSessions: [
          makeSession({
            id: "s1",
            bookId: "b1",
            sessionDate: "2024-07-19"
          }),
          makeSession({
            id: "s-bday",
            bookId: "bday",
            sessionDate: "2020-05-06"
          })
        ],
        journalPages: [
          makeJournalPage({
            id: "jp1",
            bookId: "b1",
            entryDate: "2025-11-02",
            quotes: [
              {
                id: "q1",
                text: "Quote",
                source: "manual",
                createdAt: "2025-11-03T09:00:00Z"
              }
            ]
          })
        ],
        readerAnnotations: [
          makeAnnotation({
            id: "a1",
            bookId: "b1",
            createdAt: "2026-02-14T10:00:00Z"
          })
        ]
      },
      now
    );

    expect(periods.years).toEqual([2026, 2025, 2024]);
    expect(periods.months).toContain("2026-12");
    expect(periods.months).toContain("2026-02");
    expect(periods.months).toContain("2025-11");
    expect(periods.months).toContain("2024-07");
    expect(periods.months).not.toContain("2021-01");
    expect(periods.months).not.toContain("2020-05");
  });

  it("filters cleanly across year, month, and all-time periods and excludes journal/birthday books", () => {
    const books: Book[] = [
      makeBook({
        id: "b-2025",
        title: "Last Year Novel",
        status: "finished",
        pageCount: 250,
        genre: "Literary Fiction",
        finishedAt: "2025-08-20",
        updatedAt: "2025-08-20T12:00:00Z",
        rating: 4
      }),
      makeBook({
        id: "b-mar-fin",
        title: "March Finish",
        status: "finished",
        pageCount: 320,
        genre: "Japanese and Asian Lit",
        finishedAt: "2026-03-18",
        updatedAt: "2026-03-18T12:00:00Z",
        rating: 5,
        isFavorite: true
      }),
      makeBook({
        id: "b-apr-fin",
        title: "April Finish",
        status: "finished",
        pageCount: 190,
        genre: "Essays",
        finishedAt: "2026-04-04",
        updatedAt: "2026-04-04T12:00:00Z"
      }),
      makeBook({
        id: "b-reading",
        title: "Current Read",
        status: "reading",
        pageCount: 400,
        currentPage: 150,
        percentComplete: 35,
        genre: "Non-Fiction",
        startedAt: "2026-03-02",
        updatedAt: "2026-03-22T12:00:00Z"
      }),
      makeBook({
        id: "b-journal",
        title: "My Journal",
        isPersonalJournal: true,
        status: "finished",
        pageCount: 999,
        finishedAt: "2026-03-25"
      }),
      makeBook({
        id: "b-bday",
        title: "Birthday Story",
        isBirthdayEdition: true,
        status: "finished",
        pageCount: 500,
        finishedAt: "2026-03-26"
      })
    ];

    const sessions: ReadingSession[] = [
      makeSession({
        id: "s-2025",
        bookId: "b-2025",
        sessionDate: "2025-08-19",
        pagesDelta: 50,
        durationSeconds: 3600
      }),
      makeSession({
        id: "s-mar-1",
        bookId: "b-mar-fin",
        sessionDate: "2026-03-10",
        pagesDelta: 100,
        durationSeconds: 3600
      }),
      makeSession({
        id: "s-mar-2",
        bookId: "b-reading",
        sessionDate: "2026-03-11",
        pagesDelta: 50,
        durationSeconds: 1500
      }),
      makeSession({
        id: "s-apr-1",
        bookId: "b-apr-fin",
        sessionDate: "2026-04-03",
        pagesDelta: 90,
        durationSeconds: 2400
      }),
      makeSession({
        id: "s-bday",
        bookId: "b-bday",
        sessionDate: "2026-03-26",
        pagesDelta: 200,
        durationSeconds: 7200
      })
    ];

    const journalPages: JournalPage[] = [
      makeJournalPage({
        id: "jp-mar",
        bookId: "b-mar-fin",
        entryDate: "2026-03-18",
        bodyText: "Loved the ending.",
        quotes: [
          {
            id: "q-mar",
            text: "Time bends softly around old bookstores.",
            location: "p. 210",
            source: "manual",
            createdAt: "2026-03-18T10:00:00Z"
          }
        ]
      }),
      makeJournalPage({
        id: "jp-journal",
        bookId: "b-journal",
        entryDate: "2026-03-20",
        bodyText: "Private entry",
        quotes: [
          {
            id: "q-journal",
            text: "Should never appear",
            source: "manual",
            createdAt: "2026-03-20T10:00:00Z"
          }
        ]
      })
    ];

    const readerAnnotations: ReaderAnnotation[] = [
      makeAnnotation({
        id: "ann-2025",
        bookId: "b-2025",
        text: "A 2025 highlight.",
        createdAt: "2025-08-15T12:00:00Z"
      }),
      makeAnnotation({
        id: "ann-mar",
        bookId: "b-reading",
        text: "A March 2026 highlight.",
        note: "Remember this chapter",
        location: "Chapter 4",
        createdAt: "2026-03-15T12:00:00Z"
      }),
      makeAnnotation({
        id: "ann-bday",
        bookId: "b-bday",
        text: "Excluded birthday annotation",
        createdAt: "2026-03-26T12:00:00Z"
      })
    ];

    // Year 2026
    const yearSummary = computeReadingWrapUp({
      books,
      readingSessions: sessions,
      journalPages,
      readerAnnotations,
      yearlyGoal: 10,
      period: { kind: "year", year: 2026 },
      now: new Date("2026-12-01T00:00:00Z")
    });

    expect(yearSummary.periodLabel).toBe("2026");
    expect(yearSummary.booksFinished).toBe(2); // b-mar-fin, b-apr-fin
    expect(yearSummary.booksInProgress).toBe(1); // b-reading
    expect(yearSummary.goalPct).toBe(20);
    // 320 + 190 (finished) + 150 (reading currentPage) = 660; sessions = 240 -> no double counting
    expect(yearSummary.totalPagesRead).toBe(660);
    // 3600 + 1500 + 2400 = 7500s = 125m = 2h 5m
    expect(yearSummary.totalMinutesRead).toBe(125);
    expect(yearSummary.totalHoursFormatted).toBe("2h 5m");
    expect(yearSummary.activityBuckets).toHaveLength(12);
    expect(yearSummary.activityBuckets[2].label).toBe("Mar");
    expect(yearSummary.activityBuckets[2].booksFinished).toBe(1);
    expect(yearSummary.keptLines).toHaveLength(2);
    expect(yearSummary.keptLines.map((k) => k.id)).not.toContain("q-journal");
    expect(yearSummary.keptLines.map((k) => k.id)).not.toContain("ann-bday");
    expect(yearSummary.totalHighlightsCount).toBe(2);
    expect(yearSummary.totalNotesCount).toBe(2); // 1 annotation note + 1 journal bodyText

    // Month 2026-03
    const monthSummary = computeReadingWrapUp({
      books,
      readingSessions: sessions,
      journalPages,
      readerAnnotations,
      yearlyGoal: 10,
      period: { kind: "month", year: 2026, month: 3 },
      now: new Date("2026-12-01T00:00:00Z")
    });

    expect(monthSummary.periodLabel).toBe("March 2026");
    expect(monthSummary.booksFinished).toBe(1);
    expect(monthSummary.booksInProgress).toBe(1);
    expect(monthSummary.totalPagesRead).toBe(470); // 320 + 150
    expect(monthSummary.totalMinutesRead).toBe(85); // 3600 + 1500 = 5100s = 85m
    expect(monthSummary.totalHoursFormatted).toBe("1h 25m");
    expect(monthSummary.activityBuckets).toHaveLength(5); // March has 31 days -> 5 weeks
    expect(monthSummary.activityBuckets[1].label).toBe("Wk 2"); // Mar 10 & 11
    expect(monthSummary.peakBucket?.label).toBe("Wk 2");

    // Non-leap February -> 4 week buckets
    const febSummary = computeReadingWrapUp({
      books,
      readingSessions: sessions,
      journalPages,
      readerAnnotations,
      yearlyGoal: 10,
      period: { kind: "month", year: 2026, month: 2 }
    });
    expect(febSummary.activityBuckets).toHaveLength(4);

    // All Time
    const allSummary = computeReadingWrapUp({
      books,
      readingSessions: sessions,
      journalPages,
      readerAnnotations,
      yearlyGoal: 10,
      period: { kind: "all" },
      now: new Date("2026-06-01T00:00:00Z")
    });
    expect(allSummary.periodLabel).toBe("All Time");
    expect(allSummary.booksFinished).toBe(3);
    expect(allSummary.booksInProgress).toBe(1);
    expect(allSummary.totalPagesRead).toBe(910); // 250 + 320 + 190 + 150
    expect(allSummary.keptLines).toHaveLength(3);
    expect(allSummary.activityBuckets.map((b) => b.label)).toEqual([
      "2025",
      "2026"
    ]);
  });

  it("handles early-reader states gracefully when 0 books are finished", () => {
    const emptySummary = computeReadingWrapUp({
      books: [],
      readingSessions: [],
      journalPages: [],
      yearlyGoal: 12,
      period: { kind: "year", year: 2026 }
    });

    expect(emptySummary.isEarlyReader).toBe(true);
    expect(emptySummary.hasAnyActivity).toBe(false);
    expect(emptySummary.booksFinished).toBe(0);
    expect(emptySummary.totalPagesRead).toBe(0);
    expect(emptySummary.totalHoursFormatted).toBe("0m");
    expect(emptySummary.persona.title).toBe("The New Chapter");
    expect(emptySummary.peakBucket).toBeNull();
    expect(emptySummary.longestBook).toBeNull();
    expect(emptySummary.shortestBook).toBeNull();
    expect(emptySummary.favoriteBook).toBeNull();

    const readingOnlySummary = computeReadingWrapUp({
      books: [
        makeBook({
          id: "r1",
          title: "Percent Only Book",
          status: "reading",
          progressMode: "percent",
          pageCount: undefined,
          currentPage: 0,
          percentComplete: 50,
          genre: "Sci-Fi",
          startedAt: "2026-04-01",
          updatedAt: "2026-04-05T10:00:00Z"
        }),
        makeBook({
          id: "r2",
          title: "Capped Book",
          status: "reading",
          pageCount: 200,
          currentPage: 250,
          percentComplete: 100,
          genre: "Sci-Fi",
          startedAt: "2026-04-02",
          updatedAt: "2026-04-06T10:00:00Z"
        })
      ],
      readingSessions: [
        makeSession({
          id: "s1",
          bookId: "r1",
          sessionDate: "2026-04-03",
          pagesDelta: 30,
          durationSeconds: 1200
        })
      ],
      journalPages: [],
      yearlyGoal: 12,
      period: { kind: "month", year: 2026, month: 4 }
    });

    expect(readingOnlySummary.isEarlyReader).toBe(true);
    expect(readingOnlySummary.hasAnyActivity).toBe(true);
    expect(readingOnlySummary.booksInProgress).toBe(2);
    // 50% of default 280 = 140, plus capped 200 = 340
    expect(readingOnlySummary.totalPagesRead).toBe(340);
    expect(readingOnlySummary.totalHoursFormatted).toBe("20m");
    expect(readingOnlySummary.persona.title).toBe("The New Chapter");
    expect(readingOnlySummary.topGenres).toEqual([
      { genre: "Sci-Fi", count: 2, percentage: 100 }
    ]);
  });

  it("ranks top 4 genres with percentages summing cleanly and picks deterministic personas", () => {
    const baseBooks = [
      makeBook({
        id: "g1",
        genre: "Essays",
        pageCount: 180,
        finishedAt: "2026-02-01"
      }),
      makeBook({
        id: "g2",
        genre: "Essays",
        pageCount: 200,
        finishedAt: "2026-02-10"
      }),
      makeBook({
        id: "g3",
        genre: "Poetry",
        pageCount: 120,
        finishedAt: "2026-02-14"
      }),
      makeBook({
        id: "g4",
        genre: "Literary Fiction",
        pageCount: 240,
        finishedAt: "2026-02-20"
      }),
      makeBook({
        id: "g5",
        genre: "Mystery and Thriller",
        pageCount: 300,
        finishedAt: "2026-02-25"
      }),
      makeBook({
        id: "g6",
        genre: "Fantasy",
        pageCount: 320,
        finishedAt: "2026-02-28"
      })
    ];

    const essayist = computeReadingWrapUp({
      books: baseBooks,
      readingSessions: [],
      journalPages: [],
      yearlyGoal: 12,
      period: { kind: "year", year: 2026 }
    });
    expect(essayist.topGenres).toHaveLength(4);
    expect(essayist.topGenres[0].genre).toBe("Essays");
    expect(essayist.persona.title).toBe("The Curious Essayist");
    expect(essayist.persona.accent).toBe("sage");

    // 3-genre split -> percentages sum to exactly 100%
    const threeGenre = computeReadingWrapUp({
      books: baseBooks.slice(0, 3),
      readingSessions: [],
      journalPages: [],
      yearlyGoal: 12,
      period: { kind: "year", year: 2026 }
    });
    expect(
      threeGenre.topGenres.reduce((sum, g) => sum + g.percentage, 0)
    ).toBe(100);

    // High annotation density -> The Margin Annotator
    const annotator = computeReadingWrapUp({
      books: [baseBooks[0]],
      readingSessions: [],
      journalPages: [],
      readerAnnotations: [
        makeAnnotation({ id: "a1", bookId: "g1", note: "Note 1" }),
        makeAnnotation({ id: "a2", bookId: "g1", note: "Note 2" }),
        makeAnnotation({ id: "a3", bookId: "g1" })
      ],
      yearlyGoal: 12,
      period: { kind: "year", year: 2026 }
    });
    expect(annotator.persona.title).toBe("The Margin Annotator");
    expect(annotator.persona.accent).toBe("cobalt");

    // Long books avg >= 380p -> The Deep-Dive Keeper
    const deepDive = computeReadingWrapUp({
      books: [
        makeBook({
          id: "long1",
          pageCount: 480,
          genre: "Fantasy",
          finishedAt: "2026-05-01"
        }),
        makeBook({
          id: "long2",
          pageCount: 400,
          genre: "Sci-Fi",
          finishedAt: "2026-06-01"
        })
      ],
      readingSessions: [],
      journalPages: [],
      yearlyGoal: 12,
      period: { kind: "year", year: 2026 }
    });
    expect(deepDive.persona.title).toBe("The Deep-Dive Keeper");
    expect(deepDive.persona.accent).toBe("terracotta");

    // Streak >= 5 days -> The Steady Page-Turner
    const steady = computeReadingWrapUp({
      books: [baseBooks[3]],
      readingSessions: [
        makeSession({ id: "d1", bookId: "g4", sessionDate: "2026-02-01" }),
        makeSession({ id: "d2", bookId: "g4", sessionDate: "2026-02-02" }),
        makeSession({ id: "d3", bookId: "g4", sessionDate: "2026-02-03" }),
        makeSession({ id: "d4", bookId: "g4", sessionDate: "2026-02-04" }),
        makeSession({ id: "d5", bookId: "g4", sessionDate: "2026-02-05" })
      ],
      journalPages: [],
      yearlyGoal: 12,
      period: { kind: "year", year: 2026 }
    });
    expect(steady.longestStreakDays).toBe(5);
    expect(steady.persona.title).toBe("The Steady Page-Turner");

    // Dominant Literary Fiction without high streak -> The Quiet Storyteller
    const storyteller = computeReadingWrapUp({
      books: [
        makeBook({
          id: "lit1",
          genre: "Literary Fiction",
          pageCount: 240,
          finishedAt: "2026-02-10"
        })
      ],
      readingSessions: [],
      journalPages: [],
      yearlyGoal: 12,
      period: { kind: "year", year: 2026 }
    });
    expect(storyteller.persona.title).toBe("The Quiet Storyteller");
  });

  it("computes mosaic (max 12, finished first), standouts, streak, pace, and kept lines", () => {
    const books: Book[] = [
      ...Array.from({ length: 10 }, (_, idx) =>
        makeBook({
          id: `fin-${idx}`,
          title: `Finished ${idx}`,
          status: "finished",
          pageCount: 200 + idx * 30,
          rating: idx === 4 ? 5 : 4,
          isFavorite: idx === 4,
          finishedAt: `2026-05-${String(idx + 1).padStart(2, "0")}`
        })
      ),
      makeBook({
        id: "short-fin",
        title: "Tiny Novella",
        status: "finished",
        pageCount: 96,
        finishedAt: "2026-05-12"
      }),
      makeBook({
        id: "read-1",
        title: "In Progress One",
        status: "reading",
        pageCount: 310,
        currentPage: 50,
        startedAt: "2026-05-14",
        updatedAt: "2026-05-15T10:00:00Z"
      }),
      makeBook({
        id: "read-2",
        title: "In Progress Two",
        status: "reading",
        pageCount: 280,
        currentPage: 40,
        startedAt: "2026-05-13",
        updatedAt: "2026-05-14T10:00:00Z"
      })
    ];

    const sessions: ReadingSession[] = [
      makeSession({
        id: "s1",
        bookId: "fin-0",
        sessionDate: "2026-05-01",
        pagesDelta: 40,
        durationSeconds: 3600
      }),
      makeSession({
        id: "s2",
        bookId: "fin-0",
        sessionDate: "2026-05-02",
        pagesDelta: 50,
        durationSeconds: 1800
      }),
      makeSession({
        id: "s3",
        bookId: "fin-1",
        sessionDate: "2026-05-05",
        pagesDelta: 30,
        durationSeconds: 1800
      })
    ];

    const summary = computeReadingWrapUp({
      books,
      readingSessions: sessions,
      journalPages: [
        makeJournalPage({
          id: "jp1",
          bookId: "fin-4",
          entryDate: "2026-05-05",
          spatialNotes: [
            {
              id: "sn1",
              xPct: 10,
              yPct: 10,
              widthPct: 30,
              text: "Margin thought",
              color: "#1F3FB0",
              sourceStrokeIds: [],
              showOriginalInk: false,
              createdAt: "2026-05-05T10:00:00Z",
              updatedAt: "2026-05-05T10:00:00Z"
            }
          ],
          quotes: [
            {
              id: "q1",
              text: "We carry shelves inside our memory.",
              pageNumber: 88,
              source: "reader",
              createdAt: "2026-05-05T11:00:00Z"
            }
          ]
        })
      ],
      readerAnnotations: [
        makeAnnotation({
          id: "a1",
          bookId: "fin-4",
          format: "pdf",
          pageNumber: 42,
          style: "underline",
          text: "Every margin holds a second conversation.",
          notes: [
            {
              id: "n1",
              text: "Re-read in winter",
              createdAt: "2026-05-06T09:00:00Z",
              updatedAt: "2026-05-06T09:00:00Z"
            }
          ],
          createdAt: "2026-05-06T09:00:00Z"
        })
      ],
      yearlyGoal: 20,
      period: { kind: "year", year: 2026 }
    });

    expect(summary.mosaicBooks).toHaveLength(12);
    expect(summary.mosaicBooks.slice(0, 11).every((b) => b.status === "finished")).toBe(
      true
    );
    expect(summary.mosaicBooks[11].id).toBe("read-1");

    expect(summary.longestBook?.id).toBe("fin-9"); // 200 + 9*30 = 470p
    expect(summary.shortestBook?.id).toBe("short-fin"); // 96p
    expect(summary.favoriteBook?.id).toBe("fin-4");

    expect(summary.activeDaysCount).toBe(3);
    expect(summary.longestStreakDays).toBe(2);
    // 120 pages over 2 hours = 60 pages/hr
    expect(summary.pagesPerHour).toBe(60);
    // 120 minutes across 3 active days = 40 min/day
    expect(summary.avgMinutesPerActiveDay).toBe(40);

    expect(summary.totalHighlightsCount).toBe(2);
    expect(summary.totalNotesCount).toBe(2); // 1 spatialNote + 1 annotation note
    expect(summary.keptLines[0]).toMatchObject({
      id: "a1",
      bookTitle: "Finished 4",
      location: "Page 42",
      notePreview: "Re-read in winter",
      kind: "underline"
    });
    expect(summary.keptLines[1]).toMatchObject({
      id: "q1",
      location: "Page 88",
      kind: "quote"
    });
  });

  it("computes deterministic readingAura for 0, 1, 2+ genres and all 14 curated genres", () => {
    const emptyAura = computeReadingAura([]);
    expect(emptyAura).toEqual({
      primaryHex: "#EA580C",
      secondaryHex: "#F59E0B",
      tertiaryHex: "#FDE68A",
      label: "Sunrise & Amber",
      moodDescription: "Warm, open-paged, and ready for the first chapter."
    });

    const singleAura = computeReadingAura([
      { genre: "Sci-Fi", count: 2, percentage: 100 }
    ]);
    expect(singleAura.primaryHex).toBe("#06B6D4");
    expect(singleAura.label).toContain("Nebula Teal");
    expect(singleAura.moodDescription).toContain("Sci-Fi");

    const dualAura = computeReadingAura([
      { genre: "Literary Fiction", count: 4, percentage: 67 },
      { genre: "Essays", count: 2, percentage: 33 }
    ]);
    expect(dualAura.primaryHex).toBe("#6366F1");
    expect(dualAura.secondaryHex).toBe("#10B981");
    expect(dualAura.label).toBe("Indigo & Emerald");
    expect(dualAura.moodDescription).toContain("Literary Fiction");
    expect(dualAura.moodDescription).toContain("Essays");

    const allGenres: BookGenre[] = [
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
    ];
    const primaryHexes = allGenres.map(
      (genre) => computeReadingAura([{ genre, count: 1, percentage: 100 }]).primaryHex
    );
    expect(new Set(primaryHexes).size).toBe(14);
  });

  it("computes deterministic funFacts for rich, mid-chapter, and empty libraries", () => {
    const richBooks = Array.from({ length: 6 }, (_, idx) =>
      makeBook({
        id: `rich-${idx}`,
        status: "finished",
        pageCount: 420,
        genre: idx < 4 ? "Literary Fiction" : "Essays",
        finishedAt: `2026-0${idx + 1}-15`
      })
    );
    const richSessions = [
      makeSession({
        id: "rs-1",
        bookId: "rich-0",
        sessionDate: "2026-01-10",
        pagesDelta: 120,
        durationSeconds: 315 * 60 // 315 min = 3 Jakarta-Bali flights
      })
    ];
    const richSummary = computeReadingWrapUp({
      books: richBooks,
      readingSessions: richSessions,
      journalPages: [
        makeJournalPage({
          id: "rjp-1",
          bookId: "rich-0",
          entryDate: "2026-01-11",
          bodyText: "Rich note"
        })
      ],
      readerAnnotations: [
        makeAnnotation({ id: "ra-1", bookId: "rich-0", note: "Margin note" }),
        makeAnnotation({ id: "ra-2", bookId: "rich-1" })
      ],
      yearlyGoal: 12,
      period: { kind: "year", year: 2026 }
    });

    expect(richSummary.readingAura.label).toBe("Indigo & Emerald");
    expect(richSummary.funFacts.headlineHook).toBe(
      "You didn't just read — you lived inside 6 worlds."
    );
    expect(richSummary.funFacts.stackComparison).toContain("2,520 pages");
    expect(richSummary.funFacts.stackComparison).toContain("coffee mugs");
    expect(richSummary.funFacts.timeComparison).toContain(
      "3 Jakarta–Bali flights"
    );
    expect(richSummary.funFacts.highlightTagline).toContain("2 lines kept");
    expect(richSummary.funFacts.highlightTagline).toContain("2 notes");

    const emptySummary = computeReadingWrapUp({
      books: [],
      readingSessions: [],
      journalPages: [],
      yearlyGoal: 12,
      period: { kind: "year", year: 2026 }
    });
    expect(emptySummary.readingAura.label).toBe("Sunrise & Amber");
    expect(emptySummary.funFacts.headlineHook).toContain("fresh shelf");
    expect(emptySummary.funFacts.stackComparison).toContain("first book stack");
    expect(emptySummary.funFacts.timeComparison).toContain("reading timer");
    expect(emptySummary.funFacts.highlightTagline).toContain(
      "Highlight a favorite sentence"
    );

    const midChapterSummary = computeReadingWrapUp({
      books: [
        makeBook({
          id: "mid-1",
          status: "reading",
          pageCount: 300,
          currentPage: 120,
          genre: "Poetry",
          startedAt: "2026-04-01",
          updatedAt: "2026-04-05T10:00:00Z"
        }),
        makeBook({
          id: "mid-2",
          status: "reading",
          pageCount: 280,
          currentPage: 90,
          genre: "Romance",
          startedAt: "2026-04-02",
          updatedAt: "2026-04-06T10:00:00Z"
        })
      ],
      readingSessions: [
        makeSession({
          id: "ms-1",
          bookId: "mid-1",
          sessionDate: "2026-04-03",
          pagesDelta: 40,
          durationSeconds: 50 * 60
        })
      ],
      journalPages: [],
      yearlyGoal: 12,
      period: { kind: "year", year: 2026 }
    });
    expect(midChapterSummary.funFacts.headlineHook).toContain("2 worlds");
    expect(midChapterSummary.funFacts.timeComparison).toContain(
      "café afternoon"
    );
  });
});
