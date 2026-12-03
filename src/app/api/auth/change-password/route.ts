import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import {
  findUserById,
  hashPassword,
  updateUser,
  verifyPassword
} from "@/lib/auth-db";
import { openLibraryDb } from "@/lib/sqlite-store";

const changePasswordSchema = z.object({
  currentPassword: z.string().max(256).optional(),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters.")
    .max(256, "New password must be 256 characters or fewer.")
});

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) {
    return auth.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const parsed = changePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ||
          "Please provide a valid new password."
      },
      { status: 400 }
    );
  }

  const db = openLibraryDb();
  try {
    const dbUser = findUserById(db, auth.user.id);
    if (!dbUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const hadPassword = Boolean(dbUser.passwordHash);
    if (dbUser.passwordHash) {
      const currentPassword = parsed.data.currentPassword ?? "";
      if (!currentPassword) {
        return NextResponse.json(
          { error: "Please enter your current password." },
          { status: 400 }
        );
      }
      if (!verifyPassword(currentPassword, dbUser.passwordHash)) {
        return NextResponse.json(
          { error: "Current password is incorrect." },
          { status: 401 }
        );
      }
    }

    const passwordHash = hashPassword(parsed.data.newPassword);
    updateUser(db, dbUser.id, { passwordHash });

    return NextResponse.json({
      ok: true,
      hasPassword: true,
      message: hadPassword
        ? "Password updated."
        : "Password set. You can now sign in with your email or username and password."
    });
  } finally {
    db.close();
  }
}
