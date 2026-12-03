import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { transcribeHandwritingImage } from "@/lib/ai";

const ocrSchema = z.object({
  imageDataUrl: z
    .string()
    .startsWith("data:image/")
    .max(6 * 1024 * 1024),
  bookTitle: z.string().max(240).optional()
});

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  try {
    const raw = await request.json();
    const parsed = ocrSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid handwriting image payload." },
        { status: 400 }
      );
    }
    const result = await transcribeHandwritingImage(
      parsed.data.imageDataUrl,
      parsed.data.bookTitle
    );
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "OCR failed" },
      { status: 500 }
    );
  }
}
