import type { AnnotationColor, AnnotationStyle } from "@/types/library";

/**
 * Per-book reader preferences, persisted in localStorage.
 * Operator decision (2026-11-29): localStorage-only (no DB migration);
 * prefs do not roam across devices. Seeded from the app-wide theme.
 */
export type ReaderTheme = "paper" | "sepia" | "night";
export type ReaderFontFamily = "serif" | "sans";
export type ReaderLineHeight = "compact" | "normal" | "relaxed";
export type ReaderMargins = "narrow" | "medium" | "wide";

export interface ReaderPrefs {
  theme: ReaderTheme;
  fontSizePct: number;
  fontFamily: ReaderFontFamily;
  lineHeight: ReaderLineHeight;
  margins: ReaderMargins;
  distractFree: boolean;
  showAnnotations: boolean;
  defaultHighlightColor: AnnotationColor;
  defaultAnnotationStyle: AnnotationStyle;
}

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  theme: "paper",
  fontSizePct: 110,
  fontFamily: "serif",
  lineHeight: "normal",
  margins: "medium",
  distractFree: false,
  showAnnotations: true,
  defaultHighlightColor: "amber",
  defaultAnnotationStyle: "highlight"
};

export interface ReaderComfortPreset {
  readonly id: "paperback" | "large_print" | "warm_sepia" | "night_quiet";
  readonly label: string;
  readonly patch: Pick<
    ReaderPrefs,
    "theme" | "fontFamily" | "fontSizePct" | "lineHeight" | "margins"
  >;
}

export const READER_COMFORT_PRESETS: readonly ReaderComfortPreset[] = [
  {
    id: "paperback",
    label: "Paperback",
    patch: {
      theme: "paper",
      fontFamily: "serif",
      fontSizePct: 110,
      lineHeight: "normal",
      margins: "medium"
    }
  },
  {
    id: "large_print",
    label: "Large Print",
    patch: {
      theme: "paper",
      fontFamily: "serif",
      fontSizePct: 130,
      lineHeight: "relaxed",
      margins: "narrow"
    }
  },
  {
    id: "warm_sepia",
    label: "Warm Sepia",
    patch: {
      theme: "sepia",
      fontFamily: "serif",
      fontSizePct: 115,
      lineHeight: "relaxed",
      margins: "wide"
    }
  },
  {
    id: "night_quiet",
    label: "Night",
    patch: {
      theme: "night",
      fontFamily: "serif",
      fontSizePct: 115,
      lineHeight: "normal",
      margins: "medium"
    }
  }
] as const;

const KEY_PREFIX = "exlibris_reader_prefs:";

const THEMES: ReaderTheme[] = ["paper", "sepia", "night"];
const FAMILIES: ReaderFontFamily[] = ["serif", "sans"];
const LINE_HEIGHTS: ReaderLineHeight[] = ["compact", "normal", "relaxed"];
const MARGINS: ReaderMargins[] = ["narrow", "medium", "wide"];
const HIGHLIGHT_COLORS: AnnotationColor[] = [
  "amber",
  "sage",
  "terracotta",
  "cobalt",
  "rose"
];
const ANNOTATION_STYLES: AnnotationStyle[] = ["highlight", "underline"];

function keyFor(bookId: string): string {
  return `${KEY_PREFIX}${bookId}`;
}

function getStorage(): Storage | null {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (
      storage &&
      typeof storage.getItem === "function" &&
      typeof storage.setItem === "function" &&
      typeof storage.removeItem === "function"
    ) {
      return storage;
    }
    return null;
  } catch {
    return null;
  }
}

export function loadReaderPrefs(
  bookId: string,
  globalDefaultTheme: "paper" | "night"
): ReaderPrefs {
  const defaults: ReaderPrefs = {
    ...DEFAULT_READER_PREFS,
    theme: globalDefaultTheme === "night" ? "night" : "paper"
  };
  const storage = getStorage();
  if (!storage) {
    return defaults;
  }
  try {
    const raw = storage.getItem(keyFor(bookId));
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs> | null;
    if (!parsed || typeof parsed !== "object") return defaults;
    return {
      theme: THEMES.includes(parsed.theme as ReaderTheme)
        ? (parsed.theme as ReaderTheme)
        : defaults.theme,
      fontSizePct:
        typeof parsed.fontSizePct === "number" &&
        Number.isFinite(parsed.fontSizePct) &&
        parsed.fontSizePct >= 85 &&
        parsed.fontSizePct <= 155
          ? parsed.fontSizePct
          : defaults.fontSizePct,
      fontFamily: FAMILIES.includes(parsed.fontFamily as ReaderFontFamily)
        ? (parsed.fontFamily as ReaderFontFamily)
        : defaults.fontFamily,
      lineHeight: LINE_HEIGHTS.includes(parsed.lineHeight as ReaderLineHeight)
        ? (parsed.lineHeight as ReaderLineHeight)
        : defaults.lineHeight,
      margins: MARGINS.includes(parsed.margins as ReaderMargins)
        ? (parsed.margins as ReaderMargins)
        : defaults.margins,
      distractFree:
        typeof parsed.distractFree === "boolean"
          ? parsed.distractFree
          : defaults.distractFree,
      showAnnotations:
        typeof parsed.showAnnotations === "boolean"
          ? parsed.showAnnotations
          : defaults.showAnnotations,
      defaultHighlightColor: HIGHLIGHT_COLORS.includes(
        parsed.defaultHighlightColor as AnnotationColor
      )
        ? (parsed.defaultHighlightColor as AnnotationColor)
        : defaults.defaultHighlightColor,
      defaultAnnotationStyle: ANNOTATION_STYLES.includes(
        parsed.defaultAnnotationStyle as AnnotationStyle
      )
        ? (parsed.defaultAnnotationStyle as AnnotationStyle)
        : defaults.defaultAnnotationStyle
    };
  } catch {
    return defaults;
  }
}

export function saveReaderPrefs(bookId: string, prefs: ReaderPrefs): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(keyFor(bookId), JSON.stringify(prefs));
  } catch {
    // storage full / private mode — best effort
  }
}

export function clearReaderPrefs(bookId: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(keyFor(bookId));
  } catch {
    // best effort
  }
}

export type KindleTapZone = "prev" | "center" | "next";

/**
 * Classifies a tap across the reader surface into Kindle-style 22% / 56% / 22% zones.
 */
export function classifyKindleTapZone(
  viewportX: number,
  surfaceLeft: number,
  surfaceWidth: number
): KindleTapZone {
  if (!Number.isFinite(surfaceWidth) || surfaceWidth <= 0) return "center";
  const relX = (viewportX - surfaceLeft) / surfaceWidth;
  if (relX < 0.22) return "prev";
  if (relX > 0.78) return "next";
  return "center";
}

/**
 * Maps an epub.js iframe click clientX back into the parent viewport X.
 * In epub.js horizontal multi-column mode, the iframe expands to the full chapter width
 * while its container scrolls horizontally, shifting iframe.getBoundingClientRect().left
 * by -scrollLeft and iframe MouseEvent.clientX by +scrollLeft. Summing them cancels scrollLeft.
 */
export function resolveIframeViewportX(
  iframeClientX: number,
  iframeRectLeft?: number | null
): number {
  if (typeof iframeRectLeft === "number" && Number.isFinite(iframeRectLeft)) {
    return iframeRectLeft + iframeClientX;
  }
  return iframeClientX;
}

