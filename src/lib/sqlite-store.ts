import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  Book,
  Collection,
  JournalPage,
  LibrarySettings,
  ReaderAnnotation,
  ReadingSession
} from "@/types/library";

export interface LocalStoreData {
  books: Book[];
  collections?: Collection[];
  journalPages: JournalPage[];
  readingSessions: ReadingSession[];
  readerAnnotations?: ReaderAnnotation[];
  settings: LibrarySettings;
}

function getDataDir(): string {
  return path.join(process.cwd(), ".data");
}

function getDbPath(): string {
  return path.join(getDataDir(), "library.db");
}

function getJsonPath(): string {
  return path.join(getDataDir(), "library.json");
}

function getJsonBakPath(): string {
  return path.join(getDataDir(), "library.json.bak");
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      subtitle TEXT,
      authors TEXT NOT NULL,
      synopsis TEXT NOT NULL,
      published_year INTEGER,
      page_count INTEGER,
      isbn TEXT,
      language TEXT,
      categories TEXT NOT NULL,
      genre TEXT,
      collection_ids TEXT,
      cover_url TEXT,
      spine_color TEXT NOT NULL,
      spine_text_color TEXT NOT NULL,
      status TEXT NOT NULL,
      format TEXT NOT NULL,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      is_personal_journal INTEGER NOT NULL DEFAULT 0,
      is_birthday_edition INTEGER NOT NULL DEFAULT 0,
      birthday_story_meta TEXT,
      progress_mode TEXT NOT NULL,
      current_page INTEGER NOT NULL DEFAULT 0,
      percent_complete REAL NOT NULL DEFAULT 0,
      rating REAL,
      started_at TEXT,
      finished_at TEXT,
      source TEXT NOT NULL,
      ebook_format TEXT,
      ebook_file_name TEXT,
      ebook_size_bytes INTEGER,
      ebook_bookmark TEXT,
      ebook_source_label TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT,
      description TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS journal_pages (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      page_number INTEGER NOT NULL,
      entry_date TEXT NOT NULL,
      title TEXT NOT NULL,
      paper_style TEXT NOT NULL,
      body_text TEXT NOT NULL,
      ink_strokes TEXT NOT NULL,
      spatial_notes TEXT NOT NULL,
      quotes TEXT NOT NULL,
      mood TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reading_sessions (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      session_date TEXT NOT NULL,
      pages_delta INTEGER NOT NULL,
      percent_delta REAL NOT NULL,
      duration_seconds INTEGER,
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reader_annotations (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      format TEXT NOT NULL,
      color TEXT NOT NULL,
      style TEXT,
      text TEXT NOT NULL,
      note TEXT,
      notes TEXT,
      location TEXT,
      cfi_range TEXT,
      page_number INTEGER,
      rects TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      settings_id TEXT NOT NULL,
      yearly_goal INTEGER NOT NULL,
      birthday_letter_seen INTEGER NOT NULL DEFAULT 0,
      birthday_book_seeded INTEGER NOT NULL DEFAULT 0,
      theme TEXT NOT NULL,
      opds_url TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_journal_pages_book_id ON journal_pages(book_id);
    CREATE INDEX IF NOT EXISTS idx_reading_sessions_book_id ON reading_sessions(book_id);
    CREATE INDEX IF NOT EXISTS idx_reader_annotations_book_id ON reader_annotations(book_id);
  `);
}

export function openLibraryDb(): DatabaseSync {
  fs.mkdirSync(getDataDir(), { recursive: true });
  const db = new DatabaseSync(getDbPath());
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  initSchema(db);
  return db;
}

function insertStoreData(db: DatabaseSync, data: LocalStoreData): void {
  const insertBook = db.prepare(`
    INSERT INTO books (
      id, title, subtitle, authors, synopsis, published_year, page_count, isbn,
      language, categories, genre, collection_ids, cover_url, spine_color,
      spine_text_color, status, format, is_favorite, is_personal_journal,
      is_birthday_edition, birthday_story_meta, progress_mode, current_page,
      percent_complete, rating, started_at, finished_at, source, ebook_format,
      ebook_file_name, ebook_size_bytes, ebook_bookmark, ebook_source_label,
      created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )
  `);

  for (const book of data.books) {
    insertBook.run(
      book.id,
      book.title,
      book.subtitle ?? null,
      JSON.stringify(book.authors ?? []),
      book.synopsis ?? "",
      book.publishedYear ?? null,
      book.pageCount ?? null,
      book.isbn ?? null,
      book.language ?? null,
      JSON.stringify(book.categories ?? []),
      book.genre ?? null,
      book.collectionIds ? JSON.stringify(book.collectionIds) : null,
      book.coverUrl ?? null,
      book.spineColor,
      book.spineTextColor,
      book.status,
      book.format,
      book.isFavorite ? 1 : 0,
      book.isPersonalJournal ? 1 : 0,
      book.isBirthdayEdition ? 1 : 0,
      book.birthdayStoryMeta ? JSON.stringify(book.birthdayStoryMeta) : null,
      book.progressMode,
      book.currentPage ?? 0,
      book.percentComplete ?? 0,
      book.rating ?? null,
      book.startedAt ?? null,
      book.finishedAt ?? null,
      book.source,
      book.ebookFormat ?? null,
      book.ebookFileName ?? null,
      book.ebookSizeBytes ?? null,
      book.ebookBookmark ?? null,
      book.ebookSourceLabel ?? null,
      book.createdAt,
      book.updatedAt
    );
  }

  const insertCollection = db.prepare(`
    INSERT INTO collections (id, name, color, description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  for (const col of data.collections ?? []) {
    insertCollection.run(
      col.id,
      col.name,
      col.color ?? null,
      col.description ?? null,
      col.createdAt,
      col.updatedAt
    );
  }

  const insertJournalPage = db.prepare(`
    INSERT INTO journal_pages (
      id, book_id, page_number, entry_date, title, paper_style, body_text,
      ink_strokes, spatial_notes, quotes, mood, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const page of data.journalPages ?? []) {
    insertJournalPage.run(
      page.id,
      page.bookId,
      page.pageNumber,
      page.entryDate,
      page.title,
      page.paperStyle,
      page.bodyText ?? "",
      JSON.stringify(page.inkStrokes ?? []),
      JSON.stringify(page.spatialNotes ?? []),
      JSON.stringify(page.quotes ?? []),
      page.mood ?? null,
      page.createdAt,
      page.updatedAt
    );
  }

  const insertSession = db.prepare(`
    INSERT INTO reading_sessions (
      id, book_id, session_date, pages_delta, percent_delta, duration_seconds, note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const session of data.readingSessions ?? []) {
    insertSession.run(
      session.id,
      session.bookId,
      session.sessionDate,
      session.pagesDelta,
      session.percentDelta,
      session.durationSeconds ?? null,
      session.note ?? null,
      session.createdAt
    );
  }

  const insertAnnotation = db.prepare(`
    INSERT INTO reader_annotations (
      id, book_id, format, color, style, text, note, notes, location,
      cfi_range, page_number, rects, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const ann of data.readerAnnotations ?? []) {
    insertAnnotation.run(
      ann.id,
      ann.bookId,
      ann.format,
      ann.color,
      ann.style ?? null,
      ann.text,
      ann.note ?? null,
      ann.notes ? JSON.stringify(ann.notes) : null,
      ann.location ?? null,
      ann.cfiRange ?? null,
      ann.pageNumber ?? null,
      ann.rects ? JSON.stringify(ann.rects) : null,
      ann.createdAt,
      ann.updatedAt
    );
  }

  const insertSettings = db.prepare(`
    INSERT INTO settings (
      id, settings_id, yearly_goal, birthday_letter_seen, birthday_book_seeded,
      theme, opds_url, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
  `);

  const s = data.settings;
  insertSettings.run(
    s.id,
    s.yearlyGoal,
    s.birthdayLetterSeen ? 1 : 0,
    s.birthdayBookSeeded ? 1 : 0,
    s.theme,
    s.opdsUrl ?? null,
    s.updatedAt
  );
}

export function ensureMigratedFromJsonOrSeed(
  seedFn: () => LocalStoreData,
  existingDb?: DatabaseSync
): DatabaseSync {
  const db = existingDb ?? openLibraryDb();

  const row = db
    .prepare("SELECT COUNT(*) AS count FROM settings WHERE id = 1")
    .get() as { count: number } | undefined;

  if ((row?.count ?? 0) > 0) {
    return db;
  }

  const jsonPath = getJsonPath();
  const hasJson = fs.existsSync(jsonPath);
  const data: LocalStoreData = hasJson
    ? (JSON.parse(fs.readFileSync(jsonPath, "utf8")) as LocalStoreData)
    : seedFn();

  db.exec("BEGIN IMMEDIATE");
  try {
    insertStoreData(db, data);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  if (hasJson) {
    fs.renameSync(jsonPath, getJsonBakPath());
  }

  return db;
}
