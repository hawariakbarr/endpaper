import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { deleteReaderAnnotation, updateReaderAnnotation } from "@/lib/storage";

const patchAnnotationSchema = z
  .object({
    color: z.enum(["amber", "sage", "terracotta", "cobalt", "rose"]).optional(),
    style: z.enum(["highlight", "underline"]).optional(),
    note: z.string().max(2000).optional(),
    addNoteText: z.string().trim().min(1).max(2000).optional(),
    updateNote: z
      .object({
        id: z.string().min(1).max(120),
        text: z.string().max(2000)
      })
      .optional(),
    deleteNoteId: z.string().min(1).max(120).optional()
  })
  .refine(
    (d) =>
      d.color !== undefined ||
      d.style !== undefined ||
      d.note !== undefined ||
      d.addNoteText !== undefined ||
      d.updateNote !== undefined ||
      d.deleteNoteId !== undefined,
    "Provide at least one annotation field or note mutation to update."
  );

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; annotationId: string }> }
) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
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
    const annotation = await updateReaderAnnotation(
      id,
      annotationId,
      parsed.data,
      auth.user.id
    );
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
  request: Request,
  context: { params: Promise<{ id: string; annotationId: string }> }
) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const { id, annotationId } = await context.params;
  const ok = await deleteReaderAnnotation(id, annotationId, auth.user.id);
  if (!ok) {
    return NextResponse.json(
      { error: "Annotation not found" },
      { status: 404 }
    );
  }
  return NextResponse.json({ ok: true });
}
