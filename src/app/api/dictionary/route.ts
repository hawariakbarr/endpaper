import { NextResponse } from "next/server";
import { requireSessionUser } from "@/lib/auth";
import {
  DictionaryQueryError,
  lookupDictionaryWord
} from "@/lib/dictionary";

export async function GET(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  const { searchParams } = new URL(request.url);
  const rawWord = searchParams.get("word") ?? searchParams.get("q");
  const translateParam = searchParams.get("translate");
  const bookTitle = searchParams.get("bookTitle")?.trim() || undefined;
  const bookAuthor = searchParams.get("bookAuthor")?.trim() || undefined;

  if (rawWord === null) {
    return NextResponse.json(
      { error: "Missing required 'word' query parameter." },
      { status: 400 }
    );
  }

  const translateTo = translateParam === "id" ? "id" : "none";

  try {
    const result = await lookupDictionaryWord(rawWord, {
      translateTo,
      bookTitle,
      bookAuthor
    });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof DictionaryQueryError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Dictionary lookup failed" },
      { status: 500 }
    );
  }
}
