import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthenticated } from "@/lib/auth";
import { upsertReaderAnnotation } from "@/lib/storage";

const createAnnotationSchema = z
  .object({
    format: z.enum(["epub", "pdf"]),
    color: z.enum(["amber", "sage", "terracotta", "cobalt", "rose"]),
    text: z.string().trim().min(1).max(8000),
    note: z.string().max(2000).optional(),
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
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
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
    const annotation = await upsertReaderAnnotation({
      bookId: id,
      ...parsed.data
    });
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
