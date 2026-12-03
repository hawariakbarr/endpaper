"use client";

import { useState } from "react";
import { BrandMarkIcon } from "@/components/BrandMarkIcon";
import { BIRTHDAY_CONFIG } from "@/config/birthday";

interface AuthGateProps {
  googleEnabled?: boolean;
}

export function AuthGate({ googleEnabled = false }: AuthGateProps) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: identifier.trim(), password })
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 403 && data.code === "EMAIL_NOT_VERIFIED") {
          setError(
            "Please verify your email address before signing in."
          );
          return;
        }
        setError(data.error || "Invalid email/username or password.");
        return;
      }
      window.location.reload();
    } catch {
      setError("Network error while signing in.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative flex min-h-[100dvh] items-center justify-center overflow-y-auto bg-[var(--paper)] px-4 py-4 sm:px-5 sm:py-6">
      <div className="grain" aria-hidden="true" />
      <div className="stationery-card relative z-10 my-auto w-full max-w-md p-5 sm:p-10">
        <div className="flex flex-col items-center text-center">
          <BrandMarkIcon className="h-12 w-12 rounded-2xl border border-[var(--rule)] bg-[#FAF8F3] shadow-xs sm:h-14 sm:w-14" />
          <span className="lbl mt-3 text-[var(--cobalt)] sm:mt-4">
            {BIRTHDAY_CONFIG.editionDate}
          </span>
          <h1 className="serif mt-1.5 text-3xl font-normal tracking-[-0.025em] sm:mt-2 sm:text-4xl">
            {BIRTHDAY_CONFIG.libraryTitle}
          </h1>
          <p className="serif mt-2 text-sm text-[var(--muted)] sm:mt-3 sm:text-base">
            Private bookshelf, built-in ebook reader, and personal journal.
            Sign in to open your library.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3.5 sm:mt-8 sm:space-y-4">
          <div>
            <label
              htmlFor="auth-identifier"
              className="lbl block text-[var(--muted)]"
            >
              Email or username
            </label>
            <input
              id="auth-identifier"
              name="identifier"
              type="text"
              autoComplete="username"
              autoFocus
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="name@example.com or username"
              className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="lbl block text-[var(--muted)]"
            >
              Password
            </label>
            <input
              id="auth-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password..."
              className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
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
            className="lbl box-btn box-btn-solid h-10 w-full sm:h-11"
          >
            {submitting ? "Signing in..." : "Sign In"}
          </button>

          {googleEnabled && (
            <p className="pt-1 text-center text-[11px] text-[var(--muted)]">
              Google Sign-In is configured.
            </p>
          )}
        </form>
      </div>
    </main>
  );
}
