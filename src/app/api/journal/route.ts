import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import {
  deleteJournalPage,
  getLibrarySnapshot,
  upsertJournalPage
} from "@/lib/storage";

const pointSchema = z.object({
  x: z.number(),
  y: z.number(),
  pressure: z.number()
});

const strokeSchema = z.object({
  id: z.string(),
  points: z.array(pointSchema),
  color: z.string(),
  width: z.number(),
  mode: z.enum(["ink", "converted"]),
  linkedNoteId: z.string().optional(),
  createdAt: z.string()
});

const spatialNoteSchema = z.object({
  id: z.string(),
  xPct: z.number().min(0).max(95),
  yPct: z.number().min(0).max(95),
  widthPct: z.number().min(10).max(90),
  text: z.string(),
  color: z.string(),
  sourceStrokeIds: z.array(z.string()),
  showOriginalInk: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string()
});

const quoteSchema = z.object({
  id: z.string(),
  text: z.string().min(1),
  location: z.string().optional(),
  cfi: z.string().max(500).optional(),
  pageNumber: z.number().int().min(1).max(10000).optional(),
  source: z.enum(["manual", "kindle", "reader"]),
  createdAt: z.string()
});

const journalSchema = z.object({
  id: z.string().optional(),
  bookId: z.string().min(1),
  pageNumber: z.number().int().min(1).optional(),
  entryDate: z.string().optional(),
  title: z.string().max(240).optional(),
  paperStyle: z.enum(["plain", "dots", "ruled"]).optional(),
  bodyText: z.string().optional(),
  inkStrokes: z.array(strokeSchema).optional(),
  spatialNotes: z.array(spatialNoteSchema).optional(),
  quotes: z.array(quoteSchema).optional(),
  mood: z.string().max(48).optional()
});

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  try {
    const raw = await request.json();
    const parsed = journalSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid journal page payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    const snapshot = await getLibrarySnapshot(auth.user.id);
    if (!snapshot.books.some((b) => b.id === parsed.data.bookId)) {
      return NextResponse.json({ error: "Book not found." }, { status: 404 });
    }
    const page = await upsertJournalPage(parsed.data, auth.user.id);
    return NextResponse.json({ page });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save journal" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing page id" }, { status: 400 });
  }
  const deleted = await deleteJournalPage(id, auth.user.id);
  if (!deleted) {
    return NextResponse.json({ error: "Journal page not found." }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
