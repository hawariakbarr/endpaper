import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createAuthSession,
  createEmailVerificationToken,
  createPasswordResetToken,
  createUser,
  consumeEmailVerificationToken,
  consumePasswordResetToken,
  deleteAllAuthSessionsForUser,
  deleteAuthSessionByToken,
  findAuthSessionByToken,
  findOAuthAccount,
  findUserByEmail,
  findUserByIdentifier,
  linkOAuthAccount,
  verifyPassword
} from "@/lib/auth-db";
import { openLibraryDb } from "@/lib/sqlite-store";
import {
  DuplicateCollectionNameError,
  createBook,
  createCollection,
  deleteBook,
  deleteCollection,
  deleteJournalPage,
  deleteReaderAnnotation,
  getLibrarySnapshot,
  importCsvBooks,
  importKindleBooks,
  provisionUserLibrary,
  recordReadingSession,
  restoreLibraryBackup,
  updateBook,
  updateCollection,
  updateReaderAnnotation,
  updateSettings,
  upsertJournalPage,
  upsertReaderAnnotation
} from "@/lib/storage";

function createLegacySingleTenantDb(dbPath: string): void {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  const now = "2026-01-15T10:00:00.000Z";
  try {
    db.exec(`
      CREATE TABLE books (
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

      CREATE TABLE collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE journal_pages (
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

      CREATE TABLE reading_sessions (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        session_date TEXT NOT NULL,
        pages_delta INTEGER NOT NULL,
        percent_delta REAL NOT NULL,
        duration_seconds INTEGER,
        note TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE reader_annotations (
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

      CREATE TABLE settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        settings_id TEXT NOT NULL,
        yearly_goal INTEGER NOT NULL,
        birthday_letter_seen INTEGER NOT NULL DEFAULT 0,
        birthday_book_seeded INTEGER NOT NULL DEFAULT 0,
        theme TEXT NOT NULL,
        opds_url TEXT,
        updated_at TEXT NOT NULL
      );
    `);

    db.prepare(
      `INSERT INTO collections (id, name, color, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run("col-legacy-1", "Cozy Tokyo", "#B85D3B", "Legacy shelf", now, now);

    db.prepare(
      `INSERT INTO books (
        id, title, authors, synopsis, categories, collection_ids, spine_color, spine_text_color,
        status, format, is_favorite, is_personal_journal, is_birthday_edition, progress_mode,
        current_page, percent_complete, source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      "book-legacy-1",
      "Legacy Book",
      JSON.stringify(["Natsume Soseki"]),
      "A legacy novel.",
      JSON.stringify(["Fiction"]),
      JSON.stringify(["col-legacy-1"]),
      "#263B59",
      "#F4F2ED",
      "reading",
      "physical",
      1,
      0,
      0,
      "pages",
      100,
      50,
      "manual",
      now,
      now
    );

    db.prepare(
      `INSERT INTO journal_pages (
        id, book_id, page_number, entry_date, title, paper_style, body_text,
        ink_strokes, spatial_notes, quotes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      "page-legacy-1",
      "book-legacy-1",
      1,
      "2026-01-15",
      "Legacy Note",
      "ruled",
      "Preserved note body",
      "[]",
      "[]",
      "[]",
      now,
      now
    );

    db.prepare(
      `INSERT INTO reading_sessions (
        id, book_id, session_date, pages_delta, percent_delta, duration_seconds, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run("sess-legacy-1", "book-legacy-1", "2026-01-15", 25, 12.5, 900, "Evening read", now);

    db.prepare(
      `INSERT INTO reader_annotations (
        id, book_id, format, color, style, text, note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      "ann-legacy-1",
      "book-legacy-1",
      "epub",
      "amber",
      "highlight",
      "A highlighted sentence.",
      "Legacy margin thought",
      now,
      now
    );

    db.prepare(
      `INSERT INTO settings (
        id, settings_id, yearly_goal, birthday_letter_seen, birthday_book_seeded, theme, opds_url, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?)`
    ).run("mila", 36, 1, 1, "night", "https://opds.example.org/catalog", now);
  } finally {
    db.close();
  }
}

describe("multi-user SQLite schema, migration, auth helpers, and user-scoped storage", () => {
  let originalCwd: string;
  let tempDir: string;
  const envBackup: Record<string, string | undefined> = {};

  beforeEach(() => {
    originalCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-tracker-multiuser-"));
    process.chdir(tempDir);

    for (const key of ["OWNER_EMAIL", "OWNER_USERNAME", "OWNER_PASSWORD", "MILA_PASSCODE"]) {
      envBackup[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
    for (const [key, val] of Object.entries(envBackup)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
  });

  it("initializes auth tables and non-null user_id columns on all domain tables", () => {
    const db = openLibraryDb();
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as { name: string }[];
      const tableNames = tables.map((t) => t.name);

      expect(tableNames).toEqual(
        expect.arrayContaining([
          "users",
          "oauth_accounts",
          "auth_sessions",
          "email_verification_tokens",
          "password_reset_tokens",
          "books",
          "collections",
          "journal_pages",
          "reading_sessions",
          "reader_annotations",
          "settings"
        ])
      );

      for (const tbl of [
        "books",
        "collections",
        "journal_pages",
        "reading_sessions",
        "reader_annotations",
        "settings"
      ]) {
        const cols = db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{
          name: string;
          notnull: number;
          pk: number;
        }>;
        const userIdCol = cols.find((c) => c.name === "user_id");
        expect(userIdCol, `${tbl} missing user_id`).toBeDefined();
        expect(userIdCol!.notnull === 1 || userIdCol!.pk === 1).toBe(true);
      }
    } finally {
      db.close();
    }
  });

  it("migrates legacy single-tenant SQLite database to seeded owner with zero data loss and is idempotent", () => {
    process.env.OWNER_EMAIL = "Mila@Example.com";
    process.env.OWNER_USERNAME = "MilaReads";
    process.env.OWNER_PASSWORD = "super-secret-owner-pw";

    const dbPath = path.join(tempDir, ".data", "library.db");
    createLegacySingleTenantDb(dbPath);

    const db1 = openLibraryDb();
    let ownerId: string;
    try {
      const owner = db1
        .prepare("SELECT * FROM users WHERE is_owner = 1")
        .get() as Record<string, unknown> | undefined;
      expect(owner).toBeDefined();
      ownerId = String(owner!.id);
      expect(owner!.email).toBe("mila@example.com");
      expect(owner!.username).toBe("milareads");
      expect(owner!.email_verified_at).toBeTruthy();
      expect(verifyPassword("super-secret-owner-pw", String(owner!.password_hash))).toBe(true);

      const book = db1
        .prepare("SELECT * FROM books WHERE id = 'book-legacy-1'")
        .get() as Record<string, unknown>;
      expect(book.user_id).toBe(ownerId);
      expect(book.title).toBe("Legacy Book");

      const col = db1
        .prepare("SELECT * FROM collections WHERE id = 'col-legacy-1'")
        .get() as Record<string, unknown>;
      expect(col.user_id).toBe(ownerId);

      const page = db1
        .prepare("SELECT * FROM journal_pages WHERE id = 'page-legacy-1'")
        .get() as Record<string, unknown>;
      expect(page.user_id).toBe(ownerId);

      const sess = db1
        .prepare("SELECT * FROM reading_sessions WHERE id = 'sess-legacy-1'")
        .get() as Record<string, unknown>;
      expect(sess.user_id).toBe(ownerId);

      const ann = db1
        .prepare("SELECT * FROM reader_annotations WHERE id = 'ann-legacy-1'")
        .get() as Record<string, unknown>;
      expect(ann.user_id).toBe(ownerId);

      const settings = db1
        .prepare("SELECT * FROM settings WHERE user_id = ?")
        .get(ownerId) as Record<string, unknown>;
      expect(settings.yearly_goal).toBe(36);
      expect(settings.theme).toBe("night");
      expect(settings.opds_url).toBe("https://opds.example.org/catalog");
    } finally {
      db1.close();
    }

    // Re-opening must be idempotent
    const db2 = openLibraryDb();
    try {
      const ownerCount = (
        db2.prepare("SELECT COUNT(*) AS c FROM users WHERE is_owner = 1").get() as { c: number }
      ).c;
      expect(ownerCount).toBe(1);
      const bookCount = (
        db2.prepare("SELECT COUNT(*) AS c FROM books WHERE user_id = ?").get(ownerId) as {
          c: number;
        }
      ).c;
      expect(bookCount).toBe(1);
    } finally {
      db2.close();
    }
  });

  it("falls back to MILA_PASSCODE when OWNER_PASSWORD is unset", () => {
    process.env.MILA_PASSCODE = "custom-mila-passcode";
    const db = openLibraryDb();
    try {
      const owner = findUserByIdentifier(db, "mila");
      expect(owner).not.toBeNull();
      expect(owner!.isOwner).toBe(true);
      expect(owner!.emailVerifiedAt).toBeTruthy();
      expect(verifyPassword("custom-mila-passcode", owner!.passwordHash!)).toBe(true);
    } finally {
      db.close();
    }
  });

  it("supports auth DB helpers for users, OAuth links, hashed sessions, verification tokens, and password reset tokens", () => {
    const db = openLibraryDb();
    try {
      const user = createUser(db, {
        email: "Alex@Example.com",
        username: "AlexReads",
        displayName: "Alex",
        passwordHash: null,
        isOwner: false,
        emailVerifiedAt: null
      });
      expect(user.email).toBe("alex@example.com");
      expect(user.username).toBe("alexreads");
      expect(findUserByEmail(db, "ALEX@example.com")?.id).toBe(user.id);
      expect(findUserByIdentifier(db, "alexreads")?.id).toBe(user.id);

      linkOAuthAccount(db, {
        userId: user.id,
        provider: "google",
        providerAccountId: "google-sub-123",
        providerEmail: "alex@example.com"
      });
      const oauth = findOAuthAccount(db, "google", "google-sub-123");
      expect(oauth?.userId).toBe(user.id);

      const rawSession = "raw-session-secret-xyz";
      const session = createAuthSession(db, {
        userId: user.id,
        rawToken: rawSession,
        expiresAt: "2030-01-01T00:00:00.000Z",
        userAgent: "Vitest"
      });
      // Stored token_hash must not equal raw token
      const rawRow = db
        .prepare("SELECT token_hash FROM auth_sessions WHERE id = ?")
        .get(session.id) as { token_hash: string };
      expect(rawRow.token_hash).not.toBe(rawSession);
      expect(findAuthSessionByToken(db, rawSession)?.userId).toBe(user.id);

      deleteAuthSessionByToken(db, rawSession);
      expect(findAuthSessionByToken(db, rawSession)).toBeNull();

      createAuthSession(db, {
        userId: user.id,
        rawToken: "sess-a",
        expiresAt: "2030-01-01T00:00:00.000Z"
      });
      createAuthSession(db, {
        userId: user.id,
        rawToken: "sess-b",
        expiresAt: "2030-01-01T00:00:00.000Z"
      });
      deleteAllAuthSessionsForUser(db, user.id);
      expect(findAuthSessionByToken(db, "sess-a")).toBeNull();
      expect(findAuthSessionByToken(db, "sess-b")).toBeNull();

      createEmailVerificationToken(db, {
        userId: user.id,
        rawToken: "verify-123",
        expiresAt: "2030-01-01T00:00:00.000Z"
      });
      const consumedVerify = consumeEmailVerificationToken(db, "verify-123");
      expect(consumedVerify?.userId).toBe(user.id);
      expect(consumeEmailVerificationToken(db, "verify-123")).toBeNull();

      createPasswordResetToken(db, {
        userId: user.id,
        rawToken: "reset-123",
        expiresAt: "2030-01-01T00:00:00.000Z"
      });
      const consumedReset = consumePasswordResetToken(db, "reset-123");
      expect(consumedReset?.userId).toBe(user.id);
      expect(consumePasswordResetToken(db, "reset-123")).toBeNull();
    } finally {
      db.close();
    }
  });

  it("provisions newly activated non-owner users with <DisplayName>'s Journal (or My Journal) and zero sample or For Mila books", async () => {
    const db = openLibraryDb();
    let userAId: string;
    let userBId: string;
    try {
      const userA = createUser(db, {
        email: "alex@example.com",
        displayName: "Alex",
        emailVerifiedAt: new Date().toISOString()
      });
      const userB = createUser(db, {
        email: "anon@example.com",
        displayName: null,
        emailVerifiedAt: new Date().toISOString()
      });
      userAId = userA.id;
      userBId = userB.id;
    } finally {
      db.close();
    }

    await provisionUserLibrary(userAId, { displayName: "Alex" });
    await provisionUserLibrary(userBId, { displayName: null });

    const snapA = await getLibrarySnapshot(userAId);
    expect(snapA.books).toHaveLength(1);
    expect(snapA.books[0].title).toBe("Alex's Journal");
    expect(snapA.books[0].isPersonalJournal).toBe(true);
    expect(snapA.books[0].isBirthdayEdition).toBeFalsy();
    expect(snapA.collections).toHaveLength(0);
    expect(snapA.journalPages).toHaveLength(0);
    expect(snapA.readingSessions).toHaveLength(0);
    expect(snapA.settings.birthdayLetterSeen).toBe(true);
    expect(await deleteBook(snapA.books[0].id, userAId)).toBe(false);

    const snapB = await getLibrarySnapshot(userBId);
    expect(snapB.books).toHaveLength(1);
    expect(snapB.books[0].title).toBe("My Journal");
    expect(snapB.books[0].isPersonalJournal).toBe(true);
    expect(snapB.books.some((b) => b.title === "For Mila")).toBe(false);
  });

  it("allows identical Collection names across two users while rejecting duplicates for the same user", async () => {
    const db = openLibraryDb();
    let userAId: string;
    let userBId: string;
    try {
      userAId = createUser(db, {
        email: "a@example.com",
        emailVerifiedAt: new Date().toISOString()
      }).id;
      userBId = createUser(db, {
        email: "b@example.com",
        emailVerifiedAt: new Date().toISOString()
      }).id;
    } finally {
      db.close();
    }

    await provisionUserLibrary(userAId, { displayName: "Alice" });
    await provisionUserLibrary(userBId, { displayName: "Bob" });

    const colA = await createCollection({ name: "Cozy Tokyo" }, userAId);
    const colB = await createCollection({ name: "Cozy Tokyo" }, userBId);
    expect(colA.id).not.toBe(colB.id);

    await expect(createCollection({ name: "cozy tokyo" }, userAId)).rejects.toThrow(
      DuplicateCollectionNameError
    );

    const snapA = await getLibrarySnapshot(userAId);
    const snapB = await getLibrarySnapshot(userBId);
    expect(snapA.collections.map((c) => c.id)).toEqual([colA.id]);
    expect(snapB.collections.map((c) => c.id)).toEqual([colB.id]);
  });

  it("enforces strict cross-user read, write, export, and restore isolation", async () => {
    const db = openLibraryDb();
    let userAId: string;
    let userBId: string;
    try {
      userAId = createUser(db, {
        email: "reader-a@example.com",
        emailVerifiedAt: new Date().toISOString()
      }).id;
      userBId = createUser(db, {
        email: "reader-b@example.com",
        emailVerifiedAt: new Date().toISOString()
      }).id;
    } finally {
      db.close();
    }

    await provisionUserLibrary(userAId, { displayName: "Reader A" });
    await provisionUserLibrary(userBId, { displayName: "Reader B" });

    const colA = await createCollection({ name: "A Shelf" }, userAId);
    const bookA = await createBook(
      {
        title: "Secret Book A",
        authors: ["Author A"],
        synopsis: "Private",
        categories: ["Fiction"],
        collectionIds: [colA.id],
        status: "reading",
        format: "kindle",
        isFavorite: false,
        progressMode: "pages",
        currentPage: 10,
        percentComplete: 10,
        source: "manual"
      },
      userAId
    );
    const pageA = await upsertJournalPage(
      { bookId: bookA.id, title: "Private Page A", bodyText: "Only A" },
      userAId
    );
    const annA = await upsertReaderAnnotation(
      {
        bookId: bookA.id,
        format: "epub",
        color: "amber",
        text: "Private highlight A",
        cfiRange: "epubcfi(/6/2!/4/2)"
      },
      userAId
    );
    expect(annA).not.toBeNull();
    await recordReadingSession({ bookId: bookA.id, pagesDelta: 10 }, userAId);
    await updateSettings({ yearlyGoal: 50, theme: "night" }, userAId);

    // User B cannot read or mutate User A's records
    expect(await updateBook(bookA.id, { title: "Hacked" }, userBId)).toBeNull();
    expect(await deleteBook(bookA.id, userBId)).toBe(false);
    expect(await updateCollection(colA.id, { name: "Hacked" }, userBId)).toBeNull();
    expect(await deleteCollection(colA.id, userBId)).toBe(false);
    await expect(
      upsertJournalPage({ bookId: bookA.id, title: "Injected" }, userBId)
    ).rejects.toThrow();
    expect(await deleteJournalPage(pageA.id, userBId)).toBe(false);
    expect(
      await upsertReaderAnnotation(
        { bookId: bookA.id, format: "epub", color: "sage", text: "Injected" },
        userBId
      )
    ).toBeNull();
    expect(
      await updateReaderAnnotation(bookA.id, annA!.id, { note: "Hacked" }, userBId)
    ).toBeNull();
    expect(await deleteReaderAnnotation(bookA.id, annA!.id, userBId)).toBe(false);
    await expect(
      recordReadingSession({ bookId: bookA.id, pagesDelta: 5 }, userBId)
    ).rejects.toThrow();

    // User B's snapshot & settings are untouched
    const snapB = await getLibrarySnapshot(userBId);
    expect(snapB.books.some((b) => b.id === bookA.id)).toBe(false);
    expect(snapB.collections).toHaveLength(0);
    expect(snapB.journalPages).toHaveLength(0);
    expect(snapB.readerAnnotations).toHaveLength(0);
    expect(snapB.readingSessions).toHaveLength(0);
    expect(snapB.settings.yearlyGoal).toBe(24);
    expect(snapB.settings.theme).toBe("paper");

    // User B importing CSV/Kindle or restoring a backup only affects User B
    await importCsvBooks(
      [
        {
          title: "B CSV Book",
          authors: ["Author B"],
          status: "want_to_read",
          format: "physical",
          sourcePlatform: "goodreads"
        }
      ],
      userBId
    );
    await importKindleBooks(
      [
        {
          title: "B Kindle Book",
          author: "Kindle Author",
          highlights: [{ text: "Highlight B" }]
        }
      ],
      userBId
    );
    await restoreLibraryBackup(
      {
        version: 2,
        exportedAt: new Date().toISOString(),
        books: [bookA],
        collections: [colA],
        journalPages: [pageA],
        readingSessions: [],
        readerAnnotations: [annA!],
        settings: {
          id: "backup",
          yearlyGoal: 99,
          birthdayLetterSeen: true,
          theme: "night",
          updatedAt: new Date().toISOString()
        }
      },
      userBId
    );

    const snapAAfter = await getLibrarySnapshot(userAId);
    expect(snapAAfter.books.find((b) => b.id === bookA.id)?.title).toBe("Secret Book A");
    expect(snapAAfter.books.some((b) => b.title === "B CSV Book")).toBe(false);
    expect(snapAAfter.books.some((b) => b.title === "B Kindle Book")).toBe(false);
    expect(snapAAfter.settings.yearlyGoal).toBe(50);
  });
});
