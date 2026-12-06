import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import {
  dismissRemoteAttachJobsForUser,
  listRemoteAttachJobsForUser
} from "@/lib/ebook-attach-jobs";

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

/**
 * Dismisses one, several, or all terminal Ebook Download notifications for the
 * authenticated user so they stay dismissed across refreshes, tabs, and devices.
 */
export async function DELETE(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  const url = new URL(request.url);
  const queryJobId = url.searchParams.get("jobId")?.trim();

  let jobIds: string[] | undefined;
  if (queryJobId) {
    jobIds = [queryJobId];
  } else {
    const rawBody = await request.text().catch(() => "");
    if (rawBody.trim()) {
      try {
        const parsed = JSON.parse(rawBody) as { jobIds?: unknown };
        if (Array.isArray(parsed.jobIds)) {
          const valid = parsed.jobIds
            .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
            .map((v) => v.trim())
            .slice(0, 100);
          jobIds = valid;
        }
      } catch {
        return NextResponse.json(
          { error: "Invalid JSON payload." },
          { status: 400 }
        );
      }
    }
  }

  const dismissedIds = dismissRemoteAttachJobsForUser(auth.user.id, jobIds);
  return NextResponse.json(
    { dismissedIds },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
