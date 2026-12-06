import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import {
  cancelPdfConversionForBook,
  getLatestConversionJobForBook,
  isPdfConversionEnabled,
  startPdfConversionJob,
  syncPdfConversionJob
} from "@/lib/ebook-conversion";
import { getLibrarySnapshot } from "@/lib/storage";

const startConvertSchema = z.object({
  mode: z.enum(["auto", "text", "ocr", "image"]).optional()
});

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

  const latest = getLatestConversionJobForBook(id, auth.user.id);
  if (!latest) {
    return NextResponse.json(
      { enabled: isPdfConversionEnabled(), job: null },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const synced =
    (await syncPdfConversionJob(latest.id, auth.user.id)) ?? latest;
  return NextResponse.json(
    { enabled: isPdfConversionEnabled(), job: synced },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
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

  if (!isPdfConversionEnabled()) {
    return NextResponse.json(
      { error: "PDF conversion service is not configured." },
      { status: 503 }
    );
  }

  let mode: "auto" | "text" | "ocr" | "image" = "auto";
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
      bookId: id,
      userId: auth.user.id,
      mode,
      manual: true
    });
    return NextResponse.json(
      { job },
      { status: 202, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to start PDF conversion.";
    const status = /no pdf/i.test(msg)
      ? 400
      : /not configured/i.test(msg)
        ? 503
        : 500;
    return NextResponse.json({ error: msg }, { status });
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
  const book = snapshot.books.find((b) => b.id === id);
  if (!book) {
    return NextResponse.json({ error: "Book not found." }, { status: 404 });
  }

  const job = await cancelPdfConversionForBook(id, auth.user.id);
  return NextResponse.json(
    { job },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
