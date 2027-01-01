import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  BOOKCASE_ROW_GAP_PX,
  BOOKCASE_ROW_PADDING_X_PX,
  SHELF_STYLES,
  bookcaseBaseSpineWidthPx,
  bookcaseSpineWidthPx,
  chunkBookcaseRows,
  chunkIntoRows,
  chunkIntoStacks,
  deterministicBookHeightRatio,
  deterministicStackOffsetPx,
  normalizeShelfStyle
} from "@/lib/shelf-styles";
import {
  openLibraryDb,
  readStoreFromSqlite,
  writeStoreToSqlite
} from "@/lib/sqlite-store";

describe("Shelf Style domain helpers & SQLite persistence", () => {
  it("normalizes valid shelf styles and defaults unknown/missing values to carousel", () => {
    expect(SHELF_STYLES.map((s) => s.id)).toEqual([
      "carousel",
      "bookcase",
      "ledge",
      "stacks"
    ]);
    expect(normalizeShelfStyle("bookcase")).toBe("bookcase");
    expect(normalizeShelfStyle("ledge")).toBe("ledge");
    expect(normalizeShelfStyle("stacks")).toBe("stacks");
    expect(normalizeShelfStyle("carousel")).toBe("carousel");
    expect(normalizeShelfStyle(undefined)).toBe("carousel");
    expect(normalizeShelfStyle("unknown-style")).toBe("carousel");
    expect(normalizeShelfStyle(42)).toBe("carousel");
  });

  it("computes deterministic organic heights in [0.86, 1.00] and stack offsets in [-5, +5]", () => {
    const h1 = deterministicBookHeightRatio({
      id: "book-a",
      format: "physical",
      isPersonalJournal: false,
      pageCount: 320
    });
    const h2 = deterministicBookHeightRatio({
      id: "book-a",
      format: "physical",
      isPersonalJournal: false,
      pageCount: 320
    });
    expect(h1).toBe(h2);
    expect(h1).toBeGreaterThanOrEqual(0.86);
    expect(h1).toBeLessThanOrEqual(1);
    expect(
      deterministicBookHeightRatio({
        id: "journal",
        format: "physical",
        isPersonalJournal: true
      })
    ).toBe(0.98);

    const offset = deterministicStackOffsetPx("book-a");
    expect(offset).toBe(deterministicStackOffsetPx("book-a"));
    expect(offset).toBeGreaterThanOrEqual(-5);
    expect(offset).toBeLessThanOrEqual(5);
  });

  it("chunks rows and balanced stacks of up to 5 books while keeping index 0 (Personal Journal) first", () => {
    expect(chunkIntoRows([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunkIntoStacks([], 5)).toEqual([]);
    expect(chunkIntoStacks(["J", "B1", "B2"], 5)).toEqual([["J", "B1", "B2"]]);
    // 6 items -> balanced 3 + 3 instead of 5 + 1 orphan
    expect(chunkIntoStacks(["J", "B1", "B2", "B3", "B4", "B5"], 5)).toEqual([
      ["J", "B1", "B2"],
      ["B3", "B4", "B5"]
    ]);
    // 11 items -> balanced 4 + 4 + 3, Personal Journal stays first in Stack 1
    const stacks = chunkIntoStacks(
      ["J", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
      5
    );
    expect(stacks.map((s) => s.length)).toEqual([4, 4, 3]);
    expect(stacks[0][0]).toBe("J");

    // Width-aware bookcase row packer guarantees no row overflows maxRowWidthPx
    const thickBooks = [
      { id: "1", w: 60 },
      { id: "2", w: 60 },
      { id: "3", w: 60 },
      { id: "4", w: 60 }
    ];
    const packed = chunkBookcaseRows(thickBooks, (b) => b.w, 130, 5);
    expect(packed).toEqual([
      [thickBooks[0], thickBooks[1]],
      [thickBooks[2], thickBooks[3]]
    ]);

    // Every viewport width packs exact integer pixel spines inside boardWidth - 2*padding
    const samplePages = Array.from({ length: 35 }, (_, i) => 140 + ((i * 137) % 800));
    for (const vw of [360, 375, 412, 768, 1024, 1110, 1280, 1440, 1920]) {
      const boardWidth = Math.min(1088, vw - (vw >= 640 ? 64 : 32));
      const usableWidth = boardWidth - BOOKCASE_ROW_PADDING_X_PX * 2;
      const baseW = bookcaseBaseSpineWidthPx(vw);
      const rows = chunkBookcaseRows(
        samplePages,
        (pages) => bookcaseSpineWidthPx(pages, baseW),
        usableWidth,
        BOOKCASE_ROW_GAP_PX
      );
      for (const row of rows) {
        const totalPx =
          row.reduce((sum, p) => sum + bookcaseSpineWidthPx(p, baseW), 0) +
          Math.max(0, row.length - 1) * BOOKCASE_ROW_GAP_PX;
        expect(totalPx).toBeLessThanOrEqual(usableWidth);
      }
    }
  });

  it("persists shelf_style in SQLite settings and defaults legacy rows cleanly", () => {
    const db = openLibraryDb(":memory:");
    try {
      const initial = readStoreFromSqlite(db);
      expect(initial.settings.shelfStyle).toBe("carousel");

      writeStoreToSqlite(db, {
        ...initial,
        settings: {
          ...initial.settings,
          shelfStyle: "stacks"
        }
      });

      const reloaded = readStoreFromSqlite(db);
      expect(reloaded.settings.shelfStyle).toBe("stacks");

      // Corrupt/unknown value in DB still normalizes safely to carousel
      db.prepare("UPDATE settings SET shelf_style = 'invalid_future_style'").run();
      const fallback = readStoreFromSqlite(db);
      expect(fallback.settings.shelfStyle).toBe("carousel");
    } finally {
      db.close();
    }
  });
});
