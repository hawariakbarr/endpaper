import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Book } from "@/types/library";

function makeBook(
  id: string,
  overrides: Partial<Book> = {}
): Book {
  return {
    id,
    title: `Book ${id}`,
    authors: ["Author"],
    synopsis: "",
    categories: [],
    collectionIds: [],
    spineColor: "#2E5A44",
    spineTextColor: "#F4F2ED",
    status: "want_to_read",
    format: "physical",
    isFavorite: false,
    isPersonalJournal: false,
    progressMode: "pages",
    currentPage: 0,
    percentComplete: 0,
    source: "manual",
    createdAt: "2026-11-30T00:00:00.000Z",
    updatedAt: "2026-11-30T00:00:00.000Z",
    ...overrides
  };
}

const booksFixture: Book[] = [
  makeBook("milas-journal", { title: "Mila's Journal", isPersonalJournal: true }),
  makeBook("b-1", { pageCount: 250 }),
  makeBook("b-2", { collectionIds: ["col-1"] })
];

const updateBookMock = vi.fn(async (id: string, patch: Partial<Book>) => {
  const found = booksFixture.find((b) => b.id === id);
  return found ? { ...found, ...patch } : null;
});
const deleteBookMock = vi.fn(async (id: string) => id !== "milas-journal");
const deleteEbookFileMock = vi.fn(async () => {});

vi.mock("@/lib/auth", () => ({
  requireSessionUser: vi.fn(async () => ({
    user: {
      id: "user-owner-mila",
      email: "mila@endpaper.local",
      username: "mila",
      displayName: "Mila",
      isOwner: true,
      hasPassword: true,
      googleConnected: false
    }
  }))
}));

vi.mock("@/lib/ebook-storage", () => ({
  deleteEbookFile: () => deleteEbookFileMock()
}));

vi.mock("@/lib/storage", () => ({
  getLibrarySnapshot: vi.fn(async () => ({
    books: booksFixture,
    collections: [
      {
        id: "col-1",
        name: "Favorites Shelf",
        createdAt: "2026-11-30T00:00:00.000Z",
        updatedAt: "2026-11-30T00:00:00.000Z"
      }
    ],
    journalPages: [],
    readingSessions: [],
    settings: {
      id: "default",
      yearlyGoal: 24,
      birthdayLetterSeen: true,
      theme: "paper",
      updatedAt: "2026-11-30T00:00:00.000Z"
    },
    storageMode: "local",
    aiConfigured: false
  })),
  updateBook: (id: string, patch: Partial<Book>) => updateBookMock(id, patch),
  deleteBook: (id: string) => deleteBookMock(id)
}));

import { POST } from "@/app/api/books/bulk/route";

function makeReq(body: unknown) {
  return new Request("http://localhost/api/books/bulk", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

describe("POST /api/books/bulk", () => {
  beforeEach(() => {
    updateBookMock.mockClear();
    deleteBookMock.mockClear();
    deleteEbookFileMock.mockClear();
  });

  it("protects Mila's Journal during bulk delete while deleting regular books", async () => {
    const res = await POST(
      makeReq({
        bookIds: ["milas-journal", "b-1", "b-2"],
        action: { kind: "delete" }
      })
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.deletedIds).toEqual(["b-1", "b-2"]);
    expect(data.skippedProtected).toBe(1);
    expect(deleteBookMock).toHaveBeenCalledTimes(2);
    expect(deleteEbookFileMock).toHaveBeenCalledTimes(2);
  });

  it("updates status across regular books, sets 100% on finished, and skips Personal Journal", async () => {
    const res = await POST(
      makeReq({
        bookIds: ["milas-journal", "b-1"],
        action: { kind: "set_status", status: "finished" }
      })
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.skippedProtected).toBe(1);
    expect(data.updatedBooks).toHaveLength(1);
    expect(updateBookMock).toHaveBeenCalledWith(
      "b-1",
      expect.objectContaining({
        status: "finished",
        percentComplete: 100,
        currentPage: 250
      })
    );
  });

  it("adds collection to selected books without duplicating existing membership", async () => {
    const res = await POST(
      makeReq({
        bookIds: ["b-1", "b-2"],
        action: { kind: "add_collection", collectionId: "col-1" }
      })
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.updatedBooks).toHaveLength(2);
    // b-2 already had col-1, so only b-1 required an updateBook write
    expect(updateBookMock).toHaveBeenCalledTimes(1);
    expect(updateBookMock).toHaveBeenCalledWith("b-1", {
      collectionIds: ["col-1"]
    });
  });
});
