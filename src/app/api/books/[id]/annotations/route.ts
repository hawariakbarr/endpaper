import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { upsertReaderAnnotation } from "@/lib/storage";

const annotationNoteSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  text: z.string().trim().min(1).max(2000),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional()
});

const createAnnotationSchema = z
  .object({
    format: z.enum(["epub", "pdf"]),
    color: z.enum(["amber", "sage", "terracotta", "cobalt", "rose"]),
    style: z.enum(["highlight", "underline"]).optional(),
    text: z.string().trim().min(1).max(8000),
    note: z.string().max(2000).optional(),
    notes: z.array(annotationNoteSchema).max(100).optional(),
    location: z.string().max(240).optional(),
    cfiRange: z.string().trim().min(1).max(500).optional(),
    pageNumber: z.number().int().min(1).max(10000).optional(),
    rects: z
      .array(
        z.object({
          x: z.number().min(0).max(1),
          y: z.number().min(0).max(1),
          w: z.number().min(0).max(1),
          h: z.number().min(0).max(1)
        })
      )
      .max(200)
      .optional()
  })
  .refine(
    (d) =>
      (d.format === "epub" && Boolean(d.cfiRange)) ||
      (d.format === "pdf" && typeof d.pageNumber === "number"),
    "EPUB annotations require cfiRange and PDF annotations require pageNumber."
  );

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const { id } = await context.params;
  try {
    const raw = await request.json();
    const parsed = createAnnotationSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid annotation payload." },
        { status: 400 }
      );
    }
    const { notes: rawNotes, ...rest } = parsed.data;
    const now = new Date().toISOString();
    const annotation = await upsertReaderAnnotation(
      {
        bookId: id,
        ...rest,
        ...(rawNotes
          ? {
              notes: rawNotes.map((n, i) => ({
                id: n.id || `note-${Date.now().toString(36)}-${i}`,
                text: n.text,
                createdAt: n.createdAt || now,
                updatedAt: n.updatedAt || n.createdAt || now
              }))
            }
          : {})
      },
      auth.user.id
    );
    if (!annotation) {
      return NextResponse.json({ error: "Book not found" }, { status: 404 });
    }
    return NextResponse.json({ annotation }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save annotation" },
      { status: 500 }
    );
  }
}
