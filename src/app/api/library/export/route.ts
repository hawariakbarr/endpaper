import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import { getLibrarySnapshot } from "@/lib/storage";
import type { LibraryBackupPayload } from "@/types/library";

export async function GET(request?: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  const snapshot = await getLibrarySnapshot(auth.user.id);
  const payload: LibraryBackupPayload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    books: snapshot.books,
    collections: snapshot.collections,
    journalPages: snapshot.journalPages,
    readingSessions: snapshot.readingSessions,
    readerAnnotations: snapshot.readerAnnotations,
    settings: snapshot.settings
  };

  const today = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="endpaper-backup-${today}.json"`
    }
  });
}
