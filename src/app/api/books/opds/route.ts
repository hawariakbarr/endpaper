import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import { browsePersonalOpds } from "@/lib/ebook-discovery";
import { getLibrarySnapshot } from "@/lib/storage";

export async function GET(request?: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const snapshot = await getLibrarySnapshot(auth.user.id);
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
