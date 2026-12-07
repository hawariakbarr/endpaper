import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isApprovedRemoteEbookUrl } from "@/lib/ebook-storage";
import {
  clearOpenCatalogCaches,
  searchInternetArchive,
  searchOpenStax,
  searchOpenTextbookLibrary,
  searchWikisource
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
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            query: {
              search: [
                {
                  title: "The Prince (Machiavelli)",
                  snippet: "Political treatise by <span>Niccolo</span> Machiavelli."
                }
              ]
            }
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );

    const results = await searchWikisource("The Prince");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      format: "epub",
      source: "wikisource",
      title: "The Prince (Machiavelli)",
      downloadUrl:
        "https://ws-export.wmcloud.org/?format=epub&lang=en&page=The_Prince_(Machiavelli)",
      synopsis: "Political treatise by Niccolo Machiavelli."
    });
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
                { type: "PDF", url: "https://untrusted.example.com/book.pdf" },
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

  it("allows newly added official catalog domains in isApprovedRemoteEbookUrl", () => {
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
      isApprovedRemoteEbookUrl("https://evil.example.com/malware.epub")
    ).toBe(false);
  });
});
