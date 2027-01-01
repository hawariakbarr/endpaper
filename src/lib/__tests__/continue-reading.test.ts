import { describe, expect, it } from "vitest";
import type { Book, ReadingSession } from "@/types/library";
import {
  formatContinueReadingProgress,
  selectContinueReadingBook
} from "@/lib/continue-reading";

function makeBook(
  overrides: Partial<Book> & { id: string; title: string }
): Book {
  return {
    authors: ["Author"],
    synopsis: "",
    categories: [],
    status: "reading",
    format: "physical",
    progressMode: "pages",
    currentPage: 0,
    percentComplete: 0,
    isFavorite: false,
    isPersonalJournal: false,
    spineColor: "#263B59",
    spineTextColor: "#F4F2ED",
    source: "manual",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides
  };
}

describe("selectContinueReadingBook & formatContinueReadingProgress", () => {
  it("returns null when no standard reading books exist", () => {
    const books: Book[] = [
      makeBook({ id: "j", title: "Journal", isPersonalJournal: true }),
      makeBook({ id: "bd", title: "For Mila", isBirthdayEdition: true }),
      makeBook({ id: "done", title: "Finished Book", status: "finished" })
    ];
    expect(selectContinueReadingBook(books, [])).toBeNull();
  });

  it("prefers the reading book with the most recent reading session", () => {
    const b1 = makeBook({
      id: "b1",
      title: "Older Session",
      updatedAt: "2026-06-05T10:00:00Z",
      currentPage: 100
    });
    const b2 = makeBook({
      id: "b2",
      title: "Latest Session",
      updatedAt: "2026-06-01T10:00:00Z",
      currentPage: 20
    });
    const sessions: ReadingSession[] = [
      {
        id: "s1",
        bookId: "b1",
        sessionDate: "2026-06-02",
        pagesDelta: 15,
        percentDelta: 0,
        durationSeconds: 900,
        createdAt: "2026-06-02T09:00:00Z"
      },
      {
        id: "s2",
        bookId: "b2",
        sessionDate: "2026-06-04",
        pagesDelta: 10,
        percentDelta: 0,
        durationSeconds: 600,
        createdAt: "2026-06-04T20:00:00Z"
      }
    ];
    expect(selectContinueReadingBook([b1, b2], sessions)?.id).toBe("b2");
  });

  it("falls back to most recently updated reading book with progress/ebook when no sessions exist", () => {
    const idle = makeBook({
      id: "idle",
      title: "Fresh Reading",
      updatedAt: "2026-06-10T10:00:00Z"
    });
    const active = makeBook({
      id: "active",
      title: "Active Ebook",
      ebookFormat: "epub",
      currentPage: 45,
      pageCount: 200,
      updatedAt: "2026-06-08T10:00:00Z"
    });
    expect(selectContinueReadingBook([idle, active], [])?.id).toBe("active");
    expect(formatContinueReadingProgress(active)).toBe("23%");
    expect(
      formatContinueReadingProgress({
        progressMode: "percent",
        percentComplete: 64,
        currentPage: 0
      })
    ).toBe("64%");
    expect(
      formatContinueReadingProgress({
        progressMode: "pages",
        percentComplete: 0,
        currentPage: 0,
        ebookFormat: "pdf"
      })
    ).toBe("PDF");
  });
});
