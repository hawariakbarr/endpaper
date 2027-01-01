import type { CSSProperties } from "react";
import type {
  AnnotationColor,
  AnnotationStyle,
  Book,
  BookQuote,
  EbookAttachJobSnapshot,
  EbookFormat,
  PdfConversionJobSnapshot,
  PdfConversionMode,
  PdfNormalizedRect,
  ReaderAnnotation
} from "@/types/library";
import type { ReaderTheme } from "@/lib/reader-prefs";

export type ReaderDrawerTab =
  | "chapters"
  | "highlights"
  | "bookmarks"
  | "quotes"
  | "search"
  | "dictionary";

export interface AnnotationPaletteEntry {
  id: AnnotationColor;
  label: string;
  swatch: string;
  lightFill: string;
  lightOpacity: string;
  darkFill: string;
  darkOpacity: string;
  border: string;
}

export const ANNOTATION_PALETTE: AnnotationPaletteEntry[] = [
  {
    id: "amber",
    label: "Amber",
    swatch: "#E0A82E",
    lightFill: "#F2C14E",
    lightOpacity: "0.34",
    darkFill: "#F2C14E",
    darkOpacity: "0.28",
    border: "#B7791F"
  },
  {
    id: "sage",
    label: "Sage",
    swatch: "#5F8D6B",
    lightFill: "#6EA37B",
    lightOpacity: "0.30",
    darkFill: "#7EA48A",
    darkOpacity: "0.28",
    border: "#4D6B57"
  },
  {
    id: "terracotta",
    label: "Terracotta",
    swatch: "#C66B49",
    lightFill: "#D47753",
    lightOpacity: "0.28",
    darkFill: "#DC8868",
    darkOpacity: "0.28",
    border: "#B85D3B"
  },
  {
    id: "cobalt",
    label: "Cobalt",
    swatch: "#4F74A8",
    lightFill: "#5C85BE",
    lightOpacity: "0.28",
    darkFill: "#729BD4",
    darkOpacity: "0.28",
    border: "#34598F"
  },
  {
    id: "rose",
    label: "Rose",
    swatch: "#C56B82",
    lightFill: "#D97F96",
    lightOpacity: "0.30",
    darkFill: "#E08CA2",
    darkOpacity: "0.28",
    border: "#9E465E"
  }
];

export function hexToRgba(hex: string, alpha: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getAnnotationStyle(color: AnnotationColor, theme: ReaderTheme) {
  const entry =
    ANNOTATION_PALETTE.find((c) => c.id === color) || ANNOTATION_PALETTE[0];
  const isNight = theme === "night";
  const fill = isNight ? entry.darkFill : entry.lightFill;
  const opacity = isNight ? entry.darkOpacity : entry.lightOpacity;
  return {
    ...entry,
    fill,
    opacity,
    fillRgba: hexToRgba(fill, opacity),
    mixBlendMode: isNight ? "screen" : "multiply"
  };
}

export interface TocItem {
  label: string;
  href: string;
}

export interface SelectedPassage {
  text: string;
  location?: string;
  cfiRange?: string;
  rects?: PdfNormalizedRect[];
  pageNumber?: number;
}

export interface ActiveAnnotationState {
  annotation: ReaderAnnotation;
  composerMode: "add" | string | null;
}

export interface ReaderProgressUpdate {
  bookmark: string;
  percent: number;
  currentPage?: number;
  pageCount?: number;
  format?: EbookFormat;
}

export interface EbookReaderPaneProps {
  book: Book;
  defaultTheme: "paper" | "night";
  splitView: boolean;
  focusMode: boolean;
  timerRunning: boolean;
  onToggleSplitView: () => void;
  onToggleFocusMode: () => void;
  onKindleModeChange?: (active: boolean) => void;
  onCloseSheet?: () => void;
  onStartTimer: () => void;
  onBookUpdated: (book: Book) => void;
  onProgressSync: (update: ReaderProgressUpdate) => void;
  onSaveQuote: (quote: {
    text: string;
    location?: string;
    cfi?: string;
    pageNumber?: number;
  }) => void;
  savedQuotes?: BookQuote[];
  annotations?: ReaderAnnotation[];
  onUpsertAnnotation?: (
    bookId: string,
    input: {
      format: "epub" | "pdf";
      color: AnnotationColor;
      style?: AnnotationStyle;
      text: string;
      note?: string;
      location?: string;
      cfiRange?: string;
      pageNumber?: number;
      rects?: PdfNormalizedRect[];
    }
  ) => Promise<ReaderAnnotation>;
  onUpdateAnnotation?: (
    bookId: string,
    annotationId: string,
    patch: {
      color?: AnnotationColor;
      style?: AnnotationStyle;
      note?: string;
      addNoteText?: string;
      updateNote?: { id: string; text: string };
      deleteNoteId?: string;
    }
  ) => Promise<ReaderAnnotation>;
  onDeleteAnnotation?: (bookId: string, annotationId: string) => Promise<void>;
  pendingJumpAnnotation?: {
    annotationId: string;
    cfiRange?: string;
    pageNumber?: number;
    nonce: number;
  } | null;
  onJumpAnnotationHandled?: () => void;
  activeDownloadJob?: EbookAttachJobSnapshot | null;
  downloadClockNow?: number;
  onCancelDownloadJob?: (job: EbookAttachJobSnapshot) => void;
  cancellingDownloadJob?: boolean;
  hasSourcePdf?: boolean;
  viewingFormat?: EbookFormat;
  onSwitchFormat?: (format: EbookFormat) => void;
  pdfConversionEnabled?: boolean;
  activeConversionJob?: PdfConversionJobSnapshot | null;
  onStartConversion?: (mode: PdfConversionMode) => void;
  onCancelConversion?: () => void;
}

export const READER_THEMES: Record<
  ReaderTheme,
  { bg: string; fg: string; muted: string; label: string }
> = {
  paper: {
    bg: "#FAF8F3",
    fg: "#231F1B",
    muted: "#787168",
    label: "Paper"
  },
  sepia: {
    bg: "#F3E9D2",
    fg: "#382B1E",
    muted: "#7D684E",
    label: "Sepia"
  },
  night: {
    bg: "#1A1715",
    fg: "#EFE9DF",
    muted: "#A49B8F",
    label: "Night"
  }
};

export const SEPIA_CHROME_STYLE: CSSProperties = {
  "--paper": "#EADEC2",
  "--sheet": "#F3E9D2",
  "--surface": "#EBDFC4",
  "--ink": "#382B1E",
  "--muted": "#7D684E",
  "--hairline": "rgba(56, 43, 30, 0.11)",
  "--rule": "rgba(56, 43, 30, 0.16)"
} as CSSProperties;

export function formatFileSize(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Reference-counted shim redirecting epubjs's legacy `window.addEventListener("unload")`
// onto modern `pagehide` so Chromium Permissions-Policy stays clean, Safari BFCache works,
// and React StrictMode concurrent mounts never clobber each other or leak listeners.
let unloadShimDepth = 0;
let savedWindowAddEventListener: typeof window.addEventListener | null = null;
const capturedPagehideBuckets: Array<
  Array<{
    listener: EventListenerOrEventListenerObject;
    options?: boolean | AddEventListenerOptions;
  }>
> = [];

export function acquireUnloadShim(): {
  release: () => void;
  cleanupCapturedListeners: () => void;
} {
  const bucket: Array<{
    listener: EventListenerOrEventListenerObject;
    options?: boolean | AddEventListenerOptions;
  }> = [];
  capturedPagehideBuckets.push(bucket);

  if (unloadShimDepth === 0) {
    savedWindowAddEventListener = window.addEventListener.bind(window);
    window.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions
    ) => {
      if (type === "unload") {
        const activeBucket =
          capturedPagehideBuckets[capturedPagehideBuckets.length - 1];
        activeBucket?.push({ listener, options });
        return savedWindowAddEventListener!("pagehide", listener, options);
      }
      return savedWindowAddEventListener!(type, listener, options);
    }) as typeof window.addEventListener;
  }
  unloadShimDepth++;

  let released = false;
  return {
    release: () => {
      if (released) return;
      released = true;
      const idx = capturedPagehideBuckets.indexOf(bucket);
      if (idx >= 0) capturedPagehideBuckets.splice(idx, 1);
      unloadShimDepth = Math.max(0, unloadShimDepth - 1);
      if (unloadShimDepth === 0 && savedWindowAddEventListener) {
        window.addEventListener = savedWindowAddEventListener;
        savedWindowAddEventListener = null;
      }
    },
    cleanupCapturedListeners: () => {
      for (const entry of bucket) {
        window.removeEventListener("pagehide", entry.listener, entry.options);
      }
      bucket.length = 0;
    }
  };
}
