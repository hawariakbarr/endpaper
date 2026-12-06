import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import {
  isPdfConversionEnabled,
  listUserConversionJobs
} from "@/lib/ebook-conversion";

export async function GET(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  const jobs = await listUserConversionJobs(auth.user.id, {
    syncActive: true
  });
  return NextResponse.json(
    { enabled: isPdfConversionEnabled(), jobs },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
