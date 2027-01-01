export interface AiResolvedBookHint {
  title: string;
  subtitle?: string;
  author?: string;
  authors?: string[];
  synopsis?: string;
  publishedYear?: number;
  pageCount?: number;
  isbn?: string;
  categories?: string[];
  reason?: string;
}

export interface CoverVisionResult {
  title: string;
  author?: string;
  isbn?: string;
  subtitle?: string;
  confidenceNote?: string;
}

export interface HandwritingOcrResult {
  text: string;
  provider: "9router" | "unavailable";
  warning?: string;
}

export function getAiConfig() {
  const baseUrl = (process.env.AI_BASE_URL || "").trim().replace(/\/+$/, "");
  const apiKey = (process.env.AI_API_KEY || "").trim();
  const textModel = (process.env.AI_TEXT_MODEL || "openai/gpt-4o-mini").trim();
  const visionModel = (process.env.AI_VISION_MODEL || "openai/gpt-4o").trim();

  return {
    baseUrl,
    apiKey,
    textModel,
    visionModel,
    configured: Boolean(baseUrl && apiKey)
  };
}

export function isAiConfigured(): boolean {
  return getAiConfig().configured;
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
}

function extractTextContent(res: ChatCompletionResponse): string {
  const raw = res.choices?.[0]?.message?.content;
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw)) {
    return raw
      .filter(
        (part) =>
          !part.type || part.type === "text" || part.type === "output_text"
      )
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("\n")
      .trim();
  }
  return "";
}

function parseJsonLoose<T>(raw: string): T | null {
  const cleaned = raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const startObj = cleaned.indexOf("{");
    const endObj = cleaned.lastIndexOf("}");
    if (startObj !== -1 && endObj > startObj) {
      try {
        return JSON.parse(cleaned.slice(startObj, endObj + 1)) as T;
      } catch {
        return null;
      }
    }
    const startArr = cleaned.indexOf("[");
    const endArr = cleaned.lastIndexOf("]");
    if (startArr !== -1 && endArr > startArr) {
      try {
        return JSON.parse(cleaned.slice(startArr, endArr + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

interface RouterModelEntry {
  id: string;
  capabilities?: {
    vision?: boolean;
  };
}

let cachedFallbackTextModel: string | null = null;
let cachedFallbackVisionModel: string | null = null;

export function resetAiFallbackCache(): void {
  cachedFallbackTextModel = null;
  cachedFallbackVisionModel = null;
}

async function discover9RouterFallbackModel(
  needsVision: boolean,
  excludeModel?: string,
  timeoutMs = 6000,
  parentSignal?: AbortSignal
): Promise<string | null> {
  if (parentSignal?.aborted) return null;
  if (needsVision && cachedFallbackVisionModel && cachedFallbackVisionModel !== excludeModel) {
    return cachedFallbackVisionModel;
  }
  if (!needsVision && cachedFallbackTextModel && cachedFallbackTextModel !== excludeModel) {
    return cachedFallbackTextModel;
  }

  const cfg = getAiConfig();
  if (!cfg.configured) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(400, timeoutMs));
  const combinedSignal = parentSignal
    ? AbortSignal.any([parentSignal, controller.signal])
    : controller.signal;
  try {
    const res = await fetch(`${cfg.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
      signal: combinedSignal
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: RouterModelEntry[] };
    const list = (Array.isArray(json.data) ? json.data : []).filter((m) => {
      if (!m.id || m.id === excludeModel) return false;
      const lower = m.id.toLowerCase();
      if (
        lower.includes("embed") ||
        lower.includes("whisper") ||
        lower.includes("tts") ||
        lower.includes("rerank") ||
        lower.includes("moderation")
      ) {
        return false;
      }
      return true;
    });
    const looksVisionCapable = (id: string) =>
      /(gpt-4o|gpt-4\.1|gpt-5|gpt-6|claude|gemini|vision|-vl\b|pixtral|mimo)/i.test(
        id
      );
    // Support both 9router capabilities metadata and standard OpenAI /v1/models payloads without capabilities
    const candidates = needsVision
      ? list.filter(
          (m) =>
            m.capabilities?.vision === true ||
            (m.capabilities?.vision !== false && looksVisionCapable(m.id))
        )
      : list;
    const picked =
      candidates.find((m) => m.capabilities?.vision === true && !m.id.includes("[1m]")) ||
      candidates.find((m) => !m.id.includes("[1m]")) ||
      candidates[0];
    if (!picked?.id) return null;
    if (needsVision) cachedFallbackVisionModel = picked.id;
    else cachedFallbackTextModel = picked.id;
    return picked.id;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function call9RouterChat(
  body: Record<string, unknown>,
  timeoutMs = 25000,
  needsVision = false,
  parentSignal?: AbortSignal
): Promise<string | null> {
  const cfg = getAiConfig();
  if (!cfg.configured || parentSignal?.aborted) return null;

  const deadline = Date.now() + timeoutMs;

  const sendOnce = async (payload: Record<string, unknown>) => {
    if (parentSignal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const remaining = deadline - Date.now();
    if (remaining <= 100) {
      throw new DOMException("Aborted", "AbortError");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    const combinedSignal = parentSignal
      ? AbortSignal.any([parentSignal, controller.signal])
      : controller.signal;
    try {
      return await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`
        },
        body: JSON.stringify(payload),
        signal: combinedSignal
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let response = await sendOnce(body);

    // If an upstream provider rejects reasoning_effort or temperature with HTTP 400, strip and retry
    if (
      response.status === 400 &&
      ("reasoning_effort" in body || "temperature" in body) &&
      deadline - Date.now() > 800
    ) {
      const {
        reasoning_effort: _ignoredEffort,
        temperature: _ignoredTemp,
        ...sanitized
      } = body;
      void _ignoredEffort;
      void _ignoredTemp;
      response = await sendOnce(sanitized);
    }

    // If the configured model is missing, rate-limited, or unavailable, discover an active model and retry once
    if (
      [400, 404, 422, 429, 500, 502, 503].includes(response.status) &&
      deadline - Date.now() > 1200
    ) {
      const failedModel = String(body.model || "");
      if (needsVision && cachedFallbackVisionModel === failedModel) {
        cachedFallbackVisionModel = null;
      }
      if (!needsVision && cachedFallbackTextModel === failedModel) {
        cachedFallbackTextModel = null;
      }
      const fallbackModel = await discover9RouterFallbackModel(
        needsVision,
        failedModel,
        Math.min(6000, Math.max(400, deadline - Date.now() - 400)),
        parentSignal
      );
      if (fallbackModel && fallbackModel !== failedModel && deadline - Date.now() > 500) {
        const {
          reasoning_effort: _r,
          temperature: _t,
          ...cleanFallbackBody
        } = body;
        void _r;
        void _t;
        response = await sendOnce({ ...cleanFallbackBody, model: fallbackModel });
      }
    }

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as ChatCompletionResponse;
    return extractTextContent(data);
  } catch {
    return null;
  }
}

/**
 * Uses 9router text model with reasoning disabled for low latency to resolve
 * fuzzy/Indonesian/English book queries directly into rich structured metadata
 * (including synopsis, year, pages, ISBN-13, and categories).
 */
export async function resolveFuzzyBookQuery(
  query: string,
  timeoutMs = 4500,
  signal?: AbortSignal
): Promise<AiResolvedBookHint[]> {
  const cfg = getAiConfig();
  if (!cfg.configured || !query.trim() || signal?.aborted) return [];

  const raw = await call9RouterChat(
    {
      model: cfg.textModel,
      reasoning_effort: "none",
      temperature: 0.2,
      max_tokens: 720,
      messages: [
        {
          role: "system",
          content:
            'You are a fast, accurate literary librarian. Identify 1 to 4 real published books matching the query (supports typos, Indonesian, or English descriptions). Return strict minified JSON only: {"candidates":[{"title":"Canonical English or Indonesian Title","subtitle":"","authors":["Author Name"],"publishedYear":2015,"pageCount":213,"isbn":"978...","categories":["Fiction"],"synopsis":"2-3 vivid sentences summarizing the book without spoilers, written in Indonesian if the book or query is Indonesian, otherwise English.","reason":"Short match note"}]}. Never invent fake books.'
        },
        {
          role: "user",
          content: `Query: "${query.trim()}"`
        }
      ]
    },
    timeoutMs,
    false,
    signal
  );

  if (!raw) return [];
  const parsed = parseJsonLoose<{ candidates?: AiResolvedBookHint[] }>(raw);
  if (!parsed?.candidates || !Array.isArray(parsed.candidates)) return [];
  return parsed.candidates
    .filter((c) => typeof c.title === "string" && c.title.trim().length > 0)
    .slice(0, 4);
}

/**
 * Uses 9router multimodal vision model to read book title, author, and ISBN from
 * an uploaded cover photo or Kindle screenshot.
 */
export async function identifyBookFromCoverImage(
  imageDataUrl: string
): Promise<CoverVisionResult | null> {
  const cfg = getAiConfig();
  if (!cfg.configured) return null;

  const raw = await call9RouterChat(
    {
      model: cfg.visionModel,
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content:
            "You inspect photos or screenshots of book covers and Kindle screens. Extract the exact book title, author, optional subtitle, and ISBN if visible. Return strict JSON only: {\"title\":\"...\",\"author\":\"...\",\"subtitle\":\"...\",\"isbn\":\"...\",\"confidenceNote\":\"...\"}."
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Identify the book shown in this image."
            },
            {
              type: "image_url",
              image_url: { url: imageDataUrl }
            }
          ]
        }
      ]
    },
    32000,
    true
  );

  if (!raw) return null;
  const parsed = parseJsonLoose<CoverVisionResult>(raw);
  if (!parsed || !parsed.title?.trim()) return null;
  return parsed;
}

/**
 * Uses 9router multimodal vision model to transcribe stylus/pen handwriting from
 * a cropped canvas PNG into clean Indonesian or English text.
 */
export async function transcribeHandwritingImage(
  imageDataUrl: string,
  bookTitle?: string
): Promise<HandwritingOcrResult> {
  const cfg = getAiConfig();
  if (!cfg.configured) {
    return {
      text: "",
      provider: "unavailable",
      warning:
        "9router API is not configured yet. Set AI_BASE_URL and AI_API_KEY in .env.local to convert pen ink automatically, or edit this note directly."
    };
  }

  const context = bookTitle
    ? `Context: handwritten margin note in a reading journal for "${bookTitle}".`
    : "Context: handwritten margin note in a personal reading journal.";

  const raw = await call9RouterChat(
    {
      model: cfg.visionModel,
      reasoning_effort: "none",
      temperature: 0,
      max_tokens: 600,
      messages: [
        {
          role: "system",
          content:
            'You transcribe handwritten pen notes from a notebook canvas (Indonesian, English, or mixed Indonesian-English). Transcribe ONLY the handwritten words faithfully, preserving line breaks. Return strict minified JSON only: {"text":"exact transcription"}. If the image is blank or nothing legible is written, return {"text":""}.'
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `${context} Transcribe this handwritten note verbatim as JSON.`
            },
            {
              type: "image_url",
              image_url: { url: imageDataUrl }
            }
          ]
        }
      ]
    },
    22000,
    true
  );

  if (raw === null) {
    return {
      text: "",
      provider: "unavailable",
      warning:
        "Could not reach 9router vision endpoint. Your ink strokes are safely saved; tap the note to type or retry conversion."
    };
  }

  const parsed = parseJsonLoose<{ text?: string }>(raw);
  if (parsed && typeof parsed.text === "string") {
    return {
      text: parsed.text.trim(),
      provider: "9router"
    };
  }

  const cleanedPlain = raw
    .replace(/^```(?:\w+)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .replace(/^["']|["']$/g, "")
    .trim();
  const isRefusalOrEmpty =
    /^(?:\[?(?:empty|illegible|none|blank)\]?|nothing legible.*)$/i.test(
      cleanedPlain
    );

  return {
    text: isRefusalOrEmpty ? "" : cleanedPlain,
    provider: "9router"
  };
}
