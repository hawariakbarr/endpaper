export interface UploadProgressSnapshot {
  loadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  speedBytesPerSec: number | null;
}

export interface UploadFormDataOptions {
  url: string;
  formData: FormData;
  signal?: AbortSignal;
  onProgress?: (progress: UploadProgressSnapshot) => void;
  /** Optional XMLHttpRequest factory for testing or custom environments. */
  createXhr?: () => XMLHttpRequest;
}

export class UploadRequestError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status: number, data: unknown = null) {
    super(message);
    this.name = "UploadRequestError";
    this.status = status;
    this.data = data;
  }
}

export function isUploadAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function createAbortError(): DOMException {
  return new DOMException("Upload cancelled.", "AbortError");
}

function tryParseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  if (!raw || !raw.trim()) {
    return { ok: true, value: {} };
  }
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

/**
 * Uploads multipart FormData via XMLHttpRequest while reporting live upload
 * byte progress, percentage, transfer speed, and AbortSignal cancellation.
 */
export function uploadFormDataWithProgress<T = Record<string, unknown>>(
  options: UploadFormDataOptions
): Promise<T> {
  const { url, formData, signal, onProgress, createXhr } = options;

  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<T>((resolve, reject) => {
    const xhr = createXhr ? createXhr() : new XMLHttpRequest();
    const startedAt = Date.now();
    let settled = false;

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener("abort", handleAbortSignal);
      }
      xhr.upload.onprogress = null;
      xhr.onload = null;
      xhr.onerror = null;
      xhr.onabort = null;
      xhr.ontimeout = null;
    };

    const settleResolve = (value: T) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const settleReject = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const handleAbortSignal = () => {
      if (settled) return;
      // Reject immediately and abort the underlying XHR cleanly.
      settleReject(createAbortError());
      try {
        xhr.abort();
      } catch {
        // Ignore abort errors from already-closed XHR instances.
      }
    };

    if (signal) {
      signal.addEventListener("abort", handleAbortSignal, { once: true });
    }

    xhr.upload.onprogress = (event) => {
      if (settled || !onProgress) return;
      const loadedBytes =
        Number.isFinite(event.loaded) && event.loaded > 0 ? event.loaded : 0;
      const hasTotal =
        Boolean(event.lengthComputable) &&
        Number.isFinite(event.total) &&
        event.total > 0;
      const totalBytes = hasTotal ? event.total : null;
      const percent =
        totalBytes !== null
          ? Math.max(
              0,
              Math.min(100, Math.round((loadedBytes / totalBytes) * 100))
            )
          : null;
      const elapsedSec = Math.max((Date.now() - startedAt) / 1000, 0.001);
      const speedBytesPerSec =
        loadedBytes > 0 ? loadedBytes / elapsedSec : null;

      onProgress({
        loadedBytes,
        totalBytes,
        percent,
        speedBytesPerSec
      });
    };

    xhr.onload = () => {
      const parsed = tryParseJson(xhr.responseText || "");
      if (xhr.status >= 200 && xhr.status < 300) {
        if (!parsed.ok) {
          settleReject(
            new UploadRequestError(
              "Invalid server response.",
              xhr.status,
              xhr.responseText
            )
          );
          return;
        }
        settleResolve(parsed.value as T);
        return;
      }

      const data = parsed.ok ? parsed.value : null;
      const serverMessage =
        data &&
        typeof data === "object" &&
        "error" in data &&
        typeof (data as { error?: unknown }).error === "string" &&
        (data as { error: string }).error.trim()
          ? (data as { error: string }).error
          : `Upload failed (HTTP ${xhr.status || 0}).`;

      settleReject(new UploadRequestError(serverMessage, xhr.status, data));
    };

    xhr.onabort = () => {
      settleReject(createAbortError());
    };

    xhr.onerror = () => {
      settleReject(new Error("Network error while uploading file."));
    };

    xhr.ontimeout = () => {
      settleReject(new Error("Upload timed out."));
    };

    xhr.open("POST", url);
    xhr.send(formData);
  });
}
