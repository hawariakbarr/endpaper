"use client";

import { X } from "@phosphor-icons/react";
import { BIRTHDAY_CONFIG } from "@/config/birthday";

interface BirthdayLetterModalProps {
  open: boolean;
  onClose: () => void;
}

export function BirthdayLetterModal({
  open,
  onClose
}: BirthdayLetterModalProps) {
  if (!open) return null;

  return (
    <div
      data-modal="true"
      role="dialog"
      aria-modal="true"
      aria-labelledby="birthday-letter-heading"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/25 p-4 backdrop-blur-xs sm:p-8"
    >
      <div className="stationery-card relative max-h-[92vh] w-full max-w-xl overflow-y-auto p-6 sm:p-9">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close birthday letter"
          className="lbl box-btn absolute top-5 right-5"
        >
          <X size={13} weight="bold" />
          Close
        </button>

        <div className="mb-5 flex flex-col gap-1.5 border-b border-[var(--hairline)] pb-4">
          <span className="lbl text-[var(--cobalt)]">
            {BIRTHDAY_CONFIG.editionDate}
          </span>
          <h2
            id="birthday-letter-heading"
            className="serif text-3xl font-normal tracking-[-0.02em] text-[var(--ink)] sm:text-4xl"
          >
            {BIRTHDAY_CONFIG.letterGreeting}
          </h2>
        </div>

        <div className="serif space-y-3 text-[16px] leading-[1.6] text-[var(--ink)]">
          {BIRTHDAY_CONFIG.letterParagraphs.map((para, i) => (
            <p key={i}>{para}</p>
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

        <div className="mt-6 flex items-center justify-between gap-4">
          <span className="lbl text-[var(--muted)]">
            {BIRTHDAY_CONFIG.libraryTitle}
          </span>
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
  );
}
