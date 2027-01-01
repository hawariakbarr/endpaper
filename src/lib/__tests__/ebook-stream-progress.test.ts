import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchApprovedRemoteBuffer } from "@/lib/ebook-storage";
import { resolveZlibBuffer } from "@/lib/ebook-sources/zlib";
import {
  resolveWelibBuffer,
  type WelibProgressEvent
} from "@/lib/ebook-sources/welib";

function createDelayedChunkStream(
  chunks: Uint8Array[],
  delayMs = 0
): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      if (delayMs > 0 && index > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      controller.enqueue(chunks[index++]);
    }
  });
}

describe("Streaming byte progress across remote Ebook Sources", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let tempDir = "";

  beforeEach(async () => {
    process.env = { ...originalEnv };
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "stream-prog-"));
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("fetchApprovedRemoteBuffer emits throttled (~200ms) byte progress with and without Content-Length", async () => {
    const c1 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
    const c2 = new Uint8Array(1024).fill(7);
    const c3 = new Uint8Array(1024).fill(8);
    const total = c1.length + c2.length + c3.length;

    globalThis.fetch = vi.fn(async () => {
      return new Response(createDelayedChunkStream([c1, c2, c3], 15), {
        status: 200,
        headers: { "content-length": String(total) }
      });
    }) as typeof fetch;

    const eventsKnown: Array<{
      receivedBytes: number;
      totalBytes?: number;
      speedBytesPerSec: number;
    }> = [];
    const buf = await fetchApprovedRemoteBuffer(
      "https://www.gutenberg.org/ebooks/1342.epub.images",
      {
        progressIntervalMs: 200,
        onProgress: (ev) => eventsKnown.push(ev)
      }
    );

    expect(buf.length).toBe(total);
    // First chunk emits immediately, rapid middle chunk is throttled, final completion always emits
    expect(eventsKnown.length).toBe(2);
    expect(eventsKnown[0].receivedBytes).toBe(c1.length);
    expect(eventsKnown[0].totalBytes).toBe(total);
    expect(eventsKnown[eventsKnown.length - 1].receivedBytes).toBe(total);
    expect(eventsKnown[eventsKnown.length - 1].totalBytes).toBe(total);
    expect(eventsKnown[eventsKnown.length - 1].speedBytesPerSec).toBeGreaterThan(0);

    // Without Content-Length (indeterminate)
    globalThis.fetch = vi.fn(async () => {
      return new Response(createDelayedChunkStream([c1, c2]), {
        status: 200
      });
    }) as typeof fetch;

    const eventsUnknown: Array<{
      receivedBytes: number;
      totalBytes?: number;
      speedBytesPerSec: number;
    }> = [];
    const bufUnknown = await fetchApprovedRemoteBuffer(
      "https://standardebooks.org/ebooks/book.epub",
      {
        progressIntervalMs: 0,
        onProgress: (ev) => eventsUnknown.push(ev)
      }
    );

    expect(bufUnknown.length).toBe(c1.length + c2.length);
    expect(eventsUnknown[eventsUnknown.length - 1].totalBytes).toBeUndefined();
    expect(eventsUnknown[eventsUnknown.length - 1].receivedBytes).toBe(
      c1.length + c2.length
    );
  });

  it("recovers from Internet Archive HTTP 404 by resolving the actual filename from /metadata/<id>/files", async () => {
    const pdfPayload = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");
    const requested: string[] = [];

    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      requested.push(url);
      if (url === "https://archive.org/download/Play-Graph-1975-10/Play-Graph-1975-10.pdf") {
        return new Response("Not Found", { status: 404 });
      }
      if (url === "https://archive.org/metadata/Play-Graph-1975-10/files") {
        return new Response(
          JSON.stringify({
            result: [
              { name: "Play Graph 1975 10_bw.pdf", format: "Image Container PDF", size: "50000" },
              { name: "Play Graph 1975 10.pdf", format: "Text PDF", size: "120130961" }
            ]
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://archive.org/download/Play-Graph-1975-10/Play%20Graph%201975%2010.pdf") {
        return new Response(pdfPayload, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-length": String(pdfPayload.length)
          }
        });
      }
      return new Response("Unexpected URL", { status: 500 });
    }) as typeof fetch;

    const buf = await fetchApprovedRemoteBuffer(
      "https://archive.org/download/Play-Graph-1975-10/Play-Graph-1975-10.pdf"
    );
    expect(buf.equals(pdfPayload)).toBe(true);
    expect(requested).toEqual([
      "https://archive.org/download/Play-Graph-1975-10/Play-Graph-1975-10.pdf",
      "https://archive.org/metadata/Play-Graph-1975-10/files",
      "https://archive.org/download/Play-Graph-1975-10/Play%20Graph%201975%2010.pdf"
    ]);
  });

  it("resolveZlibBuffer emits byte progress from chunked CDN ReadableStream", async () => {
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

    const c1 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]);
    const c2 = new Uint8Array(512).fill(9);
    const total = c1.length + c2.length;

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
              downloadLink: "https://cdl.ncdn.ec/dl/book.epub",
              extension: "epub",
              description: "Test Book"
            }
          }),
          { status: 200 }
        );
      }
      if (url.startsWith("https://cdl.ncdn.ec/")) {
        return new Response(createDelayedChunkStream([c1, c2]), {
          status: 200,
          headers: {
            "content-type": "application/epub+zip",
            "content-length": String(total)
          }
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const events: Array<{
      receivedBytes: number;
      totalBytes?: number;
      speedBytesPerSec: number;
    }> = [];
    const resolved = await resolveZlibBuffer("zlib:116615290:f4b383", {
      progressIntervalMs: 0,
      onProgress: (ev) => events.push(ev)
    });

    expect(resolved.buffer.length).toBe(total);
    expect(events.length).toBeGreaterThanOrEqual(2);
    expect(events[0].receivedBytes).toBe(c1.length);
    expect(events[events.length - 1].receivedBytes).toBe(total);
    expect(events[events.length - 1].totalBytes).toBe(total);
    expect(events[events.length - 1].speedBytesPerSec).toBeGreaterThan(0);
  });

  it("resolveWelibBuffer emits byte progress on downloading stage", async () => {
    process.env.WELIB_COOKIE = "session=valid_cookie";
    const c1 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]);
    const c2 = new Uint8Array(640).fill(5);
    const total = c1.length + c2.length;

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
        return new Response(createDelayedChunkStream([c1, c2]), {
          status: 200,
          headers: { "content-length": String(total) }
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const events: WelibProgressEvent[] = [];
    const resolved = await resolveWelibBuffer(
      "welib:86aa9e675263d9b2a9400d56ae0565a9",
      {
        sleepFn: async () => {},
        progressIntervalMs: 0,
        onProgress: (ev) => events.push(ev)
      }
    );

    expect(resolved.buffer.length).toBe(total);
    const downloadingWithBytes = events.filter(
      (e): e is Extract<WelibProgressEvent, { stage: "downloading" }> =>
        e.stage === "downloading" && typeof e.receivedBytes === "number"
    );
    expect(downloadingWithBytes.length).toBeGreaterThanOrEqual(2);
    expect(
      downloadingWithBytes[downloadingWithBytes.length - 1].receivedBytes
    ).toBe(total);
    expect(
      downloadingWithBytes[downloadingWithBytes.length - 1].totalBytes
    ).toBe(total);
  });
});
