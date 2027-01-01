import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ensureOwnerUser, getOwnerUserId } from "@/lib/auth-db";
import { normalizeShelfStyle } from "@/lib/shelf-styles";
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

export function getLibraryDbPath(): string {
  return getDbPath();
}

function getJsonPath(): string {
  return path.join(getDataDir(), "library.json");
}

function getJsonBakPath(): string {
  return path.join(getDataDir(), "library.json.bak");
}

function initAuthSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      username TEXT UNIQUE,
      display_name TEXT,
      password_hash TEXT,
      is_owner INTEGER NOT NULL DEFAULT 0,
      email_verified_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_accounts (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      provider_account_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider_email TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(provider, provider_account_id)
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      user_agent TEXT,
      remember_me INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user_id ON oauth_accounts(user_id);
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_id ON auth_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_user_id ON email_verification_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id ON password_reset_tokens(user_id);
  `);
}

function createMultiTenantDomainTablesSql(suffix = ""): string {
  return `
    CREATE TABLE IF NOT EXISTS books${suffix} (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
      source_pdf_file_name TEXT,
      source_pdf_size_bytes INTEGER,
      source_pdf_bookmark TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collections${suffix} (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT,
      description TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS journal_pages${suffix} (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      book_id TEXT NOT NULL REFERENCES books${suffix}(id) ON DELETE CASCADE,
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

    CREATE TABLE IF NOT EXISTS reading_sessions${suffix} (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      book_id TEXT NOT NULL REFERENCES books${suffix}(id) ON DELETE CASCADE,
      session_date TEXT NOT NULL,
      pages_delta INTEGER NOT NULL,
      percent_delta REAL NOT NULL,
      duration_seconds INTEGER,
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reader_annotations${suffix} (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      book_id TEXT NOT NULL REFERENCES books${suffix}(id) ON DELETE CASCADE,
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

    CREATE TABLE IF NOT EXISTS settings${suffix} (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      settings_id TEXT NOT NULL,
      yearly_goal INTEGER NOT NULL,
      birthday_letter_seen INTEGER NOT NULL DEFAULT 0,
      birthday_book_seeded INTEGER NOT NULL DEFAULT 0,
      theme TEXT NOT NULL,
      shelf_style TEXT NOT NULL DEFAULT 'carousel',
      opds_url TEXT,
      updated_at TEXT NOT NULL
    );
  `;
}

function createDomainIndexes(db: DatabaseSync): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_books_user_id ON books(user_id);
    CREATE INDEX IF NOT EXISTS idx_collections_user_id ON collections(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_collections_user_name ON collections(user_id, LOWER(TRIM(name)));
    CREATE INDEX IF NOT EXISTS idx_journal_pages_user_id ON journal_pages(user_id);
    CREATE INDEX IF NOT EXISTS idx_reading_sessions_user_id ON reading_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_reader_annotations_user_id ON reader_annotations(user_id);
    CREATE INDEX IF NOT EXISTS idx_journal_pages_book_id ON journal_pages(book_id);
    CREATE INDEX IF NOT EXISTS idx_reading_sessions_book_id ON reading_sessions(book_id);
    CREATE INDEX IF NOT EXISTS idx_reader_annotations_book_id ON reader_annotations(book_id);
  `);
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
  }>;
  return cols.some((c) => c.name === column);
}

function tableExists(db: DatabaseSync, table: string): boolean {
  const row = db
    .prepare(
      "SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1"
    )
    .get(table) as { ok: number } | undefined;
  return Boolean(row?.ok);
}

/**
 * Migrates a legacy single-tenant SQLite database (where domain tables lack `user_id`
 * and `settings` is keyed by `id = 1`) into the multi-tenant schema, assigning all
 * pre-existing rows to the seeded owner user in a single transaction.
 */
function migrateLegacySingleTenantIfNeeded(db: DatabaseSync): void {
  const booksExists = tableExists(db, "books");
  if (!booksExists) return;

  const booksHasUserId = hasColumn(db, "books", "user_id");
  const settingsHasUserId = tableExists(db, "settings")
    ? hasColumn(db, "settings", "user_id")
    : false;
  if (booksHasUserId && settingsHasUserId) return;

  db.exec("PRAGMA foreign_keys = OFF;");
  db.exec("BEGIN IMMEDIATE;");
  try {
    const owner = ensureOwnerUser(db);
    db.exec(createMultiTenantDomainTablesSql("_v2"));

    db.prepare(
      `INSERT INTO books_v2 (
        id, user_id, title, subtitle, authors, synopsis, published_year, page_count, isbn,
        language, categories, genre, collection_ids, cover_url, spine_color,
        spine_text_color, status, format, is_favorite, is_personal_journal,
        is_birthday_edition, birthday_story_meta, progress_mode, current_page,
        percent_complete, rating, started_at, finished_at, source, ebook_format,
        ebook_file_name, ebook_size_bytes, ebook_bookmark, ebook_source_label,
        created_at, updated_at
      )
      SELECT
        id, ?, title, subtitle, authors, synopsis, published_year, page_count, isbn,
        language, categories, genre, collection_ids, cover_url, spine_color,
        spine_text_color, status, format, is_favorite, is_personal_journal,
        is_birthday_edition, birthday_story_meta, progress_mode, current_page,
        percent_complete, rating, started_at, finished_at, source, ebook_format,
        ebook_file_name, ebook_size_bytes, ebook_bookmark, ebook_source_label,
        created_at, updated_at
      FROM books`
    ).run(owner.id);

    if (tableExists(db, "collections")) {
      db.prepare(
        `INSERT INTO collections_v2 (id, user_id, name, color, description, created_at, updated_at)
         SELECT id, ?, name, color, description, created_at, updated_at FROM collections`
      ).run(owner.id);
    }

    if (tableExists(db, "journal_pages")) {
      db.prepare(
        `INSERT INTO journal_pages_v2 (
          id, user_id, book_id, page_number, entry_date, title, paper_style, body_text,
          ink_strokes, spatial_notes, quotes, mood, created_at, updated_at
        )
        SELECT
          id, ?, book_id, page_number, entry_date, title, paper_style, body_text,
          ink_strokes, spatial_notes, quotes, mood, created_at, updated_at
        FROM journal_pages`
      ).run(owner.id);
    }

    if (tableExists(db, "reading_sessions")) {
      db.prepare(
        `INSERT INTO reading_sessions_v2 (
          id, user_id, book_id, session_date, pages_delta, percent_delta,
          duration_seconds, note, created_at
        )
        SELECT
          id, ?, book_id, session_date, pages_delta, percent_delta,
          duration_seconds, note, created_at
        FROM reading_sessions`
      ).run(owner.id);
    }

    if (tableExists(db, "reader_annotations")) {
      db.prepare(
        `INSERT INTO reader_annotations_v2 (
          id, user_id, book_id, format, color, style, text, note, notes,
          location, cfi_range, page_number, rects, created_at, updated_at
        )
        SELECT
          id, ?, book_id, format, color, style, text, note, notes,
          location, cfi_range, page_number, rects, created_at, updated_at
        FROM reader_annotations`
      ).run(owner.id);
    }

    if (tableExists(db, "settings")) {
      db.prepare(
        `INSERT INTO settings_v2 (
          user_id, settings_id, yearly_goal, birthday_letter_seen,
          birthday_book_seeded, theme, opds_url, updated_at
        )
        SELECT
          ?, settings_id, yearly_goal, birthday_letter_seen,
          birthday_book_seeded, theme, opds_url, updated_at
        FROM settings
        LIMIT 1`
      ).run(owner.id);
    }

    db.exec(`
      DROP TABLE IF EXISTS reader_annotations;
      DROP TABLE IF EXISTS reading_sessions;
      DROP TABLE IF EXISTS journal_pages;
      DROP TABLE IF EXISTS collections;
      DROP TABLE IF EXISTS books;
      DROP TABLE IF EXISTS settings;

      ALTER TABLE books_v2 RENAME TO books;
      ALTER TABLE collections_v2 RENAME TO collections;
      ALTER TABLE journal_pages_v2 RENAME TO journal_pages;
      ALTER TABLE reading_sessions_v2 RENAME TO reading_sessions;
      ALTER TABLE reader_annotations_v2 RENAME TO reader_annotations;
      ALTER TABLE settings_v2 RENAME TO settings;
    `);

    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}

export function ensureCatalogIndexSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS catalog_source_health (
      source_id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      last_checked_at TEXT NOT NULL,
      last_success_at TEXT,
      last_error TEXT,
      item_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      substituted_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS catalog_index (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL,
      title TEXT NOT NULL,
      normalized_title TEXT NOT NULL,
      authors_json TEXT NOT NULL,
      isbn TEXT,
      format TEXT NOT NULL,
      download_url TEXT NOT NULL,
      cover_url TEXT,
      synopsis TEXT,
      language TEXT,
      published_year INTEGER,
      rights_evidence TEXT,
      ocr_quality TEXT,
      source_substituted_from TEXT,
      harvested_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_catalog_index_norm_title
      ON catalog_index(normalized_title);
    CREATE INDEX IF NOT EXISTS idx_catalog_index_source
      ON catalog_index(source_id);
  `);

  const hadIsbn = hasColumn(db, "catalog_index", "isbn");
  if (!hadIsbn) {
    db.exec("ALTER TABLE catalog_index ADD COLUMN isbn TEXT;");
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_catalog_index_isbn
      ON catalog_index(isbn);
  `);

  const hadFts = tableExists(db, "catalog_index_fts");
  if (!hadFts || !hadIsbn) {
    db.exec(`
      DROP TRIGGER IF EXISTS catalog_index_ai;
      DROP TRIGGER IF EXISTS catalog_index_ad;
      DROP TRIGGER IF EXISTS catalog_index_au;
      DROP TABLE IF EXISTS catalog_index_fts;

      CREATE VIRTUAL TABLE catalog_index_fts USING fts5(
        title,
        authors_json,
        isbn,
        content='catalog_index',
        content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2',
        prefix='2 3'
      );

      CREATE TRIGGER catalog_index_ai AFTER INSERT ON catalog_index BEGIN
        INSERT INTO catalog_index_fts(rowid, title, authors_json, isbn)
        VALUES (new.rowid, new.title, new.authors_json, COALESCE(new.isbn, ''));
      END;

      CREATE TRIGGER catalog_index_ad AFTER DELETE ON catalog_index BEGIN
        INSERT INTO catalog_index_fts(catalog_index_fts, rowid, title, authors_json, isbn)
        VALUES ('delete', old.rowid, old.title, old.authors_json, COALESCE(old.isbn, ''));
      END;

      CREATE TRIGGER catalog_index_au AFTER UPDATE ON catalog_index BEGIN
        INSERT INTO catalog_index_fts(catalog_index_fts, rowid, title, authors_json, isbn)
        VALUES ('delete', old.rowid, old.title, old.authors_json, COALESCE(old.isbn, ''));
        INSERT INTO catalog_index_fts(rowid, title, authors_json, isbn)
        VALUES (new.rowid, new.title, new.authors_json, COALESCE(new.isbn, ''));
      END;

      INSERT INTO catalog_index_fts(catalog_index_fts) VALUES('rebuild');
    `);
  }
}

function applyIncrementalSchemaMigrations(db: DatabaseSync): void {
  if (!hasColumn(db, "books", "source_pdf_file_name")) {
    db.exec("ALTER TABLE books ADD COLUMN source_pdf_file_name TEXT;");
  }
  if (!hasColumn(db, "books", "source_pdf_size_bytes")) {
    db.exec("ALTER TABLE books ADD COLUMN source_pdf_size_bytes INTEGER;");
  }
  if (!hasColumn(db, "books", "source_pdf_bookmark")) {
    db.exec("ALTER TABLE books ADD COLUMN source_pdf_bookmark TEXT;");
  }
  if (tableExists(db, "auth_sessions") && !hasColumn(db, "auth_sessions", "remember_me")) {
    db.exec("ALTER TABLE auth_sessions ADD COLUMN remember_me INTEGER NOT NULL DEFAULT 1;");
  }
  if (tableExists(db, "settings") && !hasColumn(db, "settings", "shelf_style")) {
    db.exec("ALTER TABLE settings ADD COLUMN shelf_style TEXT NOT NULL DEFAULT 'carousel';");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS ebook_conversion_jobs (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      remote_job_id TEXT,
      mode TEXT NOT NULL DEFAULT 'auto',
      status TEXT NOT NULL,
      phase TEXT,
      progress_current INTEGER NOT NULL DEFAULT 0,
      progress_total INTEGER NOT NULL DEFAULT 0,
      detected_type TEXT,
      message TEXT NOT NULL,
      error_code TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_conversion_jobs_book
      ON ebook_conversion_jobs(book_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_conversion_jobs_user_status
      ON ebook_conversion_jobs(user_id, status, updated_at);
  `);

  ensureCatalogIndexSchema(db);
}

function initSchema(db: DatabaseSync): void {
  initAuthSchema(db);
  migrateLegacySingleTenantIfNeeded(db);
  db.exec(createMultiTenantDomainTablesSql(""));
  applyIncrementalSchemaMigrations(db);
  createDomainIndexes(db);
  ensureOwnerUser(db);
}

export function writeStoreToSqlite(
  db: DatabaseSync,
  data: LocalStoreData,
  userId?: string
): void {
  const targetUserId = userId ?? getOwnerUserId(db);
  db.exec("BEGIN IMMEDIATE;");
  try {
    db.prepare("DELETE FROM reader_annotations WHERE user_id = ?").run(targetUserId);
    db.prepare("DELETE FROM reading_sessions WHERE user_id = ?").run(targetUserId);
    db.prepare("DELETE FROM journal_pages WHERE user_id = ?").run(targetUserId);
    db.prepare("DELETE FROM collections WHERE user_id = ?").run(targetUserId);
    db.prepare("DELETE FROM books WHERE user_id = ?").run(targetUserId);
    db.prepare("DELETE FROM settings WHERE user_id = ?").run(targetUserId);
    insertStoreData(db, data, targetUserId);
    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }
}

export function readStoreFromSqlite(
  db: DatabaseSync,
  userId?: string
): LocalStoreData {
  const targetUserId = userId ?? getOwnerUserId(db);
  const bookRows = db
    .prepare("SELECT * FROM books WHERE user_id = ? ORDER BY rowid ASC")
    .all(targetUserId) as Record<string, unknown>[];
  const books: Book[] = bookRows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    subtitle: r.subtitle != null ? String(r.subtitle) : undefined,
    authors: JSON.parse(String(r.authors || "[]")) as string[],
    synopsis: String(r.synopsis ?? ""),
    publishedYear: r.published_year != null ? Number(r.published_year) : undefined,
    pageCount: r.page_count != null ? Number(r.page_count) : undefined,
    isbn: r.isbn != null ? String(r.isbn) : undefined,
    language: r.language != null ? String(r.language) : undefined,
    categories: JSON.parse(String(r.categories || "[]")) as string[],
    genre: r.genre != null ? (String(r.genre) as Book["genre"]) : undefined,
    collectionIds:
      r.collection_ids != null
        ? (JSON.parse(String(r.collection_ids)) as string[])
        : undefined,
    coverUrl: r.cover_url != null ? String(r.cover_url) : undefined,
    spineColor: String(r.spine_color),
    spineTextColor: String(r.spine_text_color),
    status: String(r.status) as Book["status"],
    format: String(r.format) as Book["format"],
    isFavorite: Boolean(r.is_favorite),
    isPersonalJournal: Boolean(r.is_personal_journal),
    isBirthdayEdition: Boolean(r.is_birthday_edition),
    birthdayStoryMeta:
      r.birthday_story_meta != null
        ? (JSON.parse(String(r.birthday_story_meta)) as Book["birthdayStoryMeta"])
        : undefined,
    progressMode: String(r.progress_mode) as Book["progressMode"],
    currentPage: Number(r.current_page ?? 0),
    percentComplete: Number(r.percent_complete ?? 0),
    rating: r.rating != null ? Number(r.rating) : undefined,
    startedAt: r.started_at != null ? String(r.started_at) : undefined,
    finishedAt: r.finished_at != null ? String(r.finished_at) : undefined,
    source: String(r.source) as Book["source"],
    ebookFormat:
      r.ebook_format != null
        ? (String(r.ebook_format) as Book["ebookFormat"])
        : undefined,
    ebookFileName: r.ebook_file_name != null ? String(r.ebook_file_name) : undefined,
    ebookSizeBytes:
      r.ebook_size_bytes != null ? Number(r.ebook_size_bytes) : undefined,
    ebookBookmark: r.ebook_bookmark != null ? String(r.ebook_bookmark) : undefined,
    ebookSourceLabel:
      r.ebook_source_label != null ? String(r.ebook_source_label) : undefined,
    sourcePdfFileName:
      r.source_pdf_file_name != null ? String(r.source_pdf_file_name) : undefined,
    sourcePdfSizeBytes:
      r.source_pdf_size_bytes != null
        ? Number(r.source_pdf_size_bytes)
        : undefined,
    sourcePdfBookmark:
      r.source_pdf_bookmark != null ? String(r.source_pdf_bookmark) : undefined,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  }));

  const colRows = db
    .prepare("SELECT * FROM collections WHERE user_id = ? ORDER BY rowid ASC")
    .all(targetUserId) as Record<string, unknown>[];
  const collections: Collection[] = colRows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    color: r.color != null ? String(r.color) : undefined,
    description: r.description != null ? String(r.description) : undefined,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  }));

  const jpRows = db
    .prepare("SELECT * FROM journal_pages WHERE user_id = ? ORDER BY rowid ASC")
    .all(targetUserId) as Record<string, unknown>[];
  const journalPages: JournalPage[] = jpRows.map((r) => ({
    id: String(r.id),
    bookId: String(r.book_id),
    pageNumber: Number(r.page_number),
    entryDate: String(r.entry_date),
    title: String(r.title),
    paperStyle: String(r.paper_style) as JournalPage["paperStyle"],
    bodyText: String(r.body_text ?? ""),
    inkStrokes: JSON.parse(String(r.ink_strokes || "[]")) as JournalPage["inkStrokes"],
    spatialNotes: JSON.parse(
      String(r.spatial_notes || "[]")
    ) as JournalPage["spatialNotes"],
    quotes: JSON.parse(String(r.quotes || "[]")) as JournalPage["quotes"],
    mood: r.mood != null ? String(r.mood) : undefined,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  }));

  const rsRows = db
    .prepare("SELECT * FROM reading_sessions WHERE user_id = ? ORDER BY rowid ASC")
    .all(targetUserId) as Record<string, unknown>[];
  const readingSessions: ReadingSession[] = rsRows.map((r) => ({
    id: String(r.id),
    bookId: String(r.book_id),
    sessionDate: String(r.session_date),
    pagesDelta: Number(r.pages_delta),
    percentDelta: Number(r.percent_delta),
    durationSeconds:
      r.duration_seconds != null ? Number(r.duration_seconds) : undefined,
    note: r.note != null ? String(r.note) : undefined,
    createdAt: String(r.created_at)
  }));

  const raRows = db
    .prepare("SELECT * FROM reader_annotations WHERE user_id = ? ORDER BY rowid ASC")
    .all(targetUserId) as Record<string, unknown>[];
  const readerAnnotations: ReaderAnnotation[] = raRows.map((r) => ({
    id: String(r.id),
    bookId: String(r.book_id),
    format: String(r.format) as ReaderAnnotation["format"],
    color: String(r.color) as ReaderAnnotation["color"],
    style:
      r.style != null ? (String(r.style) as ReaderAnnotation["style"]) : undefined,
    text: String(r.text ?? ""),
    note: r.note != null ? String(r.note) : undefined,
    notes:
      r.notes != null
        ? (JSON.parse(String(r.notes)) as ReaderAnnotation["notes"])
        : undefined,
    location: r.location != null ? String(r.location) : undefined,
    cfiRange: r.cfi_range != null ? String(r.cfi_range) : undefined,
    pageNumber: r.page_number != null ? Number(r.page_number) : undefined,
    rects:
      r.rects != null
        ? (JSON.parse(String(r.rects)) as ReaderAnnotation["rects"])
        : undefined,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at)
  }));

  const sRow = db
    .prepare("SELECT * FROM settings WHERE user_id = ?")
    .get(targetUserId) as Record<string, unknown> | undefined;
  const settings: LibrarySettings = sRow
    ? {
        id: String(sRow.settings_id),
        yearlyGoal: Number(sRow.yearly_goal),
        birthdayLetterSeen: Boolean(sRow.birthday_letter_seen),
        birthdayBookSeeded: Boolean(sRow.birthday_book_seeded),
        theme: String(sRow.theme) as LibrarySettings["theme"],
        shelfStyle: normalizeShelfStyle(sRow.shelf_style),
        opdsUrl: sRow.opds_url != null ? String(sRow.opds_url) : undefined,
        updatedAt: String(sRow.updated_at)
      }
    : {
        id: "default",
        yearlyGoal: 24,
        birthdayLetterSeen: false,
        birthdayBookSeeded: false,
        theme: "paper",
        shelfStyle: "carousel",
        updatedAt: new Date().toISOString()
      };

  return {
    books,
    collections,
    journalPages,
    readingSessions,
    readerAnnotations,
    settings
  };
}

export function readUserOpdsUrlFromSqlite(
  db: DatabaseSync,
  userId?: string
): string | undefined {
  const targetUserId = userId ?? getOwnerUserId(db);
  const row = db
    .prepare("SELECT opds_url FROM settings WHERE user_id = ? LIMIT 1")
    .get(targetUserId) as { opds_url?: unknown } | undefined;
  const raw = row?.opds_url != null ? String(row.opds_url).trim() : "";
  return raw || undefined;
}

export function getTakenIdsForOtherUsers(
  db: DatabaseSync,
  userId: string
): {
  bookIds: Set<string>;
  collectionIds: Set<string>;
  pageIds: Set<string>;
  sessionIds: Set<string>;
  annotationIds: Set<string>;
} {
  const selectIds = (table: string): Set<string> => {
    const rows = db
      .prepare(`SELECT id FROM ${table} WHERE user_id != ?`)
      .all(userId) as Array<{ id: string }>;
    return new Set(rows.map((r) => r.id));
  };
  return {
    bookIds: selectIds("books"),
    collectionIds: selectIds("collections"),
    pageIds: selectIds("journal_pages"),
    sessionIds: selectIds("reading_sessions"),
    annotationIds: selectIds("reader_annotations")
  };
}

export function openLibraryDb(customDbPath?: string): DatabaseSync {
  const dbPath = customDbPath?.trim() || getDbPath();
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA busy_timeout = 5000;");
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA foreign_keys = ON;");
  initSchema(db);
  return db;
}

function insertStoreData(
  db: DatabaseSync,
  data: LocalStoreData,
  userId: string
): void {
  const insertBook = db.prepare(`
    INSERT INTO books (
      id, user_id, title, subtitle, authors, synopsis, published_year, page_count, isbn,
      language, categories, genre, collection_ids, cover_url, spine_color,
      spine_text_color, status, format, is_favorite, is_personal_journal,
      is_birthday_edition, birthday_story_meta, progress_mode, current_page,
      percent_complete, rating, started_at, finished_at, source, ebook_format,
      ebook_file_name, ebook_size_bytes, ebook_bookmark, ebook_source_label,
      source_pdf_file_name, source_pdf_size_bytes, source_pdf_bookmark,
      created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )
  `);

  for (const book of data.books) {
    insertBook.run(
      book.id,
      userId,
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
      book.spineColor ?? "#3E4A3F",
      book.spineTextColor ?? "#F4F1EA",
      book.status ?? "want_to_read",
      book.format ?? "physical",
      book.isFavorite ? 1 : 0,
      book.isPersonalJournal ? 1 : 0,
      book.isBirthdayEdition ? 1 : 0,
      book.birthdayStoryMeta ? JSON.stringify(book.birthdayStoryMeta) : null,
      book.progressMode ?? "pages",
      book.currentPage ?? 0,
      book.percentComplete ?? 0,
      book.rating ?? null,
      book.startedAt ?? null,
      book.finishedAt ?? null,
      book.source ?? "manual",
      book.ebookFormat ?? null,
      book.ebookFileName ?? null,
      book.ebookSizeBytes ?? null,
      book.ebookBookmark ?? null,
      book.ebookSourceLabel ?? null,
      book.sourcePdfFileName ?? null,
      book.sourcePdfSizeBytes ?? null,
      book.sourcePdfBookmark ?? null,
      book.createdAt,
      book.updatedAt
    );
  }

  const insertCollection = db.prepare(`
    INSERT INTO collections (id, user_id, name, color, description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const col of data.collections ?? []) {
    insertCollection.run(
      col.id,
      userId,
      col.name,
      col.color ?? null,
      col.description ?? null,
      col.createdAt,
      col.updatedAt
    );
  }

  const insertJournalPage = db.prepare(`
    INSERT INTO journal_pages (
      id, user_id, book_id, page_number, entry_date, title, paper_style, body_text,
      ink_strokes, spatial_notes, quotes, mood, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const page of data.journalPages ?? []) {
    insertJournalPage.run(
      page.id,
      userId,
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
      id, user_id, book_id, session_date, pages_delta, percent_delta, duration_seconds, note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const session of data.readingSessions ?? []) {
    insertSession.run(
      session.id,
      userId,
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
      id, user_id, book_id, format, color, style, text, note, notes, location,
      cfi_range, page_number, rects, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const ann of data.readerAnnotations ?? []) {
    insertAnnotation.run(
      ann.id,
      userId,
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
      user_id, settings_id, yearly_goal, birthday_letter_seen, birthday_book_seeded,
      theme, shelf_style, opds_url, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const s = data.settings;
  insertSettings.run(
    userId,
    s.id,
    s.yearlyGoal,
    s.birthdayLetterSeen ? 1 : 0,
    s.birthdayBookSeeded ? 1 : 0,
    s.theme,
    normalizeShelfStyle(s.shelfStyle),
    s.opdsUrl ?? null,
    s.updatedAt
  );
}

export function ensureMigratedFromJsonOrSeed(
  seedFn: () => LocalStoreData,
  existingDb?: DatabaseSync,
  userId?: string
): DatabaseSync {
  const db = existingDb ?? openLibraryDb();
  const ownerId = getOwnerUserId(db);
  const targetUserId = userId ?? ownerId;

  const row = db
    .prepare("SELECT COUNT(*) AS count FROM settings WHERE user_id = ?")
    .get(targetUserId) as { count: number } | undefined;

  if ((row?.count ?? 0) > 0) {
    return db;
  }

  // Only migrate .data/library.json or run owner starter seed for the owner account
  if (targetUserId !== ownerId) {
    return db;
  }

  const jsonPath = getJsonPath();
  const hasJson = fs.existsSync(jsonPath);
  const data: LocalStoreData = hasJson
    ? (JSON.parse(fs.readFileSync(jsonPath, "utf8")) as LocalStoreData)
    : seedFn();

  db.exec("BEGIN IMMEDIATE");
  try {
    insertStoreData(db, data, ownerId);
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
