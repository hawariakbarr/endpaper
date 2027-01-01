import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  BIRTHDAY_EDITION_BOOK_ID,
  STARTER_BOOKS,
  STARTER_COLLECTIONS,
  STARTER_JOURNAL_PAGES,
  STARTER_SESSIONS,
  buildBirthdayEditionBook
} from "@/config/birthday";
import { isAiConfigured } from "@/lib/ai";
import { isPdfConversionEnabled } from "@/lib/ebook-conversion";
import {
  deterministicCollectionColor,
  getBookCollectionIds,
  isValidBookGenre,
  normalizeBookGenre
} from "@/lib/categorization";
import { deleteEbookFile } from "@/lib/ebook-storage";
import {
  getAnnotationNotes,
  getAnnotationStyleKind,
  normalizeReaderAnnotation
} from "@/lib/reader-annotations";
import { deterministicSpineColor, pickContrastTextColor } from "@/lib/spine";
import { normalizeShelfStyle } from "@/lib/shelf-styles";
import { findUserById, getOwnerUserId } from "@/lib/auth-db";
import {
  ensureMigratedFromJsonOrSeed,
  getTakenIdsForOtherUsers,
  openLibraryDb,
  readStoreFromSqlite,
  readUserOpdsUrlFromSqlite,
  writeStoreToSqlite
} from "@/lib/sqlite-store";
import type {
  AnnotationColor,
  AnnotationStyle,
  Book,
  BookQuote,
  Collection,
  CsvImportedBook,
  JournalPage,
  KindleImportBook,
  LibraryBackupPayload,
  LibrarySettings,
  LibrarySnapshot,
  PdfNormalizedRect,
  ReaderAnnotation,
  ReaderAnnotationNote,
  ReadingSession
} from "@/types/library";

export class DuplicateCollectionNameError extends Error {
  constructor(name: string) {
    super(`A collection named "${name}" already exists.`);
    this.name = "DuplicateCollectionNameError";
  }
}

interface LocalStoreShape {
  books: Book[];
  collections?: Collection[];
  journalPages: JournalPage[];
  readingSessions: ReadingSession[];
  readerAnnotations?: ReaderAnnotation[];
  settings: LibrarySettings;
}

const DATA_DIR = path.join(process.cwd(), ".data");
const DATA_FILE = path.join(DATA_DIR, "library.json");

let localStoreQueue: Promise<unknown> = Promise.resolve();

function withLocalStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = localStoreQueue.then(fn, fn);
  localStoreQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function normalizeBookKey(title: string, authors: string[]): string {
  const normTitle = title.toLowerCase().trim().replace(/\s+/g, " ");
  const firstAuthor = (authors[0] || "unknown author")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
  return `${normTitle}::${firstAuthor}`;
}

function sortSessionsDesc(sessions: ReadingSession[]): ReadingSession[] {
  return [...sessions].sort(
    (a, b) =>
      b.sessionDate.localeCompare(a.sessionDate) ||
      b.createdAt.localeCompare(a.createdAt)
  );
}

function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

export function getStorageMode(): "supabase" | "local" {
  return getSupabaseAdmin() ? "supabase" : "local";
}

function defaultSettings(): LibrarySettings {
  return {
    id: "mila",
    yearlyGoal: 24,
    birthdayLetterSeen: false,
    birthdayBookSeeded: true,
    theme: "paper",
    shelfStyle: "carousel",
    updatedAt: new Date().toISOString()
  };
}

function initialSeedStore(): LocalStoreShape {
  const starter = structuredClone(STARTER_BOOKS);
  const birthdayBook = buildBirthdayEditionBook();
  const insertAt = starter[0]?.isPersonalJournal ? 1 : 0;
  starter.splice(insertAt, 0, birthdayBook);
  return {
    books: starter,
    collections: structuredClone(STARTER_COLLECTIONS),
    journalPages: structuredClone(STARTER_JOURNAL_PAGES),
    readingSessions: structuredClone(STARTER_SESSIONS),
    settings: defaultSettings()
  };
}

function normalizeCollectionIds(
  rawIds: unknown,
  validCollectionIds?: Set<string>
): string[] {
  if (!Array.isArray(rawIds)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawIds) {
    if (typeof item !== "string" || !item.trim()) continue;
    if (validCollectionIds && !validCollectionIds.has(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function normalizeBookRecord(
  book: Book,
  validCollectionIds?: Set<string>
): Book {
  const genre = normalizeBookGenre(book);
  return {
    ...book,
    ...(genre ? { genre } : { genre: undefined }),
    collectionIds: normalizeCollectionIds(book.collectionIds, validCollectionIds)
  };
}

type ResolvedLocalStore = LocalStoreShape & {
  collections: Collection[];
  readerAnnotations: ReaderAnnotation[];
  userId: string;
  isOwner: boolean;
};

async function readLocalStoreRaw(userId?: string): Promise<ResolvedLocalStore> {
  const db = openLibraryDb();
  try {
    const ownerId = getOwnerUserId(db);
    const targetUserId = userId ?? ownerId;
    const user = findUserById(db, targetUserId);
    const isOwner = Boolean(user?.isOwner);

    ensureMigratedFromJsonOrSeed(() => initialSeedStore(), db, targetUserId);
    const parsed = readStoreFromSqlite(db, targetUserId);
    // Existing live libraries without a collections array default to [] (zero forced collections)
    const collections = Array.isArray(parsed.collections)
      ? parsed.collections
      : [];
    const readerAnnotations = Array.isArray(parsed.readerAnnotations)
      ? parsed.readerAnnotations.map(normalizeReaderAnnotation)
      : [];
    const validColIds = new Set(collections.map((c) => c.id));
    const books = parsed.books.map((b) => normalizeBookRecord(b, validColIds));
    return {
      ...parsed,
      collections,
      readerAnnotations,
      books,
      userId: targetUserId,
      isOwner
    };
  } finally {
    db.close();
  }
}

async function ensureBirthdayEditionBackfillLocked(
  userId?: string
): Promise<ResolvedLocalStore> {
  const store = await readLocalStoreRaw(userId);
  if (!store.isOwner || store.settings?.birthdayBookSeeded) {
    return store;
  }
  const alreadyHasBirthday = store.books.some(
    (b) => b.isBirthdayEdition || b.id === BIRTHDAY_EDITION_BOOK_ID
  );
  const nextBooks = [...store.books];
  if (!alreadyHasBirthday) {
    const insertAt = nextBooks[0]?.isPersonalJournal ? 1 : 0;
    nextBooks.splice(insertAt, 0, buildBirthdayEditionBook());
  }
  const migrated: ResolvedLocalStore = {
    ...store,
    books: nextBooks,
    settings: {
      ...defaultSettings(),
      ...store.settings,
      birthdayBookSeeded: true
    }
  };
  await writeLocalStore(migrated, store.userId);
  return migrated;
}

async function readLocalStore(userId?: string): Promise<ResolvedLocalStore> {
  const store = await readLocalStoreRaw(userId);
  if (store.isOwner && !store.settings?.birthdayBookSeeded) {
    return ensureBirthdayEditionBackfillLocked(store.userId);
  }
  return store;
}

async function writeLocalStore(
  store: LocalStoreShape,
  userId?: string
): Promise<void> {
  const db = openLibraryDb();
  try {
    writeStoreToSqlite(db, store, userId);
  } finally {
    db.close();
  }
}

/**
 * Provisions a newly activated non-owner user with default library settings
 * and a single blank, un-deletable Personal Journal, without seeding sample
 * books or "For Mila". Idempotent if the user already has a library.
 */
export async function provisionUserLibrary(
  userId: string,
  options?: { displayName?: string | null }
): Promise<void> {
  return withLocalStoreLock(async () => {
    const db = openLibraryDb();
    try {
      const existingSettings = db
        .prepare("SELECT 1 AS ok FROM settings WHERE user_id = ? LIMIT 1")
        .get(userId) as { ok: number } | undefined;
      const existingJournal = db
        .prepare(
          "SELECT 1 AS ok FROM books WHERE user_id = ? AND is_personal_journal = 1 LIMIT 1"
        )
        .get(userId) as { ok: number } | undefined;
      if (existingSettings?.ok && existingJournal?.ok) {
        return;
      }

      const now = new Date().toISOString();
      const trimmedName = options?.displayName?.trim();
      const journalTitle = trimmedName ? `${trimmedName}'s Journal` : "My Journal";
      const journalBook: Book = {
        id: `journal-${crypto.randomBytes(6).toString("hex")}`,
        title: journalTitle,
        subtitle: "RANDOM NOTES & EVERYDAY PAGES",
        authors: [trimmedName || "Me"],
        synopsis:
          "A permanent linen-bound notebook pinned to the front of your shelf. Open any page to write random thoughts, paste lines that stayed with you, or sketch margin notes with your pen.",
        publishedYear: new Date().getFullYear(),
        pageCount: 240,
        language: "en",
        categories: ["Personal Journal"],
        collectionIds: [],
        spineColor: "#263B59",
        spineTextColor: "#F4F2ED",
        status: "reading",
        format: "physical",
        isFavorite: false,
        isPersonalJournal: true,
        isBirthdayEdition: false,
        progressMode: "pages",
        currentPage: 0,
        percentComplete: 0,
        source: "starter",
        createdAt: now,
        updatedAt: now
      };

      writeStoreToSqlite(
        db,
        {
          books: [journalBook],
          collections: [],
          journalPages: [],
          readingSessions: [],
          readerAnnotations: [],
          settings: {
            id: userId,
            yearlyGoal: 24,
            birthdayLetterSeen: true,
            birthdayBookSeeded: true,
            theme: "paper",
            updatedAt: now
          }
        },
        userId
      );
    } finally {
      db.close();
    }
  });
}

// ============================================================================
// Supabase mappers
// ============================================================================

function mapCollectionFromRow(row: Record<string, unknown>): Collection {
  return {
    id: String(row.id),
    name: String(row.name || "").trim(),
    color: row.color ? String(row.color) : undefined,
    description: row.description ? String(row.description) : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString())
  };
}

function mapCollectionToRow(col: Collection): Record<string, unknown> {
  return {
    id: col.id,
    name: col.name,
    color: col.color ?? null,
    description: col.description ?? null,
    created_at: col.createdAt,
    updated_at: col.updatedAt
  };
}

function mapBookFromRow(
  row: Record<string, unknown>,
  collectionIds: string[] = []
): Book {
  const rawBook: Book = {
    id: String(row.id),
    title: String(row.title),
    subtitle: row.subtitle ? String(row.subtitle) : undefined,
    authors: Array.isArray(row.authors) ? (row.authors as string[]) : [],
    synopsis: String(row.synopsis || ""),
    publishedYear:
      typeof row.published_year === "number" ? row.published_year : undefined,
    pageCount: typeof row.page_count === "number" ? row.page_count : undefined,
    isbn: row.isbn ? String(row.isbn) : undefined,
    language: row.language ? String(row.language) : undefined,
    categories: Array.isArray(row.categories) ? (row.categories as string[]) : [],
    genre: isValidBookGenre(row.genre) ? row.genre : undefined,
    collectionIds,
    coverUrl: row.cover_url ? String(row.cover_url) : undefined,
    spineColor: String(row.spine_color || "#263B59"),
    spineTextColor: String(row.spine_text_color || "#F4F2ED"),
    status: (row.status as Book["status"]) || "want_to_read",
    format: (row.format as Book["format"]) || "physical",
    isFavorite: Boolean(row.is_favorite),
    isPersonalJournal: Boolean(row.is_personal_journal),
    progressMode: (row.progress_mode as Book["progressMode"]) || "pages",
    currentPage: Number(row.current_page || 0),
    percentComplete: Number(row.percent_complete || 0),
    rating: typeof row.rating === "number" ? row.rating : undefined,
    startedAt: row.started_at ? String(row.started_at) : undefined,
    finishedAt: row.finished_at ? String(row.finished_at) : undefined,
    source: (row.source as Book["source"]) || "manual",
    ebookFormat:
      row.ebook_format === "epub" || row.ebook_format === "pdf"
        ? row.ebook_format
        : undefined,
    ebookFileName: row.ebook_file_name ? String(row.ebook_file_name) : undefined,
    ebookSizeBytes:
      typeof row.ebook_size_bytes === "number" ? row.ebook_size_bytes : undefined,
    ebookBookmark: row.ebook_bookmark ? String(row.ebook_bookmark) : undefined,
    ebookSourceLabel: row.ebook_source_label
      ? String(row.ebook_source_label)
      : undefined,
    sourcePdfFileName: row.source_pdf_file_name
      ? String(row.source_pdf_file_name)
      : undefined,
    sourcePdfSizeBytes:
      typeof row.source_pdf_size_bytes === "number"
        ? row.source_pdf_size_bytes
        : undefined,
    sourcePdfBookmark: row.source_pdf_bookmark
      ? String(row.source_pdf_bookmark)
      : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString())
  };
  return normalizeBookRecord(rawBook);
}

function mapBookToRow(book: Book): Record<string, unknown> {
  const genre = normalizeBookGenre(book);
  return {
    id: book.id,
    title: book.title,
    subtitle: book.subtitle ?? null,
    authors: book.authors,
    synopsis: book.synopsis,
    published_year: book.publishedYear ?? null,
    page_count: book.pageCount ?? null,
    isbn: book.isbn ?? null,
    language: book.language ?? "en",
    categories: book.categories,
    genre: genre ?? null,
    cover_url: book.coverUrl ?? null,
    spine_color: book.spineColor,
    spine_text_color: book.spineTextColor,
    status: book.status,
    format: book.format,
    is_favorite: book.isFavorite,
    is_personal_journal: book.isPersonalJournal,
    progress_mode: book.progressMode,
    current_page: book.currentPage,
    percent_complete: book.percentComplete,
    rating: book.rating ?? null,
    started_at: book.startedAt ?? null,
    finished_at: book.finishedAt ?? null,
    source: book.source,
    ebook_format: book.ebookFormat ?? null,
    ebook_file_name: book.ebookFileName ?? null,
    ebook_size_bytes: book.ebookSizeBytes ?? null,
    ebook_bookmark: book.ebookBookmark ?? null,
    ebook_source_label: book.ebookSourceLabel ?? null,
    source_pdf_file_name: book.sourcePdfFileName ?? null,
    source_pdf_size_bytes: book.sourcePdfSizeBytes ?? null,
    source_pdf_bookmark: book.sourcePdfBookmark ?? null,
    created_at: book.createdAt,
    updated_at: book.updatedAt
  };
}

function mapJournalFromRow(row: Record<string, unknown>): JournalPage {
  return {
    id: String(row.id),
    bookId: String(row.book_id),
    pageNumber: Number(row.page_number || 1),
    entryDate: String(row.entry_date || new Date().toISOString().slice(0, 10)),
    title: String(row.title || ""),
    paperStyle: (row.paper_style as JournalPage["paperStyle"]) || "plain",
    bodyText: String(row.body_text || ""),
    inkStrokes: Array.isArray(row.ink_strokes) ? row.ink_strokes : [],
    spatialNotes: Array.isArray(row.spatial_notes) ? row.spatial_notes : [],
    quotes: Array.isArray(row.quotes) ? row.quotes : [],
    mood: row.mood ? String(row.mood) : undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString())
  };
}

function mapJournalToRow(page: JournalPage): Record<string, unknown> {
  return {
    id: page.id,
    book_id: page.bookId,
    page_number: page.pageNumber,
    entry_date: page.entryDate,
    title: page.title,
    paper_style: page.paperStyle,
    body_text: page.bodyText,
    ink_strokes: page.inkStrokes,
    spatial_notes: page.spatialNotes,
    quotes: page.quotes,
    mood: page.mood ?? null,
    created_at: page.createdAt,
    updated_at: page.updatedAt
  };
}

function mapSessionFromRow(row: Record<string, unknown>): ReadingSession {
  return {
    id: String(row.id),
    bookId: String(row.book_id),
    sessionDate: String(row.session_date),
    pagesDelta: Number(row.pages_delta || 0),
    percentDelta: Number(row.percent_delta || 0),
    durationSeconds: Number(row.duration_seconds || 0),
    note: row.note ? String(row.note) : undefined,
    createdAt: String(row.created_at || new Date().toISOString())
  };
}

function mapSettingsFromRow(row: Record<string, unknown>): LibrarySettings {
  return {
    id: String(row.id || "mila"),
    yearlyGoal: Number(row.yearly_goal || 24),
    birthdayLetterSeen: Boolean(row.birthday_letter_seen),
    theme: row.theme === "night" ? "night" : "paper",
    shelfStyle: normalizeShelfStyle(row.shelf_style),
    opdsUrl: row.opds_url ? String(row.opds_url) : undefined,
    updatedAt: String(row.updated_at || new Date().toISOString())
  };
}

async function ensureSupabaseSeeded(supabase: SupabaseClient): Promise<void> {
  const { count, error: countErr } = await supabase
    .from("books")
    .select("id", { count: "exact", head: true });

  if (countErr) throw new Error(countErr.message);
  if (count && count > 0) return;

  const starterBookCollections = STARTER_BOOKS.flatMap((book) =>
    getBookCollectionIds(book).map((collectionId) => ({
      book_id: book.id,
      collection_id: collectionId
    }))
  );

  const [bErr, cErr, pErr, sErr, setErr] = await Promise.all([
    supabase.from("books").upsert(STARTER_BOOKS.map(mapBookToRow)),
    supabase
      .from("collections")
      .upsert(STARTER_COLLECTIONS.map(mapCollectionToRow)),
    supabase
      .from("journal_pages")
      .upsert(STARTER_JOURNAL_PAGES.map(mapJournalToRow)),
    supabase.from("reading_sessions").upsert(
      STARTER_SESSIONS.map((s) => ({
        id: s.id,
        book_id: s.bookId,
        session_date: s.sessionDate,
        pages_delta: s.pagesDelta,
        percent_delta: s.percentDelta,
        duration_seconds: s.durationSeconds || 0,
        note: s.note ?? null,
        created_at: s.createdAt
      }))
    ),
    supabase.from("library_settings").upsert({
      id: "mila",
      yearly_goal: 24,
      birthday_letter_seen: false,
      theme: "paper",
      updated_at: new Date().toISOString()
    })
  ]);
  const seedError =
    bErr.error || cErr.error || pErr.error || sErr.error || setErr.error;
  if (seedError) throw new Error(seedError.message);

  if (starterBookCollections.length > 0) {
    const { error: bcErr } = await supabase
      .from("book_collections")
      .upsert(starterBookCollections);
    if (bcErr) throw new Error(bcErr.message);
  }
}

// ============================================================================
// Public Repository API
// ============================================================================

export async function getUserOpdsUrl(
  userId?: string
): Promise<string | undefined> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data, error } = await supabase
      .from("library_settings")
      .select("opds_url")
      .eq("id", "mila")
      .maybeSingle();
    if (error) throw new Error(error.message);
    const raw =
      data && typeof data.opds_url === "string" ? data.opds_url.trim() : "";
    return raw || undefined;
  }

  const db = openLibraryDb();
  try {
    return readUserOpdsUrlFromSqlite(db, userId);
  } finally {
    db.close();
  }
}

export async function getLibrarySnapshot(
  userId?: string
): Promise<LibrarySnapshot> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    await ensureSupabaseSeeded(supabase);
    const [
      booksRes,
      collectionsRes,
      bookCollectionsRes,
      pagesRes,
      sessionsRes,
      settingsRes
    ] = await Promise.all([
      supabase.from("books").select("*").order("created_at", { ascending: true }),
      supabase
        .from("collections")
        .select("*")
        .order("created_at", { ascending: true }),
      supabase.from("book_collections").select("book_id, collection_id"),
      supabase
        .from("journal_pages")
        .select("*")
        .order("page_number", { ascending: true }),
      supabase
        .from("reading_sessions")
        .select("*")
        .order("session_date", { ascending: false })
        .order("created_at", { ascending: false }),
      supabase.from("library_settings").select("*").eq("id", "mila").maybeSingle()
    ]);

    const queryErr =
      booksRes.error ||
      collectionsRes.error ||
      bookCollectionsRes.error ||
      pagesRes.error ||
      sessionsRes.error ||
      settingsRes.error;
    if (queryErr) throw new Error(queryErr.message);

    const collections = (collectionsRes.data || []).map(mapCollectionFromRow);
    const validColIds = new Set(collections.map((c) => c.id));
    const collectionIdsByBook = new Map<string, string[]>();
    for (const link of bookCollectionsRes.data || []) {
      const bookId = String(link.book_id);
      const colId = String(link.collection_id);
      if (!validColIds.has(colId)) continue;
      const list = collectionIdsByBook.get(bookId) || [];
      if (!list.includes(colId)) list.push(colId);
      collectionIdsByBook.set(bookId, list);
    }

    const books = (booksRes.data || []).map((row) =>
      mapBookFromRow(row, collectionIdsByBook.get(String(row.id)) || [])
    );
    // Keep personal journal pinned first
    books.sort((a, b) => Number(b.isPersonalJournal) - Number(a.isPersonalJournal));

    return {
      books,
      collections,
      journalPages: (pagesRes.data || []).map(mapJournalFromRow),
      readingSessions: sortSessionsDesc(
        (sessionsRes.data || []).map(mapSessionFromRow)
      ),
      readerAnnotations: [],
      settings: settingsRes.data
        ? mapSettingsFromRow(settingsRes.data)
        : defaultSettings(),
      storageMode: "supabase",
      aiConfigured: isAiConfigured(),
      pdfConversionEnabled: isPdfConversionEnabled()
    };
  }

  let store = await readLocalStoreRaw(userId);
  if (store.isOwner && !store.settings?.birthdayBookSeeded) {
    store = await withLocalStoreLock(() =>
      ensureBirthdayEditionBackfillLocked(store.userId)
    );
  }
  const pinRank = (b: Book) =>
    b.isPersonalJournal ? 2 : b.isBirthdayEdition ? 1 : 0;
  const books = [...store.books].sort((a, b) => pinRank(b) - pinRank(a));
  return {
    books,
    collections: store.collections,
    journalPages: store.journalPages,
    readingSessions: sortSessionsDesc(store.readingSessions),
    readerAnnotations: store.readerAnnotations,
    settings: store.settings,
    storageMode: "local",
    aiConfigured: isAiConfigured(),
    pdfConversionEnabled: isPdfConversionEnabled()
  };
}

export type CreateBookInput = Omit<
  Book,
  "id" | "createdAt" | "updatedAt" | "spineColor" | "spineTextColor" | "isPersonalJournal"
> & {
  id?: string;
  spineColor?: string;
  spineTextColor?: string;
  isPersonalJournal?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

function buildBookRecord(
  input: CreateBookInput,
  now: string,
  validCollectionIds?: Set<string>
): Book {
  const id = input.id || `book-${crypto.randomBytes(6).toString("hex")}`;
  const authors = Array.isArray(input.authors) && input.authors.length
    ? input.authors
    : ["Unknown Author"];
  const autoColors = deterministicSpineColor(
    `${input.title}-${authors.join(",")}`
  );
  const spineColor = input.spineColor || autoColors.spineColor;
  const spineTextColor =
    input.spineTextColor || pickContrastTextColor(spineColor);
  const isPersonalJournal = Boolean(input.isPersonalJournal);

  return normalizeBookRecord(
    {
      ...input,
      authors,
      id,
      spineColor,
      spineTextColor,
      isPersonalJournal,
      collectionIds: normalizeCollectionIds(
        input.collectionIds,
        validCollectionIds
      ),
      createdAt: input.createdAt || now,
      updatedAt: input.updatedAt || now
    },
    validCollectionIds
  );
}

function sanitizeLocalCoverUrl(
  coverUrl: string | undefined,
  ownedCoverUrls: Set<string>,
  allowCachedCover = false
): string | undefined {
  if (!coverUrl) return undefined;
  const trimmed = coverUrl.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("/api/covers/")) {
    if (allowCachedCover || ownedCoverUrls.has(trimmed)) {
      return trimmed;
    }
    return undefined;
  }
  return coverUrl;
}

export async function createBook(
  input: CreateBookInput,
  userId?: string,
  options?: { allowCachedCover?: boolean }
): Promise<Book> {
  const now = new Date().toISOString();

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data: colRows } = await supabase.from("collections").select("id");
    const validColIds = new Set((colRows || []).map((r) => String(r.id)));
    const safeCoverUrl =
      !options?.allowCachedCover && input.coverUrl?.trim().startsWith("/api/covers/")
        ? undefined
        : input.coverUrl;
    const book = buildBookRecord({ ...input, coverUrl: safeCoverUrl }, now, validColIds);
    const { error } = await supabase.from("books").insert(mapBookToRow(book));
    if (error) throw new Error(error.message);
    const colIds = getBookCollectionIds(book);
    if (colIds.length > 0) {
      const { error: linkErr } = await supabase.from("book_collections").upsert(
        colIds.map((collectionId) => ({
          book_id: book.id,
          collection_id: collectionId
        }))
      );
      if (linkErr) throw new Error(linkErr.message);
    }
    return book;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const validColIds = new Set(store.collections.map((c) => c.id));
    const ownedCoverUrls = new Set(
      store.books.map((b) => b.coverUrl).filter((u): u is string => Boolean(u))
    );
    const safeCoverUrl = sanitizeLocalCoverUrl(
      input.coverUrl,
      ownedCoverUrls,
      options?.allowCachedCover
    );
    const book = buildBookRecord(
      { ...input, coverUrl: safeCoverUrl },
      now,
      validColIds
    );
    store.books.push(book);
    await writeLocalStore(store, store.userId);
    return book;
  });
}

export async function updateBook(
  id: string,
  patch: Partial<Book>,
  userId?: string,
  options?: { allowCachedCover?: boolean }
): Promise<Book | null> {
  const now = new Date().toISOString();
  const computedPatch: Partial<Book> = { ...patch, updatedAt: now };
  if (patch.spineColor && !patch.spineTextColor) {
    computedPatch.spineTextColor = pickContrastTextColor(patch.spineColor);
  }

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const [existingRes, colRowsRes, currentLinksRes] = await Promise.all([
      supabase.from("books").select("*").eq("id", id).maybeSingle(),
      supabase.from("collections").select("id"),
      supabase
        .from("book_collections")
        .select("collection_id")
        .eq("book_id", id)
    ]);
    if (!existingRes.data) return null;
    const validColIds = new Set(
      (colRowsRes.data || []).map((r) => String(r.id))
    );
    const existingColIds = (currentLinksRes.data || [])
      .map((r) => String(r.collection_id))
      .filter((cid) => validColIds.has(cid));
    const existingBook = mapBookFromRow(existingRes.data, existingColIds);
    const nextColIds =
      patch.collectionIds !== undefined
        ? normalizeCollectionIds(patch.collectionIds, validColIds)
        : existingColIds;
    const merged: Book = normalizeBookRecord(
      { ...existingBook, ...computedPatch, id, collectionIds: nextColIds },
      validColIds
    );
    const { error } = await supabase
      .from("books")
      .update(mapBookToRow(merged))
      .eq("id", id);
    if (error) throw new Error(error.message);

    if (patch.collectionIds !== undefined) {
      const { error: delErr } = await supabase
        .from("book_collections")
        .delete()
        .eq("book_id", id);
      if (delErr) throw new Error(delErr.message);
      if (nextColIds.length > 0) {
        const { error: insErr } = await supabase
          .from("book_collections")
          .insert(
            nextColIds.map((collectionId) => ({
              book_id: id,
              collection_id: collectionId
            }))
          );
        if (insErr) throw new Error(insErr.message);
      }
    }
    return merged;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const idx = store.books.findIndex((b) => b.id === id);
    if (idx === -1) return null;
    const validColIds = new Set(store.collections.map((c) => c.id));
    const existing = store.books[idx];
    const ownedCoverUrls = new Set(
      store.books.map((b) => b.coverUrl).filter((u): u is string => Boolean(u))
    );
    const sanitizedPatch =
      patch.coverUrl !== undefined
        ? {
            ...computedPatch,
            coverUrl: sanitizeLocalCoverUrl(
              patch.coverUrl,
              ownedCoverUrls,
              options?.allowCachedCover
            )
          }
        : computedPatch;
    const nextColIds =
      patch.collectionIds !== undefined
        ? normalizeCollectionIds(patch.collectionIds, validColIds)
        : getBookCollectionIds(existing);
    store.books[idx] = normalizeBookRecord(
      { ...existing, ...sanitizedPatch, id, collectionIds: nextColIds },
      validColIds
    );
    await writeLocalStore(store, store.userId);
    return store.books[idx];
  });
}

// ============================================================================
// Collections CRUD
// ============================================================================

function buildCollectionSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return `col-${base || "shelf"}-${crypto.randomBytes(3).toString("hex")}`;
}

export async function createCollection(
  input: {
    name: string;
    color?: string;
    description?: string;
  },
  userId?: string
): Promise<Collection> {
  const name = input.name.trim();
  const description = input.description?.trim() || undefined;
  const color = input.color || deterministicCollectionColor(name);
  const now = new Date().toISOString();

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data: existingRows, error: listErr } = await supabase
      .from("collections")
      .select("name");
    if (listErr) throw new Error(listErr.message);
    const dup = (existingRows || []).some(
      (r) => String(r.name || "").trim().toLowerCase() === name.toLowerCase()
    );
    if (dup) throw new DuplicateCollectionNameError(name);

    const col: Collection = {
      id: buildCollectionSlug(name),
      name,
      color,
      ...(description ? { description } : {}),
      createdAt: now,
      updatedAt: now
    };
    const { error } = await supabase
      .from("collections")
      .insert(mapCollectionToRow(col));
    if (error) {
      if (error.code === "23505") throw new DuplicateCollectionNameError(name);
      throw new Error(error.message);
    }
    return col;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const dup = store.collections.some(
      (c) => c.name.trim().toLowerCase() === name.toLowerCase()
    );
    if (dup) throw new DuplicateCollectionNameError(name);

    const col: Collection = {
      id: buildCollectionSlug(name),
      name,
      color,
      ...(description ? { description } : {}),
      createdAt: now,
      updatedAt: now
    };
    store.collections.push(col);
    await writeLocalStore(store, store.userId);
    return col;
  });
}

export async function updateCollection(
  id: string,
  patch: {
    name?: string;
    color?: string;
    description?: string | null;
    bookIds?: string[];
  },
  userId?: string
): Promise<{ collection: Collection; updatedBookIds: string[] } | null> {
  const now = new Date().toISOString();
  const nextName = patch.name?.trim();

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data: allCols, error: listErr } = await supabase
      .from("collections")
      .select("*");
    if (listErr) throw new Error(listErr.message);
    const existingRow = (allCols || []).find((r) => String(r.id) === id);
    if (!existingRow) return null;

    if (nextName) {
      const dup = (allCols || []).some(
        (r) =>
          String(r.id) !== id &&
          String(r.name || "").trim().toLowerCase() === nextName.toLowerCase()
      );
      if (dup) throw new DuplicateCollectionNameError(nextName);
    }

    const existing = mapCollectionFromRow(existingRow);
    const updated: Collection = {
      ...existing,
      ...(nextName ? { name: nextName } : {}),
      ...(patch.color ? { color: patch.color } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description?.trim() || undefined }
        : {}),
      updatedAt: now
    };

    const { error: upErr } = await supabase
      .from("collections")
      .update(mapCollectionToRow(updated))
      .eq("id", id);
    if (upErr) {
      if (upErr.code === "23505" && nextName) {
        throw new DuplicateCollectionNameError(nextName);
      }
      throw new Error(upErr.message);
    }

    let updatedBookIds: string[];
    if (patch.bookIds !== undefined) {
      const [bookRowsRes, currentLinksRes] = await Promise.all([
        supabase.from("books").select("id"),
        supabase
          .from("book_collections")
          .select("book_id")
          .eq("collection_id", id)
      ]);
      if (bookRowsRes.error) throw new Error(bookRowsRes.error.message);
      if (currentLinksRes.error) throw new Error(currentLinksRes.error.message);
      const validBookIds = new Set(
        (bookRowsRes.data || []).map((r) => String(r.id))
      );
      updatedBookIds = Array.from(
        new Set(patch.bookIds.filter((bid) => validBookIds.has(bid)))
      );
      const targetSet = new Set(updatedBookIds);
      const existingIds = new Set(
        (currentLinksRes.data || []).map((r) => String(r.book_id))
      );
      const toInsert = updatedBookIds.filter((bid) => !existingIds.has(bid));
      const toDelete = Array.from(existingIds).filter((bid) => !targetSet.has(bid));

      // Upsert additions before deleting removals so a partial failure never wipes existing memberships
      if (toInsert.length > 0) {
        const { error: insErr } = await supabase
          .from("book_collections")
          .upsert(
            toInsert.map((bookId) => ({
              book_id: bookId,
              collection_id: id
            }))
          );
        if (insErr) throw new Error(insErr.message);
      }
      if (toDelete.length > 0) {
        const { error: delErr } = await supabase
          .from("book_collections")
          .delete()
          .eq("collection_id", id)
          .in("book_id", toDelete);
        if (delErr) throw new Error(delErr.message);
      }
    } else {
      const { data: linkRows } = await supabase
        .from("book_collections")
        .select("book_id")
        .eq("collection_id", id);
      updatedBookIds = (linkRows || []).map((r) => String(r.book_id));
    }

    return { collection: updated, updatedBookIds };
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const idx = store.collections.findIndex((c) => c.id === id);
    if (idx === -1) return null;

    if (nextName) {
      const dup = store.collections.some(
        (c) =>
          c.id !== id && c.name.trim().toLowerCase() === nextName.toLowerCase()
      );
      if (dup) throw new DuplicateCollectionNameError(nextName);
    }

    const updated: Collection = {
      ...store.collections[idx],
      ...(nextName ? { name: nextName } : {}),
      ...(patch.color ? { color: patch.color } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description?.trim() || undefined }
        : {}),
      updatedAt: now
    };
    store.collections[idx] = updated;

    let updatedBookIds: string[];
    if (patch.bookIds !== undefined) {
      const validBookIds = new Set(store.books.map((b) => b.id));
      const targetSet = new Set(
        patch.bookIds.filter((bid) => validBookIds.has(bid))
      );
      store.books = store.books.map((b) => {
        const cur = getBookCollectionIds(b);
        const has = cur.includes(id);
        const wants = targetSet.has(b.id);
        if (has === wants) return b;
        return {
          ...b,
          collectionIds: wants ? [...cur, id] : cur.filter((cid) => cid !== id),
          updatedAt: now
        };
      });
      updatedBookIds = Array.from(targetSet);
    } else {
      updatedBookIds = store.books
        .filter((b) => getBookCollectionIds(b).includes(id))
        .map((b) => b.id);
    }

    await writeLocalStore(store, store.userId);
    return { collection: updated, updatedBookIds };
  });
}

export async function deleteCollection(
  id: string,
  userId?: string
): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data: existing } = await supabase
      .from("collections")
      .select("id")
      .eq("id", id)
      .maybeSingle();
    if (!existing) return false;
    const { error } = await supabase.from("collections").delete().eq("id", id);
    if (error) throw new Error(error.message);
    return true;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const before = store.collections.length;
    store.collections = store.collections.filter((c) => c.id !== id);
    if (store.collections.length === before) return false;
    // Strip collection membership from every book without deleting any book
    store.books = store.books.map((b) => {
      const cur = getBookCollectionIds(b);
      if (!cur.includes(id)) return b;
      return {
        ...b,
        collectionIds: cur.filter((cid) => cid !== id)
      };
    });
    await writeLocalStore(store, store.userId);
    return true;
  });
}

export async function deleteBook(
  id: string,
  userId?: string
): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data } = await supabase
      .from("books")
      .select("is_personal_journal")
      .eq("id", id)
      .maybeSingle();
    if (!data || data.is_personal_journal) return false;
    const { error } = await supabase.from("books").delete().eq("id", id);
    if (error) throw new Error(error.message);
    await deleteEbookFile(id);
    return true;
  }

  let coverToClean: string | undefined;
  const deleted = await withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const target = store.books.find((b) => b.id === id);
    if (!target || target.isPersonalJournal) return false;
    coverToClean = target.coverUrl;
    store.books = store.books.filter((b) => b.id !== id);
    store.journalPages = store.journalPages.filter((p) => p.bookId !== id);
    store.readingSessions = store.readingSessions.filter((s) => s.bookId !== id);
    store.readerAnnotations = store.readerAnnotations.filter(
      (a) => a.bookId !== id
    );
    await writeLocalStore(store, store.userId);
    return true;
  });

  if (!deleted) return false;

  await deleteEbookFile(id);

  // Clean up persisted PDF conversion jobs for the deleted book
  try {
    const db = openLibraryDb();
    try {
      db.prepare("DELETE FROM ebook_conversion_jobs WHERE book_id = ?").run(id);
    } finally {
      db.close();
    }
  } catch {
    // ignore cleanup failures on deleted book
  }

  // Clean up locally cached cover file only if no remaining book in SQLite references it
  if (coverToClean?.startsWith("/api/covers/")) {
    const filename = coverToClean.slice("/api/covers/".length);
    if (/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/.test(filename)) {
      const db = openLibraryDb();
      let stillReferenced = false;
      try {
        const refRow = db
          .prepare("SELECT 1 AS ok FROM books WHERE cover_url = ? LIMIT 1")
          .get(coverToClean) as { ok: number } | undefined;
        stillReferenced = Boolean(refRow);
      } finally {
        db.close();
      }
      if (!stillReferenced) {
        await fs
          .unlink(path.join(DATA_DIR, "covers", filename))
          .catch(() => undefined);
      }
    }
  }
  return true;
}

export async function upsertJournalPage(
  input: Partial<JournalPage> & { bookId: string },
  userId?: string
): Promise<JournalPage> {
  const now = new Date().toISOString();
  const id = input.id || `page-${crypto.randomBytes(6).toString("hex")}`;

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data: existing } = await supabase
      .from("journal_pages")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    const page: JournalPage = existing
      ? {
          ...mapJournalFromRow(existing),
          ...input,
          id,
          updatedAt: now
        }
      : {
          id,
          bookId: input.bookId,
          pageNumber: input.pageNumber || 1,
          entryDate: input.entryDate || now.slice(0, 10),
          title: input.title || "Untitled Entry",
          paperStyle: input.paperStyle || "plain",
          bodyText: input.bodyText || "",
          inkStrokes: input.inkStrokes || [],
          spatialNotes: input.spatialNotes || [],
          quotes: input.quotes || [],
          mood: input.mood,
          createdAt: now,
          updatedAt: now
        };

    const { error } = await supabase
      .from("journal_pages")
      .upsert(mapJournalToRow(page));
    if (error) throw new Error(error.message);
    return page;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    if (!store.books.some((b) => b.id === input.bookId)) {
      throw new Error("Book not found");
    }
    const idx = store.journalPages.findIndex((p) => p.id === id);
    if (idx >= 0) {
      store.journalPages[idx] = {
        ...store.journalPages[idx],
        ...input,
        id,
        updatedAt: now
      };
      await writeLocalStore(store, store.userId);
      return store.journalPages[idx];
    }

    const bookPages = store.journalPages.filter((p) => p.bookId === input.bookId);
    const nextPageNumber =
      input.pageNumber ||
      (bookPages.length > 0
        ? Math.max(...bookPages.map((p) => p.pageNumber)) + 1
        : 1);

    const page: JournalPage = {
      id,
      bookId: input.bookId,
      pageNumber: nextPageNumber,
      entryDate: input.entryDate || now.slice(0, 10),
      title: input.title || `Page ${nextPageNumber}`,
      paperStyle: input.paperStyle || "dots",
      bodyText: input.bodyText || "",
      inkStrokes: input.inkStrokes || [],
      spatialNotes: input.spatialNotes || [],
      quotes: input.quotes || [],
      mood: input.mood,
      createdAt: input.createdAt || now,
      updatedAt: input.updatedAt || now
    };

    store.journalPages.push(page);
    await writeLocalStore(store, store.userId);
    return page;
  });
}

export async function deleteJournalPage(
  id: string,
  userId?: string
): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { error } = await supabase.from("journal_pages").delete().eq("id", id);
    if (error) throw new Error(error.message);
    return true;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const before = store.journalPages.length;
    store.journalPages = store.journalPages.filter((p) => p.id !== id);
    if (store.journalPages.length !== before) {
      await writeLocalStore(store, store.userId);
      return true;
    }
    return false;
  });
}

function annotationDedupKey(a: {
  bookId: string;
  format: "epub" | "pdf";
  cfiRange?: string;
  pageNumber?: number;
  text: string;
}): string {
  if (a.format === "epub" && a.cfiRange) {
    return `${a.bookId}::epub::${a.cfiRange.trim()}`;
  }
  const normText = a.text.trim().toLowerCase().replace(/\s+/g, " ");
  return `${a.bookId}::pdf::${a.pageNumber || 1}::${normText}`;
}

export async function upsertReaderAnnotation(
  input: {
    bookId: string;
    format: "epub" | "pdf";
    color: AnnotationColor;
    style?: AnnotationStyle;
    text: string;
    note?: string;
    notes?: ReaderAnnotationNote[];
    location?: string;
    cfiRange?: string;
    pageNumber?: number;
    rects?: PdfNormalizedRect[];
  },
  userId?: string
): Promise<ReaderAnnotation | null> {
  const now = new Date().toISOString();
  const cleanText = input.text.trim();
  const cleanNote = input.note?.trim() || undefined;
  const cleanLocation = input.location?.trim() || undefined;
  const incomingStyle: AnnotationStyle =
    input.style === "underline" ? "underline" : "highlight";

  const buildIncomingNotes = (): ReaderAnnotationNote[] | undefined => {
    if (Array.isArray(input.notes)) {
      return input.notes
        .filter((n) => n && typeof n.text === "string" && n.text.trim().length > 0)
        .map((n) => ({
          id: n.id || `note-${crypto.randomBytes(5).toString("hex")}`,
          text: n.text.trim(),
          createdAt: n.createdAt || now,
          updatedAt: n.updatedAt || n.createdAt || now
        }));
    }
    if (input.note !== undefined) {
      return cleanNote
        ? [
            {
              id: `note-${crypto.randomBytes(5).toString("hex")}`,
              text: cleanNote,
              createdAt: now,
              updatedAt: now
            }
          ]
        : [];
    }
    return undefined;
  };

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    if (!store.books.some((b) => b.id === input.bookId)) return null;

    const incomingKey = annotationDedupKey({
      bookId: input.bookId,
      format: input.format,
      cfiRange: input.cfiRange,
      pageNumber: input.pageNumber,
      text: cleanText
    });
    const existingIdx = store.readerAnnotations.findIndex(
      (a) => annotationDedupKey(a) === incomingKey
    );

    if (existingIdx >= 0) {
      const existing = normalizeReaderAnnotation(
        store.readerAnnotations[existingIdx]
      );
      const explicitNotes = buildIncomingNotes();
      const mergedNotes =
        explicitNotes !== undefined ? explicitNotes : getAnnotationNotes(existing);
      const updated = normalizeReaderAnnotation({
        ...existing,
        color: input.color,
        style: input.style ? incomingStyle : getAnnotationStyleKind(existing),
        notes: mergedNotes,
        note: mergedNotes[0]?.text,
        ...(cleanLocation ? { location: cleanLocation } : {}),
        ...(input.rects && input.rects.length > 0
          ? { rects: input.rects }
          : {}),
        updatedAt: now
      });
      store.readerAnnotations[existingIdx] = updated;
      await writeLocalStore(store, store.userId);
      return updated;
    }

    const initialNotes = buildIncomingNotes() ?? [];
    const created = normalizeReaderAnnotation({
      id: `ann-${crypto.randomBytes(6).toString("hex")}`,
      bookId: input.bookId,
      format: input.format,
      color: input.color,
      style: incomingStyle,
      text: cleanText,
      notes: initialNotes,
      note: initialNotes[0]?.text,
      ...(cleanLocation ? { location: cleanLocation } : {}),
      ...(input.cfiRange ? { cfiRange: input.cfiRange } : {}),
      ...(typeof input.pageNumber === "number"
        ? { pageNumber: input.pageNumber }
        : {}),
      ...(input.rects && input.rects.length > 0 ? { rects: input.rects } : {}),
      createdAt: now,
      updatedAt: now
    });
    store.readerAnnotations.push(created);
    await writeLocalStore(store, store.userId);
    return created;
  });
}

export async function updateReaderAnnotation(
  bookId: string,
  annotationId: string,
  patch: {
    color?: AnnotationColor;
    style?: AnnotationStyle;
    note?: string;
    addNoteText?: string;
    updateNote?: { id: string; text: string };
    deleteNoteId?: string;
  },
  userId?: string
): Promise<ReaderAnnotation | null> {
  const now = new Date().toISOString();
  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const idx = store.readerAnnotations.findIndex(
      (a) => a.id === annotationId && a.bookId === bookId
    );
    if (idx < 0) return null;
    const prev = normalizeReaderAnnotation(store.readerAnnotations[idx]);
    let nextNotes = [...getAnnotationNotes(prev)];

    if (patch.addNoteText !== undefined) {
      const trimmed = patch.addNoteText.trim();
      if (trimmed.length > 0) {
        nextNotes.push({
          id: `note-${crypto.randomBytes(5).toString("hex")}`,
          text: trimmed,
          createdAt: now,
          updatedAt: now
        });
      }
    } else if (patch.updateNote !== undefined) {
      const targetId = patch.updateNote.id;
      const trimmed = patch.updateNote.text.trim();
      const targetIdx = nextNotes.findIndex((n) => n.id === targetId);
      if (targetIdx >= 0) {
        if (trimmed.length === 0) {
          nextNotes.splice(targetIdx, 1);
        } else {
          nextNotes[targetIdx] = {
            ...nextNotes[targetIdx],
            text: trimmed,
            updatedAt: now
          };
        }
      }
    } else if (patch.deleteNoteId !== undefined) {
      nextNotes = nextNotes.filter((n) => n.id !== patch.deleteNoteId);
    } else if (patch.note !== undefined) {
      const trimmed = patch.note.trim();
      if (!trimmed) {
        nextNotes = [];
      } else if (nextNotes.length > 0) {
        nextNotes[0] = {
          ...nextNotes[0],
          text: trimmed,
          updatedAt: now
        };
      } else {
        nextNotes = [
          {
            id: `note-${crypto.randomBytes(5).toString("hex")}`,
            text: trimmed,
            createdAt: now,
            updatedAt: now
          }
        ];
      }
    }

    const updated = normalizeReaderAnnotation({
      ...prev,
      ...(patch.color ? { color: patch.color } : {}),
      ...(patch.style ? { style: patch.style } : {}),
      notes: nextNotes,
      note: nextNotes[0]?.text,
      updatedAt: now
    });
    store.readerAnnotations[idx] = updated;
    await writeLocalStore(store, store.userId);
    return updated;
  });
}

export async function deleteReaderAnnotation(
  bookId: string,
  annotationId: string,
  userId?: string
): Promise<boolean> {
  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const before = store.readerAnnotations.length;
    store.readerAnnotations = store.readerAnnotations.filter(
      (a) => !(a.id === annotationId && a.bookId === bookId)
    );
    if (store.readerAnnotations.length === before) return false;
    await writeLocalStore(store, store.userId);
    return true;
  });
}

export async function recordReadingSession(
  input: {
    id?: string;
    bookId: string;
    sessionDate?: string;
    pagesDelta?: number;
    percentDelta?: number;
    durationSeconds?: number;
    note?: string;
    createdAt?: string;
  },
  userId?: string
): Promise<ReadingSession> {
  const now = new Date().toISOString();
  const session: ReadingSession = {
    id: input.id || `sess-${crypto.randomBytes(5).toString("hex")}`,
    bookId: input.bookId,
    sessionDate: input.sessionDate || now.slice(0, 10),
    pagesDelta: input.pagesDelta || 0,
    percentDelta: input.percentDelta || 0,
    durationSeconds: input.durationSeconds || 0,
    note: input.note,
    createdAt: input.createdAt || now
  };

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { error } = await supabase.from("reading_sessions").insert({
      id: session.id,
      book_id: session.bookId,
      session_date: session.sessionDate,
      pages_delta: session.pagesDelta,
      percent_delta: session.percentDelta,
      duration_seconds: session.durationSeconds || 0,
      note: session.note ?? null,
      created_at: session.createdAt
    });
    if (error) throw new Error(error.message);
    return session;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    if (!store.books.some((b) => b.id === session.bookId)) {
      throw new Error("Book not found");
    }
    store.readingSessions.unshift(session);
    store.readingSessions = sortSessionsDesc(store.readingSessions);
    await writeLocalStore(store, store.userId);
    return session;
  });
}

export async function updateSettings(
  patch: Partial<
    Pick<
      LibrarySettings,
      "yearlyGoal" | "birthdayLetterSeen" | "theme" | "shelfStyle" | "opdsUrl"
    >
  >,
  userId?: string
): Promise<LibrarySettings> {
  const now = new Date().toISOString();
  const normalizedPatch =
    patch.shelfStyle !== undefined
      ? { ...patch, shelfStyle: normalizeShelfStyle(patch.shelfStyle) }
      : patch;
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data: existing } = await supabase
      .from("library_settings")
      .select("*")
      .eq("id", "mila")
      .maybeSingle();
    const current = existing ? mapSettingsFromRow(existing) : defaultSettings();
    const next: LibrarySettings = {
      ...current,
      ...normalizedPatch,
      shelfStyle: normalizeShelfStyle(
        normalizedPatch.shelfStyle ?? current.shelfStyle
      ),
      updatedAt: now
    };
    const { error } = await supabase.from("library_settings").upsert({
      id: "mila",
      yearly_goal: next.yearlyGoal,
      birthday_letter_seen: next.birthdayLetterSeen,
      theme: next.theme,
      shelf_style: next.shelfStyle,
      opds_url: next.opdsUrl ?? null,
      updated_at: next.updatedAt
    });
    if (error) throw new Error(error.message);
    return next;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    store.settings = {
      ...store.settings,
      ...normalizedPatch,
      shelfStyle: normalizeShelfStyle(
        normalizedPatch.shelfStyle ?? store.settings.shelfStyle
      ),
      updatedAt: now
    };
    await writeLocalStore(store, store.userId);
    return store.settings;
  });
}

export async function importKindleBooks(
  items: KindleImportBook[],
  userId?: string
): Promise<{ importedBooks: Book[]; addedQuotes: number }> {
  const snapshot = await getLibrarySnapshot(userId);
  const importedBooks: Book[] = [];
  let addedQuotes = 0;

  for (const item of items) {
    const match = snapshot.books.find(
      (b) => b.title.toLowerCase().trim() === item.title.toLowerCase().trim()
    );

    const book =
      match ||
      (await createBook(
        {
          title: item.title,
          authors: [item.author || "Unknown Author"],
          synopsis: "Imported from Kindle My Clippings.txt.",
          categories: ["Kindle"],
          status: "reading",
          format: "kindle",
          isFavorite: false,
          progressMode: "percent",
          currentPage: 0,
          percentComplete: 0,
          source: "kindle_clippings"
        },
        userId
      ));

    if (!match) {
      importedBooks.push(book);
    }

    const existingPages = snapshot.journalPages.filter((p) => p.bookId === book.id);
    const firstPage = existingPages[0];
    const now = new Date().toISOString();
    const newQuotes: BookQuote[] = item.highlights.map((h) => ({
      id: `q-${crypto.randomBytes(5).toString("hex")}`,
      text: h.text,
      location: h.location,
      source: "kindle",
      createdAt: now
    }));

    const existingQuoteTexts = new Set(
      (firstPage?.quotes || []).map((q) => q.text.toLowerCase())
    );
    const dedupedQuotes = newQuotes.filter(
      (q) => !existingQuoteTexts.has(q.text.toLowerCase())
    );
    addedQuotes += dedupedQuotes.length;

    await upsertJournalPage(
      {
        id: firstPage?.id,
        bookId: book.id,
        pageNumber: firstPage?.pageNumber || 1,
        entryDate: firstPage?.entryDate || now.slice(0, 10),
        title: firstPage?.title || "Kindle Highlights",
        paperStyle: firstPage?.paperStyle || "ruled",
        bodyText: firstPage?.bodyText || "",
        inkStrokes: firstPage?.inkStrokes || [],
        spatialNotes: firstPage?.spatialNotes || [],
        quotes: [...(firstPage?.quotes || []), ...dedupedQuotes]
      },
      userId
    );
  }

  return { importedBooks, addedQuotes };
}

/**
 * Idempotently imports books from Goodreads or The StoryGraph CSV exports,
 * skipping books already on the shelf (by ISBN or title+author) and carrying
 * existing reviews into journal Page 1 in one atomic batch write.
 */
export async function importCsvBooks(
  items: CsvImportedBook[],
  userId?: string
): Promise<{
  importedBooks: Book[];
  skippedCount: number;
  createdCollections: Collection[];
}> {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  const prepareBatch = (
    existingBooks: Book[],
    existingCollections: Collection[]
  ) => {
    const existingKeys = new Set(
      existingBooks.map((b) => normalizeBookKey(b.title, b.authors))
    );
    const existingIsbns = new Set(
      existingBooks
        .map((b) => b.isbn?.replace(/[^0-9Xx]/g, "").toLowerCase())
        .filter((v): v is string => Boolean(v))
    );
    const collectionByNameLower = new Map<string, Collection>(
      existingCollections.map((c) => [c.name.trim().toLowerCase(), c])
    );
    const createdCollections: Collection[] = [];
    const importedBooks: Book[] = [];
    const importedPages: JournalPage[] = [];
    let skippedCount = 0;

    for (const item of items) {
      const authors = item.authors.length ? item.authors : ["Unknown Author"];
      const key = normalizeBookKey(item.title, authors);
      const normIsbn = item.isbn?.replace(/[^0-9Xx]/g, "").toLowerCase();
      if (
        !item.title.trim() ||
        existingKeys.has(key) ||
        (normIsbn && existingIsbns.has(normIsbn))
      ) {
        skippedCount++;
        continue;
      }
      existingKeys.add(key);
      if (normIsbn) existingIsbns.add(normIsbn);

      const bookColIds: string[] = [];
      for (const rawShelf of item.shelfNames || []) {
        const cleanName = rawShelf.trim().slice(0, 60);
        if (!cleanName) continue;
        const lower = cleanName.toLowerCase();
        let col = collectionByNameLower.get(lower);
        if (!col) {
          col = {
            id: buildCollectionSlug(cleanName),
            name: cleanName,
            color: deterministicCollectionColor(cleanName),
            createdAt: now,
            updatedAt: now
          };
          collectionByNameLower.set(lower, col);
          createdCollections.push(col);
        }
        if (!bookColIds.includes(col.id)) {
          bookColIds.push(col.id);
        }
      }

      const coverUrl = item.isbn
        ? `https://covers.openlibrary.org/b/isbn/${item.isbn}-L.jpg`
        : undefined;

      const book = buildBookRecord(
        {
          title: item.title,
          authors,
          synopsis:
            item.sourcePlatform === "storygraph"
              ? "Imported from The StoryGraph CSV export."
              : "Imported from Goodreads CSV export.",
          publishedYear: item.publishedYear,
          pageCount: item.pageCount,
          isbn: item.isbn,
          categories: [],
          collectionIds: bookColIds,
          coverUrl,
          status: item.status,
          format: item.format,
          isFavorite: item.rating === 5,
          progressMode: item.format === "kindle" ? "percent" : "pages",
          currentPage: item.status === "finished" ? item.pageCount || 0 : 0,
          percentComplete: item.status === "finished" ? 100 : 0,
          rating: item.rating,
          finishedAt: item.finishedAt,
          source:
            item.sourcePlatform === "storygraph"
              ? "storygraph_csv"
              : "goodreads_csv"
        },
        now
      );
      importedBooks.push(book);

      if (item.review && item.review.trim().length > 0) {
        importedPages.push({
          id: `page-${crypto.randomBytes(6).toString("hex")}`,
          bookId: book.id,
          pageNumber: 1,
          entryDate: item.finishedAt || today,
          title: `Imported ${item.sourcePlatform === "storygraph" ? "StoryGraph" : "Goodreads"} Review`,
          paperStyle: "ruled",
          bodyText: item.review.trim(),
          inkStrokes: [],
          spatialNotes: [],
          quotes: [],
          createdAt: now,
          updatedAt: now
        });
      }
    }

    return { importedBooks, importedPages, createdCollections, skippedCount };
  };

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const snapshot = await getLibrarySnapshot();
    const { importedBooks, importedPages, createdCollections, skippedCount } =
      prepareBatch(snapshot.books, snapshot.collections);
    if (createdCollections.length > 0) {
      const { error: colErr } = await supabase
        .from("collections")
        .insert(createdCollections.map(mapCollectionToRow));
      if (colErr) throw new Error(colErr.message);
    }
    if (importedBooks.length > 0) {
      const { error: bookErr } = await supabase
        .from("books")
        .insert(importedBooks.map(mapBookToRow));
      if (bookErr) throw new Error(bookErr.message);

      const links = importedBooks.flatMap((b) =>
        getBookCollectionIds(b).map((collectionId) => ({
          book_id: b.id,
          collection_id: collectionId
        }))
      );
      if (links.length > 0) {
        const { error: linkErr } = await supabase
          .from("book_collections")
          .upsert(links);
        if (linkErr) throw new Error(linkErr.message);
      }
    }
    if (importedPages.length > 0) {
      const { error: pageErr } = await supabase
        .from("journal_pages")
        .insert(importedPages.map(mapJournalToRow));
      if (pageErr) throw new Error(pageErr.message);
    }
    return { importedBooks, skippedCount, createdCollections };
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const { importedBooks, importedPages, createdCollections, skippedCount } =
      prepareBatch(store.books, store.collections);
    if (
      createdCollections.length > 0 ||
      importedBooks.length > 0 ||
      importedPages.length > 0
    ) {
      store.collections.push(...createdCollections);
      store.books.push(...importedBooks);
      store.journalPages.push(...importedPages);
      await writeLocalStore(store, store.userId);
    }
    return { importedBooks, skippedCount, createdCollections };
  });
}

/**
 * Idempotently merges a version-1 or version-2 JSON backup payload into the library
 * in one atomic write, preserving IDs, timestamps, Collections, Genres, and settings
 * without duplicating existing books, collections, journal pages, or sessions.
 */
export async function restoreLibraryBackup(
  payload: LibraryBackupPayload,
  userId?: string
): Promise<{
  restoredBooks: number;
  restoredCollections: number;
  restoredPages: number;
  restoredSessions: number;
}> {
  const now = new Date().toISOString();

  const planRestore = (
    existingBooks: Book[],
    existingCollections: Collection[],
    existingPages: JournalPage[],
    existingSessions: ReadingSession[],
    existingAnnotations: ReaderAnnotation[] = [],
    takenIds?: {
      bookIds: Set<string>;
      collectionIds: Set<string>;
      pageIds: Set<string>;
      sessionIds: Set<string>;
      annotationIds: Set<string>;
    },
    allowBirthdayEdition = true
  ) => {
    const existingBookIds = new Set(existingBooks.map((b) => b.id));
    const ownedCoverUrls = new Set(
      existingBooks.map((b) => b.coverUrl).filter((u): u is string => Boolean(u))
    );
    const bookByKey = new Map(
      existingBooks.map((b) => [normalizeBookKey(b.title, b.authors), b.id])
    );
    const existingColById = new Map(existingCollections.map((c) => [c.id, c]));
    const existingColByName = new Map(
      existingCollections.map((c) => [c.name.trim().toLowerCase(), c])
    );
    const existingPageIds = new Set(existingPages.map((p) => p.id));
    const existingSessionIds = new Set(existingSessions.map((s) => s.id));
    const existingAnnotationIds = new Set(existingAnnotations.map((a) => a.id));
    const existingAnnotationKeys = new Set(
      existingAnnotations.map((a) => annotationDedupKey(a))
    );

    const newCollections: Collection[] = [];
    const collectionIdMap = new Map<string, string>();
    const allValidColIds = new Set(existingCollections.map((c) => c.id));

    for (const c of payload.collections || []) {
      const cleanName = c.name.trim().slice(0, 60);
      if (!cleanName) continue;
      const byId = existingColById.get(c.id);
      if (byId) {
        collectionIdMap.set(c.id, byId.id);
        continue;
      }
      const byName = existingColByName.get(cleanName.toLowerCase());
      if (byName) {
        collectionIdMap.set(c.id, byName.id);
        continue;
      }
      const colId =
        c.id && !takenIds?.collectionIds.has(c.id)
          ? c.id
          : buildCollectionSlug(cleanName);
      const restoredCol: Collection = {
        id: colId,
        name: cleanName,
        color: c.color || deterministicCollectionColor(cleanName),
        ...(c.description?.trim()
          ? { description: c.description.trim().slice(0, 160) }
          : {}),
        createdAt: c.createdAt || now,
        updatedAt: c.updatedAt || now
      };
      existingColById.set(restoredCol.id, restoredCol);
      existingColByName.set(cleanName.toLowerCase(), restoredCol);
      collectionIdMap.set(c.id, restoredCol.id);
      allValidColIds.add(restoredCol.id);
      newCollections.push(restoredCol);
    }

    const newBooks: Book[] = [];
    const mergedBookMemberships = new Map<string, string[]>();
    const newPages: JournalPage[] = [];
    const newSessions: ReadingSession[] = [];
    const bookIdMap = new Map<string, string>();

    const remapBookCollections = (rawIds?: string[]) =>
      normalizeCollectionIds(
        (rawIds || []).map((cid) => collectionIdMap.get(cid) || cid),
        allValidColIds
      );

    for (const b of payload.books) {
      const mappedColIds = remapBookCollections(b.collectionIds);
      if (existingBookIds.has(b.id)) {
        bookIdMap.set(b.id, b.id);
        if (mappedColIds.length > 0) {
          const prev = mergedBookMemberships.get(b.id) || [];
          mergedBookMemberships.set(
            b.id,
            Array.from(new Set([...prev, ...mappedColIds]))
          );
        }
        continue;
      }
      const key = normalizeBookKey(b.title, b.authors);
      const matchedId = bookByKey.get(key);
      if (matchedId) {
        bookIdMap.set(b.id, matchedId);
        if (mappedColIds.length > 0) {
          const prev = mergedBookMemberships.get(matchedId) || [];
          mergedBookMemberships.set(
            matchedId,
            Array.from(new Set([...prev, ...mappedColIds]))
          );
        }
        continue;
      }
      const targetBookId =
        b.id && !takenIds?.bookIds.has(b.id)
          ? b.id
          : `book-${crypto.randomBytes(6).toString("hex")}`;
      const restored = buildBookRecord(
        {
          ...b,
          id: targetBookId,
          coverUrl: sanitizeLocalCoverUrl(b.coverUrl, ownedCoverUrls, false),
          isPersonalJournal: false,
          isBirthdayEdition: allowBirthdayEdition ? b.isBirthdayEdition : false,
          collectionIds: mappedColIds,
          // JSON backups do not embed binary EPUB/PDF files, so clear dangling binary refs on newly restored books
          ebookFormat: undefined,
          ebookFileName: undefined,
          ebookSizeBytes: undefined,
          ebookBookmark: undefined,
          ebookSourceLabel: undefined,
          sourcePdfFileName: undefined,
          sourcePdfSizeBytes: undefined,
          sourcePdfBookmark: undefined,
          createdAt: b.createdAt || now,
          updatedAt: b.updatedAt || now
        },
        now,
        allValidColIds
      );
      existingBookIds.add(restored.id);
      bookByKey.set(key, restored.id);
      bookIdMap.set(b.id, restored.id);
      newBooks.push(restored);
    }

    for (const p of payload.journalPages) {
      if (existingPageIds.has(p.id)) continue;
      const mappedBookId =
        bookIdMap.get(p.bookId) ||
        (existingBookIds.has(p.bookId) ? p.bookId : null);
      if (!mappedBookId) continue;
      const pageId =
        p.id && !takenIds?.pageIds.has(p.id)
          ? p.id
          : `page-${crypto.randomBytes(6).toString("hex")}`;
      newPages.push({
        ...p,
        id: pageId,
        bookId: mappedBookId,
        createdAt: p.createdAt || now,
        updatedAt: p.updatedAt || now
      });
      existingPageIds.add(pageId);
    }

    for (const s of payload.readingSessions) {
      if (existingSessionIds.has(s.id)) continue;
      const mappedBookId =
        bookIdMap.get(s.bookId) ||
        (existingBookIds.has(s.bookId) ? s.bookId : null);
      if (!mappedBookId) continue;
      const sessionId =
        s.id && !takenIds?.sessionIds.has(s.id)
          ? s.id
          : `sess-${crypto.randomBytes(5).toString("hex")}`;
      newSessions.push({
        id: sessionId,
        bookId: mappedBookId,
        sessionDate: s.sessionDate.slice(0, 10),
        pagesDelta: s.pagesDelta || 0,
        percentDelta: s.percentDelta || 0,
        durationSeconds: s.durationSeconds || 0,
        note: s.note,
        createdAt: s.createdAt || now
      });
      existingSessionIds.add(sessionId);
    }

    const newAnnotations: ReaderAnnotation[] = [];
    for (const ann of payload.readerAnnotations || []) {
      if (existingAnnotationIds.has(ann.id)) continue;
      const mappedBookId =
        bookIdMap.get(ann.bookId) ||
        (existingBookIds.has(ann.bookId) ? ann.bookId : null);
      if (!mappedBookId) continue;
      const annId =
        ann.id && !takenIds?.annotationIds.has(ann.id)
          ? ann.id
          : `ann-${crypto.randomBytes(6).toString("hex")}`;
      const mapped: ReaderAnnotation = normalizeReaderAnnotation({
        ...ann,
        id: annId,
        bookId: mappedBookId,
        createdAt: ann.createdAt || now,
        updatedAt: ann.updatedAt || now
      });
      const key = annotationDedupKey(mapped);
      if (existingAnnotationKeys.has(key)) continue;
      existingAnnotationIds.add(mapped.id);
      existingAnnotationKeys.add(key);
      newAnnotations.push(mapped);
    }

    return {
      newCollections,
      newBooks,
      mergedBookMemberships,
      newPages,
      newSessions,
      newAnnotations
    };
  };

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const snapshot = await getLibrarySnapshot();
    const {
      newCollections,
      newBooks,
      mergedBookMemberships,
      newPages,
      newSessions
    } = planRestore(
      snapshot.books,
      snapshot.collections,
      snapshot.journalPages,
      snapshot.readingSessions
    );
    if (newCollections.length > 0) {
      const { error } = await supabase
        .from("collections")
        .upsert(newCollections.map(mapCollectionToRow));
      if (error) throw new Error(error.message);
    }
    if (newBooks.length > 0) {
      const { error } = await supabase
        .from("books")
        .upsert(newBooks.map(mapBookToRow));
      if (error) throw new Error(error.message);
    }
    const allNewLinks: Array<{ book_id: string; collection_id: string }> = [
      ...newBooks.flatMap((b) =>
        getBookCollectionIds(b).map((collectionId) => ({
          book_id: b.id,
          collection_id: collectionId
        }))
      ),
      ...Array.from(mergedBookMemberships.entries()).flatMap(([bookId, cids]) =>
        cids.map((collectionId) => ({
          book_id: bookId,
          collection_id: collectionId
        }))
      )
    ];
    if (allNewLinks.length > 0) {
      const { error } = await supabase
        .from("book_collections")
        .upsert(allNewLinks);
      if (error) throw new Error(error.message);
    }
    if (newPages.length > 0) {
      const { error } = await supabase
        .from("journal_pages")
        .upsert(newPages.map(mapJournalToRow));
      if (error) throw new Error(error.message);
    }
    if (newSessions.length > 0) {
      const { error } = await supabase.from("reading_sessions").upsert(
        newSessions.map((s) => ({
          id: s.id,
          book_id: s.bookId,
          session_date: s.sessionDate,
          pages_delta: s.pagesDelta,
          percent_delta: s.percentDelta,
          duration_seconds: s.durationSeconds || 0,
          note: s.note ?? null,
          created_at: s.createdAt
        }))
      );
      if (error) throw new Error(error.message);
    }
    if (payload.settings) {
      await updateSettings({
        yearlyGoal: payload.settings.yearlyGoal,
        birthdayLetterSeen: payload.settings.birthdayLetterSeen,
        theme: payload.settings.theme,
        ...(payload.settings.shelfStyle !== undefined
          ? { shelfStyle: normalizeShelfStyle(payload.settings.shelfStyle) }
          : {}),
        ...(payload.settings.opdsUrl !== undefined
          ? { opdsUrl: payload.settings.opdsUrl.trim() || undefined }
          : {})
      });
    }
    return {
      restoredBooks: newBooks.length,
      restoredCollections: newCollections.length,
      restoredPages: newPages.length,
      restoredSessions: newSessions.length
    };
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore(userId);
    const db = openLibraryDb();
    let takenIds;
    try {
      takenIds = getTakenIdsForOtherUsers(db, store.userId);
    } finally {
      db.close();
    }
    const {
      newCollections,
      newBooks,
      mergedBookMemberships,
      newPages,
      newSessions,
      newAnnotations
    } = planRestore(
      store.books,
      store.collections,
      store.journalPages,
      store.readingSessions,
      store.readerAnnotations,
      takenIds,
      store.isOwner
    );
    let dirty = false;
    if (newCollections.length > 0) {
      store.collections.push(...newCollections);
      dirty = true;
    }
    if (mergedBookMemberships.size > 0) {
      store.books = store.books.map((b) => {
        const extra = mergedBookMemberships.get(b.id);
        if (!extra || extra.length === 0) return b;
        const cur = getBookCollectionIds(b);
        const merged = Array.from(new Set([...cur, ...extra]));
        if (merged.length === cur.length) return b;
        dirty = true;
        return { ...b, collectionIds: merged };
      });
    }
    if (newBooks.length > 0) {
      store.books.push(...newBooks);
      dirty = true;
    }
    // Preserve backed-up Birthday Edition customizations if fresh seed pre-created milas-birthday-edition
    const incomingBirthday = store.isOwner
      ? payload.books.find(
          (b) => b.isBirthdayEdition || b.id === BIRTHDAY_EDITION_BOOK_ID
        )
      : undefined;
    if (incomingBirthday && incomingBirthday.birthdayStoryMeta) {
      const idx = store.books.findIndex(
        (b) => b.id === incomingBirthday.id || b.isBirthdayEdition
      );
      if (idx >= 0) {
        store.books[idx] = {
          ...store.books[idx],
          title: incomingBirthday.title || store.books[idx].title,
          subtitle: incomingBirthday.subtitle ?? store.books[idx].subtitle,
          authors:
            incomingBirthday.authors?.length > 0
              ? incomingBirthday.authors
              : store.books[idx].authors,
          spineColor: incomingBirthday.spineColor || store.books[idx].spineColor,
          spineTextColor:
            incomingBirthday.spineTextColor || store.books[idx].spineTextColor,
          coverUrl: incomingBirthday.coverUrl ?? store.books[idx].coverUrl,
          birthdayStoryMeta: incomingBirthday.birthdayStoryMeta,
          updatedAt: incomingBirthday.updatedAt || now
        };
        dirty = true;
      }
    }
    if (newPages.length > 0) {
      store.journalPages.push(...newPages);
      dirty = true;
    }
    if (newSessions.length > 0) {
      store.readingSessions = sortSessionsDesc([
        ...store.readingSessions,
        ...newSessions
      ]);
      dirty = true;
    }
    if (newAnnotations.length > 0) {
      store.readerAnnotations.push(...newAnnotations);
      dirty = true;
    }
    if (payload.settings) {
      store.settings = {
        ...store.settings,
        yearlyGoal: payload.settings.yearlyGoal,
        birthdayLetterSeen: payload.settings.birthdayLetterSeen,
        ...(payload.settings.birthdayBookSeeded !== undefined
          ? { birthdayBookSeeded: payload.settings.birthdayBookSeeded }
          : {}),
        theme: payload.settings.theme,
        shelfStyle: normalizeShelfStyle(
          payload.settings.shelfStyle ?? store.settings.shelfStyle
        ),
        ...(payload.settings.opdsUrl !== undefined
          ? { opdsUrl: payload.settings.opdsUrl.trim() || undefined }
          : {}),
        updatedAt: now
      };
      dirty = true;
    }
    if (dirty) {
      await writeLocalStore(store, store.userId);
    }
    return {
      restoredBooks: newBooks.length,
      restoredCollections: newCollections.length,
      restoredPages: newPages.length,
      restoredSessions: newSessions.length
    };
  });
}
