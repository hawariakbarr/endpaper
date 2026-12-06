import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WeLibCookieExpiredError,
  WeLibDownloadError,
  WeLibInvalidRefError,
  WeLibRateLimitError,
  type WelibProgressEvent,
  parseFlaskSessionFlashes,
  parseWelibDownloadToken,
  parseWelibSearchHtml,
  parseWelibSlowDownloadPage,
  parseWelibSourceRef,
  resolveWelibBuffer,
  searchWelib
} from "@/lib/ebook-sources/welib";

// Trimmed real WeLib search cards captured from welib.gl/search?q=test
const REAL_SEARCH_HTML_FIXTURE = `
<div class="block px-2 md:px-5 py-4 book-card border-b">
  <div class="flex flex-wrap">
    <div class="w-20 h-[7.5rem]">
      <a href="/md5/0a3ab92283342e3eb5838b707f6cca2b" target="_top">
        <img src="https://img.y-cdn-y.com/covers/proxy?url=https%3A%2F%2Fs3proxy.cdn-zlib.sk%2Fcover1.jpg&amp;md5=0a3ab92283342e3eb5838b707f6cca2b&amp;key=abc"
             data-title="Grokking Continuous Delivery"
             data-author="Christie Wilson" />
      </a>
    </div>
    <div class="flex-1 min-w-0">
      <a href="/md5/0a3ab92283342e3eb5838b707f6cca2b" target="_top">
        <h2 class="font-semibold text-md">Grokking Continuous Delivery</h2>
      </a>
      <p class="text-sm">
        <a href="/search?q=Christie%20Wilson" rel="nofollow">Christie Wilson</a>
      </p>
      <div class="mb-1 overflow-x-auto whitespace-nowrap">
        <span class="text-gray-800 font-semibold text-sm uppercase">epub · PDF</span>
        <span class="text-gray-800 font-semibold text-sm">· English</span>
        <span class="text-gray-800 font-semibold text-sm">· 2022</span>
        <span class="text-gray-800 font-semibold text-sm">· 26.5 MB</span>
      </div>
    </div>
  </div>
</div>

<div class="block px-2 md:px-5 py-4 book-card border-b">
  <div class="flex flex-wrap">
    <div class="w-20 h-[7.5rem]">
      <a href="/md5/89548d15c6d8800354759e8ec63c1da0" target="_top">
        <img src="https://img.y-cdn-y.com/covers/proxy?url=https%3A%2F%2Fs3proxy.cdn-zlib.sk%2Fcover2.jpg&amp;md5=89548d15c6d8800354759e8ec63c1da0&amp;key=def"
             data-title="Grokking Continuous Delivery"
             data-author="Christie Wilson" />
      </a>
    </div>
    <div class="flex-1 min-w-0">
      <a href="/md5/89548d15c6d8800354759e8ec63c1da0" target="_top">
        <h2 class="font-semibold text-md">Grokking Continuous Delivery</h2>
      </a>
      <p class="text-sm">
        <a href="/search?q=Christie%20Wilson" rel="nofollow">Christie Wilson</a>
      </p>
      <div class="mb-1 overflow-x-auto whitespace-nowrap">
        <span class="text-gray-800 font-semibold text-sm uppercase">pdf</span>
        <span class="text-gray-800 font-semibold text-sm">· English</span>
        <span class="text-gray-800 font-semibold text-sm">· 2022</span>
        <span class="text-gray-800 font-semibold text-sm">· 30.2 MB</span>
      </div>
    </div>
  </div>
</div>

<div class="block px-2 md:px-5 py-4 book-card border-b">
  <div class="flex flex-wrap">
    <div class="flex-1 min-w-0">
      <a href="/md5/5d9370f3757af25875c84b659e712a6e" target="_top">
        <h2 class="font-semibold text-md">Survival Aptitude Test: Fury</h2>
      </a>
      <p class="text-sm">
        <a href="/search?q=Sheriff%2C%20Mike" rel="nofollow">Sheriff, Mike</a>
      </p>
      <div class="mb-1 overflow-x-auto whitespace-nowrap">
        <span class="text-gray-800 font-semibold text-sm uppercase">mobi · PDF</span>
        <span class="text-gray-800 font-semibold text-sm">· English</span>
        <span class="text-gray-800 font-semibold text-sm">· 2017</span>
        <span class="text-gray-800 font-semibold text-sm">· 0.8 MB</span>
      </div>
    </div>
  </div>
</div>
`;

const REAL_COUNTDOWN_SNIPPET = `
<div class="mb-4 dark:text-slate-100 font-bold text-xl">
  Please wait <span  class="js-partner-countdown">30</span> seconds to download this file.
</div>
`;

// Real y-cdn-y.com/hs7 link captured in .scratch/welib-download.har (with &amp; added to test unescaping)
const REAL_FINAL_LINK_SNIPPET = `
<div class="mb-4 text-xl font-bold">
  <p class="mb-2">
    <a href="https://y-cdn-y.com/hs7/zlib3/annas_archive_data__aacid__zlib3_files__20230809T191245Z--20230809T191246Z/aacid__zlib3_files__20230809T191245Z__25418032__g2VUzACremyWTmHmetTmNn~/1795905328.s-sNC7s9AAZZSxTooQ5JnQ/86aa9e675263d9b2a9400d56ae0565a9/The%20Alchemist%20--%20Paulo%20Coelho%20--%20%28%20WeLib.gl%20%29.epub?dl=1&amp;token=abc" class="js-partner-download-link">📚 Download ( EPUB )</a>
  </p>
</div>
`;

describe("WeLib client", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.WELIB_COOKIE =
      "aa_account_id2=acct1; user_id=42; download_token=tok1; session=init_sess";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe("parseWelibSourceRef", () => {
    it("parses valid welib:<32hex> refs", () => {
      expect(parseWelibSourceRef("welib:86aa9e675263d9b2a9400d56ae0565a9")).toBe(
        "86aa9e675263d9b2a9400d56ae0565a9"
      );
    });

    it("throws WeLibInvalidRefError on malformed refs", () => {
      for (const bad of [
        "",
        "zlib:123:abcdef",
        "welib:not-an-md5",
        "welib:86aa9e675263d9b2a9400d56ae0565a9/extra"
      ]) {
        expect(() => parseWelibSourceRef(bad)).toThrow(WeLibInvalidRefError);
      }
    });
  });

  describe("parseWelibSearchHtml", () => {
    it("extracts one EbookMatch per md5 (epub or native pdf) and skips mobi cards", () => {
      const matches = parseWelibSearchHtml(REAL_SEARCH_HTML_FIXTURE);

      expect(matches).toHaveLength(2);
      expect(matches[0]).toEqual({
        format: "epub",
        source: "welib",
        label: "WeLib · epub · 26.5 MB · English",
        downloadUrl: "welib:0a3ab92283342e3eb5838b707f6cca2b",
        title: "Grokking Continuous Delivery",
        authors: ["Christie Wilson"],
        publishedYear: 2022,
        language: "en",
        coverUrl:
          "https://img.y-cdn-y.com/covers/proxy?url=https%3A%2F%2Fs3proxy.cdn-zlib.sk%2Fcover1.jpg&md5=0a3ab92283342e3eb5838b707f6cca2b&key=abc"
      });
      expect(matches[1]).toEqual({
        format: "pdf",
        source: "welib",
        label: "WeLib · pdf · 30.2 MB · English",
        downloadUrl: "welib:89548d15c6d8800354759e8ec63c1da0",
        title: "Grokking Continuous Delivery",
        authors: ["Christie Wilson"],
        publishedYear: 2022,
        language: "en",
        coverUrl:
          "https://img.y-cdn-y.com/covers/proxy?url=https%3A%2F%2Fs3proxy.cdn-zlib.sk%2Fcover2.jpg&md5=89548d15c6d8800354759e8ec63c1da0&key=def"
      });
    });
  });

  describe("parseWelibSearchHtml language token", () => {
    it("normalizes slashed language names like Persian/Farsi and omits language when absent", () => {
      const html = `
<div class="book-card"><a href="/md5/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"><h2>Farsi Book</h2></a>
  <div class="overflow-x-auto"><span>epub</span><span>· Persian/Farsi</span><span>· 2019</span><span>· 1.1 MB</span></div></div>
<div class="book-card"><a href="/md5/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"><h2>Untagged Book</h2></a>
  <div class="overflow-x-auto"><span>epub</span><span>· 2019</span><span>· 1.1 MB</span></div></div>`;
      const matches = parseWelibSearchHtml(html);
      expect(matches).toHaveLength(2);
      expect(matches[0].language).toBe("fa");
      expect(matches[1].language).toBeUndefined();
    });
  });

  describe("parseWelibSlowDownloadPage", () => {
    it("detects countdown page and extracts waitSeconds", () => {
      expect(parseWelibSlowDownloadPage(REAL_COUNTDOWN_SNIPPET)).toEqual({
        type: "countdown",
        waitSeconds: 30
      });
    });

    it("detects final y-cdn-y.com/hs7 link and unescapes &amp;", () => {
      expect(parseWelibSlowDownloadPage(REAL_FINAL_LINK_SNIPPET)).toEqual({
        type: "final",
        url: "https://y-cdn-y.com/hs7/zlib3/annas_archive_data__aacid__zlib3_files__20230809T191245Z--20230809T191246Z/aacid__zlib3_files__20230809T191245Z__25418032__g2VUzACremyWTmHmetTmNn~/1795905328.s-sNC7s9AAZZSxTooQ5JnQ/86aa9e675263d9b2a9400d56ae0565a9/The%20Alchemist%20--%20Paulo%20Coelho%20--%20%28%20WeLib.gl%20%29.epub?dl=1&token=abc"
      });
    });

    it("returns redirected_to_md5 when neither countdown nor final link is present", () => {
      expect(
        parseWelibSlowDownloadPage("<html><body><h1>The Alchemist</h1></body></html>")
      ).toEqual({ type: "redirected_to_md5" });
    });
  });

  describe("searchWelib", () => {
    it("returns [] without calling fetch when WELIB_COOKIE is unset", async () => {
      delete process.env.WELIB_COOKIE;
      const fetchMock = vi.fn();
      globalThis.fetch = fetchMock as typeof fetch;

      await expect(searchWelib("alchemist")).resolves.toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("returns [] silently when redirected to /verify_captcha", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { location: "/verify_captcha?next=/search" }
        })
      ) as typeof fetch;

      await expect(searchWelib("alchemist")).resolves.toEqual([]);
    });

    it("prefers epub over pdf and caps at 10 results", async () => {
      const pdfCards = Array.from({ length: 8 }, (_, i) => {
        const md5 = `1${String(i).padStart(31, "0")}`;
        return `<div class="book-card"><a href="/md5/${md5}"><h2>PDF ${i}</h2></a><div class="mb-1 overflow-x-auto whitespace-nowrap"><span>pdf</span><span>· 2.0 MB</span></div></div>`;
      }).join("\n");
      const epubCards = Array.from({ length: 5 }, (_, i) => {
        const md5 = `2${String(i).padStart(31, "0")}`;
        return `<div class="book-card"><a href="/md5/${md5}"><h2>EPUB ${i}</h2></a><div class="mb-1 overflow-x-auto whitespace-nowrap"><span>epub · PDF</span><span>· 1.5 MB</span></div></div>`;
      }).join("\n");

      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(pdfCards + "\n" + epubCards, { status: 200 })
      ) as typeof fetch;

      const results = await searchWelib("books");
      expect(results).toHaveLength(10);
      expect(results.slice(0, 5).every((m) => m.format === "epub")).toBe(true);
      expect(results.slice(5).every((m) => m.format === "pdf")).toBe(true);
    });
  });

  describe("parseWelibDownloadToken", () => {
    it("extracts inline JS download_token from /md5 page HTML", () => {
      const md5Html = `<script>var expiration = new Date(); document.cookie = 'download_token=FUDL8J4JJ9XZ;path=/;expires=' + expiration.toUTCString();</script>`;
      expect(parseWelibDownloadToken(md5Html)).toBe("FUDL8J4JJ9XZ");
      expect(parseWelibDownloadToken("<html><body>No token</body></html>")).toBeNull();
    });
  });

  describe("resolveWelibBuffer", () => {
    it("throws WeLibCookieExpiredError immediately when /md5 redirects to /verify_captcha", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { location: "/verify_captcha" }
        })
      );
      globalThis.fetch = fetchMock as typeof fetch;

      await expect(
        resolveWelibBuffer("86aa9e675263d9b2a9400d56ae0565a9", {
          sleepFn: async () => undefined
        })
      ).rejects.toThrow(WeLibCookieExpiredError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("fetches /md5 first for fresh download_token, sends Referer, follows countdown, emits stages, and downloads cookieless", async () => {
      const fakeEpub = Buffer.concat([
        Buffer.from([0x50, 0x4b, 0x03, 0x04]),
        Buffer.from("welib-alchemist-epub")
      ]);
      const sleeps: number[] = [];
      const stages: WelibProgressEvent[] = [];
      const requests: Array<{ url: string; cookie: string | null; referer: string | null }> = [];
      let slowCall = 0;

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        requests.push({
          url,
          cookie: headers.get("cookie"),
          referer: headers.get("referer")
        });

        if (url.endsWith("/md5/86aa9e675263d9b2a9400d56ae0565a9")) {
          return new Response(
            `<script>document.cookie = 'download_token=FRESHTOKEN99;path=/';</script>`,
            {
              status: 200,
              headers: {
                "set-cookie": "session=md5_sess_1; Path=/; HttpOnly"
              }
            }
          );
        }

        if (url.includes("/slow_download/86aa9e675263d9b2a9400d56ae0565a9/0/0")) {
          slowCall++;
          if (slowCall === 1) {
            return new Response(REAL_COUNTDOWN_SNIPPET, {
              status: 200,
              headers: {
                "set-cookie": "session=refreshed_sess_2; Path=/; HttpOnly"
              }
            });
          }
          return new Response(REAL_FINAL_LINK_SNIPPET, { status: 200 });
        }

        if (url.startsWith("https://y-cdn-y.com/hs7/")) {
          return new Response(new Uint8Array(fakeEpub), {
            status: 200,
            headers: { "Content-Type": "application/octet-stream" }
          });
        }

        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const result = await resolveWelibBuffer("welib:86aa9e675263d9b2a9400d56ae0565a9", {
        sleepFn: async (ms) => {
          sleeps.push(ms);
        },
        onProgress: (ev) => stages.push(ev)
      });

      expect(result.format).toBe("epub");
      expect(result.buffer.equals(fakeEpub)).toBe(true);
      expect(sleeps).toEqual([32_000]);
      expect(stages.slice(0, 3)).toEqual([
        { stage: "fetching_token" },
        { stage: "waiting_countdown", waitSeconds: 32 },
        { stage: "downloading" }
      ]);
      expect(stages[stages.length - 1]).toMatchObject({
        stage: "downloading",
        receivedBytes: fakeEpub.length
      });
      // Request 0 = /md5, Request 1 = slow_download #1 (carries fresh download_token + Referer)
      expect(requests[0].url).toBe("https://welib.gl/md5/86aa9e675263d9b2a9400d56ae0565a9");
      expect(requests[1].cookie).toContain("download_token=FRESHTOKEN99");
      expect(requests[1].cookie).toContain("session=md5_sess_1");
      expect(requests[1].referer).toBe("https://welib.gl/md5/86aa9e675263d9b2a9400d56ae0565a9");
      // Request 2 = slow_download #2 carries refreshed session cookie
      expect(requests[2].cookie).toContain("session=refreshed_sess_2");
      expect(requests[2].cookie).toContain("download_token=FRESHTOKEN99");
      // Request 3 = final y-cdn-y GET sends NO cookies
      expect(requests[3].cookie).toBeNull();
    });

    it("fails after three consecutive non-final slow_download responses and re-fetches /md5 token on retry", async () => {
      const sleeps: number[] = [];
      let md5Calls = 0;
      globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/md5/86aa9e675263d9b2a9400d56ae0565a9")) {
          md5Calls++;
          return new Response(
            `<script>document.cookie = 'download_token=TOK${md5Calls};path=/';</script>`,
            { status: 200 }
          );
        }
        return new Response(null, {
          status: 302,
          headers: { location: "/md5/86aa9e675263d9b2a9400d56ae0565a9" }
        });
      }) as typeof fetch;

      await expect(
        resolveWelibBuffer("86aa9e675263d9b2a9400d56ae0565a9", {
          sleepFn: async (ms) => {
            sleeps.push(ms);
          }
        })
      ).rejects.toThrow(WeLibDownloadError);
      expect(sleeps).toEqual([60_000, 60_000]);
      expect(md5Calls).toBe(3);
    });

    it("parses Flask compressed session _flashes and fails fast with WeLibRateLimitError (0 sleeps) on hourly limit 302", async () => {
      const flashPayload = JSON.stringify({
        _flashes: [
          {
            " t": [
              "warning",
              "⚠️ Free accounts can download up to 1 file per hour to keep things running smoothly for everyone. Please wait until your next hour begins before downloading again, or <a href=\"/donate\">become a member</a> for instant access anytime."
            ]
          }
        ]
      });
      const compressed = zlib.deflateSync(Buffer.from(flashPayload, "utf8"));
      const flaskCookie = `.${compressed.toString("base64url")}.awsqfA.fake-sig`;

      const parsedFlashes = parseFlaskSessionFlashes(flaskCookie);
      expect(parsedFlashes).toHaveLength(1);
      expect(parsedFlashes[0]).toContain("Free accounts can download up to 1 file per hour");
      expect(parsedFlashes[0]).not.toContain("<a ");

      const sleeps: number[] = [];
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/md5/86aa9e675263d9b2a9400d56ae0565a9")) {
          return new Response(
            `<script>document.cookie = 'download_token=TOK123456789;path=/';</script>`,
            { status: 200 }
          );
        }
        return new Response(null, {
          status: 302,
          headers: {
            location: "/md5/86aa9e675263d9b2a9400d56ae0565a9",
            "set-cookie": `session=${flaskCookie}; Path=/; HttpOnly`
          }
        });
      });
      globalThis.fetch = fetchMock as typeof fetch;

      await expect(
        resolveWelibBuffer("86aa9e675263d9b2a9400d56ae0565a9", {
          sleepFn: async (ms) => {
            sleeps.push(ms);
          }
        })
      ).rejects.toThrow(WeLibRateLimitError);

      expect(sleeps).toEqual([]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("keeps illustrated books <= 150 MB and filters out cards > MAX_EBOOK_BYTES", () => {
      const html = `
        <div class="book-card">
          <a href="/md5/a732ec1040c283c456550ddbb4c6066b"><h2>Murakami T : The T-Shirts I Love</h2></a>
          <a href="/search?q=Haruki">Haruki Murakami</a>
          <div class="overflow-x-auto"><span>epub</span><span>97.7 MB</span><span>English</span></div>
        </div>
        <div class="book-card">
          <a href="/md5/ffffffffffffffffffffffffffffffff"><h2>Oversized Scan</h2></a>
          <a href="/search?q=Haruki">Haruki Murakami</a>
          <div class="overflow-x-auto"><span>pdf</span><span>182.4 MB</span><span>English</span></div>
        </div>
      `;
      const parsed = parseWelibSearchHtml(html);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].downloadUrl).toBe("welib:a732ec1040c283c456550ddbb4c6066b");
    });
  });
});
