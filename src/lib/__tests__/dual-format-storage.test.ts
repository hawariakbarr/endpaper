import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deleteEbookFile,
  readEbookFile,
  saveEbookFile
} from "@/lib/ebook-storage";
import { openLibraryDb } from "@/lib/sqlite-store";
import {
  createBook,
  getLibrarySnapshot,
  restoreLibraryBackup,
  updateBook
} from "@/lib/storage";

const SAMPLE_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
const SAMPLE_EPUB = Buffer.from("PK\x03\x04minimal-epub-payload-bytes");

describe("Dual-format ebook storage and Source PDF persistence", () => {
  let prevCwd: string;
  let tmpDir: string;

  beforeEach(async () => {
    prevCwd = process.cwd();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "endpaper-dual-"));
    process.chdir(tmpDir);
  });

  afterEach(async () => {
    process.chdir(prevCwd);
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("preserves Source PDF when saving converted EPUB with preserveOtherFormat: true", async () => {
    const bookId = "book-dual-1";
    await saveEbookFile(bookId, "pdf", SAMPLE_PDF);
    await saveEbookFile(bookId, "epub", SAMPLE_EPUB, {
      preserveOtherFormat: true
    });

    const epub = await readEbookFile(bookId, "epub");
    const pdf = await readEbookFile(bookId, "pdf");
    expect(epub?.buffer.equals(SAMPLE_EPUB)).toBe(true);
    expect(pdf?.buffer.equals(SAMPLE_PDF)).toBe(true);

    // Replacing without preserveOtherFormat deletes the opposite file
    await saveEbookFile(bookId, "pdf", SAMPLE_PDF);
    expect(await readEbookFile(bookId, "epub")).toBeNull();
    expect(await readEbookFile(bookId, "pdf")).not.toBeNull();

    await deleteEbookFile(bookId);
    expect(await readEbookFile(bookId, "pdf")).toBeNull();
  });

  it("persists Source PDF metadata and per-format bookmark in SQLite and clears on backup restore", async () => {
    const created = await createBook({
      title: "Converted Book",
      authors: ["Mila"],
      synopsis: "Dual format test",
      categories: [],
      source: "manual",
      format: "kindle",
      status: "reading",
      progressMode: "pages",
      isFavorite: false,
      currentPage: 0,
      percentComplete: 0
    });

    const updated = await updateBook(created.id, {
      ebookFormat: "epub",
      ebookFileName: "Converted Book.epub",
      ebookSizeBytes: SAMPLE_EPUB.length,
      ebookBookmark: "epubcfi(/6/4!/4/2)",
      ebookSourceLabel: "LibGen · Converted from PDF",
      sourcePdfFileName: "Converted Book.pdf",
      sourcePdfSizeBytes: SAMPLE_PDF.length,
      sourcePdfBookmark: "12"
    });

    expect(updated?.sourcePdfFileName).toBe("Converted Book.pdf");
    expect(updated?.sourcePdfSizeBytes).toBe(SAMPLE_PDF.length);
    expect(updated?.sourcePdfBookmark).toBe("12");

    const snap = await getLibrarySnapshot();
    const reloaded = snap.books.find((b) => b.id === created.id);
    expect(reloaded?.ebookFormat).toBe("epub");
    expect(reloaded?.ebookBookmark).toBe("epubcfi(/6/4!/4/2)");
    expect(reloaded?.sourcePdfFileName).toBe("Converted Book.pdf");
    expect(reloaded?.sourcePdfSizeBytes).toBe(SAMPLE_PDF.length);
    expect(reloaded?.sourcePdfBookmark).toBe("12");

    // Verify ebook_conversion_jobs table exists and survives book saves (no accidental CASCADE wipe)
    const db = openLibraryDb();
    try {
      const owner = db
        .prepare("SELECT id FROM users LIMIT 1")
        .get() as { id: string };
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO ebook_conversion_jobs
          (id, book_id, user_id, mode, status, progress_current, progress_total, message, created_at, updated_at)
         VALUES (?, ?, ?, 'auto', 'processing', 1, 10, 'Running', ?, ?)`
      ).run("conv-1", created.id, owner.id, now, now);
    } finally {
      db.close();
    }

    // Triggering updateBook runs writeStoreToSqlite (which rewrites books rows)
    await updateBook(created.id, { currentPage: 5 });

    const db2 = openLibraryDb();
    try {
      const jobRow = db2
        .prepare("SELECT id, status FROM ebook_conversion_jobs WHERE id = ?")
        .get("conv-1") as { id: string; status: string } | undefined;
      expect(jobRow).toEqual({ id: "conv-1", status: "processing" });
    } finally {
      db2.close();
    }

    // Backup restore clears dangling Source PDF metadata on newly restored books
    const restoreRes = await restoreLibraryBackup({
      version: 2,
      exportedAt: new Date().toISOString(),
      books: [
        {
          ...reloaded!,
          id: "restored-dual-book",
          title: "Restored Dual Book"
        }
      ],
      journalPages: [],
      readingSessions: [],
      settings: snap.settings
    });
    expect(restoreRes.restoredBooks).toBeGreaterThanOrEqual(1);
    const snapAfter = await getLibrarySnapshot();
    const restored = snapAfter.books.find((b) => b.title === "Restored Dual Book");
    expect(restored?.ebookFormat).toBeUndefined();
    expect(restored?.sourcePdfFileName).toBeUndefined();
    expect(restored?.sourcePdfSizeBytes).toBeUndefined();
    expect(restored?.sourcePdfBookmark).toBeUndefined();
  });
});
