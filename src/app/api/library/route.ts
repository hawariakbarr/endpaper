import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { getLibrarySnapshot, updateSettings } from "@/lib/storage";

const settingsSchema = z.object({
  yearlyGoal: z.number().int().min(1).max(365).optional(),
  birthdayLetterSeen: z.boolean().optional(),
  theme: z.enum(["paper", "night"]).optional(),
  shelfStyle: z.enum(["carousel", "bookcase", "ledge", "stacks"]).optional(),
  opdsUrl: z
    .string()
    .max(500)
    .refine(
      (v) => v === "" || /^https?:\/\/[^/\s]+/i.test(v),
      "Enter a valid http:// or https:// OPDS feed URL."
    )
    .optional()
});

export async function GET(request?: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const snapshot = await getLibrarySnapshot(auth.user.id);
  return NextResponse.json(snapshot);
}

export async function PATCH(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  try {
    const body = await request.json();
    const parsed = settingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid settings payload." },
        { status: 400 }
      );
    }
    const settings = await updateSettings(
      {
        ...parsed.data,
        ...(parsed.data.opdsUrl !== undefined
          ? { opdsUrl: parsed.data.opdsUrl.trim() || undefined }
          : {})
      },
      auth.user.id
    );
    return NextResponse.json({ settings });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save settings" },
      { status: 500 }
    );
  }
}
