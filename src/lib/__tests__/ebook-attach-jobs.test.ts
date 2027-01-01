import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getRemoteAttachJob,
  mapAttachError,
  resetAttachJobsForTests,
  startRemoteAttachJob
} from "@/lib/ebook-attach-jobs";
import { deleteEbookFile, readEbookFile, saveEbookFile } from "@/lib/ebook-storage";
import {
  WeLibCookieExpiredError,
  WeLibRateLimitError
} from "@/lib/ebook-sources/welib";
import {
  ZlibDownloadError,
  ZlibInvalidRefError,
  ZlibQuotaError
} from "@/lib/ebook-sources/zlib";
import {
  LibgenDownloadError,
  LibgenInvalidRefError
} from "@/lib/ebook-sources/libgen";
import type { Book } from "@/types/library";

vi.mock("@/lib/auth", () => ({
  requireSessionUser: vi.fn(async () => ({
    user: {
      id: "user-owner-mila",
      email: "mila@endpaper.local",
      username: "mila",
      displayName: "Mila",
      isOwner: true,
      hasPassword: true,
      googleConnected: false
    }
  }))
}));

vi.mock("@/lib/storage", () => ({
  getLibrarySnapshot: vi.fn(async () => ({
    books: [makeBook("book-route-1")],
    collections: [],
    journalPages: [],
    readingSessions: [],
    settings: {
      id: "default",
      yearlyGoal: 24,
      birthdayLetterSeen: true,
      theme: "paper",
      updatedAt: "2026-11-29T00:00:00.000Z"
    },
    storageMode: "local",
    aiConfigured: false
  })),
  updateBook: vi.fn(async (id: string, patch: Partial<Book>) => ({
    ...makeBook(id),
    ...patch
  }))
}));

import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import { getLibrarySnapshot, updateBook } from "@/lib/storage";
import {
  DELETE as ebookRouteDELETE,
  GET as ebookRouteGET,
  POST as ebookRoutePOST
} from "@/app/api/books/[id]/ebook/route";

function makeBook(id: string): Book {
  return {
    id,
    title: "Test Book",
    authors: ["Author"],
    synopsis: "Synopsis",
    categories: [],
    spineColor: "#2E5A44",
    spineTextColor: "#F4F2ED",
    status: "want_to_read",
    format: "kindle",
    isFavorite: false,
    isPersonalJournal: false,
    progressMode: "percent",
    currentPage: 0,
    percentComplete: 0,
    source: "ai_search",
    createdAt: "2026-11-29T00:00:00.000Z",
    updatedAt: "2026-11-29T00:00:00.000Z"
  };
}

async function waitForTerminalJob(jobId: string, bookId: string) {
  for (let i = 0; i < 50; i++) {
    const snap = getRemoteAttachJob(jobId, bookId);
    if (
      snap &&
      (snap.status === "completed" ||
        snap.status === "failed" ||
        snap.status === "cancelled")
    ) {
      return snap;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("Job did not reach terminal status in time");
}

describe("Async Ebook Attach Jobs Seam", () => {
  afterEach(() => {
    resetAttachJobsForTests();
    vi.restoreAllMocks();
  });

  it("rejects malformed sourceRef synchronously before queuing a job", () => {
    expect(() =>
      startRemoteAttachJob({
        bookId: "book-1",
        bookTitle: "Verity",
        bookFormat: "physical",
        source: "zlib",
        sourceRef: "zlib:not-valid"
      })
    ).toThrow(ZlibInvalidRefError);
  });

  it("returns queued job immediately for WeLib, tracks countdown stages, validates/saves, and completes with updated Book", async () => {
    const fakeEpub = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("valid-epub-payload")
    ]);
    const observedStages: string[] = [];

    let releaseCountdown!: () => void;
    const countdownGate = new Promise<void>((resolve) => {
      releaseCountdown = resolve;
    });

    const saveFile = vi.fn(async () => ({ sizeBytes: fakeEpub.length }));
    const updateBook = vi.fn(async (id: string, patch: Partial<Book>) => ({
      ...makeBook(id),
      ...patch
    }));

    const initial = startRemoteAttachJob({
      bookId: "book-welib-1",
      bookTitle: "The Alchemist",
      bookFormat: "physical",
      source: "welib",
      sourceRef: "welib:86aa9e675263d9b2a9400d56ae0565a9",
      sourceLabel: "WeLib · epub · 2.1 MB",
      deps: {
        resolveWelib: async (_md5, opts) => {
          opts?.onProgress?.({ stage: "fetching_token" });
          opts?.onProgress?.({ stage: "waiting_countdown", waitSeconds: 32 });
          await countdownGate;
          opts?.onProgress?.({ stage: "downloading" });
          return { buffer: fakeEpub, format: "epub", filename: "alchemist.epub" };
        },
        saveFile,
        updateBook
      }
    });

    expect(initial.status).toBe("queued");
    expect(initial.bookId).toBe("book-welib-1");

    // Wrong bookId cannot inspect this job
    expect(getRemoteAttachJob(initial.id, "other-book")).toBeNull();

    // Poll while countdown is active
    await new Promise((r) => setTimeout(r, 10));
    const mid = getRemoteAttachJob(initial.id, "book-welib-1");
    expect(mid?.status).toBe("waiting_countdown");
    expect(mid?.waitSeconds).toBe(32);
    expect(mid?.countdownEndsAt).toBeGreaterThan(Date.now() - 1000);
    observedStages.push(mid!.status);

    releaseCountdown();

    const done = await waitForTerminalJob(initial.id, "book-welib-1");
    expect(done.status).toBe("completed");
    expect(done.book?.ebookFormat).toBe("epub");
    expect(done.book?.ebookSizeBytes).toBe(fakeEpub.length);
    expect(done.book?.ebookSourceLabel).toBe("WeLib · epub · 2.1 MB");
    expect(done.book?.format).toBe("both");
    expect(saveFile).toHaveBeenCalledWith("book-welib-1", "epub", fakeEpub);
  });

  it("maps typed upstream errors accurately (429 quota, 503 captcha expired)", async () => {
    const quotaJob = startRemoteAttachJob({
      bookId: "book-q",
      bookTitle: "Verity",
      bookFormat: "kindle",
      source: "zlib",
      sourceRef: "zlib:116615290:f4b383",
      deps: {
        resolveZlib: async () => {
          throw new ZlibQuotaError("Z-Library daily download limit reached (10/10).");
        },
        saveFile: vi.fn(),
        updateBook: vi.fn()
      }
    });

    const quotaDone = await waitForTerminalJob(quotaJob.id, "book-q");
    expect(quotaDone.status).toBe("failed");
    expect(quotaDone.errorStatus).toBe(429);
    expect(quotaDone.error).toContain("daily download limit");

    const captchaJob = startRemoteAttachJob({
      bookId: "book-c",
      bookTitle: "The Alchemist",
      bookFormat: "kindle",
      source: "welib",
      sourceRef: "welib:86aa9e675263d9b2a9400d56ae0565a9",
      deps: {
        resolveWelib: async () => {
          throw new WeLibCookieExpiredError(
            "WeLib session cookie expired. Re-export WELIB_COOKIE."
          );
        },
        saveFile: vi.fn(),
        updateBook: vi.fn()
      }
    });

    const captchaDone = await waitForTerminalJob(captchaJob.id, "book-c");
    expect(captchaDone.status).toBe("failed");
    expect(captchaDone.errorStatus).toBe(503);
    expect(captchaDone.error).toContain("WELIB_COOKIE");
  });

  it("prevents a superseded older job from overwriting a newer attach for the same bookId", async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    const fakePdf = Buffer.from("%PDF-1.7\nhello-world-pdf");
    const saveFile = vi.fn(async () => ({ sizeBytes: fakePdf.length }));
    const updateBook = vi.fn(async (id: string, patch: Partial<Book>) => ({
      ...makeBook(id),
      ...patch
    }));

    const first = startRemoteAttachJob({
      bookId: "book-race",
      bookTitle: "Race Book",
      bookFormat: "kindle",
      source: "zlib",
      sourceRef: "zlib:111111:aaaaaa",
      deps: {
        resolveZlib: async () => {
          await firstGate;
          return { buffer: fakePdf, format: "pdf", filename: "first.pdf" };
        },
        saveFile,
        updateBook
      }
    });

    const second = startRemoteAttachJob({
      bookId: "book-race",
      bookTitle: "Race Book",
      bookFormat: "kindle",
      source: "zlib",
      sourceRef: "zlib:222222:bbbbbb",
      deps: {
        resolveZlib: async () => ({
          buffer: fakePdf,
          format: "pdf",
          filename: "second.pdf"
        }),
        saveFile,
        updateBook
      }
    });

    const secondDone = await waitForTerminalJob(second.id, "book-race");
    expect(secondDone.status).toBe("completed");
    expect(secondDone.book?.ebookFileName).toBe("second.pdf");

    releaseFirst();
    const firstDone = await waitForTerminalJob(first.id, "book-race");
    expect(firstDone.status).toBe("failed");
    expect(firstDone.error).toBe("Superseded by a newer ebook download.");
    expect(firstDone.message).toBe("Superseded by a newer ebook download.");
    // saveFile and updateBook must only have been called once (for the second job)
    expect(saveFile).toHaveBeenCalledTimes(1);
    expect(updateBook).toHaveBeenCalledTimes(1);
  });

  it("classifies upstream AbortError without user cancellation as failed (not cancelled)", async () => {
    let signalWasAborted = false;
    const timeoutJob = startRemoteAttachJob({
      bookId: "book-upstream-timeout",
      bookTitle: "Timed Out Book",
      bookFormat: "kindle",
      source: "zlib",
      sourceRef: "zlib:116615290:f4b383",
      deps: {
        resolveZlib: async (_ref, opts) => {
          signalWasAborted = Boolean(opts?.signal?.aborted);
          throw new DOMException("The operation was aborted.", "AbortError");
        },
        saveFile: vi.fn(),
        updateBook: vi.fn()
      }
    });

    const done = await waitForTerminalJob(timeoutJob.id, "book-upstream-timeout");
    expect(signalWasAborted).toBe(false);
    expect(done.status).toBe("failed");
    expect(done.errorStatus).toBe(504);
    expect(done.error).toMatch(/timed out/i);
    expect(done.message).toMatch(/timed out/i);
  });

  it("maps ZlibDownloadError to 502 and magic-byte validation failure to 400", async () => {
    expect(mapAttachError(new ZlibDownloadError("CDN timeout"))).toEqual({
      message: "CDN timeout",
      status: 502
    });
    expect(
      mapAttachError(
        new WeLibRateLimitError("Free accounts can download up to 1 file per hour.")
      )
    ).toEqual({
      message: "Free accounts can download up to 1 file per hour.",
      status: 429
    });

    const badBytesJob = startRemoteAttachJob({
      bookId: "book-bad-magic",
      bookTitle: "Bad Magic",
      bookFormat: "kindle",
      source: "zlib",
      sourceRef: "zlib:116615290:f4b383",
      deps: {
        resolveZlib: async () => ({
          buffer: Buffer.from("<html>not an epub file</html>"),
          format: "epub",
          filename: "broken.epub"
        }),
        saveFile: saveEbookFile,
        updateBook: vi.fn()
      }
    });

    const done = await waitForTerminalJob(badBytesJob.id, "book-bad-magic");
    expect(done.status).toBe("failed");
    expect(done.errorStatus).toBe(400);
    expect(done.error).toMatch(/valid EPUB/i);
  });

  it("prunes terminal jobs older than 15 minutes", async () => {
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(1_000_000);

    const job = startRemoteAttachJob({
      bookId: "book-ttl",
      bookTitle: "TTL Book",
      bookFormat: "kindle",
      source: "zlib",
      sourceRef: "zlib:116615290:f4b383",
      deps: {
        resolveZlib: async () => {
          throw new ZlibDownloadError("upstream down");
        },
        saveFile: vi.fn(),
        updateBook: vi.fn()
      }
    });

    const terminal = await waitForTerminalJob(job.id, "book-ttl");
    expect(terminal.status).toBe("failed");
    expect(getRemoteAttachJob(job.id, "book-ttl")).not.toBeNull();

    // Advance past 15-minute TTL
    nowSpy.mockReturnValue(1_000_000 + 16 * 60 * 1000);
    expect(getRemoteAttachJob(job.id, "book-ttl")).toBeNull();
  });

  it("route POST returns 202 for connectors, 403 for unapproved legacy URLs, and GET ?jobId enforces auth & bookId scope", async () => {
    const authMock = vi.mocked(requireSessionUser);
    authMock.mockResolvedValue({
      user: {
        id: "user-owner-mila",
        email: "mila@endpaper.local",
        username: "mila",
        displayName: "Mila",
        isOwner: true,
        hasPassword: true,
        googleConnected: false
      }
    });

    // 1. Blocked internal/insecure remoteUrl rejected with 403
    const legacyReq = new Request("http://localhost:3000/api/books/book-route-1/ebook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        remoteUrl: "https://127.0.0.1/internal-secret.epub",
        format: "epub"
      })
    });
    const legacyRes = await ebookRoutePOST(legacyReq, {
      params: Promise.resolve({ id: "book-route-1" })
    });
    expect(legacyRes.status).toBe(403);

    // 2. Connector POST returns 202 Accepted immediately with job snapshot
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response("", { status: 500 })) as typeof fetch;
    try {
      const connReq = new Request("http://localhost:3000/api/books/book-route-1/ebook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: "zlib",
          sourceRef: "zlib:116615290:f4b383",
          format: "epub"
        })
      });
      const connRes = await ebookRoutePOST(connReq, {
        params: Promise.resolve({ id: "book-route-1" })
      });
      expect(connRes.status).toBe(202);
      const { job } = (await connRes.json()) as { job: { id: string; bookId: string } };
      expect(job.bookId).toBe("book-route-1");

      // 3. GET ?jobId with matching bookId returns 200
      const pollRes = await ebookRouteGET(
        new Request(`http://localhost:3000/api/books/book-route-1/ebook?jobId=${job.id}`),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(pollRes.status).toBe(200);

      // 4. GET ?jobId with mismatched bookId or unknown jobId returns 404 with clean download phrasing
      const wrongBookRes = await ebookRouteGET(
        new Request(`http://localhost:3000/api/books/other-book/ebook?jobId=${job.id}`),
        { params: Promise.resolve({ id: "other-book" }) }
      );
      expect(wrongBookRes.status).toBe(404);

      const missingJobRes = await ebookRouteGET(
        new Request("http://localhost:3000/api/books/book-route-1/ebook?jobId=job-does-not-exist"),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(missingJobRes.status).toBe(404);
      const missingJobBody = await missingJobRes.json();
      expect(missingJobBody.error).toBe("Ebook download not found.");

      // 5. GET ?jobId unauthenticated returns 401
      authMock.mockResolvedValueOnce({
        response: NextResponse.json({ error: "Unauthorized" }, { status: 401 })
      });
      const unauthRes = await ebookRouteGET(
        new Request(`http://localhost:3000/api/books/book-route-1/ebook?jobId=${job.id}`),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(unauthRes.status).toBe(401);

      // 6. LibGen connector POST returns 202 Accepted
      const libgenReq = new Request("http://localhost:3000/api/books/book-route-1/ebook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: "libgen",
          sourceRef: "libgen:17ba04c1dd9cde1eb29d31d88e8696d8",
          format: "epub"
        })
      });
      const libgenRes = await ebookRoutePOST(libgenReq, {
        params: Promise.resolve({ id: "book-route-1" })
      });
      expect(libgenRes.status).toBe(202);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rejects malformed libgen sourceRef synchronously before queuing a job", () => {
    expect(() =>
      startRemoteAttachJob({
        bookId: "book-libgen-bad",
        bookTitle: "Verity",
        bookFormat: "physical",
        source: "libgen",
        sourceRef: "libgen:not-an-md5"
      })
    ).toThrow(LibgenInvalidRefError);
  });

  it("returns a queued job for libgen, streams live progress, resolves through the connector, and completes", async () => {
    const fakeEpub = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    let observedProgressMsg = "";
    let releaseDownload!: () => void;
    const downloadGate = new Promise<void>((resolve) => {
      releaseDownload = resolve;
    });
    const resolveLibgen = vi.fn(
      async (
        _ref: string,
        opts?: {
          onProgress?: (ev: {
            receivedBytes: number;
            totalBytes?: number;
            speedBytesPerSec: number;
          }) => void;
        }
      ) => {
        opts?.onProgress?.({
          receivedBytes: 2 * 1024 * 1024,
          totalBytes: 10 * 1024 * 1024,
          speedBytesPerSec: 500 * 1024
        });
        await downloadGate;
        return {
          buffer: fakeEpub,
          format: "epub" as const,
          filename: "libgen-17ba04c1dd9cde1eb29d31d88e8696d8.epub"
        };
      }
    );
    const saveFile = vi.fn(async () => ({ sizeBytes: fakeEpub.length }));
    const updateBook = vi.fn(async (id: string, patch: Partial<Book>) => ({
      ...makeBook(id),
      ...patch
    }));

    const job = startRemoteAttachJob({
      bookId: "book-libgen-1",
      bookTitle: "Verity",
      bookFormat: "physical",
      source: "libgen",
      sourceRef: "libgen:17ba04c1dd9cde1eb29d31d88e8696d8",
      deps: {
        resolveLibgen,
        saveFile,
        updateBook
      }
    });

    expect(job.status).toBe("queued");
    await vi.waitFor(() => {
      const snap = getRemoteAttachJob(job.id, "book-libgen-1");
      expect(snap?.message).toContain("2.0 / 10.0 MB");
      observedProgressMsg = snap?.message || "";
    });
    expect(observedProgressMsg).toContain("500 KB/s");
    releaseDownload();

    const terminal = await waitForTerminalJob(job.id, "book-libgen-1");
    expect(terminal.status).toBe("completed");
    expect(resolveLibgen).toHaveBeenCalledWith(
      "libgen:17ba04c1dd9cde1eb29d31d88e8696d8",
      expect.objectContaining({ onProgress: expect.any(Function) })
    );
    expect(saveFile).toHaveBeenCalledTimes(1);
    expect(updateBook).toHaveBeenCalledTimes(1);
  });

  it("maps LibgenDownloadError to 502, LibgenInvalidRefError to 400, and size-limit errors to 413", () => {
    expect(mapAttachError(new LibgenDownloadError("CDN unreachable"))).toEqual({
      message: "CDN unreachable",
      status: 502
    });
    expect(mapAttachError(new LibgenInvalidRefError("bad ref"))).toEqual({
      message: "bad ref",
      status: 400
    });
    expect(
      mapAttachError(new Error("Remote ebook exceeds the 150 MB size limit."))
    ).toEqual({
      message: "Remote ebook exceeds the 150 MB size limit.",
      status: 413
    });
  });

  it("forwards optional language to updateBook and omits it when unset", async () => {
    const fakeEpub = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("valid-epub-lang-test")
    ]);
    const saveFile = vi.fn(async () => ({ sizeBytes: fakeEpub.length }));
    const updateBook = vi.fn(async (id: string, patch: Partial<Book>) => ({
      ...makeBook(id),
      ...patch
    }));

    const withLang = startRemoteAttachJob({
      bookId: "book-lang-de",
      bookTitle: "Der Alchemist",
      bookFormat: "kindle",
      source: "zlib",
      sourceRef: "zlib:111111:aaaaaa",
      language: "de",
      deps: {
        resolveZlib: async () => ({
          buffer: fakeEpub,
          format: "epub",
          filename: "alchemist.epub"
        }),
        saveFile,
        updateBook
      }
    });
    const doneWithLang = await waitForTerminalJob(withLang.id, "book-lang-de");
    expect(doneWithLang.status).toBe("completed");
    expect(updateBook).toHaveBeenCalledWith(
      "book-lang-de",
      expect.objectContaining({ language: "de" }),
      undefined
    );

    updateBook.mockClear();
    const withoutLang = startRemoteAttachJob({
      bookId: "book-lang-none",
      bookTitle: "Mystery",
      bookFormat: "kindle",
      source: "zlib",
      sourceRef: "zlib:222222:bbbbbb",
      deps: {
        resolveZlib: async () => ({
          buffer: fakeEpub,
          format: "epub",
          filename: "mystery.epub"
        }),
        saveFile,
        updateBook
      }
    });
    const doneWithoutLang = await waitForTerminalJob(
      withoutLang.id,
      "book-lang-none"
    );
    expect(doneWithoutLang.status).toBe("completed");
    const patchArg = updateBook.mock.calls[0]?.[1] as Record<string, unknown>;
    expect("language" in patchArg).toBe(false);
  });

  describe("Unified byte-progress & SSRF-guarded async remote_url route integration", () => {
    const originalEnv = { ...process.env };
    const originalFetch = globalThis.fetch;
    let tempDir = "";

    const makeChunkedStream = (
      chunks: Uint8Array[],
      delayMs = 0,
      onFirstChunkSent?: () => void
    ) => {
      let i = 0;
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (i >= chunks.length) {
            controller.close();
            return;
          }
          if (i > 0 && delayMs > 0) {
            await new Promise((r) => setTimeout(r, delayMs));
          }
          controller.enqueue(chunks[i]);
          if (i === 0) onFirstChunkSent?.();
          i++;
        }
      });
    };

    afterEach(async () => {
      process.env = { ...originalEnv };
      globalThis.fetch = originalFetch;
      await deleteEbookFile("book-route-1");
      if (tempDir) {
        await fs.rm(tempDir, { recursive: true, force: true });
        tempDir = "";
      }
    });

    it("returns 202 Accepted for approved legal & Personal OPDS remoteUrl and streams byte metrics with and without Content-Length", async () => {
      const c1 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
      const c2 = new Uint8Array(4096).fill(11);
      const total = c1.length + c2.length;

      vi.mocked(requireSessionUser).mockResolvedValue({
        user: {
          id: "user-owner-mila",
          email: "mila@endpaper.local",
          username: "mila",
          displayName: "Mila",
          isOwner: true,
          hasPassword: true,
          googleConnected: false
        }
      });
      vi.mocked(getLibrarySnapshot).mockResolvedValue({
        books: [makeBook("book-route-1")],
        collections: [],
        journalPages: [],
        readerAnnotations: [],
        readingSessions: [],
        settings: {
          id: "default",
          yearlyGoal: 24,
          birthdayLetterSeen: true,
          theme: "paper",
          opdsUrl: "http://127.0.0.1:4199/opds",
          updatedAt: "2026-11-29T00:00:00.000Z"
        },
        storageMode: "local",
        aiConfigured: false
      });

      let releaseSecondChunk!: () => void;
      const chunkGate = new Promise<void>((r) => {
        releaseSecondChunk = r;
      });
      globalThis.fetch = vi.fn(async () => {
        let i = 0;
        const stream = new ReadableStream<Uint8Array>({
          async pull(controller) {
            if (i === 0) {
              i++;
              controller.enqueue(c1);
              return;
            }
            if (i === 1) {
              i++;
              await chunkGate;
              controller.enqueue(c2);
              return;
            }
            controller.close();
          }
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-length": String(total) }
        });
      }) as typeof fetch;

      // 1. Legal open-access URL with Content-Length
      const postRes = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remoteUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
            format: "epub",
            sourceLabel: "Project Gutenberg"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(postRes.status).toBe(202);
      const { job: initial } = (await postRes.json()) as {
        job: {
          id: string;
          source: string;
          bookTitle: string;
          userId?: string;
          receivedBytes: number;
          speedBytesPerSec: number;
        };
      };
      expect(initial.source).toBe("remote_url");
      expect(initial.bookTitle).toBe("Test Book");
      expect(initial.userId).toBe("user-owner-mila");
      expect(initial.receivedBytes).toBe(0);

      // Mid-stream poll shows chunk 1 byte progression + percent + speed
      await vi.waitFor(async () => {
        const pollRes = await ebookRouteGET(
          new Request(
            `http://localhost:3000/api/books/book-route-1/ebook?jobId=${initial.id}`
          ),
          { params: Promise.resolve({ id: "book-route-1" }) }
        );
        expect(pollRes.status).toBe(200);
        const { job: mid } = await pollRes.json();
        expect(mid.status).toBe("downloading");
        expect(mid.receivedBytes).toBe(c1.length);
        expect(mid.totalBytes).toBe(total);
        expect(mid.percent).toBe(Math.round((c1.length / total) * 100));
        expect(mid.speedBytesPerSec).toBeGreaterThan(0);
      });

      releaseSecondChunk();
      const doneLegal = await waitForTerminalJob(initial.id, "book-route-1");
      expect(doneLegal.status).toBe("completed");
      expect(doneLegal.receivedBytes).toBe(total);
      expect(doneLegal.totalBytes).toBe(total);
      expect(doneLegal.percent).toBe(100);
      expect(doneLegal.book?.ebookFormat).toBe("epub");

      // 2. Personal OPDS origin match WITHOUT Content-Length (indeterminate)
      globalThis.fetch = vi.fn(async () => {
        return new Response(makeChunkedStream([c1, c2]), { status: 200 });
      }) as typeof fetch;

      const opdsRes = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remoteUrl: "http://127.0.0.1:4199/books/personal.epub",
            format: "epub",
            sourceLabel: "Personal OPDS"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(opdsRes.status).toBe(202);
      const { job: opdsInitial } = await opdsRes.json();
      const doneOpds = await waitForTerminalJob(opdsInitial.id, "book-route-1");
      expect(doneOpds.status).toBe("completed");
      expect(doneOpds.receivedBytes).toBe(total);
      expect(doneOpds.totalBytes).toBeUndefined();
      expect(doneOpds.percent).toBeUndefined();
      expect(doneOpds.book?.ebookSourceLabel).toBe("Personal OPDS");
    });

    it("enforces SSRF and format guards on remoteUrl (blocked hosts, mismatched OPDS origin, oversized payload, invalid magic bytes)", async () => {
      vi.mocked(requireSessionUser).mockResolvedValue({
        user: {
          id: "user-owner-mila",
          email: "mila@endpaper.local",
          username: "mila",
          displayName: "Mila",
          isOwner: true,
          hasPassword: true,
          googleConnected: false
        }
      });
      vi.mocked(getLibrarySnapshot).mockResolvedValue({
        books: [makeBook("book-route-1")],
        collections: [],
        journalPages: [],
        readerAnnotations: [],
        readingSessions: [],
        settings: {
          id: "default",
          yearlyGoal: 24,
          birthdayLetterSeen: true,
          theme: "paper",
          opdsUrl: "http://127.0.0.1:4199/opds",
          updatedAt: "2026-11-29T00:00:00.000Z"
        },
        storageMode: "local",
        aiConfigured: false
      });

      // Blocked metadata host & mismatched OPDS origin fail synchronously with 403
      const metadataRes = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remoteUrl: "http://169.254.169.254/latest/meta-data/",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(metadataRes.status).toBe(403);

      const wrongOpdsRes = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remoteUrl: "http://127.0.0.1:9999/books/other.epub",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(wrongOpdsRes.status).toBe(403);

      // Public URL redirecting to private loopback host -> 202 -> job fails with 403
      globalThis.fetch = vi.fn(async () => {
        return new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1:8080/internal-payload.epub" }
        });
      }) as typeof fetch;
      const redirectPost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remoteUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(redirectPost.status).toBe(202);
      const { job: redirectJob } = await redirectPost.json();
      const redirectDone = await waitForTerminalJob(redirectJob.id, "book-route-1");
      expect(redirectDone.status).toBe("failed");
      expect(redirectDone.errorStatus).toBe(403);

      // Oversized payload -> 202 -> job fails with 413
      globalThis.fetch = vi.fn(async () => {
        return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
          status: 200,
          headers: { "content-length": String(151 * 1024 * 1024) }
        });
      }) as typeof fetch;
      const hugePost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remoteUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(hugePost.status).toBe(202);
      const { job: hugeJob } = await hugePost.json();
      const hugeDone = await waitForTerminalJob(hugeJob.id, "book-route-1");
      expect(hugeDone.status).toBe("failed");
      expect(hugeDone.errorStatus).toBe(413);

      // Invalid magic bytes -> 202 -> job fails with 400
      globalThis.fetch = vi.fn(async () => {
        return new Response("<html>not an epub</html>", { status: 200 });
      }) as typeof fetch;
      const badMagicPost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remoteUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(badMagicPost.status).toBe(202);
      const { job: badMagicJob } = await badMagicPost.json();
      const badMagicDone = await waitForTerminalJob(
        badMagicJob.id,
        "book-route-1"
      );
      expect(badMagicDone.status).toBe("failed");
      expect(badMagicDone.errorStatus).toBe(400);
    });

    it("streams byte metrics through Z-Library, WeLib, and LibGen route jobs and enforces per-user ownership on GET", async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "route-jobs-"));
      process.env.ZLIB_EMAIL = "reader@example.com";
      process.env.ZLIB_PASSWORD = "secret";
      const sessionPath = path.join(tempDir, "zlib-session.json");
      process.env.ZLIB_SESSION_CACHE_PATH = sessionPath;
      await fs.writeFile(
        sessionPath,
        JSON.stringify({
          userid: "11",
          userkey: "key-11",
          domain: "https://z-lib.gd",
          email: "reader@example.com",
          savedAt: Date.now(),
          expiresAt: Date.now() + 3600_000
        })
      );
      process.env.WELIB_COOKIE = "session=valid_cookie";
      process.env.LIBGEN_DOMAIN = "https://libgen.li";

      const c1 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
      const c2 = new Uint8Array(1024).fill(3);
      const total = c1.length + c2.length;

      vi.mocked(requireSessionUser).mockResolvedValue({
        user: {
          id: "user-owner-mila",
          email: "mila@endpaper.local",
          username: "mila",
          displayName: "Mila",
          isOwner: true,
          hasPassword: true,
          googleConnected: false
        }
      });

      // Z-Library with Content-Length
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/eapi/user/profile")) {
          return new Response(
            JSON.stringify({
              success: 1,
              user: { downloads_today: 1, downloads_limit: 10 }
            }),
            { status: 200 }
          );
        }
        if (url.includes("/eapi/book/116615290/f4b383/file")) {
          return new Response(
            JSON.stringify({
              success: 1,
              file: {
                downloadLink: "https://cdl.ncdn.ec/dl/verity.epub",
                extension: "epub",
                description: "Verity"
              }
            }),
            { status: 200 }
          );
        }
        if (url.startsWith("https://cdl.ncdn.ec/")) {
          return new Response(makeChunkedStream([c1, c2]), {
            status: 200,
            headers: { "content-length": String(total) }
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const zlibPost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: "zlib",
            sourceRef: "zlib:116615290:f4b383",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(zlibPost.status).toBe(202);
      const { job: zlibJob } = await zlibPost.json();
      const zlibDone = await waitForTerminalJob(zlibJob.id, "book-route-1");
      expect(zlibDone.status).toBe("completed");
      expect(zlibDone.receivedBytes).toBe(total);
      expect(zlibDone.totalBytes).toBe(total);
      expect(zlibDone.percent).toBe(100);
      expect(zlibDone.userId).toBe("user-owner-mila");

      // Another userId cannot read this job even if book lookup succeeded
      expect(
        getRemoteAttachJob(zlibJob.id, "book-route-1", "user-intruder")
      ).toBeNull();
      vi.mocked(requireSessionUser).mockResolvedValueOnce({
        user: {
          id: "user-intruder",
          email: "intruder@endpaper.local",
          username: "intruder",
          displayName: "Intruder",
          isOwner: false,
          hasPassword: true,
          googleConnected: false
        }
      });
      const intruderGet = await ebookRouteGET(
        new Request(
          `http://localhost:3000/api/books/book-route-1/ebook?jobId=${zlibJob.id}`
        ),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(intruderGet.status).toBe(404);

      // WeLib without Content-Length (indeterminate)
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/md5/")) {
          return new Response(
            `<script>document.cookie = 'download_token=TOK123456;path=/';</script>`,
            { status: 200 }
          );
        }
        if (url.includes("/slow_download/")) {
          return new Response(
            `<a href="https://y-cdn-y.com/hs7/file.epub">Download now</a>`,
            { status: 200 }
          );
        }
        if (url.startsWith("https://y-cdn-y.com/")) {
          return new Response(makeChunkedStream([c1, c2]), { status: 200 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const welibPost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: "welib",
            sourceRef: "welib:86aa9e675263d9b2a9400d56ae0565a9",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(welibPost.status).toBe(202);
      const { job: welibJob } = await welibPost.json();
      const welibDone = await waitForTerminalJob(welibJob.id, "book-route-1");
      expect(welibDone.status).toBe("completed");
      expect(welibDone.receivedBytes).toBe(total);
      expect(welibDone.totalBytes).toBeUndefined();
      expect(welibDone.percent).toBeUndefined();

      // LibGen with Content-Length
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/ads.php?md5=")) {
          return new Response(
            `<a href="get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&amp;key=KEY1">dl</a>`,
            { status: 200 }
          );
        }
        if (url.startsWith("https://libgen.li/get.php?")) {
          return new Response(null, {
            status: 302,
            headers: {
              location:
                "https://cdn2.booksdl.lc/get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&key=KEY1"
            }
          });
        }
        if (url.startsWith("https://cdn2.booksdl.lc/")) {
          return new Response(makeChunkedStream([c1, c2]), {
            status: 200,
            headers: { "content-length": String(total) }
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const libgenPost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: "libgen",
            sourceRef: "libgen:17ba04c1dd9cde1eb29d31d88e8696d8",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(libgenPost.status).toBe(202);
      const { job: libgenJob } = await libgenPost.json();
      const libgenDone = await waitForTerminalJob(
        libgenJob.id,
        "book-route-1"
      );
      expect(libgenDone.status).toBe("completed");
      expect(libgenDone.receivedBytes).toBe(total);
      expect(libgenDone.totalBytes).toBe(total);
      expect(libgenDone.percent).toBe(100);
    });

    it("DELETE ?jobId aborts mid-stream cleanly with zero saved files, preserves Book, enforces ownership, and keeps DELETE without jobId working", async () => {
      const c1 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
      const c2 = new Uint8Array(2048).fill(9);
      const total = c1.length + c2.length;

      vi.mocked(requireSessionUser).mockResolvedValue({
        user: {
          id: "user-owner-mila",
          email: "mila@endpaper.local",
          username: "mila",
          displayName: "Mila",
          isOwner: true,
          hasPassword: true,
          googleConnected: false
        }
      });
      vi.mocked(getLibrarySnapshot).mockResolvedValue({
        books: [makeBook("book-route-1")],
        collections: [],
        journalPages: [],
        readerAnnotations: [],
        readingSessions: [],
        settings: {
          id: "default",
          yearlyGoal: 24,
          birthdayLetterSeen: true,
          theme: "paper",
          updatedAt: "2026-11-29T00:00:00.000Z"
        },
        storageMode: "local",
        aiConfigured: false
      });
      vi.mocked(updateBook).mockClear();

      let capturedSignal: AbortSignal | null | undefined;
      let streamCancelled = false;
      let releaseSecondChunk!: () => void;
      const chunkGate = new Promise<void>((r) => {
        releaseSecondChunk = r;
      });

      globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        capturedSignal = init?.signal;
        let i = 0;
        const stream = new ReadableStream<Uint8Array>({
          async pull(controller) {
            if (i === 0) {
              i++;
              controller.enqueue(c1);
              return;
            }
            if (i === 1) {
              i++;
              await chunkGate;
              controller.enqueue(c2);
              return;
            }
            controller.close();
          },
          cancel() {
            streamCancelled = true;
          }
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-length": String(total) }
        });
      }) as typeof fetch;

      const postRes = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remoteUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
            format: "epub",
            sourceLabel: "Project Gutenberg"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(postRes.status).toBe(202);
      const { job } = (await postRes.json()) as { job: { id: string } };

      await vi.waitFor(async () => {
        const pollRes = await ebookRouteGET(
          new Request(
            `http://localhost:3000/api/books/book-route-1/ebook?jobId=${job.id}`
          ),
          { params: Promise.resolve({ id: "book-route-1" }) }
        );
        const { job: mid } = await pollRes.json();
        expect(mid.status).toBe("downloading");
        expect(mid.receivedBytes).toBe(c1.length);
      });

      expect(capturedSignal?.aborted).toBe(false);

      // User B attempting to cancel User A's job returns 404 without affecting transfer
      vi.mocked(requireSessionUser).mockResolvedValueOnce({
        user: {
          id: "user-intruder",
          email: "intruder@endpaper.local",
          username: "intruder",
          displayName: "Intruder",
          isOwner: false,
          hasPassword: true,
          googleConnected: false
        }
      });
      const intruderCancelRes = await ebookRouteDELETE(
        new Request(
          `http://localhost:3000/api/books/book-route-1/ebook?jobId=${job.id}`,
          { method: "DELETE" }
        ),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(intruderCancelRes.status).toBe(404);
      expect((await intruderCancelRes.json()).error).toBe(
        "Ebook download not found."
      );
      expect(capturedSignal?.aborted).toBe(false);

      // Owner cancels mid-stream
      const cancelRes = await ebookRouteDELETE(
        new Request(
          `http://localhost:3000/api/books/book-route-1/ebook?jobId=${job.id}`,
          { method: "DELETE" }
        ),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(cancelRes.status).toBe(200);
      const { job: cancelledJob } = await cancelRes.json();
      expect(cancelledJob.status).toBe("cancelled");
      expect(capturedSignal?.aborted).toBe(true);

      await vi.waitFor(() => {
        expect(streamCancelled).toBe(true);
      });
      releaseSecondChunk();
      await new Promise((r) => setTimeout(r, 20));

      // Status stays "cancelled" and zero files or book mutations occurred
      const afterGet = await ebookRouteGET(
        new Request(
          `http://localhost:3000/api/books/book-route-1/ebook?jobId=${job.id}`
        ),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(afterGet.status).toBe(200);
      const { job: finalJob } = await afterGet.json();
      expect(finalJob.status).toBe("cancelled");
      expect(await readEbookFile("book-route-1", "epub")).toBeNull();
      expect(updateBook).not.toHaveBeenCalled();

      // Existing DELETE without jobId still removes an attached ebook
      await saveEbookFile(
        "book-route-1",
        "epub",
        Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
      );
      expect(await readEbookFile("book-route-1", "epub")).not.toBeNull();

      const deleteFileRes = await ebookRouteDELETE(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "DELETE"
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(deleteFileRes.status).toBe(200);
      const deleteData = await deleteFileRes.json();
      expect(deleteData.book).toBeDefined();
      expect(await readEbookFile("book-route-1", "epub")).toBeNull();
      expect(updateBook).toHaveBeenCalledTimes(1);
    });

    it("POST { retryJobId } recovers failed downloads from server-stored metadata, rejects non-failed jobs with 409, ignores client overrides, and returns 404 cross-user", async () => {
      const c1 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
      const c2 = new Uint8Array(1024).fill(7);
      const total = c1.length + c2.length;

      vi.mocked(requireSessionUser).mockResolvedValue({
        user: {
          id: "user-owner-mila",
          email: "mila@endpaper.local",
          username: "mila",
          displayName: "Mila",
          isOwner: true,
          hasPassword: true,
          googleConnected: false
        }
      });
      vi.mocked(getLibrarySnapshot).mockResolvedValue({
        books: [makeBook("book-route-1")],
        collections: [],
        journalPages: [],
        readerAnnotations: [],
        readingSessions: [],
        settings: {
          id: "default",
          yearlyGoal: 24,
          birthdayLetterSeen: true,
          theme: "paper",
          updatedAt: "2026-11-29T00:00:00.000Z"
        },
        storageMode: "local",
        aiConfigured: false
      });

      let attempt = 0;
      const requestedUrls: string[] = [];
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        attempt++;
        if (attempt === 1) {
          return new Response("upstream error", { status: 502 });
        }
        return new Response(makeChunkedStream([c1, c2]), {
          status: 200,
          headers: { "content-length": String(total) }
        });
      }) as typeof fetch;

      // 1. Initial transfer fails on attempt 1
      const firstPost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remoteUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
            format: "epub",
            sourceLabel: "Project Gutenberg",
            fileName: "pride-and-prejudice.epub",
            language: "en"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(firstPost.status).toBe(202);
      const { job: failedJob } = await firstPost.json();
      const terminalFailed = await waitForTerminalJob(failedJob.id, "book-route-1");
      expect(terminalFailed.status).toBe("failed");

      // 2. User B attempting to retry User A's job receives 404
      vi.mocked(requireSessionUser).mockResolvedValueOnce({
        user: {
          id: "user-intruder",
          email: "intruder@endpaper.local",
          username: "intruder",
          displayName: "Intruder",
          isOwner: false,
          hasPassword: true,
          googleConnected: false
        }
      });
      const intruderRetryRes = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ retryJobId: failedJob.id })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(intruderRetryRes.status).toBe(404);
      expect((await intruderRetryRes.json()).error).toBe("Ebook download not found.");

      // 3. Owner retries failed job; malicious client remoteUrl in payload is ignored
      const retryRes = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            retryJobId: failedJob.id,
            remoteUrl: "https://evil.example/hijack.epub",
            sourceLabel: "Hijacked"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(retryRes.status).toBe(202);
      const { job: retriedJob } = await retryRes.json();
      expect(retriedJob.id).not.toBe(failedJob.id);

      const retriedDone = await waitForTerminalJob(retriedJob.id, "book-route-1");
      expect(retriedDone.status).toBe("completed");
      expect(retriedDone.book?.ebookSourceLabel).toBe("Project Gutenberg");
      expect(retriedDone.book?.ebookFileName).toBe("pride-and-prejudice.epub");
      expect(retriedDone.book?.language).toBe("en");
      expect(requestedUrls).toEqual([
        "https://www.gutenberg.org/ebooks/1342.epub.images",
        "https://www.gutenberg.org/ebooks/1342.epub.images"
      ]);

      // 4. Completed, active, and cancelled jobs cannot be retried (409)
      const retryCompletedRes = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ retryJobId: retriedJob.id })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(retryCompletedRes.status).toBe(409);

      let releaseHold!: () => void;
      const holdGate = new Promise<void>((r) => {
        releaseHold = r;
      });
      globalThis.fetch = vi.fn(async () => {
        let idx = 0;
        return new Response(
          new ReadableStream<Uint8Array>({
            async pull(controller) {
              if (idx === 0) {
                idx++;
                controller.enqueue(c1);
                return;
              }
              await holdGate;
              controller.close();
            }
          }),
          { status: 200, headers: { "content-length": String(total) } }
        );
      }) as typeof fetch;

      const toCancelPost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            remoteUrl: "https://www.gutenberg.org/ebooks/1342.epub.images",
            format: "epub",
            sourceLabel: "Project Gutenberg"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      const { job: activeJob } = await toCancelPost.json();
      await vi.waitFor(async () => {
        const snap = getRemoteAttachJob(activeJob.id, "book-route-1");
        expect(snap?.status).toBe("downloading");
      });

      const retryActiveRes = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ retryJobId: activeJob.id })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(retryActiveRes.status).toBe(409);

      const cancelledActiveRes = await ebookRouteDELETE(
        new Request(
          `http://localhost:3000/api/books/book-route-1/ebook?jobId=${activeJob.id}`,
          { method: "DELETE" }
        ),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect((await cancelledActiveRes.json()).job.status).toBe("cancelled");
      releaseHold();

      const retryCancelledRes = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ retryJobId: activeJob.id })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(retryCancelledRes.status).toBe(409);
    });

    it("propagates AbortSignal to LibGen, WeLib (countdown & stream), and Z-Library on DELETE ?jobId", async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "abort-connectors-"));
      process.env.ZLIB_EMAIL = "reader@example.com";
      process.env.ZLIB_PASSWORD = "secret";
      const sessionPath = path.join(tempDir, "zlib-session.json");
      process.env.ZLIB_SESSION_CACHE_PATH = sessionPath;
      await fs.writeFile(
        sessionPath,
        JSON.stringify({
          userid: "11",
          userkey: "key-11",
          domain: "https://z-lib.gd",
          email: "reader@example.com",
          savedAt: Date.now(),
          expiresAt: Date.now() + 3600_000
        })
      );
      process.env.WELIB_COOKIE = "session=valid_cookie";
      process.env.LIBGEN_DOMAIN = "https://libgen.li";

      vi.mocked(requireSessionUser).mockResolvedValue({
        user: {
          id: "user-owner-mila",
          email: "mila@endpaper.local",
          username: "mila",
          displayName: "Mila",
          isOwner: true,
          hasPassword: true,
          googleConnected: false
        }
      });

      const c1 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
      let releaseStream!: () => void;
      const streamHold = new Promise<void>((r) => {
        releaseStream = r;
      });
      let cdnSignal: AbortSignal | null | undefined;

      // 1. Z-Library mid-stream abort
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/eapi/user/profile")) {
          return new Response(
            JSON.stringify({
              success: 1,
              user: { downloads_today: 1, downloads_limit: 10 }
            }),
            { status: 200 }
          );
        }
        if (url.includes("/eapi/book/116615290/f4b383/file")) {
          return new Response(
            JSON.stringify({
              success: 1,
              file: {
                downloadLink: "https://cdl.ncdn.ec/dl/verity.epub",
                extension: "epub"
              }
            }),
            { status: 200 }
          );
        }
        if (url.startsWith("https://cdl.ncdn.ec/")) {
          cdnSignal = init?.signal;
          let i = 0;
          return new Response(
            new ReadableStream<Uint8Array>({
              async pull(controller) {
                if (i === 0) {
                  i++;
                  controller.enqueue(c1);
                  return;
                }
                await streamHold;
                controller.close();
              }
            }),
            { status: 200, headers: { "content-length": "1024" } }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const zlibPost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: "zlib",
            sourceRef: "zlib:116615290:f4b383",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      const { job: zlibJob } = await zlibPost.json();
      await vi.waitFor(() => {
        expect(getRemoteAttachJob(zlibJob.id, "book-route-1")?.receivedBytes).toBe(
          c1.length
        );
      });
      await ebookRouteDELETE(
        new Request(
          `http://localhost:3000/api/books/book-route-1/ebook?jobId=${zlibJob.id}`,
          { method: "DELETE" }
        ),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(cdnSignal?.aborted).toBe(true);
      expect(getRemoteAttachJob(zlibJob.id, "book-route-1")?.status).toBe("cancelled");
      releaseStream();

      // 2. WeLib abort during 30s countdown sleep (completes immediately, does not wait 30s)
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/md5/")) {
          return new Response(
            `<script>document.cookie = 'download_token=TOK123456;path=/';</script>`,
            { status: 200 }
          );
        }
        if (url.includes("/slow_download/")) {
          return new Response(
            `Please wait <span class="js-partner-countdown">30</span> seconds`,
            { status: 200 }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const welibPost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: "welib",
            sourceRef: "welib:86aa9e675263d9b2a9400d56ae0565a9",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      const { job: welibJob } = await welibPost.json();
      await vi.waitFor(() => {
        expect(getRemoteAttachJob(welibJob.id, "book-route-1")?.status).toBe(
          "waiting_countdown"
        );
      });
      const welibCancel = await ebookRouteDELETE(
        new Request(
          `http://localhost:3000/api/books/book-route-1/ebook?jobId=${welibJob.id}`,
          { method: "DELETE" }
        ),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect((await welibCancel.json()).job.status).toBe("cancelled");

      // 3. LibGen mid-stream abort
      let libgenSignal: AbortSignal | null | undefined;
      let releaseLibgen!: () => void;
      const libgenHold = new Promise<void>((r) => {
        releaseLibgen = r;
      });
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/ads.php?md5=")) {
          return new Response(
            `<a href="get.php?md5=17ba04c1dd9cde1eb29d31d88e8696d8&amp;key=KEY1">dl</a>`,
            { status: 200 }
          );
        }
        if (url.startsWith("https://libgen.li/get.php?")) {
          libgenSignal = init?.signal;
          let i = 0;
          return new Response(
            new ReadableStream<Uint8Array>({
              async pull(controller) {
                if (i === 0) {
                  i++;
                  controller.enqueue(c1);
                  return;
                }
                await libgenHold;
                controller.close();
              }
            }),
            { status: 200, headers: { "content-length": "1024" } }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

      const libgenPost = await ebookRoutePOST(
        new Request("http://localhost:3000/api/books/book-route-1/ebook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: "libgen",
            sourceRef: "libgen:17ba04c1dd9cde1eb29d31d88e8696d8",
            format: "epub"
          })
        }),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      const { job: libgenJob } = await libgenPost.json();
      await vi.waitFor(() => {
        expect(getRemoteAttachJob(libgenJob.id, "book-route-1")?.receivedBytes).toBe(
          c1.length
        );
      });
      await ebookRouteDELETE(
        new Request(
          `http://localhost:3000/api/books/book-route-1/ebook?jobId=${libgenJob.id}`,
          { method: "DELETE" }
        ),
        { params: Promise.resolve({ id: "book-route-1" }) }
      );
      expect(libgenSignal?.aborted).toBe(true);
      expect(getRemoteAttachJob(libgenJob.id, "book-route-1")?.status).toBe("cancelled");
      releaseLibgen();
    });
  });
});
