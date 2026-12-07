import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as authPost } from "@/app/api/auth/route";
import { POST as booksPost } from "@/app/api/books/route";
import {
  DELETE as bookDelete,
  PATCH as bookPatch
} from "@/app/api/books/[id]/route";
import {
  DELETE as ebookDelete,
  GET as ebookGet,
  POST as ebookPost
} from "@/app/api/books/[id]/ebook/route";
import { GET as downloadsGet } from "@/app/api/books/downloads/route";
import { POST as annotationsPost } from "@/app/api/books/[id]/annotations/route";
import {
  DELETE as annotationDelete,
  PATCH as annotationPatch
} from "@/app/api/books/[id]/annotations/[annotationId]/route";
import {
  GET as collectionsGet,
  POST as collectionsPost
} from "@/app/api/collections/route";
import {
  DELETE as collectionDelete,
  PATCH as collectionPatch
} from "@/app/api/collections/[id]/route";
import { GET as coverGet } from "@/app/api/covers/[filename]/route";
import { GET as dictionaryGet } from "@/app/api/dictionary/route";
import {
  DELETE as journalDelete,
  POST as journalPost
} from "@/app/api/journal/route";
import { GET as libraryGet, PATCH as libraryPatch } from "@/app/api/library/route";
import { GET as exportGet } from "@/app/api/library/export/route";
import { POST as restorePost } from "@/app/api/library/restore/route";
import { createUser, hashPassword } from "@/lib/auth-db";
import { resetAuthRateLimiter } from "@/lib/auth-rate-limit";
import { resetAttachJobsForTests } from "@/lib/ebook-attach-jobs";
import { openLibraryDb } from "@/lib/sqlite-store";
import { provisionUserLibrary } from "@/lib/storage";

function extractCookieValue(setCookieHeader: string | null, name: string): string | null {
  if (!setCookieHeader) return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|,\\s*)${escaped}=([^;]+)`).exec(setCookieHeader);
  return match ? decodeURIComponent(match[1]) : null;
}

describe("API ownership & cross-user isolation", () => {
  let originalCwd = process.cwd();
  let tempDir = "";
  const originalEnv = { ...process.env };
  let cookieA = "";
  let cookieB = "";

  beforeEach(async () => {
    originalCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-tracker-isolation-"));
    process.chdir(tempDir);
    resetAuthRateLimiter();

    const db = openLibraryDb();
    let userAId = "";
    let userBId = "";
    try {
      const userA = createUser(db, {
        email: "alex@example.com",
        username: "alex",
        displayName: "Alex",
        passwordHash: hashPassword("password-alex-123"),
        emailVerifiedAt: new Date().toISOString()
      });
      const userB = createUser(db, {
        email: "blair@example.com",
        username: "blair",
        displayName: "Blair",
        passwordHash: hashPassword("password-blair-123"),
        emailVerifiedAt: new Date().toISOString()
      });
      userAId = userA.id;
      userBId = userB.id;
    } finally {
      db.close();
    }

    await provisionUserLibrary(userAId, { displayName: "Alex" });
    await provisionUserLibrary(userBId, { displayName: "Blair" });

    const loginA = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-ip": "10.0.0.1" },
        body: JSON.stringify({ identifier: "alex", password: "password-alex-123" })
      })
    );
    const loginB = await authPost(
      new Request("http://localhost:3000/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-client-ip": "10.0.0.2" },
        body: JSON.stringify({ identifier: "blair", password: "password-blair-123" })
      })
    );
    cookieA = `endpaper_session=${extractCookieValue(loginA.headers.get("set-cookie"), "endpaper_session")}`;
    cookieB = `endpaper_session=${extractCookieValue(loginB.headers.get("set-cookie"), "endpaper_session")}`;
  });

  afterEach(() => {
    process.chdir(originalCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
    process.env = { ...originalEnv };
    resetAuthRateLimiter();
  });

  it("rejects unauthenticated requests with HTTP 401 across all protected endpoints including covers and dictionary", async () => {
    expect((await libraryGet(new Request("http://localhost:3000/api/library"))).status).toBe(401);
    expect(
      (
        await libraryPatch(
          new Request("http://localhost:3000/api/library", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ yearlyGoal: 10 })
          })
        )
      ).status
    ).toBe(401);
    expect((await exportGet(new Request("http://localhost:3000/api/library/export"))).status).toBe(401);
    expect((await collectionsGet(new Request("http://localhost:3000/api/collections"))).status).toBe(401);
    expect(
      (
        await coverGet(new Request("http://localhost:3000/api/covers/test.png"), {
          params: Promise.resolve({ filename: "test.png" })
        })
      ).status
    ).toBe(401);
    expect(
      (await dictionaryGet(new Request("http://localhost:3000/api/dictionary?word=book"))).status
    ).toBe(401);
  });

  it("enforces strict cross-user 404/isolation across books, collections, journal, annotations, ebooks, covers, export, and restore", async () => {
    // User A creates a Book with a data-URI cover cached to /api/covers/...
    const tinyPngDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const createBookRes = await booksPost(
      new Request("http://localhost:3000/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieA },
        body: JSON.stringify({
          title: "Alex Private Book",
          authors: ["Author A"],
          coverUrl: tinyPngDataUrl
        })
      })
    );
    expect(createBookRes.status).toBe(201);
    const bookA = (await createBookRes.json()).book;
    expect(bookA.coverUrl).toMatch(/^\/api\/covers\/[^/]+\.png$/);
    const coverAFilename = bookA.coverUrl.slice("/api/covers/".length);

    // User A creates a Collection
    const createColRes = await collectionsPost(
      new Request("http://localhost:3000/api/collections", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieA },
        body: JSON.stringify({ name: "Cozy Shelf" })
      })
    );
    expect(createColRes.status).toBe(201);
    const colA = (await createColRes.json()).collection;

    // User A creates a JournalPage
    const createPageRes = await journalPost(
      new Request("http://localhost:3000/api/journal", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieA },
        body: JSON.stringify({
          bookId: bookA.id,
          title: "Private Note",
          bodyText: "Secret thoughts"
        })
      })
    );
    expect(createPageRes.status).toBe(200);
    const pageA = (await createPageRes.json()).page;

    // User A uploads an EPUB
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip");
    const epubBuf = await zip.generateAsync({ type: "nodebuffer" });
    const formData = new FormData();
    formData.append(
      "file",
      new File([new Uint8Array(epubBuf)], "alex.epub", {
        type: "application/epub+zip"
      })
    );
    const uploadRes = await ebookPost(
      new Request(`http://localhost:3000/api/books/${bookA.id}/ebook`, {
        method: "POST",
        headers: { cookie: cookieA },
        body: formData
      }),
      { params: Promise.resolve({ id: bookA.id }) }
    );
    expect(uploadRes.status).toBe(201);

    // User A adds a ReaderAnnotation
    const annRes = await annotationsPost(
      new Request(`http://localhost:3000/api/books/${bookA.id}/annotations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieA },
        body: JSON.stringify({
          format: "epub",
          color: "amber",
          text: "Highlighted passage",
          cfiRange: "epubcfi(/6/2!/4/2/1:0)"
        })
      }),
      { params: Promise.resolve({ id: bookA.id }) }
    );
    expect(annRes.status).toBe(201);
    const annA = (await annRes.json()).annotation;

    // User A can fetch their own cover with private Cache-Control
    const coverARes = await coverGet(
      new Request(`http://localhost:3000${bookA.coverUrl}`, {
        headers: { cookie: cookieA }
      }),
      { params: Promise.resolve({ filename: coverAFilename }) }
    );
    expect(coverARes.status).toBe(200);
    expect(coverARes.headers.get("Cache-Control")).toBe("private, max-age=3600");

    // --- User B cross-user checks ---
    const libBRes = await libraryGet(
      new Request("http://localhost:3000/api/library", { headers: { cookie: cookieB } })
    );
    expect(libBRes.status).toBe(200);
    const libB = await libBRes.json();
    expect(libB.books.some((b: { id: string }) => b.id === bookA.id)).toBe(false);
    expect(libB.books.some((b: { isBirthdayEdition?: boolean }) => b.isBirthdayEdition)).toBe(false);
    expect(libB.collections).toHaveLength(0);
    expect(libB.journalPages).toHaveLength(0);

    // Book PATCH / DELETE -> 404
    expect(
      (
        await bookPatch(
          new Request(`http://localhost:3000/api/books/${bookA.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", cookie: cookieB },
            body: JSON.stringify({ title: "Hacked" })
          }),
          { params: Promise.resolve({ id: bookA.id }) }
        )
      ).status
    ).toBe(404);
    expect(
      (
        await bookDelete(
          new Request(`http://localhost:3000/api/books/${bookA.id}`, {
            method: "DELETE",
            headers: { cookie: cookieB }
          }),
          { params: Promise.resolve({ id: bookA.id }) }
        )
      ).status
    ).toBe(404);

    // Collection PATCH / DELETE -> 404
    expect(
      (
        await collectionPatch(
          new Request(`http://localhost:3000/api/collections/${colA.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", cookie: cookieB },
            body: JSON.stringify({ name: "Stolen" })
          }),
          { params: Promise.resolve({ id: colA.id }) }
        )
      ).status
    ).toBe(404);
    expect(
      (
        await collectionDelete(
          new Request(`http://localhost:3000/api/collections/${colA.id}`, {
            method: "DELETE",
            headers: { cookie: cookieB }
          }),
          { params: Promise.resolve({ id: colA.id }) }
        )
      ).status
    ).toBe(404);

    // Journal DELETE -> 404
    expect(
      (
        await journalDelete(
          new Request(`http://localhost:3000/api/journal?id=${pageA.id}`, {
            method: "DELETE",
            headers: { cookie: cookieB }
          })
        )
      ).status
    ).toBe(404);

    // Annotation POST / PATCH / DELETE -> 404
    expect(
      (
        await annotationsPost(
          new Request(`http://localhost:3000/api/books/${bookA.id}/annotations`, {
            method: "POST",
            headers: { "Content-Type": "application/json", cookie: cookieB },
            body: JSON.stringify({
              format: "epub",
              color: "amber",
              text: "Injected",
              cfiRange: "epubcfi(/6/2!/4/2/1:0)"
            })
          }),
          { params: Promise.resolve({ id: bookA.id }) }
        )
      ).status
    ).toBe(404);
    expect(
      (
        await annotationPatch(
          new Request(
            `http://localhost:3000/api/books/${bookA.id}/annotations/${annA.id}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json", cookie: cookieB },
              body: JSON.stringify({ color: "rose" })
            }
          ),
          { params: Promise.resolve({ id: bookA.id, annotationId: annA.id }) }
        )
      ).status
    ).toBe(404);
    expect(
      (
        await annotationDelete(
          new Request(
            `http://localhost:3000/api/books/${bookA.id}/annotations/${annA.id}`,
            {
              method: "DELETE",
              headers: { cookie: cookieB }
            }
          ),
          { params: Promise.resolve({ id: bookA.id, annotationId: annA.id }) }
        )
      ).status
    ).toBe(404);

    // Ebook GET / DELETE -> 404 and User A's ebook stays intact
    expect(
      (
        await ebookGet(
          new Request(`http://localhost:3000/api/books/${bookA.id}/ebook`, {
            headers: { cookie: cookieB }
          }),
          { params: Promise.resolve({ id: bookA.id }) }
        )
      ).status
    ).toBe(404);
    expect(
      (
        await ebookDelete(
          new Request(`http://localhost:3000/api/books/${bookA.id}/ebook`, {
            method: "DELETE",
            headers: { cookie: cookieB }
          }),
          { params: Promise.resolve({ id: bookA.id }) }
        )
      ).status
    ).toBe(404);
    expect(
      (
        await ebookGet(
          new Request(`http://localhost:3000/api/books/${bookA.id}/ebook`, {
            headers: { cookie: cookieA }
          }),
          { params: Promise.resolve({ id: bookA.id }) }
        )
      ).status
    ).toBe(200);

    // Async Ebook Download job polling (?jobId=...), cancel (DELETE ?jobId=...), and retry (POST { retryJobId }) isolation -> 404 for User B
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(new Uint8Array(epubBuf), {
        status: 200,
        headers: { "content-length": String(epubBuf.length) }
      })) as typeof fetch;
    try {
      // Create a book owned by User B to verify cross-user retryJobId/cancel fails even when User B owns the target book path
      const createBookBRes = await booksPost(
        new Request("http://localhost:3000/api/books", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie: cookieB },
          body: JSON.stringify({
            title: "Blair Private Book",
            authors: ["Author B"]
          })
        })
      );
      expect(createBookBRes.status).toBe(201);
      const bookB = (await createBookBRes.json()).book;

      const asyncPostRes = await ebookPost(
        new Request(`http://localhost:3000/api/books/${bookA.id}/ebook`, {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie: cookieA },
          body: JSON.stringify({
            remoteUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: bookA.id }) }
      );
      expect(asyncPostRes.status).toBe(202);
      const { job: jobA } = (await asyncPostRes.json()) as { job: { id: string } };
      // Batch downloads endpoint returns jobA for User A, never for User B, and 401 when unauthenticated
      const downloadsUnauthRes = await downloadsGet(
        new Request("http://localhost:3000/api/books/downloads")
      );
      expect(downloadsUnauthRes.status).toBe(401);
      const downloadsARes = await downloadsGet(
        new Request("http://localhost:3000/api/books/downloads", {
          headers: { cookie: cookieA }
        })
      );
      expect(downloadsARes.status).toBe(200);
      const downloadsAData = (await downloadsARes.json()) as {
        jobs: Array<{ id: string }>;
      };
      expect(downloadsAData.jobs.some((j) => j.id === jobA.id)).toBe(true);
      const downloadsBRes = await downloadsGet(
        new Request("http://localhost:3000/api/books/downloads", {
          headers: { cookie: cookieB }
        })
      );
      expect(downloadsBRes.status).toBe(200);
      const downloadsBData = (await downloadsBRes.json()) as {
        jobs: Array<{ id: string }>;
      };
      expect(downloadsBData.jobs).toEqual([]);
      expect(
        (
          await ebookGet(
            new Request(
              `http://localhost:3000/api/books/${bookA.id}/ebook?jobId=${jobA.id}`,
              { headers: { cookie: cookieB } }
            ),
            { params: Promise.resolve({ id: bookA.id }) }
          )
        ).status
      ).toBe(404);
      // User B cannot cancel or retry User A's job (on bookA or bookB)
      expect(
        (
          await ebookDelete(
            new Request(
              `http://localhost:3000/api/books/${bookA.id}/ebook?jobId=${jobA.id}`,
              { method: "DELETE", headers: { cookie: cookieB } }
            ),
            { params: Promise.resolve({ id: bookA.id }) }
          )
        ).status
      ).toBe(404);
      expect(
        (
          await ebookPost(
            new Request(`http://localhost:3000/api/books/${bookA.id}/ebook`, {
              method: "POST",
              headers: { "Content-Type": "application/json", cookie: cookieB },
              body: JSON.stringify({ retryJobId: jobA.id })
            }),
            { params: Promise.resolve({ id: bookA.id }) }
          )
        ).status
      ).toBe(404);
      expect(
        (
          await ebookPost(
            new Request(`http://localhost:3000/api/books/${bookB.id}/ebook`, {
              method: "POST",
              headers: { "Content-Type": "application/json", cookie: cookieB },
              body: JSON.stringify({ retryJobId: jobA.id })
            }),
            { params: Promise.resolve({ id: bookB.id }) }
          )
        ).status
      ).toBe(404);

      expect(
        (
          await ebookGet(
            new Request(
              `http://localhost:3000/api/books/${bookA.id}/ebook?jobId=${jobA.id}`,
              { headers: { cookie: cookieA } }
            ),
            { params: Promise.resolve({ id: bookA.id }) }
          )
        ).status
      ).toBe(200);
      await new Promise((r) => setTimeout(r, 30));
    } finally {
      globalThis.fetch = origFetch;
      resetAttachJobsForTests();
    }

    // Cover GET -> 404 for User B
    expect(
      (
        await coverGet(
          new Request(`http://localhost:3000${bookA.coverUrl}`, {
            headers: { cookie: cookieB }
          }),
          { params: Promise.resolve({ filename: coverAFilename }) }
        )
      ).status
    ).toBe(404);

    // Export & Restore isolation
    const exportBRes = await exportGet(
      new Request("http://localhost:3000/api/library/export", { headers: { cookie: cookieB } })
    );
    const exportB = await exportBRes.json();
    expect(exportB.books.some((b: { id: string }) => b.id === bookA.id)).toBe(false);

    const restoreBRes = await restorePost(
      new Request("http://localhost:3000/api/library/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieB },
        body: JSON.stringify(exportB)
      })
    );
    expect(restoreBRes.status).toBe(200);

    // User A's library is untouched after User B's restore
    const libARes = await libraryGet(
      new Request("http://localhost:3000/api/library", { headers: { cookie: cookieA } })
    );
    const libA = await libARes.json();
    expect(libA.books.some((b: { id: string }) => b.id === bookA.id)).toBe(true);
  });

  it("prevents User B from reading or deleting User A's local cover via coverUrl injection", async () => {
    const tinyPngDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const createARes = await booksPost(
      new Request("http://localhost:3000/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieA },
        body: JSON.stringify({
          title: "Alex Cover Book",
          authors: ["Author A"],
          coverUrl: tinyPngDataUrl
        })
      })
    );
    expect(createARes.status).toBe(201);
    const bookA = (await createARes.json()).book;
    expect(bookA.coverUrl).toMatch(/^\/api\/covers\/[^/]+\.png$/);
    const filename = bookA.coverUrl.slice("/api/covers/".length);
    const coverPath = path.join(tempDir, ".data", "covers", filename);
    expect(fs.existsSync(coverPath)).toBe(true);

    // 1. User B attempts injection via POST /api/books
    const postInjectRes = await booksPost(
      new Request("http://localhost:3000/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieB },
        body: JSON.stringify({
          title: "Blair Injected Create",
          authors: ["Author B"],
          coverUrl: bookA.coverUrl
        })
      })
    );
    if (postInjectRes.status === 201) {
      const injectedBook = (await postInjectRes.json()).book;
      expect(injectedBook.coverUrl).toBeUndefined();
      // Even if User B deletes that book, User A's cover file stays on disk
      await bookDelete(
        new Request(`http://localhost:3000/api/books/${injectedBook.id}`, {
          method: "DELETE",
          headers: { cookie: cookieB }
        }),
        { params: Promise.resolve({ id: injectedBook.id }) }
      );
    } else {
      expect(postInjectRes.status).toBe(400);
    }
    expect(
      (
        await coverGet(
          new Request(`http://localhost:3000${bookA.coverUrl}`, {
            headers: { cookie: cookieB }
          }),
          { params: Promise.resolve({ filename }) }
        )
      ).status
    ).toBe(404);
    expect(fs.existsSync(coverPath)).toBe(true);

    // 2. User B attempts injection via PATCH /api/books/[id]
    const createBRes = await booksPost(
      new Request("http://localhost:3000/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieB },
        body: JSON.stringify({
          title: "Blair Clean Book",
          authors: ["Author B"]
        })
      })
    );
    expect(createBRes.status).toBe(201);
    const bookB = (await createBRes.json()).book;

    const patchInjectRes = await bookPatch(
      new Request(`http://localhost:3000/api/books/${bookB.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie: cookieB },
        body: JSON.stringify({ coverUrl: bookA.coverUrl })
      }),
      { params: Promise.resolve({ id: bookB.id }) }
    );
    if (patchInjectRes.status === 200) {
      const patchedBook = (await patchInjectRes.json()).book;
      expect(patchedBook.coverUrl).toBeUndefined();
    } else {
      expect(patchInjectRes.status).toBe(400);
    }
    expect(
      (
        await coverGet(
          new Request(`http://localhost:3000${bookA.coverUrl}`, {
            headers: { cookie: cookieB }
          }),
          { params: Promise.resolve({ filename }) }
        )
      ).status
    ).toBe(404);

    await bookDelete(
      new Request(`http://localhost:3000/api/books/${bookB.id}`, {
        method: "DELETE",
        headers: { cookie: cookieB }
      }),
      { params: Promise.resolve({ id: bookB.id }) }
    );
    expect(fs.existsSync(coverPath)).toBe(true);

    // 3. User B attempts injection via POST /api/library/restore
    const restoreInjectRes = await restorePost(
      new Request("http://localhost:3000/api/library/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieB },
        body: JSON.stringify({
          version: 1,
          exportedAt: new Date().toISOString(),
          books: [
            {
              id: "restored-inject-book",
              title: "Restored Inject",
              authors: ["Author B"],
              coverUrl: bookA.coverUrl
            }
          ],
          collections: [],
          journalPages: [],
          readingSessions: []
        })
      })
    );
    expect(restoreInjectRes.status).toBe(200);
    expect(
      (
        await coverGet(
          new Request(`http://localhost:3000${bookA.coverUrl}`, {
            headers: { cookie: cookieB }
          }),
          { params: Promise.resolve({ filename }) }
        )
      ).status
    ).toBe(404);

    const libBRes = await libraryGet(
      new Request("http://localhost:3000/api/library", { headers: { cookie: cookieB } })
    );
    const libB = await libBRes.json();
    const restoredBook = libB.books.find(
      (b: { title: string }) => b.title === "Restored Inject"
    );
    expect(restoredBook).toBeDefined();
    expect(restoredBook.coverUrl).toBeUndefined();
    expect(fs.existsSync(coverPath)).toBe(true);

    // User A can still fetch their own cover
    expect(
      (
        await coverGet(
          new Request(`http://localhost:3000${bookA.coverUrl}`, {
            headers: { cookie: cookieA }
          }),
          { params: Promise.resolve({ filename }) }
        )
      ).status
    ).toBe(200);
  });
});
