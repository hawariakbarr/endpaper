import { afterEach, describe, expect, it, vi } from "vitest";
import type { WrapUpSummary } from "@/lib/wrap-up";
import {
  exportWrapUpSlidePngBlob,
  getWrappedSlideVisual,
  isSafeWrapUpCoverUrl,
  loadCoverImagesForWrapUp,
  renderWrapUpSlideToCanvas,
  WRAP_UP_SAFE_BOTTOM,
  WRAP_UP_SAFE_TOP,
  WRAP_UP_STORY_HEIGHT,
  WRAP_UP_STORY_WIDTH,
  type WrapUpCardTheme,
  type WrapUpSlideId
} from "@/lib/wrap-up-canvas";

interface RecordedCall {
  method: string;
  args: unknown[];
}

function createMockCanvasContext() {
  const calls: RecordedCall[] = [];
  const fillTexts: Array<{ text: string; x: number; y: number }> = [];
  const fillRects: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    fillStyle: unknown;
  }> = [];
  let currentFillStyle: unknown = "#000000";
  let translateStack: Array<{ x: number; y: number }> = [{ x: 0, y: 0 }];

  const gradientMock = () => ({
    addColorStop: vi.fn()
  });

  const ctx: Record<string, unknown> = {
    get fillStyle() {
      return currentFillStyle;
    },
    set fillStyle(val: unknown) {
      currentFillStyle = val;
    },
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "16px sans-serif",
    textAlign: "left",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,

    save: vi.fn(() => {
      const top = translateStack[translateStack.length - 1];
      translateStack.push({ ...top });
      calls.push({ method: "save", args: [] });
    }),
    restore: vi.fn(() => {
      if (translateStack.length > 1) translateStack.pop();
      calls.push({ method: "restore", args: [] });
    }),
    translate: vi.fn((x: number, y: number) => {
      const top = translateStack[translateStack.length - 1];
      top.x += x;
      top.y += y;
    }),
    scale: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    setLineDash: vi.fn(),
    createLinearGradient: vi.fn((...args: unknown[]) => {
      calls.push({ method: "createLinearGradient", args });
      return gradientMock();
    }),
    createRadialGradient: vi.fn((...args: unknown[]) => {
      calls.push({ method: "createRadialGradient", args });
      return gradientMock();
    }),
    measureText: vi.fn((text: string) => ({
      width: text.length * 10
    })),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      fillRects.push({ x, y, w, h, fillStyle: currentFillStyle });
      calls.push({ method: "fillRect", args: [x, y, w, h] });
    }),
    strokeRect: vi.fn((x: number, y: number, w: number, h: number) => {
      calls.push({ method: "strokeRect", args: [x, y, w, h] });
    }),
    fillText: vi.fn((text: string, x: number, y: number) => {
      const top = translateStack[translateStack.length - 1];
      fillTexts.push({ text, x: top.x + x, y: top.y + y });
      calls.push({ method: "fillText", args: [text, top.x + x, top.y + y] });
    }),
    drawImage: vi.fn((...args: unknown[]) => {
      calls.push({ method: "drawImage", args });
    })
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    calls,
    fillTexts,
    fillRects,
    reset() {
      calls.length = 0;
      fillTexts.length = 0;
      fillRects.length = 0;
      translateStack = [{ x: 0, y: 0 }];
    }
  };
}

function createMockCanvas(mockCtx: CanvasRenderingContext2D) {
  return {
    width: 0,
    height: 0,
    getContext: vi.fn(() => mockCtx),
    toBlob: vi.fn((cb: (b: Blob | null) => void) => {
      cb(new Blob(["png"], { type: "image/png" }));
    })
  } as unknown as HTMLCanvasElement;
}

function makeSampleSummary(
  overrides: Partial<WrapUpSummary> = {}
): WrapUpSummary {
  const books = Array.from({ length: 7 }, (_, i) => ({
    id: `book-${i + 1}`,
    title: `Editorial Volume ${i + 1}`,
    authors: [`Author ${i + 1}`],
    coverUrl: i % 2 === 0 ? `/api/covers/cover-${i + 1}.jpg` : undefined,
    spineColor: i % 2 === 0 ? "#263B59" : "#B85D3B",
    spineTextColor: "#FAF8F3",
    status: "finished" as const,
    pages: 220 + i * 45,
    rating: 5,
    isFavorite: i === 0,
    genre: "Literary Fiction" as const,
    finishedAt: "2026-06-15"
  }));

  return {
    period: { kind: "year", year: 2026 },
    periodLabel: "2026",
    periodSubLabel: "Year in Review",
    isEarlyReader: false,
    hasAnyActivity: true,
    booksFinished: 7,
    booksInProgress: 2,
    totalPagesRead: 2485,
    totalMinutesRead: 1520,
    totalHoursFormatted: "25h 20m",
    yearlyGoal: 12,
    goalPct: 58,
    topGenres: [
      { genre: "Literary Fiction", count: 4, percentage: 57 },
      { genre: "Essays", count: 2, percentage: 29 },
      { genre: "Poetry", count: 1, percentage: 14 }
    ],
    persona: {
      id: "quiet-storyteller",
      title: "The Quiet Storyteller",
      tagline:
        "Drawn to intimate voices, atmospheric prose, and stories that linger.",
      accent: "terracotta"
    },
    readingAura: {
      primaryHex: "#6366F1",
      secondaryHex: "#10B981",
      tertiaryHex: "#FDE68A",
      label: "Indigo & Emerald",
      moodDescription:
        "Equal parts reflective and curious, shaped by Literary Fiction and Essays."
    },
    funFacts: {
      headlineHook: "You didn't just read — you lived inside 7 worlds.",
      stackComparison:
        "2,485 pages stacked is ~21 cm tall — about 2.1 coffee mugs high.",
      timeComparison:
        "That's 14.5 Jakarta–Bali flights spent lost in chapters.",
      highlightTagline: "14 lines kept & 6 notes tucked in the margins."
    },
    mosaicBooks: books,
    longestBook: books[6],
    shortestBook: books[0],
    favoriteBook: books[0],
    activityBuckets: [
      { key: "2026-01", label: "Jan", pages: 180, minutes: 120, sessionsCount: 3, booksFinished: 1 },
      { key: "2026-02", label: "Feb", pages: 210, minutes: 140, sessionsCount: 4, booksFinished: 0 },
      { key: "2026-03", label: "Mar", pages: 320, minutes: 200, sessionsCount: 5, booksFinished: 1 },
      { key: "2026-04", label: "Apr", pages: 0, minutes: 0, sessionsCount: 0, booksFinished: 0 },
      { key: "2026-05", label: "May", pages: 410, minutes: 260, sessionsCount: 7, booksFinished: 1 },
      { key: "2026-06", label: "Jun", pages: 540, minutes: 330, sessionsCount: 8, booksFinished: 2 },
      { key: "2026-07", label: "Jul", pages: 190, minutes: 110, sessionsCount: 3, booksFinished: 0 },
      { key: "2026-08", label: "Aug", pages: 230, minutes: 140, sessionsCount: 4, booksFinished: 1 },
      { key: "2026-09", label: "Sep", pages: 140, minutes: 80, sessionsCount: 2, booksFinished: 0 },
      { key: "2026-10", label: "Oct", pages: 120, minutes: 70, sessionsCount: 2, booksFinished: 1 },
      { key: "2026-11", label: "Nov", pages: 95, minutes: 50, sessionsCount: 1, booksFinished: 0 },
      { key: "2026-12", label: "Dec", pages: 50, minutes: 20, sessionsCount: 1, booksFinished: 0 }
    ],
    peakBucket: {
      key: "2026-06",
      label: "Jun",
      pages: 540,
      minutes: 330,
      sessionsCount: 8,
      booksFinished: 2
    },
    longestStreakDays: 9,
    activeDaysCount: 40,
    pagesPerHour: 98,
    avgMinutesPerActiveDay: 38,
    keptLines: [
      {
        id: "line-1",
        bookId: "book-1",
        bookTitle: "Editorial Volume 1",
        bookAuthors: ["Author 1"],
        text: "We read to know we are not alone in the quiet hours between chapters.",
        location: "Page 48",
        notePreview: "Favorite opening thought",
        kind: "highlight",
        createdAt: "2026-06-01T10:00:00Z"
      },
      {
        id: "line-2",
        bookId: "book-2",
        bookTitle: "Editorial Volume 2",
        bookAuthors: ["Author 2"],
        text: "Every margin note is a letter sent forward to a future self.",
        kind: "quote",
        createdAt: "2026-05-12T08:30:00Z"
      }
    ],
    totalHighlightsCount: 14,
    totalNotesCount: 6,
    ...overrides
  };
}

const ALL_SLIDES: WrapUpSlideId[] = [
  "opening",
  "persona",
  "mosaic",
  "rhythm",
  "lines",
  "poster"
];
const ALL_THEMES: WrapUpCardTheme[] = ["wrapped", "paper", "night"];

describe("wrap-up-canvas renderer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders all 6 slides across wrapped, paper, and night themes at exact 1080x1920 within safe zones", () => {
    const summary = makeSampleSummary();
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);

    for (const theme of ALL_THEMES) {
      const expectedBg = theme === "paper" ? "#F6F2EA" : "#151311";

      for (const slide of ALL_SLIDES) {
        mock.reset();
        const out = renderWrapUpSlideToCanvas(canvas, {
          summary,
          slide,
          theme
        });

        expect(out).toBe(canvas);
        expect(canvas.width).toBe(WRAP_UP_STORY_WIDTH);
        expect(canvas.height).toBe(WRAP_UP_STORY_HEIGHT);
        expect(canvas.width).toBe(1080);
        expect(canvas.height).toBe(1920);

        if (theme === "wrapped") {
          const linearGrads = mock.calls.filter(
            (c) => c.method === "createLinearGradient"
          );
          const radialGrads = mock.calls.filter(
            (c) => c.method === "createRadialGradient"
          );
          expect(linearGrads.length).toBeGreaterThanOrEqual(1);
          expect(radialGrads.length).toBeGreaterThanOrEqual(3);
        } else {
          // Background fill matches theme palette
          const bgRect = mock.fillRects.find(
            (r) =>
              r.x === 0 &&
              r.y === 0 &&
              r.w === 1080 &&
              r.h === 1920 &&
              r.fillStyle === expectedBg
          );
          expect(bgRect).toBeDefined();
        }

        // All rendered text resides within Instagram Story safe zones (200..1690)
        expect(mock.fillTexts.length).toBeGreaterThan(5);
        for (const t of mock.fillTexts) {
          expect(t.y).toBeGreaterThanOrEqual(WRAP_UP_SAFE_TOP);
          expect(t.y).toBeLessThanOrEqual(WRAP_UP_SAFE_BOTTOM);
        }

        // Zero "Ex Libris" branding anywhere in text output
        const joinedChars = mock.fillTexts.map((t) => t.text).join("");
        expect(joinedChars.toLowerCase()).not.toContain("ex libris");
        expect(joinedChars).toContain("ENDPAPER");
      }
    }
  });

  it("provides distinct vibrant slide visuals and renders Reading Aura + funFacts in wrapped theme", () => {
    const summary = makeSampleSummary();
    const visuals = ALL_SLIDES.map((slide) =>
      getWrappedSlideVisual(slide, summary.readingAura)
    );

    // Every slide has a distinct primary gradient midpoint
    const midStops = visuals.map((v) => v.gradientStops[1]);
    expect(new Set(midStops).size).toBe(6);

    // Persona and Poster are driven directly by readingAura
    const personaVisual = getWrappedSlideVisual("persona", summary.readingAura);
    expect(personaVisual.gradientStops).toContain(summary.readingAura.primaryHex);
    expect(personaVisual.gradientStops).toContain(
      summary.readingAura.secondaryHex
    );
    expect(personaVisual.orbColors).toContain(summary.readingAura.tertiaryHex);

    const posterVisual = getWrappedSlideVisual("poster", summary.readingAura);
    expect(posterVisual.gradientStops[0]).toBe("#0C0B10");
    expect(posterVisual.orbColors).toContain(summary.readingAura.primaryHex);
    expect(posterVisual.orbColors).toContain(summary.readingAura.secondaryHex);
    expect(posterVisual.hasConfetti).toBe(true);

    const openingVisual = getWrappedSlideVisual("opening", summary.readingAura);
    expect(openingVisual.hasConfetti).toBe(true);

    // Verify rendered wrapped text includes funFacts on opening & rhythm and Reading Aura on persona & poster
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);

    renderWrapUpSlideToCanvas(canvas, {
      summary,
      slide: "opening",
      theme: "wrapped"
    });
    const openingText = mock.fillTexts.map((t) => t.text).join(" ");
    expect(openingText).toContain("7 worlds");
    expect(openingText).toContain("coffee mugs");

    mock.reset();
    renderWrapUpSlideToCanvas(canvas, {
      summary,
      slide: "persona",
      theme: "wrapped"
    });
    const personaText = mock.fillTexts.map((t) => t.text).join("");
    expect(personaText).toContain("READING AURA");
    expect(personaText).toContain("INDIGO & EMERALD");

    mock.reset();
    renderWrapUpSlideToCanvas(canvas, {
      summary,
      slide: "rhythm",
      theme: "wrapped"
    });
    const rhythmText = mock.fillTexts.map((t) => t.text).join(" ");
    expect(rhythmText).toContain("Jakarta–Bali");

    mock.reset();
    renderWrapUpSlideToCanvas(canvas, {
      summary,
      slide: "poster",
      theme: "wrapped"
    });
    const posterText = mock.fillTexts.map((t) => t.text).join("");
    expect(posterText).toContain("READING AURA");
    expect(posterText).toContain("INDIGO & EMERALD");
  });

  it("handles early-reader fallback (0 finished, >0 in progress) and zero yearlyGoal on opening slide", () => {
    const summary = makeSampleSummary({
      booksFinished: 0,
      booksInProgress: 3,
      yearlyGoal: 0,
      goalPct: 0,
      isEarlyReader: true
    });
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);

    renderWrapUpSlideToCanvas(canvas, {
      summary,
      slide: "opening",
      theme: "paper"
    });

    const texts = mock.fillTexts.map((t) => t.text).join("");
    expect(texts).toContain("3");
    expect(texts).toContain("BOOKS IN PROGRESS");
    expect(texts).not.toContain("YEARLY READING GOAL");
  });

  it("uses provided coverImages on mosaic and poster slides and falls back safely when absent or invalid", () => {
    const summary = makeSampleSummary();
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);

    const validImg = {
      naturalWidth: 400,
      naturalHeight: 600,
      width: 400,
      height: 600
    } as unknown as HTMLImageElement;
    const brokenImg = {
      naturalWidth: 0,
      naturalHeight: 0,
      width: 0,
      height: 0
    } as unknown as HTMLImageElement;

    const coverImages = new Map<string, HTMLImageElement>([
      ["book-1", validImg],
      ["book-2", brokenImg]
    ]);

    renderWrapUpSlideToCanvas(canvas, {
      summary,
      slide: "mosaic",
      theme: "paper",
      coverImages
    });
    const drawImgCallsMosaic = mock.calls.filter(
      (c) => c.method === "drawImage"
    );
    expect(drawImgCallsMosaic.length).toBe(1);

    mock.reset();
    renderWrapUpSlideToCanvas(canvas, {
      summary,
      slide: "poster",
      theme: "night",
      coverImages
    });
    const drawImgCallsPoster = mock.calls.filter(
      (c) => c.method === "drawImage"
    );
    expect(drawImgCallsPoster.length).toBe(1);
  });

  it("handles empty states cleanly across persona, mosaic, rhythm, lines, and poster", () => {
    const emptySummary = makeSampleSummary({
      booksFinished: 0,
      booksInProgress: 0,
      totalPagesRead: 0,
      totalMinutesRead: 0,
      totalHoursFormatted: "0m",
      topGenres: [],
      mosaicBooks: [],
      longestBook: null,
      shortestBook: null,
      favoriteBook: null,
      activityBuckets: [],
      peakBucket: null,
      longestStreakDays: 0,
      activeDaysCount: 0,
      pagesPerHour: null,
      avgMinutesPerActiveDay: 0,
      keptLines: [],
      totalHighlightsCount: 0,
      totalNotesCount: 0
    });

    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);

    for (const slide of ALL_SLIDES) {
      mock.reset();
      expect(() =>
        renderWrapUpSlideToCanvas(canvas, {
          summary: emptySummary,
          slide,
          theme: "paper"
        })
      ).not.toThrow();
      expect(canvas.width).toBe(1080);
      expect(canvas.height).toBe(1920);
    }
  });

  it("renders selected keptLineIndex and clamps out-of-range indices on lines slide", () => {
    const summary = makeSampleSummary();
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);

    renderWrapUpSlideToCanvas(canvas, {
      summary,
      slide: "lines",
      theme: "night",
      keptLineIndex: 99
    });

    const joined = mock.fillTexts.map((t) => t.text).join(" ");
    expect(joined).toContain("Editorial Volume 2");
    expect(joined).toContain("future self");
  });

  it("exports a PNG Blob via exportWrapUpSlidePngBlob when document is present", async () => {
    const summary = makeSampleSummary();
    const mock = createMockCanvasContext();
    const canvas = createMockCanvas(mock.ctx);

    vi.stubGlobal("document", {
      fonts: { ready: Promise.resolve() },
      createElement: vi.fn((tag: string) => {
        if (tag === "canvas") return canvas;
        throw new Error(`Unexpected tag: ${tag}`);
      })
    });

    const blob = await exportWrapUpSlidePngBlob({
      summary,
      slide: "poster",
      theme: "paper"
    });

    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("image/png");
    expect(canvas.width).toBe(1080);
    expect(canvas.height).toBe(1920);
  });
});

describe("loadCoverImagesForWrapUp & safe URL filtering", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("only allows local /api/covers/... or safe raster data URLs", () => {
    expect(isSafeWrapUpCoverUrl("/api/covers/abc.jpg")).toBe(true);
    expect(isSafeWrapUpCoverUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isSafeWrapUpCoverUrl("data:image/jpeg;base64,/9j/4AAQ")).toBe(true);

    expect(isSafeWrapUpCoverUrl("")).toBe(false);
    expect(isSafeWrapUpCoverUrl(undefined)).toBe(false);
    expect(isSafeWrapUpCoverUrl("https://books.google.com/cover.jpg")).toBe(false);
    expect(isSafeWrapUpCoverUrl("http://evil.example/api/covers/a.jpg")).toBe(false);
    expect(isSafeWrapUpCoverUrl("//evil.example/api/covers/a.jpg")).toBe(false);
    expect(isSafeWrapUpCoverUrl("data:image/svg+xml,<svg/>")).toBe(false);
    expect(isSafeWrapUpCoverUrl("javascript:alert(1)")).toBe(false);
  });

  it("returns empty map cleanly in Node when Image is unavailable", async () => {
    const summary = makeSampleSummary();
    const map = await loadCoverImagesForWrapUp(summary.mosaicBooks);
    expect(map.size).toBe(0);
  });

  it("loads safe cover URLs with crossOrigin='anonymous' and swallows failures cleanly", async () => {
    const loadedSrcs: string[] = [];
    const crossOrigins: Array<string | null> = [];

    class MockImage {
      crossOrigin: string | null = null;
      naturalWidth = 0;
      naturalHeight = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = "";

      get src() {
        return this._src;
      }
      set src(val: string) {
        this._src = val;
        loadedSrcs.push(val);
        crossOrigins.push(this.crossOrigin);
        queueMicrotask(() => {
          if (val.includes("fail")) {
            this.onerror?.();
          } else if (val.includes("zero")) {
            this.naturalWidth = 0;
            this.naturalHeight = 0;
            this.onload?.();
          } else {
            this.naturalWidth = 300;
            this.naturalHeight = 450;
            this.onload?.();
          }
        });
      }
    }

    vi.stubGlobal("Image", MockImage);

    const books = makeSampleSummary().mosaicBooks.slice(0, 5);
    books[0].coverUrl = "/api/covers/good.jpg";
    books[1].coverUrl = "https://untrusted.example.com/bad.jpg";
    books[2].coverUrl = "/api/covers/fail.jpg";
    books[3].coverUrl = "/api/covers/zero.jpg";
    books[4].coverUrl = "data:image/png;base64,AAAA";

    const map = await loadCoverImagesForWrapUp(books);

    // Cross-origin external URL was never requested
    expect(loadedSrcs).not.toContain("https://untrusted.example.com/bad.jpg");
    // Only valid non-zero images were added
    expect(map.has(books[0].id)).toBe(true);
    expect(map.has(books[4].id)).toBe(true);
    expect(map.has(books[1].id)).toBe(false);
    expect(map.has(books[2].id)).toBe(false);
    expect(map.has(books[3].id)).toBe(false);
    expect(crossOrigins.every((c) => c === "anonymous")).toBe(true);
  });
});
