import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addReaderBookmark,
  clearReaderBookmarks,
  loadReaderBookmarks,
  removeReaderBookmark
} from "@/lib/reader-bookmarks";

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

describe("reader bookmarks (localStorage)", () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.stubGlobal("localStorage", storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns empty list when nothing is stored", () => {
    expect(loadReaderBookmarks("book-1")).toEqual([]);
  });

  it("adds, deduplicates by location key, and isolates bookmarks per book", () => {
    const first = addReaderBookmark("book-1", {
      label: "Chapter 3 (24%)",
      cfi: "epubcfi(/6/6!/4/2/1:0)"
    });
    expect(first).toHaveLength(1);
    expect(first[0].label).toBe("Chapter 3 (24%)");

    // Adding same CFI again does not duplicate
    const dup = addReaderBookmark("book-1", {
      label: "Chapter 3 (24%)",
      cfi: "epubcfi(/6/6!/4/2/1:0)"
    });
    expect(dup).toHaveLength(1);

    // Different book stays isolated
    expect(loadReaderBookmarks("book-2")).toEqual([]);
  });

  it("removes individual bookmarks and clears all for a book", () => {
    const added = addReaderBookmark("book-pdf", {
      label: "Page 12 / 240",
      pageNumber: 12
    });
    const afterAdd2 = addReaderBookmark("book-pdf", {
      label: "Page 45 / 240",
      pageNumber: 45
    });
    expect(afterAdd2).toHaveLength(2);

    const afterRemove = removeReaderBookmark("book-pdf", added[0].id);
    expect(afterRemove).toHaveLength(1);
    expect(afterRemove[0].pageNumber).toBe(45);

    clearReaderBookmarks("book-pdf");
    expect(loadReaderBookmarks("book-pdf")).toEqual([]);
  });

  it("recovers cleanly from corrupt JSON or missing storage", () => {
    storage.setItem("exlibris_reader_bookmarks:book-bad", "{broken");
    expect(loadReaderBookmarks("book-bad")).toEqual([]);

    vi.stubGlobal("localStorage", undefined);
    expect(loadReaderBookmarks("book-bad")).toEqual([]);
    expect(
      addReaderBookmark("book-bad", { label: "Page 1", pageNumber: 1 })
    ).toEqual([]);
  });
});
