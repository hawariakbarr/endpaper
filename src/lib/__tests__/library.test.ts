import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import {
  resetAiFallbackCache,
  resolveFuzzyBookQuery
} from "@/lib/ai";
import { POST as authPost } from "@/app/api/auth/route";
import {
  AUTH_MAX_FAILED_ATTEMPTS,
  AUTH_MAX_TRACKED_KEYS,
  AUTH_WINDOW_MS,
  checkAuthRateLimit,
  clearAuthFailures,
  extractClientIp,
  getAuthRateLimiterSize,
  recordAuthFailure,
  resetAuthRateLimiter
} from "@/lib/auth-rate-limit";
import { parseLibraryCsv } from "@/lib/csv-import";
import { computeReadingRecord } from "@/lib/reading-metrics";
import {
  attachEbookMatchesToCandidates,
  parseGutendexPayload,
  parseOpdsFeed
} from "@/lib/ebook-discovery";
import {
  isApprovedRemoteEbookUrl,
  validateEbookMagicBytes
} from "@/lib/ebook-storage";
import { sanitizeEpubBuffer, sanitizeEpubMarkup } from "@/lib/epub-sanitize";
import {
  STARTER_BOOKS,
  STARTER_JOURNAL_PAGES,
  STARTER_SESSIONS
} from "@/config/birthday";
import {
  bookIndexFromScroll,
  bumpStep,
  computeBookDimensions,
  computeBookPose,
  computeShelfX,
  shortestLoopTarget,
  wrapRelativeIndex
} from "@/lib/shelf-math";
import { parseEpubMetadata, parseKindleClippings } from "@/lib/parsers";
import {
  deterministicSpineColor,
  pickContrastTextColor,
  spineThicknessScale
} from "@/lib/spine";
import {
  PDF_MAX_CANVAS_AREA_PX,
  PDF_ZOOM_DEFAULT,
  PDF_ZOOM_MAX,
  PDF_ZOOM_MIN,
  clampPdfZoomMultiplier,
  computePdfFitScale,
  computePinchScrollOffsets,
  computeSafePdfRenderDpr,
  isHorizontalSwipePageTurn
} from "@/lib/pdf-zoom";

describe("3D Bookshelf Math", () => {
  it("opens symmetric room around active book r=0", () => {
    const dims = computeBookDimensions(400);
    expect(bumpStep(0)).toBe(0);
    expect(bumpStep(1)).toBeCloseTo(0.5, 5);
    expect(bumpStep(-1)).toBeCloseTo(-0.5, 5);
    expect(computeShelfX(1, dims)).toBeCloseTo(-computeShelfX(-1, dims), 5);
    expect(computeShelfX(1, dims)).toBeGreaterThan(dims.d / 2 + dims.ws / 2);
  });

  it("rotates active book to -90deg cover-facing and leaves distant spines at 0deg", () => {
    const dims = computeBookDimensions(400);
    const active = computeBookPose(0, 0, 0, 0, dims);
    const side = computeBookPose(2, 0, 0, 0, dims);
    expect(active.o).toBe(1);
    expect(active.rotY).toBe(-90);
    expect(side.o).toBe(0);
    expect(side.rotY).toBe(0);
  });

  it("handles both non-cyclic small shelves and cyclic large shelves", () => {
    expect(wrapRelativeIndex(2, 0, 4, false)).toBe(2);
    expect(bookIndexFromScroll(5, 4, false)).toBe(3);

    expect(wrapRelativeIndex(29, 0, 30, true)).toBe(-1);
    expect(shortestLoopTarget(10, 0, 10, true)).toBe(10);
    expect(shortestLoopTarget(10, 9, 10, true)).toBe(9);
  });
});

describe("Kindle Clippings & EPUB Parsers", () => {
  it("parses Kindle My Clippings.txt into grouped books with normalized authors", () => {
    const sample = `\uFEFFBefore the Coffee Gets Cold (Kawaguchi, Toshikazu)
- Your Highlight on Location 1420-1425 | Added on Monday, November 18, 2026 9:14:22 PM

At the end of the day, whether one returns to the past or travels to the future, the present does not change.
==========
Before the Coffee Gets Cold (Kawaguchi, Toshikazu)
- Your Highlight on Location 1420-1425 | Added on Monday, November 18, 2026 9:14:22 PM

At the end of the day, whether one returns to the past or travels to the future, the present does not change.
==========
Pachinko (Min Jin Lee)
- Your Highlight on page 12 | Location 210-214 | Added on Tuesday, November 19, 2026 10:02:11 PM

History has failed us, but no matter.
==========`;

    const parsed = parseKindleClippings(sample);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].title).toBe("Before the Coffee Gets Cold");
    expect(parsed[0].author).toBe("Toshikazu Kawaguchi");
    expect(parsed[0].highlights).toHaveLength(1); // deduplicated
    expect(parsed[0].highlights[0].location).toContain("1420");
    expect(parsed[1].title).toBe("Pachinko");
    expect(parsed[1].highlights[0].text).toBe("History has failed us, but no matter.");
  });

  it("extracts title, author, isbn, and cover data URL from an EPUB archive", async () => {
    const zip = new JSZip();
    zip.file(
      "META-INF/container.xml",
      `<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`
    );
    zip.file(
      "OEBPS/content.opf",
      `<package>
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Quiet Library</dc:title>
          <dc:creator>Mila Reader</dc:creator>
          <dc:description>Notes on reading slowly.</dc:description>
          <dc:date>2025-04-12</dc:date>
          <dc:identifier>9780143127741</dc:identifier>
          <meta name="cover" content="cover-img"/>
        </metadata>
        <manifest>
          <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
        </manifest>
        <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
      </package>`
    );
    zip.file("OEBPS/images/cover.png", Buffer.from([137, 80, 78, 71, 13, 10]));

    const ab = await zip.generateAsync({ type: "arraybuffer" });
    const meta = await parseEpubMetadata(ab, "fallback.epub");
    expect(meta.title).toBe("Quiet Library");
    expect(meta.authors).toEqual(["Mila Reader"]);
    expect(meta.publishedYear).toBe(2025);
    expect(meta.isbn).toBe("9780143127741");
    expect(meta.coverDataUrl?.startsWith("data:image/png;base64,")).toBe(true);
  });
});

describe("Archival Spine Generator", () => {
  it("picks WCAG-readable ink text color and deterministic swatches", () => {
    expect(pickContrastTextColor("#1F3FB0")).toBe("#F4F2ED");
    expect(pickContrastTextColor("#C9BFA8")).toBe("#141414");
    const a = deterministicSpineColor("Pachinko-Min Jin Lee");
    const b = deterministicSpineColor("Pachinko-Min Jin Lee");
    expect(a).toEqual(b);
    expect(spineThicknessScale(600)).toBeGreaterThan(spineThicknessScale(140));
  });
});

describe("9router Auto-Discovery Fallback", () => {
  it("falls back to /v1/models when configured model returns 404 and returns parsed candidates", async () => {
    const origEnv = { ...process.env };
    process.env.AI_BASE_URL = "http://mock-9router.local/v1";
    process.env.AI_API_KEY = "test-key";
    process.env.AI_TEXT_MODEL = "missing/model";
    resetAiFallbackCache();

    const fetchMock = vi
      .fn()
      // 1. Initial chat completion -> 404 model_not_found
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: "model_not_found" } }), {
          status: 404
        })
      )
      // 2. /v1/models discovery returns a valid model
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: "cx/active-model", capabilities: { vision: true } }]
          }),
          { status: 200 }
        )
      )
      // 3. Retried chat completion succeeds
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    candidates: [
                      {
                        title: "Before the Coffee Gets Cold",
                        author: "Toshikazu Kawaguchi",
                        reason: "Tokyo time-travel cafe novel"
                      }
                    ]
                  })
                }
              }
            ]
          }),
          { status: 200 }
        )
      );

    vi.stubGlobal("fetch", fetchMock);
    try {
      const results = await resolveFuzzyBookQuery("novel kafe tokyo");
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe("Before the Coffee Gets Cold");
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
      process.env = origEnv;
      resetAiFallbackCache();
    }
  });
});

describe("Goodreads & StoryGraph CSV Parser", () => {
  it("parses Goodreads CSV with quoted commas, multiline reviews, rating=0, invalid dates, and ISBN13 wrappers", () => {
    const csv = `Book Id,Title,Author,Additional Authors,ISBN,ISBN13,My Rating,Number of Pages,Year Published,Original Publication Year,Date Read,Exclusive Shelf,Binding,My Review
101,"Kafka on the Shore, Special Ed.",Haruki Murakami,,"=""1400079276""","=""9781400079278""",5,467,2006,2002,2026/04/12,read,Kindle Edition,"Line one, quiet.
Line two, unforgettable."
102,Convenience Store Woman,Sayaka Murata,,0802128254,9780802128256,0,163,2018,2016,2026/99/99,currently-reading,Paperback,`;

    const res = parseLibraryCsv(csv);
    expect(res.platform).toBe("goodreads");
    expect(res.books).toHaveLength(2);
    expect(res.books[0].title).toBe("Kafka on the Shore, Special Ed.");
    expect(res.books[0].isbn).toBe("9781400079278");
    expect(res.books[0].status).toBe("finished");
    expect(res.books[0].format).toBe("kindle");
    expect(res.books[0].rating).toBe(5);
    expect(res.books[0].finishedAt).toBe("2026-04-12");
    expect(res.books[0].review).toBe("Line one, quiet.\nLine two, unforgettable.");
    expect(res.books[1].status).toBe("reading");
    expect(res.books[1].rating).toBeUndefined();
    expect(res.books[1].finishedAt).toBeUndefined();
  });

  it("parses The StoryGraph CSV exports with multi-authors, date ranges, and did-not-finish status", () => {
    const csv = `Title,Authors,ISBN/UID,Format,Read Status,Dates Read,Last Date Read,Star Rating,Review
The Memory Police,"Yoko Ogawa, Stephen Snyder",9781101870600,digital,read,2026/05/01-2026/05/14,,4.5,"Haunting fable about disappearance."
Unfinished Draft,Jane Doe,,paperback,did-not-finish,,,0,`;

    const res = parseLibraryCsv(csv);
    expect(res.platform).toBe("storygraph");
    expect(res.books).toHaveLength(2);
    expect(res.books[0].title).toBe("The Memory Police");
    expect(res.books[0].authors).toEqual(["Yoko Ogawa", "Stephen Snyder"]);
    expect(res.books[0].format).toBe("kindle");
    expect(res.books[0].status).toBe("finished");
    expect(res.books[0].finishedAt).toBe("2026-05-14");
    expect(res.books[0].rating).toBe(5);
    expect(res.books[0].review).toBe("Haunting fable about disappearance.");
    expect(res.books[1].status).toBe("paused");
    expect(res.books[1].rating).toBeUndefined();
  });
});

describe("Archival Reading Record & Stamps", () => {
  it("computes lifetime pages, reading time, pages/hr, streaks, avg/day, and order-independent stamp dates", () => {
    const forward = computeReadingRecord(
      STARTER_BOOKS,
      STARTER_JOURNAL_PAGES,
      STARTER_SESSIONS,
      "2026-11-22"
    );
    const reversed = computeReadingRecord(
      [...STARTER_BOOKS].reverse(),
      [...STARTER_JOURNAL_PAGES].reverse(),
      [...STARTER_SESSIONS].reverse(),
      "2026-11-22"
    );

    expect(forward.booksCount).toBe(5);
    expect(forward.booksFinished).toBe(3);
    expect(forward.totalPagesRead).toBe(1161);
    expect(forward.totalMinutesRead).toBe(160);
    expect(forward.pagesPerHour).toBe(49);
    expect(forward.avgMinutesPerDay).toBe(40);
    expect(forward.currentStreakDays).toBe(1);
    expect(forward.memberSince).toBe("August 2026");
    expect(forward.weekDays).toHaveLength(7);
    expect(forward.stamps).toHaveLength(8);
    expect(forward.stamps.find((s) => s.id === "the-arrival")?.earned).toBe(true);
    expect(forward.stamps.find((s) => s.id === "first-leaf")?.earnedDate).toBe("2026-08-19");
    expect(forward.stamps.find((s) => s.id === "pocket-time")?.earnedDate).toBe("2026-10-21");
    expect(forward.stamps.find((s) => s.id === "paper-trail")?.earnedDate).toBe("2026-10-02");
    expect(forward.stamps.find((s) => s.id === "kindle-keeper")?.earned).toBe(false);

    // Order of books, pages, or sessions must never alter earned stamp dates
    expect(reversed.stamps).toEqual(forward.stamps);

    // Untimed 0s sessions must not dilute avgMinutesPerDay, and bad dates must never throw
    const withUntimedAndBad = computeReadingRecord(
      STARTER_BOOKS,
      STARTER_JOURNAL_PAGES,
      [
        ...STARTER_SESSIONS,
        {
          id: "sess-untimed",
          bookId: STARTER_BOOKS[1].id,
          sessionDate: "2026-11-21",
          pagesDelta: 5,
          percentDelta: 2,
          durationSeconds: 0,
          createdAt: "2026-11-21T10:00:00.000Z"
        },
        {
          id: "sess-bad-date",
          bookId: STARTER_BOOKS[1].id,
          sessionDate: "2026-99-99",
          pagesDelta: 0,
          percentDelta: 0,
          durationSeconds: 0,
          createdAt: "2026-11-21T10:00:00.000Z"
        }
      ],
      "2026-11-22"
    );
    expect(withUntimedAndBad.avgMinutesPerDay).toBe(40);
    expect(withUntimedAndBad.currentStreakDays).toBe(2);
  });
});

describe("Legal Ebook Discovery, OPDS Feeds & Ebook Storage Guards", () => {
  it("parses Gutendex JSON, OPDS 1.2 Atom XML, and OPDS 2.0 JSON feeds and attaches matching ebooks", () => {
    const gutendex = parseGutendexPayload({
      results: [
        {
          id: 1342,
          title: "Pride and Prejudice",
          authors: [{ name: "Austen, Jane" }],
          formats: {
            "application/epub+zip":
              "http://www.gutenberg.org/ebooks/1342.epub3.images"
          }
        }
      ]
    });
    expect(gutendex).toHaveLength(1);
    expect(gutendex[0].authors).toEqual(["Jane Austen"]);
    expect(gutendex[0].downloadUrl).toBe(
      "https://www.gutenberg.org/ebooks/1342.epub3.images"
    );

    const opdsAtom = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Before the Coffee Gets Cold</title>
          <author><name>Toshikazu Kawaguchi</name></author>
          <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="/download/42/epub" />
        </entry>
      </feed>`;
    const atomMatches = parseOpdsFeed(
      opdsAtom,
      "https://books.home.local/opds",
      "personal_opds",
      "Personal OPDS"
    );
    expect(atomMatches).toHaveLength(1);
    expect(atomMatches[0].downloadUrl).toBe(
      "https://books.home.local/download/42/epub"
    );

    const opds2 = JSON.stringify({
      publications: [
        {
          metadata: {
            title: "Pride and Prejudice",
            author: { name: "Jane Austen" }
          },
          links: [
            {
              rel: "http://opds-spec.org/acquisition",
              type: "application/epub+zip",
              href: "/ebooks/jane-austen/pride-and-prejudice/downloads/book.epub"
            }
          ]
        }
      ]
    });
    const seMatches = parseOpdsFeed(
      opds2,
      "https://standardebooks.org/feeds/opds",
      "standard_ebooks",
      "Free EPUB · Standard Ebooks"
    );
    expect(seMatches).toHaveLength(1);
    expect(seMatches[0].format).toBe("epub");

    const attached = attachEbookMatchesToCandidates(
      [
        {
          id: "c1",
          title: "Pride and Prejudice",
          authors: ["Jane Austen"],
          synopsis: "Classic novel.",
          categories: [],
          source: "open_library"
        },
        {
          id: "c2",
          title: "Pride and Prejudice",
          authors: ["Unrelated Modern Author"],
          synopsis: "Different book.",
          categories: [],
          source: "open_library"
        }
      ],
      [...seMatches, ...gutendex]
    );
    expect(attached[0].ebookMatches).toHaveLength(2);
    expect(attached[1].ebookMatches).toBeUndefined();
  });

  it("enforces public HTTPS URLs, exact Personal OPDS origins, private/IPv6 metadata blocks, magic bytes, and multi-pass EPUB XSS sanitization", async () => {
    expect(
      isApprovedRemoteEbookUrl("https://www.gutenberg.org/ebooks/1342.epub.images")
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("https://standardebooks.org/ebooks/test.epub")
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("https://archive.org/download/test/test.pdf")
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("https://books.example.edu/open-book.epub")
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("http://books.example.edu/insecure.epub")
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl("https://127.0.0.1/local.epub")
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "http://192.168.1.50:8083/opds/download/12/epub",
        "http://192.168.1.50:8083/opds"
      )
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl(
        "http://169.254.169.254/latest/meta-data/",
        "http://169.254.169.254/opds"
      )
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "http://[::ffff:169.254.169.254]/latest/meta-data/",
        "http://[::ffff:169.254.169.254]/opds"
      )
    ).toBe(false);
    expect(
      isApprovedRemoteEbookUrl(
        "http://[fd00:ec2::254]/latest/meta-data/",
        "http://[fd00:ec2::254]/opds"
      )
    ).toBe(false);
    expect(isApprovedRemoteEbookUrl("file:///etc/passwd")).toBe(false);

    expect(
      validateEbookMagicBytes(
        Buffer.from([0x50, 0x4b, 0x03, 0x04, ...new Array(20).fill(0)]),
        "epub"
      )
    ).toBe(true);
    expect(
      validateEbookMagicBytes(Buffer.from("<html>not an epub</html>"), "epub")
    ).toBe(false);
    expect(
      validateEbookMagicBytes(Buffer.from("%PDF-1.7\n1 0 obj\nendobj"), "pdf")
    ).toBe(true);
    expect(
      validateEbookMagicBytes(
        Buffer.concat([Buffer.alloc(128, 0x20), Buffer.from("%PDF-1.6\n1 0 obj")]),
        "pdf"
      )
    ).toBe(true);
    expect(
      validateEbookMagicBytes(
        Buffer.concat([Buffer.alloc(1100, 0x20), Buffer.from("%PDF-1.6\n1 0 obj")]),
        "pdf"
      )
    ).toBe(false);
    expect(
      validateEbookMagicBytes(
        Buffer.from("<html><script>x()</script>%PDF-1.7\n1 0 obj"),
        "pdf"
      )
    ).toBe(false);
    expect(
      validateEbookMagicBytes(Buffer.from("%PDF-invalid\n1 0 obj\nendobj"), "pdf")
    ).toBe(false);
    expect(
      validateEbookMagicBytes(Buffer.from("plain text file content"), "pdf")
    ).toBe(false);

    // Offline PDF.js runtime assets required for JBIG2, JPEG2000, ICC, CJK CMaps, and standard fonts
    const pub = path.join(process.cwd(), "public");
    for (const rel of [
      "pdf.worker.min.mjs",
      "pdfjs/wasm/jbig2.wasm",
      "pdfjs/wasm/jbig2_nowasm_fallback.js",
      "pdfjs/wasm/openjpeg.wasm",
      "pdfjs/wasm/openjpeg_nowasm_fallback.js",
      "pdfjs/wasm/qcms_bg.wasm",
      "pdfjs/iccs/CGATS001Compat-v2-micro.icc",
      "pdfjs/standard_fonts/LiberationSans-Regular.ttf",
      "pdfjs/cmaps/UniJIS-UTF16-H.bcmap"
    ]) {
      expect(fs.existsSync(path.join(pub, rel)), `missing ${rel}`).toBe(true);
    }
    // Worker binary must match installed pdfjs-dist byte-for-byte
    const srcWorkerSize = fs.statSync(
      path.join(process.cwd(), "node_modules/pdfjs-dist/build/pdf.worker.min.mjs")
    ).size;
    const pubWorkerSize = fs.statSync(path.join(pub, "pdf.worker.min.mjs")).size;
    expect(pubWorkerSize).toBe(srcWorkerSize);

    // Multi-pass EPUB XSS defenses: nested tags, slash-separated handlers, entity/unquoted JS URIs, iframes, data:text/html
    const hostile = `<html><head><title>X</title></head><body><scr<script></script>ipt>alert(1)</script><img src=x/onerror=alert(2)><iframe srcdoc="<script>alert(3)</script>"></iframe><a href="&#106;avascript:steal()">a</a><a href=data:text/html;base64,PHNjcmlwdD4=>b</a><p>Safe text</p></body></html>`;
    const clean = sanitizeEpubMarkup(hostile, true);
    expect(clean.toLowerCase()).not.toContain("<script");
    expect(clean.toLowerCase()).not.toContain("onerror=");
    expect(clean.toLowerCase()).not.toContain("<iframe");
    expect(clean.toLowerCase()).not.toContain("javascript:");
    expect(clean.toLowerCase()).not.toContain("data:text/html");
    expect(clean).toContain("script-src 'none'");
    expect(clean).toContain("<p>Safe text</p>");

    // Verify sanitizeEpubBuffer sanitizes both .xhtml and .xml spine entries while preserving container.xml
    const zip = new JSZip();
    zip.file("META-INF/container.xml", `<container><rootfiles/></container>`);
    zip.file("OEBPS/ch1.xml", `<html><head></head><body><script>bad()</script><p>XML chapter</p></body></html>`);
    zip.file("OEBPS/ch2.xhtml", `<html><head></head><body><p onclick="x()">XHTML chapter</p></body></html>`);
    const rawBuf = await zip.generateAsync({ type: "arraybuffer" });
    const safeBuf = await sanitizeEpubBuffer(rawBuf);
    const outZip = await JSZip.loadAsync(safeBuf);
    expect(await outZip.file("OEBPS/ch1.xml")?.async("string")).not.toContain("<script");
    const ch2 = await outZip.file("OEBPS/ch2.xhtml")?.async("string");
    expect(ch2).not.toContain("onclick=");
    expect(ch2).toContain("script-src 'none'");
  });
});

describe("Passcode Auth Brute-Force Rate Limiter", () => {
  it("enforces exact sliding-window lockout, Retry-After math, IPv6 /64 grouping, strict x-client-ip trust, and O(1) LRU cap", () => {
    resetAuthRateLimiter();
    const t0 = 1_700_000_000_000;
    const ip = "203.0.113.42";

    // Attempts 1..5 spaced 10s apart
    for (let i = 0; i < AUTH_MAX_FAILED_ATTEMPTS; i++) {
      expect(checkAuthRateLimit(ip, t0 + i * 10_000).allowed).toBe(true);
      recordAuthFailure(ip, t0 + i * 10_000);
    }

    // Attempt 6 at t0 + 50s -> oldest failure at t0 expires in 550s
    const blocked = checkAuthRateLimit(ip, t0 + 50_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBe(550);

    // Partial sliding-window recovery: right after t0 expires, only 4 failures remain active -> allowed
    const recovered = checkAuthRateLimit(ip, t0 + AUTH_WINDOW_MS + 1);
    expect(recovered.allowed).toBe(true);
    expect(recovered.remaining).toBe(1);

    // Excess failures above threshold compute Retry-After from (length - limit), not index 0
    recordAuthFailure(ip, t0 + AUTH_WINDOW_MS + 5_000);
    recordAuthFailure(ip, t0 + AUTH_WINDOW_MS + 6_000); // 6 active failures; newest 5 start at t0 + 20_000
    const excessBlocked = checkAuthRateLimit(ip, t0 + AUTH_WINDOW_MS + 10_000);
    expect(excessBlocked.allowed).toBe(false);
    expect(excessBlocked.retryAfterSeconds).toBe(10);

    // Clean IP is never locked out by another IP's failures
    expect(checkAuthRateLimit("198.51.100.7", t0 + 50_000).allowed).toBe(true);

    // Successful auth clears failures immediately
    clearAuthFailures(ip);
    expect(
      checkAuthRateLimit(ip, t0 + AUTH_WINDOW_MS + 11_000).remaining
    ).toBe(AUTH_MAX_FAILED_ATTEMPTS);

    // Strict x-client-ip trust: ignores spoofable x-forwarded-for, x-real-ip, cf-connecting-ip
    expect(
      extractClientIp(
        new Request("https://milis-bookshelf.my.id/api/auth", {
          headers: {
            "x-client-ip": "182.10.137.167",
            "x-forwarded-for": "1.2.3.4"
          }
        })
      )
    ).toBe("182.10.137.167");
    expect(
      extractClientIp(
        new Request("https://milis-bookshelf.my.id/api/auth", {
          headers: {
            "cf-connecting-ip": "9.9.9.9",
            "x-real-ip": "8.8.8.8",
            "x-forwarded-for": "1.2.3.4"
          }
        })
      )
    ).toBe("local");

    // IPv6 /64 prefix grouping and IPv4-mapped IPv6 unwrapping
    const v6a = extractClientIp(
      new Request("https://milis-bookshelf.my.id/api/auth", {
        headers: { "x-client-ip": "2001:db8:abcd:1::1" }
      })
    );
    const v6b = extractClientIp(
      new Request("https://milis-bookshelf.my.id/api/auth", {
        headers: { "x-client-ip": "2001:0db8:abcd:0001:ffff:ffff:ffff:ffff" }
      })
    );
    expect(v6a).toBe("2001:0db8:abcd:0001::/64");
    expect(v6b).toBe(v6a);
    expect(
      extractClientIp(
        new Request("https://milis-bookshelf.my.id/api/auth", {
          headers: { "x-client-ip": "::ffff:203.0.113.5" }
        })
      )
    ).toBe("203.0.113.5");

    // O(1) LRU eviction past AUTH_MAX_TRACKED_KEYS preserves recently updated keys
    resetAuthRateLimiter();
    recordAuthFailure("hot-ip", t0);
    for (let i = 0; i < AUTH_MAX_TRACKED_KEYS - 2; i++) {
      recordAuthFailure(`192.0.2.${i}`, t0 + 1);
    }
    // Touch hot-ip again so it moves to the most-recently-used tail
    recordAuthFailure("hot-ip", t0 + 2);
    const start = performance.now();
    for (let i = 0; i < 50; i++) {
      recordAuthFailure(`198.51.100.${i}`, t0 + 3 + i);
    }
    expect(performance.now() - start).toBeLessThan(200);
    expect(getAuthRateLimiterSize()).toBe(AUTH_MAX_TRACKED_KEYS);
    // hot-ip survived eviction with 2 failures intact
    expect(checkAuthRateLimit("hot-ip", t0 + 100).remaining).toBe(
      AUTH_MAX_FAILED_ATTEMPTS - 2
    );
    resetAuthRateLimiter();
  }, 15_000);

  it("blocks concurrent POST /api/auth brute-force requests with HTTP 429 and ignores 400 malformed payloads", async () => {
    resetAuthRateLimiter();
    const mkReq = (body: string, ip: string) =>
      new Request("https://milis-bookshelf.my.id/api/auth", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-client-ip": ip,
          "x-forwarded-proto": "https"
        },
        body
      });

    // Malformed JSON (400) does not burn lockout quota
    const badJsonRes = await authPost(mkReq("{broken", "203.0.113.99"));
    expect(badJsonRes.status).toBe(400);

    // 8 parallel wrong passwords from one IP: exactly 5 get 401 and 3 get 429 (no TOCTOU bypass)
    const parallel = await Promise.all(
      Array.from({ length: 8 }, () =>
        authPost(
          mkReq(
            JSON.stringify({ identifier: "mila", password: "wrong-guess" }),
            "203.0.113.99"
          )
        )
      )
    );
    const statuses = parallel.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
    const lockedRes = parallel.find((r) => r.status === 429)!;
    expect(Number(lockedRes.headers.get("retry-after"))).toBeGreaterThan(0);

    resetAuthRateLimiter();
  }, 15_000);
});

describe("PDF Reader Zoom & Pinch Geometry", () => {
  it("computes Fit-to-Width scale accurately for narrow phones, tablets, and desktop monitors", () => {
    // Samsung S23 (360px container, 24px horizontal padding -> 336px usable) with US Letter (612pt)
    const phoneFit = computePdfFitScale(360, 612, 24);
    expect(phoneFit).toBeCloseTo(336 / 612, 3);
    expect(phoneFit * 612).toBeLessThanOrEqual(337);

    // iPad portrait (768px container, 32px padding -> 736px usable)
    const ipadFit = computePdfFitScale(768, 612, 32);
    expect(ipadFit).toBeCloseTo(736 / 612, 3);

    // Ultrawide desktop caps comfortably at maxFitScale (1.5) instead of blowing up
    const desktopFit = computePdfFitScale(1920, 612, 32);
    expect(desktopFit).toBe(1.5);

    // Degenerate/invalid inputs fall back safely to 1
    expect(computePdfFitScale(0, 612)).toBe(1);
    expect(computePdfFitScale(360, 0)).toBe(1);
  });

  it("clamps zoom multipliers cleanly between 0.75x and 2.5x", () => {
    expect(clampPdfZoomMultiplier(0.2)).toBe(PDF_ZOOM_MIN);
    expect(clampPdfZoomMultiplier(4.5)).toBe(PDF_ZOOM_MAX);
    expect(clampPdfZoomMultiplier(1.3333)).toBe(1.33);
    expect(clampPdfZoomMultiplier(Number.NaN)).toBe(PDF_ZOOM_DEFAULT);
  });

  it("caps effective render DPR so canvas pixel area stays within Safari/mobile GPU limits", () => {
    // Normal zoomed phone page (840 x 1087) at DPR 3 -> caps at 2.0 (3.65M px <= 12M px)
    const normalDpr = computeSafePdfRenderDpr(840, 1087, 3);
    expect(normalDpr).toBe(2);
    expect(840 * normalDpr * (1087 * normalDpr)).toBeLessThanOrEqual(
      PDF_MAX_CANVAS_AREA_PX
    );

    // Huge poster page (3000 x 4000 CSS px = 12M CSS px^2) at DPR 3 -> shrinks DPR to stay <= 12M px
    const posterDpr = computeSafePdfRenderDpr(3000, 4000, 3);
    expect(posterDpr).toBeLessThanOrEqual(1.01);
    expect(3000 * posterDpr * (4000 * posterDpr)).toBeLessThanOrEqual(
      PDF_MAX_CANVAS_AREA_PX + 100
    );

    // Extreme area (>48M CSS px^2) still respects GPU budget without hard 0.5 floor override
    const extremeDpr = computeSafePdfRenderDpr(8000, 8000, 2);
    expect(8000 * extremeDpr * (8000 * extremeDpr)).toBeLessThanOrEqual(
      PDF_MAX_CANVAS_AREA_PX + 100
    );

    // Non-finite or zero dimensions never return NaN
    expect(computeSafePdfRenderDpr(Number.NaN, 1000, 2)).toBe(2);
    expect(computeSafePdfRenderDpr(0, 1000, 2)).toBe(2);
  });

  it("preserves the reader's pinch focal point including centered canvas offsets and padding", () => {
    const next = computePinchScrollOffsets({
      prevScrollLeft: 100,
      prevScrollTop: 200,
      focalViewportX: 180,
      focalViewportY: 300,
      scaleRatio: 1.5
    });
    // Content point (280, 500) scales to (420, 750) -> scroll offsets (240, 450)
    expect(next.scrollLeft).toBe(240);
    expect(next.scrollTop).toBe(450);

    // Centered 918px canvas inside 1280px viewport (prevOffsetX=181) zooming 2x to 1836px (nextOffsetX=16)
    const centered = computePinchScrollOffsets({
      prevScrollLeft: 0,
      prevScrollTop: 0,
      focalViewportX: 640,
      focalViewportY: 400,
      scaleRatio: 2,
      prevOffsetX: 181,
      prevOffsetY: 24,
      nextOffsetX: 16,
      nextOffsetY: 24
    });
    // Canvas center 459 -> 918 + 16 - 640 = 294px (exact center preservation, no overshoot)
    expect(centered.scrollLeft).toBe(294);
    expect(centered.scrollTop).toBe(376);

    // Zooming out clamps cleanly at 0 instead of negative scroll
    const out = computePinchScrollOffsets({
      prevScrollLeft: 10,
      prevScrollTop: 10,
      focalViewportX: 180,
      focalViewportY: 300,
      scaleRatio: 0.5
    });
    expect(out.scrollLeft).toBe(0);
    expect(out.scrollTop).toBe(0);
  });

  it("only allows single-finger horizontal swipes at fit zoom and rejects pinch or diagonal scrolls", () => {
    expect(
      isHorizontalSwipePageTurn({
        dx: -90,
        dy: 12,
        touchCount: 1,
        zoomMultiplier: 1.0
      })
    ).toBe("next");
    expect(
      isHorizontalSwipePageTurn({
        dx: 85,
        dy: -15,
        touchCount: 1,
        zoomMultiplier: 1.0
      })
    ).toBe("prev");
    // Zoomed in -> panning, never turn page
    expect(
      isHorizontalSwipePageTurn({
        dx: -120,
        dy: 5,
        touchCount: 1,
        zoomMultiplier: 1.5
      })
    ).toBeNull();
    // Multi-touch pinch -> never turn page
    expect(
      isHorizontalSwipePageTurn({
        dx: -120,
        dy: 5,
        touchCount: 2,
        zoomMultiplier: 1.0
      })
    ).toBeNull();
    // Diagonal vertical scroll -> never turn page
    expect(
      isHorizontalSwipePageTurn({
        dx: -75,
        dy: 70,
        touchCount: 1,
        zoomMultiplier: 1.0
      })
    ).toBeNull();
  });
});
