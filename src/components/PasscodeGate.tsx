"use client";

import { useState } from "react";
import { LockKey } from "@phosphor-icons/react";
import { BIRTHDAY_CONFIG } from "@/config/birthday";

interface PasscodeGateProps {
  showDevHint: boolean;
}

export function PasscodeGate({ showDevHint }: PasscodeGateProps) {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Incorrect passcode.");
        return;
      }
      window.location.reload();
    } catch {
      setError("Network error while unlocking.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative flex min-h-[100dvh] items-center justify-center bg-[var(--paper)] px-5 py-6">
      <div className="grain" aria-hidden="true" />
      <div className="stationery-card relative z-10 w-full max-w-md p-6 sm:p-11">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--cobalt-soft)] text-[var(--cobalt)]">
            <LockKey size={20} />
          </div>
          <span className="lbl mt-4 text-[var(--cobalt)]">
            {BIRTHDAY_CONFIG.editionDate}
          </span>
          <h1 className="serif mt-2 text-4xl font-normal tracking-[-0.025em]">
            {BIRTHDAY_CONFIG.libraryTitle}
          </h1>
          <p className="serif mt-3 text-base text-[var(--muted)]">
            Private bookshelf, built-in ebook reader, and personal journal.
            Enter your passcode to unlock.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-8 space-y-4">
          <div>
            <label
              htmlFor="mila-passcode"
              className="lbl block text-[var(--muted)]"
            >
              Passcode
            </label>
            <input
              id="mila-passcode"
              type="password"
              autoFocus
              required
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter passcode..."
              className="stationery-input mt-1.5 h-11 w-full px-3.5 text-sm"
            />
          </div>

          {error && (
            <p role="alert" className="text-xs text-[var(--danger)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="lbl box-btn box-btn-solid h-11 w-full"
          >
            {submitting ? "Unlocking..." : "Open Library"}
          </button>

          {showDevHint && (
            <p className="mono pt-2 text-center text-[11px] text-[var(--muted)]">
              Local dev default passcode: <strong>mila</strong> (set{" "}
              <code>MILA_PASSCODE</code> in <code>.env.local</code> for
              production)
            </p>
          )}
        </form>
      </div>
    </main>
  );
}
