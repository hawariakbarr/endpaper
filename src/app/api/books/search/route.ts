import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionUser } from "@/lib/auth";
import {
  searchBooksHybrid,
  type SearchStreamEvent
} from "@/lib/book-lookup";
import { getUserOpdsUrl } from "@/lib/storage";

const searchSchema = z.object({
  query: z.string().min(1).max(300)
});

export async function POST(request: Request) {
  const auth = await requireSessionUser(request);
  if (auth.response) return auth.response;
  try {
    const raw: unknown = await request.json();
    const parsed = searchSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Type a book title, author, or description to search." },
        { status: 400 }
      );
    }

    const opdsUrl = await getUserOpdsUrl(auth.user.id);
    const wantsStream = (request.headers.get("accept") || "").includes(
      "application/x-ndjson"
    );

    if (!wantsStream) {
      const result = await searchBooksHybrid(parsed.data.query, opdsUrl, {
        signal: request.signal
      });
      return NextResponse.json(result);
    }

    const encoder = new TextEncoder();
    const streamAbort = new AbortController();
    const onRequestAbort = () => streamAbort.abort(request.signal.reason);
    if (request.signal.aborted) {
      streamAbort.abort(request.signal.reason);
    } else {
      request.signal.addEventListener("abort", onRequestAbort, { once: true });
    }

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        const send = (event: SearchStreamEvent) => {
          if (closed || streamAbort.signal.aborted) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            closed = true;
          }
        };

        try {
          const result = await searchBooksHybrid(parsed.data.query, opdsUrl, {
            signal: streamAbort.signal,
            onPartial: (partial) => send(partial)
          });
          send({
            type: "complete",
            candidates: result.candidates,
            usedAi: result.usedAi,
            aiNote: result.aiNote,
            elapsedMs: result.elapsedMs,
            cached: Boolean(result.cached)
          });
        } catch (err) {
          if (!streamAbort.signal.aborted) {
            send({
              type: "error",
              error: err instanceof Error ? err.message : "Search failed"
            });
          }
        } finally {
          request.signal.removeEventListener("abort", onRequestAbort);
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              // already closed
            }
          }
        }
      },
      cancel() {
        request.signal.removeEventListener("abort", onRequestAbort);
        streamAbort.abort(new DOMException("Client disconnected", "AbortError"));
      }
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no"
      }
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Search failed" },
      { status: 500 }
    );
  }
}
