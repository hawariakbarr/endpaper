import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { getBookCollectionIds } from "@/lib/categorization";
import { deleteEbookFile } from "@/lib/ebook-storage";
import { deleteBook, getLibrarySnapshot, updateBook } from "@/lib/storage";
import type { Book } from "@/types/library";

const bulkActionSchema = z.object({
  bookIds: z.array(z.string().min(1).max(120)).min(1).max(200),
  action: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("set_status"),
      status: z.enum(["reading", "finished", "want_to_read", "paused"])
    }),
    z.object({
      kind: z.literal("add_collection"),
      collectionId: z.string().min(1).max(120)
    }),
    z.object({
      kind: z.literal("delete")
    })
  ])
});

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  let parsedBody: z.infer<typeof bulkActionSchema>;
  try {
    const raw = await request.json();
    const parsed = bulkActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid bulk request." },
        { status: 400 }
      );
    }
    parsedBody = parsed.data;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const uniqueIds = Array.from(new Set(parsedBody.bookIds));
  const snapshot = await getLibrarySnapshot(auth.user.id);
  const byId = new Map(snapshot.books.map((b) => [b.id, b]));

  const updatedBooks: Book[] = [];
  const deletedIds: string[] = [];
  let skippedProtected = 0;

  if (parsedBody.action.kind === "delete") {
    for (const id of uniqueIds) {
      const book = byId.get(id);
      if (!book) continue;
      if (book.isPersonalJournal) {
        skippedProtected++;
        continue;
      }
      const removed = await deleteBook(id, auth.user.id);
      if (removed) {
        await deleteEbookFile(id).catch(() => {});
        deletedIds.push(id);
      }
    }
    return NextResponse.json({
      updatedBooks: [],
      deletedIds,
      skippedProtected
    });
  }

  if (parsedBody.action.kind === "set_status") {
    const nextStatus = parsedBody.action.status;
    const today = new Date().toISOString().slice(0, 10);
    for (const id of uniqueIds) {
      const book = byId.get(id);
      if (!book) continue;
      if (book.isPersonalJournal) {
        skippedProtected++;
        continue;
      }
      const updated = await updateBook(
        id,
        {
          status: nextStatus,
          ...(nextStatus === "finished" && !book.finishedAt
            ? {
                finishedAt: today,
                percentComplete: 100,
                currentPage: book.pageCount || book.currentPage
              }
            : {})
        },
        auth.user.id
      );
      if (updated) updatedBooks.push(updated);
    }
    return NextResponse.json({
      updatedBooks,
      deletedIds: [],
      skippedProtected
    });
  }

  // add_collection (permitted on Personal Journal as well)
  const { collectionId } = parsedBody.action;
  const colExists = snapshot.collections.some((c) => c.id === collectionId);
  if (!colExists) {
    return NextResponse.json(
      { error: "Collection not found." },
      { status: 404 }
    );
  }
  for (const id of uniqueIds) {
    const book = byId.get(id);
    if (!book) continue;
    const current = getBookCollectionIds(book);
    if (current.includes(collectionId)) {
      updatedBooks.push(book);
      continue;
    }
    const updated = await updateBook(
      id,
      {
        collectionIds: [...current, collectionId]
      },
      auth.user.id
    );
    if (updated) updatedBooks.push(updated);
  }

  return NextResponse.json({
    updatedBooks,
    deletedIds: [],
    skippedProtected
  });
}
