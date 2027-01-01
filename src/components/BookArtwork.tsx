"use client";

import { useEffect, useRef, useState } from "react";
import type { Book } from "@/types/library";

interface BookSpineProps {
  book: Book;
  orientation?: "vertical" | "horizontal";
  className?: string;
}

export function BookSpineGraphic({
  book,
  orientation = "vertical",
  className = ""
}: BookSpineProps) {
  const authorSurname = (book.authors[0] || "")
    .trim()
    .split(/\s+/)
    .slice(-1)[0]
    ?.toUpperCase();

  const progressRatio =
    book.progressMode === "percent"
      ? book.percentComplete
      : book.pageCount
        ? Math.min(100, Math.round((book.currentPage / book.pageCount) * 100))
        : 0;

  if (orientation === "horizontal") {
    return (
      <div
        className={`cloth-texture relative flex h-full w-full items-center justify-between gap-3 overflow-hidden px-3.5 py-1.5 select-none ${className}`}
        style={{
          backgroundColor: book.spineColor,
          color: book.spineTextColor,
          boxShadow:
            "inset 0 3px 6px rgba(0,0,0,0.22), inset 0 -2px 4px rgba(255,255,255,0.12)"
        }}
      >
        {/* Left cloth headband / foil lines */}
        <div className="flex h-full shrink-0 items-center gap-[3px]">
          <span
            className="block h-3/4 w-[1px] opacity-45"
            style={{ backgroundColor: book.spineTextColor }}
          />
          {book.isPersonalJournal && (
            <span
              className="block h-3/4 w-[1px] opacity-70"
              style={{ backgroundColor: book.spineTextColor }}
            />
          )}
          {book.isFavorite && !book.isPersonalJournal && (
            <span
              className="ml-0.5 block h-[4px] w-[4px] rounded-full opacity-85"
              style={{ backgroundColor: book.spineTextColor }}
              title="Favorite"
            />
          )}
        </div>

        {/* Native left-to-right editorial serif title */}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            title={book.title}
            className="serif min-w-0 truncate text-left leading-tight tracking-[-0.01em]"
            style={{ fontSize: "clamp(12px, 1.3vw, 15px)" }}
          >
            {book.title}
          </span>
        </div>

        {/* Right author surname, progress bar & foil line */}
        <div className="flex h-full shrink-0 items-center gap-2">
          {book.status === "reading" && !book.isPersonalJournal && (
            <div
              className="h-[2.5px] w-8 overflow-hidden rounded-full opacity-85"
              style={{ backgroundColor: "rgba(255,255,255,0.22)" }}
            >
              <div
                className="h-full"
                style={{
                  width: `${Math.max(8, progressRatio)}%`,
                  backgroundColor: book.spineTextColor
                }}
              />
            </div>
          )}
          {authorSurname && (
            <span
              className="lbl shrink-0 opacity-75"
              style={{ fontSize: "8px", letterSpacing: "0.05em" }}
            >
              {book.isPersonalJournal ? "DIARY" : authorSurname.slice(0, 10)}
            </span>
          )}
          <span
            className="block h-3/4 w-[1px] opacity-45"
            style={{ backgroundColor: book.spineTextColor }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`cloth-texture relative flex h-full w-full flex-col items-center justify-between overflow-hidden px-1 py-3 select-none ${className}`}
      style={{
        backgroundColor: book.spineColor,
        color: book.spineTextColor,
        boxShadow:
          "inset 3px 0 6px rgba(0,0,0,0.22), inset -2px 0 4px rgba(255,255,255,0.12)"
      }}
    >
      {/* Top cloth headband / foil lines */}
      <div className="flex w-full flex-col items-center gap-[3px]">
        <span
          className="block h-[1px] w-3/4 opacity-45"
          style={{ backgroundColor: book.spineTextColor }}
        />
        {book.isPersonalJournal && (
          <span
            className="block h-[1px] w-3/4 opacity-70"
            style={{ backgroundColor: book.spineTextColor }}
          />
        )}
        {book.isFavorite && !book.isPersonalJournal && (
          <span
            className="mt-1 block h-[4px] w-[4px] rounded-full opacity-80"
            style={{ backgroundColor: book.spineTextColor }}
            title="Favorite"
          />
        )}
      </div>

      {/* Vertical editorial serif title */}
      <div
        className="flex min-h-0 flex-1 items-center justify-center overflow-hidden py-2"
        style={{
          writingMode: "vertical-rl",
          textOrientation: "mixed"
        }}
      >
        <span
          className="serif truncate text-center leading-none tracking-[-0.01em]"
          style={{
            fontSize: "clamp(11px, 1.3vw, 14.5px)",
            maxHeight: "100%"
          }}
        >
          {book.title}
        </span>
      </div>

      {/* Bottom author surname & subtle progress bar */}
      <div className="flex w-full flex-col items-center gap-1.5">
        {authorSurname && (
          <span
            className="lbl max-w-full overflow-hidden text-center opacity-75"
            style={{ fontSize: "7.5px", letterSpacing: "0.04em" }}
          >
            {book.isPersonalJournal ? "DIARY" : authorSurname.slice(0, 7)}
          </span>
        )}
        {book.status === "reading" && !book.isPersonalJournal && (
          <div
            className="h-[2px] w-3/4 overflow-hidden opacity-85"
            style={{ backgroundColor: "rgba(255,255,255,0.2)" }}
          >
            <div
              className="h-full"
              style={{
                width: `${Math.max(8, progressRatio)}%`,
                backgroundColor: book.spineTextColor
              }}
            />
          </div>
        )}
        <span
          className="block h-[1px] w-3/4 opacity-45"
          style={{ backgroundColor: book.spineTextColor }}
        />
      </div>
    </div>
  );
}

interface BookCoverProps {
  book: Book;
  compact?: boolean;
  className?: string;
}

export function BookCoverGraphic({
  book,
  compact = false,
  className = ""
}: BookCoverProps) {
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const canTryImage = Boolean(book.coverUrl && !imgFailed);

  useEffect(() => {
    setImgFailed(false);
    const el = imgRef.current;
    if (book.coverUrl && el && el.complete) {
      if (el.naturalWidth > 20 && el.naturalHeight > 20) {
        setImgLoaded(true);
      } else {
        setImgLoaded(false);
        setImgFailed(true);
      }
    } else {
      setImgLoaded(false);
    }
  }, [book.coverUrl]);

  return (
    <div
      className={`cloth-texture relative flex h-full w-full flex-col justify-between overflow-hidden select-none ${
        compact ? "p-1.5" : "p-5"
      } ${className}`}
      style={{
        backgroundColor: book.spineColor,
        color: book.spineTextColor,
        boxShadow:
          "inset 7px 0 12px rgba(0,0,0,0.22), inset 0 0 0 1px rgba(255,255,255,0.08)"
      }}
    >
      {/* Bespoke clothbound editorial artwork ALWAYS underneath so covers never look blank */}
      <div
        className={`pointer-events-none absolute border opacity-35 ${
          compact ? "inset-1" : "inset-3"
        }`}
        style={{ borderColor: book.spineTextColor }}
      />

      {!compact && (
        <div className="relative z-10 flex items-center justify-between pt-1">
          <span className="lbl text-[8.5px] opacity-80">
            {book.isPersonalJournal || book.isBirthdayEdition
              ? "ENDPAPER"
              : book.publishedYear || "EDITION"}
          </span>
          <span className="lbl text-[8.5px] opacity-70">
            {book.isPersonalJournal
              ? "VOL. I"
              : book.isBirthdayEdition
                ? "DEC 01"
                : book.format.toUpperCase()}
          </span>
        </div>
      )}

      <div
        className={`relative z-10 my-auto flex min-w-0 flex-col items-start ${
          compact ? "gap-0.5 px-0.5" : "gap-2.5 px-1"
        }`}
      >
        <h3
          title={book.title}
          className={`serif w-full text-left font-normal tracking-[-0.02em] [overflow-wrap:anywhere] ${
            compact
              ? "line-clamp-3 text-[9.5px] leading-[1.12]"
              : "line-clamp-4 leading-[1.06]"
          }`}
          style={compact ? undefined : { fontSize: "clamp(18px, 2.2vw, 27px)" }}
        >
          {book.title}
        </h3>
        {!compact && book.subtitle && (
          <p
            title={book.subtitle}
            className="lbl line-clamp-2 w-full text-[8.5px] leading-snug whitespace-normal [overflow-wrap:anywhere] opacity-75"
          >
            {book.subtitle}
          </p>
        )}
      </div>

      {!compact && (
        <div className="relative z-10 flex flex-col gap-2 pb-1">
          <span
            className="block h-[1px] w-10 opacity-50"
            style={{ backgroundColor: book.spineTextColor }}
          />
          <span className="lbl truncate text-[9px] opacity-85">
            {book.authors.join(", ")}
          </span>
        </div>
      )}

      {/* Verified cover photo smoothly fades in ONLY when image loads with valid dimensions (>20px) */}
      {canTryImage && (
        <img
          ref={imgRef}
          src={book.coverUrl}
          alt={`Cover of ${book.title}`}
          loading="eager"
          decoding="async"
          onLoad={(e) => {
            if (
              e.currentTarget.naturalWidth > 20 &&
              e.currentTarget.naturalHeight > 20
            ) {
              setImgLoaded(true);
            } else {
              setImgFailed(true);
            }
          }}
          onError={() => setImgFailed(true)}
          style={
            book.isBirthdayEdition && book.birthdayStoryMeta
              ? {
                  objectPosition: `${book.birthdayStoryMeta.photoFocusX}% ${book.birthdayStoryMeta.photoFocusY}%`,
                  transform: `scale(${book.birthdayStoryMeta.photoZoom})`
                }
              : undefined
          }
          className={`absolute inset-0 z-20 h-full w-full object-cover transition-opacity duration-300 ${
            imgLoaded ? "opacity-100" : "opacity-0"
          }`}
        />
      )}

      {/* Subtle DEC 01 archival ribbon pill on Mila's Birthday Edition cover */}
      {!compact && book.isBirthdayEdition && (
        <span className="lbl pointer-events-none absolute top-2.5 right-2.5 z-30 rounded-full bg-[var(--sheet)]/90 px-2 py-0.5 text-[8.5px] font-semibold tracking-wider text-[var(--terracotta,#B85D3B)] shadow-xs ring-1 ring-black/10">
          DEC 01
        </span>
      )}

      {/* Subtle book-hinge crease on left edge */}
      <div
        className="pointer-events-none absolute inset-y-0 left-0 z-30 w-[9px]"
        style={{
          background:
            "linear-gradient(90deg, rgba(0,0,0,0.28) 0%, rgba(255,255,255,0.12) 38%, rgba(0,0,0,0.08) 68%, transparent 100%)"
        }}
      />
    </div>
  );
}
