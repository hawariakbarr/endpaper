import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import { listRemoteAttachJobsForUser } from "@/lib/ebook-attach-jobs";

/**
 * Lists all active and unexpired recent terminal Ebook Download jobs
 * belonging strictly to the authenticated user, sorted newest first.
 */
export async function GET(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  const jobs = listRemoteAttachJobsForUser(auth.user.id);
  return NextResponse.json(
    { jobs },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
