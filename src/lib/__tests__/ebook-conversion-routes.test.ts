import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as authPost } from "@/app/api/auth/route";
import { PATCH as bookPatch } from "@/app/api/books/[id]/route";
import {
  DELETE as ebookDelete,
  GET as ebookGet
} from "@/app/api/books/[id]/ebook/route";
import {
  DELETE as convertDelete,
  GET as convertGet,
  POST as convertPost
} from "@/app/api/books/[id]/ebook/convert/route";
import { GET as conversionsGet } from "@/app/api/books/conversions/route";
import { createUser, hashPassword } from "@/lib/auth-db";
import { resetAuthRateLimiter } from "@/lib/auth-rate-limit";
import { readEbookFile, saveEbookFile } from "@/lib/ebook-storage";
import { openLibraryDb } from "@/lib/sqlite-store";
import { createBook, provisionUserLibrary, updateBook } from "@/lib/storage";

const SAMPLE_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
const SAMPLE_EPUB = Buffer.from("PK\x03\x04route-test-epub-bytes");

function extractSessionCookie(setCookie: string | null): string {
  if (!setCookie) throw new Error("Missing Set-Cookie header");
  const match = /ex_libris_mila_session=([^;]+)/.exec(setCookie);
  if (!match) throw new Error("Missing ex_libris_mila_session cookie");
  return `ex_libris_mila_session=${match[1]}`;
}

async function loginAs(identifier: string, password: string): Promise<string> {
  const res = await authPost(
    new Request("http://localhost:3000/api/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier, password })
    })
  );
  expect(res.status).toBe(200);
  return extractSessionCookie(res.headers.get("set-cookie"));
}

describe("Dual-format ebook and PDF conversion API routes", () => {
  let prevCwd: string;
  let tmpDir: string;
  let prevBaseUrl: string | undefined;
  let origFetch: typeof fetch;
  let ownerId: string;
  let ownerCookie: string;
  let bobId: string;
  let bobCookie: string;

  beforeEach(async () => {
    prevCwd = process.cwd();
    prevBaseUrl = process.env.PDF2EPUB_BASE_URL;
    origFetch = globalThis.fetch;
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "endpaper-routes-"));
    process.chdir(tmpDir);
    process.env.PDF2EPUB_BASE_URL = "http://127.0.0.1:8080";
    resetAuthRateLimiter();

    const db = openLibraryDb();
    try {
      const alice = createUser(db, {
        email: "alice@example.com",
        username: "alice",
        displayName: "Alice",
        passwordHash: hashPassword("AlicePass123!"),
        emailVerifiedAt: new Date().toISOString()
      });
      const bob = createUser(db, {
        email: "bob@example.com",
        username: "bob",
        displayName: "Bob",
        passwordHash: hashPassword("BobPass123!"),
        emailVerifiedAt: new Date().toISOString()
      });
      ownerId = alice.id;
      bobId = bob.id;
    } finally {
      db.close();
    }
    await provisionUserLibrary(ownerId);
    await provisionUserLibrary(bobId);

    ownerCookie = await loginAs("alice", "AlicePass123!");
    bobCookie = await loginAs("bob", "BobPass123!");
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    process.chdir(prevCwd);
    if (prevBaseUrl === undefined) delete process.env.PDF2EPUB_BASE_URL;
    else process.env.PDF2EPUB_BASE_URL = prevBaseUrl;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("serves ?format=epub and ?format=pdf independently and persists sourcePdfBookmark via PATCH", async () => {
    const book = await createBook(
      {
        title: "Dual Stream Book",
        authors: ["Mila"],
        synopsis: "Dual stream",
        categories: [],
        source: "manual",
        format: "kindle",
        status: "reading",
        progressMode: "pages",
        isFavorite: false,
        currentPage: 0,
        percentComplete: 0
      },
      ownerId
    );
    await saveEbookFile(book.id, "pdf", SAMPLE_PDF);
    await saveEbookFile(book.id, "epub", SAMPLE_EPUB, {
      preserveOtherFormat: true
    });
    await updateBook(
      book.id,
      {
        ebookFormat: "epub",
        ebookFileName: "Dual Stream Book.epub",
        ebookSizeBytes: SAMPLE_EPUB.length,
        sourcePdfFileName: "Dual Stream Book.pdf",
        sourcePdfSizeBytes: SAMPLE_PDF.length
      },
      ownerId
    );

    const epubRes = await ebookGet(
      new Request(`http://localhost:3000/api/books/${book.id}/ebook?format=epub`, {
        headers: { cookie: ownerCookie }
      }),
      { params: Promise.resolve({ id: book.id }) }
    );
    expect(epubRes.status).toBe(200);
    expect(epubRes.headers.get("content-type")).toBe("application/epub+zip");
    expect(Buffer.from(await epubRes.arrayBuffer()).equals(SAMPLE_EPUB)).toBe(true);

    const pdfRes = await ebookGet(
      new Request(`http://localhost:3000/api/books/${book.id}/ebook?format=pdf`, {
        headers: { cookie: ownerCookie }
      }),
      { params: Promise.resolve({ id: book.id }) }
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await pdfRes.arrayBuffer()).equals(SAMPLE_PDF)).toBe(true);

    const patchRes = await bookPatch(
      new Request(`http://localhost:3000/api/books/${book.id}`, {
        method: "PATCH",
        headers: {
          cookie: ownerCookie,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          ebookBookmark: "epubcfi(/6/2!/4/2)",
          sourcePdfBookmark: "19"
        })
      }),
      { params: Promise.resolve({ id: book.id }) }
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      book: { ebookBookmark?: string; sourcePdfBookmark?: string };
    };
    expect(patched.book.ebookBookmark).toBe("epubcfi(/6/2!/4/2)");
    expect(patched.book.sourcePdfBookmark).toBe("19");
  });

  it("enforces user ownership on convert/conversions endpoints and cleans up active conversion on DELETE ebook", async () => {
    const book = await createBook(
      {
        title: "Owned PDF",
        authors: ["Mila"],
        synopsis: "Private PDF",
        categories: [],
        source: "manual",
        format: "kindle",
        status: "reading",
        progressMode: "pages",
        isFavorite: false,
        currentPage: 0,
        percentComplete: 0
      },
      ownerId
    );
    await saveEbookFile(book.id, "pdf", SAMPLE_PDF);
    await updateBook(
      book.id,
      {
        ebookFormat: "pdf",
        ebookFileName: "Owned PDF.pdf",
        ebookSizeBytes: SAMPLE_PDF.length
      },
      ownerId
    );

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/jobs") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ job_id: "remote-route-1", state: "QUEUED" }),
          { status: 202, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/v1/jobs/remote-route-1") && init?.method === "DELETE") {
        return new Response(
          JSON.stringify({ job_id: "remote-route-1", state: "CANCELED", cancel_requested: true }),
          { status: 202, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/v1/jobs/remote-route-1")) {
        return new Response(
          JSON.stringify({
            job_id: "remote-route-1",
            state: "PROCESSING",
            progress: { phase: "processing:ocr", current: 1, total: 5 },
            pages: 5
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    // Owner triggers conversion
    const startRes = await convertPost(
      new Request(`http://localhost:3000/api/books/${book.id}/ebook/convert`, {
        method: "POST",
        headers: { cookie: ownerCookie, "content-type": "application/json" },
        body: JSON.stringify({ mode: "auto" })
      }),
      { params: Promise.resolve({ id: book.id }) }
    );
    expect(startRes.status).toBe(202);

    // Bob cannot access owner's book conversion routes
    const bobPost = await convertPost(
      new Request(`http://localhost:3000/api/books/${book.id}/ebook/convert`, {
        method: "POST",
        headers: { cookie: bobCookie, "content-type": "application/json" },
        body: JSON.stringify({ mode: "auto" })
      }),
      { params: Promise.resolve({ id: book.id }) }
    );
    expect(bobPost.status).toBe(404);

    const bobGet = await convertGet(
      new Request(`http://localhost:3000/api/books/${book.id}/ebook/convert`, {
        headers: { cookie: bobCookie }
      }),
      { params: Promise.resolve({ id: book.id }) }
    );
    expect(bobGet.status).toBe(404);

    const bobDelete = await convertDelete(
      new Request(`http://localhost:3000/api/books/${book.id}/ebook/convert`, {
        method: "DELETE",
        headers: { cookie: bobCookie }
      }),
      { params: Promise.resolve({ id: book.id }) }
    );
    expect(bobDelete.status).toBe(404);

    // Bob's /api/books/conversions list does not see owner's jobs
    const bobList = await conversionsGet(
      new Request("http://localhost:3000/api/books/conversions", {
        headers: { cookie: bobCookie }
      })
    );
    expect(bobList.status).toBe(200);
    const bobData = (await bobList.json()) as { jobs: unknown[] };
    expect(bobData.jobs).toHaveLength(0);

    // Owner's /api/books/conversions sees the active job
    const ownerList = await conversionsGet(
      new Request("http://localhost:3000/api/books/conversions", {
        headers: { cookie: ownerCookie }
      })
    );
    expect(ownerList.status).toBe(200);
    const ownerData = (await ownerList.json()) as {
      enabled: boolean;
      jobs: Array<{ bookId: string; status: string }>;
    };
    expect(ownerData.enabled).toBe(true);
    expect(ownerData.jobs[0]?.bookId).toBe(book.id);

    // DELETE /api/books/[id]/ebook cancels active conversion and removes PDF + Source PDF metadata
    const delRes = await ebookDelete(
      new Request(`http://localhost:3000/api/books/${book.id}/ebook`, {
        method: "DELETE",
        headers: { cookie: ownerCookie }
      }),
      { params: Promise.resolve({ id: book.id }) }
    );
    expect(delRes.status).toBe(200);
    expect(await readEbookFile(book.id, "pdf")).toBeNull();

    const afterStatus = await convertGet(
      new Request(`http://localhost:3000/api/books/${book.id}/ebook/convert`, {
        headers: { cookie: ownerCookie }
      }),
      { params: Promise.resolve({ id: book.id }) }
    );
    const afterData = (await afterStatus.json()) as { job: { status: string } | null };
    expect(afterData.job?.status).toBe("canceled");
  });
});
