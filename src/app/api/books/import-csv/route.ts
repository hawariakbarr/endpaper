import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthenticated } from "@/lib/auth";
import { importCsvBooks } from "@/lib/storage";

const csvImportSchema = z.object({
  books: z
    .array(
      z.object({
        title: z.string().min(1).max(300),
        authors: z.array(z.string().min(1)).default(["Unknown Author"]),
        isbn: z.string().optional(),
        pageCount: z.number().int().positive().optional(),
        publishedYear: z.number().int().min(1000).max(2100).optional(),
        status: z.enum(["reading", "finished", "want_to_read", "paused"]),
        format: z.enum(["physical", "kindle", "both"]),
        rating: z.number().int().min(1).max(5).optional(),
        finishedAt: z.string().optional(),
        review: z.string().max(20000).optional(),
        shelfNames: z.array(z.string().min(1).max(60)).max(12).optional(),
        sourcePlatform: z.enum(["goodreads", "storygraph"])
      })
    )
    .min(1)
    .max(500)
});

export async function POST(request: Request) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const raw = await request.json();
    const parsed = csvImportSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid CSV import payload.", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = await importCsvBooks(parsed.data.books);
    return NextResponse.json({
      importedCount: result.importedBooks.length,
      skippedCount: result.skippedCount,
      createdCollections: result.createdCollections.length
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "CSV import failed" },
      { status: 500 }
    );
  }
}
