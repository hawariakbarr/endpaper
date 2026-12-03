import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import {
  createCollection,
  DuplicateCollectionNameError,
  getLibrarySnapshot
} from "@/lib/storage";

const createCollectionSchema = z.object({
  name: z.string().trim().min(1, "Collection name is required.").max(60),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a 6-digit hex code.")
    .optional(),
  description: z.string().trim().max(160).optional()
});

export async function GET(request?: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const snapshot = await getLibrarySnapshot(auth.user.id);
  return NextResponse.json({ collections: snapshot.collections });
}

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  try {
    const raw = await request.json();
    const parsed = createCollectionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Enter a collection name up to 60 characters." },
        { status: 400 }
      );
    }

    const collection = await createCollection(parsed.data, auth.user.id);
    return NextResponse.json({ collection }, { status: 201 });
  } catch (err) {
    if (err instanceof DuplicateCollectionNameError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to create collection."
      },
      { status: 500 }
    );
  }
}
