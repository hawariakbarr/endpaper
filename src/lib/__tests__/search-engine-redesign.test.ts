import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAiFallbackCache } from "@/lib/ai";
import {
  cacheCoverAsset,
  resetBookSearchCaches,
  searchBooksHybrid,
  searchGoogleBooks,
  searchOpenLibrary
} from "@/lib/book-lookup";
import {
  searchCatalogIndex,
  upsertCatalogIndexItems
} from "@/lib/catalog-index";
import {
  attachEbookMatchesToCandidates,
  discoverLegalEbooks,
  promoteUnmatchedLegalMatches
} from "@/lib/ebook-discovery";
import { searchLibgen } from "@/lib/ebook-sources/libgen";
import {
  clearOpenCatalogCaches,
  searchInternetArchive,
  searchOpenStax,
  searchOpenTextbookLibrary,
  selectWikisourceLanguages
} from "@/lib/ebook-sources/open-catalogs";
import {
  filterAndRankLocalBooks,
  searchLocalLibrary
} from "@/lib/search/local-search";
import { normalizeIsbn13 } from "@/lib/search/text";
import { ensureCatalogIndexSchema } from "@/lib/sqlite-store";
import type { Book, BookSearchCandidate, EbookMatch, ReaderAnnotation } from "@/types/library";

describe("Search engine redesign regression suite (Phases 1-4)", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.AI_BASE_URL;
    delete process.env.AI_API_KEY;
    delete process.env.GOOGLE_BOOKS_API_KEY;
    delete process.env.WELIB_COOKIE;
    resetBookSearchCaches();
    resetAiFallbackCache();
    clearOpenCatalogCaches();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    resetBookSearchCaches();
    resetAiFallbackCache();
    clearOpenCatalogCaches();
    vi.restoreAllMocks();
  });

  it("preserves Unicode and punctuation cache/dedup identity (Japanese, Russian, C++ vs C)", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const s = String(input);
      if (s.includes("googleapis.com/books")) {
        const q = new URL(s).searchParams.get("q") || "";
        if (q === "村上春樹") {
          return new Response(
            JSON.stringify({
              items: [
                { id: "1", volumeInfo: { title: "海辺のカフカ", authors: ["村上春樹"] } },
                { id: "2", volumeInfo: { title: "ノルウェイの森", authors: ["村上春樹"] } }
              ]
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            items: [{ id: `id-${q}`, volumeInfo: { title: `Result for ${q}`, authors: ["Author"] } }]
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ docs: [], results: [], items: [], data: [] }), { status: 200 });
    }) as typeof fetch;

    const ja = await searchBooksHybrid("村上春樹", undefined, { totalBudgetMs: 1200 });
    const ru = await searchBooksHybrid("Война и мир", undefined, { totalBudgetMs: 1200 });
    const cpp = await searchBooksHybrid("C++", undefined, { totalBudgetMs: 1200 });
    const cLang = await searchBooksHybrid("C", undefined, { totalBudgetMs: 1200 });

    expect(ja.candidates.map((c) => c.title)).toEqual(["海辺のカフカ", "ノルウェイの森"]);
    expect(ru.cached).toBe(false);
    expect(ru.candidates[0]?.title).toBe("Result for Война и мир");
    expect(cpp.candidates[0]?.title).toBe("Result for C++");
    expect(cLang.cached).toBe(false);
    expect(cLang.candidates[0]?.title).toBe("Result for C");
  });

  it("folds diacritics, matches co-authors in any order, blocks wrong authors/anthologies/volumes", async () => {
    const candidates: BookSearchCandidate[] = [
      { id: "1", title: "Cien años de soledad", authors: ["Gabriel García Márquez"], synopsis: "", categories: [], source: "google_books" },
      { id: "2", title: "Love Story", authors: ["Gabriel García"], synopsis: "", categories: [], source: "google_books" },
      { id: "3", title: "Home", authors: ["Yan Li"], synopsis: "", categories: [], source: "open_library" },
      { id: "4", title: "Good Omens", authors: ["Neil Gaiman", "Terry Pratchett"], synopsis: "", categories: [], source: "open_library" },
      { id: "5", title: "Pride and Prejudice", authors: ["Jane Austen"], synopsis: "", categories: [], source: "open_library" },
      { id: "6", title: "Foundation", authors: ["Isaac Asimov"], synopsis: "", categories: [], source: "open_library" },
      { id: "7", title: "The Guide: Volume 1", authors: ["John Doe"], synopsis: "", categories: [], source: "google_books" },
      { id: "8", title: "Harry Potter (Book 1)", authors: ["J. K. Rowling"], synopsis: "", categories: [], source: "google_books" }
    ];

    const discovered: EbookMatch[] = [
      { format: "epub", source: "gutendex", label: "G1", downloadUrl: "https://e.org/1.epub", title: "Cien anos de soledad", authors: ["Gabriel Garcia Marquez"] },
      { format: "epub", source: "gutendex", label: "G2", downloadUrl: "https://e.org/2.epub", title: "Love Story", authors: ["Erich Segal"] },
      { format: "epub", source: "gutendex", label: "G3", downloadUrl: "https://e.org/3.epub", title: "Home", authors: ["William Shakespeare"] },
      { format: "epub", source: "standard_ebooks", label: "S1", downloadUrl: "https://e.org/4.epub", title: "Good Omens", authors: ["Terry Pratchett", "Neil Gaiman"] },
      { format: "epub", source: "gutendex", label: "G4", downloadUrl: "https://e.org/5.epub", title: "Pride and Prejudice: 3 Books in 1", authors: ["Jane Austen"] },
      { format: "epub", source: "wikisource", label: "W1", downloadUrl: "https://e.org/6.epub", title: "Foundation of Mathematics", authors: [] },
      { format: "epub", source: "gutendex", label: "G5", downloadUrl: "https://e.org/7.epub", title: "The Guide: Volume 2", authors: ["John Doe"] },
      { format: "epub", source: "gutendex", label: "G6", downloadUrl: "https://e.org/8.epub", title: "Harry Potter (Book 2)", authors: ["J. K. Rowling"] }
    ];

    const attached = attachEbookMatchesToCandidates(candidates, discovered);
    const byId = new Map(attached.map((c) => [c.id, c.ebookMatches ?? []]));

    expect(byId.get("1")).toHaveLength(1); // Cien años matched Cien anos
    expect(byId.get("2")).toHaveLength(0); // Gabriel García did not match Erich Segal
    expect(byId.get("3")).toHaveLength(0); // Yan Li did not match William Shakespeare
    expect(byId.get("4")).toHaveLength(1); // Good Omens matched reversed co-authors
    expect(byId.get("5")).toHaveLength(0); // 3 Books in 1 rejected
    expect(byId.get("6")).toHaveLength(0); // Empty-author prefix bleed rejected
    expect(byId.get("7")).toHaveLength(0); // Volume 2 rejected for Volume 1
    expect(byId.get("8")).toHaveLength(0); // Book 2 rejected for Book 1
  });

  it("preserves multilingual ebook matches instead of truncating to 3 English items", () => {
    const base: BookSearchCandidate[] = [
      { id: "gb-1", title: "Crime and Punishment", authors: ["Fyodor Dostoevsky"], synopsis: "Classic", categories: [], source: "google_books" }
    ];
    const discovered: EbookMatch[] = [
      { format: "epub", source: "standard_ebooks", label: "SE", downloadUrl: "https://e.org/en1.epub", title: "Crime and Punishment", authors: ["Fyodor Dostoevsky"], language: "en" },
      { format: "epub", source: "gutendex", label: "PG", downloadUrl: "https://e.org/en2.epub", title: "Crime and Punishment", authors: ["Fyodor Dostoevsky"], language: "en" },
      { format: "epub", source: "internet_archive", label: "IA-E", downloadUrl: "https://e.org/en3.epub", title: "Crime and Punishment", authors: ["Fyodor Dostoevsky"], language: "en" },
      { format: "pdf", source: "internet_archive", label: "IA-P", downloadUrl: "https://e.org/en4.pdf", title: "Crime and Punishment", authors: ["Fyodor Dostoevsky"], language: "en" },
      { format: "epub", source: "wikisource", label: "WS-FR", downloadUrl: "https://e.org/fr.epub", title: "Crime and Punishment", authors: ["Fyodor Dostoevsky"], language: "fr" },
      { format: "epub", source: "zlib", label: "ZL-ID", downloadUrl: "zlib:1:aaaa", title: "Crime and Punishment", authors: ["Fyodor Dostoevsky"], language: "id" },
      { format: "epub", source: "welib", label: "WL-ES", downloadUrl: "welib:0123456789abcdef0123456789abcdef", title: "Crime and Punishment", authors: ["Fyodor Dostoevsky"], language: "es" }
    ];

    const attached = attachEbookMatchesToCandidates(base, discovered);
    const langs = new Set((attached[0].ebookMatches ?? []).map((m) => m.language));
    expect(langs.has("en")).toBe(true);
    expect(langs.has("fr")).toBe(true);
    expect(langs.has("id")).toBe(true);
    expect(langs.has("es")).toBe(true);
  });

  it("deduplicates by ISBN-13 / normalized title+author, blocks homonym/blind AI backfill, and ranks exact matches #0", async () => {
    process.env.AI_BASE_URL = "http://mock-ai.local";
    process.env.AI_API_KEY = "test-key";
    let olCall = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const s = String(input);
      if (s.includes("mock-ai.local")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    candidates: [
                      { title: "Home", authors: ["Toni Morrison"], reason: "match" },
                      { title: "Obscure Novel", authors: ["Jane Smith"], reason: "match" }
                    ]
                  })
                }
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (s.includes("googleapis.com/books")) {
        return new Response(
          JSON.stringify({
            items: [
              { id: "g1", volumeInfo: { title: "Home", authors: ["Marilynne Robinson"], publishedDate: "2008", pageCount: 325, industryIdentifiers: [{ type: "ISBN_13", identifier: "9780374172077" }], imageLinks: { thumbnail: "https://example.com/robinson.jpg" } } },
              { id: "g2", volumeInfo: { title: "Dune", authors: ["Frank Herbert"], industryIdentifiers: [{ type: "ISBN_13", identifier: "9780441172719" }] } }
            ]
          }),
          { status: 200 }
        );
      }
      if (s.includes("openlibrary.org/search.json")) {
        olCall += 1;
        if (olCall === 1) {
          return new Response(
            JSON.stringify({
              docs: [
                { key: "/works/OL1W", title: "Dune: 50th Anniversary Edition", author_name: ["Herbert, Frank"], isbn: ["9780441172719"] }
              ]
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            docs: [{ key: "/works/WRONG", title: "Cooking with Butter", author_name: ["Chef Bob"], cover_i: 999999, isbn: ["9780140449136"] }]
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ docs: [], results: [], items: [], data: [] }), { status: 200 });
    }) as typeof fetch;

    const res = await searchBooksHybrid("Home", undefined, { totalBudgetMs: 3000 });
    const morrison = res.candidates.find((c) => c.authors.includes("Toni Morrison"));
    const obscure = res.candidates.find((c) => c.title === "Obscure Novel");
    const dunes = res.candidates.filter((c) => c.title.startsWith("Dune"));

    expect(morrison?.isbn).toBeUndefined();
    expect(morrison?.coverUrl).toBeUndefined();
    expect(obscure?.coverUrl).toBeUndefined();
    expect(dunes).toHaveLength(1);
    expect(res.candidates[0]?.title).toBe("Home");
  });

  it("ranks exact Open Library title #0 and never lets shadow sources evict catalog hits", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const s = String(input);
      if (s.includes("googleapis.com/books")) {
        return new Response(
          JSON.stringify({
            items: Array.from({ length: 5 }, (_, i) => ({
              id: `g${i}`,
              volumeInfo: { title: `Unrelated Guide Part ${i + 1}`, authors: [`Author G${i}`] }
            }))
          }),
          { status: 200 }
        );
      }
      if (s.includes("openlibrary.org/search.json")) {
        return new Response(
          JSON.stringify({
            docs: [
              { key: "/w/1", title: "Dune", author_name: ["Frank Herbert"] },
              { key: "/w/2", title: "Dune Messiah", author_name: ["Frank Herbert"] },
              { key: "/w/3", title: "Children of Dune", author_name: ["Frank Herbert"] },
              { key: "/w/4", title: "God Emperor of Dune", author_name: ["Frank Herbert"] },
              { key: "/w/5", title: "Heretics of Dune", author_name: ["Frank Herbert"] }
            ]
          }),
          { status: 200 }
        );
      }
      if (s.includes("z-lib.gd/eapi/book/search")) {
        return new Response(
          JSON.stringify({
            books: [1, 2, 3].map((i) => ({
              id: i,
              hash: `aaaa111${i}`,
              title: `Tangential ZLib Book ${i}`,
              author: `Z${i}`,
              extension: "epub"
            }))
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ docs: [], results: [], items: [], data: [] }), { status: 200 });
    }) as typeof fetch;

    const res = await searchBooksHybrid("Dune", undefined, { totalBudgetMs: 1200 });
    expect(res.candidates[0]?.title).toBe("Dune");
    expect(res.candidates.some((c) => c.title === "Heretics of Dune")).toBe(true);
    expect(
      promoteUnmatchedLegalMatches(
        [],
        [
          { format: "epub", source: "zlib", label: "Z1", downloadUrl: "zlib:1:a", title: "海辺のカフカ", authors: ["村上春樹"] },
          { format: "epub", source: "zlib", label: "Z2", downloadUrl: "zlib:2:b", title: "ノルウェイの森", authors: ["村上春樹"] },
          { format: "epub", source: "libgen", label: "L1", downloadUrl: "libgen:0123456789abcdef0123456789abcdef", title: "Война и мир", authors: ["Лев Толстой"] }
        ],
        12
      )
    ).toHaveLength(3);
  });

  it("validates ISBN check digits, queries with isbn:, adds ?default=false, and drops 42-byte blank GIFs", async () => {
    expect(normalizeIsbn13("XXXXXXXXXX")).toBeUndefined();
    expect(normalizeIsbn13("978-0-441-17271-9")).toBe("9780441172719");
    expect(normalizeIsbn13("0-441-17271-7")).toBe("9780441172719");

    const seenUrls: string[] = [];
    const transparent1x1Gif = Buffer.from(
      "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      "base64"
    );

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const s = String(input);
      seenUrls.push(s);
      if (s.includes("googleapis.com/books")) {
        return new Response(
          JSON.stringify({
            items: [{ id: "1", volumeInfo: { title: "Dune", authors: ["Frank Herbert"], industryIdentifiers: [{ type: "ISBN_13", identifier: "978-0-441-17271-9" }] } }]
          }),
          { status: 200 }
        );
      }
      if (s.includes("openlibrary.org/search.json")) {
        return new Response(
          JSON.stringify({
            docs: [{ key: "/w/1", title: "Dune", author_name: ["Frank Herbert"], isbn: ["978-0-441-17271-9"] }]
          }),
          { status: 200 }
        );
      }
      if (s.includes("covers.openlibrary.org")) {
        return new Response(transparent1x1Gif, {
          status: 200,
          headers: { "content-type": "image/gif" }
        });
      }
      return new Response("", { status: 404 });
    }) as typeof fetch;

    const gb = await searchGoogleBooks("978-0-441-17271-9");
    const ol = await searchOpenLibrary("978-0-441-17271-9");

    expect(new URL(seenUrls[0]).searchParams.get("q")).toBe("isbn:9780441172719");
    expect(new URL(seenUrls[1]).searchParams.get("q")).toBe("isbn:9780441172719");
    expect(gb[0]?.isbn).toBe("9780441172719");
    expect(ol[0]?.coverUrl).toContain("?default=false");
    expect(await cacheCoverAsset(ol[0]?.coverUrl, "test-book")).toBeUndefined();
  });

  it("uses SQLite FTS5 index, ranks exact PDF ahead of partial EPUB, and supports diacritics, CJK, and ISBN", () => {
    const db = new DatabaseSync(":memory:");
    ensureCatalogIndexSchema(db);
    upsertCatalogIndexItems(
      [
        { sourceId: "gutendex", title: "Dune", authors: ["Frank Herbert"], isbn: "978-0-441-17271-9", format: "pdf", downloadUrl: "https://www.gutenberg.org/ebooks/1.pdf" },
        { sourceId: "gutendex", title: "Dune Companion Guide", authors: ["Someone Else"], format: "epub", downloadUrl: "https://www.gutenberg.org/ebooks/2.epub.images" },
        { sourceId: "gutendex", title: "Blindness", authors: ["José Saramago"], format: "epub", downloadUrl: "https://www.gutenberg.org/ebooks/3.epub.images" },
        { sourceId: "wikisource", title: "海辺のカフカ", authors: ["村上春樹"], format: "epub", downloadUrl: "https://ws-export.wmcloud.org/?format=epub&lang=ja&page=1" }
      ],
      db
    );

    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT c.id FROM catalog_index_fts JOIN catalog_index c ON c.rowid = catalog_index_fts.rowid WHERE catalog_index_fts MATCH '"dune"*'`
      )
      .all()
      .map((r) => String((r as { detail?: unknown }).detail || ""));

    expect(
      plan.some(
        (line) =>
          line.includes("catalog_index_fts") &&
          line.includes("VIRTUAL TABLE INDEX")
      )
    ).toBe(true);
    expect(searchCatalogIndex("dune", 8, db).map((h) => `${h.format}:${h.title}`)).toEqual([
      "pdf:Dune",
      "epub:Dune Companion Guide"
    ]);
    expect(searchCatalogIndex("José Saramago", 8, db)).toHaveLength(1);
    expect(searchCatalogIndex("Jose Saramago", 8, db)).toHaveLength(1);
    expect(searchCatalogIndex("海辺のカフカ", 8, db)).toHaveLength(1);
    expect(searchCatalogIndex("978-0-441-17271-9", 8, db)).toHaveLength(1);
    db.close();
  });

  it("propagates abort deadlines cleanly, bounds otlQueryCache, and fixes open-catalogs tokenization", async () => {
    const events: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const s = String(input);
      if (s.includes("gutendex.com")) {
        events.push("gx_start");
        return new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener("abort", () => {
            events.push("gx_abort");
            rej(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return new Response(JSON.stringify({ docs: [], results: [], items: [], data: [] }), { status: 200 });
    }) as typeof fetch;

    await discoverLegalEbooks("dune", undefined, 100);
    events.push("returned");
    await new Promise((r) => setTimeout(r, 140));
    expect(events.filter((e) => e === "gx_start")).toHaveLength(1);
    expect(events.indexOf("gx_abort")).toBeLessThanOrEqual(events.indexOf("returned"));

    // Libgen shared redirect deadline
    let hopCount = 0;
    const t0 = Date.now();
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      hopCount += 1;
      await new Promise<void>((res, rej) => {
        const timer = setTimeout(res, 70);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          rej(new DOMException("Aborted", "AbortError"));
        });
      });
      return new Response(null, { status: 302, headers: { location: `https://libgen.li/index.php?hop=${hopCount}` } });
    }) as typeof fetch;
    await searchLibgen("dune", 120);
    expect(Date.now() - t0).toBeLessThan(260);
    expect(hopCount).toBeLessThanOrEqual(2);

    // Bounded otlQueryCache + no empty caching
    let otlFetches = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      otlFetches += 1;
      const q = new URL(String(input)).searchParams.get("q") || "";
      if (q === "empty") return new Response(JSON.stringify({ data: [] }), { status: 200 });
      return new Response(
        JSON.stringify({ data: [{ title: q, formats: [{ type: "pdf", url: "https://example.org/a.pdf" }] }] }),
        { status: 200 }
      );
    }) as typeof fetch;

    await searchOpenTextbookLibrary("empty");
    await searchOpenTextbookLibrary("empty");
    expect(otlFetches).toBe(2);

    for (let i = 0; i < 120; i += 1) {
      await searchOpenTextbookLibrary(`q-${i}`);
    }
    const beforeRequery = otlFetches;
    await searchOpenTextbookLibrary("q-0");
    expect(otlFetches - beforeRequery).toBe(1);

    // OpenStax whole-word matching + IA Unicode + Wikisource Spanish é
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const s = String(input);
      if (s.includes("openstax.org")) {
        return new Response(
          JSON.stringify({
            items: [
              { title: "Astronomy", description: "Explore the Earth and stars.", pdf_url: "https://assets.openstax.org/a.pdf" },
              { title: "Art History", description: "Visual art across centuries.", pdf_url: "https://assets.openstax.org/art.pdf" }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 });
    }) as typeof fetch;

    expect((await searchOpenStax("art")).map((m) => m.title)).toEqual(["Art History"]);
    expect(selectWikisourceLanguages("México")).toContain("es");
    let iaFetched = false;
    globalThis.fetch = vi.fn(async () => {
      iaFetched = true;
      return new Response(JSON.stringify({ response: { docs: [] } }), { status: 200 });
    }) as typeof fetch;
    await searchInternetArchive("海辺のカフカ");
    expect(iaFetched).toBe(true);
  });

  it("unifies local library search with multi-word, diacritics, ISBN, subtitle, synopsis, annotations, and ranked overflow", () => {
    const filler: Book[] = Array.from({ length: 12 }, (_, i) => ({
      id: `f-${i}`,
      title: `Other Story ${i}`,
      authors: ["Anon"],
      synopsis: "",
      categories: ["Love"],
      spineColor: "#333",
      spineTextColor: "#fff",
      status: "reading",
      format: "physical",
      isFavorite: false,
      isPersonalJournal: false,
      progressMode: "pages",
      currentPage: 0,
      percentComplete: 0,
      source: "manual",
      createdAt: "",
      updatedAt: ""
    }));
    const books: Book[] = [
      ...filler,
      {
        id: "b1",
        title: "Norwegian Wood",
        subtitle: "Tokyo Blues",
        authors: ["Haruki Murakami"],
        synopsis: "A nostalgic story of loss.",
        isbn: "9780375704024",
        categories: ["Fiction"],
        spineColor: "#333",
        spineTextColor: "#fff",
        status: "reading",
        format: "kindle",
        isFavorite: false,
        isPersonalJournal: false,
        progressMode: "pages",
        currentPage: 0,
        percentComplete: 0,
        source: "manual",
        createdAt: "",
        updatedAt: ""
      },
      {
        id: "b2",
        title: "One Hundred Years of Solitude",
        authors: ["Gabriel García Márquez"],
        synopsis: "Macondo family saga.",
        isbn: "9780060883287",
        categories: ["Magical Realism"],
        spineColor: "#333",
        spineTextColor: "#fff",
        status: "finished",
        format: "physical",
        isFavorite: false,
        isPersonalJournal: false,
        progressMode: "pages",
        currentPage: 0,
        percentComplete: 100,
        source: "manual",
        createdAt: "",
        updatedAt: ""
      },
      {
        id: "exact",
        title: "Love",
        authors: ["Toni Morrison"],
        synopsis: "",
        categories: ["Literary Fiction"],
        spineColor: "#333",
        spineTextColor: "#fff",
        status: "reading",
        format: "physical",
        isFavorite: false,
        isPersonalJournal: false,
        progressMode: "pages",
        currentPage: 0,
        percentComplete: 0,
        source: "manual",
        createdAt: "",
        updatedAt: ""
      }
    ];
    const readerAnnotations: ReaderAnnotation[] = [
      {
        id: "a1",
        bookId: "b1",
        format: "epub",
        color: "amber",
        text: "Fear is the mind-killer.",
        createdAt: "",
        updatedAt: ""
      }
    ];

    for (const q of ["murakami wood", "9780375704024", "978-0-375-70402-4", "Tokyo Blues", "nostalgic", "mind-killer"]) {
      const qj = searchLocalLibrary(q, { books, collections: [], journalPages: [], readerAnnotations });
      const idx = filterAndRankLocalBooks(q, books, { collections: [], journalPages: [], readerAnnotations });
      expect(qj.hits.some((h) => h.book.id === "b1"), `QuickJump failed for "${q}"`).toBe(true);
      expect(idx.some((b) => b.id === "b1"), `IndexCatalogView failed for "${q}"`).toBe(true);
    }

    expect(
      searchLocalLibrary("garcia marquez", { books, collections: [], journalPages: [], readerAnnotations }).hits[0]?.book.id
    ).toBe("b2");

    const loveRes = searchLocalLibrary("love", { books, collections: [], journalPages: [], readerAnnotations }, { limit: 12 });
    expect(loveRes.hits[0]?.book.id).toBe("exact");
    expect(loveRes.totalMatches).toBeGreaterThan(12);
  });

  it("streams fast-tier partial results before slow AI and ebook providers finish", async () => {
    process.env.AI_BASE_URL = "http://mock-ai.local";
    process.env.AI_API_KEY = "test-key";

    const timeline: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const s = String(input);
      if (s.includes("openlibrary.org/search.json")) {
        return new Response(
          JSON.stringify({
            docs: [{ key: "/w/1", title: "Dune", author_name: ["Frank Herbert"], first_publish_year: 1965 }]
          }),
          { status: 200 }
        );
      }
      if (s.includes("googleapis.com/books")) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      if (s.includes("gutendex.com/books")) {
        await new Promise((r) => setTimeout(r, 120));
        timeline.push("slow_ebook_done");
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 1,
                title: "Dune",
                authors: [{ name: "Herbert, Frank" }],
                languages: ["en"],
                formats: { "application/epub+zip": "https://www.gutenberg.org/ebooks/1.epub" }
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (s.includes("mock-ai.local")) {
        await new Promise((r) => setTimeout(r, 120));
        timeline.push("slow_ai_done");
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    candidates: [{ title: "Dune", authors: ["Frank Herbert"], synopsis: "Desert planet Arrakis epic.", reason: "exact" }]
                  })
                }
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ docs: [], results: [], items: [], data: [] }), { status: 200 });
    }) as typeof fetch;

    const partials: Array<{ count: number; firstTitle?: string; pending: string[] }> = [];
    const finalRes = await searchBooksHybrid("Dune", undefined, {
      totalBudgetMs: 1500,
      onPartial: (ev) => {
        timeline.push("partial_emitted");
        partials.push({
          count: ev.candidates.length,
          firstTitle: ev.candidates[0]?.title,
          pending: ev.pendingSources
        });
      }
    });
    timeline.push("complete_returned");

    expect(partials).toHaveLength(1);
    expect(partials[0]?.firstTitle).toBe("Dune");
    expect(partials[0]?.pending).toContain("9router AI");
    expect(timeline.indexOf("partial_emitted")).toBeLessThan(
      timeline.indexOf("slow_ai_done")
    );
    expect(finalRes.usedAi).toBe(true);
    expect(finalRes.candidates[0]?.title).toBe("Dune");
    expect(finalRes.candidates[0]?.ebookMatches?.length).toBeGreaterThanOrEqual(1);
  });

  it("attaches ampersand, #N series-tagged, and MARC-author Z-Library EPUBs onto canonical Open Library cards", () => {
    const attached = attachEbookMatchesToCandidates(
      [
        {
          id: "ol-1",
          title: "Harry Potter and the Philosopher's Stone",
          authors: ["J. K. Rowling"],
          synopsis: "Book 1",
          categories: [],
          source: "open_library"
        },
        {
          id: "ol-4",
          title: "Harry Potter and the Goblet of Fire",
          authors: ["J. K. Rowling"],
          synopsis: "Book 4",
          categories: [],
          source: "open_library"
        }
      ],
      [
        {
          format: "epub",
          source: "zlib",
          label: "Z-Library · epub · 761 KB · English",
          downloadUrl: "zlib:70002:def456",
          title: "Harry Potter and the Philosopher's Stone #1",
          authors: ["Rowling, J. K., author"]
        },
        {
          format: "epub",
          source: "zlib",
          label: "Z-Library · epub · 1.79 MB · English",
          downloadUrl: "zlib:70001:abc123",
          title: "Harry Potter & the Goblet of Fire",
          authors: ["J.K. Rowling [Potter, Harry & Fire, the Goblet of]"]
        }
      ]
    );

    expect(attached[0]?.ebookMatches?.map((m) => m.downloadUrl)).toContain("zlib:70002:def456");
    expect(attached[1]?.ebookMatches?.map((m) => m.downloadUrl)).toContain("zlib:70001:abc123");

    const promoted = promoteUnmatchedLegalMatches(
      attached,
      [
        {
          format: "epub",
          source: "standard_ebooks",
          label: "Free EPUB · Standard Ebooks",
          downloadUrl: "https://standardebooks.org/ebooks/spoon-river.epub",
          title: "Spoon River Anthology",
          authors: ["Edgar Lee Masters"]
        },
        {
          format: "epub",
          source: "wikisource",
          label: "Free EPUB · Wikisource",
          downloadUrl: "https://ws-export.wmcloud.org/?page=Potter_George",
          title: "Alumni Oxonienses/Potter, George",
          authors: ["Unknown Author"]
        },
        {
          format: "epub",
          source: "zlib",
          label: "Z-Library · epub · 633 KB · English",
          downloadUrl: "zlib:70003:ghi789",
          title: "Harry Potter and The Cursed Child",
          authors: ["J.K. Rowling"]
        }
      ],
      12,
      "harry potter"
    );

    expect(promoted.some((c) => c.title === "Spoon River Anthology")).toBe(false);
    expect(promoted.some((c) => c.title.includes("Alumni Oxonienses"))).toBe(false);
    expect(promoted.some((c) => c.title === "Harry Potter and The Cursed Child")).toBe(true);
  });
});
