import JSZip from "jszip";

const MARKUP_EXT = /\.(xhtml|html|htm|xml|svg)$/i;

const READER_CSP_META =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob: data: 'self'; style-src 'unsafe-inline' blob: data:; font-src blob: data:; script-src 'none'; object-src 'none'; frame-src 'none';" />`;

function decodeEntitiesForSchemeCheck(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    })
    .replace(/&#(\d+);?/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    })
    .replace(/[\u0000-\u0020]+/g, "")
    .toLowerCase();
}

function isDangerousUri(rawValue: string): boolean {
  const normalized = decodeEntitiesForSchemeCheck(rawValue);
  return (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/html") ||
    normalized.startsWith("data:application/xhtml") ||
    normalized.startsWith("data:image/svg+xml")
  );
}

/**
 * Multi-pass fixed-point sanitizer for EPUB XHTML/HTML/XML/SVG documents.
 * Defeats nested tags (<scr<script></script>ipt>), slash-separated event handlers
 * (<img src=x/onerror=...>), unquoted or entity-encoded javascript:/data:text/html
 * URIs, and dangerous embedded elements, then injects a strict script-src 'none' CSP meta.
 */
export function sanitizeEpubMarkup(markup: string, injectCsp = false): string {
  let current = markup;
  let prev = "";
  let passes = 0;

  while (current !== prev && passes < 6) {
    prev = current;
    passes++;

    // Remove dangerous elements (paired and self-closing / dangling)
    current = current
      .replace(
        /<(script|iframe|object|embed|applet|foreignObject)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
        ""
      )
      .replace(
        /<\/?(script|iframe|object|embed|applet|base|foreignObject)\b[^>]*\/?>/gi,
        ""
      )
      .replace(
        /<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh\b[^>]*\/?>/gi,
        ""
      )
      // Remove inline event handlers (whitespace OR slash separated, quoted or unquoted)
      .replace(
        /(?:[\s/]+)on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s/>]+)/gi,
        " "
      )
      // Neutralize dangerous URI attributes (quoted)
      .replace(
        /\b(href|src|xlink:href|action|formaction|poster)\s*=\s*(["'])([\s\S]*?)\2/gi,
        (full, attr: string, quote: string, val: string) =>
          isDangerousUri(val) ? `${attr}=${quote}#${quote}` : full
      )
      // Neutralize dangerous URI attributes (unquoted)
      .replace(
        /\b(href|src|xlink:href|action|formaction|poster)\s*=\s*([^\s"'<>`]+)/gi,
        (full, attr: string, val: string) =>
          isDangerousUri(val) ? `${attr}="#"` : full
      );
  }

  if (injectCsp && /<head\b[^>]*>/i.test(current) && !current.includes("script-src 'none'")) {
    current = current.replace(/<head\b[^>]*>/i, (tag) => `${tag}${READER_CSP_META}`);
  }

  return current;
}

export async function sanitizeEpubBuffer(
  buffer: ArrayBuffer
): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(buffer);
  const paths = Object.keys(zip.files).filter(
    (name) => !zip.files[name].dir && MARKUP_EXT.test(name)
  );
  await Promise.all(
    paths.map(async (name) => {
      // Skip OPF/NCX/container package metadata XML so EPUB spine/nav stays intact
      const lower = name.toLowerCase();
      if (
        lower.endsWith("container.xml") ||
        lower.endsWith(".opf") ||
        lower.endsWith(".ncx")
      ) {
        return;
      }
      const content = await zip.files[name].async("string");
      const injectCsp = /\.(xhtml|html|htm)$/i.test(lower);
      const cleaned = sanitizeEpubMarkup(content, injectCsp);
      if (cleaned !== content) {
        zip.file(name, cleaned);
      }
    })
  );
  return zip.generateAsync({ type: "arraybuffer" });
}
