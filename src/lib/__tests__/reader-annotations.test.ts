import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizePdfClientRects } from "@/lib/pdf-zoom";
import type { ReaderAnnotation } from "@/types/library";

describe("normalizePdfClientRects", () => {
  it("normalizes client rects into 0..1 coordinates and merges fragments on the same line", () => {
    const canvas = { left: 100, top: 200, width: 500, height: 800 };
    const rects = normalizePdfClientRects(
      [
        { left: 150, top: 280, width: 80, height: 16 },
        { left: 232, top: 281, width: 68, height: 15 },
        { left: 150, top: 304, width: 120, height: 16 }
      ],
      canvas
    );

    expect(rects).toHaveLength(2);
    expect(rects[0]).toEqual({ x: 0.1, y: 0.1, w: 0.3, h: 0.02 });
    expect(rects[1]).toEqual({ x: 0.1, y: 0.13, w: 0.24, h: 0.02 });
  });

  it("drops zero-width whitespace rects and clamps out-of-bounds edges to 0..1", () => {
    const canvas = { left: 50, top: 50, width: 200, height: 400 };
    const rects = normalizePdfClientRects(
      [
        { left: 60, top: 60, width: 0.5, height: 12 },
        { left: 40, top: 45, width: 230, height: 420 }
      ],
      canvas
    );
    expect(rects).toEqual([{ x: 0, y: 0, w: 1, h: 1 }]);
  });
});

describe("reader annotations API routes", () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("validates, creates, patches, and deletes reader annotations with proper status codes", async () => {
    const sample: ReaderAnnotation = {
      id: "ann-1",
      bookId: "book-1",
      format: "epub",
      color: "sage",
      text: "Warm evening light",
      note: "Remind Mila",
      cfiRange: "epubcfi(/6/4!/4/2/1:0,/1:10)",
      createdAt: "2026-11-30T00:00:00Z",
      updatedAt: "2026-11-30T00:00:00Z"
    };

    const upsertMock = vi.fn().mockResolvedValue(sample);
    const updateMock = vi.fn().mockResolvedValue({ ...sample, color: "rose" });
    const deleteMock = vi.fn().mockResolvedValue(true);

    vi.doMock("@/lib/auth", () => ({
      isAuthenticated: vi.fn().mockResolvedValue(true)
    }));
    vi.doMock("@/lib/storage", () => ({
      upsertReaderAnnotation: upsertMock,
      updateReaderAnnotation: updateMock,
      deleteReaderAnnotation: deleteMock
    }));

    const { POST } = await import("@/app/api/books/[id]/annotations/route");
    const { PATCH, DELETE } = await import(
      "@/app/api/books/[id]/annotations/[annotationId]/route"
    );

    const badRes = await POST(
      new Request("http://localhost/api/books/book-1/annotations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: "epub",
          color: "sage",
          text: "Missing cfiRange"
        })
      }),
      { params: Promise.resolve({ id: "book-1" }) }
    );
    expect(badRes.status).toBe(400);

    const createRes = await POST(
      new Request("http://localhost/api/books/book-1/annotations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format: "epub",
          color: "sage",
          text: "Warm evening light",
          note: "Remind Mila",
          cfiRange: "epubcfi(/6/4!/4/2/1:0,/1:10)"
        })
      }),
      { params: Promise.resolve({ id: "book-1" }) }
    );
    expect(createRes.status).toBe(201);
    expect(upsertMock).toHaveBeenCalledOnce();

    const patchRes = await PATCH(
      new Request("http://localhost/api/books/book-1/annotations/ann-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ color: "rose" })
      }),
      { params: Promise.resolve({ id: "book-1", annotationId: "ann-1" }) }
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).annotation.color).toBe("rose");

    const delRes = await DELETE(
      new Request("http://localhost/api/books/book-1/annotations/ann-1", {
        method: "DELETE"
      }),
      { params: Promise.resolve({ id: "book-1", annotationId: "ann-1" }) }
    );
    expect(delRes.status).toBe(200);
  });
});
