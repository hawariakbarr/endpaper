import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthenticated } from "@/lib/auth";
import {
  deleteCollection,
  DuplicateCollectionNameError,
  updateCollection
} from "@/lib/storage";

const patchCollectionSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  description: z.string().trim().max(160).nullable().optional(),
  bookIds: z.array(z.string().min(1).max(120)).max(2000).optional()
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  try {
    const raw = await request.json();
    const parsed = patchCollectionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid collection update fields." },
        { status: 400 }
      );
    }

    const result = await updateCollection(id, parsed.data);
    if (!result) {
      return NextResponse.json(
        { error: "Collection not found." },
        { status: 404 }
      );
    }

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof DuplicateCollectionNameError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to update collection."
      },
      { status: 500 }
    );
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
  try {
    const deleted = await deleteCollection(id);
    if (!deleted) {
      return NextResponse.json(
        { error: "Collection not found." },
        { status: 404 }
      );
    }
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to delete collection."
      },
      { status: 500 }
    );
  }
}
