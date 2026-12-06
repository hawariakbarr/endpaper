import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import {
  cancelPdfConversionForBook,
  getLatestConversionJobForBook,
  isPdfConversionEnabled,
  PdfConversionError,
  pdfConversionModeSchema,
  startPdfConversionJob,
  syncPdfConversionJob
} from "@/lib/ebook-conversion";
import { getLibrarySnapshot } from "@/lib/storage";

const startConvertSchema = z.object({
  mode: pdfConversionModeSchema.optional()
});

type OwnedBookResult =
  | { ok: true; userId: string; bookId: string }
  | { ok: false; response: NextResponse };

async function requireOwnedBook(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<OwnedBookResult> {
  const auth = await requireSessionUser(request);
  if (auth.response) return { ok: false, response: auth.response };
  const { id } = await context.params;
  const snapshot = await getLibrarySnapshot(auth.user.id);
  const book = snapshot.books.find((b) => b.id === id);
  if (!book) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Book not found." }, { status: 404 })
    };
  }
  return { ok: true, userId: auth.user.id, bookId: id };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const owned = await requireOwnedBook(request, context);
  if (!owned.ok) return owned.response;

  const latest = getLatestConversionJobForBook(owned.bookId, owned.userId);
  if (!latest) {
    return NextResponse.json(
      { enabled: isPdfConversionEnabled(), job: null },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const synced =
    (await syncPdfConversionJob(latest.id, owned.userId)) ?? latest;
  return NextResponse.json(
    { enabled: isPdfConversionEnabled(), job: synced },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const owned = await requireOwnedBook(request, context);
  if (!owned.ok) return owned.response;

  if (!isPdfConversionEnabled()) {
    return NextResponse.json(
      { error: "PDF conversion service is not configured." },
      { status: 503 }
    );
  }

  let mode: z.infer<typeof pdfConversionModeSchema> = "auto";
  try {
    const text = await request.text();
    if (text.trim()) {
      const parsed = startConvertSchema.safeParse(JSON.parse(text));
      if (!parsed.success) {
        return NextResponse.json(
          { error: "Invalid conversion mode." },
          { status: 400 }
        );
      }
      mode = parsed.data.mode ?? "auto";
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const job = await startPdfConversionJob({
      bookId: owned.bookId,
      userId: owned.userId,
      mode,
      manual: true
    });
    return NextResponse.json(
      { job },
      { status: 202, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof PdfConversionError) {
      const status =
        err.code === "NO_PDF"
          ? 400
          : err.code === "NOT_CONFIGURED"
            ? 503
            : 404;
      return NextResponse.json({ error: err.message }, { status });
    }
    const msg =
      err instanceof Error ? err.message : "Failed to start PDF conversion.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const owned = await requireOwnedBook(request, context);
  if (!owned.ok) return owned.response;

  const job = await cancelPdfConversionForBook(owned.bookId, owned.userId);
  return NextResponse.json(
    { job },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
