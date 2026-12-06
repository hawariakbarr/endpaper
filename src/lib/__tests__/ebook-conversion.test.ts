import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelPdfConversionForBook,
  getLatestConversionJobForBook,
  listUserConversionJobs,
  mapBookLanguageToTesseract,
  shouldAutoConvertBookPdf,
  startPdfConversionJob,
  syncPdfConversionJob
} from "@/lib/ebook-conversion";
import { readEbookFile, saveEbookFile } from "@/lib/ebook-storage";
import { createBook, getLibrarySnapshot, updateBook } from "@/lib/storage";

const SAMPLE_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
const SAMPLE_EPUB = Buffer.from("PK\x03\x04converted-epub3-payload-bytes");

describe("Persisted PDF Conversion job manager", () => {
  let prevCwd: string;
  let tmpDir: string;
  let prevBaseUrl: string | undefined;
  let prevApiKey: string | undefined;

  beforeEach(async () => {
    prevCwd = process.cwd();
    prevBaseUrl = process.env.PDF2EPUB_BASE_URL;
    prevApiKey = process.env.PDF2EPUB_API_KEY;
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "endpaper-conv-"));
    process.chdir(tmpDir);
    process.env.PDF2EPUB_BASE_URL = "http://127.0.0.1:8080";
    process.env.PDF2EPUB_API_KEY = "test-secret";
  });

  afterEach(async () => {
    process.chdir(prevCwd);
    if (prevBaseUrl === undefined) delete process.env.PDF2EPUB_BASE_URL;
    else process.env.PDF2EPUB_BASE_URL = prevBaseUrl;
    if (prevApiKey === undefined) delete process.env.PDF2EPUB_API_KEY;
    else process.env.PDF2EPUB_API_KEY = prevApiKey;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("maps ISO 639-1 book languages to Tesseract language codes and checks auto-convert guardrails", async () => {
    expect(mapBookLanguageToTesseract("id", "eng")).toBe("ind");
    expect(mapBookLanguageToTesseract("en", "eng")).toBe("eng");
    expect(mapBookLanguageToTesseract("eng+ind", "eng")).toBe("eng+ind");
    expect(mapBookLanguageToTesseract("fr", "eng")).toBe("eng");
    expect(mapBookLanguageToTesseract(undefined, "eng")).toBe("eng");

    const mangaBook = await createBook({
      title: "Yotsuba Vol 1",
      authors: ["Kiyohiko Azuma"],
      synopsis: "Manga",
      categories: [],
      source: "manual",
      format: "kindle",
      status: "reading",
      progressMode: "pages",
      isFavorite: false,
      currentPage: 0,
      percentComplete: 0,
      genre: "Manga and Comics"
    });
    expect(shouldAutoConvertBookPdf(mangaBook, 1024).allowed).toBe(false);

    const normalBook = await createBook({
      title: "Normal Novel",
      authors: ["Author"],
      synopsis: "Novel",
      categories: [],
      source: "manual",
      format: "kindle",
      status: "reading",
      progressMode: "pages",
      isFavorite: false,
      currentPage: 0,
      percentComplete: 0,
      genre: "Literary Fiction",
      pageCount: 250
    });
    expect(shouldAutoConvertBookPdf(normalBook, 1024).allowed).toBe(true);
    expect(shouldAutoConvertBookPdf(normalBook, 100 * 1024 * 1024).allowed).toBe(false);

    delete process.env.PDF2EPUB_BASE_URL;
    expect(shouldAutoConvertBookPdf(normalBook, 1024).allowed).toBe(false);
  });

  it("submits PDF to sidecar, polls progress, saves EPUB while preserving Source PDF and PDF bookmark", async () => {
    const book = await createBook({
      title: "Archival Essays",
      authors: ["Mila Writer"],
      synopsis: "Essays",
      categories: [],
      source: "manual",
      format: "kindle",
      status: "reading",
      progressMode: "pages",
      isFavorite: false,
      currentPage: 0,
      percentComplete: 0,
      genre: "Essays",
      language: "id"
    });
    await saveEbookFile(book.id, "pdf", SAMPLE_PDF);
    await updateBook(book.id, {
      ebookFormat: "pdf",
      ebookFileName: "Archival Essays.pdf",
      ebookSizeBytes: SAMPLE_PDF.length,
      ebookBookmark: "7",
      ebookSourceLabel: "LibGen"
    });

    let pollCount = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer test-secret");

      if (url.endsWith("/v1/jobs") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ job_id: "remote-123", state: "QUEUED", detected_type: null }),
          { status: 202, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/v1/jobs/remote-123")) {
        pollCount += 1;
        if (pollCount === 1) {
          return new Response(
            JSON.stringify({
              job_id: "remote-123",
              state: "PROCESSING",
              detected_type: "SCANNED",
              progress: { phase: "processing:ocr", current: 3, total: 10 },
              pages: 10,
              error_code: null,
              error_message: null,
              download_url: null
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            job_id: "remote-123",
            state: "DONE",
            detected_type: "SCANNED",
            progress: { phase: "done", current: 10, total: 10 },
            pages: 10,
            error_code: null,
            error_message: null,
            download_url: "/v1/jobs/remote-123/result"
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/v1/jobs/remote-123/result")) {
        return new Response(SAMPLE_EPUB, {
          status: 200,
          headers: { "content-type": "application/epub+zip" }
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const started = await startPdfConversionJob({
      bookId: book.id,
      manual: false,
      fetchImpl: mockFetch,
      autoPoll: false
    });
    expect(started).not.toBeNull();
    expect(started?.remoteJobId).toBe("remote-123");
    expect(started?.status).toBe("queued");

    // First poll -> processing 3/10
    const mid = await syncPdfConversionJob(started!.id, undefined, {
      fetchImpl: mockFetch
    });
    expect(mid?.status).toBe("processing");
    expect(mid?.progressCurrent).toBe(3);
    expect(mid?.progressTotal).toBe(10);
    expect(mid?.detectedType).toBe("SCANNED");

    // Second poll -> DONE -> saves EPUB, keeps Source PDF, moves PDF bookmark to sourcePdfBookmark
    const done = await syncPdfConversionJob(started!.id, undefined, {
      fetchImpl: mockFetch
    });
    expect(done?.status).toBe("completed");
    expect(done?.book?.ebookFormat).toBe("epub");
    expect(done?.book?.ebookSourceLabel).toBe("LibGen · Converted from PDF");
    expect(done?.book?.sourcePdfFileName).toBe("Archival Essays.pdf");
    expect(done?.book?.sourcePdfSizeBytes).toBe(SAMPLE_PDF.length);
    expect(done?.book?.sourcePdfBookmark).toBe("7");
    expect(done?.book?.ebookBookmark).toBeUndefined();

    // Both binaries exist on disk
    expect((await readEbookFile(book.id, "epub"))?.buffer.equals(SAMPLE_EPUB)).toBe(true);
    expect((await readEbookFile(book.id, "pdf"))?.buffer.equals(SAMPLE_PDF)).toBe(true);

    const snap = await getLibrarySnapshot();
    const persistedBook = snap.books.find((b) => b.id === book.id);
    expect(persistedBook?.ebookFormat).toBe("epub");
    expect(persistedBook?.sourcePdfBookmark).toBe("7");

    // Listing conversion jobs after background completion still attaches updated Book for live UI
    const listed = await listUserConversionJobs(undefined, { syncActive: false });
    const completedEntry = listed.find((j) => j.id === started!.id);
    expect(completedEntry?.status).toBe("completed");
    expect(completedEntry?.book?.ebookFormat).toBe("epub");
    expect(completedEntry?.book?.sourcePdfFileName).toBe("Archival Essays.pdf");
  });

  it("cancels active conversion job and preserves Source PDF intact on failure", async () => {
    const book = await createBook({
      title: "Cancelable PDF",
      authors: ["Mila"],
      synopsis: "Test",
      categories: [],
      source: "manual",
      format: "kindle",
      status: "reading",
      progressMode: "pages",
      isFavorite: false,
      currentPage: 0,
      percentComplete: 0
    });
    await saveEbookFile(book.id, "pdf", SAMPLE_PDF);
    await updateBook(book.id, {
      ebookFormat: "pdf",
      ebookFileName: "Cancelable.pdf",
      ebookSizeBytes: SAMPLE_PDF.length
    });

    const deleteCalls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/jobs") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ job_id: "remote-cancel-1", state: "QUEUED" }),
          { status: 202, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/v1/jobs/remote-cancel-1") && init?.method === "DELETE") {
        deleteCalls.push(url);
        return new Response(
          JSON.stringify({ job_id: "remote-cancel-1", state: "CANCELED", cancel_requested: true }),
          { status: 202, headers: { "content-type": "application/json" } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const job = await startPdfConversionJob({
      bookId: book.id,
      manual: true,
      mode: "image",
      fetchImpl: mockFetch,
      autoPoll: false
    });
    expect(job?.mode).toBe("image");

    const canceled = await cancelPdfConversionForBook(book.id, undefined, {
      fetchImpl: mockFetch
    });
    expect(canceled?.status).toBe("canceled");
    expect(deleteCalls).toHaveLength(1);

    const latest = getLatestConversionJobForBook(book.id);
    expect(latest?.status).toBe("canceled");
    expect((await readEbookFile(book.id, "pdf"))?.buffer.equals(SAMPLE_PDF)).toBe(true);
  });
});
