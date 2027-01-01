import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { z } from "zod";

const DiscoverConfigSchema = z
  .object({
    item_selector: z.string().trim().min(1).optional(),
    link_selector: z.string().trim().min(1).optional(),
    title_selector: z.string().trim().min(1).optional(),
    author_selector: z.string().trim().min(1).optional(),
    pagination_selector: z.string().trim().min(1).optional(),
    default_cql: z.string().trim().min(1).optional(),
    min_pages: z.number().int().positive().optional(),
    max_pages: z.number().int().positive().optional()
  })
  .optional();

const ExtractConfigSchema = z
  .object({
    format_preference: z.array(z.enum(["epub", "pdf"])).min(1).optional(),
    url_templates: z
      .object({
        epub: z.string().trim().min(1).optional(),
        pdf: z.string().trim().min(1).optional()
      })
      .optional(),
    skip_formats: z.array(z.string().trim().min(1)).optional(),
    skip_markers: z.array(z.string().trim().min(1)).optional(),
    view_only_markers: z.array(z.string().trim().min(1)).optional(),
    ocr_check: z.boolean().optional()
  })
  .optional();

const PreFlightConfigSchema = z
  .object({
    check_url: z.string().trim().url().optional(),
    down_markers: z.array(z.string().trim().min(1)).optional(),
    max_retries: z.number().int().min(0).max(5).optional(),
    min_links: z.number().int().min(0).optional()
  })
  .optional();

const RateConfigSchema = z.object({
  rps: z.number().positive(),
  concurrency: z.number().int().positive()
});

export const SourceRecordSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]+$/, "Source id must be lowercase alphanumeric/underscore"),
  name: z.string().trim().min(1),
  priority: z.number().int().positive(),
  enabled: z.boolean(),
  mode: z.enum(["harvest", "live"]),
  engine: z.enum(["html", "sru", "json", "builtin"]),
  language: z.string().trim().min(2).max(8).optional(),
  entry: z.array(z.string().trim().min(1)).optional(),
  rights_marker: z.array(z.string().trim().min(1)).optional(),
  discover: DiscoverConfigSchema,
  extract: ExtractConfigSchema,
  pre_flight: PreFlightConfigSchema,
  fallback_sources: z.array(z.string().trim().min(1)).optional(),
  rate: RateConfigSchema,
  synopsis: z.string().trim().min(1).optional(),
  confidence_note: z.string().trim().min(1).optional(),
  quirks: z.string().trim().min(1).optional(),
  notes: z.string().trim().min(1).optional()
});

export const SourcesRegistrySchema = z
  .object({
    sources: z.array(SourceRecordSchema).min(1)
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < data.sources.length; i += 1) {
      const id = data.sources[i].id;
      if (seen.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["sources", i, "id"],
          message: `Duplicate source id "${id}"`
        });
      }
      seen.add(id);
    }
  });

export type SourceRecord = z.infer<typeof SourceRecordSchema>;
export type SourcesRegistry = z.infer<typeof SourcesRegistrySchema>;

interface CachedRegistryEntry {
  resolvedPath: string;
  mtimeMs: number;
  checkedAt: number;
  sources: SourceRecord[];
  byId: Map<string, SourceRecord>;
}

const STAT_REVALIDATE_TTL_MS = 5000;
let cachedEntry: CachedRegistryEntry | null = null;

function getModuleRelativeConfigPath(): string {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(thisDir, "../../config/sources.yaml");
}

export function resolveSourceRegistryPath(customPath?: string): string {
  if (customPath?.trim()) {
    return path.resolve(customPath.trim());
  }
  const envPath = process.env.ENDPAPER_SOURCES_PATH?.trim();
  if (envPath) {
    return path.resolve(envPath);
  }
  const cwdCandidate = path.join(process.cwd(), "config", "sources.yaml");
  if (fs.existsSync(cwdCandidate)) {
    return cwdCandidate;
  }
  return getModuleRelativeConfigPath();
}

function loadCachedEntry(customPath?: string): CachedRegistryEntry {
  const resolvedPath = resolveSourceRegistryPath(customPath);
  const now = Date.now();
  if (
    !customPath &&
    cachedEntry &&
    cachedEntry.resolvedPath === resolvedPath &&
    now - cachedEntry.checkedAt < STAT_REVALIDATE_TTL_MS
  ) {
    return cachedEntry;
  }

  const stat = fs.statSync(/*turbopackIgnore: true*/ resolvedPath);

  if (
    cachedEntry &&
    cachedEntry.resolvedPath === resolvedPath &&
    cachedEntry.mtimeMs === stat.mtimeMs
  ) {
    cachedEntry.checkedAt = now;
    return cachedEntry;
  }

  const rawYaml = fs.readFileSync(/*turbopackIgnore: true*/ resolvedPath, "utf8");
  const parsedYaml: unknown = YAML.parse(rawYaml);
  const validated = SourcesRegistrySchema.parse(parsedYaml);

  const byId = new Map<string, SourceRecord>();
  for (const record of validated.sources) {
    byId.set(record.id, record);
  }

  const entry: CachedRegistryEntry = {
    resolvedPath,
    mtimeMs: stat.mtimeMs,
    checkedAt: now,
    sources: validated.sources,
    byId
  };
  cachedEntry = entry;
  return entry;
}

export function loadSourceRegistry(customPath?: string): SourceRecord[] {
  return [...loadCachedEntry(customPath).sources];
}

export function clearSourceRegistryCache(): void {
  cachedEntry = null;
}

export function getSourceRecord(
  id: string,
  customPath?: string
): SourceRecord | undefined {
  return loadCachedEntry(customPath).byId.get(id);
}

export function isRegistrySourceEnabled(
  id: string,
  customPath?: string
): boolean {
  const record = getSourceRecord(id, customPath);
  return Boolean(record?.enabled);
}

export function getHarvestSources(
  sourceId?: string,
  customPath?: string
): SourceRecord[] {
  const entry = loadCachedEntry(customPath);
  if (sourceId) {
    const record = entry.byId.get(sourceId);
    if (!record || record.mode !== "harvest") {
      return [];
    }
    return [record];
  }
  return entry.sources
    .filter((source) => source.enabled && source.mode === "harvest")
    .sort((a, b) => a.priority - b.priority);
}
