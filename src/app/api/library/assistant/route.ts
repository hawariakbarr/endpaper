import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import { getAiConfig } from "@/lib/ai";
import {
  collectCommonplaceEntries,
  recommendNextReadsDeterministic,
  searchCommonplaceEntries,
  type ReadNextMood
} from "@/lib/commonplace";
import { getLibrarySnapshot } from "@/lib/storage";

const askSchema = z.object({
  mode: z.literal("ask"),
  question: z.string().trim().min(2).max(400)
});

const recommendSchema = z.object({
  mode: z.literal("recommend"),
  mood: z
    .enum([
      "match_favorites",
      "short_light",
      "deep_immersion",
      "cozy_evening",
      "custom"
    ])
    .default("match_favorites"),
  prompt: z.string().trim().max(240).optional()
});

const requestSchema = z.discriminatedUnion("mode", [askSchema, recommendSchema]);

async function callLibraryAi(
  systemPrompt: string,
  userContent: string,
  maxTokens = 700
): Promise<{ text: string; model: string } | null> {
  const ai = getAiConfig();
  if (!ai.configured) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 16_000);
  try {
    const res = await fetch(`${ai.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ai.apiKey}`
      },
      body: JSON.stringify({
        model: ai.textModel,
        temperature: 0.3,
        max_tokens: maxTokens,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userContent }
        ]
      }),
      signal: controller.signal
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = (data.choices?.[0]?.message?.content || "").trim();
    return text ? { text, model: ai.textModel } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;

  let body: z.infer<typeof requestSchema>;
  try {
    const raw = await request.json();
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid library assistant request." },
        { status: 400 }
      );
    }
    body = parsed.data;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const snapshot = await getLibrarySnapshot(auth.user.id);

  if (body.mode === "ask") {
    const allEntries = collectCommonplaceEntries(
      snapshot.books,
      snapshot.journalPages,
      snapshot.readerAnnotations || []
    );
    const matches = searchCommonplaceEntries(allEntries, body.question, {
      limit: 8
    });

    const contextItems =
      matches.length > 0 ? matches : allEntries.slice(0, 6);

    const citations = contextItems.slice(0, 5).map((e) => ({
      entryId: e.id,
      bookId: e.bookId,
      bookTitle: e.bookTitle,
      location: e.location,
      excerpt: e.text.slice(0, 220)
    }));

    if (contextItems.length === 0) {
      return NextResponse.json({
        usedAi: false,
        answer:
          "Your library does not have any saved highlights, quotes, or journal notes yet. Highlight passages while reading or write a journal note first.",
        citations: []
      });
    }

    const aiPrompt = [
      "You are a quiet, thoughtful literary librarian answering a reader's question using ONLY their own books, highlights, quotes, and journal notes.",
      "Cite exact book titles in your answer. Keep it concise, grounded, and editorial (3–6 short sentences). If the notes do not cover the question, say so plainly."
    ].join("\n");

    const aiContext = JSON.stringify({
      question: body.question,
      notes: contextItems.map((e) => ({
        book: e.bookTitle,
        authors: e.bookAuthors.slice(0, 2),
        kind: e.kind,
        location: e.location || "",
        text: e.text.slice(0, 360),
        notes: e.notes.slice(0, 2)
      })),
      shelfSummary: snapshot.books
        .filter((b) => !b.isPersonalJournal && !b.isBirthdayEdition)
        .slice(0, 20)
        .map((b) => ({ title: b.title, authors: b.authors[0], status: b.status, genre: b.genre }))
    });

    const aiResult = await callLibraryAi(aiPrompt, aiContext, 600);
    if (aiResult) {
      return NextResponse.json({
        usedAi: true,
        modelName: aiResult.model,
        answer: aiResult.text,
        citations
      });
    }

    // Deterministic offline/fallback answer citing exact matching passages
    const fallbackAnswer =
      matches.length > 0
        ? `Found ${matches.length} matching ${matches.length === 1 ? "passage" : "passages"} across your notes, starting with "${matches[0].bookTitle}". Review the cited excerpts below.`
        : `No exact keyword match found for "${body.question}". Showing your most recent saved passages below.`;

    return NextResponse.json({
      usedAi: false,
      answer: fallbackAnswer,
      citations
    });
  }

  // mode === "recommend": What Should I Read Next?
  const mood = body.mood as ReadNextMood;
  const ranked = recommendNextReadsDeterministic(snapshot.books, {
    mood,
    prompt: body.prompt,
    limit: 5
  });

  if (ranked.length === 0) {
    return NextResponse.json({
      usedAi: false,
      recommendations: [],
      note: "Add books to your Want to Read shelf first to get personalized next-read picks."
    });
  }

  const aiResult = await callLibraryAi(
    [
      "You are a calm indie bookseller picking the top 3 books from the reader's own Want to Read shelf.",
      'Return strict JSON: {"picks":[{"bookId":"...","reason":"one crisp editorial sentence (12-20 words)"}]}.',
      "Use ONLY bookIds from the provided candidates. Output JSON only."
    ].join("\n"),
    JSON.stringify({
      mood,
      userPrompt: body.prompt || "",
      candidates: ranked.map((c) => ({
        bookId: c.bookId,
        title: c.title,
        authors: c.authors.slice(0, 2),
        genre: c.genre,
        pages: c.pageCount,
        localReason: c.reason
      }))
    }),
    500
  );

  if (aiResult) {
    try {
      const cleaned = aiResult.text
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      const parsed = JSON.parse(cleaned) as {
        picks?: Array<{ bookId?: string; reason?: string }>;
      };
      const byId = new Map(ranked.map((r) => [r.bookId, r]));
      const aiPicks = (parsed.picks || [])
        .map((p) => {
          if (!p?.bookId) return null;
          const base = byId.get(p.bookId);
          if (!base) return null;
          return {
            ...base,
            reason:
              typeof p.reason === "string" && p.reason.trim()
                ? p.reason.trim().slice(0, 180)
                : base.reason
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .slice(0, 3);

      if (aiPicks.length > 0) {
        return NextResponse.json({
          usedAi: true,
          modelName: aiResult.model,
          recommendations: aiPicks
        });
      }
    } catch {
      // Fall back cleanly to deterministic ranking below
    }
  }

  return NextResponse.json({
    usedAi: false,
    recommendations: ranked.slice(0, 3)
  });
}
