export type BookStatus = "reading" | "finished" | "want_to_read" | "paused";

export type BookGenre =
  | "Literary Fiction"
  | "Japanese and Asian Lit"
  | "Fantasy"
  | "Romance"
  | "Mystery and Thriller"
  | "Sci-Fi"
  | "Historical"
  | "Manga and Comics"
  | "Essays"
  | "Self-Growth"
  | "Poetry"
  | "Non-Fiction"
  | "Children and YA"
  | "Other";

export interface Collection {
  id: string;
  name: string;
  color?: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export type BookLengthBucket = "short" | "medium" | "long";

export type ShelfScope =
  | { kind: "all" }
  | { kind: "collection"; collectionId: string }
  | { kind: "genre"; genre: BookGenre }
  | { kind: "author"; author: string }
  | { kind: "format"; format: "physical" | "kindle" | "ebook" }
  | { kind: "language"; language: string }
  | { kind: "decade"; decade: string }
  | { kind: "length"; length: BookLengthBucket };

export type ShelfTabId =
  | "all"
  | "reading"
  | "finished"
  | "want_to_read"
  | "paused"
  | "favorites";

export type BookFormat = "physical" | "kindle" | "both";

export type ProgressMode = "pages" | "percent";

export type EbookFormat = "epub" | "pdf";

export type AnnotationColor =
  | "amber"
  | "sage"
  | "terracotta"
  | "cobalt"
  | "rose";

export type AnnotationStyle = "highlight" | "underline";

export interface ReaderAnnotationNote {
  id: string;
  text: string;
  createdAt: string;
  updatedAt: string;
}

export interface PdfNormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ReaderAnnotation {
  id: string;
  bookId: string;
  format: EbookFormat;
  color: AnnotationColor;
  style?: AnnotationStyle;
  text: string;
  /** Legacy single-note mirror (mirrors notes[0]?.text when notes exist) */
  note?: string;
  /** Chronological multi-note thread attached to this highlighted/underlined passage */
  notes?: ReaderAnnotationNote[];
  location?: string;
  cfiRange?: string;
  pageNumber?: number;
  rects?: PdfNormalizedRect[];
  createdAt: string;
  updatedAt: string;
}

export type PdfConversionMode = "auto" | "text" | "ocr" | "image";

export type PdfConversionStatus =
  | "queued"
  | "classifying"
  | "processing"
  | "building"
  | "validating"
  | "completed"
  | "failed"
  | "canceled";

export interface PdfConversionJobSnapshot {
  id: string;
  bookId: string;
  remoteJobId?: string;
  mode: PdfConversionMode;
  status: PdfConversionStatus;
  phase?: string;
  progressCurrent: number;
  progressTotal: number;
  detectedType?: "TEXT" | "SCANNED" | "MIXED";
  message: string;
  errorCode?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
  book?: Book;
}

export type EbookAttachJobStage =
  | "queued"
  | "fetching_token"
  | "waiting_countdown"
  | "downloading"
  | "saving"
  | "completed"
  | "failed"
  | "cancelled";

export type EbookAttachJobSource =
  | "zlib"
  | "welib"
  | "libgen"
  | "remote_url";

export interface EbookAttachJobSnapshot {
  id: string;
  bookId: string;
  userId?: string;
  bookTitle: string;
  source: EbookAttachJobSource;
  status: EbookAttachJobStage;
  message: string;
  receivedBytes: number;
  totalBytes?: number | null;
  percent?: number | null;
  speedBytesPerSec: number;
  waitSeconds?: number;
  countdownEndsAt?: number;
  book?: Book;
  error?: string;
  errorStatus?: number;
  createdAt: number;
  updatedAt: number;
}

export interface EbookMatch {
  format: EbookFormat;
  source:
    | "gutendex"
    | "standard_ebooks"
    | "internet_archive"
    | "personal_opds"
    | "doab"
    | "wikisource"
    | "openstax"
    | "mit_ocw"
    | "open_textbook_library"
    | "bne_digital"
    | "gallica"
    | "manybooks"
    | "feedbooks"
    | "catalog_index"
    | "zlib"
    | "welib"
    | "libgen";
  label: string;
  downloadUrl: string;
  title?: string;
  authors?: string[];
  synopsis?: string;
  publishedYear?: number;
  isbn?: string;
  categories?: string[];
  coverUrl?: string;
  /** ISO 639-1 code when the source provides it (e.g. "en", "de"). */
  language?: string;
  ocrQuality?: "ok" | "low";
  sourceSubstitutedFrom?: string;
  registrySourceId?: string;
}

export type PaperStyle = "plain" | "dots" | "ruled";

export type BookSource =
  | "manual"
  | "ai_search"
  | "epub"
  | "pdf"
  | "kindle_clippings"
  | "cover_photo"
  | "goodreads_csv"
  | "storygraph_csv"
  | "starter";

export type InkColor = "#1F3FB0" | "#141414" | "#9E3B2B" | "#2E5A44";

export interface InkStrokePoint {
  x: number;
  y: number;
  pressure: number;
}

export interface InkStroke {
  id: string;
  points: InkStrokePoint[];
  color: string;
  width: number;
  /** "ink" stays visible as freehand art/doodle; "converted" is attached to a spatial note */
  mode: "ink" | "converted";
  linkedNoteId?: string;
  createdAt: string;
}

export interface SpatialNote {
  id: string;
  /** Normalized percentages (0-100) relative to the notebook page canvas so notes stay anchored across tablet/desktop resizes */
  xPct: number;
  yPct: number;
  widthPct: number;
  text: string;
  color: string;
  sourceStrokeIds: string[];
  showOriginalInk: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BookQuote {
  id: string;
  text: string;
  location?: string;
  cfi?: string;
  pageNumber?: number;
  source: "manual" | "kindle" | "reader";
  createdAt: string;
}

export interface JournalPage {
  id: string;
  bookId: string;
  pageNumber: number;
  entryDate: string;
  title: string;
  paperStyle: PaperStyle;
  bodyText: string;
  inkStrokes: InkStroke[];
  spatialNotes: SpatialNote[];
  quotes: BookQuote[];
  mood?: string;
  createdAt: string;
  updatedAt: string;
}

export type BirthdayStoryTemplate = "cover" | "dedication" | "colophon";
export type BirthdayStoryCardTheme = "paper" | "night";

export interface BirthdayStoryMeta {
  editionSubtitle: string;
  byline: string;
  chapterNumber?: string;
  specDate: string;
  specEdition: string;
  specGenre: string;
  dedicationQuote: string;
  photoFocusX: number; // 0..100
  photoFocusY: number; // 0..100
  photoZoom: number; // 1..2.2
  preferredTemplate: BirthdayStoryTemplate;
  preferredCardTheme: BirthdayStoryCardTheme;
}

export interface Book {
  id: string;
  title: string;
  subtitle?: string;
  authors: string[];
  synopsis: string;
  publishedYear?: number;
  pageCount?: number;
  isbn?: string;
  language?: string;
  categories: string[];
  genre?: BookGenre;
  collectionIds?: string[];
  coverUrl?: string;
  spineColor: string;
  spineTextColor: string;
  status: BookStatus;
  format: BookFormat;
  isFavorite: boolean;
  isPersonalJournal: boolean;
  isBirthdayEdition?: boolean;
  birthdayStoryMeta?: BirthdayStoryMeta;
  progressMode: ProgressMode;
  currentPage: number;
  percentComplete: number;
  rating?: number;
  startedAt?: string;
  finishedAt?: string;
  source: BookSource;
  ebookFormat?: EbookFormat;
  ebookFileName?: string;
  ebookSizeBytes?: number;
  ebookBookmark?: string;
  ebookSourceLabel?: string;
  sourcePdfFileName?: string;
  sourcePdfSizeBytes?: number;
  sourcePdfBookmark?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReadingSession {
  id: string;
  bookId: string;
  sessionDate: string;
  pagesDelta: number;
  percentDelta: number;
  durationSeconds?: number;
  note?: string;
  createdAt: string;
}

export interface CsvImportedBook {
  title: string;
  authors: string[];
  isbn?: string;
  pageCount?: number;
  publishedYear?: number;
  status: BookStatus;
  format: BookFormat;
  rating?: number;
  finishedAt?: string;
  review?: string;
  shelfNames?: string[];
  sourcePlatform: "goodreads" | "storygraph";
}

export interface LibraryBackupPayload {
  version: 1 | 2;
  exportedAt: string;
  books: Book[];
  collections?: Collection[];
  journalPages: JournalPage[];
  readingSessions: ReadingSession[];
  readerAnnotations?: ReaderAnnotation[];
  settings: LibrarySettings;
}

export type ShelfStyle = "carousel" | "bookcase" | "ledge" | "stacks";

export interface LibrarySettings {
  id: string;
  yearlyGoal: number;
  birthdayLetterSeen: boolean;
  birthdayBookSeeded?: boolean;
  theme: "paper" | "night";
  shelfStyle?: ShelfStyle;
  opdsUrl?: string;
  updatedAt: string;
}

export interface LibrarySnapshot {
  books: Book[];
  collections: Collection[];
  journalPages: JournalPage[];
  readingSessions: ReadingSession[];
  readerAnnotations: ReaderAnnotation[];
  settings: LibrarySettings;
  storageMode: "supabase" | "local";
  aiConfigured: boolean;
  pdfConversionEnabled?: boolean;
}

export interface BookSearchCandidate {
  id: string;
  title: string;
  subtitle?: string;
  authors: string[];
  synopsis: string;
  publishedYear?: number;
  pageCount?: number;
  isbn?: string;
  categories: string[];
  genre?: BookGenre;
  coverUrl?: string;
  source:
    | "google_books"
    | "open_library"
    | "ai_resolved"
    | "personal_opds"
    | "doab"
    | "gutendex"
    | "standard_ebooks"
    | "internet_archive"
    | "wikisource"
    | "openstax"
    | "mit_ocw"
    | "open_textbook_library"
    | "bne_digital"
    | "gallica"
    | "manybooks"
    | "feedbooks"
    | "catalog_index"
    | "zlib"
    | "welib"
    | "libgen";
  confidenceNote?: string;
  ebookMatches?: EbookMatch[];
}

export interface KindleImportBook {
  title: string;
  author: string;
  highlights: Array<{
    text: string;
    location?: string;
    addedAt?: string;
  }>;
}
