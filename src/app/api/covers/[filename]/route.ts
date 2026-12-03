import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import { getLibrarySnapshot } from "@/lib/storage";

const SAFE_FILENAME_RE = /^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/;

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif"
};

export async function GET(
  request: Request,
  context: { params: Promise<{ filename: string }> }
) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  const { filename } = await context.params;
  if (!SAFE_FILENAME_RE.test(filename)) {
    return NextResponse.json({ error: "Invalid cover name" }, { status: 400 });
  }

  const expectedCoverUrl = `/api/covers/${filename}`;
  const snapshot = await getLibrarySnapshot(auth.user.id);
  const ownsCover = snapshot.books.some((b) => b.coverUrl === expectedCoverUrl);
  if (!ownsCover) {
    return NextResponse.json({ error: "Cover not found" }, { status: 404 });
  }

  const ext = filename.split(".").pop()?.toLowerCase() || "jpg";
  const filePath = path.join(process.cwd(), ".data", "covers", filename);

  try {
    const bytes = await fs.readFile(filePath);
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": MIME_BY_EXT[ext] || "image/jpeg",
        "Cache-Control": "private, max-age=3600"
      }
    });
  } catch {
    return NextResponse.json({ error: "Cover not found" }, { status: 404 });
  }
}
