import { describe, expect, it } from "vitest";
import {
  normalizeToIsoLanguage,
  languageDisplayName,
  languageLabelSuffix
} from "@/lib/language";

describe("normalizeToIsoLanguage", () => {
  it("passes through valid ISO 639-1 codes", () => {
    expect(normalizeToIsoLanguage("en")).toBe("en");
    expect(normalizeToIsoLanguage("EN")).toBe("en");
    expect(normalizeToIsoLanguage("de")).toBe("de");
  });

  it("maps common English names to codes", () => {
    expect(normalizeToIsoLanguage("English")).toBe("en");
    expect(normalizeToIsoLanguage("english")).toBe("en");
    expect(normalizeToIsoLanguage("German")).toBe("de");
    expect(normalizeToIsoLanguage("French")).toBe("fr");
    expect(normalizeToIsoLanguage("Spanish")).toBe("es");
    expect(normalizeToIsoLanguage("Indonesian")).toBe("id");
    expect(normalizeToIsoLanguage("Persian/Farsi")).toBe("fa");
  });

  it("maps ISO 639-2/T three-letter codes (Gutendex/DOAB style)", () => {
    expect(normalizeToIsoLanguage("eng")).toBe("en");
    expect(normalizeToIsoLanguage("deu")).toBe("de");
    expect(normalizeToIsoLanguage("ger")).toBe("de");
    expect(normalizeToIsoLanguage("fra")).toBe("fr");
    expect(normalizeToIsoLanguage("fre")).toBe("fr");
  });

  it("returns undefined for empty, unknown, or non-language tokens", () => {
    expect(normalizeToIsoLanguage("")).toBeUndefined();
    expect(normalizeToIsoLanguage(undefined)).toBeUndefined();
    expect(normalizeToIsoLanguage("2.1 MB")).toBeUndefined();
    expect(normalizeToIsoLanguage("epub")).toBeUndefined();
    expect(normalizeToIsoLanguage("2021")).toBeUndefined();
    expect(normalizeToIsoLanguage("klingon")).toBeUndefined();
  });
});

describe("languageDisplayName", () => {
  it("renders English names via Intl.DisplayNames", () => {
    expect(languageDisplayName("en")).toBe("English");
    expect(languageDisplayName("de")).toBe("German");
  });

  it("falls back to the raw code when Intl has no entry", () => {
    expect(languageDisplayName("zz")).toBe("zz");
    expect(languageDisplayName(undefined)).toBeUndefined();
  });
});

describe("languageLabelSuffix", () => {
  it("builds a ' · <Name>' suffix", () => {
    expect(languageLabelSuffix("en")).toBe(" · English");
  });

  it("returns empty string for unknown language", () => {
    expect(languageLabelSuffix(undefined)).toBe("");
  });
});
