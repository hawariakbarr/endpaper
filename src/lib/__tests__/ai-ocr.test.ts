import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAiFallbackCache, transcribeHandwritingImage } from "@/lib/ai";

describe("transcribeHandwritingImage (9router vision OCR)", () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    resetAiFallbackCache();
    process.env.AI_BASE_URL = "http://127.0.0.1:20128/v1";
    process.env.AI_API_KEY = "test-key";
    process.env.AI_VISION_MODEL = "cx/gpt-6-luna";
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    vi.restoreAllMocks();
  });

  it("sends reasoning_effort=none and parses strict JSON transcription", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: '{"text":"Aku suka membaca malam ini"}'
            }
          }
        ]
      })
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await transcribeHandwritingImage(
      "data:image/png;base64,AAAA",
      "Yesteryear"
    );
    expect(res).toEqual({
      text: "Aku suka membaca malam ini",
      provider: "9router"
    });

    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(sentBody.reasoning_effort).toBe("none");
    expect(sentBody.model).toBe("cx/gpt-6-luna");
  });

  it("returns clean empty string without hallucination when model returns {\"text\":\"\"}", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '{"text":""}' } }]
        })
      })
    );

    const res = await transcribeHandwritingImage("data:image/png;base64,AAAA");
    expect(res).toEqual({ text: "", provider: "9router" });
  });

  it("strips reasoning_effort and temperature on HTTP 400 and falls back to vision-capable model when needed", async () => {
    const fetchMock = vi
      .fn()
      // 1st attempt: 400 rejecting reasoning_effort/temperature
      .mockResolvedValueOnce({ ok: false, status: 400 })
      // 2nd attempt (sanitized): 404 model missing
      .mockResolvedValueOnce({ ok: false, status: 404 })
      // 3rd call: /models discovery (includes non-vision & embedding models that must be skipped)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            { id: "text-embedding-3-small" },
            { id: "cx/gpt-reserve", capabilities: { vision: false } },
            { id: "cx/gpt-6.2-sol", capabilities: { vision: true } }
          ]
        })
      })
      // 4th call: vision fallback succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: [
                  { type: "thinking", text: "internal reasoning" },
                  { type: "text", text: '{"text":"Recovered via fallback"}' }
                ]
              }
            }
          ]
        })
      });
    vi.stubGlobal("fetch", fetchMock);

    const res = await transcribeHandwritingImage("data:image/png;base64,AAAA");
    expect(res).toEqual({
      text: "Recovered via fallback",
      provider: "9router"
    });
    const fallbackBody = JSON.parse(fetchMock.mock.calls[3][1].body as string);
    expect(fallbackBody.model).toBe("cx/gpt-6.2-sol");
    expect(fallbackBody).not.toHaveProperty("reasoning_effort");
    expect(fallbackBody).not.toHaveProperty("temperature");
  });
});
