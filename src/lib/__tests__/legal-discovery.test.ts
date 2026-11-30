import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachEbookMatchesToCandidates,
  deriveOpdsBrowseUrls,
  parseDoabPayload,
  parseGutendexPayload,
  parseOpdsFeed,
  parseStandardEbooksCatalogHtml,
  promoteUnmatchedLegalMatches,
  searchDoab,
  searchGutendex,
  searchStandardEbooks
} from "@/lib/ebook-discovery";
import { isApprovedRemoteEbookUrl } from "@/lib/ebook-storage";
import type { BookSearchCandidate, EbookMatch } from "@/types/library";

describe("DOAB Open-Access Parsing & SSRF Host Allowlist (Ticket 05)", () => {
  it("parses DOAB REST records and keeps only allowlisted OAPEN/DOAB PDF and EPUB links", () => {
    const samplePayload = [
      {
        handle: "20.500.12854/98765",
        name: "Quiet Architecture of Everyday Cities",
        metadata: [
          { key: "dc.title", value: "Quiet Architecture of Everyday Cities" },
          { key: "dc.contributor.author", value: "Sato, Kenji" },
          { key: "dc.date.issued", value: "2023" },
          {
            key: "dc.description.abstract",
            value: "An open-access study of neighborhood alleyways and small libraries."
          },
          { key: "dc.subject.other", value: "Architecture" },
          { key: "dc.subject.other", value: "Urban History" },
          { key: "oapen.identifier.isbn", value: "9781234567897" },
          {
            key: "oapen.relation.isFundedBy",
            value: "Open Access Foundation"
          }
        ],
        bitstreams: [
          {
            name: "book.pdf",
            mimeType: "application/pdf",
            retrieveLink:
              "https://library.oapen.org/bitstream/handle/20.500.12657/98765/book.pdf"
          }
        ]
      },
      {
        handle: "20.500.12854/55555",
        name: "External Publisher Only",
        metadata: [
          { key: "dc.title", value: "External Publisher Only" },
          { key: "dc.contributor.author", value: "Doe, Jane" },
          {
            key: "dc.identifier.uri",
            value: "https://unapproved-third-party.example/download/file.pdf"
          }
        ],
        bitstreams: [
          {
            name: "external.pdf",
            mimeType: "application/pdf",
            retrieveLink:
              "https://unapproved-third-party.example/download/external.pdf"
          }
        ]
      },
      {
        handle: "20.500.12854/77777",
        name: "Relative OAPEN Handle Record",
        metadata: [
          { key: "dc.title", value: "Relative OAPEN Handle Record" },
          { key: "dc.contributor.author", value: "Tanaka, Yumi" }
        ],
        bitstreams: [
          {
            name: "essay.epub",
            mimeType: "application/epub+zip",
            retrieveLink: "/bitstream/handle/20.500.12854/77777/essay.epub"
          }
        ]
      }
    ];

    const matches = parseDoabPayload(samplePayload);
    expect(matches).toHaveLength(2);

    expect(matches[0]).toMatchObject({
      format: "pdf",
      source: "doab",
      label: "Open PDF · DOAB / OAPEN",
      downloadUrl:
        "https://library.oapen.org/bitstream/handle/20.500.12657/98765/book.pdf",
      title: "Quiet Architecture of Everyday Cities",
      authors: ["Kenji Sato"],
      publishedYear: 2023,
      isbn: "9781234567897",
      categories: ["Architecture", "Urban History"]
    });
    expect(matches[0].synopsis).toContain("neighborhood alleyways");

    expect(matches[1]).toMatchObject({
      format: "epub",
      source: "doab",
      label: "Open EPUB · DOAB / OAPEN",
      downloadUrl:
        "https://directory.doabooks.org/bitstream/handle/20.500.12854/77777/essay.epub",
      title: "Relative OAPEN Handle Record",
      authors: ["Yumi Tanaka"]
    });
  });

  it("enforces strict SSRF allowlist including DOAB/OAPEN while rejecting unapproved and shadow-library hosts", () => {
    expect(
      isApprovedRemoteEbookUrl(
        "https://library.oapen.org/bitstream/handle/20.500.12657/98765/book.pdf"
      )
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl(
        "https://directory.doabooks.org/bitstream/handle/20.500.12854/77777/essay.epub"
      )
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("http://library.oapen.org/insecure.pdf")
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "https://unapproved-third-party.example/book.pdf"
      )
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl("https://welib.gl/download/book.epub")
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl("https://z-library.sk/dl/book.pdf")
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "http://169.254.169.254/latest/meta-data/",
        "http://169.254.169.254/opds"
      )
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "http://metadata.google.internal./computeMetadata/v1/",
        "http://metadata.google.internal./opds"
      )
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "http://127.0.0.1:4199/books/mila-indie.epub",
        "http://127.0.0.1:4199/opds"
      )
    ).toBe(true);
  });

  it("promotes unmatched Personal OPDS first, then Standard Ebooks, DOAB, and Gutendex into standalone candidates", () => {
    const existing: BookSearchCandidate[] = [
      {
        id: "ol-1",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"],
        synopsis: "Classic novel.",
        categories: ["Classics"],
        source: "open_library"
      }
    ];

    const discovered: EbookMatch[] = [
      {
        format: "epub",
        source: "gutendex",
        label: "Free EPUB · Project Gutenberg",
        downloadUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
        title: "Pride and Prejudice",
        authors: ["Jane Austen"]
      },
      {
        format: "pdf",
        source: "doab",
        label: "Open PDF · DOAB / OAPEN",
        downloadUrl: "https://library.oapen.org/bitstream/handle/1/city.pdf",
        title: "Quiet Architecture of Everyday Cities",
        authors: ["Kenji Sato"],
        publishedYear: 2023,
        synopsis: "Open-access urban architecture essays.",
        categories: ["Architecture"]
      },
      {
        format: "epub",
        source: "personal_opds",
        label: "Personal OPDS (EPUB)",
        downloadUrl: "http://127.0.0.1:4199/files/midnight-noodles.epub",
        title: "Midnight Noodles in Bandung",
        authors: ["Raka Pratama"]
      },
      {
        format: "epub",
        source: "standard_ebooks",
        label: "Free EPUB · Standard Ebooks",
        downloadUrl: "https://standardebooks.org/ebooks/saki/short-fiction.epub",
        title: "Short Fiction of Saki",
        authors: ["Saki"]
      }
    ];

    const withAttached = attachEbookMatchesToCandidates(existing, discovered);
    const promoted = promoteUnmatchedLegalMatches(withAttached, discovered);

    // Pride and Prejudice was already matched onto ol-1, so it must NOT be duplicated
    expect(
      promoted.filter((c) => c.title === "Pride and Prejudice")
    ).toHaveLength(1);
    expect(
      promoted.find((c) => c.title === "Pride and Prejudice")?.ebookMatches
    ).toHaveLength(1);

    // Personal OPDS standalone candidate must appear ahead of public catalogs
    const standalone = promoted.filter((c) => c.id !== "ol-1");
    expect(standalone.map((c) => c.source)).toEqual([
      "personal_opds",
      "standard_ebooks",
      "doab"
    ]);
    expect(standalone[0].title).toBe("Midnight Noodles in Bandung");
    expect(standalone[0].ebookMatches?.[0].downloadUrl).toBe(
      "http://127.0.0.1:4199/files/midnight-noodles.epub"
    );
    expect(standalone[2].publishedYear).toBe(2023);
    expect(standalone[2].categories).toEqual(["Architecture"]);

    // Even when 10 catalog hits exist, DOAB & Personal OPDS standalone matches are never starved
    const tenCatalogHits: BookSearchCandidate[] = Array.from(
      { length: 10 },
      (_, i) => ({
        id: `gb-${i}`,
        title: `Catalog Book ${i}`,
        authors: ["Author"],
        synopsis: "Synopsis",
        categories: [],
        source: "google_books"
      })
    );
    const nonStarved = promoteUnmatchedLegalMatches(
      tenCatalogHits,
      discovered,
      12
    );
    expect(nonStarved.some((c) => c.source === "personal_opds")).toBe(true);
    expect(nonStarved.some((c) => c.source === "doab")).toBe(true);
  });
});

describe("attachEbookMatchesToCandidates anthology & series guard", () => {
  const makeCandidate = (
    id: string,
    title: string,
    author = "J.K. Rowling"
  ): BookSearchCandidate => ({
    id,
    title,
    authors: [author],
    synopsis: "Synopsis",
    categories: ["Fantasy"],
    source: "google_books"
  });

  const makeMatch = (
    downloadUrl: string,
    title: string,
    author = "J.K. Rowling"
  ): EbookMatch => ({
    format: "pdf",
    source: "zlib",
    label: "Z-Library · pdf · 21.5 MB",
    downloadUrl,
    title,
    authors: [author]
  });

  it("does not attach multi-book anthology or complete-collection PDFs onto individual volume titles", () => {
    const volumes = [
      makeCandidate("hp-2", "Harry Potter and the Chamber of Secrets"),
      makeCandidate("hp-3", "Harry Potter and the Prisoner of Azkaban"),
      makeCandidate("hp-4", "Harry Potter and the Goblet of Fire")
    ];
    const anthologies = [
      makeMatch(
        "zlib:1:aaa",
        "Harry Potter: The Complete Collection (1-7)"
      ),
      makeMatch(
        "zlib:2:bbb",
        "Harry Potter Complete Series Books 1-7: Chamber of Secrets, Prisoner of Azkaban, Goblet of Fire"
      ),
      makeMatch(
        "zlib:3:ccc",
        "Harry Potter and the Sorcerer's Stone / Harry Potter and the Chamber of Secrets / Harry Potter and the Prisoner of Azkaban"
      ),
      makeMatch(
        "zlib:4:ddd",
        "Harry Potter 7-Book Box Set"
      )
    ];

    const result = attachEbookMatchesToCandidates(volumes, anthologies);
    for (const c of result) {
      expect(c.ebookMatches || []).toHaveLength(0);
    }
  });

  it("does not attach a short series-only ebook title onto a specific single-volume candidate", () => {
    const volumes = [
      makeCandidate("hp-3", "Harry Potter and the Prisoner of Azkaban"),
      makeCandidate("hp-4", "Harry Potter and the Goblet of Fire")
    ];
    const seriesOnly = [makeMatch("zlib:10:eee", "Harry Potter")];

    const result = attachEbookMatchesToCandidates(volumes, seriesOnly);
    for (const c of result) {
      expect(c.ebookMatches || []).toHaveLength(0);
    }
  });

  it("preserves legitimate single-book matches with subtitles, series tags, or edition qualifiers", () => {
    const candidates = [
      makeCandidate("verity", "Verity", "Colleen Hoover"),
      makeCandidate("pride", "Pride and Prejudice", "Jane Austen"),
      makeCandidate(
        "atomic",
        "Atomic Habits: An Easy & Proven Way to Build Good Habits & Break Bad Ones",
        "James Clear"
      ),
      makeCandidate(
        "hp-2",
        "Harry Potter and the Chamber of Secrets",
        "J.K. Rowling"
      )
    ];
    const matches = [
      makeMatch("libgen:a", "Verity: A Thriller", "Colleen Hoover"),
      makeMatch(
        "gutendex:b",
        "Pride and Prejudice (Penguin Classics)",
        "Jane Austen"
      ),
      makeMatch("libgen:c", "Atomic Habits", "James Clear"),
      makeMatch(
        "zlib:d",
        "Harry Potter and the Chamber of Secrets (Harry Potter, Book 2)",
        "J.K. Rowling"
      )
    ];

    const result = attachEbookMatchesToCandidates(candidates, matches);
    expect(result.find((c) => c.id === "verity")?.ebookMatches?.map((m) => m.downloadUrl)).toEqual([
      "libgen:a"
    ]);
    expect(result.find((c) => c.id === "pride")?.ebookMatches?.map((m) => m.downloadUrl)).toEqual([
      "gutendex:b"
    ]);
    expect(result.find((c) => c.id === "atomic")?.ebookMatches?.map((m) => m.downloadUrl)).toEqual([
      "libgen:c"
    ]);
    expect(result.find((c) => c.id === "hp-2")?.ebookMatches?.map((m) => m.downloadUrl)).toEqual([
      "zlib:d"
    ]);
  });

  it("allows anthology candidates to match anthology ebooks while rejecting single volumes", () => {
    const anthologyCandidate = [
      makeCandidate(
        "hp-box",
        "Harry Potter: The Complete Collection (1-7)"
      )
    ];
    const matches = [
      makeMatch("zlib:single", "Harry Potter and the Chamber of Secrets"),
      makeMatch("zlib:box", "Harry Potter: The Complete Collection (Books 1-7)")
    ];

    const result = attachEbookMatchesToCandidates(anthologyCandidate, matches);
    expect(result[0].ebookMatches?.map((m) => m.downloadUrl)).toEqual([
      "zlib:box"
    ]);
  });

  it("ranks exact title matches ahead of looser prefix matches before truncating to 3", () => {
    const candidate = [
      makeCandidate("pride", "Pride and Prejudice", "Jane Austen")
    ];
    const matches = [
      makeMatch("zlib:1", "Pride and Prejudice Illustrated Edition", "Jane Austen"),
      makeMatch("zlib:2", "Pride and Prejudice Annotated", "Jane Austen"),
      makeMatch("zlib:3", "Pride and Prejudice Collector Edition", "Jane Austen"),
      makeMatch("libgen:exact", "Pride and Prejudice", "Jane Austen")
    ];

    const result = attachEbookMatchesToCandidates(candidate, matches);
    expect(result[0].ebookMatches).toHaveLength(3);
    expect(result[0].ebookMatches?.[0].downloadUrl).toBe("libgen:exact");
  });
});

describe("language metadata on legal sources", () => {
  it("carries the primary Gutendex language onto the match", () => {
    const matches = parseGutendexPayload({
      results: [
        {
          id: 1342,
          title: "Pride and Prejudice",
          authors: [{ name: "Austen, Jane" }],
          languages: ["en"],
          formats: {
            "application/epub+zip":
              "https://www.gutenberg.org/ebooks/1342.epub3.images"
          }
        },
        {
          id: 7,
          title: "Ohne Sprache",
          authors: [{ name: "Anon" }],
          formats: {
            "application/epub+zip": "https://www.gutenberg.org/ebooks/7.epub"
          }
        }
      ]
    });
    expect(matches[0].language).toBe("en");
    expect(matches[0].label).toBe("Free EPUB · Project Gutenberg · English");
    expect(matches[1].language).toBeUndefined();
    expect(matches[1].label).toBe("Free EPUB · Project Gutenberg");
  });

  it("parseDoabPayload maps dc.language onto the match", () => {
    const matches = parseDoabPayload([
      {
        metadata: [
          { key: "dc.title", value: "Open Climate Textbook" },
          { key: "dc.contributor.author", value: "Some Author" },
          { key: "dc.language", value: "eng" }
        ],
        bitstreams: [
          {
            name: "book.pdf",
            mimeType: "application/pdf",
            retrieveLink: "/bitstreams/x/retrieve"
          }
        ]
      }
    ]);
    expect(matches[0].language).toBe("en");
    expect(matches[0].label).toBe("Open PDF · DOAB / OAPEN · English");
  });
});

describe("searchDoab short-circuit while upstream blocks server bitstream downloads", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("returns [] without calling fetch so un-attachable DOAB chips never ship", async () => {
    const spy = vi.fn();
    globalThis.fetch = spy;
    expect(await searchDoab("climate policy", 2500)).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("Standard Ebooks OPDS auth and public catalog fallback", () => {
  const originalFetch = globalThis.fetch;
  const originalCreds = process.env.SE_OPDS_CREDENTIALS;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalCreds === undefined) {
      delete process.env.SE_OPDS_CREDENTIALS;
    } else {
      process.env.SE_OPDS_CREDENTIALS = originalCreds;
    }
    vi.restoreAllMocks();
  });

  const SE_FEED_XML = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<entry>
<title>Wuthering Heights</title>
<link href="https://standardebooks.org/ebooks/emily-bronte/wuthering-heights" rel="alternate" type="text/html"/>
<link href="https://standardebooks.org/ebooks/emily-bronte/wuthering-heights/downloads/emily-bronte_wuthering-heights.epub?source=feed" type="application/epub+zip"/>
<author><name>Emily Brontë</name></author>
<updated>2024-01-01T00:00:00Z</updated>
</entry>
</feed>`;

  const SE_CATALOG_HTML = `<!doctype html>
<html><body><ol class="ebooks-list">
  <li typeof="schema:Book" about="/ebooks/emily-bronte/wuthering-heights">
    <a href="/ebooks/emily-bronte/wuthering-heights" property="schema:url">
      <img src="/images/covers/emily-bronte_wuthering-heights/hash/cover@2x.jpg" alt=""/>
    </a>
    <p><a href="/ebooks/emily-bronte/wuthering-heights" property="schema:url"><span property="schema:name">Wuthering Heights</span></a></p>
    <p class="author" property="schema:author"><a href="/ebooks/emily-bronte"><span property="schema:name">Emily Bront&#235;</span></a></p>
  </li>
  <li typeof="schema:Book" about="/ebooks/fyodor-dostoevsky/crime-and-punishment/constance-garnett">
    <a href="/ebooks/fyodor-dostoevsky/crime-and-punishment/constance-garnett" property="schema:url">
      <img src="/images/covers/fyodor-dostoevsky_crime-and-punishment_constance-garnett/hash/cover@2x.jpg" alt=""/>
    </a>
    <p><a href="/ebooks/fyodor-dostoevsky/crime-and-punishment/constance-garnett" property="schema:url"><span property="schema:name">Crime and Punishment</span></a></p>
    <p class="author" property="schema:author"><a href="/ebooks/fyodor-dostoevsky"><span property="schema:name">Fyodor Dostoevsky</span></a></p>
  </li>
</ol></body></html>`;

  it("parses public catalog Schema.org HTML into allowlisted ?source=download EPUB matches", () => {
    const matches = parseStandardEbooksCatalogHtml(SE_CATALOG_HTML);
    expect(matches).toHaveLength(2);
    expect(matches[0]).toMatchObject({
      format: "epub",
      source: "standard_ebooks",
      title: "Wuthering Heights",
      authors: ["Emily Brontë"],
      downloadUrl:
        "https://standardebooks.org/ebooks/emily-bronte/wuthering-heights/downloads/emily-bronte_wuthering-heights.epub?source=download",
      coverUrl:
        "https://standardebooks.org/images/covers/emily-bronte_wuthering-heights/hash/cover@2x.jpg"
    });
    expect(matches[1].downloadUrl).toBe(
      "https://standardebooks.org/ebooks/fyodor-dostoevsky/crime-and-punishment/constance-garnett/downloads/fyodor-dostoevsky_crime-and-punishment_constance-garnett.epub?source=download"
    );
    expect(isApprovedRemoteEbookUrl(matches[0].downloadUrl)).toBe(true);
    expect(isApprovedRemoteEbookUrl(matches[1].downloadUrl)).toBe(true);
  });

  it("sends Basic Auth to OPDS feed when SE_OPDS_CREDENTIALS is set", async () => {
    process.env.SE_OPDS_CREDENTIALS = "user:pass";
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    globalThis.fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          headers: (init?.headers ?? {}) as Record<string, string>
        });
        return new Response(SE_FEED_XML, { status: 200 });
      }
    );
    const matches = await searchStandardEbooks("wuthering", 2400);
    expect(calls[0].url).toContain("/feeds/opds/all?query=wuthering");
    const auth = calls[0].headers.Authorization ?? calls[0].headers.authorization;
    expect(auth).toBe(`Basic ${Buffer.from("user:pass").toString("base64")}`);
    expect(matches).toHaveLength(1);
    expect(matches[0].source).toBe("standard_ebooks");
  });

  it("falls back to anonymous public /ebooks?query= catalog with no Authorization header when SE_OPDS_CREDENTIALS is unset", async () => {
    delete process.env.SE_OPDS_CREDENTIALS;
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    globalThis.fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          headers: (init?.headers ?? {}) as Record<string, string>
        });
        return new Response(SE_CATALOG_HTML, { status: 200 });
      }
    );
    const matches = await searchStandardEbooks("wuthering", 2400);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://standardebooks.org/ebooks?query=wuthering");
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(matches).toHaveLength(2);
    expect(matches[0].downloadUrl).toContain("?source=download");
  });

  it("skips unreleased not-pd and placeholder-cover stubs like The Fellowship of the Ring that 404 on download", () => {
    const mixedHtml = `<!doctype html><html><body><ol>
      <li typeof="schema:Book" about="/ebooks/j-r-r-tolkien/the-fellowship-of-the-ring" class="ribbon not-pd">
        <div class="thumbnail-container"><a href="/ebooks/j-r-r-tolkien/the-fellowship-of-the-ring"><div class="placeholder-cover"></div></a></div>
        <p><a href="/ebooks/j-r-r-tolkien/the-fellowship-of-the-ring" property="schema:url"><span property="schema:name">The Fellowship of the Ring</span></a></p>
        <p class="author" property="schema:author"><span property="schema:name">J. R. R. Tolkien</span></p>
      </li>
      ${SE_CATALOG_HTML}
    </ol></body></html>`;
    const matches = parseStandardEbooksCatalogHtml(mixedHtml);
    expect(matches.map((m) => m.title)).toEqual([
      "Wuthering Heights",
      "Crime and Punishment"
    ]);
  });
});

describe("searchGutendex retry resilience", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("retries once after a non-ok response and returns matches from attempt 2", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      if (calls.length === 1) return new Response("", { status: 503 });
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 1342,
              title: "Pride and Prejudice",
              authors: [{ name: "Austen, Jane" }],
              formats: {
                "application/epub+zip":
                  "https://www.gutenberg.org/ebooks/1342.epub3.images"
              }
            }
          ]
        }),
        { status: 200 }
      );
    });

    const matches = await searchGutendex("pride and prejudice", 2400);
    expect(calls).toHaveLength(2);
    expect(matches).toHaveLength(1);
    expect(matches[0].source).toBe("gutendex");
  });

  it("retries once after a network error and returns [] cleanly when both attempts fail", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      throw new Error("timeout");
    });

    expect(await searchGutendex("pride and prejudice", 2400)).toEqual([]);
    expect(calls).toHaveLength(2);
  });
});

describe("Personal OPDS browse URL derivation & metadata extraction", () => {
  it("derives Calibre-Web /opds/new and /opds/books from /opds/search or /opds", () => {
    expect(deriveOpdsBrowseUrls("http://127.0.0.1:8083/opds/search")).toEqual([
      "http://127.0.0.1:8083/opds/new",
      "http://127.0.0.1:8083/opds/books",
      "http://127.0.0.1:8083/opds/search"
    ]);
    expect(deriveOpdsBrowseUrls("http://127.0.0.1:8083/opds")).toEqual([
      "http://127.0.0.1:8083/opds/new",
      "http://127.0.0.1:8083/opds/books",
      "http://127.0.0.1:8083/opds"
    ]);
  });

  it("extracts summary, language, and publishedYear from Calibre-Web OPDS Atom entries", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom" xmlns:dcterms="http://purl.org/dc/terms/">
        <entry>
          <title>Strange Houses: Casas extrañas</title>
          <author><name>Uketsu</name></author>
          <dcterms:language>spa</dcterms:language>
          <dcterms:issued>2024-05-10</dcterms:issued>
          <summary>&lt;p&gt;Un misterio arquitectónico inquietante.&lt;/p&gt;</summary>
          <link rel="http://opds-spec.org/acquisition" href="/opds/download/5/epub/" type="application/epub+zip" />
        </entry>
      </feed>`;
    const parsed = parseOpdsFeed(
      xml,
      "http://127.0.0.1:8083/opds/new",
      "personal_opds",
      "Personal OPDS"
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      title: "Strange Houses: Casas extrañas",
      authors: ["Uketsu"],
      language: "es",
      publishedYear: 2024,
      synopsis: "Un misterio arquitectónico inquietante.",
      downloadUrl: "http://127.0.0.1:8083/opds/download/5/epub/",
      format: "epub",
      source: "personal_opds"
    });
  });
});
