import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  isApprovedRemoteEbookUrl,
  isPrivateOrLoopbackHost
} from "@/lib/ebook-storage";
import {
  clearSourceRegistryCache,
  getHarvestSources,
  getSourceRecord,
  isRegistrySourceEnabled,
  loadSourceRegistry
} from "@/lib/source-registry";

describe("YAML Source Registry (config/sources.yaml)", () => {
  const originalEnvPath = process.env.ENDPAPER_SOURCES_PATH;
  const tempDirs: string[] = [];

  function writeTempYaml(content: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "endpaper-registry-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "sources.yaml");
    fs.writeFileSync(filePath, content, "utf8");
    return filePath;
  }

  afterEach(() => {
    if (originalEnvPath === undefined) {
      delete process.env.ENDPAPER_SOURCES_PATH;
    } else {
      process.env.ENDPAPER_SOURCES_PATH = originalEnvPath;
    }
    clearSourceRegistryCache();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads and validates config/sources.yaml with S1-S4 harvest priorities, rate limits, fallbacks, and live sources", () => {
    const sources = loadSourceRegistry();
    expect(sources).toHaveLength(15);
    expect(sources.filter((s) => s.enabled)).toHaveLength(14);
    expect(isRegistrySourceEnabled("zlib")).toBe(true);
    expect(isRegistrySourceEnabled("welib")).toBe(true);
    expect(isRegistrySourceEnabled("libgen")).toBe(true);

    const harvest = getHarvestSources();
    expect(harvest.map((s) => s.id)).toEqual([
      "bne_digital",
      "gallica",
      "manybooks",
      "feedbooks"
    ]);
    expect(harvest.map((s) => s.priority)).toEqual([1, 2, 3, 4]);
    expect(harvest.map((s) => s.rate)).toEqual([
      { rps: 0.5, concurrency: 2 },
      { rps: 0.5, concurrency: 2 },
      { rps: 0.5, concurrency: 1 },
      { rps: 0.5, concurrency: 1 }
    ]);

    const feedbooks = getSourceRecord("feedbooks");
    expect(feedbooks?.pre_flight?.max_retries).toBe(1);
    expect(feedbooks?.fallback_sources).toEqual([
      "gallica",
      "manybooks",
      "gutendex",
      "standard_ebooks"
    ]);

    const gallica = getSourceRecord("gallica");
    expect(gallica?.engine).toBe("sru");
    expect(gallica?.extract?.url_templates?.epub).toContain("<<ARK>>.epub");
    expect(gallica?.extract?.url_templates?.pdf).toContain("<<ARK>>.pdf");

    expect(isRegistrySourceEnabled("standard_ebooks")).toBe(true);
    expect(isRegistrySourceEnabled("doab")).toBe(false);
  });

  it("rejects invalid YAML and schema violations cleanly", () => {
    const duplicateIdPath = writeTempYaml(`
sources:
  - id: dup_source
    name: First
    priority: 1
    enabled: true
    mode: harvest
    engine: html
    rate: { rps: 0.5, concurrency: 1 }
  - id: dup_source
    name: Second
    priority: 2
    enabled: true
    mode: harvest
    engine: html
    rate: { rps: 0.5, concurrency: 1 }
`);
    expect(() => loadSourceRegistry(duplicateIdPath)).toThrow(/Duplicate source id/i);

    const badSchemaPath = writeTempYaml(`
sources:
  - id: broken_source
    name: Broken
    priority: 0
    enabled: true
    mode: harvest
    engine: ftp
    rate: { rps: -1, concurrency: 0 }
`);
    expect(() => loadSourceRegistry(badSchemaPath)).toThrow();
  });

  it("allows any public HTTPS ebook host without a domain allowlist while blocking HTTP, private, loopback, and metadata addresses", () => {
    expect(
      isApprovedRemoteEbookUrl("https://bnedigital.bne.es/item/12345.epub")
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("https://gallica.bnf.fr/ark:/12148/bpt6k1234.epub")
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("https://manybooks.net/books/get/123/epub")
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("https://www.feedbooks.com/book/100.epub")
    ).toBe(true);
    expect(
      isApprovedRemoteEbookUrl("https://books.university-press.example/novel.pdf")
    ).toBe(true);

    const blockedUrls = [
      "http://books.university-press.example/insecure.epub",
      "https://localhost/secret.epub",
      "https://127.0.0.1/secret.epub",
      "https://10.0.0.1/secret.epub",
      "https://172.16.0.5/secret.epub",
      "https://192.168.1.10/secret.epub",
      "https://0.0.0.0/secret.epub",
      "https://[::1]/secret.epub",
      "https://[fd00::1]/secret.epub",
      "https://169.254.169.254/latest/meta-data/",
      "https://[::ffff:127.0.0.1]/secret.epub"
    ];

    for (const url of blockedUrls) {
      expect(isApprovedRemoteEbookUrl(url), `expected ${url} to be blocked`).toBe(
        false
      );
    }

    expect(isPrivateOrLoopbackHost("127.0.0.5")).toBe(true);
    expect(isPrivateOrLoopbackHost("172.31.255.1")).toBe(true);
    expect(isPrivateOrLoopbackHost("172.32.0.1")).toBe(false);
    expect(isPrivateOrLoopbackHost("fc00::dead:beef")).toBe(true);
    expect(isPrivateOrLoopbackHost("gallica.bnf.fr")).toBe(false);
  });
});
