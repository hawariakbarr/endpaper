import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ZlibAuthError,
  ZlibInvalidRefError,
  ZlibQuotaError,
  parseZlibSearchPayload,
  parseZlibSourceRef,
  resolveZlibBuffer,
  searchZlib
} from "@/lib/ebook-sources/zlib";
import { discoverLegalEbooks } from "@/lib/ebook-discovery";

const REAL_SHAPED_SEARCH_FIXTURE = {
  success: 1,
  books: [
    {
      id: 4965135,
      title: "Verity",
      author: "Colleen Hoover",
      year: 2021,
      cover:
        "https://s3proxy-alp2-covers.cdn-zlib.sk/covers299/collections/foreignfiction/93ab0b23ec9094df8ad107c2f3affd66a68c8ffad7222fe0fc7c0109154c220c.jpg",
      filesize: 529980,
      filesizeString: "518 KB",
      extension: "epub",
      md5: "94d79e727d010986bd00d5473efd6e41",
      hash: "4f8aae"
    },
    {
      id: 8888001,
      title: "Verity (Kindle Edition)",
      author: "Colleen Hoover",
      year: 2021,
      cover: "https://s3proxy-alp2-covers.cdn-zlib.sk/covers299/sample.jpg",
      filesize: 912000,
      filesizeString: "891 KB",
      extension: "mobi",
      md5: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      hash: "1a2b3c"
    },
    {
      id: 116615290,
      title: "Verity",
      author: "Colleen Hoover",
      year: 2022,
      cover: "/img/cover-not-exists.png",
      filesize: 1344353,
      filesizeString: "1.28 MB",
      extension: "pdf",
      md5: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      hash: "f4b383"
    },
    {
      id: 9999999,
      title: "Missing Hash Book",
      author: "Someone",
      year: 2020,
      extension: "epub",
      filesizeString: "1.0 MB"
    }
  ]
};

describe("Z-Library EAPI client", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let tempSessionPath: string;

  beforeEach(async () => {
    process.env = { ...originalEnv };
    delete process.env.ZLIB_EMAIL;
    delete process.env.ZLIB_PASSWORD;
    process.env.ZLIB_DOMAIN = "https://z-lib.gd";
    tempSessionPath = path.join(
      os.tmpdir(),
      `zlib-session-test-${Date.now()}-${Math.random().toString(16).slice(2)}.json`
    );
    process.env.ZLIB_SESSION_CACHE_PATH = tempSessionPath;
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    await fs.unlink(tempSessionPath).catch(() => undefined);
  });

  describe("parseZlibSearchPayload", () => {
    it("filters out non-epub/pdf formats and incomplete rows, and maps valid books to EbookMatch", () => {
      const matches = parseZlibSearchPayload(REAL_SHAPED_SEARCH_FIXTURE);

      expect(matches).toHaveLength(2);
      expect(matches[0]).toEqual({
        format: "epub",
        source: "zlib",
        label: "Z-Library · epub · 518 KB",
        downloadUrl: "zlib:4965135:4f8aae",
        title: "Verity",
        authors: ["Colleen Hoover"],
        publishedYear: 2021,
        coverUrl:
          "https://s3proxy-alp2-covers.cdn-zlib.sk/covers299/collections/foreignfiction/93ab0b23ec9094df8ad107c2f3affd66a68c8ffad7222fe0fc7c0109154c220c.jpg"
      });
      expect(matches[1]).toEqual({
        format: "pdf",
        source: "zlib",
        label: "Z-Library · pdf · 1.28 MB",
        downloadUrl: "zlib:116615290:f4b383",
        title: "Verity",
        authors: ["Colleen Hoover"],
        publishedYear: 2022
      });
    });

    it("extracts and normalizes the language field into the match", () => {
      const matches = parseZlibSearchPayload({
        success: 1,
        books: [
          {
            id: 4965135,
            hash: "4f8aae",
            title: "Verity",
            author: "Colleen Hoover",
            extension: "epub",
            filesizeString: "518 KB",
            year: 2018,
            language: "English"
          },
          {
            id: 4965136,
            hash: "b1c2d3",
            title: "Der Alchemist",
            author: "Paulo Coelho",
            extension: "epub",
            filesizeString: "900 KB",
            year: 1996,
            language: "de"
          }
        ]
      });
      expect(matches[0].language).toBe("en");
      expect(matches[0].label).toBe("Z-Library · epub · 518 KB · English");
      expect(matches[1].language).toBe("de");
      expect(matches[1].label).toBe("Z-Library · epub · 900 KB · German");
    });

    it("leaves language undefined when the source omits it", () => {
      const matches = parseZlibSearchPayload({
        success: 1,
        books: [
          {
            id: 4965137,
            hash: "e4f5a6",
            title: "No Language Book",
            author: "X",
            extension: "epub",
            filesizeString: "1 KB",
            year: 2020
          }
        ]
      });
      expect(matches[0].language).toBeUndefined();
      expect(matches[0].label).toBe("Z-Library · epub · 1 KB");
    });

    it("returns empty array for malformed or non-object payloads", () => {
      expect(parseZlibSearchPayload(null)).toEqual([]);
      expect(parseZlibSearchPayload({})).toEqual([]);
      expect(parseZlibSearchPayload({ success: 0 })).toEqual([]);
    });
  });

  describe("parseZlibSourceRef", () => {
    it("round-trips valid zlib:<id>:<hash> references", () => {
      const parsed = parseZlibSourceRef("zlib:116615290:f4b383");
      expect(parsed).toEqual({ id: "116615290", hash: "f4b383" });
      expect(`zlib:${parsed.id}:${parsed.hash}`).toBe("zlib:116615290:f4b383");
    });

    it("throws ZlibInvalidRefError on malformed references", () => {
      for (const bad of [
        "",
        "welib:94d79e727d010986bd00d5473efd6e41",
        "zlib:notanumber:f4b383",
        "zlib:116615290",
        "zlib:116615290:../bad",
        "zlib:116615290:f4b383:extra"
      ]) {
        expect(() => parseZlibSourceRef(bad)).toThrow(ZlibInvalidRefError);
      }
    });
  });

  describe("searchZlib", () => {
    it("searches anonymously without credentials and sends source: android form-urlencoded", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(REAL_SHAPED_SEARCH_FIXTURE), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        })
      );
      globalThis.fetch = fetchMock as typeof fetch;

      const results = await searchZlib("verity");

      expect(results).toHaveLength(2);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://z-lib.gd/eapi/book/search");
      expect(init.method).toBe("POST");
      const headers = new Headers(init.headers);
      expect(headers.get("source")).toBe("android");
      expect(headers.get("content-type")).toContain(
        "application/x-www-form-urlencoded"
      );
      expect(String(init.body)).toContain("message=verity");
      expect(String(init.body)).toContain("order=popular");
      expect(String(init.body)).toContain("extensions%5B%5D=epub");
      expect(String(init.body)).toContain("extensions%5B%5D=pdf");
    });

    it("cleans MARC/bracketed author noise so Harry Potter Z-Library EPUBs attach to Open Library cards", async () => {
      const matches = parseZlibSearchPayload({
        success: 1,
        books: [
          {
            id: 70001,
            hash: "abc123",
            title: "Harry Potter & the Goblet of Fire",
            author: "J.K. Rowling [Potter, Harry & Fire, the Goblet of]",
            extension: "epub",
            filesizeString: "1.79 MB",
            language: "English"
          },
          {
            id: 70002,
            hash: "def456",
            title: "Harry Potter and the Philosopher's Stone #1",
            author: "Rowling, J. K., author",
            extension: "epub",
            filesizeString: "761 KB",
            language: "English"
          }
        ]
      });
      expect(matches[0].authors).toEqual(["J.K. Rowling"]);
      expect(matches[1].authors).toEqual(["Rowling, J. K."]);
    });

    it("degrades silently to [] on network error", async () => {
      globalThis.fetch = vi
        .fn()
        .mockRejectedValue(new Error("network down")) as typeof fetch;

      await expect(searchZlib("verity")).resolves.toEqual([]);
    });
  });

  describe("resolveZlibBuffer", () => {
    it("re-logs in once on Please login and downloads CDN bytes without cookies", async () => {
      process.env.ZLIB_EMAIL = "user@example.com";
      process.env.ZLIB_PASSWORD = "secret";

      // Seed a stale cached session so the first /file call triggers re-login
      await fs.writeFile(
        tempSessionPath,
        JSON.stringify({
          userid: "111",
          userkey: "stale-key",
          domain: "https://z-lib.gd",
          email: "user@example.com",
          savedAt: Date.now(),
          expiresAt: Date.now() + 3600_000
        })
      );

      const fakeEpub = Buffer.concat([
        Buffer.from([0x50, 0x4b, 0x03, 0x04]),
        Buffer.from("fake-epub-content-bytes")
      ]);

      const calls: Array<{ url: string; headers: Headers }> = [];
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        calls.push({ url, headers });

        if (url.endsWith("/eapi/user/profile")) {
          if (headers.get("cookie")?.includes("stale-key")) {
            return new Response(
              JSON.stringify({ success: 0, error: "Please login" }),
              { status: 200 }
            );
          }
          return new Response(
            JSON.stringify({
              success: 1,
              user: { downloads_today: 2, downloads_limit: 10 }
            }),
            { status: 200 }
          );
        }

        if (url.endsWith("/eapi/user/login")) {
          return new Response(
            JSON.stringify({
              success: 1,
              user: { id: 222, remix_userkey: "fresh-key" }
            }),
            { status: 200 }
          );
        }

        if (url.includes("/eapi/book/116615290/f4b383/file")) {
          return new Response(
            JSON.stringify({
              success: 1,
              file: {
                downloadLink:
                  "https://cdl.ncdn.ec/dl/verity.epub?expires=1799999999",
                extension: "epub",
                description: "Verity (Colleen Hoover)"
              }
            }),
            { status: 200 }
          );
        }

        if (url.startsWith("https://cdl.ncdn.ec/")) {
          return new Response(new Uint8Array(fakeEpub), {
            status: 200,
            headers: { "Content-Type": "application/epub+zip" }
          });
        }

        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const result = await resolveZlibBuffer("zlib:116615290:f4b383");

      expect(result.format).toBe("epub");
      expect(result.buffer.equals(fakeEpub)).toBe(true);
      const cdnCall = calls.find((c) => c.url.startsWith("https://cdl.ncdn.ec/"));
      expect(cdnCall).toBeDefined();
      expect(cdnCall?.headers.get("cookie")).toBeNull();
    });

    it("throws ZlibQuotaError when daily downloads_today reaches downloads_limit", async () => {
      process.env.ZLIB_EMAIL = "user@example.com";
      process.env.ZLIB_PASSWORD = "secret";

      await fs.writeFile(
        tempSessionPath,
        JSON.stringify({
          userid: "222",
          userkey: "fresh-key",
          domain: "https://z-lib.gd",
          email: "user@example.com",
          savedAt: Date.now(),
          expiresAt: Date.now() + 3600_000
        })
      );

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/eapi/user/profile")) {
          return new Response(
            JSON.stringify({
              success: 1,
              user: { downloads_today: 10, downloads_limit: 10 }
            }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      await expect(resolveZlibBuffer("zlib:116615290:f4b383")).rejects.toThrow(
        ZlibQuotaError
      );
    });

    it("surfaces ZlibAuthError immediately without retrying on Authorization failed", async () => {
      process.env.ZLIB_EMAIL = "user@example.com";
      process.env.ZLIB_PASSWORD = "wrong";

      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ success: 0, error: "Authorization failed" }),
          { status: 200 }
        )
      );
      globalThis.fetch = fetchMock as typeof fetch;

      await expect(resolveZlibBuffer("zlib:116615290:f4b383")).rejects.toThrow(
        ZlibAuthError
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("maps HTTP 403 with daily limit message to ZlibQuotaError instead of retrying login", async () => {
      process.env.ZLIB_EMAIL = "user@example.com";
      process.env.ZLIB_PASSWORD = "secret";

      await fs.writeFile(
        tempSessionPath,
        JSON.stringify({
          userid: "222",
          userkey: "fresh-key",
          domain: "https://z-lib.gd",
          email: "user@example.com",
          savedAt: Date.now(),
          expiresAt: Date.now() + 3600_000
        })
      );

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/eapi/user/profile")) {
          return new Response(
            JSON.stringify({
              success: 1,
              user: { downloads_today: 9, downloads_limit: 10 }
            }),
            { status: 200 }
          );
        }
        if (url.includes("/eapi/book/116615290/f4b383/file")) {
          return new Response(
            JSON.stringify({ success: 0, error: "Daily download limit reached" }),
            { status: 403 }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      await expect(resolveZlibBuffer("zlib:116615290:f4b383")).rejects.toThrow(
        ZlibQuotaError
      );
    });
  });

  describe("discoverLegalEbooks graceful degradation", () => {
    it("still returns legacy sources when Z-Lib has wrong password/fails and WeLib fails", async () => {
      process.env.ZLIB_PASSWORD = "wrong-password";
      process.env.WELIB_COOKIE = "session=dead";

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("gutendex.com")) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 1342,
                  title: "Pride and Prejudice",
                  authors: [{ name: "Austen, Jane" }],
                  formats: {
                    "application/epub+zip":
                      "https://www.gutenberg.org/ebooks/1342.epub.images"
                  }
                }
              ]
            }),
            { status: 200 }
          );
        }
        if (url.includes("z-lib.gd") || url.includes("welib.gl")) {
          throw new Error("upstream unreachable");
        }
        return new Response("", { status: 500 });
      }) as typeof fetch;

      const results = await discoverLegalEbooks("Pride and Prejudice");
      expect(results.some((m) => m.source === "gutendex")).toBe(true);
      expect(results.some((m) => m.source === "zlib")).toBe(false);
      expect(results.some((m) => m.source === "welib")).toBe(false);
    });

    it("keeps illustrated books <= 150 MB and filters out results > MAX_EBOOK_BYTES", () => {
      const parsed = parseZlibSearchPayload({
        success: 1,
        books: [
          {
            id: 86069616,
            hash: "fc7496",
            title: "Murakami T",
            author: "Haruki Murakami",
            extension: "epub",
            filesize: 97853235,
            filesizeString: "93.32 MB",
            language: "English"
          },
          {
            id: 99999999,
            hash: "aa11bb",
            title: "Huge Art Omnibus",
            author: "Haruki Murakami",
            extension: "pdf",
            filesize: 185 * 1024 * 1024,
            filesizeString: "185.0 MB",
            language: "English"
          }
        ]
      });
      expect(parsed).toHaveLength(1);
      expect(parsed[0].downloadUrl).toBe("zlib:86069616:fc7496");
    });
  });
});
