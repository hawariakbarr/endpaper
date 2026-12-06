import { afterEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import {
  cancelRemoteAttachJob,
  dismissRemoteAttachJobsForUser,
  listRemoteAttachJobsForUser,
  resetAttachJobsForTests,
  retryRemoteAttachJob,
  startRemoteAttachJob
} from "@/lib/ebook-attach-jobs";
import type { Book } from "@/types/library";

vi.mock("@/lib/auth", () => ({
  requireSessionUser: vi.fn(async () => ({
    user: {
      id: "user-a",
      email: "usera@endpaper.local",
      username: "usera",
      displayName: "User A",
      isOwner: false,
      hasPassword: true,
      googleConnected: false
    }
  }))
}));

import { requireSessionUser } from "@/lib/auth";
import {
  DELETE as downloadsRouteDELETE,
  GET as downloadsRouteGET
} from "@/app/api/books/downloads/route";

function makeBook(id: string, title = `Book ${id}`): Book {
  return {
    id,
    title,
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
    createdAt: "2026-12-06T00:00:00.000Z",
    updatedAt: "2026-12-06T00:00:00.000Z"
  };
}

describe("Batch downloads registry listing & GET /api/books/downloads", () => {
  afterEach(() => {
    resetAttachJobsForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("enforces requireSessionUser and returns 401 when unauthenticated", async () => {
    vi.mocked(requireSessionUser).mockResolvedValueOnce({
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    });

    const res = await downloadsRouteGET(
      new Request("http://localhost:3000/api/books/downloads")
    );
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error).toBe("Unauthorized");
  });

  it("scopes jobs strictly to auth.user.id and sorts newest first by createdAt", async () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-12-06T12:00:00.000Z").getTime();
    vi.setSystemTime(baseTime);

    let releaseA1!: () => void;
    const holdA1 = new Promise<void>((r) => {
      releaseA1 = r;
    });
    let releaseB1!: () => void;
    const holdB1 = new Promise<void>((r) => {
      releaseB1 = r;
    });

    const jobA1 = startRemoteAttachJob({
      bookId: "book-a1",
      userId: "user-a",
      bookTitle: "First Book A",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/first.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async () => {
          await holdA1;
          return Buffer.from("PK\x03\x04epub-a1");
        },
        saveFile: async (_id, _fmt, buf) => ({ sizeBytes: buf.length }),
        updateBook: async (id, patch) => ({
          ...makeBook(id, "First Book A"),
          ...patch
        })
      }
    });

    vi.setSystemTime(baseTime + 1000);
    const jobB1 = startRemoteAttachJob({
      bookId: "book-b1",
      userId: "user-b",
      bookTitle: "Secret Book B",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/secret.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async () => {
          await holdB1;
          return Buffer.from("PK\x03\x04epub-b1");
        },
        saveFile: async (_id, _fmt, buf) => ({ sizeBytes: buf.length }),
        updateBook: async (id, patch) => ({
          ...makeBook(id, "Secret Book B"),
          ...patch
        })
      }
    });

    vi.setSystemTime(baseTime + 2000);
    const jobA2 = startRemoteAttachJob({
      bookId: "book-a2",
      userId: "user-a",
      bookTitle: "Second Book A",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/second.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async () => Buffer.from("PK\x03\x04epub-a2"),
        saveFile: async (_id, _fmt, buf) => ({ sizeBytes: buf.length }),
        updateBook: async (id, patch) => ({
          ...makeBook(id, "Second Book A"),
          ...patch
        })
      }
    });

    // Wait for jobA2's microtask run() to complete
    await vi.waitFor(() => {
      const list = listRemoteAttachJobsForUser("user-a");
      expect(list.find((j) => j.id === jobA2.id)?.status).toBe("completed");
    });

    // Direct registry listing check for user-a and user-b
    const userAJobs = listRemoteAttachJobsForUser("user-a");
    expect(userAJobs.map((j) => j.id)).toEqual([jobA2.id, jobA1.id]);
    expect(userAJobs.every((j) => j.userId === "user-a")).toBe(true);

    const userBJobs = listRemoteAttachJobsForUser("user-b");
    expect(userBJobs.map((j) => j.id)).toEqual([jobB1.id]);

    // Route handler returns only user-a's jobs sorted newest first with no-store header
    const resA = await downloadsRouteGET(
      new Request("http://localhost:3000/api/books/downloads")
    );
    expect(resA.status).toBe(200);
    expect(resA.headers.get("Cache-Control")).toBe("no-store");
    const bodyA = await resA.json();
    expect(bodyA.jobs.map((j: { id: string }) => j.id)).toEqual([
      jobA2.id,
      jobA1.id
    ]);

    // User B only sees User B's job
    vi.mocked(requireSessionUser).mockResolvedValueOnce({
      user: {
        id: "user-b",
        email: "userb@endpaper.local",
        username: "userb",
        displayName: "User B",
        isOwner: false,
        hasPassword: true,
        googleConnected: false
      }
    });
    const resB = await downloadsRouteGET(
      new Request("http://localhost:3000/api/books/downloads")
    );
    expect(resB.status).toBe(200);
    const bodyB = await resB.json();
    expect(bodyB.jobs.map((j: { id: string }) => j.id)).toEqual([jobB1.id]);

    // User C sees empty list
    vi.mocked(requireSessionUser).mockResolvedValueOnce({
      user: {
        id: "user-c",
        email: "userc@endpaper.local",
        username: "userc",
        displayName: "User C",
        isOwner: false,
        hasPassword: true,
        googleConnected: false
      }
    });
    const resC = await downloadsRouteGET(
      new Request("http://localhost:3000/api/books/downloads")
    );
    expect(resC.status).toBe(200);
    expect(await resC.json()).toEqual({ jobs: [] });

    releaseA1();
    releaseB1();
  });

  it("prunes expired terminal jobs (>15 min) while preserving unexpired terminal and active jobs", async () => {
    vi.useFakeTimers();
    const baseTime = new Date("2026-12-06T12:00:00.000Z").getTime();
    vi.setSystemTime(baseTime);

    let releaseActive!: () => void;
    const holdActive = new Promise<void>((r) => {
      releaseActive = r;
    });

    const completedJob = startRemoteAttachJob({
      bookId: "book-done",
      userId: "user-a",
      bookTitle: "Completed Book",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/done.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async () => Buffer.from("PK\x03\x04done"),
        saveFile: async (_id, _fmt, buf) => ({ sizeBytes: buf.length }),
        updateBook: async (id, patch) => ({
          ...makeBook(id, "Completed Book"),
          ...patch
        })
      }
    });

    const cancelledJob = startRemoteAttachJob({
      bookId: "book-cancel",
      userId: "user-a",
      bookTitle: "Cancelled Book",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/cancel.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async (_url, opts) =>
          new Promise<Buffer>((_resolve, reject) => {
            opts?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
        saveFile: async (_id, _fmt, buf) => ({ sizeBytes: buf.length }),
        updateBook: async (id, patch) => ({
          ...makeBook(id, "Cancelled Book"),
          ...patch
        })
      }
    });
    cancelRemoteAttachJob(cancelledJob.id, "book-cancel", "user-a");

    await vi.waitFor(() => {
      const list = listRemoteAttachJobsForUser("user-a");
      expect(list.find((j) => j.id === completedJob.id)?.status).toBe(
        "completed"
      );
      expect(list.find((j) => j.id === cancelledJob.id)?.status).toBe(
        "cancelled"
      );
    });

    // Advance 10 minutes: terminal jobs should still be present
    vi.setSystemTime(baseTime + 10 * 60 * 1000);
    const activeJob = startRemoteAttachJob({
      bookId: "book-active",
      userId: "user-a",
      bookTitle: "Active Book",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/active.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async () => {
          await holdActive;
          return Buffer.from("PK\x03\x04active");
        },
        saveFile: async (_id, _fmt, buf) => ({ sizeBytes: buf.length }),
        updateBook: async (id, patch) => ({
          ...makeBook(id, "Active Book"),
          ...patch
        })
      }
    });

    expect(listRemoteAttachJobsForUser("user-a").map((j) => j.id)).toEqual([
      activeJob.id,
      cancelledJob.id,
      completedJob.id
    ]);

    // Advance past 15 minutes from baseTime (15m + 1s): old terminal jobs pruned, active job kept
    vi.setSystemTime(baseTime + 15 * 60 * 1000 + 1000);
    const afterExpiry = listRemoteAttachJobsForUser("user-a");
    expect(afterExpiry.map((j) => j.id)).toEqual([activeJob.id]);

    releaseActive();
  });

  it("DELETE /api/books/downloads dismisses terminal jobs for the owning user only and keeps active downloads", async () => {
    let releaseActive!: () => void;
    const holdActive = new Promise<void>((r) => {
      releaseActive = r;
    });

    const completedJob = startRemoteAttachJob({
      bookId: "book-done",
      userId: "user-a",
      bookTitle: "Done Book",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/done.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async () => Buffer.from("PK\x03\x04done"),
        saveFile: async (_id, _fmt, buf) => ({ sizeBytes: buf.length }),
        updateBook: async (id, patch) => ({
          ...makeBook(id, "Done Book"),
          ...patch
        })
      }
    });

    const otherUserDoneJob = startRemoteAttachJob({
      bookId: "book-b-done",
      userId: "user-b",
      bookTitle: "User B Book",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/b-done.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async () => Buffer.from("PK\x03\x04bdone"),
        saveFile: async (_id, _fmt, buf) => ({ sizeBytes: buf.length }),
        updateBook: async (id, patch) => ({
          ...makeBook(id, "User B Book"),
          ...patch
        })
      }
    });

    const activeJob = startRemoteAttachJob({
      bookId: "book-active-dismiss",
      userId: "user-a",
      bookTitle: "Still Downloading",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/still.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async () => {
          await holdActive;
          return Buffer.from("PK\x03\x04active");
        },
        saveFile: async (_id, _fmt, buf) => ({ sizeBytes: buf.length }),
        updateBook: async (id, patch) => ({
          ...makeBook(id, "Still Downloading"),
          ...patch
        })
      }
    });

    await vi.waitFor(() => {
      expect(
        listRemoteAttachJobsForUser("user-a").find(
          (j) => j.id === completedJob.id
        )?.status
      ).toBe("completed");
      expect(
        listRemoteAttachJobsForUser("user-b").find(
          (j) => j.id === otherUserDoneJob.id
        )?.status
      ).toBe("completed");
    });

    // Attempting to dismiss another user's job or an active job is a no-op
    const crossUserRes = await downloadsRouteDELETE(
      new Request(
        `http://localhost/api/books/downloads?jobId=${encodeURIComponent(otherUserDoneJob.id)}`,
        { method: "DELETE" }
      )
    );
    expect(crossUserRes.status).toBe(200);
    expect((await crossUserRes.json()).dismissedIds).toEqual([]);
    expect(listRemoteAttachJobsForUser("user-b").map((j) => j.id)).toContain(
      otherUserDoneJob.id
    );

    const activeRes = await downloadsRouteDELETE(
      new Request(
        `http://localhost/api/books/downloads?jobId=${encodeURIComponent(activeJob.id)}`,
        { method: "DELETE" }
      )
    );
    expect((await activeRes.json()).dismissedIds).toEqual([]);

    // Dismissing user-a's completed job removes it from GET /api/books/downloads
    const dismissRes = await downloadsRouteDELETE(
      new Request(
        `http://localhost/api/books/downloads?jobId=${encodeURIComponent(completedJob.id)}`,
        { method: "DELETE" }
      )
    );
    expect(dismissRes.status).toBe(200);
    expect((await dismissRes.json()).dismissedIds).toEqual([completedJob.id]);

    const afterDismissRes = await downloadsRouteGET(
      new Request("http://localhost/api/books/downloads")
    );
    const afterDismissData = (await afterDismissRes.json()) as {
      jobs: Array<{ id: string }>;
    };
    expect(afterDismissData.jobs.map((j) => j.id)).toEqual([activeJob.id]);

    // Clear all terminal jobs via DELETE with no jobId preserves activeJob
    const failedJob = startRemoteAttachJob({
      bookId: "book-fail-clear",
      userId: "user-a",
      bookTitle: "Failed Clear Book",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/fail.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async () => {
          throw new Error("Network failure");
        }
      }
    });
    await vi.waitFor(() => {
      expect(
        listRemoteAttachJobsForUser("user-a").find((j) => j.id === failedJob.id)
          ?.status
      ).toBe("failed");
    });

    const clearAllRes = await downloadsRouteDELETE(
      new Request("http://localhost/api/books/downloads", { method: "DELETE" })
    );
    expect(clearAllRes.status).toBe(200);
    expect((await clearAllRes.json()).dismissedIds).toEqual([failedJob.id]);
    expect(listRemoteAttachJobsForUser("user-a").map((j) => j.id)).toEqual([
      activeJob.id
    ]);

    releaseActive();
  });

  it("retryRemoteAttachJob automatically dismisses the superseded failed job", async () => {
    let shouldFail = true;
    const firstJob = startRemoteAttachJob({
      bookId: "book-retry-dismiss",
      userId: "user-a",
      bookTitle: "Retry Book",
      bookFormat: "physical",
      source: "remote_url",
      sourceRef: "https://standardebooks.org/ebooks/retry.epub",
      format: "epub",
      deps: {
        fetchRemoteUrl: async () => {
          if (shouldFail) throw new Error("Temporary error");
          return Buffer.from("PK\x03\x04retried");
        },
        saveFile: async (_id, _fmt, buf) => ({ sizeBytes: buf.length }),
        updateBook: async (id, patch) => ({
          ...makeBook(id, "Retry Book"),
          ...patch
        })
      }
    });

    await vi.waitFor(() => {
      expect(
        listRemoteAttachJobsForUser("user-a").find((j) => j.id === firstJob.id)
          ?.status
      ).toBe("failed");
    });

    shouldFail = false;
    const retried = retryRemoteAttachJob(
      firstJob.id,
      "book-retry-dismiss",
      "user-a"
    );
    expect(retried).not.toBeNull();

    await vi.waitFor(() => {
      const jobs = listRemoteAttachJobsForUser("user-a");
      expect(jobs.map((j) => j.id)).toEqual([retried!.id]);
      expect(jobs[0].status).toBe("completed");
    });

    // Idempotent second dismiss returns empty array
    expect(dismissRemoteAttachJobsForUser("user-a", [firstJob.id])).toEqual([]);
  });
});
