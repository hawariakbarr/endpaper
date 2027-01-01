import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isApprovedRemoteEbookUrl } from "@/lib/ebook-storage";
import {
  clearOpenCatalogCaches,
  resolveMitOcwPdfUrl,
  searchInternetArchive,
  searchMitOcw,
  searchOpenStax,
  searchOpenTextbookLibrary,
  searchWikisource,
  selectWikisourceLanguages
} from "@/lib/ebook-sources/open-catalogs";

describe("open-catalogs discovery sources", () => {
  beforeEach(() => {
    clearOpenCatalogCaches();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("filters out DRM-encrypted lending items from Internet Archive and emits both EPUB and PDF", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          response: {
            docs: [
              {
                identifier: "locked_book_01",
                title: "Locked Book",
                creator: "Jane Doe",
                format: ["EPUB", "ACS Encrypted EPUB", "Text PDF"]
              },
              {
                identifier: "pride_prejudice_oa",
                title: "Pride and Prejudice",
                creator: "Jane Austen",
                year: "1813",
                language: "English",
                format: ["EPUB", "Text PDF"]
              }
            ]
          }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchInternetArchive("Pride and Prejudice");
    expect(results).toHaveLength(2);
    expect(results.map((r) => r.format)).toEqual(["epub", "pdf"]);
    expect(results[0]).toMatchObject({
      source: "internet_archive",
      downloadUrl:
        "https://archive.org/download/pride_prejudice_oa/pride_prejudice_oa.epub",
      coverUrl: "https://archive.org/services/img/pride_prejudice_oa",
      publishedYear: 1813,
      language: "en"
    });
    expect(results[1].downloadUrl).toBe(
      "https://archive.org/download/pride_prejudice_oa/pride_prejudice_oa.pdf"
    );
  });

  it("maps Wikisource search hits to ws-export EPUB URLs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const host = new URL(String(input)).hostname;
        if (host === "en.wikisource.org") {
          return new Response(
            JSON.stringify({
              query: {
                search: [
                  {
                    title: "The Prince (Machiavelli)",
                    snippet:
                      "Political treatise by <span>Niccolo</span> Machiavelli."
                  }
                ]
              }
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(JSON.stringify({ query: { search: [] } }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      })
    );

    const results = await searchWikisource("The Prince");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      format: "epub",
      source: "wikisource",
      label: "EPUB · Wikisource",
      title: "The Prince (Machiavelli)",
      language: "en",
      downloadUrl:
        "https://ws-export.wmcloud.org/?format=epub&lang=en&page=The_Prince_(Machiavelli)",
      synopsis: "Political treatise by Niccolo Machiavelli."
    });
  });

  it("selects Wikisource subdomains from query script and diacritics", () => {
    expect(selectWikisourceLanguages("Bumi Manusia")).toEqual(["en", "id"]);
    expect(selectWikisourceLanguages("Les Misérables")).toEqual(["fr", "en"]);
    expect(selectWikisourceLanguages("Über die Freiheit")).toEqual(["de", "en"]);
    expect(selectWikisourceLanguages("Cien años de soledad")).toEqual(["es", "en"]);
    expect(selectWikisourceLanguages("¿Qué es el arte?")).toEqual(["es", "en"]);
    expect(selectWikisourceLanguages("Crónica")).toEqual(["es", "en"]);
    expect(selectWikisourceLanguages("吾輩は猫である")).toEqual(["ja", "en"]);
  });

  it("fans out ASCII queries to English and Indonesian Wikisource with lang-specific export URLs", async () => {
    const requestedHosts: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const parsed = new URL(String(input));
        requestedHosts.push(parsed.hostname);
        if (parsed.hostname === "en.wikisource.org") {
          return new Response(
            JSON.stringify({
              query: {
                search: [{ title: "Hikayat Hang Tuah", snippet: "Malay epic." }]
              }
            }),
            { status: 200 }
          );
        }
        if (parsed.hostname === "id.wikisource.org") {
          return new Response(
            JSON.stringify({
              query: {
                search: [
                  {
                    title: "Hikayat Hang Tuah",
                    snippet: "Karya sastra Melayu klasik."
                  },
                  {
                    title: "Sitti Nurbaya",
                    snippet: "Roman klasik Indonesia."
                  }
                ]
              }
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ query: { search: [] } }), {
          status: 200
        });
      })
    );

    const results = await searchWikisource("Hikayat Hang Tuah");
    expect(requestedHosts).toEqual(["en.wikisource.org", "id.wikisource.org"]);
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      language: "en",
      label: "EPUB · Wikisource",
      downloadUrl:
        "https://ws-export.wmcloud.org/?format=epub&lang=en&page=Hikayat_Hang_Tuah"
    });
    expect(results[1]).toMatchObject({
      language: "id",
      label: "EPUB · Wikisource (ID)",
      downloadUrl:
        "https://ws-export.wmcloud.org/?format=epub&lang=id&page=Hikayat_Hang_Tuah"
    });
    expect(results[2]).toMatchObject({
      language: "id",
      label: "EPUB · Wikisource (ID)",
      title: "Sitti Nurbaya",
      downloadUrl:
        "https://ws-export.wmcloud.org/?format=epub&lang=id&page=Sitti_Nurbaya"
    });
  });

  it("queries French, German, and Japanese Wikisource editions and emits matching lang export URLs", async () => {
    const cases: Array<{
      query: string;
      expectedHost: string;
      expectedLang: "fr" | "de" | "ja";
      hitTitle: string;
      expectedPage: string;
    }> = [
      {
        query: "Les Misérables",
        expectedHost: "fr.wikisource.org",
        expectedLang: "fr",
        hitTitle: "Les Misérables",
        expectedPage: encodeURIComponent("Les_Misérables")
      },
      {
        query: "Faust Tragödie",
        expectedHost: "de.wikisource.org",
        expectedLang: "de",
        hitTitle: "Faust (Goethe)",
        expectedPage: encodeURIComponent("Faust_(Goethe)")
      },
      {
        query: "羅生門",
        expectedHost: "ja.wikisource.org",
        expectedLang: "ja",
        hitTitle: "羅生門",
        expectedPage: encodeURIComponent("羅生門")
      }
    ];

    for (const c of cases) {
      const requestedHosts: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const host = new URL(String(input)).hostname;
          requestedHosts.push(host);
          if (host === c.expectedHost) {
            return new Response(
              JSON.stringify({
                query: { search: [{ title: c.hitTitle, snippet: "Primary hit." }] }
              }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify({ query: { search: [] } }), {
            status: 200
          });
        })
      );

      const results = await searchWikisource(c.query);
      expect(requestedHosts).toEqual([c.expectedHost, "en.wikisource.org"]);
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        format: "epub",
        source: "wikisource",
        language: c.expectedLang,
        label: `EPUB · Wikisource (${c.expectedLang.toUpperCase()})`,
        downloadUrl: `https://ws-export.wmcloud.org/?format=epub&lang=${c.expectedLang}&page=${c.expectedPage}`
      });
    }
  });

  it("caches OpenStax catalog in memory and matches books by query tokens", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: 1,
              title: "Calculus Volume 1",
              description: "<p>Differential and integral calculus.</p>",
              cover_url: "https://assets.openstax.org/cover1.jpg",
              authors: [{ name: "Gilbert Strang" }],
              high_resolution_pdf_url:
                "https://assets.openstax.org/oscms-prodcms/media/documents/Calculus_Volume_1.pdf"
            },
            {
              id: 2,
              title: "Biology 2e",
              description: "<p>Introductory biology.</p>",
              high_resolution_pdf_url:
                "https://assets.openstax.org/oscms-prodcms/media/documents/Biology2e.pdf"
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await searchOpenStax("Calculus");
    const second = await searchOpenStax("Biology");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      format: "pdf",
      source: "openstax",
      title: "Calculus Volume 1",
      authors: ["Gilbert Strang"]
    });
    expect(second).toHaveLength(1);
    expect(second[0].title).toBe("Biology 2e");
  });

  it("filters Open Textbook Library formats to approved direct PDF/EPUB URLs and caches per query", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: 10,
              title: "Open Linear Algebra",
              copyright_year: 2022,
              isbn13: "9781234567890",
              language: "eng",
              contributors: [{ first_name: "Ada", last_name: "Lovelace" }],
              formats: [
                { type: "Online", url: "https://example.edu/html-page" },
                { type: "PDF", url: "http://127.0.0.1/internal.pdf" },
                {
                  type: "PDF",
                  url: "https://open.umn.edu/opentextbooks/files/linear-algebra.pdf"
                }
              ]
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await searchOpenTextbookLibrary("Linear Algebra");
    const second = await searchOpenTextbookLibrary("linear algebra");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(first[0]).toMatchObject({
      format: "pdf",
      source: "open_textbook_library",
      title: "Open Linear Algebra",
      authors: ["Ada Lovelace"],
      isbn: "9781234567890",
      language: "en",
      downloadUrl:
        "https://open.umn.edu/opentextbooks/files/linear-algebra.pdf"
    });
  });

  it("resolves MIT OCW _pdf keys to approved ocw.mit.edu PDF URLs and skips non-_pdf entries", () => {
    expect(
      resolveMitOcwPdfUrl([
        {
          key: "courses/18-06-linear-algebra-spring-2010/resources/mit18_06_notes/",
          url: "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/resources/mit18_06_notes/"
        }
      ])
    ).toBeNull();

    expect(
      resolveMitOcwPdfUrl([
        {
          key: "courses/18-06-linear-algebra-spring-2010/resources/mit18_06_textbook_pdf/"
        }
      ])
    ).toBe(
      "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/mit18_06_textbook.pdf"
    );

    expect(
      resolveMitOcwPdfUrl([
        { url: "https://ocw.mit.edu/courses/6-001/sicp.pdf" }
      ])
    ).toBe("https://ocw.mit.edu/courses/6-001/sicp.pdf");

    expect(
      resolveMitOcwPdfUrl([
        { url: "https://evil.example.com/courses/6-001/sicp.pdf" }
      ])
    ).toBeNull();
  });

  it("caches MIT OCW Open Textbooks across calls, maps _pdf keys, and skips entries without _pdf", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              id: 101,
              title: "Linear Algebra Textbook",
              description: "<p>Complete course textbook on matrices.</p>",
              image: { url: "https://ocw.mit.edu/covers/18-06.jpg" },
              departments: [{ name: "Mathematics" }],
              topics: [{ name: "Linear Algebra" }],
              runs: [{ instructors: [{ full_name: "Gilbert Strang" }] }],
              content_files: [
                {
                  key: "courses/18-06-linear-algebra/resources/mit18_06_book_pdf/"
                }
              ]
            },
            {
              id: 102,
              title: "Broken Resource Without PDF Suffix",
              description: "<p>Linear algebra syllabus page only.</p>",
              content_files: [
                {
                  key: "courses/18-06-linear-algebra/resources/mit18_06_syllabus/"
                }
              ]
            },
            {
              id: 103,
              title: "Street-Fighting Mathematics",
              description: "<p>Educated guessing and opportunistic problem solving.</p>",
              topics: [{ name: "Applied Math" }],
              content_files: [
                {
                  key: "courses/18-098-street-fighting-math/resources/sfm_book_pdf/"
                }
              ]
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await searchMitOcw("Linear Algebra");
    const second = await searchMitOcw("Street-Fighting");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      format: "pdf",
      source: "mit_ocw",
      label: "PDF · MIT OpenCourseWare",
      title: "Linear Algebra Textbook",
      authors: ["Gilbert Strang"],
      synopsis: "Complete course textbook on matrices.",
      coverUrl: "https://ocw.mit.edu/covers/18-06.jpg",
      language: "en",
      downloadUrl:
        "https://ocw.mit.edu/courses/18-06-linear-algebra/mit18_06_book.pdf"
    });
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({
      title: "Street-Fighting Mathematics",
      authors: ["MIT OpenCourseWare"],
      downloadUrl:
        "https://ocw.mit.edu/courses/18-098-street-fighting-math/sfm_book.pdf"
    });
  });

  it("allows public HTTPS catalog domains in isApprovedRemoteEbookUrl and blocks private/HTTP addresses", () => {
    expect(
      isApprovedRemoteEbookUrl(
        "https://assets.openstax.org/oscms-prodcms/media/documents/Calculus.pdf"
      )
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl(
        "https://ws-export.wmcloud.org/?format=epub&lang=en&page=Hamlet"
      )
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl(
        "https://open.umn.edu/opentextbooks/files/book.pdf"
      )
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl(
        "https://ocw.mit.edu/courses/18-06-linear-algebra/mit18_06_book.pdf"
      )
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("https://pressbooks.edu/open-book.epub")
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("https://127.0.0.1/internal.epub")
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl("http://open.umn.edu/insecure.pdf")
    ).toBe(false);
  });
});
