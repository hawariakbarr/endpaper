import type {
  BirthdayStoryCardTheme,
  BirthdayStoryMeta,
  BirthdayStoryTemplate
} from "@/types/library";
import { DEFAULT_BIRTHDAY_STORY_META } from "@/config/birthday";

export const STORY_WIDTH = 1080;
export const STORY_HEIGHT = 1920;

export interface BirthdayStoryRenderInput {
  title: string;
  spineColor: string;
  spineTextColor: string;
  meta: BirthdayStoryMeta;
  template: BirthdayStoryTemplate;
  cardTheme: BirthdayStoryCardTheme;
  coverImage?: HTMLImageElement | null;
}

export function mergeBirthdayStoryMeta(
  raw?: Partial<BirthdayStoryMeta>
): BirthdayStoryMeta {
  return {
    ...DEFAULT_BIRTHDAY_STORY_META,
    ...(raw || {}),
    photoFocusX: clamp(
      typeof raw?.photoFocusX === "number"
        ? raw.photoFocusX
        : DEFAULT_BIRTHDAY_STORY_META.photoFocusX,
      0,
      100
    ),
    photoFocusY: clamp(
      typeof raw?.photoFocusY === "number"
        ? raw.photoFocusY
        : DEFAULT_BIRTHDAY_STORY_META.photoFocusY,
      0,
      100
    ),
    photoZoom: clamp(
      typeof raw?.photoZoom === "number"
        ? raw.photoZoom
        : DEFAULT_BIRTHDAY_STORY_META.photoZoom,
      1,
      2.2
    )
  };
}

export function formatChapterLabel(raw?: string): string | null {
  const clean = (raw || "").trim();
  if (!clean) return null;
  if (/^(chapter|vol\.?|volume|edition)/i.test(clean)) {
    return clean.toUpperCase();
  }
  return `CHAPTER ${clean.toUpperCase()}`;
}

export function wrapLinesByWidth(
  text: string,
  maxWidth: number,
  measure: (candidate: string) => number,
  maxLines = 12
): string[] {
  const paragraphs = text.replace(/\r/g, "").split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (lines.length > 0 && lines.length < maxLines) lines.push("");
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
        if (lines.length >= maxLines) break;
      }
    }
    if (lines.length < maxLines) {
      lines.push(current);
    }
    if (lines.length >= maxLines) break;
  }

  return lines.slice(0, maxLines);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getCardPalette(theme: BirthdayStoryCardTheme) {
  if (theme === "night") {
    return {
      bg: "#161311",
      sheet: "#201C19",
      surface: "#292420",
      ink: "#F4EDE2",
      muted: "#A99F92",
      accent: "#E0A82E",
      accentSoft: "rgba(224, 168, 46, 0.16)",
      hairline: "rgba(244, 237, 226, 0.16)",
      grain: "rgba(255, 248, 236, 0.025)",
      shadow: "rgba(0, 0, 0, 0.55)"
    };
  }
  return {
    bg: "#F3ECE0",
    sheet: "#FAF6EE",
    surface: "#EFE6D7",
    ink: "#231F1B",
    muted: "#746B60",
    accent: "#B85D3B",
    accentSoft: "rgba(184, 93, 59, 0.12)",
    hairline: "rgba(35, 31, 27, 0.14)",
    grain: "rgba(35, 31, 27, 0.022)",
    shadow: "rgba(35, 25, 16, 0.24)"
  };
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawPaperTexture(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  grainColor: string
) {
  ctx.save();
  ctx.fillStyle = grainColor;
  // Deterministic lightweight archival grain speckles
  let seed = 12012026;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < 1800; i++) {
    const x = Math.floor(rand() * w);
    const y = Math.floor(rand() * h);
    const s = rand() > 0.7 ? 2 : 1;
    ctx.fillRect(x, y, s, s);
  }
  ctx.restore();
}

function drawCoverImageCropped(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  focusX: number,
  focusY: number,
  zoom: number
) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;

  const baseScale = Math.max(dw / iw, dh / ih);
  const scale = baseScale * clamp(zoom, 1, 2.2);
  const drawW = iw * scale;
  const drawH = ih * scale;
  const extraX = Math.max(0, drawW - dw);
  const extraY = Math.max(0, drawH - dh);
  const offsetX = dx - (extraX * clamp(focusX, 0, 100)) / 100;
  const offsetY = dy - (extraY * clamp(focusY, 0, 100)) / 100;

  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

function isLightHexColor(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62;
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

function drawHardcoverBook(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    title: string;
    subtitle: string;
    byline: string;
    chapterLabel: string | null;
    spineColor: string;
    spineTextColor: string;
    coverImage?: HTMLImageElement | null;
    photoFocusX: number;
    photoFocusY: number;
    photoZoom: number;
    shadowColor: string;
    compact?: boolean;
  }
) {
  const {
    x,
    y,
    w,
    h,
    title,
    subtitle,
    byline,
    chapterLabel,
    spineColor,
    spineTextColor,
    coverImage,
    photoFocusX,
    photoFocusY,
    photoZoom,
    shadowColor,
    compact = false
  } = opts;

  ctx.save();

  // Layered realistic tabletop drop shadow
  ctx.save();
  ctx.shadowColor = shadowColor;
  ctx.shadowBlur = compact ? 28 : 64;
  ctx.shadowOffsetX = compact ? 10 : 22;
  ctx.shadowOffsetY = compact ? 16 : 36;
  roundRectPath(ctx, x, y, w, h, compact ? 10 : 18);
  ctx.fillStyle = spineColor;
  ctx.fill();
  ctx.restore();

  // Stacked ivory page block peeking slightly out the right side
  const pageEdge = compact ? 6 : 14;
  ctx.save();
  roundRectPath(ctx, x + w - pageEdge * 0.4, y + 6, pageEdge, h - 12, 4);
  ctx.fillStyle = "#F4EFE4";
  ctx.fill();
  ctx.strokeStyle = "rgba(35, 31, 27, 0.12)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Main cloth-bound hardcover board
  ctx.save();
  roundRectPath(ctx, x, y, w, h, compact ? 10 : 18);
  ctx.clip();

  ctx.fillStyle = spineColor;
  ctx.fillRect(x, y, w, h);

  // Subtle cloth weave sheen
  const clothGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  clothGrad.addColorStop(0, "rgba(255,255,255,0.10)");
  clothGrad.addColorStop(0.5, "rgba(255,255,255,0.00)");
  clothGrad.addColorStop(1, "rgba(0,0,0,0.18)");
  ctx.fillStyle = clothGrad;
  ctx.fillRect(x, y, w, h);

  const spineW = compact ? 14 : 34;

  if (coverImage) {
    // Editorial cloth-framed portrait window (like fine-press hardcover monograph)
    const padL = spineW + (compact ? 10 : 28);
    const padR = compact ? 12 : 30;
    const padT = compact ? 14 : 36;
    const bandH = compact ? 42 : 168;
    const photoX = x + padL;
    const photoY = y + padT;
    const photoW = w - padL - padR;
    const photoH = h - padT - bandH;

    ctx.save();
    roundRectPath(ctx, photoX, photoY, photoW, photoH, compact ? 5 : 10);
    ctx.clip();
    drawCoverImageCropped(
      ctx,
      coverImage,
      photoX,
      photoY,
      photoW,
      photoH,
      photoFocusX,
      photoFocusY,
      photoZoom
    );
    // Warm editorial edge depth
    const vig = ctx.createLinearGradient(0, photoY + photoH * 0.65, 0, photoY + photoH);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, "rgba(0,0,0,0.22)");
    ctx.fillStyle = vig;
    ctx.fillRect(photoX, photoY, photoW, photoH);
    ctx.restore();

    // Fine hairline frame around portrait window
    const isLightCloth = isLightHexColor(spineColor);
    ctx.strokeStyle = isLightCloth
      ? "rgba(35,31,27,0.22)"
      : "rgba(255,255,255,0.28)";
    ctx.lineWidth = compact ? 1 : 2;
    roundRectPath(ctx, photoX, photoY, photoW, photoH, compact ? 5 : 10);
    ctx.stroke();

    // Lower cloth title band stamped in foil/ink
    const bandCenterX = x + spineW + (w - spineW) / 2;
    ctx.fillStyle = isLightCloth ? "#231F1B" : spineTextColor;
    if (!compact) {
      ctx.font = 'italic 400 50px "Newsreader", Georgia, serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const safeTitle = title.trim() || "For Mila";
      ctx.fillText(safeTitle, bandCenterX, y + h - 102, w - spineW - 64);

      ctx.globalAlpha = 0.82;
      ctx.font = '600 15px "Inter Tight", "Inter", system-ui, sans-serif';
      const subText = chapterLabel ? `${chapterLabel} · ${subtitle}` : subtitle;
      drawTrackedCaps(
        ctx,
        subText.slice(0, 48),
        bandCenterX,
        y + h - 48,
        2.2,
        "center",
        w - spineW - 68
      );
      ctx.globalAlpha = 1;
    } else {
      ctx.font = 'italic 400 18px "Newsreader", Georgia, serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(title.trim() || "For Mila", bandCenterX, y + h - 20, w - spineW - 14);
    }
  } else {
    // Graceful fine-press typographic monogram fallback when no photo uploaded yet
    const frameInset = compact ? 10 : 28;
    const isLightCloth = isLightHexColor(spineColor);
    ctx.strokeStyle = isLightCloth
      ? "rgba(35,31,27,0.22)"
      : "rgba(255,255,255,0.28)";
    ctx.lineWidth = compact ? 1 : 2;
    ctx.strokeRect(
      x + spineW + frameInset,
      y + frameInset,
      w - spineW - frameInset * 2,
      h - frameInset * 2
    );

    const cx = x + spineW + (w - spineW) / 2;
    ctx.fillStyle = isLightCloth ? "#231F1B" : spineTextColor;
    if (!compact) {
      ctx.globalAlpha = 0.78;
      ctx.font = '600 20px "Inter Tight", "Inter", system-ui, sans-serif';
      drawTrackedCaps(
        ctx,
        chapterLabel ? `${chapterLabel} · DEC 01` : "DEC 01 · BIRTHDAY EDITION",
        cx,
        y + 130,
        4
      );
      ctx.globalAlpha = 1;

      ctx.font = 'italic 400 84px "Newsreader", Georgia, serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(title.trim() || "For Mila", cx, y + h * 0.44, w - spineW - 90);

      // Ornamental divider rule
      ctx.strokeStyle = spineTextColor;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(cx - 64, y + h * 0.54);
      ctx.lineTo(cx + 64, y + h * 0.54);
      ctx.stroke();

      ctx.globalAlpha = 0.85;
      ctx.font = '400 28px "Newsreader", Georgia, serif';
      ctx.fillText(subtitle, cx, y + h * 0.61, w - spineW - 96);

      ctx.globalAlpha = 0.72;
      ctx.font = '600 18px "Inter Tight", "Inter", system-ui, sans-serif';
      drawTrackedCaps(ctx, byline, cx, y + h - 84, 3.5);
      ctx.globalAlpha = 1;
    } else {
      ctx.font = 'italic 400 26px "Newsreader", Georgia, serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(title.trim() || "For Mila", cx, y + h * 0.5, w - spineW - 22);
    }
  }

  // Left hardcover spine shadow + hinge crease highlight
  const spineShadow = ctx.createLinearGradient(x, 0, x + spineW, 0);
  spineShadow.addColorStop(0, "rgba(0,0,0,0.34)");
  spineShadow.addColorStop(0.7, "rgba(0,0,0,0.08)");
  spineShadow.addColorStop(0.84, "rgba(0,0,0,0.28)");
  spineShadow.addColorStop(0.92, "rgba(255,255,255,0.24)");
  spineShadow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = spineShadow;
  ctx.fillRect(x, y, spineW + 6, h);

  ctx.restore();
  ctx.restore();
}

function drawArchivalFrame(
  ctx: CanvasRenderingContext2D,
  pal: ReturnType<typeof getCardPalette>
) {
  ctx.save();
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, STORY_WIDTH, STORY_HEIGHT);
  drawPaperTexture(ctx, STORY_WIDTH, STORY_HEIGHT, pal.grain);

  // Subtle fine-press double hairline border
  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 48, STORY_WIDTH - 96, STORY_HEIGHT - 96);
  ctx.lineWidth = 1;
  ctx.strokeRect(60, 60, STORY_WIDTH - 120, STORY_HEIGHT - 120);
  ctx.restore();
}

export function renderBirthdayStoryToCanvas(
  canvas: HTMLCanvasElement,
  input: BirthdayStoryRenderInput
): void {
  canvas.width = STORY_WIDTH;
  canvas.height = STORY_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const meta = mergeBirthdayStoryMeta(input.meta);
  const pal = getCardPalette(input.cardTheme);
  const chapterLabel = formatChapterLabel(meta.chapterNumber);
  const title = input.title.trim() || "For Mila";

  drawArchivalFrame(ctx, pal);

  if (input.template === "cover") {
    // Top archival header inside IG safe zone (y = 225)
    ctx.fillStyle = pal.muted;
    ctx.font = '600 20px "Inter Tight", "Inter", system-ui, sans-serif';
    ctx.textBaseline = "middle";
    drawTrackedCaps(ctx, "ENDPAPER · MILA", 112, 232, 5, "left");

    // Right archival pill: DEC 01 or CHAPTER XX
    const badgeText = chapterLabel ? `${chapterLabel} · DEC 01` : "DEC 01 · BIRTHDAY EDITION";
    ctx.font = '600 18px "Inter Tight", "Inter", system-ui, sans-serif';
    const badgeW = Math.min(430, ctx.measureText(badgeText).width + badgeText.length * 3 + 48);
    const badgeX = STORY_WIDTH - 112 - badgeW;
    roundRectPath(ctx, badgeX, 208, badgeW, 48, 24);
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
      233,
      3,
      "center",
      badgeW - 36
    );

    // Top thin rule
    ctx.strokeStyle = pal.hairline;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(112, 276);
    ctx.lineTo(STORY_WIDTH - 112, 276);
    ctx.stroke();

    // Hero 3D Hardcover Book (centered)
    const bookW = 610;
    const bookH = 854;
    const bookX = Math.round((STORY_WIDTH - bookW) / 2);
    const bookY = 338;
    drawHardcoverBook(ctx, {
      x: bookX,
      y: bookY,
      w: bookW,
      h: bookH,
      title,
      subtitle: meta.editionSubtitle,
      byline: meta.byline,
      chapterLabel,
      spineColor: input.spineColor,
      spineTextColor: input.spineTextColor,
      coverImage: input.coverImage,
      photoFocusX: meta.photoFocusX,
      photoFocusY: meta.photoFocusY,
      photoZoom: meta.photoZoom,
      shadowColor: pal.shadow
    });

    // Editorial title lockup below book
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = pal.ink;
    ctx.font = '400 80px "Newsreader", Georgia, serif';
    ctx.fillText(title, STORY_WIDTH / 2, 1290, STORY_WIDTH - 180);

    ctx.fillStyle = pal.muted;
    ctx.font = 'italic 400 34px "Newsreader", Georgia, serif';
    ctx.fillText(meta.editionSubtitle, STORY_WIDTH / 2, 1362, STORY_WIDTH - 180);

    ctx.fillStyle = pal.accent;
    ctx.font = '600 20px "Inter Tight", "Inter", system-ui, sans-serif';
    drawTrackedCaps(ctx, meta.byline, STORY_WIDTH / 2, 1418, 4.5, "center");

    // Fine-press 3-column Book Specs metadata strip
    const stripY = 1476;
    const stripH = 128;
    const stripX = 112;
    const stripW = STORY_WIDTH - 224;
    ctx.strokeStyle = pal.hairline;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(stripX, stripY);
    ctx.lineTo(stripX + stripW, stripY);
    ctx.moveTo(stripX, stripY + stripH);
    ctx.lineTo(stripX + stripW, stripY + stripH);
    ctx.stroke();

    const cols = [
      { k: "DATE", v: meta.specDate || "1 DECEMBER" },
      { k: "EDITION", v: meta.specEdition || "LIMITED EDITION" },
      { k: "GENRE", v: meta.specGenre || "WIFE · MOTHER · READER" }
    ];
    const colW = stripW / 3;
    cols.forEach((col, i) => {
      const cx = stripX + colW * i + colW / 2;
      if (i > 0) {
        ctx.strokeStyle = pal.hairline;
        ctx.beginPath();
        ctx.moveTo(stripX + colW * i, stripY + 20);
        ctx.lineTo(stripX + colW * i, stripY + stripH - 20);
        ctx.stroke();
      }
      ctx.fillStyle = pal.muted;
      ctx.font = '600 16px "Inter Tight", "Inter", system-ui, sans-serif';
      drawTrackedCaps(ctx, col.k, cx, stripY + 42, 3.5, "center");

      ctx.fillStyle = pal.ink;
      ctx.font = '600 21px "Inter Tight", "Inter", system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(col.v.toUpperCase(), cx, stripY + 86, colW - 24);
    });

    // Bottom colophon inside IG safe zone
    ctx.fillStyle = pal.muted;
    ctx.font = '600 17px "Inter Tight", "Inter", system-ui, sans-serif';
    drawTrackedCaps(
      ctx,
      "ENDPAPER · MADE FOR QUIET PAGES",
      STORY_WIDTH / 2,
      1668,
      5,
      "center"
    );
    return;
  }

  if (input.template === "dedication") {
    // Inner editorial stationery sheet card
    const cardX = 96;
    const cardY = 216;
    const cardW = STORY_WIDTH - 192;
    const cardH = 1468;
    ctx.save();
    ctx.shadowColor = pal.shadow;
    ctx.shadowBlur = 42;
    ctx.shadowOffsetY = 18;
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 28);
    ctx.fillStyle = pal.sheet;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = pal.hairline;
    ctx.lineWidth = 1.5;
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 28);
    ctx.stroke();

    // Header inside sheet
    ctx.fillStyle = pal.accent;
    ctx.font = '600 20px "Inter Tight", "Inter", system-ui, sans-serif';
    ctx.textBaseline = "middle";
    drawTrackedCaps(
      ctx,
      chapterLabel
        ? `BIRTHDAY DEDICATION · ${chapterLabel}`
        : "BIRTHDAY DEDICATION · 1 DECEMBER",
      cardX + 64,
      cardY + 72,
      4,
      "left"
    );

    // Top miniature hardcover + title metadata lockup
    const miniW = 196;
    const miniH = 274;
    drawHardcoverBook(ctx, {
      x: cardX + 64,
      y: cardY + 132,
      w: miniW,
      h: miniH,
      title,
      subtitle: meta.editionSubtitle,
      byline: meta.byline,
      chapterLabel,
      spineColor: input.spineColor,
      spineTextColor: input.spineTextColor,
      coverImage: input.coverImage,
      photoFocusX: meta.photoFocusX,
      photoFocusY: meta.photoFocusY,
      photoZoom: meta.photoZoom,
      shadowColor: pal.shadow,
      compact: true
    });

    const infoX = cardX + 64 + miniW + 46;
    const infoMaxW = cardW - (infoX - cardX) - 64;
    ctx.textAlign = "left";
    ctx.fillStyle = pal.ink;
    ctx.font = '400 58px "Newsreader", Georgia, serif';
    ctx.fillText(title, infoX, cardY + 218, infoMaxW);

    ctx.fillStyle = pal.muted;
    ctx.font = 'italic 400 30px "Newsreader", Georgia, serif';
    ctx.fillText(meta.editionSubtitle, infoX, cardY + 278, infoMaxW);

    ctx.fillStyle = pal.muted;
    ctx.font = '600 18px "Inter Tight", "Inter", system-ui, sans-serif';
    drawTrackedCaps(
      ctx,
      meta.byline,
      infoX,
      cardY + 332,
      3.5,
      "left",
      infoMaxW
    );

    // Divider rule
    ctx.strokeStyle = pal.hairline;
    ctx.beginPath();
    ctx.moveTo(cardX + 64, cardY + 468);
    ctx.lineTo(cardX + cardW - 64, cardY + 468);
    ctx.stroke();

    // Giant editorial opening quote mark
    ctx.fillStyle = pal.accent;
    ctx.globalAlpha = 0.35;
    ctx.font = '400 144px "Newsreader", Georgia, serif';
    ctx.textAlign = "left";
    ctx.fillText("“", cardX + 56, cardY + 576);
    ctx.globalAlpha = 1;

    // Pull-quote text — dynamically size & budget lines so sign-off + colophon NEVER collide even at 600 chars
    const quoteText =
      meta.dedicationQuote.trim() || DEFAULT_BIRTHDAY_STORY_META.dedicationQuote;
    const quoteFontSize =
      quoteText.length > 360 ? 34 : quoteText.length > 220 ? 40 : 50;
    const lineHeight = Math.round(quoteFontSize * 1.44);
    const quoteStartY = cardY + 626;
    const signTopLimit = cardY + cardH - 252;
    const maxQuoteLines = Math.max(
      4,
      Math.floor((signTopLimit - quoteStartY) / lineHeight)
    );
    ctx.fillStyle = pal.ink;
    ctx.font = `italic 400 ${quoteFontSize}px "Newsreader", Georgia, serif`;
    const quoteLines = wrapLinesByWidth(
      quoteText,
      cardW - 140,
      (s) => ctx.measureText(s).width,
      maxQuoteLines
    );
    let qy = quoteStartY;
    for (const line of quoteLines) {
      ctx.fillText(line, cardX + 70, qy);
      qy += lineHeight;
    }

    // Sign-off block fixed safely above bottom colophon inside IG safe zone
    const signY = cardY + cardH - 210;
    ctx.strokeStyle = pal.hairline;
    ctx.beginPath();
    ctx.moveTo(cardX + 70, signY - 38);
    ctx.lineTo(cardX + 220, signY - 38);
    ctx.stroke();

    ctx.fillStyle = pal.muted;
    ctx.font = 'italic 400 32px "Newsreader", Georgia, serif';
    ctx.fillText("Dengan sayang,", cardX + 70, signY + 12);

    ctx.fillStyle = pal.ink;
    ctx.font = '600 22px "Inter Tight", "Inter", system-ui, sans-serif';
    drawTrackedCaps(ctx, "UNTUK MILA", cardX + 70, signY + 62, 4, "left");

    // Bottom colophon
    ctx.fillStyle = pal.muted;
    ctx.font = '600 17px "Inter Tight", "Inter", system-ui, sans-serif';
    drawTrackedCaps(
      ctx,
      "ENDPAPER · MADE FOR QUIET PAGES",
      STORY_WIDTH / 2,
      cardY + cardH - 52,
      5,
      "center"
    );
    return;
  }

  // Slide 3 — "colophon" (Endpaper Back-Cover / Built Her a Bookshelf)
  ctx.fillStyle = pal.accent;
  ctx.font = '600 21px "Inter Tight", "Inter", system-ui, sans-serif';
  ctx.textBaseline = "middle";
  drawTrackedCaps(
    ctx,
    chapterLabel
      ? `ENDPAPER · ${chapterLabel}`
      : "ENDPAPER · 1ST DECEMBER",
    STORY_WIDTH / 2,
    254,
    6,
    "center"
  );

  // Portrait medallion or fine-press monogram crest
  const medR = 210;
  const medCx = STORY_WIDTH / 2;
  const medCy = 570;

  ctx.save();
  ctx.beginPath();
  ctx.arc(medCx, medCy, medR + 18, 0, Math.PI * 2);
  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(medCx, medCy, medR, 0, Math.PI * 2);
  ctx.clip();
  if (input.coverImage) {
    drawCoverImageCropped(
      ctx,
      input.coverImage,
      medCx - medR,
      medCy - medR,
      medR * 2,
      medR * 2,
      meta.photoFocusX,
      meta.photoFocusY,
      meta.photoZoom
    );
  } else {
    ctx.fillStyle = input.spineColor;
    ctx.fillRect(medCx - medR, medCy - medR, medR * 2, medR * 2);
    ctx.fillStyle = input.spineTextColor;
    ctx.font = 'italic 400 132px "Newsreader", Georgia, serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("M", medCx, medCy + 8);
  }
  ctx.restore();

  // Headline & quiet bookshelf story
  ctx.textAlign = "center";
  ctx.fillStyle = pal.ink;
  ctx.font = '400 72px "Newsreader", Georgia, serif';
  ctx.fillText("A quiet bookshelf", STORY_WIDTH / 2, 902);
  ctx.font = 'italic 400 72px "Newsreader", Georgia, serif';
  ctx.fillText("of her own.", STORY_WIDTH / 2, 986);

  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(STORY_WIDTH / 2 - 64, 1054);
  ctx.lineTo(STORY_WIDTH / 2 + 64, 1054);
  ctx.stroke();

  ctx.fillStyle = pal.muted;
  ctx.font = '400 34px "Newsreader", Georgia, serif';
  const bodyLines = wrapLinesByWidth(
    "Untuk Mila — ruang kecil untuk menyimpan buku yang sedang dibaca, catatan di pinggir halaman, dan cerita yang jadi milikmu sendiri.",
    STORY_WIDTH - 220,
    (s) => ctx.measureText(s).width,
    5
  );
  let by = 1134;
  for (const line of bodyLines) {
    ctx.fillText(line, STORY_WIDTH / 2, by);
    by += 54;
  }

  // Catalog spec pill
  const pillY = 1430;
  const pillW = STORY_WIDTH - 220;
  const pillX = 110;
  roundRectPath(ctx, pillX, pillY, pillW, 134, 24);
  ctx.fillStyle = pal.sheet;
  ctx.fill();
  ctx.strokeStyle = pal.hairline;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = pal.ink;
  ctx.font = 'italic 400 36px "Newsreader", Georgia, serif';
  ctx.fillText(`${title} — ${meta.editionSubtitle}`, STORY_WIDTH / 2, pillY + 48, pillW - 48);

  ctx.fillStyle = pal.muted;
  ctx.font = '600 18px "Inter Tight", "Inter", system-ui, sans-serif';
  drawTrackedCaps(
    ctx,
    `${meta.specDate} · ${meta.specGenre}`,
    STORY_WIDTH / 2,
    pillY + 96,
    3.5,
    "center",
    pillW - 56
  );

  // Bottom colophon (no private URL or passcode)
  ctx.fillStyle = pal.muted;
  ctx.font = '600 18px "Inter Tight", "Inter", system-ui, sans-serif';
  drawTrackedCaps(
    ctx,
    "ENDPAPER · MADE FOR QUIET PAGES",
    STORY_WIDTH / 2,
    1662,
    5,
    "center"
  );
}

export async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load cover photo."));
    img.src = src;
  });
}

export async function exportBirthdayStoryPngBlob(
  input: BirthdayStoryRenderInput
): Promise<Blob> {
  if (typeof document !== "undefined" && document.fonts?.ready) {
    await document.fonts.ready.catch(() => undefined);
  }
  const canvas = document.createElement("canvas");
  renderBirthdayStoryToCanvas(canvas, input);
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
