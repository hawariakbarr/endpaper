import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Book } from "@/types/library";

const mockBook: Book = {
  id: "book-1",
  title: "Original Title",
  subtitle: "Original Subtitle",
  authors: ["Author One"],
  synopsis: "Original synopsis",
  publishedYear: 2020,
  pageCount: 300,
  isbn: "9780000000001",
  language: "en",
  categories: ["Fiction"],
  genre: "Literary Fiction",
  coverUrl: "/api/covers/old.jpg",
  spineColor: "#2E5A44",
  spineTextColor: "#F4F2ED",
  status: "reading",
  format: "physical",
  isFavorite: false,
  isPersonalJournal: false,
  progressMode: "pages",
  currentPage: 10,
  percentComplete: 3,
  source: "manual",
  createdAt: "2026-11-29T00:00:00.000Z",
  updatedAt: "2026-11-29T00:00:00.000Z"
};

const updateBookMock = vi.fn(async (_id: string, patch: Partial<Book>) => ({
  ...mockBook,
  ...patch
}));
const cacheCoverAssetMock = vi.fn(
  async (url: string | undefined, _id: string) =>
    url ? `/api/covers/cached.jpg` : undefined
);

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

vi.mock("@/lib/book-lookup", () => ({
  cacheCoverAsset: (url: string | undefined, id: string) =>
    cacheCoverAssetMock(url, id)
}));

vi.mock("@/lib/storage", () => ({
  getLibrarySnapshot: vi.fn(async () => ({
    books: [mockBook],
    collections: [],
    journalPages: [],
    readingSessions: [],
    settings: {
      id: "default",
      yearlyGoal: 24,
      birthdayLetterSeen: true,
      theme: "paper",
      updatedAt: "2026-11-29T00:00:00.000Z"
    },
    storageMode: "local",
    aiConfigured: false
  })),
  updateBook: (id: string, patch: Partial<Book>) => updateBookMock(id, patch),
  deleteBook: vi.fn(async () => true),
  recordReadingSession: vi.fn(async () => null)
}));

import { PATCH } from "@/app/api/books/[id]/route";

function makePatchReq(body: unknown) {
  return new Request("http://localhost/api/books/book-1", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

describe("PATCH /api/books/[id] metadata editing", () => {
  beforeEach(() => {
    updateBookMock.mockClear();
    cacheCoverAssetMock.mockClear();
  });

  it("updates full metadata including language and caches a new coverUrl", async () => {
    const res = await PATCH(
      makePatchReq({
        title: "Updated Title",
        subtitle: "Updated Sub",
        authors: ["Jane Austen", "Editor"],
        synopsis: "Fresh synopsis",
        publishedYear: 1813,
        pageCount: 432,
        isbn: "9780141439518",
        language: "German",
        categories: ["Classics", "Romance"],
        coverUrl: "https://example.com/new-cover.jpg"
      }),
      { params: Promise.resolve({ id: "book-1" }) }
    );
    expect(res.status).toBe(200);
    expect(cacheCoverAssetMock).toHaveBeenCalledWith(
      "https://example.com/new-cover.jpg",
      "book-1"
    );
    expect(updateBookMock).toHaveBeenCalledWith(
      "book-1",
      expect.objectContaining({
        title: "Updated Title",
        subtitle: "Updated Sub",
        authors: ["Jane Austen", "Editor"],
        synopsis: "Fresh synopsis",
        publishedYear: 1813,
        pageCount: 432,
        isbn: "9780141439518",
        language: "de",
        categories: ["Classics", "Romance"],
        coverUrl: "/api/covers/cached.jpg"
      })
    );
  });

  it("clears optional fields when passed as null without caching cover", async () => {
    const res = await PATCH(
      makePatchReq({
        subtitle: null,
        publishedYear: null,
        pageCount: null,
        isbn: null,
        language: null,
        coverUrl: null
      }),
      { params: Promise.resolve({ id: "book-1" }) }
    );
    expect(res.status).toBe(200);
    expect(cacheCoverAssetMock).not.toHaveBeenCalled();
    expect(updateBookMock).toHaveBeenCalledWith(
      "book-1",
      expect.objectContaining({
        subtitle: undefined,
        publishedYear: undefined,
        pageCount: undefined,
        isbn: undefined,
        language: undefined,
        coverUrl: undefined
      })
    );
  });

  it("rejects empty title or empty authors list with 400", async () => {
    const res = await PATCH(makePatchReq({ title: "", authors: [] }), {
      params: Promise.resolve({ id: "book-1" })
    });
    expect(res.status).toBe(400);
    expect(updateBookMock).not.toHaveBeenCalled();
  });
});
