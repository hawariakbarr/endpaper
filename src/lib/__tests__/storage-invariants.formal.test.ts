import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BIRTHDAY_EDITION_BOOK_ID } from "@/config/birthday";

/**
 * Bounded exhaustive & randomized concurrency verification for src/lib/storage.ts.
 *
 * Verifies four invariants against the real local-store implementation:
 * 1. Mutual exclusion (no lost updates under concurrent Promise.all mutations).
 * 2. Idempotent Birthday Edition backfill & permanent delete once seeded.
 * 3. Personal Journal immutability (deleteBook never removes isPersonalJournal).
 * 4. Referential integrity (deleting a book leaves zero orphan annotations/sessions/pages).
 */

let tempDir: string;
let prevCwd: string;

async function loadStorage() {
  return await import("@/lib/storage");
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  const result: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const perm of permutations(rest)) {
      result.push([items[i], ...perm]);
    }
  }
  return result;
}

describe("Formal Invariants: src/lib/storage.ts", () => {
  beforeEach(async () => {
    prevCwd = process.cwd();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "endpaper-formal-"));
    process.chdir(tempDir);
  });

  afterEach(async () => {
    process.chdir(prevCwd);
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it("satisfies all invariants across all 3-op permutations (exhaustive)", async () => {
    const storage = await loadStorage();
    const ops = ["snapshot", "create", "deleteBirthday"] as const;
    const allPerms = permutations([...ops]);

    for (const perm of allPerms) {
      // Fresh .data per permutation
      await fs.rm(path.join(tempDir, ".data"), { recursive: true, force: true });

      let createdId: string | null = null;
      let birthdayDeletedAfterSeed = false;

      for (const op of perm) {
        if (op === "snapshot") {
          const snap = await storage.getLibrarySnapshot();
          expect(snap.settings.birthdayBookSeeded).toBe(true);
          if (birthdayDeletedAfterSeed) {
            expect(
              snap.books.some((b) => b.id === BIRTHDAY_EDITION_BOOK_ID)
            ).toBe(false);
          }
        } else if (op === "create") {
          const book = await storage.createBook({
            title: "Test Book",
            authors: ["Author"],
            synopsis: "",
            categories: [],
            format: "physical",
            status: "reading",
            isFavorite: false,
            progressMode: "percent",
            currentPage: 0,
            percentComplete: 0,
            source: "manual"
          });
          createdId = book.id;
        } else if (op === "deleteBirthday") {
          const snapBefore = await storage.getLibrarySnapshot();
          if (snapBefore.settings.birthdayBookSeeded) {
            const deleted = await storage.deleteBook(BIRTHDAY_EDITION_BOOK_ID);
            if (deleted) birthdayDeletedAfterSeed = true;
          }
        }
      }

      const finalSnap = await storage.getLibrarySnapshot();
      // Journal must always exist
      expect(finalSnap.books.some((b) => b.isPersonalJournal)).toBe(true);
      // Created book must not be lost
      if (createdId) {
        expect(finalSnap.books.some((b) => b.id === createdId)).toBe(true);
      }
      // Deleted birthday edition must stay deleted
      if (birthdayDeletedAfterSeed) {
        expect(
          finalSnap.books.some((b) => b.id === BIRTHDAY_EDITION_BOOK_ID)
        ).toBe(false);
      }
    }
  });

  it("preserves no-lost-updates, journal immutability, and referential integrity under 40 concurrent batches", async () => {
    const storage = await loadStorage();
    const rand = mulberry32(20261201);

    for (let trial = 0; trial < 40; trial++) {
      await fs.rm(path.join(tempDir, ".data"), { recursive: true, force: true });
      await storage.getLibrarySnapshot();

      const expectedCreatedTitles = new Set<string>();
      const batch: Promise<unknown>[] = [];

      const batchSize = 5 + Math.floor(rand() * 4); // 5..8 concurrent ops
      for (let i = 0; i < batchSize; i++) {
        const roll = rand();
        if (roll < 0.45) {
          const title = `Concurrent-${trial}-${i}`;
          expectedCreatedTitles.add(title);
          batch.push(
            storage.createBook({
              title,
              authors: ["Mila"],
              synopsis: "",
              categories: [],
              format: "physical",
              status: "want_to_read",
              isFavorite: false,
              progressMode: "percent",
              currentPage: 0,
              percentComplete: 0,
              source: "manual"
            })
          );
        } else if (roll < 0.7) {
          batch.push(storage.getLibrarySnapshot());
        } else if (roll < 0.85) {
          batch.push(storage.deleteBook("milas-journal"));
        } else {
          batch.push(storage.deleteBook(BIRTHDAY_EDITION_BOOK_ID));
        }
      }

      await Promise.all(batch);
      const snap = await storage.getLibrarySnapshot();

      // 1. No lost updates: every concurrently created book is present
      for (const title of expectedCreatedTitles) {
        expect(snap.books.some((b) => b.title === title)).toBe(true);
      }

      // 2. Personal Journal immutability
      expect(snap.books.some((b) => b.id === "milas-journal")).toBe(true);

      // 3. Referential integrity: no orphan annotations/sessions/pages
      const bookIds = new Set(snap.books.map((b) => b.id));
      for (const a of snap.readerAnnotations) {
        expect(bookIds.has(a.bookId)).toBe(true);
      }
      for (const s of snap.readingSessions) {
        expect(bookIds.has(s.bookId)).toBe(true);
      }
      for (const p of snap.journalPages) {
        expect(bookIds.has(p.bookId)).toBe(true);
      }
    }
  }, 15_000);
});
