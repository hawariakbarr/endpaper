import { NextResponse } from "next/server";
import { z } from "zod";
import { isAuthenticated } from "@/lib/auth";
import { isValidIsoDate } from "@/lib/reading-metrics";
import { recordReadingSession } from "@/lib/storage";

const sessionSchema = z.object({
  bookId: z.string().min(1),
  sessionDate: z
    .string()
    .refine((v) => isValidIsoDate(v), "Invalid session date (expected YYYY-MM-DD)")
    .optional(),
  pagesDelta: z.number().int().min(0).max(2000).optional(),
  percentDelta: z.number().int().min(0).max(100).optional(),
  durationSeconds: z.number().int().min(0).max(86400).optional(),
  note: z.string().max(240).optional()
});

export async function POST(request: Request) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const raw = await request.json();
    const parsed = sessionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid session." }, { status: 400 });
    }
    const session = await recordReadingSession(parsed.data);
    return NextResponse.json({ session }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to log session" },
      { status: 500 }
    );
  }
}
