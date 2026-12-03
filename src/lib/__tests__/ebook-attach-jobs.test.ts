import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getRemoteAttachJob,
  mapAttachError,
  resetAttachJobsForTests,
  startRemoteAttachJob
} from "@/lib/ebook-attach-jobs";
import { saveEbookFile } from "@/lib/ebook-storage";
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
import { GET as ebookRouteGET, POST as ebookRoutePOST } from "@/app/api/books/[id]/ebook/route";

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
    if (snap && (snap.status === "completed" || snap.status === "failed")) {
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
    // saveFile and updateBook must only have been called once (for the second job)
    expect(saveFile).toHaveBeenCalledTimes(1);
    expect(updateBook).toHaveBeenCalledTimes(1);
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

    // 1. Legacy unapproved remoteUrl still rejected with 403
    const legacyReq = new Request("http://localhost:3000/api/books/book-route-1/ebook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        remoteUrl: "https://welib.gl/download/file.epub",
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

      // 4. GET ?jobId with mismatched bookId returns 404
      const wrongBookRes = await ebookRouteGET(
        new Request(`http://localhost:3000/api/books/other-book/ebook?jobId=${job.id}`),
        { params: Promise.resolve({ id: "other-book" }) }
      );
      expect(wrongBookRes.status).toBe(404);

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
});
