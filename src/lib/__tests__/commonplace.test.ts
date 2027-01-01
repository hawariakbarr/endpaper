import { describe, expect, it } from "vitest";
import type { Book, JournalPage, ReaderAnnotation } from "@/types/library";
import {
  collectCommonplaceEntries,
  formatLibraryCommonplaceMarkdown,
  pickDailyResurfaceEntries,
  recommendNextReadsDeterministic,
  searchCommonplaceEntries
} from "@/lib/commonplace";

function makeBook(
  overrides: Partial<Book> & { id: string; title: string }
): Book {
  return {
    authors: ["Author"],
    synopsis: "",
    categories: [],
    status: "finished",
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

describe("Commonplace Book, Markdown Export & Read-Next Recommender", () => {
  const books: Book[] = [
    makeBook({
      id: "b1",
      title: "The Quiet Archive",
      authors: ["Elena Vance"],
      genre: "Literary Fiction",
      isFavorite: true,
      rating: 5,
      pageCount: 380
    }),
    makeBook({
      id: "b2",
      title: "Notes from Tokyo",
      authors: ["Kenji Sato"],
      genre: "Japanese and Asian Lit",
      pageCount: 210
    }),
    makeBook({
      id: "w1",
      title: "Short Morning Essays",
      authors: ["Clara Lin"],
      genre: "Essays",
      status: "want_to_read",
      pageCount: 165,
      ebookFormat: "epub"
    }),
    makeBook({
      id: "w2",
      title: "The Great Cathedral",
      authors: ["Marcus Holt"],
      genre: "Literary Fiction",
      status: "want_to_read",
      pageCount: 540
    })
  ];

  const annotations: ReaderAnnotation[] = [
    {
      id: "a1",
      bookId: "b1",
      format: "epub",
      color: "amber",
      style: "highlight",
      text: "Silence is the margin where a book continues speaking.",
      location: "Ch. 2",
      notes: [
        {
          id: "n1",
          text: "Remember this for winter essays.",
          createdAt: "2026-05-01T00:00:00Z",
          updatedAt: "2026-05-01T00:00:00Z"
        }
      ],
      createdAt: "2026-05-01T10:00:00Z",
      updatedAt: "2026-05-01T10:00:00Z"
    }
  ];

  const pages: JournalPage[] = [
    {
      id: "p1",
      bookId: "b2",
      pageNumber: 1,
      entryDate: "2026-05-03",
      title: "Rainy afternoon notes",
      paperStyle: "ruled",
      bodyText:
        "Finished chapter four over hot tea. The quiet rhythm of Tokyo alleys felt deeply familiar.",
      inkStrokes: [],
      spatialNotes: [],
      quotes: [
        {
          id: "q1",
          text: "A small bookshop holds more weather than the sky.",
          location: "p. 88",
          source: "manual",
          createdAt: "2026-05-03T12:00:00Z"
        }
      ],
      createdAt: "2026-05-03T12:00:00Z",
      updatedAt: "2026-05-03T12:00:00Z"
    }
  ];

  it("collects, searches, and resurfaces diverse commonplace entries across books", () => {
    const entries = collectCommonplaceEntries(books, pages, annotations);
    expect(entries).toHaveLength(3);

    const resurfaced = pickDailyResurfaceEntries(entries, 2, "2027-01-02");
    expect(resurfaced).toHaveLength(2);
    expect(new Set(resurfaced.map((e) => e.bookId)).size).toBe(2);

    const duped = [
      entries[0],
      { ...entries[0], id: "ann:dup", bookId: "b-dup" },
      entries[1]
    ];
    const dedupedResurface = pickDailyResurfaceEntries(duped, 4, "2027-01-02");
    expect(dedupedResurface).toHaveLength(2);

    const hits = searchCommonplaceEntries(entries, "winter essays");
    expect(hits).toHaveLength(1);
    expect(hits[0].bookId).toBe("b1");
  });

  it("exports clean Obsidian-compatible Markdown with YAML frontmatter and notes", () => {
    const md = formatLibraryCommonplaceMarkdown(books, pages, annotations, {
      exportedAt: "2027-01-02"
    });
    expect(md).toContain('title: "Endpaper Commonplace Book"');
    expect(md).toContain('exported_at: "2027-01-02"');
    expect(md).toContain("## The Quiet Archive");
    expect(md).toContain("> Silence is the margin where a book continues speaking.");
    expect(md).toContain("- **Note:** Remember this for winter essays.");
    expect(md).toContain("## Notes from Tokyo");
    expect(md).toContain("> A small bookshop holds more weather than the sky.");
  });

  it("recommends next reads from Want to Read respecting mood and favorite genres", () => {
    const shortPick = recommendNextReadsDeterministic(books, {
      mood: "short_light"
    });
    expect(shortPick[0].bookId).toBe("w1");

    const deepPick = recommendNextReadsDeterministic(books, {
      mood: "deep_immersion"
    });
    expect(deepPick[0].bookId).toBe("w2");

    const favPick = recommendNextReadsDeterministic(books, {
      mood: "match_favorites"
    });
    expect(favPick[0].bookId).toBe("w2");
  });
});
