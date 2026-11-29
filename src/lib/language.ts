/**
 * Ebook language normalization helpers.
 * Sources emit mixed forms: ISO codes ("en"), 639-2 codes ("eng"),
 * English names ("English", "German"). Normalize to ISO 639-1.
 */
const NAME_TO_CODE: Record<string, string> = {
  english: "en",
  german: "de",
  french: "fr",
  spanish: "es",
  italian: "it",
  portuguese: "pt",
  dutch: "nl",
  russian: "ru",
  arabic: "ar",
  indonesian: "id",
  malay: "ms",
  chinese: "zh",
  japanese: "ja",
  korean: "ko",
  turkish: "tr",
  polish: "pl",
  swedish: "sv",
  norwegian: "no",
  danish: "da",
  finnish: "fi",
  greek: "el",
  hebrew: "he",
  hindi: "hi",
  thai: "th",
  vietnamese: "vi",
  ukrainian: "uk",
  czech: "cs",
  slovak: "sk",
  hungarian: "hu",
  romanian: "ro",
  bulgarian: "bg",
  croatian: "hr",
  serbian: "sr",
  persian: "fa",
  "persian/farsi": "fa",
  farsi: "fa",
  afrikaans: "af",
  catalan: "ca",
  basque: "eu",
  galician: "gl",
  esperanto: "eo",
  latin: "la",
  yiddish: "yi"
};

const CODE3_TO_1: Record<string, string> = {
  eng: "en",
  deu: "de",
  ger: "de",
  fra: "fr",
  fre: "fr",
  spa: "es",
  ita: "it",
  por: "pt",
  nld: "nl",
  dut: "nl",
  rus: "ru",
  ara: "ar",
  ind: "id",
  zho: "zh",
  chi: "zh",
  jpn: "ja",
  kor: "ko",
  tur: "tr",
  pol: "pl",
  swe: "sv",
  dan: "da",
  fin: "fi",
  ell: "el",
  gre: "el",
  heb: "he",
  hin: "hi",
  tha: "th",
  vie: "vi",
  ukr: "uk",
  ces: "cs",
  cze: "cs",
  slk: "sk",
  slo: "sk",
  hun: "hu",
  ron: "ro",
  rum: "ro",
  bul: "bg",
  hrv: "hr",
  srp: "sr",
  fas: "fa",
  per: "fa",
  afr: "af",
  cat: "ca",
  eus: "eu",
  baq: "eu",
  glg: "gl",
  epo: "eo",
  lat: "la",
  yid: "yi"
};

export function normalizeToIsoLanguage(raw?: string): string | undefined {
  const token = (raw ?? "").trim().toLowerCase();
  if (!token) return undefined;
  if (NAME_TO_CODE[token]) return NAME_TO_CODE[token];
  if (CODE3_TO_1[token]) return CODE3_TO_1[token];
  if (/^[a-z]{2}$/.test(token)) return token;
  return undefined;
}

export function languageDisplayName(code?: string): string | undefined {
  const normalized = normalizeToIsoLanguage(code);
  if (!normalized) return undefined;
  try {
    const dn = new Intl.DisplayNames(["en"], {
      type: "language",
      fallback: "none"
    });
    return dn.of(normalized) ?? normalized;
  } catch {
    return normalized;
  }
}

export function languageLabelSuffix(code?: string): string {
  const name = languageDisplayName(code);
  return name ? ` · ${name}` : "";
}
