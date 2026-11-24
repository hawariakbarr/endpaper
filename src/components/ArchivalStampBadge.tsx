"use client";

import {
  BookOpenText,
  Books,
  Clock,
  Leaf,
  LockSimple,
  PenNib,
  Quotes,
  Sparkle,
  Stack
} from "@phosphor-icons/react";
import type { EvaluatedStamp, StampGlyph } from "@/lib/reading-metrics";

interface ArchivalStampBadgeProps {
  stamp: EvaluatedStamp;
  selected?: boolean;
  onSelect?: (stamp: EvaluatedStamp) => void;
}

function StampIcon({ glyph }: { glyph: StampGlyph }) {
  const props = { size: 22, weight: "regular" as const };
  switch (glyph) {
    case "book":
      return <BookOpenText {...props} />;
    case "leaf":
      return <Leaf {...props} />;
    case "nib":
      return <PenNib {...props} />;
    case "clock":
      return <Clock {...props} />;
    case "spark":
      return <Sparkle {...props} />;
    case "pages":
      return <Stack {...props} />;
    case "quote":
      return <Quotes {...props} />;
    case "shelf":
      return <Books {...props} />;
  }
}

export function ArchivalStampBadge({
  stamp,
  selected = false,
  onSelect
}: ArchivalStampBadgeProps) {
  const inkColor =
    stamp.accent === "cobalt" ? "var(--cobalt)" : "var(--sage)";

  return (
    <button
      type="button"
      onClick={() => onSelect?.(stamp)}
      className={`group flex flex-col items-center rounded-2xl border p-3.5 text-center transition-all ${
        selected
          ? "border-[var(--cobalt)] bg-[var(--sheet)] shadow-sm"
          : "border-[var(--hairline)] bg-[var(--surface)]/70 hover:border-[var(--rule)] hover:bg-[var(--sheet)]"
      }`}
    >
      {/* Perforated archival stamp frame */}
      <div
        className={`relative flex h-24 w-20 flex-col items-center justify-between rounded-xl border border-dashed p-2 transition-transform duration-200 ${
          stamp.earned
            ? "group-hover:-rotate-1"
            : "opacity-45 grayscale"
        }`}
        style={{
          borderColor: stamp.earned ? inkColor : "var(--hairline)",
          color: stamp.earned ? inkColor : "var(--muted)",
          backgroundColor: "var(--paper)"
        }}
      >
        <div
          className="pointer-events-none absolute inset-1 rounded-lg border"
          style={{
            borderColor: stamp.earned ? inkColor : "var(--hairline)",
            opacity: stamp.earned ? 0.5 : 0.35
          }}
        />
        <span className="lbl relative z-10 text-[7.5px] tracking-[0.14em]">
          {stamp.tier}
        </span>
        <div className="relative z-10 flex h-10 w-10 items-center justify-center rounded-full border border-current/45">
          {stamp.earned ? (
            <StampIcon glyph={stamp.glyph} />
          ) : (
            <LockSimple size={16} />
          )}
        </div>
        <span className="lbl relative z-10 max-w-full truncate text-[7px]">
          EX LIBRIS
        </span>
      </div>

      <span className="serif mt-2.5 text-sm leading-tight text-[var(--ink)]">
        {stamp.title}
      </span>
      <span className="mono mt-1 text-[10px] text-[var(--muted)]">
        {stamp.earned && stamp.earnedDate ? stamp.earnedDate : "Locked"}
      </span>
    </button>
  );
}
