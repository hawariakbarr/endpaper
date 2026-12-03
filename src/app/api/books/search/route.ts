import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { searchBooksHybrid } from "@/lib/book-lookup";
import { getLibrarySnapshot } from "@/lib/storage";

const searchSchema = z.object({
  query: z.string().min(1).max(300)
});

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  try {
    const raw = await request.json();
    const parsed = searchSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Type a book title, author, or description to search." },
        { status: 400 }
      );
    }

    const snapshot = await getLibrarySnapshot(auth.user.id);
    const result = await searchBooksHybrid(
      parsed.data.query,
      snapshot.settings.opdsUrl
    );
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Search failed" },
      { status: 500 }
    );
  }
}
