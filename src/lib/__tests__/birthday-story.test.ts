import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BIRTHDAY_EDITION_BOOK_ID,
  DEFAULT_BIRTHDAY_STORY_META
} from "@/config/birthday";
import {
  formatChapterLabel,
  mergeBirthdayStoryMeta,
  wrapLinesByWidth
} from "@/lib/birthday-story-canvas";

describe("birthday story pure helpers", () => {
  it("clamps framing values and preserves defaults cleanly", () => {
    const merged = mergeBirthdayStoryMeta({
      photoFocusX: 150,
      photoFocusY: -20,
      photoZoom: 5,
      chapterNumber: "28"
    });
    expect(merged.photoFocusX).toBe(100);
    expect(merged.photoFocusY).toBe(0);
    expect(merged.photoZoom).toBe(2.2);
    expect(merged.specDate).toBe(DEFAULT_BIRTHDAY_STORY_META.specDate);
    expect(formatChapterLabel(merged.chapterNumber)).toBe("CHAPTER 28");
    expect(formatChapterLabel("")).toBeNull();
    expect(formatChapterLabel("Vol. 28")).toBe("VOL. 28");
  });

  it("wraps long dedication quotes within maxWidth and maxLines", () => {
    const lines = wrapLinesByWidth(
      "Semoga di antara banyak cerita yang sedang kita jalani sekarang kamu tetap punya waktu untuk membaca ceritamu sendiri.",
      200,
      (s) => s.length * 10,
      8
    );
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.every((l) => l.length * 10 <= 210)).toBe(true);
  });
});

describe("Birthday Edition idempotent backfill and PATCH API", () => {
  let tmpDir: string | null = null;

  afterEach(() => {
    vi.doUnmock("@/lib/auth");
    vi.doUnmock("@/lib/storage");
    vi.resetModules();
    vi.restoreAllMocks();
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it("auto-backfills For Mila once on existing libraries and never re-creates after explicit delete", async () => {
    const now = "2026-11-30T00:00:00Z";
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "birthday-story-test-"));
    const dataDir = path.join(tmpDir, ".data");
    fs.mkdirSync(dataDir, { recursive: true });
    vi.spyOn(process, "cwd").mockReturnValue(tmpDir);

    const legacyContent = JSON.stringify({
      books: [
        {
          id: "milas-journal",
          title: "Mila's Journal",
          authors: ["Mila"],
          synopsis: "",
          categories: ["Personal Journal"],
          spineColor: "#1F3FB0",
          spineTextColor: "#F4F2ED",
          status: "reading",
          format: "physical",
          isFavorite: true,
          isPersonalJournal: true,
          progressMode: "pages",
          currentPage: 1,
          percentComplete: 1,
          source: "starter",
          createdAt: now,
          updatedAt: now
        }
      ],
      collections: [],
      journalPages: [],
      readingSessions: [],
      readerAnnotations: [],
      settings: {
        id: "mila",
        yearlyGoal: 24,
        birthdayLetterSeen: true,
        theme: "paper",
        updatedAt: now
      }
    });

    fs.writeFileSync(path.join(dataDir, "library.json"), legacyContent, "utf8");

    const storage = await import("@/lib/storage");
    const snap1 = await storage.getLibrarySnapshot();
    const bday = snap1.books.find((b) => b.id === BIRTHDAY_EDITION_BOOK_ID);
    expect(bday).toBeDefined();
    expect(bday?.isBirthdayEdition).toBe(true);
    expect(snap1.books[0].isPersonalJournal).toBe(true);
    expect(snap1.books[1].id).toBe(BIRTHDAY_EDITION_BOOK_ID);
    expect(snap1.settings.birthdayBookSeeded).toBe(true);

    // Updating birthdayStoryMeta persists cleanly
    const updated = await storage.updateBook(BIRTHDAY_EDITION_BOOK_ID, {
      title: "For Mila",
      spineColor: "#263B59",
      birthdayStoryMeta: {
        ...DEFAULT_BIRTHDAY_STORY_META,
        chapterNumber: "28",
        preferredTemplate: "dedication"
      }
    });
    expect(updated?.birthdayStoryMeta?.chapterNumber).toBe("28");
    expect(updated?.birthdayStoryMeta?.preferredTemplate).toBe("dedication");

    // Deleting the Birthday Edition succeeds and NEVER resurrects on subsequent loads
    const deleted = await storage.deleteBook(BIRTHDAY_EDITION_BOOK_ID);
    expect(deleted).toBe(true);
    const snap2 = await storage.getLibrarySnapshot();
    expect(
      snap2.books.some((b) => b.id === BIRTHDAY_EDITION_BOOK_ID)
    ).toBe(false);
  });

  it("validates birthdayStoryMeta in PATCH /api/books/[id]", async () => {
    const mockBook = {
      id: BIRTHDAY_EDITION_BOOK_ID,
      title: "For Mila",
      authors: ["A Story of You"],
      synopsis: "",
      categories: [],
      spineColor: "#B85D3B",
      spineTextColor: "#FAF8F3",
      status: "reading" as const,
      format: "physical" as const,
      isFavorite: true,
      isPersonalJournal: false,
      isBirthdayEdition: true,
      progressMode: "pages" as const,
      currentPage: 1,
      percentComplete: 100,
      source: "starter" as const,
      createdAt: "2026-11-30T00:00:00Z",
      updatedAt: "2026-11-30T00:00:00Z"
    };

    const updateBookMock = vi.fn().mockResolvedValue({
      ...mockBook,
      birthdayStoryMeta: {
        ...DEFAULT_BIRTHDAY_STORY_META,
        byline: "From Your Husband"
      }
    });

    vi.doMock("@/lib/auth", () => ({
      requireSessionUser: vi.fn().mockResolvedValue({
        user: {
          id: "user-owner-mila",
          email: "mila@endpaper.local",
          username: "mila",
          displayName: "Mila",
          isOwner: true,
          hasPassword: true,
          googleConnected: false
        }
      })
    }));
    vi.doMock("@/lib/storage", () => ({
      getLibrarySnapshot: vi.fn().mockResolvedValue({ books: [mockBook] }),
      updateBook: updateBookMock,
      deleteBook: vi.fn(),
      recordReadingSession: vi.fn()
    }));

    const { PATCH } = await import("@/app/api/books/[id]/route");
    const badRes = await PATCH(
      new Request(`http://localhost/api/books/${BIRTHDAY_EDITION_BOOK_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          birthdayStoryMeta: {
            ...DEFAULT_BIRTHDAY_STORY_META,
            photoZoom: 99
          }
        })
      }),
      { params: Promise.resolve({ id: BIRTHDAY_EDITION_BOOK_ID }) }
    );
    expect(badRes.status).toBe(400);

    const okRes = await PATCH(
      new Request(`http://localhost/api/books/${BIRTHDAY_EDITION_BOOK_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          birthdayStoryMeta: {
            ...DEFAULT_BIRTHDAY_STORY_META,
            byline: "From Your Husband"
          }
        })
      }),
      { params: Promise.resolve({ id: BIRTHDAY_EDITION_BOOK_ID }) }
    );
    expect(okRes.status).toBe(200);
    expect(updateBookMock).toHaveBeenCalledOnce();
  });
});
