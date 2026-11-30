import { NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { browsePersonalOpds } from "@/lib/ebook-discovery";
import { getLibrarySnapshot } from "@/lib/storage";

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const snapshot = await getLibrarySnapshot();
  const opdsUrl = (snapshot.settings.opdsUrl || "").trim();
  if (!opdsUrl) {
    return NextResponse.json(
      { configured: false, items: [] },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
  const items = await browsePersonalOpds(opdsUrl, 120, 4500);
  return NextResponse.json(
    { configured: true, items },
    { headers: { "Cache-Control": "no-store" } }
  );
}
