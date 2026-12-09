import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import {
  deleteEbookFile,
  isApprovedRemoteEbookUrl,
  MAX_EBOOK_BYTES,
  MAX_EBOOK_MB,
  readEbookFile,
  saveEbookFile
} from "@/lib/ebook-storage";
import {
  cancelRemoteAttachJob,
  getRemoteAttachJob,
  mapAttachError,
  retryRemoteAttachJob,
  sanitizeAttachFileName,
  startRemoteAttachJob
} from "@/lib/ebook-attach-jobs";
import {
  cancelPdfConversionForBook,
  isPdfConversionEnabled,
  pdfConversionModeSchema,
  startPdfConversionJob
} from "@/lib/ebook-conversion";
import { getLibrarySnapshot, updateBook } from "@/lib/storage";
import type { EbookFormat, PdfConversionMode } from "@/types/library";

// Allow time for server-side remote ebook fetches (including WeLib slow_download countdown)
export const maxDuration = 60;

const retryAttachSchema = z.object({
  retryJobId: z.string().trim().min(1).max(120)
});

const remoteAttachSchema = z
  .object({
    remoteUrl: z.string().url().optional(),
    source: z.enum(["zlib", "welib", "libgen", "oceanofpdf"]).optional(),
    sourceRef: z.string().min(1).max(1024).optional(),
    format: z.enum(["epub", "pdf"]),
    sourceLabel: z.string().max(120).optional(),
    fileName: z.string().max(180).optional(),
    language: z.string().max(16).optional(),
    autoConvert: z.boolean().optional(),
    conversionMode: pdfConversionModeSchema.optional()
  })
  .refine(
    (data) =>
      data.source ? Boolean(data.sourceRef) : Boolean(data.remoteUrl),
    {
      message: "Provide either remoteUrl or both source and sourceRef."
    }
  );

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
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const { id } = await context.params;
  const snapshot = await getLibrarySnapshot(auth.user.id);
  const book = snapshot.books.find((b) => b.id === id);
  if (!book) {
    return NextResponse.json({ error: "Book not found." }, { status: 404 });
  }
  const url = new URL(request.url);
  const jobId = url.searchParams.get("jobId");
  if (jobId) {
    const job = getRemoteAttachJob(jobId, id, auth.user.id);
    if (!job) {
      return NextResponse.json(
        { error: "Ebook download not found." },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { job },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
  const requestedFormatParam = url.searchParams.get("format");
  const targetFormat: EbookFormat | undefined =
    requestedFormatParam === "epub" || requestedFormatParam === "pdf"
      ? requestedFormatParam
      : book.ebookFormat;

  if (!targetFormat) {
    return NextResponse.json(
      { error: "No EPUB or PDF file attached to this book." },
      { status: 404 }
    );
  }

  if (
    targetFormat === "pdf" &&
    book.ebookFormat !== "pdf" &&
    !book.sourcePdfFileName
  ) {
    return NextResponse.json(
      { error: "No PDF file attached to this book." },
      { status: 404 }
    );
  }
  if (targetFormat === "epub" && book.ebookFormat !== "epub") {
    return NextResponse.json(
      { error: "No EPUB file attached to this book." },
      { status: 404 }
    );
  }

  const stored = await readEbookFile(id, targetFormat);
  if (!stored) {
    return NextResponse.json(
      { error: "Stored ebook file could not be found." },
      { status: 404 }
    );
  }

  const contentType =
    targetFormat === "epub" ? "application/epub+zip" : "application/pdf";
  const total = stored.sizeBytes;
  const etag = `"${id}-${targetFormat}-${total}-${book.updatedAt}"`;
  const rangeHeader = request.headers.get("range");
  const downloadFileName =
    targetFormat === "pdf" && book.ebookFormat !== "pdf"
      ? book.sourcePdfFileName || book.title
      : book.ebookFileName || book.title;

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
      "Content-Disposition": `inline; filename="${sanitizeAttachFileName(downloadFileName, targetFormat)}"`,
      "Cache-Control": "private, no-cache"
    }
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const { id } = await context.params;
  const snapshot = await getLibrarySnapshot(auth.user.id);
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
    let attachedLanguage: string | undefined;
    let uploadAutoConvert = false;
    let uploadConversionMode: PdfConversionMode = "auto";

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
          { error: `File exceeds the ${MAX_EBOOK_MB} MB ebook limit.` },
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
      fileName = sanitizeAttachFileName(file.name || book.title, format);
      sourceLabel = "Personal Upload";
      const rawAutoConvert = String(formData.get("autoConvert") || "").toLowerCase();
      uploadAutoConvert = rawAutoConvert === "true" || rawAutoConvert === "1";
      const parsedMode = pdfConversionModeSchema.safeParse(
        formData.get("conversionMode")
      );
      if (parsedMode.success) {
        uploadConversionMode = parsedMode.data;
      }
    } else {
      const raw = await request.json();
      if (
        raw &&
        typeof raw === "object" &&
        !Array.isArray(raw) &&
        "retryJobId" in raw
      ) {
        const parsedRetry = retryAttachSchema.safeParse(raw);
        if (!parsedRetry.success) {
          return NextResponse.json(
            { error: "Invalid retry job request." },
            { status: 400 }
          );
        }
        const job = retryRemoteAttachJob(
          parsedRetry.data.retryJobId,
          id,
          auth.user.id,
          {
            bookTitle: book.title,
            bookFormat: book.format,
            configuredOpdsUrl: snapshot.settings.opdsUrl
          }
        );
        if (!job) {
          return NextResponse.json(
            { error: "Ebook download not found." },
            { status: 404 }
          );
        }
        return NextResponse.json({ job }, { status: 202 });
      }
      const parsed = remoteAttachSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json(
          { error: "Invalid remote ebook request." },
          { status: 400 }
        );
      }
      if (
        parsed.data.source === "zlib" ||
        parsed.data.source === "welib" ||
        parsed.data.source === "libgen" ||
        parsed.data.source === "oceanofpdf"
      ) {
        const job = startRemoteAttachJob({
          bookId: id,
          userId: auth.user.id,
          bookTitle: book.title,
          bookFormat: book.format,
          source: parsed.data.source,
          sourceRef: parsed.data.sourceRef!,
          format: parsed.data.format,
          requestedFileName: parsed.data.fileName,
          sourceLabel: parsed.data.sourceLabel,
          language: parsed.data.language,
          autoConvert: parsed.data.autoConvert,
          conversionMode: parsed.data.conversionMode
        });
        return NextResponse.json({ job }, { status: 202 });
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

        const job = startRemoteAttachJob({
          bookId: id,
          userId: auth.user.id,
          bookTitle: book.title,
          bookFormat: book.format,
          source: "remote_url",
          sourceRef: remoteUrl,
          format: parsed.data.format,
          configuredOpdsUrl: snapshot.settings.opdsUrl,
          requestedFileName: parsed.data.fileName,
          sourceLabel: parsed.data.sourceLabel || "Open-Access Library",
          language: parsed.data.language,
          autoConvert: parsed.data.autoConvert,
          conversionMode: parsed.data.conversionMode
        });
        return NextResponse.json({ job }, { status: 202 });
      }
    }

    await cancelPdfConversionForBook(id, auth.user.id).catch(() => undefined);
    const { sizeBytes } = await saveEbookFile(id, format, buffer);
    const updated = await updateBook(
      id,
      {
        ebookFormat: format,
        ebookFileName: fileName,
        ebookSizeBytes: sizeBytes,
        ebookBookmark: undefined,
        ebookSourceLabel: sourceLabel,
        sourcePdfFileName: undefined,
        sourcePdfSizeBytes: undefined,
        sourcePdfBookmark: undefined,
        format: book.format === "physical" ? "both" : book.format,
        ...(attachedLanguage ? { language: attachedLanguage } : {})
      },
      auth.user.id
    );

    let conversionJob = null;
    if (format === "pdf" && uploadAutoConvert && isPdfConversionEnabled()) {
      conversionJob = await startPdfConversionJob({
        bookId: id,
        userId: auth.user.id,
        mode: uploadConversionMode,
        manual: false,
        explicitOptIn: true
      }).catch(() => null);
    }

    return NextResponse.json(
      { book: updated, ...(conversionJob ? { conversionJob } : {}) },
      { status: 201 }
    );
  } catch (err) {
    const mapped = mapAttachError(err);
    return NextResponse.json({ error: mapped.message }, { status: mapped.status });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const { id } = await context.params;
  const snapshot = await getLibrarySnapshot(auth.user.id);
  const existing = snapshot.books.find((b) => b.id === id);
  if (!existing) {
    return NextResponse.json({ error: "Book not found." }, { status: 404 });
  }
  const jobId = new URL(request.url).searchParams.get("jobId");
  if (jobId) {
    const job = cancelRemoteAttachJob(jobId, id, auth.user.id);
    if (!job) {
      return NextResponse.json(
        { error: "Ebook download not found." },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { job },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
  await cancelPdfConversionForBook(id, auth.user.id).catch(() => undefined);
  await deleteEbookFile(id);
  const updated = await updateBook(
    id,
    {
      ebookFormat: undefined,
      ebookFileName: undefined,
      ebookSizeBytes: undefined,
      ebookBookmark: undefined,
      ebookSourceLabel: undefined,
      sourcePdfFileName: undefined,
      sourcePdfSizeBytes: undefined,
      sourcePdfBookmark: undefined
    },
    auth.user.id
  );
  if (!updated) {
    return NextResponse.json({ error: "Book not found." }, { status: 404 });
  }
  return NextResponse.json({ book: updated });
}
