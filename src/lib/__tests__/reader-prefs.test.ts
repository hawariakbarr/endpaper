import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyKindleTapZone,
  clearReaderPrefs,
  DEFAULT_READER_PREFS,
  loadReaderPrefs,
  READER_COMFORT_PRESETS,
  resolveIframeViewportX,
  saveReaderPrefs,
  type ReaderPrefs
} from "@/lib/reader-prefs";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    }
  };
}

describe("reader prefs (localStorage)", () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.stubGlobal("localStorage", storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns defaults when nothing is stored", () => {
    const prefs = loadReaderPrefs("book-123", "paper");
    expect(prefs).toEqual({
      ...DEFAULT_READER_PREFS,
      theme: "paper"
    });
  });

  it("uses the global default theme when no per-book prefs exist", () => {
    const prefs = loadReaderPrefs("book-123", "night");
    expect(prefs.theme).toBe("night");
  });

  it("round-trips saved prefs per book", () => {
    const prefs: ReaderPrefs = {
      theme: "sepia",
      fontSizePct: 130,
      fontFamily: "sans",
      lineHeight: "relaxed",
      margins: "wide",
      distractFree: true,
      showAnnotations: false,
      defaultHighlightColor: "sage",
      defaultAnnotationStyle: "underline"
    };
    saveReaderPrefs("book-123", prefs);
    expect(loadReaderPrefs("book-123", "paper")).toEqual(prefs);
    // Different book -> still defaults
    expect(loadReaderPrefs("book-456", "paper").theme).toBe("paper");
    expect(loadReaderPrefs("book-456", "paper").showAnnotations).toBe(true);
    expect(loadReaderPrefs("book-456", "paper").defaultHighlightColor).toBe(
      "amber"
    );
    expect(loadReaderPrefs("book-456", "paper").defaultAnnotationStyle).toBe(
      "highlight"
    );
  });

  it("falls back to defaults on corrupt JSON", () => {
    storage.setItem("exlibris_reader_prefs:book-789", "{not valid json");
    const prefs = loadReaderPrefs("book-789", "paper");
    expect(prefs).toEqual({ ...DEFAULT_READER_PREFS, theme: "paper" });
  });

  it("clearReaderPrefs removes the book's entry", () => {
    saveReaderPrefs("book-x", { ...DEFAULT_READER_PREFS, theme: "sepia" });
    clearReaderPrefs("book-x");
    expect(loadReaderPrefs("book-x", "paper").theme).toBe("paper");
  });

  it("ignores stored entries with invalid field values", () => {
    storage.setItem(
      "exlibris_reader_prefs:book-y",
      JSON.stringify({
        theme: "neon",
        fontSizePct: 9999,
        fontFamily: "comic",
        lineHeight: "giant",
        margins: "infinite",
        distractFree: "yes",
        defaultAnnotationStyle: "sparkle"
      })
    );
    const prefs = loadReaderPrefs("book-y", "paper");
    expect(prefs.theme).toBe("paper");
    expect(prefs.fontSizePct).toBe(110);
    expect(prefs.fontFamily).toBe("serif");
    expect(prefs.lineHeight).toBe("normal");
    expect(prefs.margins).toBe("medium");
    expect(prefs.distractFree).toBe(false);
    expect(prefs.showAnnotations).toBe(true);
    expect(prefs.defaultHighlightColor).toBe("amber");
    expect(prefs.defaultAnnotationStyle).toBe("highlight");
  });

  it("tolerates missing storage without throwing", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(loadReaderPrefs("book-z", "night")).toEqual({
      ...DEFAULT_READER_PREFS,
      theme: "night"
    });
    expect(() =>
      saveReaderPrefs("book-z", { ...DEFAULT_READER_PREFS, theme: "sepia" })
    ).not.toThrow();
    expect(() => clearReaderPrefs("book-z")).not.toThrow();
  });

  it("exposes valid 1-click reading comfort presets covering paper, sepia, and night", () => {
    expect(READER_COMFORT_PRESETS.map((p) => p.id)).toEqual([
      "paperback",
      "large_print",
      "warm_sepia",
      "night_quiet"
    ]);
    for (const preset of READER_COMFORT_PRESETS) {
      expect(preset.patch.fontSizePct).toBeGreaterThanOrEqual(85);
      expect(preset.patch.fontSizePct).toBeLessThanOrEqual(155);
      expect(preset.label).not.toMatch(/paper|sepia|night/i);
    }
  });
});

describe("Kindle tap-zone geometry & epub.js multi-column coordinate mapping", () => {
  it("splits surface width into 22% prev / 56% center / 22% next", () => {
    // 1000px surface starting at x=100
    expect(classifyKindleTapZone(100, 100, 1000)).toBe("prev");
    expect(classifyKindleTapZone(319, 100, 1000)).toBe("prev");
    expect(classifyKindleTapZone(320, 100, 1000)).toBe("center");
    expect(classifyKindleTapZone(600, 100, 1000)).toBe("center");
    expect(classifyKindleTapZone(880, 100, 1000)).toBe("center");
    expect(classifyKindleTapZone(881, 100, 1000)).toBe("next");
    expect(classifyKindleTapZone(1100, 100, 1000)).toBe("next");
  });

  it("falls back safely to center on degenerate zero/negative width", () => {
    expect(classifyKindleTapZone(200, 0, 0)).toBe("center");
    expect(classifyKindleTapZone(200, 0, -50)).toBe("center");
  });

  it("cancels epub.js horizontal multi-column scrollLeft when mapping iframe clientX to viewportX", () => {
    // Page 1: margin left = 48px, scrollLeft = 0 -> iframeRect.left = 48
    expect(resolveIframeViewportX(80, 48)).toBe(128);
    // Page 8: margin left = 48px, scrollLeft = 5280 -> iframeRect.left = -5232, iframe clientX = 5360
    const viewportX = resolveIframeViewportX(5360, -5232);
    expect(viewportX).toBe(128);
    expect(classifyKindleTapZone(viewportX, 0, 820)).toBe("prev");

    // Center tap on Page 8: localX = 360 -> iframe clientX = 5640
    const centerViewportX = resolveIframeViewportX(5640, -5232);
    expect(centerViewportX).toBe(408);
    expect(classifyKindleTapZone(centerViewportX, 0, 820)).toBe("center");
  });
});

