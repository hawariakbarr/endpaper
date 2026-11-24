export const ARCHIVAL_SPINE_SWATCHES = [
  { name: "Cobalt Cloth", hex: "#1F3FB0" },
  { name: "Deep Slate", hex: "#263B59" },
  { name: "Petrol Ink", hex: "#254E5A" },
  { name: "Forest Linen", hex: "#26463B" },
  { name: "Sage Binding", hex: "#3D5A47" },
  { name: "Terracotta", hex: "#8A4B38" },
  { name: "Burgundy", hex: "#7E2C2D" },
  { name: "Crimson Cloth", hex: "#9E2A2B" },
  { name: "Ochre Buckram", hex: "#9A6B2F" },
  { name: "Plum Folio", hex: "#553852" },
  { name: "Charcoal", hex: "#2C2A28" },
  { name: "Raw Linen", hex: "#C9BFA8" }
] as const;

export function pickContrastTextColor(hex: string): "#F4F2ED" | "#141414" {
  const clean = hex.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return "#F4F2ED";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;

  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.42 ? "#141414" : "#F4F2ED";
}

export function deterministicSpineColor(seed: string): {
  spineColor: string;
  spineTextColor: "#F4F2ED" | "#141414";
} {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % ARCHIVAL_SPINE_SWATCHES.length;
  const spineColor = ARCHIVAL_SPINE_SWATCHES[index].hex;
  return {
    spineColor,
    spineTextColor: pickContrastTextColor(spineColor)
  };
}

export function spineThicknessScale(pageCount?: number): number {
  if (!pageCount || pageCount <= 0) return 1;
  const normalized = pageCount / 300;
  return Math.max(0.76, Math.min(1.26, 0.72 + normalized * 0.28));
}
