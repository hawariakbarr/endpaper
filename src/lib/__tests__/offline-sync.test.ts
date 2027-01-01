import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  enqueueOfflineProgress,
  estimateRemainingReadingMinutes,
  flushOfflineProgressQueue,
  formatRemainingReadingTime,
  readOfflineProgressQueue
} from "@/lib/offline-sync";

function installMemoryStorage() {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
    key: () => null,
    length: 0
  } as unknown as Storage;
  vi.stubGlobal("localStorage", storage);
}

describe("offline progress sync queue & remaining time estimator", () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  it("coalesces multiple offline updates for the same bookId", () => {
    enqueueOfflineProgress("book-1", { currentPage: 20, percentComplete: 10 }, 100);
    enqueueOfflineProgress("book-2", { currentPage: 5 }, 110);
    enqueueOfflineProgress("book-1", { currentPage: 34, ebookBookmark: "cfi-2" }, 120);

    const queue = readOfflineProgressQueue();
    expect(queue).toHaveLength(2);
    expect(queue[0]).toEqual({
      bookId: "book-1",
      patch: { currentPage: 34, percentComplete: 10, ebookBookmark: "cfi-2" },
      queuedAt: 120
    });
    expect(queue[1].bookId).toBe("book-2");
  });

  it("flushes synced items and keeps retryable network failures queued", async () => {
    enqueueOfflineProgress("book-ok", { currentPage: 40 });
    enqueueOfflineProgress("book-offline", { currentPage: 12 });
    enqueueOfflineProgress("book-gone", { currentPage: 99 });

    const fakeFetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("book-ok")) {
        return new Response(
          JSON.stringify({ book: { id: "book-ok", currentPage: 40 } }),
          { status: 200 }
        );
      }
      if (s.includes("book-gone")) {
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404
        });
      }
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;

    const result = await flushOfflineProgressQueue(fakeFetch);
    expect(result.syncedCount).toBe(1);
    expect(result.remainingCount).toBe(1);
    expect(result.updatedBooks).toEqual([{ id: "book-ok", currentPage: 40 }]);
    expect(readOfflineProgressQueue().map((e) => e.bookId)).toEqual([
      "book-offline"
    ]);
  });

  it("estimates and formats calm remaining reading time", () => {
    expect(
      formatRemainingReadingTime(
        estimateRemainingReadingMinutes({
          pageCount: 200,
          currentPage: 158
        })
      )
    ).toBe("~1h left");

    expect(
      formatRemainingReadingTime(
        estimateRemainingReadingMinutes({
          pageCount: 300,
          percentComplete: 90
        })
      )
    ).toBe("~43m left");

    expect(
      formatRemainingReadingTime(
        estimateRemainingReadingMinutes({
          pageCount: 200,
          currentPage: 200
        })
      )
    ).toBe("Finished");

    expect(estimateRemainingReadingMinutes({ pageCount: 0 })).toBeNull();
  });
});
