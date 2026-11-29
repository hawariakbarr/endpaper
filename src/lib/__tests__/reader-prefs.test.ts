import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearReaderPrefs,
  DEFAULT_READER_PREFS,
  loadReaderPrefs,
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
      distractFree: true
    };
    saveReaderPrefs("book-123", prefs);
    expect(loadReaderPrefs("book-123", "paper")).toEqual(prefs);
    // Different book -> still defaults
    expect(loadReaderPrefs("book-456", "paper").theme).toBe("paper");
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
        distractFree: "yes"
      })
    );
    const prefs = loadReaderPrefs("book-y", "paper");
    expect(prefs.theme).toBe("paper");
    expect(prefs.fontSizePct).toBe(110);
    expect(prefs.fontFamily).toBe("serif");
    expect(prefs.lineHeight).toBe("normal");
    expect(prefs.margins).toBe("medium");
    expect(prefs.distractFree).toBe(false);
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
});
