import { NextResponse } from "next/server";
import { z } from "zod";
import {
  consumePasswordResetToken,
  deleteAllAuthSessionsForUser,
  findUserById,
  hashPassword,
  updateUser
} from "@/lib/auth-db";
import { openLibraryDb } from "@/lib/sqlite-store";

const resetPasswordSchema = z.object({
  token: z.string().trim().min(1, "Reset token is missing.").max(512),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(256, "Password must be 256 characters or fewer.")
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const parsed = resetPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ||
          "Please provide a valid reset token and password."
      },
      { status: 400 }
    );
  }

  const db = openLibraryDb();
  try {
    const consumed = consumePasswordResetToken(db, parsed.data.token);
    if (!consumed) {
      return NextResponse.json(
        { error: "This password reset link is invalid or has expired." },
        { status: 400 }
      );
    }

    const user = findUserById(db, consumed.userId);
    if (!user) {
      return NextResponse.json(
        { error: "This password reset link is invalid or has expired." },
        { status: 400 }
      );
    }

    const passwordHash = hashPassword(parsed.data.password);
    updateUser(db, user.id, { passwordHash });
    deleteAllAuthSessionsForUser(db, user.id);

    return NextResponse.json({
      ok: true,
      message:
        "Your password has been reset. You can now sign in with your new password."
    });
  } finally {
    db.close();
  }
}
