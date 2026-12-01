import type {
  WrapUpActivityBucket,
  WrapUpBookStat,
  WrapUpPersona,
  WrapUpReadingAura,
  WrapUpSummary
} from "@/lib/wrap-up";

export const WRAP_UP_STORY_WIDTH = 1080;
export const WRAP_UP_STORY_HEIGHT = 1920;
export const WRAP_UP_SAFE_TOP = 200;
export const WRAP_UP_SAFE_BOTTOM = 1690;

export type WrapUpSlideId =
  | "opening"
  | "persona"
  | "mosaic"
  | "rhythm"
  | "lines"
  | "poster";

export type WrapUpCardTheme = "wrapped" | "paper" | "night";

export type WrappedSlideMotif = "confetti" | "aura" | "ribbons";

export interface WrappedSlideVisual {
  slide: WrapUpSlideId;
  vibeLabel: string;
  gradientStops: [string, string, string];
  orbColors: [string, string, string];
  accent: string;
  accentSoft: string;
  ink: string;
  muted: string;
  surface: string;
  surfaceBorder: string;
  motif: WrappedSlideMotif;
  hasConfetti: boolean;
  hasRibbons: boolean;
}

export interface WrapUpCanvasInput {
  summary: WrapUpSummary;
  slide: WrapUpSlideId;
  theme: WrapUpCardTheme;
  keptLineIndex?: number;
  coverImages?: Map<string, HTMLImageElement>;
}

interface WrapUpPalette {
  bg: string;
  sheet: string;
  surface: string;
  ink: string;
  muted: string;
  accent: string;
  accentSoft: string;
  cobalt: string;
  cobaltSoft: string;
  terracotta: string;
  terracottaSoft: string;
  sage: string;
  sageSoft: string;
  amber: string;
  hairline: string;
  ruleStrong: string;
  grain: string;
  shadow: string;
}

const SERIF_FONT = '"Newsreader", Georgia, serif';
const SANS_FONT = '"Inter Tight", "Inter", system-ui, sans-serif';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) {
    return `rgba(245, 158, 11, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(245, 158, 11, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getWrappedSlideVisual(
  slide: WrapUpSlideId,
  aura: WrapUpReadingAura
): WrappedSlideVisual {
  const baseTypography = {
    ink: "#FFFDF9",
    muted: "rgba(255, 250, 242, 0.80)",
    surface: "rgba(255, 255, 255, 0.10)",
    surfaceBorder: "rgba(255, 255, 255, 0.22)"
  };

  switch (slide) {
    case "opening":
      return {
        slide,
        vibeLabel: "Sunset Coral",
        gradientStops: ["#1A0F1F", "#B83B28", "#EA580C"],
        orbColors: ["#F59E0B", "#FB7185", "#B83B28"],
        accent: "#FDE047",
        accentSoft: "rgba(253, 224, 71, 0.18)",
        ...baseTypography,
        motif: "confetti",
        hasConfetti: true,
        hasRibbons: true
      };
    case "persona":
      return {
        slide,
        vibeLabel: aura.label || "Reading Aura",
        gradientStops: ["#120D1D", aura.primaryHex, aura.secondaryHex],
        orbColors: [aura.primaryHex, aura.secondaryHex, aura.tertiaryHex],
        accent: aura.tertiaryHex,
        accentSoft: hexToRgba(aura.tertiaryHex, 0.2),
        ...baseTypography,
        motif: "aura",
        hasConfetti: false,
        hasRibbons: true
      };
    case "mosaic":
      return {
        slide,
        vibeLabel: "Royal Cobalt & Rose",
        gradientStops: ["#0B1636", "#1D4ED8", "#7C3AED"],
        orbColors: ["#EC4899", "#38BDF8", "#1D4ED8"],
        accent: "#F9A8D4",
        accentSoft: "rgba(249, 168, 212, 0.20)",
        ...baseTypography,
        motif: "ribbons",
        hasConfetti: false,
        hasRibbons: true
      };
    case "rhythm":
      return {
        slide,
        vibeLabel: "Emerald & Electric Gold",
        gradientStops: ["#061E17", "#0F5132", "#15803D"],
        orbColors: ["#EAB308", "#A3E635", "#10B981"],
        accent: "#FACC15",
        accentSoft: "rgba(250, 204, 21, 0.20)",
        ...baseTypography,
        motif: "ribbons",
        hasConfetti: false,
        hasRibbons: true
      };
    case "lines":
      return {
        slide,
        vibeLabel: "Velvet Plum & Rose Gold",
        gradientStops: ["#1C0D26", "#701A55", "#9D174D"],
        orbColors: ["#FDBA74", "#F472B6", "#A855F7"],
        accent: "#FDBA74",
        accentSoft: "rgba(253, 186, 116, 0.20)",
        ...baseTypography,
        motif: "aura",
        hasConfetti: false,
        hasRibbons: true
      };
    case "poster":
      return {
        slide,
        vibeLabel: "Obsidian Gala",
        gradientStops: ["#0C0B10", "#171226", "#0C0B10"],
        orbColors: [aura.primaryHex, aura.secondaryHex, "#F59E0B"],
        accent: "#FBBF24",
        accentSoft: "rgba(251, 191, 36, 0.20)",
        ...baseTypography,
        motif: "confetti",
        hasConfetti: true,
        hasRibbons: true
      };
  }
}

function buildWrappedPalette(
  visual: WrappedSlideVisual,
  aura: WrapUpReadingAura
): WrapUpPalette {
  return {
    bg: visual.gradientStops[0],
    sheet: visual.surface,
    surface: "rgba(255, 255, 255, 0.14)",
    ink: visual.ink,
    muted: visual.muted,
    accent: visual.accent,
    accentSoft: visual.accentSoft,
    cobalt: aura.primaryHex,
    cobaltSoft: hexToRgba(aura.primaryHex, 0.22),
    terracotta: visual.accent,
    terracottaSoft: visual.accentSoft,
    sage: aura.secondaryHex,
    sageSoft: hexToRgba(aura.secondaryHex, 0.22),
    amber: "#FDE047",
    hairline: visual.surfaceBorder,
    ruleStrong: "rgba(255, 255, 255, 0.34)",
    grain: "rgba(255, 255, 255, 0.032)",
    shadow: "rgba(0, 0, 0, 0.36)"
  };
}

export function getWrapUpPalette(theme: WrapUpCardTheme): WrapUpPalette {
  if (theme === "wrapped") {
    return buildWrappedPalette(
      getWrappedSlideVisual("opening", {
        primaryHex: "#EA580C",
        secondaryHex: "#F59E0B",
        tertiaryHex: "#FDE68A",
        label: "Sunrise & Amber",
        moodDescription: "Warm, open-paged, and ready for the first chapter."
      }),
      {
        primaryHex: "#EA580C",
        secondaryHex: "#F59E0B",
        tertiaryHex: "#FDE68A",
        label: "Sunrise & Amber",
        moodDescription: "Warm, open-paged, and ready for the first chapter."
      }
    );
  }
  if (theme === "night") {
    return {
      bg: "#151311",
      sheet: "#1F1C19",
      surface: "#2A2521",
      ink: "#F4EDE2",
      muted: "#A49B8E",
      accent: "#DC8868",
      accentSoft: "rgba(220, 136, 104, 0.17)",
      cobalt: "#7CA2D6",
      cobaltSoft: "rgba(124, 162, 214, 0.17)",
      terracotta: "#DC8868",
      terracottaSoft: "rgba(220, 136, 104, 0.17)",
      sage: "#7EA48A",
      sageSoft: "rgba(126, 164, 138, 0.17)",
      amber: "#E0A82E",
      hairline: "rgba(244, 237, 226, 0.15)",
      ruleStrong: "rgba(244, 237, 226, 0.25)",
      grain: "rgba(255, 248, 236, 0.025)",
      shadow: "rgba(0, 0, 0, 0.50)"
    };
  }
  return {
    bg: "#F6F2EA",
    sheet: "#FCF9F2",
    surface: "#EDE6D8",
    ink: "#231F1B",
    muted: "#726A5F",
    accent: "#B85D3B",
    accentSoft: "rgba(184, 93, 59, 0.12)",
    cobalt: "#2B4C7E",
    cobaltSoft: "rgba(43, 76, 126, 0.12)",
    terracotta: "#B85D3B",
    terracottaSoft: "rgba(184, 93, 59, 0.12)",
    sage: "#4D6B57",
    sageSoft: "rgba(77, 107, 87, 0.13)",
    amber: "#B07D2B",
    hairline: "rgba(35, 31, 27, 0.13)",
    ruleStrong: "rgba(35, 31, 27, 0.22)",
    grain: "rgba(35, 31, 27, 0.022)",
    shadow: "rgba(35, 25, 16, 0.16)"
  };
}

function getPersonaAccentTokens(
  pal: WrapUpPalette,
  accent: WrapUpPersona["accent"]
): { color: string; soft: string } {
  if (accent === "cobalt") {
    return { color: pal.cobalt, soft: pal.cobaltSoft };
  }
  if (accent === "sage") {
    return { color: pal.sage, soft: pal.sageSoft };
  }
  return { color: pal.terracotta, soft: pal.terracottaSoft };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatNumber(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString("en-US");
}

function isLightHexColor(hex: string): boolean {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62;
}

export function wrapCanvasLines(
  text: string,
  maxWidth: number,
  measure: (candidate: string) => number,
  maxLines = 10,
  addEllipsisOnTruncate = false
): string[] {
  const paragraphs = text.replace(/\r/g, "").split("\n");
  const lines: string[] = [];
  let truncated = false;

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const words = paragraphs[pIdx].trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (lines.length > 0 && lines.length < maxLines) {
        lines.push("");
      }
      continue;
    }

    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (measure(candidate) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
        if (lines.length >= maxLines) {
          truncated = true;
          break;
        }
      }
    }

    if (lines.length < maxLines) {
      lines.push(current);
    } else if (!truncated && pIdx < paragraphs.length) {
      truncated = true;
    }

    if (lines.length >= maxLines) {
      if (pIdx < paragraphs.length - 1) truncated = true;
      break;
    }
  }

  const sliced = lines.slice(0, maxLines);
  if (addEllipsisOnTruncate && truncated && sliced.length > 0) {
    let last = sliced[sliced.length - 1].replace(/[.,;:\s]+$/, "");
    while (last.length > 1 && measure(`${last}…`) > maxWidth) {
      last = last.slice(0, -1).trimEnd();
    }
    sliced[sliced.length - 1] = `${last}…`;
  }
  return sliced;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawPaperGrain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  grainColor: string
) {
  ctx.save();
  ctx.fillStyle = grainColor;
  let seed = 12012026;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < 1600; i++) {
    const x = Math.floor(rand() * w);
    const y = Math.floor(rand() * h);
    const s = rand() > 0.72 ? 2 : 1;
    ctx.fillRect(x, y, s, s);
  }
  ctx.restore();
}

function drawTrackedCaps(
  ctx: CanvasRenderingContext2D,
  text: string,
  anchorX: number,
  y: number,
  tracking = 4,
  align: "center" | "left" | "right" = "center",
  maxWidth?: number
) {
  const chars = Array.from(text.toUpperCase());
  if (chars.length === 0) return;
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const rawTotal =
    widths.reduce((s, w) => s + w, 0) + Math.max(0, chars.length - 1) * tracking;
  const scaleX =
    maxWidth && rawTotal > maxWidth && rawTotal > 0 ? maxWidth / rawTotal : 1;

  ctx.save();
  ctx.translate(anchorX, y);
  if (scaleX < 1) {
    ctx.scale(scaleX, 1);
  }
  let x =
    align === "center"
      ? -rawTotal / 2
      : align === "right"
        ? -rawTotal
        : 0;
  ctx.textAlign = "left";
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, 0);
    x += widths[i] + tracking;
  }
  ctx.restore();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  opts: {
    cx: number;
    cy: number;
    text: string;
    fill: string;
    stroke: string;
    textColor: string;
    fontSize?: number;
    tracking?: number;
    height?: number;
    padX?: number;
    maxWidth?: number;
  }
) {
  const {
    cx,
    cy,
    text,
    fill,
    stroke,
    textColor,
    fontSize = 18,
    tracking = 3.5,
    height = 46,
    padX = 28,
    maxWidth = 760
  } = opts;

  ctx.save();
  ctx.font = `600 ${fontSize}px ${SANS_FONT}`;
  ctx.textBaseline = "middle";
  const upper = text.toUpperCase();
  const measured =
    ctx.measureText(upper).width + Math.max(0, upper.length - 1) * tracking;
  const w = Math.min(maxWidth, measured + padX * 2);
  const x = cx - w / 2;
  const y = cy - height / 2;

  roundRectPath(ctx, x, y, w, height, height / 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = textColor;
  drawTrackedCaps(ctx, upper, cx, cy + 1, tracking, "center", w - padX * 1.4);
  ctx.restore();
}

function drawSheetCard(
  ctx: CanvasRenderingContext2D,
  pal: WrapUpPalette,
  x: number,
  y: number,
  w: number,
  h: number,
  radius = 24,
  borderColor?: string
) {
  ctx.save();
  ctx.shadowColor = pal.shadow;
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = pal.sheet;
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = borderColor || pal.hairline;
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.stroke();
  ctx.restore();
}

function drawArchivalFrame(
  ctx: CanvasRenderingContext2D,
  pal: WrapUpPalette,
  summary: WrapUpSummary
) {
  ctx.save();
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, WRAP_UP_STORY_WIDTH, WRAP_UP_STORY_HEIGHT);
  drawPaperGrain(ctx, WRAP_UP_STORY_WIDTH, WRAP_UP_STORY_HEIGHT, pal.grain);

  // Subtle fine-press double hairline border
  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 2;
  ctx.strokeRect(
    48,
    48,
    WRAP_UP_STORY_WIDTH - 96,
    WRAP_UP_STORY_HEIGHT - 96
  );
  ctx.lineWidth = 1;
  ctx.strokeRect(
    60,
    60,
    WRAP_UP_STORY_WIDTH - 120,
    WRAP_UP_STORY_HEIGHT - 120
  );

  // Top header inside IG safe zone (y >= 200)
  ctx.fillStyle = pal.muted;
  ctx.font = `600 18px ${SANS_FONT}`;
  ctx.textBaseline = "middle";
  drawTrackedCaps(ctx, "ENDPAPER · READING WRAP-UP", 96, 232, 4, "left", 470);

  const badgeText = summary.periodLabel.toUpperCase();
  ctx.font = `600 17px ${SANS_FONT}`;
  const badgeMeasured =
    ctx.measureText(badgeText).width +
    Math.max(0, badgeText.length - 1) * 3 +
    46;
  const badgeW = clamp(badgeMeasured, 130, 340);
  const badgeX = WRAP_UP_STORY_WIDTH - 96 - badgeW;
  roundRectPath(ctx, badgeX, 209, badgeW, 44, 22);
  ctx.fillStyle = pal.accentSoft;
  ctx.fill();
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = pal.accent;
  drawTrackedCaps(
    ctx,
    badgeText,
    badgeX + badgeW / 2,
    232,
    3,
    "center",
    badgeW - 30
  );

  // Top rule
  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(96, 274);
  ctx.lineTo(WRAP_UP_STORY_WIDTH - 96, 274);
  ctx.stroke();

  // Bottom rule & colophon inside IG safe zone (y <= 1690)
  ctx.beginPath();
  ctx.moveTo(96, 1624);
  ctx.lineTo(WRAP_UP_STORY_WIDTH - 96, 1624);
  ctx.stroke();

  ctx.fillStyle = pal.muted;
  ctx.font = `600 17px ${SANS_FONT}`;
  drawTrackedCaps(
    ctx,
    "ENDPAPER · MADE FOR QUIET PAGES",
    WRAP_UP_STORY_WIDTH / 2,
    1662,
    5,
    "center"
  );
  ctx.restore();
}

function drawFourPointSparkle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  alpha: number
) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r * 0.28, cy - r * 0.28);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx + r * 0.28, cy + r * 0.28);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r * 0.28, cy + r * 0.28);
  ctx.lineTo(cx - r, cy);
  ctx.lineTo(cx - r * 0.28, cy - r * 0.28);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawWrappedConfetti(
  ctx: CanvasRenderingContext2D,
  visual: WrappedSlideVisual
) {
  const palette = [
    visual.accent,
    visual.orbColors[0],
    visual.orbColors[1],
    visual.orbColors[2],
    "#FFFFFF"
  ];
  let seed = visual.slide === "opening" ? 20260101 : 20261231;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  ctx.save();
  for (let i = 0; i < 42; i++) {
    // Concentrate celebratory flecks near top/bottom/edges so center copy stays crisp
    const zone = i % 3;
    const x =
      zone === 2
        ? rand() > 0.5
          ? 24 + rand() * 96
          : WRAP_UP_STORY_WIDTH - 120 + rand() * 96
        : 40 + rand() * (WRAP_UP_STORY_WIDTH - 80);
    const y =
      zone === 0
        ? 44 + rand() * 220
        : zone === 1
          ? 1620 + rand() * 240
          : 280 + rand() * 1300;
    const color = palette[i % palette.length];
    const alpha = 0.28 + rand() * 0.44;

    if (i % 5 === 0) {
      drawFourPointSparkle(ctx, x, y, 8 + rand() * 10, color, alpha);
    } else if (i % 3 === 0) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, 3 + rand() * 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      if (typeof ctx.rotate === "function") {
        ctx.rotate((rand() - 0.5) * Math.PI);
      }
      ctx.fillStyle = color;
      const rw = 10 + rand() * 14;
      const rh = 4 + rand() * 5;
      ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawWrappedFrame(
  ctx: CanvasRenderingContext2D,
  visual: WrappedSlideVisual,
  pal: WrapUpPalette,
  summary: WrapUpSummary
) {
  ctx.save();

  // 1. Multi-stop diagonal linear gradient backdrop
  const bgGrad = ctx.createLinearGradient(
    0,
    0,
    WRAP_UP_STORY_WIDTH,
    WRAP_UP_STORY_HEIGHT
  );
  bgGrad.addColorStop(0, visual.gradientStops[0]);
  bgGrad.addColorStop(0.52, visual.gradientStops[1]);
  bgGrad.addColorStop(1, visual.gradientStops[2]);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, WRAP_UP_STORY_WIDTH, WRAP_UP_STORY_HEIGHT);

  // 2. Soft glowing radial aura orbs (3 orbs)
  if (typeof ctx.createRadialGradient === "function") {
    const orbs: Array<{
      cx: number;
      cy: number;
      r: number;
      color: string;
      alpha: number;
    }> = [
      {
        cx: WRAP_UP_STORY_WIDTH * 0.16,
        cy: 340,
        r: 520,
        color: visual.orbColors[0],
        alpha: 0.44
      },
      {
        cx: WRAP_UP_STORY_WIDTH * 0.88,
        cy: 960,
        r: 560,
        color: visual.orbColors[1],
        alpha: 0.36
      },
      {
        cx: WRAP_UP_STORY_WIDTH * 0.42,
        cy: 1640,
        r: 540,
        color: visual.orbColors[2],
        alpha: 0.34
      }
    ];

    for (const orb of orbs) {
      const rg = ctx.createRadialGradient(orb.cx, orb.cy, 0, orb.cx, orb.cy, orb.r);
      rg.addColorStop(0, hexToRgba(orb.color, orb.alpha));
      rg.addColorStop(0.55, hexToRgba(orb.color, orb.alpha * 0.35));
      rg.addColorStop(1, hexToRgba(orb.color, 0));
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, WRAP_UP_STORY_WIDTH, WRAP_UP_STORY_HEIGHT);
    }
  }

  // 3. Sweeping semi-transparent kinetic ribbon curves
  if (visual.hasRibbons) {
    ctx.save();
    ctx.lineCap = "round";

    ctx.strokeStyle = hexToRgba(visual.accent, 0.14);
    ctx.lineWidth = 56;
    ctx.beginPath();
    ctx.moveTo(-80, 420);
    ctx.quadraticCurveTo(380, 120, WRAP_UP_STORY_WIDTH + 90, 520);
    ctx.stroke();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 34;
    ctx.beginPath();
    ctx.moveTo(-80, 1490);
    ctx.quadraticCurveTo(540, 1740, WRAP_UP_STORY_WIDTH + 80, 1340);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(visual.orbColors[0], 0.18);
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(-40, 456);
    ctx.quadraticCurveTo(400, 160, WRAP_UP_STORY_WIDTH + 40, 560);
    ctx.stroke();
    ctx.restore();
  }

  // 4. Celebratory confetti & sparkles on Opening and Poster
  if (visual.hasConfetti) {
    drawWrappedConfetti(ctx, visual);
  }

  // 5. Fine texture grain + crisp translucent editorial frame
  drawPaperGrain(ctx, WRAP_UP_STORY_WIDTH, WRAP_UP_STORY_HEIGHT, pal.grain);

  ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
  ctx.lineWidth = 2;
  ctx.strokeRect(
    48,
    48,
    WRAP_UP_STORY_WIDTH - 96,
    WRAP_UP_STORY_HEIGHT - 96
  );

  // Top header inside IG safe zone (y >= 200)
  ctx.fillStyle = pal.muted;
  ctx.font = `600 18px ${SANS_FONT}`;
  ctx.textBaseline = "middle";
  drawTrackedCaps(ctx, "ENDPAPER · READING WRAP-UP", 96, 232, 4, "left", 470);

  const badgeText = summary.periodLabel.toUpperCase();
  ctx.font = `600 17px ${SANS_FONT}`;
  const badgeMeasured =
    ctx.measureText(badgeText).width +
    Math.max(0, badgeText.length - 1) * 3 +
    46;
  const badgeW = clamp(badgeMeasured, 130, 340);
  const badgeX = WRAP_UP_STORY_WIDTH - 96 - badgeW;
  roundRectPath(ctx, badgeX, 209, badgeW, 44, 22);
  ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = pal.ink;
  drawTrackedCaps(
    ctx,
    badgeText,
    badgeX + badgeW / 2,
    232,
    3,
    "center",
    badgeW - 30
  );

  // Top rule
  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(96, 274);
  ctx.lineTo(WRAP_UP_STORY_WIDTH - 96, 274);
  ctx.stroke();

  // Bottom rule & colophon inside IG safe zone (y <= 1690)
  ctx.beginPath();
  ctx.moveTo(96, 1624);
  ctx.lineTo(WRAP_UP_STORY_WIDTH - 96, 1624);
  ctx.stroke();

  ctx.fillStyle = pal.muted;
  ctx.font = `600 17px ${SANS_FONT}`;
  drawTrackedCaps(
    ctx,
    "ENDPAPER · MADE FOR QUIET PAGES",
    WRAP_UP_STORY_WIDTH / 2,
    1662,
    5,
    "center"
  );
  ctx.restore();
}

function drawReadingAuraPill(
  ctx: CanvasRenderingContext2D,
  opts: {
    cx: number;
    cy: number;
    aura: WrapUpReadingAura;
    pal: WrapUpPalette;
    height?: number;
    fontSize?: number;
  }
) {
  const { cx, cy, aura, pal, height = 46, fontSize = 16 } = opts;
  const label = `READING AURA · ${aura.label}`.toUpperCase();
  const tracking = 3;
  const dotRadius = 7;
  const dotClusterW = 36;
  const padX = 24;

  ctx.save();
  ctx.font = `600 ${fontSize}px ${SANS_FONT}`;
  ctx.textBaseline = "middle";
  const textW =
    ctx.measureText(label).width + Math.max(0, label.length - 1) * tracking;
  const w = Math.min(820, textW + dotClusterW + padX * 2 + 8);
  const x = cx - w / 2;
  const y = cy - height / 2;

  roundRectPath(ctx, x, y, w, height, height / 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.30)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Overlapping dual aura dots
  const dot1X = x + padX + dotRadius;
  const dot2X = dot1X + 12;
  ctx.beginPath();
  ctx.arc(dot1X, cy, dotRadius, 0, Math.PI * 2);
  ctx.fillStyle = aura.primaryHex;
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(dot2X, cy, dotRadius, 0, Math.PI * 2);
  ctx.fillStyle = aura.secondaryHex;
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = pal.ink;
  drawTrackedCaps(
    ctx,
    label,
    x + padX + dotClusterW + 6,
    cy + 1,
    tracking,
    "left",
    w - padX * 2 - dotClusterW - 8
  );
  ctx.restore();
}

function drawEditorialBookCover(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    book: WrapUpBookStat;
    coverImage?: HTMLImageElement;
    pal: WrapUpPalette;
    compact?: boolean;
  }
) {
  const { x, y, w, h, book, coverImage, pal, compact = false } = opts;
  const spineColor = book.spineColor || "#2B4C7E";
  const spineTextColor = book.spineTextColor || "#FAF8F3";
  const radius = compact ? 8 : 12;

  ctx.save();

  // Tabletop drop shadow
  ctx.save();
  ctx.shadowColor = pal.shadow;
  ctx.shadowBlur = compact ? 18 : 28;
  ctx.shadowOffsetX = compact ? 5 : 8;
  ctx.shadowOffsetY = compact ? 10 : 14;
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = spineColor;
  ctx.fill();
  ctx.restore();

  // Stacked ivory page block edge on right
  const pageEdge = compact ? 5 : 8;
  ctx.save();
  roundRectPath(ctx, x + w - pageEdge * 0.45, y + 4, pageEdge, h - 8, 3);
  ctx.fillStyle = "#F4EFE4";
  ctx.fill();
  ctx.strokeStyle = "rgba(35, 31, 27, 0.14)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Main cover surface
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.clip();

  const imgW = coverImage ? coverImage.naturalWidth || coverImage.width || 0 : 0;
  const imgH = coverImage
    ? coverImage.naturalHeight || coverImage.height || 0
    : 0;
  let drewPhoto = false;

  if (coverImage && imgW > 0 && imgH > 0) {
    try {
      const scale = Math.max(w / imgW, h / imgH);
      const drawW = imgW * scale;
      const drawH = imgH * scale;
      const dx = x - (drawW - w) / 2;
      const dy = y - (drawH - h) / 2;
      ctx.drawImage(coverImage, dx, dy, drawW, drawH);
      drewPhoto = true;
    } catch {
      drewPhoto = false;
    }
  }

  if (!drewPhoto) {
    // Bespoke archival cloth hardcover fallback with spine tint and serif title
    ctx.fillStyle = spineColor;
    ctx.fillRect(x, y, w, h);

    const clothGrad = ctx.createLinearGradient(x, y, x + w, y + h);
    clothGrad.addColorStop(0, "rgba(255,255,255,0.10)");
    clothGrad.addColorStop(0.55, "rgba(255,255,255,0)");
    clothGrad.addColorStop(1, "rgba(0,0,0,0.20)");
    ctx.fillStyle = clothGrad;
    ctx.fillRect(x, y, w, h);

    const isLightCloth = isLightHexColor(spineColor);
    const inkColor = isLightCloth ? "#231F1B" : spineTextColor;
    const spineW = Math.max(10, Math.round(w * 0.095));
    const inset = compact ? 8 : 14;

    ctx.strokeStyle = isLightCloth
      ? "rgba(35,31,27,0.22)"
      : "rgba(255,255,255,0.28)";
    ctx.lineWidth = 1.25;
    ctx.strokeRect(
      x + spineW + inset,
      y + inset,
      w - spineW - inset * 2,
      h - inset * 2
    );

    const cx = x + spineW + (w - spineW) / 2;
    const textMaxW = w - spineW - inset * 2 - 14;
    const titleSize = compact ? 18 : w >= 200 ? 24 : 20;
    ctx.fillStyle = inkColor;
    ctx.font = `italic 500 ${titleSize}px ${SERIF_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const titleLines = wrapCanvasLines(
      book.title || "Untitled",
      textMaxW,
      (s) => ctx.measureText(s).width,
      compact ? 3 : 4,
      true
    );
    const lineH = Math.round(titleSize * 1.26);
    const blockH = titleLines.length * lineH;
    let ty = y + h * 0.44 - blockH / 2 + lineH / 2;
    for (const line of titleLines) {
      ctx.fillText(line, cx, ty, textMaxW);
      ty += lineH;
    }

    // Small rule & author surname at bottom of cloth cover
    const author = (book.authors[0] || "").trim();
    if (author && !compact) {
      ctx.save();
      ctx.strokeStyle = inkColor;
      ctx.globalAlpha = 0.4;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - 20, y + h - 46);
      ctx.lineTo(cx + 20, y + h - 46);
      ctx.stroke();

      ctx.globalAlpha = 0.8;
      ctx.font = `600 11px ${SANS_FONT}`;
      drawTrackedCaps(ctx, author, cx, y + h - 28, 2, "center", textMaxW);
      ctx.restore();
    }
  }

  // Left spine hinge shadow for physical depth
  const spineW = Math.max(10, Math.round(w * 0.09));
  const spineShadow = ctx.createLinearGradient(x, 0, x + spineW, 0);
  spineShadow.addColorStop(0, "rgba(0,0,0,0.34)");
  spineShadow.addColorStop(0.65, "rgba(0,0,0,0.08)");
  spineShadow.addColorStop(0.84, "rgba(0,0,0,0.24)");
  spineShadow.addColorStop(0.92, "rgba(255,255,255,0.22)");
  spineShadow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = spineShadow;
  ctx.fillRect(x, y, spineW + 4, h);

  ctx.restore();
  ctx.restore();
}

function drawPersonaEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  soft: string,
  hairline: string
) {
  ctx.save();

  // Outer fine-press ring
  ctx.beginPath();
  ctx.arc(cx, cy, r + 12, 0, Math.PI * 2);
  ctx.strokeStyle = hairline;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Seal disk
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = soft;
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Open book + quiet star motif
  const bw = r * 0.92;
  const bh = r * 0.56;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.6;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  ctx.beginPath();
  ctx.moveTo(cx, cy - bh * 0.25);
  ctx.quadraticCurveTo(cx - bw * 0.28, cy - bh * 0.5, cx - bw * 0.52, cy - bh * 0.28);
  ctx.lineTo(cx - bw * 0.52, cy + bh * 0.45);
  ctx.quadraticCurveTo(cx - bw * 0.28, cy + bh * 0.25, cx, cy + bh * 0.48);
  ctx.quadraticCurveTo(cx + bw * 0.28, cy + bh * 0.25, cx + bw * 0.52, cy + bh * 0.45);
  ctx.lineTo(cx + bw * 0.52, cy - bh * 0.28);
  ctx.quadraticCurveTo(cx + bw * 0.28, cy - bh * 0.5, cx, cy - bh * 0.25);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx, cy - bh * 0.25);
  ctx.lineTo(cx, cy + bh * 0.48);
  ctx.stroke();

  // 4-point editorial spark above spine
  const sy = cy - bh * 0.68;
  const sr = r * 0.14;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, sy - sr);
  ctx.lineTo(cx + sr * 0.28, sy - sr * 0.28);
  ctx.lineTo(cx + sr, sy);
  ctx.lineTo(cx + sr * 0.28, sy + sr * 0.28);
  ctx.lineTo(cx, sy + sr);
  ctx.lineTo(cx - sr * 0.28, sy + sr * 0.28);
  ctx.lineTo(cx - sr, sy);
  ctx.lineTo(cx - sr * 0.28, sy - sr * 0.28);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function renderOpeningSlide(
  ctx: CanvasRenderingContext2D,
  summary: WrapUpSummary,
  pal: WrapUpPalette,
  isWrapped = false
) {
  const cx = WRAP_UP_STORY_WIDTH / 2;

  drawPill(ctx, {
    cx,
    cy: isWrapped ? 326 : 344,
    text: `${summary.periodSubLabel} · ${summary.periodLabel}`,
    fill: pal.accentSoft,
    stroke: pal.accent,
    textColor: pal.accent,
    fontSize: 17,
    tracking: 3.5,
    height: 44
  });

  const useInProgressHero =
    summary.booksFinished === 0 && summary.booksInProgress > 0;
  const heroCount = useInProgressHero
    ? summary.booksInProgress
    : summary.booksFinished;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = pal.muted;
  ctx.font = `italic 400 ${isWrapped ? 36 : 40}px ${SERIF_FONT}`;
  ctx.fillText(
    summary.period.kind === "year"
      ? "Your reading year,"
      : summary.period.kind === "month"
        ? "Pages lived inside,"
        : "Your library at a glance,",
    cx,
    isWrapped ? 402 : 436
  );

  // Giant editorial hero numeral
  ctx.fillStyle = pal.ink;
  ctx.font = `400 ${isWrapped ? 216 : 236}px ${SERIF_FONT}`;
  ctx.fillText(String(heroCount), cx, isWrapped ? 556 : 618);

  const unitLabel = useInProgressHero
    ? heroCount === 1
      ? "BOOK IN PROGRESS"
      : "BOOKS IN PROGRESS"
    : heroCount === 1
      ? "BOOK FINISHED"
      : "BOOKS FINISHED";
  ctx.fillStyle = pal.accent;
  ctx.font = `600 22px ${SANS_FONT}`;
  drawTrackedCaps(ctx, unitLabel, cx, isWrapped ? 690 : 768, 5, "center");

  if (isWrapped) {
    ctx.fillStyle = pal.ink;
    ctx.font = `italic 400 30px ${SERIF_FONT}`;
    ctx.textAlign = "center";
    const hookLines = wrapCanvasLines(
      summary.funFacts.headlineHook,
      860,
      (s) => ctx.measureText(s).width,
      2,
      true
    );
    const hookBaseY = hookLines.length === 1 ? 758 : 744;
    hookLines.forEach((line, idx) => {
      ctx.fillText(line, cx, hookBaseY + idx * 38, 860);
    });
  } else {
    let subStatus = "Every cover closed with care";
    if (summary.booksFinished > 0 && summary.booksInProgress > 0) {
      subStatus = `+ ${summary.booksInProgress} currently in progress`;
    } else if (useInProgressHero) {
      subStatus = "Mid-chapter and moving forward";
    } else if (summary.booksFinished === 0 && summary.booksInProgress === 0) {
      subStatus = "Fresh pages waiting for your first sitting";
    }
    ctx.fillStyle = pal.muted;
    ctx.font = `italic 400 31px ${SERIF_FONT}`;
    ctx.fillText(subStatus, cx, 822, 860);
  }

  // Pages Turned + Hours Read 2-column grid
  const gridX = 96;
  const gridY = isWrapped ? 832 : 900;
  const gridW = 888;
  const gridH = isWrapped ? 248 : 264;
  drawSheetCard(ctx, pal, gridX, gridY, gridW, gridH, 26);

  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(gridX + gridW / 2, gridY + 34);
  ctx.lineTo(gridX + gridW / 2, gridY + gridH - 34);
  ctx.stroke();

  const leftCx = gridX + gridW * 0.25;
  const rightCx = gridX + gridW * 0.75;

  ctx.fillStyle = pal.muted;
  ctx.font = `600 17px ${SANS_FONT}`;
  drawTrackedCaps(ctx, "PAGES TURNED", leftCx, gridY + 54, 3.5, "center");
  drawTrackedCaps(ctx, "HOURS READ", rightCx, gridY + 54, 3.5, "center");

  ctx.fillStyle = pal.ink;
  ctx.font = `400 72px ${SERIF_FONT}`;
  ctx.textAlign = "center";
  ctx.fillText(formatNumber(summary.totalPagesRead), leftCx, gridY + 132, 380);
  ctx.fillText(summary.totalHoursFormatted, rightCx, gridY + 132, 380);

  ctx.fillStyle = pal.muted;
  ctx.font = `italic 400 25px ${SERIF_FONT}`;
  ctx.fillText(
    summary.activeDaysCount > 0
      ? `${summary.activeDaysCount} active reading ${summary.activeDaysCount === 1 ? "day" : "days"}`
      : "Logged & current progress",
    leftCx,
    gridY + 198,
    380
  );
  ctx.fillText(
    summary.pagesPerHour !== null
      ? `${summary.pagesPerHour} pages per hour`
      : "Unhurried sittings",
    rightCx,
    gridY + 198,
    380
  );

  // Playful stack comparison callout card in Wrapped theme
  if (isWrapped) {
    const factY = 1112;
    const factH = 116;
    drawSheetCard(ctx, pal, gridX, factY, gridW, factH, 22, pal.hairline);

    ctx.fillStyle = pal.accent;
    ctx.font = `600 15px ${SANS_FONT}`;
    drawTrackedCaps(ctx, "STACK CHECK", cx, factY + 34, 3.8, "center");

    ctx.fillStyle = pal.ink;
    ctx.font = `italic 400 27px ${SERIF_FONT}`;
    ctx.textAlign = "center";
    ctx.fillText(
      summary.funFacts.stackComparison,
      cx,
      factY + 78,
      gridW - 72
    );
  }

  // Yearly Goal Bar (when yearlyGoal > 0)
  if (summary.yearlyGoal > 0) {
    const goalY = isWrapped ? 1260 : 1218;
    const goalH = isWrapped ? 228 : 236;
    drawSheetCard(ctx, pal, gridX, goalY, gridW, goalH, 26);

    ctx.fillStyle = pal.muted;
    ctx.font = `600 17px ${SANS_FONT}`;
    drawTrackedCaps(
      ctx,
      "YEARLY READING GOAL",
      gridX + 44,
      goalY + 54,
      3.5,
      "left"
    );

    ctx.fillStyle = pal.accent;
    ctx.font = `600 18px ${SANS_FONT}`;
    drawTrackedCaps(
      ctx,
      `${summary.booksFinished} OF ${summary.yearlyGoal} BOOKS · ${summary.goalPct}%`,
      gridX + gridW - 44,
      goalY + 54,
      3,
      "right",
      440
    );

    const barX = gridX + 44;
    const barY = goalY + 102;
    const barW = gridW - 88;
    const barH = 22;

    roundRectPath(ctx, barX, barY, barW, barH, 11);
    ctx.fillStyle = pal.surface;
    ctx.fill();

    const fillPct = clamp(summary.goalPct, 0, 100);
    if (fillPct > 0) {
      const fillW = Math.max(barH, Math.round((barW * fillPct) / 100));
      roundRectPath(ctx, barX, barY, fillW, barH, 11);
      ctx.fillStyle = pal.accent;
      ctx.fill();
    }

    ctx.fillStyle = pal.muted;
    ctx.font = `italic 400 28px ${SERIF_FONT}`;
    ctx.textAlign = "left";
    const remaining = Math.max(0, summary.yearlyGoal - summary.booksFinished);
    const goalCopy =
      summary.goalPct >= 100
        ? "Goal reached — every extra volume is a bonus chapter."
        : summary.booksFinished > 0
          ? `${remaining} more ${remaining === 1 ? "book" : "books"} to reach your ${summary.yearlyGoal}-book goal.`
          : `Goal set at ${summary.yearlyGoal} ${summary.yearlyGoal === 1 ? "book" : "books"} for the year.`;
    ctx.fillText(goalCopy, barX, goalY + 174, barW);
  }
}

function renderPersonaSlide(
  ctx: CanvasRenderingContext2D,
  summary: WrapUpSummary,
  pal: WrapUpPalette,
  isWrapped = false
) {
  const cx = WRAP_UP_STORY_WIDTH / 2;
  const personaAccent = isWrapped
    ? { color: pal.accent, soft: pal.accentSoft }
    : getPersonaAccentTokens(pal, summary.persona.accent);

  drawPersonaEmblem(
    ctx,
    cx,
    isWrapped ? 378 : 404,
    isWrapped ? 62 : 72,
    personaAccent.color,
    personaAccent.soft,
    pal.hairline
  );

  ctx.textBaseline = "middle";
  ctx.fillStyle = personaAccent.color;
  ctx.font = `600 19px ${SANS_FONT}`;
  drawTrackedCaps(
    ctx,
    "YOUR READING PERSONA",
    cx,
    isWrapped ? 480 : 522,
    4.5,
    "center"
  );

  ctx.textAlign = "center";
  ctx.fillStyle = pal.ink;
  ctx.font = `italic 400 ${isWrapped ? 68 : 72}px ${SERIF_FONT}`;
  ctx.fillText(summary.persona.title, cx, isWrapped ? 548 : 598, 890);

  ctx.fillStyle = pal.muted;
  ctx.font = `400 ${isWrapped ? 29 : 32}px ${SERIF_FONT}`;
  const taglineLines = wrapCanvasLines(
    summary.persona.tagline,
    820,
    (s) => ctx.measureText(s).width,
    isWrapped ? 2 : 3,
    true
  );
  let ty = isWrapped ? 616 : 674;
  for (const line of taglineLines) {
    ctx.fillText(line, cx, ty);
    ty += isWrapped ? 38 : 44;
  }

  if (isWrapped) {
    drawReadingAuraPill(ctx, {
      cx,
      cy: 726,
      aura: summary.readingAura,
      pal,
      height: 46,
      fontSize: 16
    });

    ctx.textAlign = "center";
    ctx.fillStyle = pal.muted;
    ctx.font = `italic 400 24px ${SERIF_FONT}`;
    ctx.fillText(summary.readingAura.moodDescription, cx, 782, 860);
  } else {
    // Divider rule
    ctx.strokeStyle = pal.hairline;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - 120, 810);
    ctx.lineTo(cx + 120, 810);
    ctx.stroke();
  }

  // StoryGraph-style proportional Top Genres card (up to 4)
  const cardX = 96;
  const cardY = isWrapped ? 830 : 852;
  const cardW = 888;
  const cardH = isWrapped ? 738 : 716;
  drawSheetCard(ctx, pal, cardX, cardY, cardW, cardH, 28);

  ctx.fillStyle = pal.muted;
  ctx.font = `600 18px ${SANS_FONT}`;
  drawTrackedCaps(ctx, "TOP GENRES", cardX + 48, cardY + 56, 4, "left");
  drawTrackedCaps(
    ctx,
    "SHARE OF SHELF",
    cardX + cardW - 48,
    cardY + 56,
    3.5,
    "right"
  );

  ctx.strokeStyle = pal.hairline;
  ctx.beginPath();
  ctx.moveTo(cardX + 48, cardY + 90);
  ctx.lineTo(cardX + cardW - 48, cardY + 90);
  ctx.stroke();

  const genres = summary.topGenres.slice(0, 4);
  if (genres.length === 0) {
    ctx.textAlign = "center";
    ctx.fillStyle = pal.muted;
    ctx.font = `italic 400 34px ${SERIF_FONT}`;
    ctx.fillText(
      "Genres will appear here as books join your shelf.",
      cx,
      cardY + cardH * 0.54,
      cardW - 120
    );
    return;
  }

  const barColors = isWrapped
    ? [
        summary.readingAura.tertiaryHex,
        summary.readingAura.primaryHex,
        summary.readingAura.secondaryHex,
        "#FDE047"
      ]
    : [personaAccent.color, pal.sage, pal.cobalt, pal.amber];
  const barW = cardW - 96;
  const rowStartY = cardY + 148;
  const rowStep = 138;

  genres.forEach((item, idx) => {
    const ry = rowStartY + idx * rowStep;
    const barColor = barColors[idx % barColors.length];

    ctx.textAlign = "left";
    ctx.fillStyle = pal.muted;
    ctx.font = `600 18px ${SANS_FONT}`;
    ctx.fillText(`0${idx + 1}`, cardX + 48, ry);

    ctx.fillStyle = pal.ink;
    ctx.font = `400 36px ${SERIF_FONT}`;
    ctx.fillText(item.genre, cardX + 96, ry - 2, 470);

    ctx.textAlign = "right";
    ctx.fillStyle = pal.ink;
    ctx.font = `600 22px ${SANS_FONT}`;
    const countText = `${item.count} ${item.count === 1 ? "book" : "books"}`;
    ctx.fillText(`${item.percentage}%`, cardX + cardW - 48, ry - 6);

    ctx.fillStyle = pal.muted;
    ctx.font = `500 18px ${SANS_FONT}`;
    ctx.fillText(countText, cardX + cardW - 48, ry + 20);

    // Proportional bar
    const trackY = ry + 40;
    const trackH = 22;
    roundRectPath(ctx, cardX + 48, trackY, barW, trackH, 11);
    ctx.fillStyle = pal.surface;
    ctx.fill();

    const pct = clamp(item.percentage, 0, 100);
    if (pct > 0) {
      const fillW = Math.max(trackH, Math.round((barW * pct) / 100));
      roundRectPath(ctx, cardX + 48, trackY, fillW, trackH, 11);
      ctx.fillStyle = barColor;
      ctx.fill();
    }
  });
}

function renderMosaicSlide(
  ctx: CanvasRenderingContext2D,
  summary: WrapUpSummary,
  pal: WrapUpPalette,
  coverImages?: Map<string, HTMLImageElement>
) {
  const cx = WRAP_UP_STORY_WIDTH / 2;

  ctx.textBaseline = "middle";
  ctx.fillStyle = pal.accent;
  ctx.font = `600 19px ${SANS_FONT}`;
  drawTrackedCaps(ctx, "THE BOOKSHELF MOSAIC", cx, 326, 4.5, "center");

  ctx.textAlign = "center";
  ctx.fillStyle = pal.ink;
  ctx.font = `italic 400 46px ${SERIF_FONT}`;
  ctx.fillText(
    summary.mosaicBooks.length > 0
      ? `Volumes from ${summary.periodLabel}`
      : "A shelf awaiting its first spine",
    cx,
    384,
    880
  );

  const books = summary.mosaicBooks.slice(0, 9);
  const areaTop = 444;
  const areaBottom = 1262;

  if (books.length === 0) {
    drawSheetCard(ctx, pal, 96, 470, 888, 740, 26);
    const ghostW = 160;
    const ghostH = 230;
    const ghostGap = 36;
    const startX = cx - (ghostW * 3 + ghostGap * 2) / 2;
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.strokeStyle = pal.ruleStrong;
      ctx.setLineDash([8, 8]);
      ctx.lineWidth = 1.5;
      roundRectPath(
        ctx,
        startX + i * (ghostW + ghostGap),
        640,
        ghostW,
        ghostH,
        10
      );
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = pal.muted;
    ctx.font = `italic 400 32px ${SERIF_FONT}`;
    ctx.fillText(
      "Start or finish a book to see its cover on this shelf.",
      cx,
      970,
      740
    );
  } else {
    const isThreeRows = books.length > 6;
    const cols = 3;
    const rows = isThreeRows ? 3 : Math.ceil(books.length / 3);
    const bookW = isThreeRows ? 174 : 210;
    const bookH = isThreeRows ? 244 : 302;
    const gapX = isThreeRows ? 46 : 48;
    const gapY = isThreeRows ? 26 : 44;

    const totalH = rows * bookH + (rows - 1) * gapY;
    const gridStartY =
      areaTop + Math.max(0, Math.round((areaBottom - areaTop - totalH) / 2));

    for (let r = 0; r < rows; r++) {
      const rowBooks = books.slice(r * cols, (r + 1) * cols);
      const rowTotalW =
        rowBooks.length * bookW + Math.max(0, rowBooks.length - 1) * gapX;
      const rowStartX = cx - rowTotalW / 2;
      const by = gridStartY + r * (bookH + gapY);

      rowBooks.forEach((book, cIdx) => {
        const bx = rowStartX + cIdx * (bookW + gapX);
        const img =
          coverImages?.get(book.id) ??
          (book.coverUrl ? coverImages?.get(book.coverUrl) : undefined);

        drawEditorialBookCover(ctx, {
          x: bx,
          y: by,
          w: bookW,
          h: bookH,
          book,
          coverImage: img,
          pal,
          compact: isThreeRows
        });
      });
    }
  }

  // Standouts callout strip (Longest / Shortest / Favorite)
  const stripX = 96;
  const stripY = 1296;
  const stripW = 888;
  const stripH = 282;
  drawSheetCard(ctx, pal, stripX, stripY, stripW, stripH, 24);

  const standouts: Array<{ label: string; title: string; detail: string }> = [
    {
      label: "LONGEST",
      title: summary.longestBook?.title || "—",
      detail: summary.longestBook
        ? `${formatNumber(summary.longestBook.pages)} pages`
        : "No page count yet"
    },
    {
      label: "SHORTEST",
      title: summary.shortestBook?.title || "—",
      detail: summary.shortestBook
        ? `${formatNumber(summary.shortestBook.pages)} pages`
        : summary.longestBook
          ? "Single volume logged"
          : "No page count yet"
    },
    {
      label: "FAVORITE",
      title: summary.favoriteBook?.title || "—",
      detail: summary.favoriteBook
        ? summary.favoriteBook.rating
          ? `${summary.favoriteBook.rating}/5 ★`
          : "Marked favorite"
        : "Rate a book to highlight"
    }
  ];

  const colW = stripW / 3;
  standouts.forEach((item, idx) => {
    const colX = stripX + idx * colW;
    const colCx = colX + colW / 2;

    if (idx > 0) {
      ctx.strokeStyle = pal.hairline;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(colX, stripY + 30);
      ctx.lineTo(colX, stripY + stripH - 30);
      ctx.stroke();
    }

    ctx.fillStyle = pal.accent;
    ctx.font = `600 16px ${SANS_FONT}`;
    drawTrackedCaps(ctx, item.label, colCx, stripY + 52, 3.5, "center");

    ctx.fillStyle = pal.ink;
    ctx.font = `italic 400 28px ${SERIF_FONT}`;
    ctx.textAlign = "center";
    const lines = wrapCanvasLines(
      item.title,
      colW - 44,
      (s) => ctx.measureText(s).width,
      2,
      true
    );
    const titleBaseY = lines.length === 1 ? stripY + 128 : stripY + 114;
    lines.forEach((line, lIdx) => {
      ctx.fillText(line, colCx, titleBaseY + lIdx * 36, colW - 40);
    });

    ctx.fillStyle = pal.muted;
    ctx.font = `500 19px ${SANS_FONT}`;
    ctx.fillText(item.detail, colCx, stripY + 230, colW - 36);
  });
}

function getRhythmMetric(buckets: WrapUpActivityBucket[]): {
  label: string;
  readValue: (b: WrapUpActivityBucket) => number;
  formatValue: (v: number) => string;
} {
  const maxPages = Math.max(0, ...buckets.map((b) => b.pages));
  if (maxPages > 0) {
    return {
      label: "PAGES READ",
      readValue: (b) => b.pages,
      formatValue: (v) => `${formatNumber(v)}p`
    };
  }
  const maxMinutes = Math.max(0, ...buckets.map((b) => b.minutes));
  if (maxMinutes > 0) {
    return {
      label: "MINUTES READ",
      readValue: (b) => b.minutes,
      formatValue: (v) => `${formatNumber(v)}m`
    };
  }
  return {
    label: "BOOKS FINISHED",
    readValue: (b) => b.booksFinished,
    formatValue: (v) => String(v)
  };
}

function renderRhythmSlide(
  ctx: CanvasRenderingContext2D,
  summary: WrapUpSummary,
  pal: WrapUpPalette,
  isWrapped = false
) {
  const cx = WRAP_UP_STORY_WIDTH / 2;

  ctx.textBaseline = "middle";
  ctx.fillStyle = pal.accent;
  ctx.font = `600 19px ${SANS_FONT}`;
  drawTrackedCaps(ctx, "READING RHYTHM & PEAK", cx, 326, 4.5, "center");

  ctx.textAlign = "center";
  ctx.fillStyle = pal.ink;
  ctx.font = `italic 400 46px ${SERIF_FONT}`;
  ctx.fillText(
    summary.peakBucket
      ? `Peak momentum in ${summary.peakBucket.label}`
      : "Every sitting builds momentum",
    cx,
    384,
    880
  );

  // Activity bar chart card
  const chartX = 96;
  const chartY = 446;
  const chartW = 888;
  const chartH = 684;
  drawSheetCard(ctx, pal, chartX, chartY, chartW, chartH, 28);

  const buckets =
    summary.activityBuckets.length > 12
      ? summary.activityBuckets.slice(-12)
      : summary.activityBuckets;
  const metric = getRhythmMetric(buckets);

  const scopeUnit =
    summary.period.kind === "year"
      ? "MONTH BY MONTH"
      : summary.period.kind === "month"
        ? "WEEK BY WEEK"
        : "YEAR BY YEAR";

  ctx.fillStyle = pal.muted;
  ctx.font = `600 17px ${SANS_FONT}`;
  drawTrackedCaps(ctx, scopeUnit, chartX + 44, chartY + 54, 3.5, "left");
  drawTrackedCaps(
    ctx,
    metric.label,
    chartX + chartW - 44,
    chartY + 54,
    3.5,
    "right"
  );

  const plotX = chartX + 52;
  const plotY = chartY + 136;
  const plotW = chartW - 104;
  const plotH = 446;
  const baseY = plotY + plotH;

  // Horizontal guidelines
  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) {
    const gy = plotY + Math.round((plotH * i) / 3);
    ctx.beginPath();
    ctx.moveTo(plotX, gy);
    ctx.lineTo(plotX + plotW, gy);
    ctx.stroke();
  }

  if (buckets.length === 0) {
    ctx.textAlign = "center";
    ctx.fillStyle = pal.muted;
    ctx.font = `italic 400 32px ${SERIF_FONT}`;
    ctx.fillText(
      "Log a reading session to chart your rhythm.",
      cx,
      plotY + plotH / 2
    );
  } else {
    const values = buckets.map(metric.readValue);
    const maxVal = Math.max(1, ...values);
    const slotW = plotW / buckets.length;
    const barW = clamp(Math.round(slotW * 0.56), 24, 92);

    buckets.forEach((bucket, idx) => {
      const val = values[idx];
      const isPeak =
        summary.peakBucket !== null && bucket.key === summary.peakBucket.key;
      const barCx = plotX + slotW * idx + slotW / 2;
      const bx = Math.round(barCx - barW / 2);

      if (val > 0) {
        const bh = Math.max(16, Math.round((val / maxVal) * (plotH - 36)));
        const by = baseY - bh;
        roundRectPath(ctx, bx, by, barW, bh, Math.min(12, barW / 2));
        ctx.fillStyle = isPeak ? pal.accent : pal.ruleStrong;
        ctx.fill();

        if (isPeak) {
          ctx.textAlign = "center";
          ctx.fillStyle = pal.accent;
          ctx.font = `600 18px ${SANS_FONT}`;
          ctx.fillText(metric.formatValue(val), barCx, by - 22);
        }
      } else {
        // Quiet zero marker tick
        roundRectPath(ctx, bx, baseY - 6, barW, 6, 3);
        ctx.fillStyle = pal.surface;
        ctx.fill();
      }

      ctx.textAlign = "center";
      ctx.fillStyle = isPeak ? pal.ink : pal.muted;
      ctx.font = `${isPeak ? "700" : "500"} ${buckets.length > 8 ? 16 : 19}px ${SANS_FONT}`;
      ctx.fillText(bucket.label, barCx, baseY + 38, slotW - 4);
    });
  }

  // Bottom 3-stat strip: Peak, Longest Streak, Pace
  const statsY = 1170;
  const statsH = 236;
  drawSheetCard(ctx, pal, chartX, statsY, chartW, statsH, 26);

  const peakDetail = summary.peakBucket
    ? summary.peakBucket.pages > 0
      ? `${formatNumber(summary.peakBucket.pages)} pages`
      : summary.peakBucket.minutes > 0
        ? `${summary.peakBucket.minutes}m logged`
        : `${summary.peakBucket.booksFinished} finished`
    : "No activity yet";

  const statCols = [
    {
      k: "PEAK",
      v: summary.peakBucket ? summary.peakBucket.label : "—",
      sub: peakDetail
    },
    {
      k: "LONGEST STREAK",
      v: `${summary.longestStreakDays}d`,
      sub: `${summary.activeDaysCount} active ${summary.activeDaysCount === 1 ? "day" : "days"}`
    },
    {
      k: "READING PACE",
      v: summary.pagesPerHour !== null ? `${summary.pagesPerHour} p/h` : "—",
      sub:
        summary.avgMinutesPerActiveDay > 0
          ? `${summary.avgMinutesPerActiveDay}m / active day`
          : "Timed sessions"
    }
  ];

  const colW = chartW / 3;
  statCols.forEach((col, idx) => {
    const colX = chartX + idx * colW;
    const colCx = colX + colW / 2;

    if (idx > 0) {
      ctx.strokeStyle = pal.hairline;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(colX, statsY + 30);
      ctx.lineTo(colX, statsY + statsH - 30);
      ctx.stroke();
    }

    ctx.fillStyle = pal.muted;
    ctx.font = `600 16px ${SANS_FONT}`;
    drawTrackedCaps(ctx, col.k, colCx, statsY + 52, 3.5, "center");

    ctx.fillStyle = idx === 0 && summary.peakBucket ? pal.accent : pal.ink;
    ctx.font = `400 54px ${SERIF_FONT}`;
    ctx.textAlign = "center";
    ctx.fillText(col.v, colCx, statsY + 124, colW - 32);

    ctx.fillStyle = pal.muted;
    ctx.font = `italic 400 23px ${SERIF_FONT}`;
    ctx.fillText(col.sub, colCx, statsY + 186, colW - 32);
  });

  // Closing rhythm note
  const noteY = 1438;
  const noteH = 140;
  drawSheetCard(ctx, pal, chartX, noteY, chartW, noteH, 22);
  ctx.textAlign = "center";
  ctx.fillStyle = pal.ink;
  ctx.font = `italic 400 29px ${SERIF_FONT}`;
  const rhythmLine = isWrapped
    ? summary.funFacts.timeComparison
    : summary.longestStreakDays >= 5
      ? `${summary.longestStreakDays} consecutive days with a book open — a quiet ritual kept.`
      : summary.activeDaysCount > 0
        ? `${summary.activeDaysCount} thoughtful ${summary.activeDaysCount === 1 ? "day" : "days"} spent in pages during ${summary.periodLabel}.`
        : "Open a chapter whenever you are ready; your rhythm starts with one sitting.";
  const noteLines = wrapCanvasLines(
    rhythmLine,
    chartW - 88,
    (s) => ctx.measureText(s).width,
    2,
    true
  );
  const noteBaseY =
    noteLines.length === 1 ? noteY + noteH / 2 : noteY + noteH / 2 - 19;
  noteLines.forEach((line, idx) => {
    ctx.fillText(line, cx, noteBaseY + idx * 38, chartW - 80);
  });
}

function renderLinesSlide(
  ctx: CanvasRenderingContext2D,
  summary: WrapUpSummary,
  pal: WrapUpPalette,
  keptLineIndex = 0
) {
  const cx = WRAP_UP_STORY_WIDTH / 2;

  ctx.textBaseline = "middle";
  ctx.fillStyle = pal.accent;
  ctx.font = `600 19px ${SANS_FONT}`;
  drawTrackedCaps(ctx, "LINES YOU KEPT", cx, 326, 4.5, "center");

  const hlLabel = `${summary.totalHighlightsCount} ${summary.totalHighlightsCount === 1 ? "HIGHLIGHT" : "HIGHLIGHTS"}`;
  const noteLabel = `${summary.totalNotesCount} ${summary.totalNotesCount === 1 ? "NOTE" : "NOTES"}`;
  drawPill(ctx, {
    cx,
    cy: 386,
    text: `${hlLabel} · ${noteLabel}`,
    fill: pal.accentSoft,
    stroke: pal.accent,
    textColor: pal.accent,
    fontSize: 16,
    tracking: 3.2,
    height: 42
  });

  // Editorial stationery sheet
  const cardX = 96;
  const cardY = 446;
  const cardW = 888;
  const cardH = 1134;
  drawSheetCard(ctx, pal, cardX, cardY, cardW, cardH, 28);

  const linesList = summary.keptLines;
  const safeIndex =
    linesList.length > 0
      ? clamp(Math.floor(keptLineIndex), 0, linesList.length - 1)
      : 0;
  const line = linesList.length > 0 ? linesList[safeIndex] : null;

  // Sheet header
  const kindLabel = line
    ? line.kind === "quote"
      ? "KEPT QUOTE"
      : line.kind === "underline"
        ? "UNDERLINED PASSAGE"
        : "MARGIN HIGHLIGHT"
    : "MARGINALIA";
  ctx.fillStyle = pal.muted;
  ctx.font = `600 16px ${SANS_FONT}`;
  drawTrackedCaps(ctx, kindLabel, cardX + 64, cardY + 62, 3.5, "left");

  if (line?.location) {
    drawTrackedCaps(
      ctx,
      line.location,
      cardX + cardW - 64,
      cardY + 62,
      3,
      "right",
      320
    );
  }

  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cardX + 64, cardY + 96);
  ctx.lineTo(cardX + cardW - 64, cardY + 96);
  ctx.stroke();

  // Large opening quote mark
  ctx.save();
  ctx.fillStyle = pal.accent;
  ctx.globalAlpha = 0.34;
  ctx.textAlign = "left";
  ctx.font = `400 154px ${SERIF_FONT}`;
  ctx.fillText("“", cardX + 54, cardY + 194);
  ctx.restore();

  if (line) {
    const text = line.text.trim();
    const fontSize =
      text.length > 380
        ? 32
        : text.length > 240
          ? 38
          : text.length > 130
            ? 44
            : 52;
    const lineH = Math.round(fontSize * 1.44);
    const textStartY = cardY + 258;
    const attrTopLimit = cardY + cardH - (line.notePreview ? 320 : 230);
    const maxLines = Math.max(
      4,
      Math.floor((attrTopLimit - textStartY) / lineH)
    );

    ctx.fillStyle = pal.ink;
    ctx.font = `italic 400 ${fontSize}px ${SERIF_FONT}`;
    ctx.textAlign = "left";
    const wrapped = wrapCanvasLines(
      text,
      cardW - 140,
      (s) => ctx.measureText(s).width,
      maxLines,
      true
    );

    let qy = textStartY;
    for (const row of wrapped) {
      ctx.fillText(row, cardX + 70, qy);
      qy += lineH;
    }

    // Optional margin note snippet if present
    if (line.notePreview && line.notePreview.trim()) {
      const noteBoxY = cardY + cardH - 304;
      ctx.save();
      roundRectPath(ctx, cardX + 70, noteBoxY, cardW - 140, 82, 14);
      ctx.fillStyle = pal.surface;
      ctx.fill();
      ctx.fillStyle = pal.accent;
      ctx.fillRect(cardX + 70, noteBoxY + 14, 4, 54);
      ctx.fillStyle = pal.muted;
      ctx.font = `400 24px ${SERIF_FONT}`;
      ctx.fillText(
        `Note: ${line.notePreview.trim()}`,
        cardX + 94,
        noteBoxY + 41,
        cardW - 188
      );
      ctx.restore();
    }

    // Attribution block safely anchored at bottom of sheet
    const attrY = cardY + cardH - 178;
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cardX + 70, attrY);
    ctx.lineTo(cardX + 188, attrY);
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = pal.ink;
    ctx.font = `400 38px ${SERIF_FONT}`;
    ctx.fillText(line.bookTitle, cardX + 70, attrY + 54, cardW - 140);

    const authorLine =
      line.bookAuthors.length > 0
        ? line.bookAuthors.join(", ")
        : "FROM YOUR SHELF";
    ctx.fillStyle = pal.muted;
    ctx.font = `600 18px ${SANS_FONT}`;
    drawTrackedCaps(
      ctx,
      authorLine,
      cardX + 70,
      attrY + 104,
      3.5,
      "left",
      cardW - 140
    );
  } else {
    // Warm fallback prompt when 0 lines saved
    ctx.textAlign = "left";
    ctx.fillStyle = pal.ink;
    ctx.font = `italic 400 44px ${SERIF_FONT}`;
    const fallbackLines = wrapCanvasLines(
      "Highlight a passage or save a margin note as you read, and the lines you keep will gather here.",
      cardW - 140,
      (s) => ctx.measureText(s).width,
      6
    );
    let qy = cardY + 290;
    for (const row of fallbackLines) {
      ctx.fillText(row, cardX + 70, qy);
      qy += 64;
    }

    ctx.fillStyle = pal.muted;
    ctx.font = `600 18px ${SANS_FONT}`;
    drawTrackedCaps(
      ctx,
      "QUIET THOUGHTS WAITING FOR INK",
      cardX + 70,
      cardY + cardH - 110,
      3.5,
      "left"
    );
  }
}

function renderPosterSlide(
  ctx: CanvasRenderingContext2D,
  summary: WrapUpSummary,
  pal: WrapUpPalette,
  coverImages?: Map<string, HTMLImageElement>,
  isWrapped = false
) {
  const cx = WRAP_UP_STORY_WIDTH / 2;
  const personaAccent = isWrapped
    ? { color: pal.accent, soft: pal.accentSoft }
    : getPersonaAccentTokens(pal, summary.persona.accent);

  ctx.textBaseline = "middle";
  ctx.fillStyle = pal.accent;
  ctx.font = `600 19px ${SANS_FONT}`;
  drawTrackedCaps(
    ctx,
    `${summary.periodSubLabel} · KEEPSAKE POSTER`,
    cx,
    isWrapped ? 316 : 322,
    4.2,
    "center"
  );

  ctx.textAlign = "center";
  ctx.fillStyle = pal.ink;
  ctx.font = `italic 400 ${isWrapped ? 50 : 54}px ${SERIF_FONT}`;
  ctx.fillText(summary.periodLabel, cx, isWrapped ? 368 : 382, 860);

  if (isWrapped) {
    drawReadingAuraPill(ctx, {
      cx,
      cy: 428,
      aura: summary.readingAura,
      pal,
      height: 42,
      fontSize: 15
    });
  }

  // Miniature cover strip (up to 5 books)
  const stripBooks = summary.mosaicBooks.slice(0, 5);
  const stripY = isWrapped ? 474 : 442;
  const miniW = isWrapped ? 142 : 148;
  const miniH = isWrapped ? 202 : 214;
  const miniGap = 24;

  if (stripBooks.length > 0) {
    const totalW =
      stripBooks.length * miniW + (stripBooks.length - 1) * miniGap;
    const startX = cx - totalW / 2;
    stripBooks.forEach((book, idx) => {
      const bx = startX + idx * (miniW + miniGap);
      const img =
        coverImages?.get(book.id) ??
        (book.coverUrl ? coverImages?.get(book.coverUrl) : undefined);
      drawEditorialBookCover(ctx, {
        x: bx,
        y: stripY,
        w: miniW,
        h: miniH,
        book,
        coverImage: img,
        pal,
        compact: true
      });
    });
  } else {
    drawSheetCard(ctx, pal, 96, stripY + 34, 888, 146, 20);
    ctx.fillStyle = pal.muted;
    ctx.font = `italic 400 30px ${SERIF_FONT}`;
    ctx.fillText(
      "A quiet bookshelf in the making",
      cx,
      stripY + 107,
      820
    );
  }

  // 4 Headline Metrics (2x2 archival sheet)
  const gridX = 96;
  const gridY = 708;
  const gridW = 888;
  const gridH = 408;
  drawSheetCard(ctx, pal, gridX, gridY, gridW, gridH, 26);

  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(gridX + gridW / 2, gridY + 28);
  ctx.lineTo(gridX + gridW / 2, gridY + gridH - 28);
  ctx.moveTo(gridX + 36, gridY + gridH / 2);
  ctx.lineTo(gridX + gridW - 36, gridY + gridH / 2);
  ctx.stroke();

  const useInProgress =
    summary.booksFinished === 0 && summary.booksInProgress > 0;
  const headlineBooksVal = useInProgress
    ? summary.booksInProgress
    : summary.booksFinished;
  const headlineBooksLabel = useInProgress ? "IN PROGRESS" : "BOOKS FINISHED";

  const metrics = [
    {
      label: headlineBooksLabel,
      value: String(headlineBooksVal),
      col: 0,
      row: 0
    },
    {
      label: "PAGES TURNED",
      value: formatNumber(summary.totalPagesRead),
      col: 1,
      row: 0
    },
    {
      label: "TIME IN PAGES",
      value: summary.totalHoursFormatted,
      col: 0,
      row: 1
    },
    {
      label: "LONGEST STREAK",
      value: `${summary.longestStreakDays} ${summary.longestStreakDays === 1 ? "day" : "days"}`,
      col: 1,
      row: 1
    }
  ];

  metrics.forEach((m) => {
    const cellCx = gridX + (m.col === 0 ? gridW * 0.25 : gridW * 0.75);
    const cellCy = gridY + (m.row === 0 ? gridH * 0.25 : gridH * 0.75);

    ctx.fillStyle = pal.muted;
    ctx.font = `600 16px ${SANS_FONT}`;
    drawTrackedCaps(ctx, m.label, cellCx, cellCy - 38, 3.5, "center");

    ctx.fillStyle = pal.ink;
    ctx.font = `400 64px ${SERIF_FONT}`;
    ctx.textAlign = "center";
    ctx.fillText(m.value, cellCx, cellCy + 24, 380);
  });

  // Top Genre + Kept Lines row
  const midY = 1148;
  const midH = 148;
  const halfW = 430;
  drawSheetCard(ctx, pal, gridX, midY, halfW, midH, 22);
  drawSheetCard(ctx, pal, gridX + gridW - halfW, midY, halfW, midH, 22);

  ctx.fillStyle = pal.muted;
  ctx.font = `600 15px ${SANS_FONT}`;
  drawTrackedCaps(ctx, "TOP GENRE", gridX + halfW / 2, midY + 42, 3.5, "center");
  drawTrackedCaps(
    ctx,
    "LINES KEPT",
    gridX + gridW - halfW / 2,
    midY + 42,
    3.5,
    "center"
  );

  const topGenre = summary.topGenres[0];
  ctx.textAlign = "center";
  ctx.fillStyle = pal.ink;
  ctx.font = `italic 400 32px ${SERIF_FONT}`;
  ctx.fillText(
    topGenre ? `${topGenre.genre} (${topGenre.percentage}%)` : "Mixed Shelf",
    gridX + halfW / 2,
    midY + 98,
    halfW - 44
  );
  ctx.fillText(
    `${summary.totalHighlightsCount} quotes · ${summary.totalNotesCount} notes`,
    gridX + gridW - halfW / 2,
    midY + 98,
    halfW - 44
  );

  // Reading Persona Keepsake Badge
  const badgeY = 1328;
  const badgeH = 248;
  drawSheetCard(ctx, pal, gridX, badgeY, gridW, badgeH, 26, personaAccent.color);

  const sealCx = gridX + 108;
  const sealCy = badgeY + badgeH / 2;
  drawPersonaEmblem(
    ctx,
    sealCx,
    sealCy,
    52,
    personaAccent.color,
    personaAccent.soft,
    pal.hairline
  );

  const textX = gridX + 200;
  const textMaxW = gridW - 244;
  ctx.fillStyle = personaAccent.color;
  ctx.font = `600 17px ${SANS_FONT}`;
  drawTrackedCaps(ctx, "READING PERSONA", textX, badgeY + 58, 3.8, "left");

  ctx.textAlign = "left";
  ctx.fillStyle = pal.ink;
  ctx.font = `italic 400 46px ${SERIF_FONT}`;
  ctx.fillText(summary.persona.title, textX, badgeY + 114, textMaxW);

  ctx.fillStyle = pal.muted;
  ctx.font = `400 26px ${SERIF_FONT}`;
  const taglineLines = wrapCanvasLines(
    summary.persona.tagline,
    textMaxW,
    (s) => ctx.measureText(s).width,
    2,
    true
  );
  taglineLines.forEach((line, idx) => {
    ctx.fillText(line, textX, badgeY + 168 + idx * 34, textMaxW);
  });
}

export function renderWrapUpSlideToCanvas(
  canvas: HTMLCanvasElement,
  input: WrapUpCanvasInput
): HTMLCanvasElement {
  canvas.width = WRAP_UP_STORY_WIDTH;
  canvas.height = WRAP_UP_STORY_HEIGHT;

  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const isWrapped = input.theme === "wrapped";
  const wrappedVisual = isWrapped
    ? getWrappedSlideVisual(input.slide, input.summary.readingAura)
    : null;
  const pal = wrappedVisual
    ? buildWrappedPalette(wrappedVisual, input.summary.readingAura)
    : getWrapUpPalette(input.theme);

  if (wrappedVisual) {
    drawWrappedFrame(ctx, wrappedVisual, pal, input.summary);
  } else {
    drawArchivalFrame(ctx, pal, input.summary);
  }

  switch (input.slide) {
    case "opening":
      renderOpeningSlide(ctx, input.summary, pal, isWrapped);
      break;
    case "persona":
      renderPersonaSlide(ctx, input.summary, pal, isWrapped);
      break;
    case "mosaic":
      renderMosaicSlide(ctx, input.summary, pal, input.coverImages);
      break;
    case "rhythm":
      renderRhythmSlide(ctx, input.summary, pal, isWrapped);
      break;
    case "lines":
      renderLinesSlide(ctx, input.summary, pal, input.keptLineIndex);
      break;
    case "poster":
      renderPosterSlide(ctx, input.summary, pal, input.coverImages, isWrapped);
      break;
  }

  return canvas;
}

export async function exportWrapUpSlidePngBlob(
  input: WrapUpCanvasInput
): Promise<Blob> {
  if (typeof document === "undefined") {
    throw new Error("Canvas export requires a browser document.");
  }
  if (document.fonts?.ready) {
    await document.fonts.ready.catch(() => undefined);
  }
  const canvas = document.createElement("canvas");
  renderWrapUpSlideToCanvas(canvas, input);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Could not export PNG."));
      },
      "image/png",
      1
    );
  });
}

export function isSafeWrapUpCoverUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  if (/^data:image\/(png|jpe?g|webp|gif|avif|bmp)[;,]/i.test(trimmed)) {
    return true;
  }

  if (trimmed.startsWith("/api/covers/") && !trimmed.startsWith("//")) {
    return true;
  }

  if (typeof window !== "undefined" && window.location?.origin) {
    try {
      const parsed = new URL(trimmed, window.location.origin);
      return (
        parsed.origin === window.location.origin &&
        parsed.pathname.startsWith("/api/covers/")
      );
    } catch {
      return false;
    }
  }

  return false;
}

function loadSafeImage(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise<HTMLImageElement | null>((resolve) => {
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        resolve(w > 0 && h > 0 ? img : null);
      };
      img.onerror = () => resolve(null);
      img.src = src;
    } catch {
      resolve(null);
    }
  });
}

export async function loadCoverImagesForWrapUp(
  books: WrapUpBookStat[]
): Promise<Map<string, HTMLImageElement>> {
  const result = new Map<string, HTMLImageElement>();
  if (!Array.isArray(books) || books.length === 0 || typeof Image === "undefined") {
    return result;
  }

  const pendingByUrl = new Map<string, Promise<HTMLImageElement | null>>();

  await Promise.all(
    books.map(async (book) => {
      if (!book?.id || !isSafeWrapUpCoverUrl(book.coverUrl)) return;
      const url = book.coverUrl!.trim();
      let promise = pendingByUrl.get(url);
      if (!promise) {
        promise = loadSafeImage(url);
        pendingByUrl.set(url, promise);
      }
      const img = await promise;
      if (img) {
        result.set(book.id, img);
      }
    })
  );

  return result;
}
