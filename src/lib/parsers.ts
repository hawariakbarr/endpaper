import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import type { KindleImportBook } from "@/types/library";

export interface ParsedEbookMetadata {
  title: string;
  authors: string[];
  synopsis: string;
  publishedYear?: number;
  pageCount?: number;
  isbn?: string;
  language?: string;
  categories?: string[];
  coverDataUrl?: string;
  format: "epub" | "pdf";
}

function cleanFilenameTitle(filename: string): string {
  return filename
    .replace(/\.(epub|pdf|txt)$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractXmlTag(xml: string, tagName: string): string | undefined {
  const regex = new RegExp(
    `<(?:[a-z0-9_-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${tagName}>`,
    "i"
  );
  const match = xml.match(regex);
  return match ? decodeXmlEntities(match[1]) : undefined;
}

function extractXmlTags(xml: string, tagName: string): string[] {
  const regex = new RegExp(
    `<(?:[a-z0-9_-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${tagName}>`,
    "gi"
  );
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    const clean = decodeXmlEntities(match[1]);
    if (clean) results.push(clean);
  }
  return results;
}

export async function parseEpubMetadata(
  buffer: ArrayBuffer,
  filename: string
): Promise<ParsedEbookMetadata> {
  const fallbackTitle = cleanFilenameTitle(filename) || "Untitled Book";

  try {
    const zip = await JSZip.loadAsync(buffer);
    const containerFile = zip.file("META-INF/container.xml");
    let opfPath: string | undefined;

    if (containerFile) {
      const containerXml = await containerFile.async("string");
      const fullPathMatch = containerXml.match(/full-path=["']([^"']+)["']/i);
      opfPath = fullPathMatch?.[1];
    }

    if (!opfPath) {
      opfPath = Object.keys(zip.files).find((k) => k.toLowerCase().endsWith(".opf"));
    }

    if (!opfPath || !zip.file(opfPath)) {
      return {
        title: fallbackTitle,
        authors: ["Unknown Author"],
        synopsis: "",
        format: "epub"
      };
    }

    const opfXml = await zip.file(opfPath)!.async("string");
    const opfDir = opfPath.includes("/")
      ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1)
      : "";

    const title = extractXmlTag(opfXml, "title") || fallbackTitle;
    const creators = extractXmlTags(opfXml, "creator");
    const description = extractXmlTag(opfXml, "description") || "";
    const dateRaw = extractXmlTag(opfXml, "date");
    const yearMatch = dateRaw?.match(/\b(1\d{3}|20\d{2})\b/);
    const publishedYear = yearMatch ? Number(yearMatch[1]) : undefined;
    const language = extractXmlTag(opfXml, "language")?.slice(0, 2);
    const subjects = extractXmlTags(opfXml, "subject").slice(0, 5);
    const identifiers = extractXmlTags(opfXml, "identifier");
    const isbnRaw = identifiers
      .map((id) => id.replace(/[^0-9Xx]/g, ""))
      .find((id) => id.length === 13 || id.length === 10);

    // Estimate page count from number of HTML chapters in manifest/spine
    const spineItems = (opfXml.match(/<itemref\b/gi) || []).length;
    const estimatedPages = spineItems > 0 ? Math.max(80, spineItems * 14) : undefined;

    // Locate cover image inside the EPUB package
    let coverDataUrl: string | undefined;
    const metaCoverMatch =
      opfXml.match(/<meta[^>]*name=["']cover["'][^>]*content=["']([^"']+)["']/i) ||
      opfXml.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']cover["']/i);
    const coverId = metaCoverMatch?.[1];

    let coverHref: string | undefined;
    let coverMime = "image/jpeg";

    const itemTags = opfXml.match(/<item\b[^>]*>/gi) || [];
    for (const tag of itemTags) {
      const id = tag.match(/id=["']([^"']+)["']/i)?.[1];
      const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
      const props = tag.match(/properties=["']([^"']+)["']/i)?.[1] || "";
      const mediaType = tag.match(/media-type=["']([^"']+)["']/i)?.[1] || "";

      if (
        href &&
        mediaType.startsWith("image/") &&
        (props.includes("cover-image") || (coverId && id === coverId))
      ) {
        coverHref = decodeURIComponent(href);
        coverMime = mediaType;
        break;
      }
    }

    if (!coverHref) {
      const guessPath = Object.keys(zip.files).find((k) =>
        /cover.*\.(jpe?g|png|webp)$/i.test(k)
      );
      if (guessPath) {
        coverHref = guessPath.startsWith(opfDir)
          ? guessPath.slice(opfDir.length)
          : guessPath;
        if (guessPath.toLowerCase().endsWith(".png")) coverMime = "image/png";
        if (guessPath.toLowerCase().endsWith(".webp")) coverMime = "image/webp";
      }
    }

    if (coverHref) {
      const targetFile = zip.file(`${opfDir}${coverHref}`) || zip.file(coverHref);
      if (targetFile) {
        const b64 = await targetFile.async("base64");
        if (b64.length > 0 && b64.length < 6 * 1024 * 1024) {
          coverDataUrl = `data:${coverMime};base64,${b64}`;
        }
      }
    }

    return {
      title,
      authors: creators.length ? creators : ["Unknown Author"],
      synopsis: description.slice(0, 900),
      publishedYear,
      pageCount: estimatedPages,
      isbn: isbnRaw,
      language,
      ...(subjects.length > 0 ? { categories: subjects } : {}),
      coverDataUrl,
      format: "epub"
    };
  } catch {
    return {
      title: fallbackTitle,
      authors: ["Unknown Author"],
      synopsis: "",
      format: "epub"
    };
  }
}

export async function parsePdfMetadata(
  buffer: ArrayBuffer,
  filename: string
): Promise<ParsedEbookMetadata> {
  const fallbackTitle = cleanFilenameTitle(filename) || "Untitled PDF";

  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const title = doc.getTitle()?.trim() || fallbackTitle;
    const authorRaw = doc.getAuthor()?.trim();
    const subject = doc.getSubject()?.trim() || "";
    const keywordsRaw = doc.getKeywords()?.trim() || "";
    const pdfCategories = keywordsRaw
      ? keywordsRaw
          .split(/[,;]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 5)
      : [];
    const pageCount = doc.getPageCount() || undefined;
    const created = doc.getCreationDate();
    const publishedYear = created ? created.getFullYear() : undefined;

    return {
      title,
      authors: authorRaw
        ? authorRaw
            .split(/[,;&]/)
            .map((a) => a.trim())
            .filter(Boolean)
        : ["Unknown Author"],
      synopsis: subject,
      publishedYear:
        publishedYear && publishedYear >= 1800 && publishedYear <= 2100
          ? publishedYear
          : undefined,
      pageCount,
      ...(pdfCategories.length > 0 ? { categories: pdfCategories } : {}),
      format: "pdf"
    };
  } catch {
    return {
      title: fallbackTitle,
      authors: ["Unknown Author"],
      synopsis: "",
      format: "pdf"
    };
  }
}

/**
 * Parses official Kindle "My Clippings.txt" exports into grouped books + highlights.
 */
export function parseKindleClippings(rawText: string): KindleImportBook[] {
  const cleaned = rawText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const blocks = cleaned
    .split(/={5,}\s*\n?/)
    .map((b) => b.trim())
    .filter(Boolean);

  const grouped = new Map<string, KindleImportBook>();

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter((l, idx) => idx < 2 || l.length > 0);

    if (lines.length < 3) continue;

    const headerLine = lines[0].replace(/^\uFEFF/, "").trim();
    const metaLine = lines[1] || "";
    const quoteText = lines.slice(2).join(" ").trim();

    if (!quoteText) continue;
    // Skip empty bookmarks
    if (/bookmark/i.test(metaLine) && quoteText.length < 4) continue;

    // Extract "Book Title (Author Name)" handling nested parentheses safely
    let title = headerLine;
    let author = "Unknown Author";
    const lastOpen = headerLine.lastIndexOf("(");
    const lastClose = headerLine.lastIndexOf(")");
    if (lastOpen > 0 && lastClose === headerLine.length - 1) {
      title = headerLine.slice(0, lastOpen).trim();
      const rawAuthor = headerLine.slice(lastOpen + 1, lastClose).trim();
      if (rawAuthor) {
        // Handle "Last, First" Kindle format
        if (rawAuthor.includes(",") && !rawAuthor.includes(";")) {
          const [last, first] = rawAuthor.split(",").map((s) => s.trim());
          author = first && last ? `${first} ${last}` : rawAuthor;
        } else {
          author = rawAuthor;
        }
      }
    }

    const locMatch = metaLine.match(/(?:location|loc\.?|page)\s*([\d-]+)/i);
    const location = locMatch ? `Kindle ${locMatch[0].trim()}` : undefined;
    const dateMatch = metaLine.match(/Added on\s+(.+)$/i);
    const addedAt = dateMatch?.[1]?.trim();

    const key = `${title.toLowerCase()}::${author.toLowerCase()}`;
    const entry = grouped.get(key) || {
      title,
      author,
      highlights: []
    };

    const alreadyExists = entry.highlights.some(
      (h) => h.text.toLowerCase() === quoteText.toLowerCase()
    );
    if (!alreadyExists) {
      entry.highlights.push({
        text: quoteText,
        location,
        addedAt
      });
    }

    grouped.set(key, entry);
  }

  return Array.from(grouped.values()).filter((b) => b.highlights.length > 0);
}
