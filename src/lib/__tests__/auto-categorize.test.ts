import { describe, expect, it } from "vitest";
import type { Book, Collection } from "@/types/library";
import {
  buildDeterministicCategorizationPlan,
  parseAiCategorizationPayload
} from "@/lib/auto-categorize";
import {
  computeCategoryCounts,
  filterBooksForShelfView,
  formatShelfScopeLabel,
  getBookDecade,
  getBookLengthBucket
} from "@/lib/categorization";

function makeBook(overrides: Partial<Book> & { id: string; title: string }): Book {
  return {
    authors: ["Test Author"],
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

describe("Shelf auto-categorization facets & AI/rules planner", () => {
  const books: Book[] = [
    makeBook({
      id: "journal",
      title: "Personal Journal",
      authors: ["Mila"],
      isPersonalJournal: true
    }),
    makeBook({
      id: "b1",
      title: "Norwegian Wood",
      authors: ["Haruki Murakami"],
      genre: "Other",
      language: "ja",
      publishedYear: 1987,
      pageCount: 296,
      format: "physical",
      ebookFormat: "epub"
    }),
    makeBook({
      id: "b2",
      title: "Kafka on the Shore",
      authors: ["Haruki Murakami"],
      genre: "Japanese and Asian Lit",
      language: "ja",
      publishedYear: 2002,
      pageCount: 480,
      format: "kindle"
    }),
    makeBook({
      id: "b3",
      title: "Dune",
      authors: ["Frank Herbert"],
      genre: "Other",
      synopsis: "A sweeping science fiction desert saga.",
      language: "en",
      publishedYear: 1965,
      pageCount: 688,
      format: "both"
    }),
    makeBook({
      id: "b4",
      title: "Small Poems",
      authors: ["Clara Lin"],
      genre: "Poetry",
      language: "en",
      publishedYear: 2023,
      pageCount: 112,
      format: "physical"
    })
  ];

  const collections: Collection[] = [];

  it("computes author, format, language, decade, and length facets while excluding Personal Journal", () => {
    const facets = computeCategoryCounts(books, collections);
    expect(facets.authorCounts[0]).toEqual({
      author: "Haruki Murakami",
      count: 2
    });
    expect(facets.formatCounts).toEqual([
      { format: "ebook", label: "Attached Ebook", count: 1 },
      { format: "physical", label: "Physical", count: 3 },
      { format: "kindle", label: "Kindle", count: 2 }
    ]);
    expect(facets.languageCounts.map((l) => l.language)).toEqual(["en", "ja"]);
    expect(facets.decadeCounts.map((d) => d.decade)).toEqual([
      "2020s",
      "2000s",
      "1980s",
      "1960s"
    ]);
    expect(facets.lengthCounts.map((l) => l.length)).toEqual([
      "short",
      "medium",
      "long"
    ]);
    expect(getBookDecade(1932)).toBe("Classic (<1950)");
    expect(getBookLengthBucket(180)).toBe("short");
    expect(getBookLengthBucket(300)).toBe("medium");
    expect(getBookLengthBucket(500)).toBe("long");
  });

  it("filters Shelf View by author, format, language, decade, and length", () => {
    expect(
      filterBooksForShelfView(books, { kind: "author", author: "Haruki Murakami" }, "all").books.map((b) => b.id)
    ).toEqual(["b1", "b2"]);
    expect(
      filterBooksForShelfView(books, { kind: "format", format: "ebook" }, "all").books.map((b) => b.id)
    ).toEqual(["b1"]);
    expect(
      filterBooksForShelfView(books, { kind: "language", language: "ja" }, "all").books.map((b) => b.id)
    ).toEqual(["b1", "b2"]);
    expect(
      filterBooksForShelfView(books, { kind: "decade", decade: "1960s" }, "all").books.map((b) => b.id)
    ).toEqual(["b3"]);
    expect(
      filterBooksForShelfView(books, { kind: "length", length: "short" }, "all").books.map((b) => b.id)
    ).toEqual(["b4"]);
    expect(formatShelfScopeLabel({ kind: "decade", decade: "1980s" }, [])).toBe("1980s");
  });

  it("builds deterministic genre updates (including synopsis cues) and multi-book author collections", () => {
    const plan = buildDeterministicCategorizationPlan(books, collections);
    expect(plan.genreUpdates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          bookId: "b1",
          suggestedGenre: "Japanese and Asian Lit",
          source: "rules"
        }),
        expect.objectContaining({
          bookId: "b3",
          suggestedGenre: "Sci-Fi",
          source: "rules"
        })
      ])
    );
    expect(plan.collectionSuggestions).toEqual([
      expect.objectContaining({
        name: "Haruki Murakami",
        bookIds: ["b1", "b2"],
        source: "rules"
      })
    ]);
  });

  it("validates AI JSON payloads strictly against BOOK_GENRES and existing book IDs", () => {
    const parsed = parseAiCategorizationPayload(
      JSON.stringify({
        genres: [
          { bookId: "b3", genre: "Sci-Fi", reason: "Classic desert sci-fi" },
          { bookId: "b1", genre: "Not A Real Genre", reason: "Invalid" },
          { bookId: "unknown-id", genre: "Fantasy", reason: "Ghost" }
        ],
        collections: [
          {
            name: "Japanese Fiction",
            reason: "Two Murakami novels",
            bookIds: ["b1", "b2", "ghost"]
          },
          {
            name: "Too Small",
            reason: "Only one book",
            bookIds: ["b4"]
          }
        ]
      }),
      books.filter((b) => !b.isPersonalJournal),
      collections
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.genreUpdates).toHaveLength(1);
    expect(parsed!.genreUpdates[0].bookId).toBe("b3");
    expect(parsed!.collectionSuggestions).toHaveLength(1);
    expect(parsed!.collectionSuggestions[0]).toMatchObject({
      name: "Japanese Fiction",
      bookIds: ["b1", "b2"],
      source: "ai"
    });
  });
});
