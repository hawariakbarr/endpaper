"use client";

import { useEffect, useRef } from "react";
import { Sparkle, X } from "@phosphor-icons/react";
import { BIRTHDAY_CONFIG } from "@/config/birthday";

interface BirthdayLetterModalProps {
  open: boolean;
  onClose: () => void;
  onOpenStoryStudio?: () => void;
}

export function BirthdayLetterModal({
  open,
  onClose,
  onOpenStoryStudio
}: BirthdayLetterModalProps) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div
      data-modal="true"
      role="dialog"
      aria-modal="true"
      aria-labelledby="birthday-letter-heading"
      className="motion-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/25 p-4 backdrop-blur-xs sm:p-8"
    >
      <div className="stationery-card motion-modal relative flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden">
        <div className="flex-1 overflow-y-auto overscroll-contain p-5 sm:p-9">
        <div className="mb-5 flex items-start justify-between gap-3 border-b border-[var(--hairline)] pb-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="lbl text-[var(--cobalt)]">
              {BIRTHDAY_CONFIG.editionDate}
            </span>
            <h2
              id="birthday-letter-heading"
              className="serif text-2xl font-normal tracking-[-0.02em] text-[var(--ink)] sm:text-4xl"
            >
              {BIRTHDAY_CONFIG.letterGreeting}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close birthday letter"
            className="lbl box-btn shrink-0"
          >
            <X size={13} weight="bold" />
            Close
          </button>
        </div>

        <div className="serif space-y-3.5 text-[16px] leading-[1.65] text-[var(--ink)]">
          {BIRTHDAY_CONFIG.letterParagraphs.map((para, i) => (
            <p key={i}>
              {para.split(/(\*[^*]+\*)/g).map((part, idx) =>
                part.startsWith("*") && part.endsWith("*") && part.length > 2 ? (
                  <em key={idx} className="italic">
                    {part.slice(1, -1)}
                  </em>
                ) : (
                  part
                )
              )}
            </p>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-1 border-t border-[var(--hairline)] pt-4">
          <p className="serif italic text-[15px] text-[var(--muted)]">
            {BIRTHDAY_CONFIG.letterSignoff}
          </p>
          <p className="lbl text-[var(--ink)]">
            {BIRTHDAY_CONFIG.letterSender}
          </p>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <span className="lbl text-[var(--muted)]">
            {BIRTHDAY_CONFIG.libraryTitle}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenStoryStudio && (
              <button
                type="button"
                data-testid="open-birthday-story-studio-btn"
                onClick={onOpenStoryStudio}
                className="lbl box-btn h-10 px-4"
              >
                <Sparkle size={13} weight="fill" />
                Birthday Story Studio
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="lbl box-btn box-btn-solid h-10 px-5"
            >
              Enter Your Library
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
