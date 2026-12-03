import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { cacheCoverAsset, searchGoogleBooks, searchOpenLibrary } from "@/lib/book-lookup";
import { importKindleBooks, updateBook } from "@/lib/storage";

const kindleSchema = z.object({
  books: z
    .array(
      z.object({
        title: z.string().min(1),
        author: z.string().default("Unknown Author"),
        highlights: z.array(
          z.object({
            text: z.string().min(1),
            location: z.string().optional(),
            addedAt: z.string().optional()
          })
        )
      })
    )
    .min(1)
});

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  try {
    const raw = await request.json();
    const parsed = kindleSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid Kindle clippings selection." },
        { status: 400 }
      );
    }

    const result = await importKindleBooks(parsed.data.books, auth.user.id);

    // Enrich newly created Kindle books with verified catalog covers & metadata
    await Promise.all(
      result.importedBooks.slice(0, 6).map(async (book) => {
        const q = `${book.title} ${book.authors[0] || ""}`.trim();
        const gb = await searchGoogleBooks(q, 1);
        const ol = gb.length ? [] : await searchOpenLibrary(q, 1);
        const match = gb[0] || ol[0];
        if (!match) return;
        const cachedCover = await cacheCoverAsset(match.coverUrl, book.id);
        await updateBook(
          book.id,
          {
            coverUrl: cachedCover,
            synopsis: match.synopsis || book.synopsis,
            publishedYear: match.publishedYear,
            pageCount: match.pageCount,
          isbn: match.isbn,
          categories: match.categories.length ? match.categories : book.categories
          },
          auth.user.id,
          { allowCachedCover: Boolean(cachedCover?.startsWith("/api/covers/")) }
        );
      })
    );

    return NextResponse.json({
      importedCount: result.importedBooks.length,
      addedQuotes: result.addedQuotes
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Kindle import failed" },
      { status: 500 }
    );
  }
}
