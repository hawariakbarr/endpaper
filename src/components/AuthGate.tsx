"use client";

import { useEffect, useState } from "react";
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

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("authError");
    if (authError) {
      setError(authError);
      params.delete("authError");
      const nextQuery = params.toString();
      const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", nextUrl);
    }
  }, []);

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
        </form>

        {googleEnabled && (
          <div className="mt-4">
            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-[var(--hairline)]" />
              <span className="lbl mx-3 shrink-0 text-[10px] text-[var(--muted)]">
                or
              </span>
              <div className="flex-grow border-t border-[var(--hairline)]" />
            </div>
            <a
              href="/api/auth/google"
              className="lbl box-btn mt-2.5 flex h-10 w-full items-center justify-center gap-2.5 sm:h-11"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-4 w-4 shrink-0"
              >
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              Continue with Google
            </a>
          </div>
        )}
      </div>
    </main>
  );
}
