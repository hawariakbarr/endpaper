import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BROWSER_UA,
  OceanOfPdfDownloadError,
  OceanOfPdfInvalidRefError,
  OceanOfPdfMagicBytesError,
  OceanOfPdfNoDownloadUrlError,
  OceanOfPdfNoInterstitialError,
  OceanOfPdfSizeExceededError,
  parseOceanOfPdfBookUrl,
  resetOceanOfPdfRateLimiterForTests,
  resolveOceanOfPdfBuffer,
  searchOceanOfPdf,
  type OceanOfPdfProgressEvent
} from "@/lib/ebook-sources/oceanofpdf";
import {
  MAX_EBOOK_BYTES,
  isAllowedEbookHost,
  isApprovedRemoteEbookUrl
} from "@/lib/ebook-storage";
import {
  attachEbookMatchesToCandidates,
  discoverLegalEbooks,
  isOceanOfPdfEnabled,
  promoteUnmatchedLegalMatches
} from "@/lib/ebook-discovery";
import {
  getRemoteAttachJob,
  mapAttachError,
  resetAttachJobsForTests,
  startRemoteAttachJob
} from "@/lib/ebook-attach-jobs";
import { formatAttachJobStatus } from "@/lib/ebook-attach-poll";
import type { Book, BookSearchCandidate, EbookAttachJobSnapshot } from "@/types/library";

const FIXTURES_DIR = path.join(__dirname, "fixtures", "oceanofpdf");
const SEARCH_RESULTS_HTML = fs.readFileSync(
  path.join(FIXTURES_DIR, "search-results.html"),
  "utf8"
);
const BOOK_PAGE_HTML = fs.readFileSync(
  path.join(FIXTURES_DIR, "book-page.html"),
  "utf8"
);
const INTERSTITIAL_HTML = fs.readFileSync(
  path.join(FIXTURES_DIR, "interstitial.html"),
  "utf8"
);

const BOOK_46_URL =
  "https://oceanofpdf.com/authors/masashi-kishimoto/pdf-epub-naruto-vol-46-naruto-returns-download/";
const BOOK_47_URL =
  "https://oceanofpdf.com/authors/masashi-kishimoto/pdf-epub-naruto-vol-47-the-seal-broken-download/";
const BOOK_48_URL =
  "https://oceanofpdf.com/authors/masashi-kishimoto/pdf-epub-naruto-vol-48-the-cheering-village-download/";
const EPUB_INTERSTITIAL_URL =
  "https://degital2.com/go/naruto-vol-46-epub?token=xyz789";
const SIGNED_EPUB_URL =
  "https://fs5.oceanofpdf.com/OceanofPDF.com/Naruto_Vol_46.epub?md5=sig123&expires=1890000000";

function makeValidEpubBytes(size = 64): Uint8Array {
  const buf = new Uint8Array(size);
  buf[0] = 0x50;
  buf[1] = 0x4b;
  buf[2] = 0x03;
  buf[3] = 0x04;
  return buf;
}

function makeValidPdfBytes(size = 64): Uint8Array {
  const head = new TextEncoder().encode("%PDF-1.7\n%oceanofpdf-test\n");
  const buf = new Uint8Array(Math.max(size, head.length));
  buf.set(head, 0);
  return buf;
}

function readHeader(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) return null;
  return new Headers(headers).get(name);
}

function makeBookPageHtml(opts: {
  titleTag?: string;
  h1: string;
  author?: string;
  epubFile?: string;
  pdfFile?: string;
  epubSize?: string;
  pdfSize?: string;
  interstitial?: string;
}): string {
  return `<!DOCTYPE html>
<html>
<head><title>${opts.titleTag ?? "Wrong SEO Title"}</title></head>
<body>
  <article>
    <h1>${opts.h1}</h1>
    <div class="entry-content">
      <p>An extended test synopsis paragraph with more than forty characters describing this edition cleanly.</p>
      <ul>
        ${opts.author ? `<li><strong>Author Name:</strong> ${opts.author}</li>` : ""}
        ${opts.epubFile || opts.pdfFile ? `<li><strong>File Name:</strong> ${[opts.pdfFile, opts.epubFile].filter(Boolean).join(", ")}</li>` : ""}
        ${opts.pdfSize ? `<li><strong>PDF File Size:</strong> ${opts.pdfSize}</li>` : ""}
        ${opts.epubSize ? `<li><strong>EPUB File Size:</strong> ${opts.epubSize}</li>` : ""}
        <li><strong>Edition Language:</strong> English</li>
      </ul>
      ${opts.interstitial ? `<a href="${opts.interstitial}">Download</a>` : ""}
    </div>
  </article>
</body>
</html>`;
}

describe("OceanofPDF source connector", () => {
  const originalFetch = globalThis.fetch;
  const originalEnvEnabled = process.env.OCEANOFPDF_ENABLED;

  beforeEach(() => {
    resetOceanOfPdfRateLimiterForTests();
    resetAttachJobsForTests();
    delete process.env.OCEANOFPDF_ENABLED;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalEnvEnabled === undefined) {
      delete process.env.OCEANOFPDF_ENABLED;
    } else {
      process.env.OCEANOFPDF_ENABLED = originalEnvEnabled;
    }
    resetOceanOfPdfRateLimiterForTests();
    resetAttachJobsForTests();
    vi.restoreAllMocks();
  });

  describe("URL validation and SSRF host allowlist", () => {
    it("normalizes valid OceanofPDF book URLs and rejects invalid refs", () => {
      expect(
        parseOceanOfPdfBookUrl(
          "https://www.oceanofpdf.com/authors/masashi-kishimoto/pdf-epub-naruto-vol-46-naruto-returns-download?ref=1#top"
        )
      ).toBe(BOOK_46_URL);

      expect(() =>
        parseOceanOfPdfBookUrl("http://oceanofpdf.com/authors/a/b-download/")
      ).toThrow(OceanOfPdfInvalidRefError);
      expect(() =>
        parseOceanOfPdfBookUrl("https://evil.example/authors/a/b-download/")
      ).toThrow(OceanOfPdfInvalidRefError);
      expect(() =>
        parseOceanOfPdfBookUrl("https://oceanofpdf.com/authors/masashi-kishimoto/")
      ).toThrow(OceanOfPdfInvalidRefError);
      expect(() => parseOceanOfPdfBookUrl("not-a-url")).toThrow(
        OceanOfPdfInvalidRefError
      );
    });

    it("enforces isAllowedEbookHost and isApprovedRemoteEbookUrl for OceanofPDF + CDN hosts while blocking SSRF/unrelated hosts", () => {
      const allowedHosts = [
        "fs3.oceanofpdf.com",
        "fs5.oceanofpdf.com",
        "media.oceanofpdf.com",
        "www.oceanofpdf.com",
        "oceanofpdf.com",
        "degital2.com"
      ];
      for (const host of allowedHosts) {
        expect(isAllowedEbookHost(host)).toBe(true);
        expect(isApprovedRemoteEbookUrl(`https://${host}/file.epub`)).toBe(true);
        expect(isApprovedRemoteEbookUrl(`http://${host}/file.epub`)).toBe(false);
      }

      const rejectedUrls = [
        "https://169.254.169.254/latest/meta-data/",
        "https://metadata.google.internal/computeMetadata/v1/",
        "https://oceanofpdf.com.evil.example/book.epub",
        "https://evil-degital2.com/book.epub",
        "https://degital.com/book.epub",
        "https://unapproved.example/book.epub",
        "https://fs.oceanofpdf.com/book.epub"
      ];
      for (const url of rejectedUrls) {
        const host = new URL(url).hostname;
        expect(isAllowedEbookHost(host)).toBe(false);
        expect(isApprovedRemoteEbookUrl(url)).toBe(false);
      }
    });
  });

  describe("searchOceanOfPdf discovery & parsing", () => {
    it("parses search and book fixtures using <h1> (never <title>), emits EPUB + PDF, paginates, dedupes, honors limit, and survives bad book pages", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const page2Html = `<!DOCTYPE html>
<html><body>
  <a href="${BOOK_46_URL}">Duplicate Vol 46</a>
  <a href="${BOOK_48_URL}">Vol 48</a>
</body></html>`;
      const book48Html = makeBookPageHtml({
        titleTag: "Unrelated SEO Filler Title",
        h1: "[EPUB] Naruto, Vol. 48: The Cheering Village Download",
        author: "Masashi Kishimoto",
        epubFile: "Naruto_Vol_48.epub",
        epubSize: "12.5 MB"
      });

      const requestedUrls: string[] = [];
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url === "https://oceanofpdf.com/?s=naruto") {
          return new Response(SEARCH_RESULTS_HTML, { status: 200 });
        }
        if (url === "https://oceanofpdf.com/page/2/?s=naruto") {
          return new Response(page2Html, { status: 200 });
        }
        if (url === BOOK_46_URL) {
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        if (url === BOOK_47_URL) {
          return new Response("Server Error", { status: 500 });
        }
        if (url === BOOK_48_URL) {
          return new Response(book48Html, { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const matches = await searchOceanOfPdf("naruto", {
        minHostIntervalMs: 0,
        limit: 10
      });

      expect(matches).toHaveLength(3);
      expect(matches[0]).toMatchObject({
        source: "oceanofpdf",
        format: "epub",
        title: "Naruto, Vol. 46: Naruto Returns",
        authors: ["Masashi Kishimoto"],
        downloadUrl: BOOK_46_URL,
        publishedYear: 2009,
        isbn: "9781421533049",
        coverUrl: "https://media.oceanofpdf.com/2024/05/naruto-vol-46.jpg",
        language: "en",
        label: "OceanofPDF (EPUB) · 14.2 MB · English"
      });
      expect(matches[0].title).not.toContain("Excel Pivot Table Mastery");
      expect(matches[0].synopsis).toContain("Hidden Leaf Village");

      expect(matches[1]).toMatchObject({
        source: "oceanofpdf",
        format: "pdf",
        title: "Naruto, Vol. 46: Naruto Returns",
        downloadUrl: BOOK_46_URL,
        label: "OceanofPDF (PDF) · 18.4 MB · English"
      });

      expect(matches[2]).toMatchObject({
        source: "oceanofpdf",
        format: "epub",
        title: "Naruto, Vol. 48: The Cheering Village",
        downloadUrl: BOOK_48_URL,
        label: "OceanofPDF (EPUB) · 12.5 MB · English"
      });

      expect(requestedUrls.filter((u) => u === BOOK_46_URL)).toHaveLength(1);
      expect(warnSpy).toHaveBeenCalled();

      const limited = await searchOceanOfPdf("naruto", {
        minHostIntervalMs: 0,
        limit: 1
      });
      expect(limited).toHaveLength(1);
      expect(limited[0].format).toBe("epub");
    });

    it("stops cleanly and returns [] on Cloudflare cf-mitigated challenge header or challenge HTML", async () => {
      globalThis.fetch = vi.fn(async () =>
        new Response("<html><title>Just a moment...</title></html>", {
          status: 403,
          headers: { "cf-mitigated": "challenge" }
        })
      ) as typeof fetch;

      expect(
        await searchOceanOfPdf("naruto", { minHostIntervalMs: 0 })
      ).toEqual([]);

      globalThis.fetch = vi.fn(async () =>
        new Response(
          "<html><head><title>Just a moment...</title></head><body><script src='https://challenges.cloudflare.com/turnstile/v0/api.js'></script></body></html>",
          { status: 200 }
        )
      ) as typeof fetch;

      expect(
        await searchOceanOfPdf("naruto", { minHostIntervalMs: 0 })
      ).toEqual([]);
    });

    it("skips formats missing filenames or exceeding MAX_EBOOK_BYTES", async () => {
      const oversizedBookHtml = makeBookPageHtml({
        h1: "[PDF] [EPUB] Giant Omnibus Download",
        author: "Test Author",
        epubFile: "Giant.epub",
        epubSize: "12.0 MB",
        pdfFile: "Giant.pdf",
        pdfSize: "200 MB"
      });
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === "https://oceanofpdf.com/?s=giant") {
          return new Response(
            `<a href="${BOOK_46_URL}">Giant</a>`,
            { status: 200 }
          );
        }
        return new Response(oversizedBookHtml, { status: 200 });
      }) as typeof fetch;

      const matches = await searchOceanOfPdf("giant", { minHostIntervalMs: 0 });
      expect(matches).toHaveLength(1);
      expect(matches[0].format).toBe("epub");
    });
  });

  describe("resolveOceanOfPdfBuffer 3-stage resolution", () => {
    it("extracts interstitial + decodes \\u0026 DOWNLOAD_URL, emits all 4 stages, and sends Referer + BROWSER_UA on stage 3", async () => {
      const stages: OceanOfPdfProgressEvent["stage"][] = [];
      const epubBytes = makeValidEpubBytes(128);
      let stage3Init: RequestInit | undefined;
      let stage3Url = "";

      globalThis.fetch = vi.fn(async (input, init) => {
        const url = String(input);
        if (url === BOOK_46_URL) {
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        if (url === EPUB_INTERSTITIAL_URL) {
          expect(readHeader(init?.headers, "referer")).toBe(BOOK_46_URL);
          expect(readHeader(init?.headers, "user-agent")).toBe(BROWSER_UA);
          return new Response(INTERSTITIAL_HTML, { status: 200 });
        }
        if (url === SIGNED_EPUB_URL) {
          stage3Url = url;
          stage3Init = init;
          return new Response(new Uint8Array(epubBytes), {
            status: 200,
            headers: { "content-length": String(epubBytes.byteLength) }
          });
        }
        return new Response("Unexpected URL", { status: 404 });
      }) as typeof fetch;

      const resolved = await resolveOceanOfPdfBuffer(BOOK_46_URL, "epub", {
        minHostIntervalMs: 0,
        progressIntervalMs: 0,
        onProgress: (ev) => stages.push(ev.stage)
      });

      expect(stage3Url).toBe(SIGNED_EPUB_URL);
      expect(readHeader(stage3Init?.headers, "referer")).toBe(
        EPUB_INTERSTITIAL_URL
      );
      expect(readHeader(stage3Init?.headers, "user-agent")).toBe(BROWSER_UA);

      expect(resolved.format).toBe("epub");
      expect(resolved.filename).toBe("Naruto_Vol_46_-_Masashi_Kishimoto.epub");
      expect(resolved.buffer.length).toBe(128);

      const dedupedStages = stages.filter((s, idx) => idx === 0 || s !== stages[idx - 1]);
      expect(dedupedStages).toEqual([
        "fetching_token",
        "waiting_countdown",
        "downloading",
        "saving"
      ]);
    });

    it("retries once on 403 by re-resolving token, and throws OceanOfPdfDownloadError on persistent 403", async () => {
      let bookHits = 0;
      let cdnHits = 0;
      const epubBytes = makeValidEpubBytes(64);

      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === BOOK_46_URL) {
          bookHits += 1;
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        if (url === EPUB_INTERSTITIAL_URL) {
          const sig = bookHits === 1 ? "expired" : "fresh";
          return new Response(
            `<script>var DOWNLOAD_URL = "https://fs5.oceanofpdf.com/OceanofPDF.com/Naruto_Vol_46.epub?md5=${sig}\\u0026expires=1890000000";</script>`,
            { status: 200 }
          );
        }
        if (url.includes("md5=expired")) {
          cdnHits += 1;
          return new Response("Forbidden", { status: 403 });
        }
        if (url.includes("md5=fresh")) {
          cdnHits += 1;
          return new Response(new Uint8Array(epubBytes), { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const resolved = await resolveOceanOfPdfBuffer(BOOK_46_URL, "epub", {
        minHostIntervalMs: 0
      });
      expect(resolved.buffer.length).toBe(64);
      expect(bookHits).toBe(2);
      expect(cdnHits).toBe(2);

      bookHits = 0;
      cdnHits = 0;
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === BOOK_46_URL) {
          bookHits += 1;
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        if (url === EPUB_INTERSTITIAL_URL) {
          return new Response(INTERSTITIAL_HTML, { status: 200 });
        }
        cdnHits += 1;
        return new Response("Forbidden", { status: 403 });
      }) as typeof fetch;

      await expect(
        resolveOceanOfPdfBuffer(BOOK_46_URL, "epub", { minHostIntervalMs: 0 })
      ).rejects.toThrow(OceanOfPdfDownloadError);
      expect(bookHits).toBe(2);
      expect(cdnHits).toBe(2);
    });

    it("throws OceanOfPdfDownloadError immediately without retrying when CDN returns 403 with cf-mitigated: challenge", async () => {
      let bookHits = 0;
      let cdnHits = 0;

      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === BOOK_46_URL) {
          bookHits += 1;
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        if (url === EPUB_INTERSTITIAL_URL) {
          return new Response(INTERSTITIAL_HTML, { status: 200 });
        }
        cdnHits += 1;
        return new Response("Challenge", {
          status: 403,
          headers: { "cf-mitigated": "challenge" }
        });
      }) as typeof fetch;

      await expect(
        resolveOceanOfPdfBuffer(BOOK_46_URL, "epub", { minHostIntervalMs: 0 })
      ).rejects.toThrow(OceanOfPdfDownloadError);
      expect(bookHits).toBe(1);
      expect(cdnHits).toBe(1);
    });

    it("throws OceanOfPdfMagicBytesError when downloaded bytes do not match expected format", async () => {
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === BOOK_46_URL) {
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        if (url === EPUB_INTERSTITIAL_URL) {
          return new Response(INTERSTITIAL_HTML, { status: 200 });
        }
        return new Response("<html>Not actually an EPUB file</html>", {
          status: 200
        });
      }) as typeof fetch;

      await expect(
        resolveOceanOfPdfBuffer(BOOK_46_URL, "epub", { minHostIntervalMs: 0 })
      ).rejects.toThrow(OceanOfPdfMagicBytesError);
    });

    it("throws OceanOfPdfSizeExceededError for both Content-Length and streaming overflow", async () => {
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === BOOK_46_URL) {
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        if (url === EPUB_INTERSTITIAL_URL) {
          return new Response(INTERSTITIAL_HTML, { status: 200 });
        }
        return new Response(new Uint8Array(32), {
          status: 200,
          headers: { "content-length": String(MAX_EBOOK_BYTES + 1) }
        });
      }) as typeof fetch;

      await expect(
        resolveOceanOfPdfBuffer(BOOK_46_URL, "epub", { minHostIntervalMs: 0 })
      ).rejects.toThrow(OceanOfPdfSizeExceededError);

      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === BOOK_46_URL) {
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        if (url === EPUB_INTERSTITIAL_URL) {
          return new Response(INTERSTITIAL_HTML, { status: 200 });
        }
        const chunk = new Uint8Array(10 * 1024 * 1024);
        let sent = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent * chunk.byteLength > MAX_EBOOK_BYTES + chunk.byteLength) {
              controller.close();
              return;
            }
            sent += 1;
            controller.enqueue(chunk);
          }
        });
        return new Response(stream, { status: 200 });
      }) as typeof fetch;

      await expect(
        resolveOceanOfPdfBuffer(BOOK_46_URL, "epub", { minHostIntervalMs: 0 })
      ).rejects.toThrow(OceanOfPdfSizeExceededError);
    });

    it("throws OceanOfPdfNoInterstitialError when interstitial link is missing and OceanOfPdfNoDownloadUrlError when DOWNLOAD_URL is missing", async () => {
      globalThis.fetch = vi.fn(async () =>
        new Response(
          makeBookPageHtml({
            h1: "[EPUB] Book Without Interstitial Download",
            epubFile: "NoLink.epub"
          }),
          { status: 200 }
        )
      ) as typeof fetch;

      await expect(
        resolveOceanOfPdfBuffer(BOOK_46_URL, "epub", { minHostIntervalMs: 0 })
      ).rejects.toThrow(OceanOfPdfNoInterstitialError);

      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === BOOK_46_URL) {
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        return new Response("<html><body>Just filler text</body></html>", {
          status: 200
        });
      }) as typeof fetch;

      await expect(
        resolveOceanOfPdfBuffer(BOOK_46_URL, "epub", { minHostIntervalMs: 0 })
      ).rejects.toThrow(OceanOfPdfNoDownloadUrlError);
    });
  });

  describe("AbortSignal propagation and rate limiting", () => {
    it("propagates AbortError cleanly in searchOceanOfPdf and resolveOceanOfPdfBuffer", async () => {
      const preAborted = new AbortController();
      preAborted.abort();

      await expect(
        searchOceanOfPdf("naruto", {
          signal: preAborted.signal,
          minHostIntervalMs: 0
        })
      ).rejects.toMatchObject({ name: "AbortError" });

      await expect(
        resolveOceanOfPdfBuffer(BOOK_46_URL, "epub", {
          signal: preAborted.signal,
          minHostIntervalMs: 0
        })
      ).rejects.toMatchObject({ name: "AbortError" });

      const midAbort = new AbortController();
      globalThis.fetch = vi.fn(async (_input, init) => {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true }
          );
        });
      }) as typeof fetch;

      const searchPromise = searchOceanOfPdf("naruto", {
        signal: midAbort.signal,
        minHostIntervalMs: 0
      });
      setTimeout(() => midAbort.abort(), 15);
      await expect(searchPromise).rejects.toMatchObject({ name: "AbortError" });
    });

    it("enforces max 1 concurrent request and >= 300ms spacing on the same host", async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      const oceanHitTimes: number[] = [];

      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        if (new URL(url).hostname === "oceanofpdf.com") {
          oceanHitTimes.push(Date.now());
        }
        await new Promise((r) => setTimeout(r, 20));
        inFlight -= 1;
        if (url.includes("?s=")) {
          return new Response(`<a href="${BOOK_46_URL}">Vol 46</a>`, {
            status: 200
          });
        }
        return new Response(BOOK_PAGE_HTML, { status: 200 });
      }) as typeof fetch;

      await Promise.all([
        searchOceanOfPdf("naruto", { limit: 1 }),
        searchOceanOfPdf("bleach", { limit: 1 })
      ]);

      const MIN_HOST_INTERVAL_MS = 300;
      const TIMER_JITTER_TOLERANCE_MS = 15;
      expect(maxInFlight).toBe(1);
      expect(oceanHitTimes.length).toBeGreaterThanOrEqual(4);
      for (let i = 1; i < oceanHitTimes.length; i++) {
        expect(oceanHitTimes[i] - oceanHitTimes[i - 1]).toBeGreaterThanOrEqual(
          MIN_HOST_INTERVAL_MS - TIMER_JITTER_TOLERANCE_MS
        );
      }
    });
  });

  describe("discoverLegalEbooks feature flag & multi-format dedupe", () => {
    it("skips OceanofPDF when OCEANOFPDF_ENABLED is unset, and includes it behind open-access matches when enabled", async () => {
      const requestedUrls: string[] = [];
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.startsWith("https://gutendex.com/")) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: 101,
                  title: "Naruto, Vol. 46: Naruto Returns",
                  authors: [{ name: "Kishimoto, Masashi" }],
                  languages: ["en"],
                  formats: {
                    "application/epub+zip":
                      "https://gutenberg.org/ebooks/101.epub3.images"
                  }
                }
              ]
            }),
            { status: 200 }
          );
        }
        if (url === "https://oceanofpdf.com/?s=naruto") {
          return new Response(`<a href="${BOOK_46_URL}">Vol 46</a>`, {
            status: 200
          });
        }
        if (url === BOOK_46_URL) {
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      expect(isOceanOfPdfEnabled()).toBe(false);
      const disabledResults = await discoverLegalEbooks("naruto", undefined, 2500);
      expect(requestedUrls.some((u) => u.includes("oceanofpdf.com"))).toBe(false);
      expect(disabledResults.some((m) => m.source === "oceanofpdf")).toBe(false);

      process.env.OCEANOFPDF_ENABLED = "1";
      expect(isOceanOfPdfEnabled()).toBe(true);
      requestedUrls.length = 0;

      const enabledResults = await discoverLegalEbooks("naruto", undefined, 2500);
      expect(requestedUrls.some((u) => u.includes("oceanofpdf.com"))).toBe(true);

      const gutendexIdx = enabledResults.findIndex((m) => m.source === "gutendex");
      const oceanIndices = enabledResults
        .map((m, idx) => (m.source === "oceanofpdf" ? idx : -1))
        .filter((idx) => idx >= 0);
      expect(gutendexIdx).toBeGreaterThanOrEqual(0);
      expect(oceanIndices).toHaveLength(2);
      expect(oceanIndices[0]).toBeGreaterThan(gutendexIdx);

      const baseCandidate: BookSearchCandidate = {
        id: "gb-1",
        title: "Naruto, Vol. 46: Naruto Returns",
        authors: ["Masashi Kishimoto"],
        synopsis: "Test",
        categories: ["Manga"],
        source: "google_books"
      };
      const attached = attachEbookMatchesToCandidates(
        [baseCandidate],
        enabledResults.filter((m) => m.source === "oceanofpdf")
      );
      expect(attached[0].ebookMatches?.map((m) => m.format)).toEqual([
        "epub",
        "pdf"
      ]);

      const promoted = promoteUnmatchedLegalMatches(
        [],
        enabledResults.filter((m) => m.source === "oceanofpdf")
      );
      expect(promoted).toHaveLength(1);
      expect(promoted[0].source).toBe("oceanofpdf");
      expect(promoted[0].confidenceNote).toBe(
        "OceanofPDF (aggregator — verify edition)"
      );
      expect(promoted[0].ebookMatches?.map((m) => m.format)).toEqual([
        "epub",
        "pdf"
      ]);
    });

    it("keeps partial OceanofPDF matches when discoverLegalEbooks hits its deadline mid-pagination", async () => {
      process.env.OCEANOFPDF_ENABLED = "1";
      globalThis.fetch = vi.fn(async (input, init) => {
        const url = String(input);
        if (url === "https://oceanofpdf.com/?s=naruto") {
          return new Response(
            `<a href="${BOOK_46_URL}">Vol 46</a><a href="${BOOK_47_URL}">Vol 47</a>`,
            { status: 200 }
          );
        }
        if (url === BOOK_46_URL) {
          return new Response(BOOK_PAGE_HTML, { status: 200 });
        }
        if (url === BOOK_47_URL) {
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true }
            );
          });
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const results = await discoverLegalEbooks("naruto", undefined, 700);
      const oceanMatches = results.filter((m) => m.source === "oceanofpdf");
      expect(oceanMatches.map((m) => m.format)).toEqual(["epub", "pdf"]);
    });

    it("matches Vol46 against Vol. 46 and preserves OceanofPDF alongside 3 matches from another source", () => {
      const candidate: BookSearchCandidate = {
        id: "ol-naruto-46",
        title: "Naruto, Vol. 46",
        authors: ["Masashi Kishimoto"],
        synopsis: "Test",
        categories: ["Manga"],
        source: "open_library"
      };
      const attached = attachEbookMatchesToCandidates(
        [candidate],
        [
          {
            source: "zlib",
            format: "epub",
            label: "Z-Library (EPUB)",
            downloadUrl: "zlib:1:aaaa",
            title: "Naruto, Vol. 46",
            authors: ["Masashi Kishimoto"]
          },
          {
            source: "zlib",
            format: "pdf",
            label: "Z-Library (PDF)",
            downloadUrl: "zlib:2:bbbb",
            title: "Naruto, Vol. 46",
            authors: ["Masashi Kishimoto"]
          },
          {
            source: "zlib",
            format: "epub",
            label: "Z-Library (EPUB) 2",
            downloadUrl: "zlib:3:cccc",
            title: "Naruto, Vol. 46",
            authors: ["Masashi Kishimoto"]
          },
          {
            source: "oceanofpdf",
            format: "epub",
            label: "OceanofPDF (EPUB)",
            downloadUrl: BOOK_46_URL,
            title: "Naruto Vol46",
            authors: ["Masashi Kishimoto"]
          }
        ]
      );
      expect(attached[0].ebookMatches).toHaveLength(3);
      expect(attached[0].ebookMatches?.some((m) => m.source === "oceanofpdf")).toBe(
        true
      );
    });
  });

  describe("startRemoteAttachJob, mapAttachError & formatAttachJobStatus integration", () => {
    it("maps OceanofPDF error classes to expected HTTP statuses", () => {
      expect(
        mapAttachError(new OceanOfPdfSizeExceededError("too big")).status
      ).toBe(413);
      expect(
        mapAttachError(new OceanOfPdfMagicBytesError("bad magic")).status
      ).toBe(502);
      expect(
        mapAttachError(new OceanOfPdfNoInterstitialError("no link")).status
      ).toBe(502);
      expect(
        mapAttachError(new OceanOfPdfNoDownloadUrlError("no url")).status
      ).toBe(502);
      expect(
        mapAttachError(new OceanOfPdfDownloadError("upstream 500")).status
      ).toBe(502);
      expect(
        mapAttachError(new OceanOfPdfInvalidRefError("bad url")).status
      ).toBe(400);
    });

    it("runs startRemoteAttachJob for source: oceanofpdf, saves file, and formats waiting_countdown status without WeLib copy", async () => {
      expect(() =>
        startRemoteAttachJob({
          bookId: "book-bad",
          bookTitle: "Bad",
          bookFormat: "physical",
          source: "oceanofpdf",
          sourceRef: "https://evil.example/book.epub",
          format: "epub"
        })
      ).toThrow(OceanOfPdfInvalidRefError);

      const oceanWaitingSnap: EbookAttachJobSnapshot = {
        id: "job-ocean-wait",
        bookId: "book-1",
        bookTitle: "Naruto Vol 46",
        source: "oceanofpdf",
        status: "waiting_countdown",
        message: "Resolving OceanofPDF download link...",
        receivedBytes: 0,
        speedBytesPerSec: 0,
        countdownEndsAt: Date.now() + 10_000,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      expect(formatAttachJobStatus(oceanWaitingSnap)).toBe(
        "Resolving OceanofPDF download link..."
      );

      const pdfBytes = Buffer.from(makeValidPdfBytes(96));
      const savedCalls: Array<{ bookId: string; format: string; len: number }> = [];
      let updatedPatch: Record<string, unknown> | null = null;

      const job = startRemoteAttachJob({
        bookId: "book-ocean-1",
        userId: "user-1",
        bookTitle: "Naruto, Vol. 46: Naruto Returns",
        bookFormat: "physical",
        source: "oceanofpdf",
        sourceRef: BOOK_46_URL,
        format: "pdf",
        deps: {
          resolveOceanOfPdf: async (url, format, opts) => {
            expect(url).toBe(BOOK_46_URL);
            expect(format).toBe("pdf");
            opts?.onProgress?.({ stage: "fetching_token" });
            opts?.onProgress?.({ stage: "waiting_countdown" });
            opts?.onProgress?.({
              stage: "downloading",
              receivedBytes: 48,
              totalBytes: 96,
              speedBytesPerSec: 2048
            });
            opts?.onProgress?.({ stage: "saving" });
            return {
              buffer: pdfBytes,
              format: "pdf",
              filename: "Naruto_Vol_46_-_Masashi_Kishimoto.pdf"
            };
          },
          saveFile: async (bookId, format, buffer) => {
            savedCalls.push({ bookId, format, len: buffer.length });
            return { sizeBytes: buffer.length };
          },
          updateBook: async (bookId, patch) => {
            updatedPatch = patch as Record<string, unknown>;
            return {
              id: bookId,
              title: "Naruto, Vol. 46: Naruto Returns",
              authors: ["Masashi Kishimoto"],
              synopsis: "",
              categories: [],
              spineColor: "#111111",
              spineTextColor: "#ffffff",
              status: "want_to_read",
              format: "both",
              isFavorite: false,
              isPersonalJournal: false,
              progressMode: "pages",
              currentPage: 0,
              percentComplete: 0,
              source: "ai_search",
              ebookFormat: "pdf",
              ebookFileName: patch.ebookFileName,
              ebookSizeBytes: patch.ebookSizeBytes,
              ebookSourceLabel: patch.ebookSourceLabel,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            } as Book;
          }
        }
      });

      expect(job.source).toBe("oceanofpdf");
      expect(job.message).toBe("Starting OceanofPDF download...");

      let latest = getRemoteAttachJob(job.id, "book-ocean-1", "user-1");
      for (let i = 0; i < 40 && latest?.status !== "completed"; i++) {
        await new Promise((r) => setTimeout(r, 10));
        latest = getRemoteAttachJob(job.id, "book-ocean-1", "user-1");
      }

      expect(latest?.status).toBe("completed");
      expect(savedCalls).toEqual([
        { bookId: "book-ocean-1", format: "pdf", len: 96 }
      ]);
      expect(updatedPatch).toMatchObject({
        ebookFormat: "pdf",
        ebookFileName: "Naruto_Vol_46_-_Masashi_Kishimoto.pdf",
        ebookSourceLabel: "OceanofPDF (aggregator — verify edition)"
      });
    });
  });
});
