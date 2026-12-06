import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadEbookWithCache } from "@/lib/ebook-cache";

function makeDeterministicPayload(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  // Start with %PDF-1.7 so payload looks realistic
  const header = new TextEncoder().encode("%PDF-1.7\n");
  bytes.set(header, 0);
  for (let i = header.length; i < size; i++) {
    bytes[i] = (i * 31 + 7) & 0xff;
  }
  return bytes;
}

describe("loadEbookWithCache (Chunked Range Reader Seam)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("downloads files >2 MB in 2 MB Range chunks, reports progress, and assembles exact bytes", async () => {
    const total = 5 * 1024 * 1024 + 1234; // ~5.001 MB -> 3 chunks (2MB + 2MB + ~1MB)
    const full = makeDeterministicPayload(total);
    const seenRanges: Array<string | null> = [];
    const progressCalls: Array<{ loaded: number; total: number }> = [];

    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range");
      seenRanges.push(range);
      const match = range?.match(/^bytes=(\d+)-(\d+)$/);
      if (!match) {
        return new Response(new Uint8Array(full), {
          status: 200,
          headers: { "Content-Length": String(total) }
        });
      }
      const start = Number(match[1]);
      const end = Math.min(total - 1, Number(match[2]));
      const slice = full.subarray(start, end + 1);
      return new Response(new Uint8Array(slice), {
        status: 206,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(slice.length),
          "Content-Range": `bytes ${start}-${end}/${total}`
        }
      });
    }) as typeof fetch;

    const result = await loadEbookWithCache({
      bookId: "book-large-pdf",
      format: "pdf",
      fileName: "large.pdf",
      sizeBytes: total,
      onProgress: (loaded, tot) => progressCalls.push({ loaded, total: tot }),
      retryDelaysMs: [0, 0, 0]
    });

    expect(result.fromCache).toBe(false);
    expect(seenRanges).toEqual([
      "bytes=0-2097151",
      "bytes=2097152-4194303",
      `bytes=4194304-${total - 1}`
    ]);
    expect(Buffer.from(result.buffer).equals(Buffer.from(full))).toBe(true);
    expect(progressCalls).toEqual([
      { loaded: 2097152, total },
      { loaded: 4194304, total },
      { loaded: total, total }
    ]);
  });

  it("retries a dropped mid-transfer chunk on TypeError Failed to fetch and completes", async () => {
    const total = 3 * 1024 * 1024; // 3 MB -> 2 chunks
    const full = makeDeterministicPayload(total);
    let secondChunkAttempts = 0;

    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range");
      const match = range?.match(/^bytes=(\d+)-(\d+)$/);
      const start = Number(match![1]);
      const end = Math.min(total - 1, Number(match![2]));

      if (start > 0) {
        secondChunkAttempts++;
        if (secondChunkAttempts <= 2) {
          throw new TypeError("Failed to fetch");
        }
      }

      const slice = full.subarray(start, end + 1);
      return new Response(new Uint8Array(slice), {
        status: 206,
        headers: {
          "Content-Length": String(slice.length),
          "Content-Range": `bytes ${start}-${end}/${total}`
        }
      });
    }) as typeof fetch;

    const result = await loadEbookWithCache({
      bookId: "book-retry-pdf",
      format: "pdf",
      sizeBytes: total,
      retryDelaysMs: [0, 0, 0]
    });

    expect(secondChunkAttempts).toBe(3);
    expect(Buffer.from(result.buffer).equals(Buffer.from(full))).toBe(true);
  });

  it("rejects truncated chunks and fails cleanly when retries are exhausted", async () => {
    const total = 3 * 1024 * 1024;
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("range");
      const match = range?.match(/^bytes=(\d+)-(\d+)$/);
      const start = Number(match![1]);
      const end = Math.min(total - 1, Number(match![2]));
      // Intentionally return truncated bytes (100 bytes instead of 2 MB)
      return new Response(new Uint8Array(100), {
        status: 206,
        headers: {
          "Content-Range": `bytes ${start}-${end}/${total}`
        }
      });
    }) as typeof fetch;

    await expect(
      loadEbookWithCache({
        bookId: "book-truncated",
        format: "pdf",
        sizeBytes: total,
        retryDelaysMs: [0, 0, 0]
      })
    ).rejects.toThrow(/incomplete|dropped|retry/i);
  });

  it("keeps files <= 2 MB on a single request without Range header", async () => {
    const total = 512 * 1024;
    const full = makeDeterministicPayload(total);
    const seenRanges: Array<string | null> = [];

    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenRanges.push(new Headers(init?.headers).get("range"));
      return new Response(new Uint8Array(full), {
        status: 200,
        headers: { "Content-Length": String(total) }
      });
    }) as typeof fetch;

    const result = await loadEbookWithCache({
      bookId: "book-small-epub",
      format: "epub",
      sizeBytes: total,
      retryDelaysMs: [0, 0, 0]
    });

    expect(seenRanges).toEqual([null]);
    expect(result.buffer.byteLength).toBe(total);
  });

  it("aborts immediately without retrying when AbortSignal is aborted", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async () => {
      controller.abort();
      throw new DOMException("Aborted", "AbortError");
    });
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(
      loadEbookWithCache({
        bookId: "book-abort",
        format: "pdf",
        sizeBytes: 5 * 1024 * 1024,
        signal: controller.signal,
        retryDelaysMs: [0, 0, 0]
      })
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry permanent 404 responses and surfaces server error text", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: "Stored ebook file could not be found." }), {
        status: 404,
        headers: { "Content-Type": "application/json" }
      })
    );
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(
      loadEbookWithCache({
        bookId: "book-missing",
        format: "pdf",
        sizeBytes: 5 * 1024 * 1024,
        retryDelaysMs: [0, 0, 0]
      })
    ).rejects.toThrow("Stored ebook file could not be found.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("passes ?format=epub or ?format=pdf to the ebook endpoint for dual-format books", async () => {
    const requestedUrls: string[] = [];
    const epubPayload = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
    const pdfPayload = makeDeterministicPayload(64);
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      const isPdf = url.includes("format=pdf");
      return new Response(
        Buffer.from(isPdf ? pdfPayload : epubPayload),
        {
          status: 200,
          headers: {
            "Content-Type": isPdf ? "application/pdf" : "application/epub+zip"
          }
        }
      );
    }) as typeof fetch;

    await loadEbookWithCache({
      bookId: "dual-book-1",
      format: "epub",
      fileName: "dual.epub",
      sizeBytes: epubPayload.byteLength,
      retryDelaysMs: [0]
    });
    await loadEbookWithCache({
      bookId: "dual-book-1",
      format: "pdf",
      fileName: "dual.pdf",
      sizeBytes: pdfPayload.byteLength,
      retryDelaysMs: [0]
    });

    expect(requestedUrls).toEqual([
      "/api/books/dual-book-1/ebook?format=epub",
      "/api/books/dual-book-1/ebook?format=pdf"
    ]);
  });
});
