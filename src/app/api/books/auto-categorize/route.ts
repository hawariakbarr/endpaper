import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { buildAutoCategorizePreview } from "@/lib/auto-categorize";
import {
  BOOK_GENRES,
  deterministicCollectionColor,
  getBookCollectionIds,
  isValidBookGenre
} from "@/lib/categorization";
import {
  createCollection,
  getLibrarySnapshot,
  updateBook
} from "@/lib/storage";
import type { BookGenre } from "@/types/library";

const previewSchema = z.object({
  mode: z.literal("preview"),
  useAi: z.boolean().optional(),
  includeCollections: z.boolean().optional()
});

const applySchema = z.object({
  mode: z.literal("apply"),
  genreUpdates: z
    .array(
      z.object({
        bookId: z.string().min(1).max(120),
        genre: z.string().refine((v) => isValidBookGenre(v), {
          message: `Genre must be one of: ${BOOK_GENRES.join(", ")}`
        })
      })
    )
    .max(200)
    .default([]),
  collections: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60),
        color: z.string().trim().max(24).optional(),
        existingCollectionId: z.string().min(1).max(120).optional(),
        bookIds: z.array(z.string().min(1).max(120)).min(1).max(200)
      })
    )
    .max(20)
    .default([])
});

const requestSchema = z.discriminatedUnion("mode", [previewSchema, applySchema]);

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  let body: z.infer<typeof requestSchema>;
  try {
    const raw = await request.json();
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid auto-categorize request." },
        { status: 400 }
      );
    }
    body = parsed.data;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const snapshot = await getLibrarySnapshot(auth.user.id);

  if (body.mode === "preview") {
    const preview = await buildAutoCategorizePreview(
      snapshot.books,
      snapshot.collections,
      {
        useAi: body.useAi,
        includeCollections: body.includeCollections
      }
    );
    return NextResponse.json(preview);
  }

  // Apply approved genre updates and collection assignments
  const bookById = new Map(snapshot.books.map((b) => [b.id, b]));
  const existingColsByName = new Map(
    snapshot.collections.map((c) => [c.name.trim().toLowerCase(), c])
  );
  const existingColsById = new Map(snapshot.collections.map((c) => [c.id, c]));

  const nextGenreByBook = new Map<string, BookGenre>();
  for (const item of body.genreUpdates) {
    const book = bookById.get(item.bookId);
    if (!book || book.isPersonalJournal) continue;
    if (isValidBookGenre(item.genre)) {
      nextGenreByBook.set(book.id, item.genre);
    }
  }

  const addedCollectionsByBook = new Map<string, Set<string>>();
  let appliedCollectionsCount = 0;

  for (const colReq of body.collections) {
    let targetCol =
      (colReq.existingCollectionId &&
        existingColsById.get(colReq.existingCollectionId)) ||
      existingColsByName.get(colReq.name.trim().toLowerCase());

    if (!targetCol) {
      targetCol = await createCollection(
        {
          name: colReq.name.trim(),
          color: colReq.color || deterministicCollectionColor(colReq.name)
        },
        auth.user.id
      );
      existingColsById.set(targetCol.id, targetCol);
      existingColsByName.set(targetCol.name.trim().toLowerCase(), targetCol);
    }

    let touchedAny = false;
    for (const bookId of colReq.bookIds) {
      const book = bookById.get(bookId);
      if (!book || book.isPersonalJournal) continue;
      if (getBookCollectionIds(book).includes(targetCol.id)) continue;
      const set = addedCollectionsByBook.get(bookId) ?? new Set<string>();
      set.add(targetCol.id);
      addedCollectionsByBook.set(bookId, set);
      touchedAny = true;
    }
    if (touchedAny) appliedCollectionsCount += 1;
  }

  const dirtyBookIds = new Set<string>([
    ...nextGenreByBook.keys(),
    ...addedCollectionsByBook.keys()
  ]);

  let appliedGenresCount = 0;
  for (const bookId of dirtyBookIds) {
    const book = bookById.get(bookId);
    if (!book) continue;
    const genre = nextGenreByBook.get(bookId);
    const extraCols = addedCollectionsByBook.get(bookId);
    const mergedColIds = extraCols
      ? Array.from(new Set([...getBookCollectionIds(book), ...extraCols]))
      : undefined;

    await updateBook(
      bookId,
      {
        ...(genre ? { genre } : {}),
        ...(mergedColIds ? { collectionIds: mergedColIds } : {})
      },
      auth.user.id
    );
    if (genre) appliedGenresCount += 1;
  }

  const refreshed = await getLibrarySnapshot(auth.user.id);
  return NextResponse.json({
    appliedGenres: appliedGenresCount,
    appliedCollections: appliedCollectionsCount,
    books: refreshed.books,
    collections: refreshed.collections
  });
}
