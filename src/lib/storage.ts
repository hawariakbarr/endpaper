import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  STARTER_BOOKS,
  STARTER_JOURNAL_PAGES,
  STARTER_SESSIONS
} from "@/config/birthday";
import { isAiConfigured } from "@/lib/ai";
import { deleteEbookFile } from "@/lib/ebook-storage";
import { deterministicSpineColor, pickContrastTextColor } from "@/lib/spine";
import type {
  Book,
  BookQuote,
  CsvImportedBook,
  JournalPage,
  KindleImportBook,
  LibraryBackupPayload,
  LibrarySettings,
  LibrarySnapshot,
  ReadingSession
} from "@/types/library";

interface LocalStoreShape {
  books: Book[];
  journalPages: JournalPage[];
  readingSessions: ReadingSession[];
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
    theme: "paper",
    updatedAt: new Date().toISOString()
  };
}

function initialSeedStore(): LocalStoreShape {
  return {
    books: structuredClone(STARTER_BOOKS),
    journalPages: structuredClone(STARTER_JOURNAL_PAGES),
    readingSessions: structuredClone(STARTER_SESSIONS),
    settings: defaultSettings()
  };
}

async function readLocalStore(): Promise<LocalStoreShape> {
  try {
    const raw = await fs.readFile(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw) as LocalStoreShape;
    if (!Array.isArray(parsed.books)) throw new Error("Invalid store");
    return parsed;
  } catch {
    const seed = initialSeedStore();
    await writeLocalStore(seed);
    return seed;
  }
}

async function writeLocalStore(store: LocalStoreShape): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${DATA_FILE}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(store, null, 2), "utf8");
  await fs.rename(tempPath, DATA_FILE);
}

// ============================================================================
// Supabase mappers
// ============================================================================

function mapBookFromRow(row: Record<string, unknown>): Book {
  return {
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
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString())
  };
}

function mapBookToRow(book: Book): Record<string, unknown> {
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

  const [bErr, pErr, sErr, setErr] = await Promise.all([
    supabase.from("books").upsert(STARTER_BOOKS.map(mapBookToRow)),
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
  const seedError = bErr.error || pErr.error || sErr.error || setErr.error;
  if (seedError) throw new Error(seedError.message);
}

// ============================================================================
// Public Repository API
// ============================================================================

export async function getLibrarySnapshot(): Promise<LibrarySnapshot> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    await ensureSupabaseSeeded(supabase);
    const [booksRes, pagesRes, sessionsRes, settingsRes] = await Promise.all([
      supabase.from("books").select("*").order("created_at", { ascending: true }),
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
      booksRes.error || pagesRes.error || sessionsRes.error || settingsRes.error;
    if (queryErr) throw new Error(queryErr.message);

    const books = (booksRes.data || []).map(mapBookFromRow);
    // Keep personal journal pinned first
    books.sort((a, b) => Number(b.isPersonalJournal) - Number(a.isPersonalJournal));

    return {
      books,
      journalPages: (pagesRes.data || []).map(mapJournalFromRow),
      readingSessions: sortSessionsDesc(
        (sessionsRes.data || []).map(mapSessionFromRow)
      ),
      settings: settingsRes.data
        ? mapSettingsFromRow(settingsRes.data)
        : defaultSettings(),
      storageMode: "supabase",
      aiConfigured: isAiConfigured()
    };
  }

  const store = await readLocalStore();
  const books = [...store.books].sort(
    (a, b) => Number(b.isPersonalJournal) - Number(a.isPersonalJournal)
  );
  return {
    books,
    journalPages: store.journalPages,
    readingSessions: sortSessionsDesc(store.readingSessions),
    settings: store.settings,
    storageMode: "local",
    aiConfigured: isAiConfigured()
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

function buildBookRecord(input: CreateBookInput, now: string): Book {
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

  return {
    ...input,
    authors,
    id,
    spineColor,
    spineTextColor,
    isPersonalJournal: Boolean(input.isPersonalJournal),
    createdAt: input.createdAt || now,
    updatedAt: input.updatedAt || now
  };
}

export async function createBook(input: CreateBookInput): Promise<Book> {
  const now = new Date().toISOString();
  const book = buildBookRecord(input, now);

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { error } = await supabase.from("books").insert(mapBookToRow(book));
    if (error) throw new Error(error.message);
    return book;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore();
    store.books.push(book);
    await writeLocalStore(store);
    return book;
  });
}

export async function updateBook(
  id: string,
  patch: Partial<Book>
): Promise<Book | null> {
  const now = new Date().toISOString();
  const computedPatch: Partial<Book> = { ...patch, updatedAt: now };
  if (patch.spineColor && !patch.spineTextColor) {
    computedPatch.spineTextColor = pickContrastTextColor(patch.spineColor);
  }

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data: existingRow } = await supabase
      .from("books")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (!existingRow) return null;
    const merged: Book = { ...mapBookFromRow(existingRow), ...computedPatch, id };
    const { error } = await supabase
      .from("books")
      .update(mapBookToRow(merged))
      .eq("id", id);
    if (error) throw new Error(error.message);
    return merged;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore();
    const idx = store.books.findIndex((b) => b.id === id);
    if (idx === -1) return null;
    store.books[idx] = { ...store.books[idx], ...computedPatch, id };
    await writeLocalStore(store);
    return store.books[idx];
  });
}

export async function deleteBook(id: string): Promise<boolean> {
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
    const store = await readLocalStore();
    const target = store.books.find((b) => b.id === id);
    if (!target || target.isPersonalJournal) return false;
    coverToClean = target.coverUrl;
    store.books = store.books.filter((b) => b.id !== id);
    store.journalPages = store.journalPages.filter((p) => p.bookId !== id);
    store.readingSessions = store.readingSessions.filter((s) => s.bookId !== id);
    await writeLocalStore(store);
    return true;
  });

  if (!deleted) return false;

  await deleteEbookFile(id);

  // Clean up locally cached cover file so deleted books never leak files on disk
  if (coverToClean?.startsWith("/api/covers/")) {
    const filename = coverToClean.slice("/api/covers/".length);
    if (/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/.test(filename)) {
      await fs
        .unlink(path.join(DATA_DIR, "covers", filename))
        .catch(() => undefined);
    }
  }
  return true;
}

export async function upsertJournalPage(
  input: Partial<JournalPage> & { bookId: string }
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
    const store = await readLocalStore();
    const idx = store.journalPages.findIndex((p) => p.id === id);
    if (idx >= 0) {
      store.journalPages[idx] = {
        ...store.journalPages[idx],
        ...input,
        id,
        updatedAt: now
      };
      await writeLocalStore(store);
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
    await writeLocalStore(store);
    return page;
  });
}

export async function deleteJournalPage(id: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { error } = await supabase.from("journal_pages").delete().eq("id", id);
    if (error) throw new Error(error.message);
    return true;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore();
    const before = store.journalPages.length;
    store.journalPages = store.journalPages.filter((p) => p.id !== id);
    if (store.journalPages.length !== before) {
      await writeLocalStore(store);
      return true;
    }
    return false;
  });
}

export async function recordReadingSession(input: {
  id?: string;
  bookId: string;
  sessionDate?: string;
  pagesDelta?: number;
  percentDelta?: number;
  durationSeconds?: number;
  note?: string;
  createdAt?: string;
}): Promise<ReadingSession> {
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
    const store = await readLocalStore();
    store.readingSessions.unshift(session);
    store.readingSessions = sortSessionsDesc(store.readingSessions);
    await writeLocalStore(store);
    return session;
  });
}

export async function updateSettings(
  patch: Partial<Pick<LibrarySettings, "yearlyGoal" | "birthdayLetterSeen" | "theme" | "opdsUrl">>
): Promise<LibrarySettings> {
  const now = new Date().toISOString();
  const supabase = getSupabaseAdmin();
  if (supabase) {
    const { data: existing } = await supabase
      .from("library_settings")
      .select("*")
      .eq("id", "mila")
      .maybeSingle();
    const current = existing ? mapSettingsFromRow(existing) : defaultSettings();
    const next: LibrarySettings = { ...current, ...patch, updatedAt: now };
    const { error } = await supabase.from("library_settings").upsert({
      id: "mila",
      yearly_goal: next.yearlyGoal,
      birthday_letter_seen: next.birthdayLetterSeen,
      theme: next.theme,
      opds_url: next.opdsUrl ?? null,
      updated_at: next.updatedAt
    });
    if (error) throw new Error(error.message);
    return next;
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore();
    store.settings = { ...store.settings, ...patch, updatedAt: now };
    await writeLocalStore(store);
    return store.settings;
  });
}

export async function importKindleBooks(
  items: KindleImportBook[]
): Promise<{ importedBooks: Book[]; addedQuotes: number }> {
  const snapshot = await getLibrarySnapshot();
  const importedBooks: Book[] = [];
  let addedQuotes = 0;

  for (const item of items) {
    const match = snapshot.books.find(
      (b) => b.title.toLowerCase().trim() === item.title.toLowerCase().trim()
    );

    const book =
      match ||
      (await createBook({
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
      }));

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

    await upsertJournalPage({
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
    });
  }

  return { importedBooks, addedQuotes };
}

/**
 * Idempotently imports books from Goodreads or The StoryGraph CSV exports,
 * skipping books already on the shelf (by ISBN or title+author) and carrying
 * existing reviews into journal Page 1 in one atomic batch write.
 */
export async function importCsvBooks(items: CsvImportedBook[]): Promise<{
  importedBooks: Book[];
  skippedCount: number;
}> {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  const prepareBatch = (existingBooks: Book[]) => {
    const existingKeys = new Set(
      existingBooks.map((b) => normalizeBookKey(b.title, b.authors))
    );
    const existingIsbns = new Set(
      existingBooks
        .map((b) => b.isbn?.replace(/[^0-9Xx]/g, "").toLowerCase())
        .filter((v): v is string => Boolean(v))
    );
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

    return { importedBooks, importedPages, skippedCount };
  };

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const snapshot = await getLibrarySnapshot();
    const { importedBooks, importedPages, skippedCount } = prepareBatch(
      snapshot.books
    );
    if (importedBooks.length > 0) {
      const { error: bookErr } = await supabase
        .from("books")
        .insert(importedBooks.map(mapBookToRow));
      if (bookErr) throw new Error(bookErr.message);
    }
    if (importedPages.length > 0) {
      const { error: pageErr } = await supabase
        .from("journal_pages")
        .insert(importedPages.map(mapJournalToRow));
      if (pageErr) throw new Error(pageErr.message);
    }
    return { importedBooks, skippedCount };
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore();
    const { importedBooks, importedPages, skippedCount } = prepareBatch(
      store.books
    );
    if (importedBooks.length > 0 || importedPages.length > 0) {
      store.books.push(...importedBooks);
      store.journalPages.push(...importedPages);
      await writeLocalStore(store);
    }
    return { importedBooks, skippedCount };
  });
}

/**
 * Idempotently merges a version-1 JSON backup payload into the library in one
 * atomic write, preserving IDs, timestamps, and settings without duplicating
 * existing books, journal pages, or sessions.
 */
export async function restoreLibraryBackup(
  payload: LibraryBackupPayload
): Promise<{
  restoredBooks: number;
  restoredPages: number;
  restoredSessions: number;
}> {
  const now = new Date().toISOString();

  const planRestore = (
    existingBooks: Book[],
    existingPages: JournalPage[],
    existingSessions: ReadingSession[]
  ) => {
    const existingBookIds = new Set(existingBooks.map((b) => b.id));
    const bookByKey = new Map(
      existingBooks.map((b) => [normalizeBookKey(b.title, b.authors), b.id])
    );
    const existingPageIds = new Set(existingPages.map((p) => p.id));
    const existingSessionIds = new Set(existingSessions.map((s) => s.id));

    const newBooks: Book[] = [];
    const newPages: JournalPage[] = [];
    const newSessions: ReadingSession[] = [];
    const bookIdMap = new Map<string, string>();

    for (const b of payload.books) {
      if (existingBookIds.has(b.id)) {
        bookIdMap.set(b.id, b.id);
        continue;
      }
      const key = normalizeBookKey(b.title, b.authors);
      const matchedId = bookByKey.get(key);
      if (matchedId) {
        bookIdMap.set(b.id, matchedId);
        continue;
      }
      const restored = buildBookRecord(
        {
          ...b,
          id: b.id,
          isPersonalJournal: false,
          // JSON backups do not embed binary EPUB/PDF files, so clear dangling binary refs on newly restored books
          ebookFormat: undefined,
          ebookFileName: undefined,
          ebookSizeBytes: undefined,
          ebookBookmark: undefined,
          ebookSourceLabel: undefined,
          createdAt: b.createdAt || now,
          updatedAt: b.updatedAt || now
        },
        now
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
      newPages.push({
        ...p,
        bookId: mappedBookId,
        createdAt: p.createdAt || now,
        updatedAt: p.updatedAt || now
      });
      existingPageIds.add(p.id);
    }

    for (const s of payload.readingSessions) {
      if (existingSessionIds.has(s.id)) continue;
      const mappedBookId =
        bookIdMap.get(s.bookId) ||
        (existingBookIds.has(s.bookId) ? s.bookId : null);
      if (!mappedBookId) continue;
      newSessions.push({
        id: s.id,
        bookId: mappedBookId,
        sessionDate: s.sessionDate.slice(0, 10),
        pagesDelta: s.pagesDelta || 0,
        percentDelta: s.percentDelta || 0,
        durationSeconds: s.durationSeconds || 0,
        note: s.note,
        createdAt: s.createdAt || now
      });
      existingSessionIds.add(s.id);
    }

    return { newBooks, newPages, newSessions };
  };

  const supabase = getSupabaseAdmin();
  if (supabase) {
    const snapshot = await getLibrarySnapshot();
    const { newBooks, newPages, newSessions } = planRestore(
      snapshot.books,
      snapshot.journalPages,
      snapshot.readingSessions
    );
    if (newBooks.length > 0) {
      const { error } = await supabase
        .from("books")
        .upsert(newBooks.map(mapBookToRow));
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
        ...(payload.settings.opdsUrl !== undefined
          ? { opdsUrl: payload.settings.opdsUrl.trim() || undefined }
          : {})
      });
    }
    return {
      restoredBooks: newBooks.length,
      restoredPages: newPages.length,
      restoredSessions: newSessions.length
    };
  }

  return withLocalStoreLock(async () => {
    const store = await readLocalStore();
    const { newBooks, newPages, newSessions } = planRestore(
      store.books,
      store.journalPages,
      store.readingSessions
    );
    let dirty = false;
    if (newBooks.length > 0) {
      store.books.push(...newBooks);
      dirty = true;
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
    if (payload.settings) {
      store.settings = {
        ...store.settings,
        yearlyGoal: payload.settings.yearlyGoal,
        birthdayLetterSeen: payload.settings.birthdayLetterSeen,
        theme: payload.settings.theme,
        ...(payload.settings.opdsUrl !== undefined
          ? { opdsUrl: payload.settings.opdsUrl.trim() || undefined }
          : {}),
        updatedAt: now
      };
      dirty = true;
    }
    if (dirty) {
      await writeLocalStore(store);
    }
    return {
      restoredBooks: newBooks.length,
      restoredPages: newPages.length,
      restoredSessions: newSessions.length
    };
  });
}
