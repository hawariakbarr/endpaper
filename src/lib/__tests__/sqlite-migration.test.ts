import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ensureMigratedFromJsonOrSeed,
  openLibraryDb,
  type LocalStoreData
} from "@/lib/sqlite-store";

function makeSampleStore(overrides?: Partial<LocalStoreData>): LocalStoreData {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    books: [
      {
        id: "book-1",
        title: "The Left Hand of Darkness",
        authors: ["Ursula K. Le Guin"],
        synopsis: "A classic sci-fi novel.",
        categories: ["Sci-Fi"],
        spineColor: "#2E5A44",
        spineTextColor: "#FFFFFF",
        status: "reading",
        format: "physical",
        isFavorite: true,
        isPersonalJournal: false,
        progressMode: "pages",
        currentPage: 42,
        percentComplete: 15,
        source: "manual",
        createdAt: now,
        updatedAt: now
      }
    ],
    collections: [
      {
        id: "col-1",
        name: "Sci-Fi Classics",
        color: "#2E5A44",
        createdAt: now,
        updatedAt: now
      }
    ],
    journalPages: [
      {
        id: "page-1",
        bookId: "book-1",
        pageNumber: 1,
        entryDate: "2026-01-02",
        title: "First Impressions",
        paperStyle: "ruled",
        bodyText: "Atmospheric opening.",
        inkStrokes: [],
        spatialNotes: [],
        quotes: [],
        createdAt: now,
        updatedAt: now
      }
    ],
    readingSessions: [
      {
        id: "sess-1",
        bookId: "book-1",
        sessionDate: "2026-01-02",
        pagesDelta: 42,
        percentDelta: 15,
        durationSeconds: 1800,
        createdAt: now
      }
    ],
    readerAnnotations: [
      {
        id: "ann-1",
        bookId: "book-1",
        format: "epub",
        color: "amber",
        style: "highlight",
        text: "Light is the left hand of darkness",
        createdAt: now,
        updatedAt: now
      }
    ],
    settings: {
      id: "mila",
      yearlyGoal: 24,
      birthdayLetterSeen: false,
      birthdayBookSeeded: true,
      theme: "paper",
      updatedAt: now
    },
    ...overrides
  };
}

describe("sqlite-store schema & migration", () => {
  let originalCwd: string;
  let tempDir: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-tracker-sqlite-"));
    process.chdir(tempDir);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("creates normalized tables with WAL mode, foreign keys, and busy_timeout", () => {
    const db = openLibraryDb();
    try {
      const tables = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
        )
        .all() as { name: string }[];
      const tableNames = tables.map((t) => t.name);

      expect(tableNames).toEqual(
        expect.arrayContaining([
          "books",
          "collections",
          "journal_pages",
          "reading_sessions",
          "reader_annotations",
          "settings"
        ])
      );

      const journalMode = db.prepare("PRAGMA journal_mode").get() as {
        journal_mode: string;
      };
      expect(journalMode.journal_mode.toLowerCase()).toBe("wal");

      const fk = db.prepare("PRAGMA foreign_keys").get() as {
        foreign_keys: number;
      };
      expect(fk.foreign_keys).toBe(1);

      const busy = db.prepare("PRAGMA busy_timeout").get() as {
        timeout: number;
      };
      expect(busy.timeout).toBe(5000);
    } finally {
      db.close();
    }
  });

  it("migrates .data/library.json into .data/library.db and renames to .data/library.json.bak", () => {
    const dataDir = path.join(tempDir, ".data");
    fs.mkdirSync(dataDir, { recursive: true });
    const jsonPath = path.join(dataDir, "library.json");
    const bakPath = path.join(dataDir, "library.json.bak");
    const sample = makeSampleStore();
    fs.writeFileSync(jsonPath, JSON.stringify(sample), "utf8");

    const seedFn = vi.fn(() => makeSampleStore({ books: [] }));
    const db = ensureMigratedFromJsonOrSeed(seedFn);
    try {
      expect(seedFn).not.toHaveBeenCalled();
      expect(fs.existsSync(jsonPath)).toBe(false);
      expect(fs.existsSync(bakPath)).toBe(true);

      const bookCount = (
        db.prepare("SELECT COUNT(*) AS c FROM books").get() as { c: number }
      ).c;
      const colCount = (
        db.prepare("SELECT COUNT(*) AS c FROM collections").get() as {
          c: number;
        }
      ).c;
      const pageCount = (
        db.prepare("SELECT COUNT(*) AS c FROM journal_pages").get() as {
          c: number;
        }
      ).c;
      const sessCount = (
        db.prepare("SELECT COUNT(*) AS c FROM reading_sessions").get() as {
          c: number;
        }
      ).c;
      const annCount = (
        db.prepare("SELECT COUNT(*) AS c FROM reader_annotations").get() as {
          c: number;
        }
      ).c;

      expect(bookCount).toBe(1);
      expect(colCount).toBe(1);
      expect(pageCount).toBe(1);
      expect(sessCount).toBe(1);
      expect(annCount).toBe(1);

      // Verify ON DELETE CASCADE
      db.prepare("DELETE FROM books WHERE id = ?").run("book-1");
      expect(
        (
          db.prepare("SELECT COUNT(*) AS c FROM journal_pages").get() as {
            c: number;
          }
        ).c
      ).toBe(0);
      expect(
        (
          db.prepare("SELECT COUNT(*) AS c FROM reading_sessions").get() as {
            c: number;
          }
        ).c
      ).toBe(0);
      expect(
        (
          db.prepare("SELECT COUNT(*) AS c FROM reader_annotations").get() as {
            c: number;
          }
        ).c
      ).toBe(0);
    } finally {
      db.close();
    }
  });

  it("seeds initial data when neither .data/library.json nor .data/library.db exists, and is idempotent on second open", () => {
    const seedFn = vi.fn(() => makeSampleStore());
    const db1 = ensureMigratedFromJsonOrSeed(seedFn);
    try {
      expect(seedFn).toHaveBeenCalledTimes(1);
      const bookCount1 = (
        db1.prepare("SELECT COUNT(*) AS c FROM books").get() as { c: number }
      ).c;
      expect(bookCount1).toBe(1);
    } finally {
      db1.close();
    }

    const seedFn2 = vi.fn(() => makeSampleStore());
    const db2 = ensureMigratedFromJsonOrSeed(seedFn2);
    try {
      expect(seedFn2).not.toHaveBeenCalled();
      const bookCount2 = (
        db2.prepare("SELECT COUNT(*) AS c FROM books").get() as { c: number }
      ).c;
      expect(bookCount2).toBe(1);
    } finally {
      db2.close();
    }
  });
});
