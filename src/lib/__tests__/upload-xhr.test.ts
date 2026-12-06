import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isUploadAbortError,
  uploadFormDataWithProgress,
  type UploadProgressSnapshot
} from "@/lib/upload-xhr";

interface MockProgressEvent {
  loaded: number;
  total: number;
  lengthComputable: boolean;
}

class MockXMLHttpRequest {
  method = "";
  url = "";
  body: unknown = null;
  status = 200;
  responseText = "";
  aborted = false;
  headers: Record<string, string> = {};

  upload = {
    onprogress: null as ((event: MockProgressEvent) => void) | null
  };

  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(key: string, value: string) {
    this.headers[key] = value;
  }

  send(body: unknown) {
    this.body = body;
  }

  abort() {
    this.aborted = true;
    this.onabort?.();
  }

  emitUploadProgress(event: MockProgressEvent) {
    this.upload.onprogress?.(event);
  }

  emitLoad(status: number, body: unknown) {
    this.status = status;
    this.responseText =
      typeof body === "string" ? body : JSON.stringify(body);
    this.onload?.();
  }

  emitError() {
    this.onerror?.();
  }
}

describe("uploadFormDataWithProgress", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("posts FormData, emits determinate upload progress metrics, and resolves parsed JSON on 2xx", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-06T12:00:00.000Z"));

    const mockXhr = new MockXMLHttpRequest();
    const formData = new FormData();
    formData.append("file", new Blob(["hello"], { type: "application/pdf" }), "book.pdf");

    const progressEvents: UploadProgressSnapshot[] = [];
    const promise = uploadFormDataWithProgress<{ book: { id: string } }>({
      url: "/api/books/book-1/ebook",
      formData,
      onProgress: (snap) => progressEvents.push(snap),
      createXhr: () => mockXhr as unknown as XMLHttpRequest
    });

    expect(mockXhr.method).toBe("POST");
    expect(mockXhr.url).toBe("/api/books/book-1/ebook");
    expect(mockXhr.body).toBe(formData);
    // Let browser supply multipart boundary header automatically
    expect(mockXhr.headers["Content-Type"]).toBeUndefined();

    vi.advanceTimersByTime(500);
    mockXhr.emitUploadProgress({
      loaded: 500 * 1024,
      total: 2000 * 1024,
      lengthComputable: true
    });

    vi.advanceTimersByTime(500);
    mockXhr.emitUploadProgress({
      loaded: 2000 * 1024,
      total: 2000 * 1024,
      lengthComputable: true
    });

    mockXhr.emitLoad(200, { book: { id: "book-1" } });

    const result = await promise;
    expect(result).toEqual({ book: { id: "book-1" } });
    expect(progressEvents).toHaveLength(2);
    expect(progressEvents[0]).toEqual({
      loadedBytes: 500 * 1024,
      totalBytes: 2000 * 1024,
      percent: 25,
      speedBytesPerSec: 1000 * 1024
    });
    expect(progressEvents[1]).toEqual({
      loadedBytes: 2000 * 1024,
      totalBytes: 2000 * 1024,
      percent: 100,
      speedBytesPerSec: 2000 * 1024
    });
  });

  it("handles progress events when total length is not computable", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-06T12:00:00.000Z"));

    const mockXhr = new MockXMLHttpRequest();
    const progressEvents: UploadProgressSnapshot[] = [];
    const promise = uploadFormDataWithProgress<{ ok: boolean }>({
      url: "/api/books/book-1/ebook",
      formData: new FormData(),
      onProgress: (snap) => progressEvents.push(snap),
      createXhr: () => mockXhr as unknown as XMLHttpRequest
    });

    vi.advanceTimersByTime(1000);
    mockXhr.emitUploadProgress({
      loaded: 256 * 1024,
      total: 0,
      lengthComputable: false
    });
    mockXhr.emitLoad(200, { ok: true });

    await expect(promise).resolves.toEqual({ ok: true });
    expect(progressEvents).toEqual([
      {
        loadedBytes: 256 * 1024,
        totalBytes: null,
        percent: null,
        speedBytesPerSec: 256 * 1024
      }
    ]);
  });

  it("rejects with server JSON error message and status on non-2xx responses", async () => {
    const mockXhr = new MockXMLHttpRequest();
    const promise = uploadFormDataWithProgress({
      url: "/api/books/book-1/ebook",
      formData: new FormData(),
      createXhr: () => mockXhr as unknown as XMLHttpRequest
    });

    mockXhr.emitLoad(413, { error: "File exceeds the 150 MB ebook limit." });

    await expect(promise).rejects.toMatchObject({
      name: "UploadRequestError",
      message: "File exceeds the 150 MB ebook limit.",
      status: 413,
      data: { error: "File exceeds the 150 MB ebook limit." }
    });
  });

  it("falls back to HTTP status error when error response is non-JSON", async () => {
    const mockXhr = new MockXMLHttpRequest();
    const promise = uploadFormDataWithProgress({
      url: "/api/books/book-1/ebook",
      formData: new FormData(),
      createXhr: () => mockXhr as unknown as XMLHttpRequest
    });

    mockXhr.emitLoad(502, "<html>Bad Gateway</html>");

    await expect(promise).rejects.toMatchObject({
      name: "UploadRequestError",
      message: "Upload failed (HTTP 502).",
      status: 502
    });
  });

  it("aborts the XHR, rejects with AbortError, and removes AbortSignal listener when cancelled", async () => {
    const mockXhr = new MockXMLHttpRequest();
    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");

    const promise = uploadFormDataWithProgress({
      url: "/api/books/book-1/ebook",
      formData: new FormData(),
      signal: controller.signal,
      createXhr: () => mockXhr as unknown as XMLHttpRequest
    });

    controller.abort();

    await expect(promise).rejects.toMatchObject({
      name: "AbortError"
    });
    expect(mockXhr.aborted).toBe(true);
    expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("rejects immediately without opening XHR when AbortSignal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const createXhr = vi.fn();

    const promise = uploadFormDataWithProgress({
      url: "/api/books/book-1/ebook",
      formData: new FormData(),
      signal: controller.signal,
      createXhr
    });

    await expect(promise).rejects.toMatchObject({
      name: "AbortError"
    });
    expect(createXhr).not.toHaveBeenCalled();
  });

  it("rejects on network error and cleans up AbortSignal listener on completion", async () => {
    const mockXhr = new MockXMLHttpRequest();
    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");

    const promise = uploadFormDataWithProgress({
      url: "/api/books/book-1/ebook",
      formData: new FormData(),
      signal: controller.signal,
      createXhr: () => mockXhr as unknown as XMLHttpRequest
    });

    mockXhr.emitError();

    await expect(promise).rejects.toThrow("Network error while uploading file.");
    expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("uses globalThis.XMLHttpRequest when createXhr is omitted and handles invalid 2xx JSON", async () => {
    const instances: MockXMLHttpRequest[] = [];
    const OriginalXHR = globalThis.XMLHttpRequest;
    globalThis.XMLHttpRequest = class extends MockXMLHttpRequest {
      constructor() {
        super();
        instances.push(this);
      }
    } as unknown as typeof XMLHttpRequest;

    try {
      const promise = uploadFormDataWithProgress({
        url: "/api/books/parse-file",
        formData: new FormData()
      });

      expect(instances).toHaveLength(1);
      instances[0].emitLoad(200, "not-valid-json");

      await expect(promise).rejects.toMatchObject({
        name: "UploadRequestError",
        message: "Invalid server response.",
        status: 200
      });
    } finally {
      globalThis.XMLHttpRequest = OriginalXHR;
    }
  });

  it("identifies abort errors via isUploadAbortError", () => {
    expect(isUploadAbortError(new DOMException("Cancelled", "AbortError"))).toBe(
      true
    );
    expect(isUploadAbortError(new Error("Other"))).toBe(false);
    expect(isUploadAbortError("AbortError")).toBe(false);
  });
});
