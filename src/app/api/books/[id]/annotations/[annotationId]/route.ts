import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthenticated } from "@/lib/auth";
import { deleteReaderAnnotation, updateReaderAnnotation } from "@/lib/storage";

const patchAnnotationSchema = z
  .object({
    color: z.enum(["amber", "sage", "terracotta", "cobalt", "rose"]).optional(),
    note: z.string().max(2000).optional()
  })
  .refine(
    (d) => d.color !== undefined || d.note !== undefined,
    "Provide color or note to update."
  );

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; annotationId: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id, annotationId } = await context.params;
  try {
    const raw = await request.json();
    const parsed = patchAnnotationSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid annotation update." },
        { status: 400 }
      );
    }
    const annotation = await updateReaderAnnotation(id, annotationId, parsed.data);
    if (!annotation) {
      return NextResponse.json(
        { error: "Annotation not found" },
        { status: 404 }
      );
    }
    return NextResponse.json({ annotation });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to update annotation"
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; annotationId: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id, annotationId } = await context.params;
  const ok = await deleteReaderAnnotation(id, annotationId);
  if (!ok) {
    return NextResponse.json(
      { error: "Annotation not found" },
      { status: 404 }
    );
  }
  return NextResponse.json({ ok: true });
}
