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
}

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  theme: "paper",
  fontSizePct: 110,
  fontFamily: "serif",
  lineHeight: "normal",
  margins: "medium",
  distractFree: false
};

const KEY_PREFIX = "exlibris_reader_prefs:";

const THEMES: ReaderTheme[] = ["paper", "sepia", "night"];
const FAMILIES: ReaderFontFamily[] = ["serif", "sans"];
const LINE_HEIGHTS: ReaderLineHeight[] = ["compact", "normal", "relaxed"];
const MARGINS: ReaderMargins[] = ["narrow", "medium", "wide"];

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
          : defaults.distractFree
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
