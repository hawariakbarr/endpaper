import type { Book, ShelfStyle } from "@/types/library";
import { spineThicknessScale } from "@/lib/spine";

export const BOOKCASE_ROW_GAP_PX = 5;
export const BOOKCASE_ROW_PADDING_X_PX = 14;

export function bookcaseBaseSpineWidthPx(viewportWidth: number): number {
  return Math.round(Math.max(32, Math.min(44, viewportWidth * 0.036)));
}

export function bookcaseSpineWidthPx(
  pageCount: number | undefined,
  baseSpineWidthPx: number
): number {
  return Math.max(
    24,
    Math.round(baseSpineWidthPx * spineThicknessScale(pageCount))
  );
}

export interface ShelfStyleMeta {
  readonly id: ShelfStyle;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const SHELF_STYLES: readonly ShelfStyleMeta[] = [
  {
    id: "carousel",
    label: "3D Carousel",
    shortLabel: "Carousel",
    description: "Interactive 3D spine row that opens the focused cover"
  },
  {
    id: "bookcase",
    label: "Bookcase",
    shortLabel: "Bookcase",
    description: "Multi-tier architectural shelves with standing spines"
  },
  {
    id: "ledge",
    label: "Bookshop Ledge",
    shortLabel: "Ledge",
    description: "Face-out covers displayed along gallery ledges"
  },
  {
    id: "stacks",
    label: "Reading Stacks",
    shortLabel: "Stacks",
    description: "Cozy horizontal book piles resting on a reading table"
  }
];

const VALID_SHELF_STYLES = new Set<string>(SHELF_STYLES.map((s) => s.id));

export function isShelfStyle(value: unknown): value is ShelfStyle {
  return typeof value === "string" && VALID_SHELF_STYLES.has(value);
}

export function normalizeShelfStyle(raw: unknown): ShelfStyle {
  return isShelfStyle(raw) ? raw : "carousel";
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministic height ratio (0.88..1.00) so standing books on a Bookcase
 * have natural organic height variation without random hydration flicker.
 */
export function deterministicBookHeightRatio(
  book: Pick<Book, "id" | "format" | "isPersonalJournal" | "pageCount">
): number {
  if (book.isPersonalJournal) return 0.98;
  const h = hashSeed(book.id);
  const base = 0.88 + ((h % 13) / 100); // 0.88 .. 1.00
  const pageBump =
    typeof book.pageCount === "number" && book.pageCount > 450
      ? 0.02
      : typeof book.pageCount === "number" && book.pageCount < 160
        ? -0.02
        : 0;
  return Math.max(0.86, Math.min(1, Number((base + pageBump).toFixed(2))));
}

/**
 * Deterministic subtle horizontal nudge (-5px..+5px) for Reading Stacks
 * so stacked books feel naturally placed by hand.
 */
export function deterministicStackOffsetPx(bookId: string): number {
  const h = hashSeed(`stack:${bookId}`);
  return (h % 11) - 5;
}

/**
 * Chunks books into horizontal rows for Bookcase / Bookshop Ledge.
 */
export function chunkIntoRows<T>(items: readonly T[], perRow: number): T[][] {
  const safePerRow = Math.max(1, Math.trunc(perRow));
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += safePerRow) {
    rows.push(items.slice(i, i + safePerRow));
  }
  return rows;
}

/**
 * Width-aware row packer for Bookcase so a row of thick spines never overflows
 * horizontally and never needs an inner horizontal scroll container that clips hover lifts.
 */
export function chunkBookcaseRows<T>(
  items: readonly T[],
  getWidthPx: (item: T) => number,
  maxRowWidthPx: number,
  gapPx = 5
): T[][] {
  if (items.length === 0) return [];
  const limit = Math.max(120, maxRowWidthPx);
  const rows: T[][] = [];
  let current: T[] = [];
  let usedWidth = 0;

  for (const item of items) {
    const w = Math.max(24, getWidthPx(item));
    const nextWidth = current.length === 0 ? w : usedWidth + gapPx + w;
    if (current.length > 0 && nextWidth > limit) {
      rows.push(current);
      current = [item];
      usedWidth = w;
    } else {
      current.push(item);
      usedWidth = nextWidth;
    }
  }
  if (current.length > 0) {
    rows.push(current);
  }
  return rows;
}

/**
 * Chunks books into balanced horizontal piles of up to maxPerStack (default 5)
 * while preserving exact order (so Personal Journal always stays first in Stack 1).
 * Avoids awkward 1-book orphan stacks whenever multiple stacks exist.
 */
export function chunkIntoStacks<T>(
  items: readonly T[],
  maxPerStack = 5
): T[][] {
  if (items.length === 0) return [];
  const cap = Math.max(2, Math.trunc(maxPerStack));
  const stackCount = Math.ceil(items.length / cap);
  if (stackCount === 1) return [items.slice()];

  const baseSize = Math.floor(items.length / stackCount);
  const remainder = items.length % stackCount;
  const stacks: T[][] = [];
  let cursor = 0;
  for (let s = 0; s < stackCount; s += 1) {
    const size = baseSize + (s < remainder ? 1 : 0);
    stacks.push(items.slice(cursor, cursor + size));
    cursor += size;
  }
  return stacks;
}
