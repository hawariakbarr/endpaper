import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LibgenDownloadError,
  LibgenInvalidRefError,
  parseLibgenSearchHtml,
  parseLibgenSourceRef,
  resolveLibgenBuffer,
  searchLibgen,
  setLibgenProxyFetcherForTests
} from "@/lib/ebook-sources/libgen";
import { discoverLegalEbooks } from "@/lib/ebook-discovery";

// Real row captured live from libgen.li search "verity colleen hoover" (2026-11-29).
const EPUB_ROW = `<tr> <td><a data-toggle="tooltip" data-placement="right" data-html="true" title="Add/Edit : 2024-06-01/2024-06-01; ID: 104998849<br>Colleen Hoover - Verity" href="edition.php?id=148282010">Verity <i></i></a> <nobr><span class="badge badge-primary"><a data-toggle="tooltip" data-placement="bottom" data-html="true" title="Book">b</a></span> <span class="badge badge-secondary"">f 6995732</span></nobr> </td> <td>Colleen Hoover</td> <td>Hoover Ink, Inc.</td> <td><nobr>2018</nobr></td> <td>English</td> <td>0</td> <td><nobr><a href="/file.php?id=104998849">516 kB</a></nobr></td> <td>epub</td> <td><a data-toggle="tooltip" data-placement="bottom" data-html="true" title="libgen" href="/ads.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8"><span class="badge badge-primary">1</span></a> <a data-toggle="tooltip" data-placement="bottom" data-html="true" title="Randombook" href="https://randombook.org/book/17ba04c1dd9cde1eb29d31d88e8696d8?utm_source=libgen.li"><span class="badge badge-primary">2</span></a> <a data-toggle="tooltip" data-placement="bottom" data-html="true" title="anna's archive" href="https://en.annas-archive.gl/md5/17ba04c1dd9cde1eb29d31d88e8696d8?r=Ax2w6jC"><span class="badge badge-primary">3</span></a> <a data-toggle="tooltip" data-placement="bottom" data-html="true" title="libgen.pw" href="https://libgen.pw/book/17ba04c1dd9cde1eb29d31d88e8696d8?utm_source=libgen.li"><span class="badge badge-primary">4</span></a> <a data-toggle="tooltip" data-placement="bottom" data-html="true" title="libgen.me" href="https://libgen.me/book/17ba04c1dd9cde1eb29d31d88e8696d8?utm_source=libgen.li"><span class="badge badge-primary">5</span></a> </td> </tr>`;

const PDF_ROW = `<tr> <td><a href="edition.php?id=148282011">Verity <i></i></a> <nobr><span class="badge badge-secondary"">f 5242880</span></nobr> </td> <td>Colleen Hoover</td> <td>Hoover Ink, Inc.</td> <td><nobr>2018</nobr></td> <td>English</td> <td>0</td> <td><nobr><a href="/file.php?id=104998850">5.0 MB</a></nobr></td> <td>pdf</td> <td><a title="libgen" href="/ads.php?md5=046611ec10d8b8c434e54ffabcd746dd"><span class="badge badge-primary">1</span></a> </td> </tr>`;
const MOBI_ROW = `<tr> <td><a href="edition.php?id=148282012">Verity <i></i></a> </td> <td>Colleen Hoover</td> <td>Hoover Ink, Inc.</td> <td><nobr>2018</nobr></td> <td>English</td> <td>0</td> <td><nobr><a href="/file.php?id=104998851">1.2 MB</a></nobr></td> <td>mobi</td> <td><a title="libgen" href="/ads.php?md5=e1f9c9d320aaaaaaaaaaaaaaaaaaaaaaaa"><span class="badge badge-primary">1</span></a> </td> </tr>`;

const SEARCH_HTML = `<table>${EPUB_ROW}${PDF_ROW}${MOBI_ROW}</table>`;

describe("LibGen libgen.li client", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.LIBGEN_DOMAIN = "https://libgen.li";
    delete process.env.LIBGEN_PROXY_URL;
    setLibgenProxyFetcherForTests(null);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    setLibgenProxyFetcherForTests(null);
    vi.restoreAllMocks();
  });

  describe("parseLibgenSearchHtml", () => {
    it("extracts epub and pdf rows into EbookMatch shape and drops mobi/azw3 rows", () => {
      const matches = parseLibgenSearchHtml(SEARCH_HTML);
      expect(matches).toHaveLength(2);
      expect(matches[0]).toEqual({
        format: "epub",
        source: "libgen",
        label: "LibGen · epub · 516 kB · English",
        downloadUrl: "libgen:17ba04c1dd9cde1eb29d31d88e8696d8",
        title: "Verity",
        authors: ["Colleen Hoover"],
        publishedYear: 2018,
        language: "en"
      });
      expect(matches[1].format).toBe("pdf");
      expect(matches[1].downloadUrl).toBe("libgen:046611ec10d8b8c434e54ffabcd746dd");
      expect(matches[1].language).toBe("en");
    });

    it("dedupes rows sharing the same md5 and tolerates malformed rows", () => {
      const html = `<table>${EPUB_ROW}${EPUB_ROW}<tr><td>garbage</td></tr></table>`;
      const matches = parseLibgenSearchHtml(html);
      expect(matches).toHaveLength(1);
    });
  });

  describe("parseLibgenSourceRef", () => {
    it("round-trips a valid md5 ref", () => {
      expect(parseLibgenSourceRef("libgen:17ba04c1dd9cde1eb29d31d88e8696d8")).toBe(
        "17ba04c1dd9cde1eb29d31d88e8696d8"
      );
      expect(parseLibgenSourceRef("LIBGEN:17BA04C1DD9CDE1EB29D31D88E8696D8")).toBe(
        "17ba04c1dd9cde1eb29d31d88e8696d8"
      );
    });

    it("throws LibgenInvalidRefError on malformed refs", () => {
      expect(() => parseLibgenSourceRef("zlib:116615290:f4b383")).toThrow(
        LibgenInvalidRefError
      );
      expect(() => parseLibgenSourceRef("libgen:not-an-md5")).toThrow(
        LibgenInvalidRefError
      );
      expect(() => parseLibgenSourceRef("")).toThrow(LibgenInvalidRefError);
    });
  });

  describe("searchLibgen", () => {
    it("returns [] on empty query without fetching", async () => {
      const spy = vi.fn();
      globalThis.fetch = spy;
      expect(await searchLibgen("   ")).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
    });

    it("fetches index.php, sends the query, and returns matches capped at 10", async () => {
      const spy = vi.fn(
        async (_input: RequestInfo | URL, _init?: RequestInit) =>
          new Response(SEARCH_HTML, { status: 200 })
      );
      globalThis.fetch = spy;
      const matches = await searchLibgen("verity colleen hoover", 4000);
      expect(spy).toHaveBeenCalledTimes(1);
      const [url, init] = spy.mock.calls[0];
      expect(String(url)).toContain(
        "https://libgen.li/index.php?req=verity%20colleen%20hoover"
      );
      expect(init?.signal).toBeDefined();
      expect(matches).toHaveLength(2);
    });

    it("routes requests through proxy transport when LIBGEN_PROXY_URL is set", async () => {
      process.env.LIBGEN_PROXY_URL = "socks5h://127.0.0.1:9050";
      const directSpy = vi.fn();
      globalThis.fetch = directSpy;
      const proxySpy = vi.fn(
        async (_url: string, _init: RequestInit, _proxyUrl: string) =>
          new Response(SEARCH_HTML, { status: 200 })
      );
      setLibgenProxyFetcherForTests(proxySpy);

      const matches = await searchLibgen("verity", 4000);
      expect(directSpy).not.toHaveBeenCalled();
      expect(proxySpy).toHaveBeenCalledTimes(1);
      expect(proxySpy.mock.calls[0][2]).toBe("socks5h://127.0.0.1:9050");
      expect(matches).toHaveLength(2);
    });

    it("returns [] when the response is not ok", async () => {
      globalThis.fetch = vi.fn(async () => new Response("", { status: 503 }));
      expect(await searchLibgen("verity")).toEqual([]);
    });

    it("returns [] when fetch throws (network error)", async () => {
      globalThis.fetch = vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      });
      expect(await searchLibgen("verity")).toEqual([]);
    });

    it("ranks reasonable-sized epubs (<= 8 MB) ahead of oversized epubs (> 8 MB)", async () => {
      const HUGE_EPUB_ROW = `<tr> <td><a href="edition.php?id=1">Strange Buildings</a></td> <td>Uketsu</td> <td>Pub</td> <td><nobr>2025</nobr></td> <td>English</td> <td>0</td> <td><nobr><a href="/file.php?id=1">20 MB</a></nobr></td> <td>epub</td> <td><a href="/ads.php?md5=abb18378afb139f91836ab4481fa3625">1</a></td> </tr>`;
      const BIG_EPUB_ROW = `<tr> <td><a href="edition.php?id=2">Strange Buildings</a></td> <td>Uketsu</td> <td>Pub</td> <td><nobr>2025</nobr></td> <td>English</td> <td>0</td> <td><nobr><a href="/file.php?id=2">10 MB</a></nobr></td> <td>epub</td> <td><a href="/ads.php?md5=ef60485d0168a2c9e23b6c30567cb0c5">1</a></td> </tr>`;
      const COMPACT_EPUB_ROW = `<tr> <td><a href="edition.php?id=3">Strange Buildings</a></td> <td>Uketsu</td> <td>Pub</td> <td><nobr>2025</nobr></td> <td>English</td> <td>0</td> <td><nobr><a href="/file.php?id=3">1.8 MB</a></nobr></td> <td>epub</td> <td><a href="/ads.php?md5=11111111111111111111111111111111">1</a></td> </tr>`;
      globalThis.fetch = vi.fn(
        async () =>
          new Response(`<table>${HUGE_EPUB_ROW}${BIG_EPUB_ROW}${COMPACT_EPUB_ROW}</table>`, {
            status: 200
          })
      );

      const matches = await searchLibgen("strange buildings uketsu");
      expect(matches.map((m) => m.downloadUrl)).toEqual([
        "libgen:11111111111111111111111111111111",
        "libgen:abb18378afb139f91836ab4481fa3625",
        "libgen:ef60485d0168a2c9e23b6c30567cb0c5"
      ]);
    });
  });

  describe("resolveLibgenBuffer", () => {
    it("resolves ads.php keyed get.php link, follows the CDN redirect, and returns bytes", async () => {
      const adsHtml = `<html><body><a href="get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&amp;key=5F2RNG6Y5I3RH9MD">download</a></body></html>`;
      const fileBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
      const spy = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/ads.php?md5=")) {
          return new Response(adsHtml, { status: 200 });
        }
        if (url.startsWith("https://libgen.li/get.php?")) {
          return new Response(null, {
            status: 302,
            headers: {
              location:
                "https://cdn2.booksdl.lc/get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&key=5F2RNG6Y5I3RH9MD"
            }
          });
        }
        if (url.startsWith("https://cdn2.booksdl.lc/get.php?")) {
          return new Response(fileBytes, {
            status: 200,
            headers: { "content-type": "application/octet-stream" }
          });
        }
        throw new Error(`unexpected fetch: ${url}`);
      });
      globalThis.fetch = spy;

      const resolved = await resolveLibgenBuffer(
        "libgen:17ba04c1dd9cde1eb29d31d88e8696d8"
      );
      expect(resolved.buffer).toBeInstanceOf(Buffer);
      expect([...resolved.buffer.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
      expect(resolved.format).toBe("epub");
      expect(resolved.filename).toBe("libgen-17ba04c1dd9cde1eb29d31d88e8696d8.epub");
      expect(spy).toHaveBeenCalledTimes(3);
    });

    it("blocks SSRF redirect targets pointing at private or metadata hosts", async () => {
      const adsHtml = `<a href="get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&amp;key=KEY1">dl</a>`;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/ads.php?md5=")) {
          return new Response(adsHtml, { status: 200 });
        }
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" }
        });
      });

      await expect(
        resolveLibgenBuffer("libgen:17ba04c1dd9cde1eb29d31d88e8696d8")
      ).rejects.toThrow(LibgenDownloadError);
    });

    it("throws a 150 MB limit error (not LibgenDownloadError) when Content-Length exceeds 150 MB", async () => {
      const adsHtml = `<a href="get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&amp;key=KEY1">dl</a>`;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/ads.php?md5=")) {
          return new Response(adsHtml, { status: 200 });
        }
        return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
          status: 200,
          headers: { "content-length": String(151 * 1024 * 1024) }
        });
      });

      try {
        await resolveLibgenBuffer("libgen:17ba04c1dd9cde1eb29d31d88e8696d8");
        expect.unreachable("should have rejected");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(LibgenDownloadError);
        expect((err as Error).message).toContain("150 MB");
      }
    });

    it("throws LibgenDownloadError when ads.php has no keyed get.php link", async () => {
      globalThis.fetch = vi.fn(async () =>
        new Response("<html><body>no link here</body></html>", { status: 200 })
      );
      await expect(
        resolveLibgenBuffer("libgen:17ba04c1dd9cde1eb29d31d88e8696d8")
      ).rejects.toThrow(LibgenDownloadError);
    });

    it("throws LibgenDownloadError when the CDN fetch fails", async () => {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/ads.php?md5=")) {
          return new Response(
            `<a href="get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&amp;key=K">dl</a>`,
            { status: 200 }
          );
        }
        throw new Error("CDN unreachable");
      });
      await expect(
        resolveLibgenBuffer("libgen:17ba04c1dd9cde1eb29d31d88e8696d8")
      ).rejects.toThrow(LibgenDownloadError);
    });

    it("rejects malformed refs with LibgenInvalidRefError before fetching", async () => {
      const spy = vi.fn();
      globalThis.fetch = spy;
      await expect(resolveLibgenBuffer("libgen:bogus")).rejects.toThrow(
        LibgenInvalidRefError
      );
      expect(spy).not.toHaveBeenCalled();
    });

    it("throws LibgenDownloadError when body stream stalls past stallTimeoutMs", async () => {
      const adsHtml = `<a href="get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&amp;key=KEY1">dl</a>`;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/ads.php?md5=")) {
          return new Response(adsHtml, { status: 200 });
        }
        const stalledStream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
            // Intentionally never enqueue another chunk or close
          }
        });
        return new Response(stalledStream, {
          status: 200,
          headers: { "content-length": "100000" }
        });
      });

      await expect(
        resolveLibgenBuffer("libgen:17ba04c1dd9cde1eb29d31d88e8696d8", {
          stallTimeoutMs: 60,
          bodyTimeoutMs: 500
        })
      ).rejects.toThrow(LibgenDownloadError);
    });

    it("wraps mid-stream aborted errors in LibgenDownloadError so they map to 502", async () => {
      const adsHtml = `<a href="get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&amp;key=KEY1">dl</a>`;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/ads.php?md5=")) {
          return new Response(adsHtml, { status: 200 });
        }
        const failingStream = new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.error(new Error("aborted"));
          }
        });
        return new Response(failingStream, { status: 200 });
      });

      await expect(
        resolveLibgenBuffer("libgen:17ba04c1dd9cde1eb29d31d88e8696d8")
      ).rejects.toThrow(LibgenDownloadError);
    });

    it("fails fast with LibgenDownloadError when CDN severely throttles a large file", async () => {
      const adsHtml = `<a href="get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&amp;key=KEY1">dl</a>`;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/ads.php?md5=")) {
          return new Response(adsHtml, { status: 200 });
        }
        let count = 0;
        const slowStream = new ReadableStream<Uint8Array>({
          async pull(controller) {
            await new Promise((r) => setTimeout(r, 25));
            count++;
            if (count > 20) {
              controller.close();
              return;
            }
            controller.enqueue(new Uint8Array(512));
          }
        });
        return new Response(slowStream, {
          status: 200,
          headers: { "content-length": String(10 * 1024 * 1024) }
        });
      });

      await expect(
        resolveLibgenBuffer("libgen:17ba04c1dd9cde1eb29d31d88e8696d8", {
          bodyTimeoutMs: 1000,
          stallTimeoutMs: 500,
          minThrottleProbeMs: 40
        })
      ).rejects.toThrow(/throttling/i);
    });

    it("reports download progress via onProgress callback", async () => {
      const adsHtml = `<a href="get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&amp;key=KEY1">dl</a>`;
      const chunk1 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
      const chunk2 = new Uint8Array([5, 6, 7, 8]);
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/ads.php?md5=")) {
          return new Response(adsHtml, { status: 200 });
        }
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(chunk1);
            controller.enqueue(chunk2);
            controller.close();
          }
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-length": String(chunk1.length + chunk2.length) }
        });
      });

      const events: Array<{ receivedBytes: number; totalBytes?: number }> = [];
      const resolved = await resolveLibgenBuffer(
        "libgen:17ba04c1dd9cde1eb29d31d88e8696d8",
        {
          progressIntervalMs: 0,
          onProgress: (ev) => events.push(ev)
        }
      );
      expect(resolved.buffer.length).toBe(12);
      expect(events.length).toBeGreaterThan(0);
      expect(events[events.length - 1].receivedBytes).toBe(12);
      expect(events[events.length - 1].totalBytes).toBe(12);
    });
  });

  describe("discoverLegalEbooks includes libgen", () => {
    it("includes libgen matches in the fan-out and keeps legacy sources", async () => {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("libgen.li/index.php")) {
          return new Response(SEARCH_HTML, { status: 200 });
        }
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
                      "https://www.gutenberg.org/ebooks/1342.epub3.images"
                  }
                }
              ]
            }),
            { status: 200 }
          );
        }
        return new Response("", { status: 503 });
      });

      const matches = await discoverLegalEbooks("verity colleen hoover");
      expect(matches.some((m) => m.source === "libgen")).toBe(true);
      expect(matches.some((m) => m.source === "gutendex")).toBe(true);
    });

    it("does not break other sources when libgen fetch throws", async () => {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("libgen.li")) {
          throw new Error("libgen down");
        }
        return new Response("", { status: 503 });
      });
      const matches = await discoverLegalEbooks("anything");
      expect(Array.isArray(matches)).toBe(true);
    });

    it("keeps rows <= 150 MB and filters out rows > MAX_EBOOK_BYTES in parseLibgenSearchHtml", () => {
      const html = `<table>
        <tr><td><a href="edition.php?id=1">Murakami T</a></td><td>Haruki Murakami</td><td>Pub</td><td><nobr>2021</nobr></td><td>English</td><td>0</td><td><nobr><a href="/file.php?id=1">93 MB</a></nobr></td><td>epub</td><td><a href="/ads.php?md5=a732ec1040c283c456550ddbb4c6066b">1</a></td></tr>
        <tr><td><a href="edition.php?id=2">Giant Scan</a></td><td>Haruki Murakami</td><td>Pub</td><td><nobr>2021</nobr></td><td>English</td><td>0</td><td><nobr><a href="/file.php?id=2">195 MB</a></nobr></td><td>pdf</td><td><a href="/ads.php?md5=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb">1</a></td></tr>
      </table>`;
      const parsed = parseLibgenSearchHtml(html);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].downloadUrl).toBe("libgen:a732ec1040c283c456550ddbb4c6066b");
    });
  });
});
