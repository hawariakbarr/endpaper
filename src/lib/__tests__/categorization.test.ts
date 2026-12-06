import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BOOK_GENRES,
  COLLECTION_DOT_SWATCHES,
  DEFAULT_COLLECTION_COLOR,
  computeCategoryCounts,
  deterministicCollectionColor,
  extractCustomCsvShelves,
  filterBooksForShelfView,
  inferGenreFromRawSubjects,
  isValidBookGenre,
  normalizeBookGenre
} from "@/lib/categorization";
import { parseLibraryCsv } from "@/lib/csv-import";
import {
  createBook,
  createCollection,
  deleteCollection,
  DuplicateCollectionNameError,
  getLibrarySnapshot,
  importCsvBooks,
  restoreLibraryBackup,
  updateCollection
} from "@/lib/storage";
import { STARTER_BOOKS } from "@/config/birthday";
import type { Book, Collection, LibraryBackupPayload } from "@/types/library";

function makeBook(overrides: Partial<Book>): Book {
  return {
    id: "book-test",
    title: "Test Book",
    authors: ["Test Author"],
    synopsis: "Synopsis",
    categories: [],
    spineColor: "#263B59",
    spineTextColor: "#F4F2ED",
    status: "want_to_read",
    format: "physical",
    isFavorite: false,
    isPersonalJournal: false,
    progressMode: "pages",
    currentPage: 0,
    percentComplete: 0,
    source: "manual",
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
    ...overrides
  };
}

describe("Curated 14-Genre Taxonomy & Deterministic Mapping (Ticket 01)", () => {
  it("exposes exactly 14 curated Genres and validates membership", () => {
    expect(BOOK_GENRES).toHaveLength(14);
    expect(BOOK_GENRES).toEqual([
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
    ]);
    expect(isValidBookGenre("Japanese and Asian Lit")).toBe(true);
    expect(isValidBookGenre("Fiction / General")).toBe(false);
    expect(isValidBookGenre(undefined)).toBe(false);
  });

  it("maps noisy Raw Subjects deterministically across all 14 curated Genres", () => {
    expect(inferGenreFromRawSubjects(["Fiction", "Literary"])).toBe(
      "Literary Fiction"
    );
    expect(
      inferGenreFromRawSubjects(["Fiction", "Japanese Literature"])
    ).toBe("Japanese and Asian Lit");
    expect(
      inferGenreFromRawSubjects(["Indonesian Literature", "Fiction"])
    ).toBe("Japanese and Asian Lit");
    expect(inferGenreFromRawSubjects(["Fiction / Fantasy / Epic"])).toBe(
      "Fantasy"
    );
    expect(inferGenreFromRawSubjects(["Fiction / Romance / Contemporary"])).toBe(
      "Romance"
    );
    expect(
      inferGenreFromRawSubjects(["Detective and mystery stories", "Thrillers"])
    ).toBe("Mystery and Thriller");
    expect(
      inferGenreFromRawSubjects(["Science Fiction", "Cyberpunk"])
    ).toBe("Sci-Fi");
    expect(inferGenreFromRawSubjects(["Historical Fiction", "Literary"])).toBe(
      "Historical"
    );
    expect(
      inferGenreFromRawSubjects(["Comics & Graphic Novels", "Manga"])
    ).toBe("Manga and Comics");
    expect(inferGenreFromRawSubjects(["Literary Collections", "Essays"])).toBe(
      "Essays"
    );
    expect(
      inferGenreFromRawSubjects(["Self-Help", "Personal Growth", "Habits"])
    ).toBe("Self-Growth");
    expect(inferGenreFromRawSubjects(["Poetry / Haiku"])).toBe("Poetry");
    expect(
      inferGenreFromRawSubjects(["Biography & Autobiography", "Travel"])
    ).toBe("Non-Fiction");
    expect(
      inferGenreFromRawSubjects(["Young Adult Fiction", "Coming of Age"])
    ).toBe("Children and YA");
    expect(inferGenreFromRawSubjects(["Kindle"])).toBe("Other");
    expect(inferGenreFromRawSubjects([])).toBe("Other");

    // Language/author fallback when Raw Subjects are missing
    expect(
      inferGenreFromRawSubjects([], {
        title: "Untitled Story",
        authors: ["Haruki Murakami"]
      })
    ).toBe("Japanese and Asian Lit");
    expect(
      inferGenreFromRawSubjects([], {
        title: "Cerita Pagi",
        language: "id"
      })
    ).toBe("Japanese and Asian Lit");
  });

  it("excludes Personal Journal from Genres and preserves manual Genre overrides without mutating Raw Subjects", () => {
    const journal = STARTER_BOOKS.find((b) => b.isPersonalJournal)!;
    expect(normalizeBookGenre(journal)).toBeUndefined();

    const rawSubjects = ["Fiction", "Japanese Literature"];
    const overridden = makeBook({
      categories: rawSubjects,
      genre: "Essays"
    });
    expect(normalizeBookGenre(overridden)).toBe("Essays");
    expect(overridden.categories).toEqual(rawSubjects);

    const legacyBook = makeBook({
      categories: ["Historical Fiction", "Literary"],
      genre: undefined
    });
    expect(normalizeBookGenre(legacyBook)).toBe("Historical");
    expect(legacyBook.categories).toEqual(["Historical Fiction", "Literary"]);
  });

  it("maps every non-journal starter book to a clean curated Genre", () => {
    const realStarters = STARTER_BOOKS.filter((b) => !b.isPersonalJournal);
    for (const book of realStarters) {
      const g = normalizeBookGenre(book);
      expect(isValidBookGenre(g)).toBe(true);
      expect(g).not.toBe("Other");
    }
  });
});

describe("Shelf View Intersection, Personal Journal & Collection Counts (Ticket 02)", () => {
  const collections: Collection[] = [
    {
      id: "col-tokyo",
      name: "Cozy Tokyo",
      color: "#B85D3B",
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z"
    },
    {
      id: "col-rainy",
      name: "Rainy Day",
      color: "#4D6B57",
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z"
    }
  ];

  const journal = makeBook({
    id: "milas-journal",
    title: "Mila's Journal",
    isPersonalJournal: true,
    status: "reading",
    isFavorite: true,
    categories: ["Personal Journal"],
    collectionIds: []
  });

  const coffee = makeBook({
    id: "b-coffee",
    title: "Before the Coffee Gets Cold",
    status: "reading",
    isFavorite: true,
    genre: "Japanese and Asian Lit",
    categories: ["Fiction", "Japanese Literature"],
    collectionIds: ["col-tokyo", "col-rainy"]
  });

  const morisaki = makeBook({
    id: "b-morisaki",
    title: "Days at the Morisaki Bookshop",
    status: "finished",
    isFavorite: true,
    genre: "Japanese and Asian Lit",
    categories: ["Fiction", "Books About Books"],
    collectionIds: ["col-tokyo"]
  });

  const pachinko = makeBook({
    id: "b-pachinko",
    title: "Pachinko",
    status: "finished",
    isFavorite: false,
    genre: "Historical",
    categories: ["Historical Fiction"],
    collectionIds: []
  });

  const allBooks = [journal, coffee, morisaki, pachinko];

  it("intersects Collection scope with Reading Status tabs and scopes tab counts to the active Collection", () => {
    const view = filterBooksForShelfView(
      allBooks,
      { kind: "collection", collectionId: "col-tokyo" },
      "finished"
    );
    expect(view.tabCounts).toEqual({
      all: 2,
      reading: 1,
      finished: 1,
      want_to_read: 0,
      paused: 0,
      favorites: 2
    });
    expect(view.books.map((b) => b.id)).toEqual(["b-morisaki"]);
  });

  it("excludes Personal Journal from Genre views and Genre counts, but includes it in a Collection when explicitly added", () => {
    const genreView = filterBooksForShelfView(
      allBooks,
      { kind: "genre", genre: "Japanese and Asian Lit" },
      "all"
    );
    expect(genreView.books.map((b) => b.id)).toEqual(["b-coffee", "b-morisaki"]);

    const counts = computeCategoryCounts(allBooks, collections);
    expect(counts.collectionCounts["col-tokyo"]).toBe(2);
    expect(counts.collectionCounts["col-rainy"]).toBe(1);
    expect(counts.genreCounts).toEqual([
      { genre: "Japanese and Asian Lit", count: 2 },
      { genre: "Historical", count: 1 }
    ]);

    const journalInCollection = { ...journal, collectionIds: ["col-rainy"] };
    const countsWithJournal = computeCategoryCounts(
      [journalInCollection, coffee, morisaki, pachinko],
      collections
    );
    expect(countsWithJournal.collectionCounts["col-rainy"]).toBe(2);
    expect(
      countsWithJournal.genreCounts.reduce((acc, g) => acc + g.count, 0)
    ).toBe(3);
  });

  it("assigns deterministic muted archival swatches from the constrained palette", () => {
    const c1 = deterministicCollectionColor("Cozy Tokyo");
    const c2 = deterministicCollectionColor("cozy tokyo ");
    expect(c1).toBe(c2);
    expect(COLLECTION_DOT_SWATCHES.some((s) => s.hex === c1)).toBe(true);
    expect(DEFAULT_COLLECTION_COLOR).toMatch(/^#[0-9a-fA-F]{6}$/);
  });
});

describe("CSV Custom Shelf Extraction (Ticket 04)", () => {
  it("extracts custom Goodreads/StoryGraph shelves while stripping built-in status tokens", () => {
    expect(
      extractCustomCsvShelves(
        "to-read, cozy-tokyo, japanese_lit, Read, currently-reading, cozy tokyo, did-not-finish"
      )
    ).toEqual(["Cozy Tokyo", "Japanese Lit"]);

    expect(
      extractCustomCsvShelves("want to read; dnf; paused; rainy day reads")
    ).toEqual(["Rainy Day Reads"]);

    expect(extractCustomCsvShelves("")).toEqual([]);
  });

  it("parses Goodreads Bookshelves and StoryGraph Tags into CsvImportedBook.shelfNames", () => {
    const grCsv = [
      "Title,Author,ISBN13,Exclusive Shelf,Bookshelves,My Rating",
      '"Kafka on the Shore","Haruki Murakami","=""9781400079278""","read","read, cozy-tokyo, japanese-lit","5"'
    ].join("\n");
    const gr = parseLibraryCsv(grCsv);
    expect(gr.platform).toBe("goodreads");
    expect(gr.books[0].shelfNames).toEqual(["Cozy Tokyo", "Japanese Lit"]);

    const sgCsv = [
      "Title,Authors,ISBN/UID,Read Status,Tags,Star Rating",
      '"Kitchen","Banana Yoshimoto","9780802124807","to-read","to-read, rainy-day, cozy-tokyo",""'
    ].join("\n");
    const sg = parseLibraryCsv(sgCsv);
    expect(sg.platform).toBe("storygraph");
    expect(sg.books[0].shelfNames).toEqual(["Rainy Day", "Cozy Tokyo"]);
  });
});

describe("Local Storage Collections, Auto-Backfill, CSV Import & v1/v2 Backup Restore", () => {
  let prevCwd: string;
  let tempDir: string;

  beforeAll(() => {
    prevCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "endpaper-cat-"));
    process.chdir(tempDir);
    const dataFile = path.join(tempDir, ".data", "library.json");
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    // Simulate an existing pre-upgrade library WITHOUT collections or genre fields
    const legacyStore = {
      books: [
        {
          ...STARTER_BOOKS[0],
          genre: undefined,
          collectionIds: undefined
        },
        {
          ...STARTER_BOOKS[1],
          genre: undefined,
          collectionIds: undefined
        }
      ],
      journalPages: [],
      readingSessions: [],
      settings: {
        id: "mila",
        yearlyGoal: 24,
        birthdayLetterSeen: true,
        theme: "paper",
        updatedAt: "2026-11-28T00:00:00.000Z"
      }
    };
    fs.writeFileSync(dataFile, JSON.stringify(legacyStore, null, 2), "utf8");
  });

  afterAll(() => {
    process.chdir(prevCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("loads existing pre-upgrade libraries with zero forced collections and auto-backfilled Genres", async () => {
    const snap = await getLibrarySnapshot();
    expect(snap.collections).toEqual([]);
    const journal = snap.books.find((b) => b.isPersonalJournal)!;
    const coffee = snap.books.find(
      (b) => b.id === "book-before-the-coffee-gets-cold"
    )!;
    expect(journal.genre).toBeUndefined();
    expect(coffee.genre).toBe("Japanese and Asian Lit");
    expect(coffee.categories).toEqual(["Fiction", "Japanese Literature"]);
  });

  it("enforces duplicate collection names, reconciles bulk bookIds, and preserves books on collection delete", async () => {
    const col = await createCollection({
      name: "Night Reads",
      color: "#263B59"
    });
    await expect(
      createCollection({ name: "night reads" })
    ).rejects.toBeInstanceOf(DuplicateCollectionNameError);

    const addedBook = await createBook({
      title: "Convenience Store Woman",
      authors: ["Sayaka Murata"],
      synopsis: "Keiko works at a Tokyo convenience store.",
      categories: ["Fiction", "Japanese Literature"],
      status: "finished",
      format: "physical",
      isFavorite: true,
      progressMode: "pages",
      currentPage: 163,
      percentComplete: 100,
      source: "manual",
      collectionIds: [col.id]
    });
    expect(addedBook.genre).toBe("Japanese and Asian Lit");
    expect(addedBook.collectionIds).toEqual([col.id]);

    const updated = await updateCollection(col.id, {
      name: "Quiet Tokyo Nights",
      bookIds: [addedBook.id, "book-before-the-coffee-gets-cold"]
    });
    expect(updated?.collection.name).toBe("Quiet Tokyo Nights");
    expect(updated?.updatedBookIds.sort()).toEqual(
      [addedBook.id, "book-before-the-coffee-gets-cold"].sort()
    );

    const deleted = await deleteCollection(col.id);
    expect(deleted).toBe(true);

    const after = await getLibrarySnapshot();
    expect(after.collections.find((c) => c.id === col.id)).toBeUndefined();
    const stillHere = after.books.find((b) => b.id === addedBook.id);
    expect(stillHere).toBeDefined();
    expect(stillHere?.collectionIds).toEqual([]);
  });

  it("imports CSV shelves as idempotent Collections and restores both v1 and v2 backups cleanly", async () => {
    const imported = await importCsvBooks([
      {
        title: "Kitchen",
        authors: ["Banana Yoshimoto"],
        status: "finished",
        format: "physical",
        shelfNames: ["Cozy Tokyo", "Comfort Reads"],
        sourcePlatform: "goodreads"
      },
      {
        title: "Sweet Bean Paste",
        authors: ["Durian Sukegawa"],
        status: "want_to_read",
        format: "kindle",
        shelfNames: ["cozy tokyo"],
        sourcePlatform: "storygraph"
      }
    ]);
    expect(imported.importedBooks).toHaveLength(2);
    expect(imported.createdCollections.map((c) => c.name)).toEqual([
      "Cozy Tokyo",
      "Comfort Reads"
    ]);

    // Restore a legacy v1 backup (no collections, no genre)
    const v1Payload: LibraryBackupPayload = {
      version: 1,
      exportedAt: "2026-11-28T00:00:00.000Z",
      books: [
        makeBook({
          id: "book-v1-legacy",
          title: "Dune",
          authors: ["Frank Herbert"],
          categories: ["Science Fiction"],
          genre: undefined,
          collectionIds: undefined
        })
      ],
      journalPages: [],
      readingSessions: [],
      settings: {
        id: "mila",
        yearlyGoal: 24,
        birthdayLetterSeen: true,
        theme: "paper",
        updatedAt: "2026-11-28T00:00:00.000Z"
      }
    };
    const v1Res = await restoreLibraryBackup(v1Payload);
    expect(v1Res.restoredBooks).toBe(1);
    const snapAfterV1 = await getLibrarySnapshot();
    expect(
      snapAfterV1.books.find((b) => b.id === "book-v1-legacy")?.genre
    ).toBe("Sci-Fi");

    // Restore a v2 backup with one overlapping collection name ("Cozy Tokyo") and one brand-new collection ("Speculative")
    const v2Payload: LibraryBackupPayload = {
      version: 2,
      exportedAt: "2026-11-28T00:00:00.000Z",
      collections: [
        {
          id: "backup-col-tokyo",
          name: "Cozy Tokyo",
          color: "#B85D3B",
          createdAt: "2026-11-28T00:00:00.000Z",
          updatedAt: "2026-11-28T00:00:00.000Z"
        },
        {
          id: "backup-col-spec",
          name: "Speculative",
          color: "#553852",
          createdAt: "2026-11-28T00:00:00.000Z",
          updatedAt: "2026-11-28T00:00:00.000Z"
        }
      ],
      books: [
        makeBook({
          id: "book-v1-legacy",
          title: "Dune",
          authors: ["Frank Herbert"],
          categories: ["Science Fiction"],
          genre: "Sci-Fi",
          collectionIds: ["backup-col-spec"]
        }),
        makeBook({
          id: "book-v2-new",
          title: "The Left Hand of Darkness",
          authors: ["Ursula K. Le Guin"],
          categories: ["Science Fiction"],
          genre: "Sci-Fi",
          collectionIds: ["backup-col-tokyo", "backup-col-spec"]
        })
      ],
      journalPages: [],
      readingSessions: [],
      settings: {
        id: "mila",
        yearlyGoal: 24,
        birthdayLetterSeen: true,
        theme: "paper",
        updatedAt: "2026-11-28T00:00:00.000Z"
      }
    };
    const v2Res = await restoreLibraryBackup(v2Payload);
    expect(v2Res.restoredCollections).toBe(1); // Only Speculative created; Cozy Tokyo merged!
    expect(v2Res.restoredBooks).toBe(1); // Only Left Hand created; Dune deduplicated + membership unioned!

    const snapAfterV2 = await getLibrarySnapshot();
    const cozyCols = snapAfterV2.collections.filter(
      (c) => c.name.toLowerCase() === "cozy tokyo"
    );
    expect(cozyCols).toHaveLength(1);
    const dune = snapAfterV2.books.find((b) => b.id === "book-v1-legacy")!;
    expect(dune.collectionIds).toContain("backup-col-spec");
    const leGuin = snapAfterV2.books.find((b) => b.id === "book-v2-new")!;
    expect(leGuin.collectionIds).toContain(cozyCols[0].id);
    expect(leGuin.collectionIds).toContain("backup-col-spec");
  });
});
