import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthenticated } from "@/lib/auth";
import {
  deleteEbookFile,
  fetchApprovedRemoteBuffer,
  isApprovedRemoteEbookUrl,
  MAX_EBOOK_BYTES,
  readEbookFile,
  saveEbookFile
} from "@/lib/ebook-storage";
import {
  ZlibAuthError,
  ZlibInvalidRefError,
  ZlibQuotaError,
  resolveZlibBuffer
} from "@/lib/ebook-sources/zlib";
import {
  WeLibCookieExpiredError,
  WeLibDownloadError,
  WeLibInvalidRefError,
  parseWelibSourceRef,
  resolveWelibBuffer
} from "@/lib/ebook-sources/welib";
import { getLibrarySnapshot, updateBook } from "@/lib/storage";
import type { EbookFormat } from "@/types/library";

// Allow time for server-side remote ebook fetches (including WeLib slow_download countdown)
export const maxDuration = 60;

const remoteAttachSchema = z
  .object({
    remoteUrl: z.string().url().optional(),
    source: z.enum(["zlib", "welib"]).optional(),
    sourceRef: z.string().min(1).max(120).optional(),
    format: z.enum(["epub", "pdf"]),
    sourceLabel: z.string().max(120).optional(),
    fileName: z.string().max(180).optional()
  })
  .refine(
    (data) =>
      data.source ? Boolean(data.sourceRef) : Boolean(data.remoteUrl),
    {
      message: "Provide either remoteUrl or both source and sourceRef."
    }
  );

function sanitizeFileName(raw: string, format: EbookFormat): string {
  const clean = raw
    .replace(/[^a-zA-Z0-9._\s-]/g, "")
    .trim()
    .slice(0, 140);
  if (!clean) return `book.${format}`;
  return clean.toLowerCase().endsWith(`.${format}`) ? clean : `${clean}.${format}`;
}

/**
 * RFC-7233 single-range parser supporting `bytes=start-end`, `bytes=start-`,
 * and suffix `bytes=-suffixLen`. Returns null when unsatisfiable.
 */
function parseByteRange(
  header: string,
  total: number
): { start: number; end: number } | null {
  const match = header.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!match || total <= 0) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  if (!rawStart && rawEnd) {
    // Suffix byte range: last N bytes
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    const start = Math.max(0, total - suffix);
    return { start, end: total - 1 };
  }

  const start = Number(rawStart);
  const end = rawEnd ? Math.min(total - 1, Number(rawEnd)) : total - 1;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= total ||
    start > end
  ) {
    return null;
  }
  return { start, end };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const snapshot = await getLibrarySnapshot();
  const book = snapshot.books.find((b) => b.id === id);
  if (!book || !book.ebookFormat) {
    return NextResponse.json(
      { error: "No EPUB or PDF file attached to this book." },
      { status: 404 }
    );
  }

  const stored = await readEbookFile(id, book.ebookFormat);
  if (!stored) {
    return NextResponse.json(
      { error: "Stored ebook file could not be found." },
      { status: 404 }
    );
  }

  const contentType =
    book.ebookFormat === "epub" ? "application/epub+zip" : "application/pdf";
  const total = stored.sizeBytes;
  const etag = `"${id}-${book.ebookFormat}-${total}-${book.updatedAt}"`;
  const rangeHeader = request.headers.get("range");

  if (!rangeHeader && request.headers.get("if-none-match") === etag) {
    return new NextResponse(null, {
      status: 304,
      headers: { ETag: etag, "Cache-Control": "private, no-cache" }
    });
  }

  if (rangeHeader) {
    const parsedRange = parseByteRange(rangeHeader, total);
    if (!parsedRange) {
      return new NextResponse(null, {
        status: 416,
        headers: {
          "Content-Range": `bytes */${total}`,
          "Accept-Ranges": "bytes"
        }
      });
    }
    const { start, end } = parsedRange;
    const chunk = stored.buffer.subarray(start, end + 1);
    return new NextResponse(new Uint8Array(chunk), {
      status: 206,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(chunk.length),
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Accept-Ranges": "bytes",
        ETag: etag,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-cache"
      }
    });
  }

  return new NextResponse(new Uint8Array(stored.buffer), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(total),
      "Accept-Ranges": "bytes",
      ETag: etag,
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `inline; filename="${sanitizeFileName(book.ebookFileName || book.title, book.ebookFormat)}"`,
      "Cache-Control": "private, no-cache"
    }
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const snapshot = await getLibrarySnapshot();
  const book = snapshot.books.find((b) => b.id === id);
  if (!book) {
    return NextResponse.json({ error: "Book not found." }, { status: 404 });
  }

  try {
    const contentType = request.headers.get("content-type") || "";
    let format: EbookFormat;
    let buffer: Buffer;
    let fileName: string;
    let sourceLabel: string;

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "Select an .epub or .pdf file to attach." },
          { status: 400 }
        );
      }
      if (file.size > MAX_EBOOK_BYTES) {
        return NextResponse.json(
          { error: "File exceeds the 50 MB ebook limit." },
          { status: 413 }
        );
      }
      const lower = (file.name || "").toLowerCase();
      if (lower.endsWith(".epub") || file.type === "application/epub+zip") {
        format = "epub";
      } else if (lower.endsWith(".pdf") || file.type === "application/pdf") {
        format = "pdf";
      } else {
        return NextResponse.json(
          { error: "Only .epub and .pdf files can be attached to the reader." },
          { status: 400 }
        );
      }
      buffer = Buffer.from(await file.arrayBuffer());
      fileName = sanitizeFileName(file.name || book.title, format);
      sourceLabel = "Personal Upload";
    } else {
      const raw = await request.json();
      const parsed = remoteAttachSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json(
          { error: "Invalid remote ebook request." },
          { status: 400 }
        );
      }
      if (parsed.data.source === "zlib") {
        const resolved = await resolveZlibBuffer(parsed.data.sourceRef!);
        format = resolved.format;
        buffer = resolved.buffer;
        fileName = sanitizeFileName(
          parsed.data.fileName || resolved.filename || book.title,
          format
        );
        sourceLabel = parsed.data.sourceLabel || "Z-Library";
      } else if (parsed.data.source === "welib") {
        const md5 = parseWelibSourceRef(parsed.data.sourceRef!);
        const resolved = await resolveWelibBuffer(md5);
        format = resolved.format;
        buffer = resolved.buffer;
        fileName = sanitizeFileName(
          parsed.data.fileName || resolved.filename || book.title,
          format
        );
        sourceLabel = parsed.data.sourceLabel || "WeLib";
      } else {
        const remoteUrl = parsed.data.remoteUrl!;
        if (
          !isApprovedRemoteEbookUrl(
            remoteUrl,
            snapshot.settings.opdsUrl
          )
        ) {
          return NextResponse.json(
            {
              error:
                "Only approved open-access hosts (Project Gutenberg, Standard Ebooks, Internet Archive, DOAB / OAPEN) or your configured Personal OPDS server are allowed."
            },
            { status: 403 }
          );
        }

        format = parsed.data.format;
        buffer = await fetchApprovedRemoteBuffer(remoteUrl, {
          configuredOpdsUrl: snapshot.settings.opdsUrl,
          maxBytes: MAX_EBOOK_BYTES,
          timeoutMs: 25000
        });
        fileName = sanitizeFileName(
          parsed.data.fileName || book.title,
          format
        );
        sourceLabel = parsed.data.sourceLabel || "Open-Access Library";
      }
    }

    const { sizeBytes } = await saveEbookFile(id, format, buffer);
    const updated = await updateBook(id, {
      ebookFormat: format,
      ebookFileName: fileName,
      ebookSizeBytes: sizeBytes,
      ebookBookmark: undefined,
      ebookSourceLabel: sourceLabel,
      format: book.format === "physical" ? "both" : book.format
    });

    return NextResponse.json({ book: updated }, { status: 201 });
  } catch (err) {
    if (err instanceof ZlibQuotaError) {
      return NextResponse.json({ error: err.message }, { status: 429 });
    }
    if (err instanceof ZlibAuthError) {
      return NextResponse.json({ error: err.message }, { status: 502 });
    }
    if (err instanceof WeLibCookieExpiredError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    if (err instanceof WeLibDownloadError) {
      return NextResponse.json({ error: err.message }, { status: 502 });
    }
    if (
      err instanceof ZlibInvalidRefError ||
      err instanceof WeLibInvalidRefError
    ) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    const msg = err instanceof Error ? err.message : "Failed to attach ebook";
    const status = msg.includes("approved")
      ? 403
      : msg.includes("50 MB")
        ? 413
        : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  await deleteEbookFile(id);
  const updated = await updateBook(id, {
    ebookFormat: undefined,
    ebookFileName: undefined,
    ebookSizeBytes: undefined,
    ebookBookmark: undefined,
    ebookSourceLabel: undefined
  });
  if (!updated) {
    return NextResponse.json({ error: "Book not found." }, { status: 404 });
  }
  return NextResponse.json({ book: updated });
}
