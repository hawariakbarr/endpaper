import type { EvaluatedStamp, ReadingRecordSummary } from "@/lib/reading-metrics";

interface CardPalette {
  paper: string;
  sheet: string;
  ink: string;
  muted: string;
  accent: string;
  terracotta: string;
  rule: string;
  hairline: string;
}

function getPalette(theme: "paper" | "night"): CardPalette {
  if (theme === "night") {
    return {
      paper: "#1A1715",
      sheet: "#24201C",
      ink: "#EFE9DF",
      muted: "#A49B8F",
      accent: "#DC8868",
      terracotta: "#7EA48A",
      rule: "rgba(239, 233, 223, 0.25)",
      hairline: "rgba(239, 233, 223, 0.12)"
    };
  }
  return {
    paper: "#EFECE5",
    sheet: "#FAF8F3",
    ink: "#231F1B",
    muted: "#787168",
    accent: "#B85D3B",
    terracotta: "#4D6B57",
    rule: "rgba(35, 31, 27, 0.2)",
    hairline: "rgba(35, 31, 27, 0.1)"
  };
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 12
): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const allLines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) allLines.push(current);
      current = word;
    }
  }
  if (current) allLines.push(current);

  if (allLines.length <= maxLines) return allLines;

  const trimmed = allLines.slice(0, maxLines);
  let last = trimmed[maxLines - 1];
  const suffix = "\u2026\u201D";
  while (last.length > 1 && ctx.measureText(`${last}${suffix}`).width > maxWidth) {
    const parts = last.split(" ");
    if (parts.length > 1) {
      parts.pop();
      last = parts.join(" ");
    } else {
      last = last.slice(0, -1);
    }
  }
  trimmed[maxLines - 1] = `${last.replace(/[\u201D".,;:!?]+$/, "")}${suffix}`;
  return trimmed;
}

export function formatMinutesCompact(totalMinutes: number): string {
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs} hr`;
}

/**
 * Renders a 1080x1350 archival Ex Libris Member Card PNG ready to download/share.
 */
export function renderMemberCardPng(
  record: ReadingRecordSummary,
  recipientName: string,
  theme: "paper" | "night"
): string {
  const p = getPalette(theme);
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = p.paper;
  ctx.fillRect(0, 0, 1080, 1350);

  // Outer card frame
  ctx.fillStyle = p.sheet;
  ctx.fillRect(72, 72, 936, 1206);
  ctx.strokeStyle = p.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(72, 72, 936, 1206);

  // Inner archival double border
  ctx.strokeStyle = p.hairline;
  ctx.lineWidth = 1;
  ctx.strokeRect(96, 96, 888, 1158);

  // Header row
  ctx.fillStyle = p.muted;
  ctx.font = '600 22px "Inter Tight", system-ui, sans-serif';
  ctx.fillText("MEMBER CARD", 140, 170);
  ctx.textAlign = "right";
  ctx.font = '500 22px "JetBrains Mono", monospace';
  ctx.fillText(record.memberNumber, 940, 170);
  ctx.textAlign = "left";

  ctx.strokeStyle = p.hairline;
  ctx.beginPath();
  ctx.moveTo(140, 200);
  ctx.lineTo(940, 200);
  ctx.stroke();

  // Owner + Member Since
  ctx.fillStyle = p.accent;
  ctx.font = '600 20px "Inter Tight", system-ui, sans-serif';
  ctx.fillText("EX LIBRIS", 140, 265);
  ctx.textAlign = "right";
  ctx.fillStyle = p.muted;
  ctx.fillText("MEMBER SINCE", 940, 265);
  ctx.textAlign = "left";

  ctx.fillStyle = p.ink;
  ctx.font = '400 68px "Newsreader", Georgia, serif';
  ctx.fillText(recipientName, 140, 345);
  ctx.textAlign = "right";
  ctx.font = '400 34px "Newsreader", Georgia, serif';
  ctx.fillText(record.memberSince, 940, 336);
  ctx.textAlign = "left";

  // Weekly streak strip
  ctx.fillStyle = p.muted;
  ctx.font = '600 20px "Inter Tight", system-ui, sans-serif';
  ctx.fillText("THIS WEEK'S READING", 140, 480);
  ctx.textAlign = "right";
  ctx.fillStyle = p.accent;
  ctx.fillText(
    `${record.currentStreakDays} DAY STREAK`,
    940,
    480
  );
  ctx.textAlign = "left";

  const startX = 188;
  const gapX = 117;
  const circleY = 580;

  record.weekDays.forEach((day, i) => {
    const cx = startX + i * gapX;
    ctx.textAlign = "center";
    ctx.fillStyle = p.muted;
    ctx.font = '600 18px "Inter Tight", system-ui, sans-serif';
    ctx.fillText(day.label, cx, 524);

    ctx.beginPath();
    ctx.arc(cx, circleY, 36, 0, Math.PI * 2);
    if (day.active) {
      ctx.fillStyle = p.accent;
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
    } else if (day.isToday) {
      ctx.fillStyle = p.ink;
      ctx.fill();
      ctx.fillStyle = p.paper;
    } else {
      ctx.strokeStyle = p.hairline;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = p.muted;
    }
    ctx.font = '500 24px "JetBrains Mono", monospace';
    ctx.fillText(String(day.dayNum), cx, circleY + 9);
  });
  ctx.textAlign = "left";

  // Divider
  ctx.strokeStyle = p.hairline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(140, 690);
  ctx.lineTo(940, 690);
  ctx.stroke();

  // Reading record stats
  ctx.textAlign = "center";
  ctx.fillStyle = p.muted;
  ctx.font = '600 20px "Inter Tight", system-ui, sans-serif';
  ctx.fillText("READING RECORD", 540, 755);

  const stats = [
    { value: String(record.booksFinished), label: "FINISHED" },
    {
      value: record.totalPagesRead.toLocaleString("en-US"),
      label: "PAGES"
    },
    { value: formatMinutesCompact(record.totalMinutesRead), label: "TIME" }
  ];
  stats.forEach((st, i) => {
    const cx = 270 + i * 270;
    ctx.fillStyle = p.ink;
    ctx.font = '400 66px "Newsreader", Georgia, serif';
    ctx.fillText(st.value, cx, 865);
    ctx.fillStyle = p.muted;
    ctx.font = '600 18px "Inter Tight", system-ui, sans-serif';
    ctx.fillText(st.label, cx, 908);

    if (i < 2) {
      ctx.strokeStyle = p.hairline;
      ctx.beginPath();
      ctx.moveTo(cx + 135, 800);
      ctx.lineTo(cx + 135, 916);
      ctx.stroke();
    }
  });

  // Earned stamps count + pacing line
  const earnedCount = record.stamps.filter((s) => s.earned).length;
  ctx.fillStyle = p.muted;
  ctx.font = '500 22px "JetBrains Mono", monospace';
  const paceLine = [
    `${record.booksCount} ON SHELF`,
    `${earnedCount}/${record.stamps.length} STAMPS`,
    record.pagesPerHour ? `${record.pagesPerHour} PAGES/HR` : null
  ]
    .filter(Boolean)
    .join("  ·  ");
  ctx.fillText(paceLine, 540, 1020);

  // Footer colophon
  ctx.strokeStyle = p.hairline;
  ctx.beginPath();
  ctx.moveTo(140, 1110);
  ctx.lineTo(940, 1110);
  ctx.stroke();

  ctx.fillStyle = p.muted;
  ctx.font = '600 18px "Inter Tight", system-ui, sans-serif';
  ctx.fillText(`EX LIBRIS, ${recipientName.toUpperCase()}`, 540, 1178);
  ctx.textAlign = "left";

  return canvas.toDataURL("image/png");
}

/**
 * Renders a 1080x1350 editorial Quote Card PNG for Instagram Stories or chat.
 */
export function renderQuoteCardPng(opts: {
  text: string;
  bookTitle: string;
  authors: string[];
  location?: string;
  recipientName: string;
  theme: "paper" | "night";
}): string {
  const p = getPalette(opts.theme);
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = p.paper;
  ctx.fillRect(0, 0, 1080, 1350);

  ctx.fillStyle = p.sheet;
  ctx.fillRect(68, 68, 944, 1214);
  ctx.strokeStyle = p.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(68, 68, 944, 1214);

  // Header
  ctx.fillStyle = p.accent;
  ctx.font = '600 20px "Inter Tight", system-ui, sans-serif';
  ctx.fillText("SAVED PASSAGE", 132, 160);
  if (opts.location) {
    ctx.textAlign = "right";
    ctx.fillStyle = p.muted;
    ctx.font = '500 20px "JetBrains Mono", monospace';
    ctx.fillText(opts.location, 948, 160);
    ctx.textAlign = "left";
  }

  // Cobalt vertical quotation bar
  ctx.fillStyle = p.accent;
  ctx.fillRect(132, 240, 5, 640);

  // Wrapped editorial italic quote
  const fontSize = opts.text.length > 220 ? 38 : opts.text.length > 120 ? 46 : 54;
  const lineHeight = Math.round(fontSize * 1.48);
  ctx.fillStyle = p.ink;
  ctx.font = `italic 400 ${fontSize}px "Newsreader", Georgia, serif`;
  const lines = wrapLines(ctx, `\u201C${opts.text}\u201D`, 760, 10);
  const totalTextHeight = lines.length * lineHeight;
  let y = Math.max(300, 560 - totalTextHeight / 2);
  for (const line of lines) {
    ctx.fillText(line, 174, y);
    y += lineHeight;
  }

  // Book attribution footer
  ctx.strokeStyle = p.hairline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(132, 980);
  ctx.lineTo(948, 980);
  ctx.stroke();

  ctx.fillStyle = p.ink;
  ctx.font = '400 42px "Newsreader", Georgia, serif';
  ctx.fillText(opts.bookTitle.slice(0, 42), 132, 1055);
  ctx.fillStyle = p.muted;
  ctx.font = '600 20px "Inter Tight", system-ui, sans-serif';
  ctx.fillText(opts.authors.join(", ").toUpperCase().slice(0, 54), 132, 1102);

  ctx.textAlign = "right";
  ctx.fillStyle = p.muted;
  ctx.font = '600 18px "Inter Tight", system-ui, sans-serif';
  ctx.fillText(`EX LIBRIS, ${opts.recipientName.toUpperCase()}`, 948, 1212);
  ctx.textAlign = "left";

  return canvas.toDataURL("image/png");
}

/**
 * Renders a 1080x1350 dated archival Stamp Earned Card PNG.
 */
export function renderStampCardPng(
  stamp: EvaluatedStamp,
  recipientName: string,
  theme: "paper" | "night"
): string {
  const p = getPalette(theme);
  const inkTone = stamp.accent === "cobalt" ? p.accent : p.terracotta;
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = p.paper;
  ctx.fillRect(0, 0, 1080, 1350);

  ctx.fillStyle = p.sheet;
  ctx.fillRect(72, 72, 936, 1206);
  ctx.strokeStyle = p.rule;
  ctx.lineWidth = 2;
  ctx.strokeRect(72, 72, 936, 1206);

  ctx.textAlign = "center";
  ctx.fillStyle = p.muted;
  ctx.font = '600 22px "Inter Tight", system-ui, sans-serif';
  ctx.fillText("ARCHIVAL STAMP EARNED", 540, 190);

  // Perforated stamp outer frame
  const sx = 310;
  const sy = 265;
  const sw = 460;
  const sh = 520;
  ctx.save();
  ctx.translate(540, 525);
  ctx.rotate(-0.045);
  ctx.translate(-540, -525);

  ctx.fillStyle = p.paper;
  ctx.fillRect(sx, sy, sw, sh);
  ctx.strokeStyle = inkTone;
  ctx.lineWidth = 4;
  ctx.strokeRect(sx + 16, sy + 16, sw - 32, sh - 32);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(sx + 28, sy + 28, sw - 56, sh - 56);

  ctx.fillStyle = inkTone;
  ctx.font = '600 22px "Inter Tight", system-ui, sans-serif';
  ctx.fillText(stamp.tier.toUpperCase(), 540, sy + 88);

  // Central engraved medallion ring
  ctx.beginPath();
  ctx.arc(540, sy + 260, 108, 0, Math.PI * 2);
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(540, sy + 260, 94, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.font = 'italic 400 44px "Newsreader", Georgia, serif';
  ctx.fillText("Ex Libris", 540, sy + 274);

  ctx.font = '600 24px "Inter Tight", system-ui, sans-serif';
  ctx.fillText(stamp.title.toUpperCase(), 540, sy + 448);
  ctx.restore();

  ctx.fillStyle = p.ink;
  ctx.font = '400 62px "Newsreader", Georgia, serif';
  ctx.fillText(stamp.title, 540, 915);

  ctx.fillStyle = p.muted;
  ctx.font = '400 30px "Newsreader", Georgia, serif';
  ctx.fillText(stamp.requirement, 540, 980);

  if (stamp.earnedDate) {
    ctx.fillStyle = inkTone;
    ctx.font = '500 24px "JetBrains Mono", monospace';
    ctx.fillText(`STAMPED ${stamp.earnedDate}`, 540, 1055);
  }

  ctx.fillStyle = p.muted;
  ctx.font = '600 18px "Inter Tight", system-ui, sans-serif';
  ctx.fillText(`EX LIBRIS, ${recipientName.toUpperCase()}`, 540, 1195);
  ctx.textAlign = "left";

  return canvas.toDataURL("image/png");
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
