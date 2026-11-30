import type {
  AnnotationStyle,
  ReaderAnnotation,
  ReaderAnnotationNote
} from "@/types/library";

export function getAnnotationStyleKind(
  ann: Pick<ReaderAnnotation, "style">
): AnnotationStyle {
  return ann.style === "underline" ? "underline" : "highlight";
}

/**
 * Returns the chronological list of notes attached to a ReaderAnnotation,
 * seamlessly migrating any legacy single `note` string into a 1-item thread.
 */
export function getAnnotationNotes(
  ann: Pick<ReaderAnnotation, "id" | "note" | "notes" | "createdAt" | "updatedAt">
): ReaderAnnotationNote[] {
  if (Array.isArray(ann.notes)) {
    return ann.notes
      .filter((n) => n && typeof n.text === "string" && n.text.trim().length > 0)
      .map((n, idx) => ({
        id: n.id || `note-${ann.id}-${idx + 1}`,
        text: n.text.trim(),
        createdAt: n.createdAt || ann.createdAt,
        updatedAt: n.updatedAt || n.createdAt || ann.updatedAt
      }));
  }
  const legacy = ann.note?.trim();
  if (legacy) {
    return [
      {
        id: `legacy-${ann.id}`,
        text: legacy,
        createdAt: ann.createdAt,
        updatedAt: ann.updatedAt
      }
    ];
  }
  return [];
}

/**
 * Normalizes a ReaderAnnotation so `style`, `notes[]`, and legacy `note` mirror
 * are always internally consistent.
 */
export function normalizeReaderAnnotation(
  ann: ReaderAnnotation
): ReaderAnnotation {
  const notes = getAnnotationNotes(ann);
  const style = getAnnotationStyleKind(ann);
  return {
    ...ann,
    style,
    notes,
    note: notes[0]?.text
  };
}

function parseCfiSortTuple(cfi?: string): number[] {
  if (!cfi) return [Number.MAX_SAFE_INTEGER];
  const nums = cfi.match(/\d+/g);
  if (!nums || nums.length === 0) return [Number.MAX_SAFE_INTEGER];
  return nums.slice(0, 12).map((n) => Number(n));
}

function compareTuples(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

export function compareAnnotationsInReadingOrder(
  a: ReaderAnnotation,
  b: ReaderAnnotation
): number {
  if (a.format === "pdf" && b.format === "pdf") {
    const pa = a.pageNumber ?? Number.MAX_SAFE_INTEGER;
    const pb = b.pageNumber ?? Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;
    const ya = a.rects?.[0]?.y ?? 0;
    const yb = b.rects?.[0]?.y ?? 0;
    if (Math.abs(ya - yb) > 0.005) return ya - yb;
    return a.createdAt.localeCompare(b.createdAt);
  }
  if (a.format === "epub" && b.format === "epub") {
    const cmp = compareTuples(
      parseCfiSortTuple(a.cfiRange),
      parseCfiSortTuple(b.cfiRange)
    );
    if (cmp !== 0) return cmp;
    return a.createdAt.localeCompare(b.createdAt);
  }
  return a.createdAt.localeCompare(b.createdAt);
}

export function getAnnotationChapterOrPageLabel(ann: ReaderAnnotation): string {
  if (ann.format === "pdf") {
    const p = ann.pageNumber ?? 1;
    return `Page ${p}`;
  }
  const loc = ann.location?.trim();
  if (loc) {
    // Strip trailing "(12%)" percentage suffix so items from the same chapter group cleanly
    const stripped = loc.replace(/\s*\(\d+%\)\s*$/, "").trim();
    if (stripped && !/^EPUB\s+\d+%$/i.test(stripped)) {
      return stripped;
    }
  }
  return "Highlights";
}

export interface AnnotationLocationGroup {
  key: string;
  label: string;
  items: ReaderAnnotation[];
}

export function groupAnnotationsByLocation(
  annotations: ReaderAnnotation[]
): AnnotationLocationGroup[] {
  const sorted = [...annotations]
    .map(normalizeReaderAnnotation)
    .sort(compareAnnotationsInReadingOrder);

  const groups: AnnotationLocationGroup[] = [];
  const byKey = new Map<string, AnnotationLocationGroup>();

  for (const ann of sorted) {
    const label = getAnnotationChapterOrPageLabel(ann);
    const key =
      ann.format === "pdf"
        ? `pdf::${ann.pageNumber ?? 1}`
        : `epub::${label.toLowerCase()}`;
    let group = byKey.get(key);
    if (!group) {
      group = { key, label, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(ann);
  }

  return groups;
}

export function formatBookNotesMarkdown(
  book: { title: string; authors?: string[] },
  annotations: ReaderAnnotation[]
): string {
  const authorLine =
    book.authors && book.authors.length > 0 ? book.authors.join(", ") : "";
  const lines: string[] = [`# ${book.title}`];
  if (authorLine) {
    lines.push(`*${authorLine}*`);
  }
  lines.push("");

  const groups = groupAnnotationsByLocation(annotations);
  for (const group of groups) {
    lines.push(`## ${group.label}`);
    lines.push("");
    for (const ann of group.items) {
      const styleLabel =
        getAnnotationStyleKind(ann) === "underline" ? "Underline" : "Highlight";
      const meta = [ann.location, `${styleLabel} · ${ann.color}`]
        .filter(Boolean)
        .join(" · ");
      lines.push(`> "${ann.text}"`);
      if (meta) {
        lines.push(`> — *${meta}*`);
      }
      const notes = getAnnotationNotes(ann);
      if (notes.length > 0) {
        lines.push("");
        for (const n of notes) {
          lines.push(`- ${n.text}`);
        }
      }
      lines.push("");
    }
  }

  return lines.join("\n").trim() + "\n";
}

export function formatAnnotationForJournal(ann: ReaderAnnotation): string {
  const notes = getAnnotationNotes(ann);
  const loc = ann.location?.trim();
  const header = loc ? `"${ann.text}" (${loc})` : `"${ann.text}"`;
  if (notes.length === 0) {
    return header;
  }
  const bulletLines = notes.map((n) => `- ${n.text}`).join("\n");
  return `${header}\n${bulletLines}`;
}
