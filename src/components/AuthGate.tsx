"use client";

import { useEffect, useState } from "react";
import { BrandMarkIcon } from "@/components/BrandMarkIcon";
import { BIRTHDAY_CONFIG } from "@/config/birthday";

interface AuthGateProps {
  googleEnabled?: boolean;
}

type AuthMode = "signin" | "signup" | "check-inbox" | "resend" | "forgot" | "reset";

const RESEND_COOLDOWN_SECONDS = 30;

function mapAuthErrorMessage(codeOrMessage: string): string {
  switch (codeOrMessage) {
    case "verification_invalid":
      return "That verification link is invalid or has expired. Request a new verification link below.";
    case "oauth_cancelled":
      return "Google sign-in was cancelled. You can try again or sign in with your password.";
    case "oauth_failed":
      return "We could not complete Google sign-in. Please try again.";
    default:
      return codeOrMessage;
  }
}

export function AuthGate({ googleEnabled = false }: AuthGateProps) {
  const [mode, setMode] = useState<AuthMode>("signin");

  // Sign In state
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);

  // Sign Up state
  const [signupEmail, setSignupEmail] = useState("");
  const [signupDisplayName, setSignupDisplayName] = useState("");
  const [signupUsername, setSignupUsername] = useState("");
  const [signupPassword, setSignupPassword] = useState("");

  // Verification / Resend state
  const [pendingEmail, setPendingEmail] = useState("");
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [resendEmailInput, setResendEmailInput] = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  // Forgot / Reset Password state
  const [forgotEmail, setForgotEmail] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirmPassword, setResetConfirmPassword] = useState("");
  const [resetInvalidOrExpired, setResetInvalidOrExpired] = useState(false);

  // Feedback banners
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showRecoveryResendLink, setShowRecoveryResendLink] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("authError");
    const verified = params.get("verified");
    const resetTokenParam = params.get("resetToken");
    const sessionParam = params.get("session");

    let changed = false;
    if (resetTokenParam) {
      setResetToken(resetTokenParam);
      setMode("reset");
      setError(null);
      setNotice(null);
      setResetInvalidOrExpired(false);
      params.delete("resetToken");
      changed = true;
    } else if (authError) {
      setError(mapAuthErrorMessage(authError));
      if (authError === "verification_invalid") {
        setShowRecoveryResendLink(true);
      }
      params.delete("authError");
      changed = true;
    } else if (verified === "1") {
      setNotice("Your email is verified. Sign in below to open your library.");
      params.delete("verified");
      changed = true;
    } else if (sessionParam === "expired") {
      setNotice("Your session expired. Sign in again to continue reading.");
      params.delete("session");
      changed = true;
    }

    if (changed) {
      const nextQuery = params.toString();
      const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", nextUrl);
    }
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setNotice(null);
    setUnverifiedEmail(null);
    setShowRecoveryResendLink(false);
    setResetInvalidOrExpired(false);
  };

  const triggerResend = async (targetEmail: string) => {
    const cleanEmail = targetEmail.trim();
    if (!cleanEmail || resending || resendCooldown > 0) return;
    setResending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not resend verification email.");
        return;
      }
      setNotice(
        data.message ||
          "If an unverified account exists for that email, a verification link has been sent."
      );
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
    } catch {
      setError("Network error while resending verification email.");
    } finally {
      setResending(false);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) return;
    setError(null);
    setNotice(null);
    setUnverifiedEmail(null);
    setShowRecoveryResendLink(false);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
          rememberMe
        })
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 403 && data.code === "EMAIL_NOT_VERIFIED") {
          setError("Please verify your email address before signing in.");
          setUnverifiedEmail(
            typeof data.email === "string" ? data.email : identifier.trim()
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

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!signupEmail.trim()) {
      setError("Please enter your email address.");
      return;
    }
    if (signupPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: signupEmail.trim(),
          displayName: signupDisplayName.trim() || undefined,
          username: signupUsername.trim() || undefined,
          password: signupPassword
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not create your account.");
        return;
      }
      setPendingEmail(data.email || signupEmail.trim().toLowerCase());
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setMode("check-inbox");
    } catch {
      setError("Network error while creating your account.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoveryResend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resendEmailInput.trim()) {
      setError("Please enter your email address.");
      return;
    }
    await triggerResend(resendEmailInput);
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = forgotEmail.trim();
    if (!cleanEmail) {
      setError("Please enter your email address.");
      return;
    }
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not process password reset request.");
        return;
      }
      setNotice(
        data.message ||
          "If an account exists for that email, a password reset link has been sent."
      );
    } catch {
      setError("Network error while requesting password reset.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setResetInvalidOrExpired(false);

    if (resetPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (resetPassword !== resetConfirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: resetToken,
          password: resetPassword
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "This password reset link is invalid or has expired.");
        setResetInvalidOrExpired(true);
        return;
      }
      setResetPassword("");
      setResetConfirmPassword("");
      setResetToken("");
      setMode("signin");
      setNotice(
        data.message ||
          "Your password has been reset. You can now sign in with your new password."
      );
    } catch {
      setError("Network error while resetting password.");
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
            PERSONAL LIBRARY
          </span>
          <h1 className="serif mt-1.5 text-3xl font-normal tracking-[-0.025em] sm:mt-2 sm:text-4xl">
            {BIRTHDAY_CONFIG.libraryTitle}
          </h1>
          <p className="serif mt-2 text-sm text-[var(--muted)] sm:mt-3 sm:text-base">
            Private bookshelf, built-in ebook reader, and personal journal.
          </p>
        </div>

        {(mode === "signin" || mode === "signup") && (
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="mt-5 grid grid-cols-2 gap-1 rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-1 sm:mt-7"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signin"}
              onClick={() => switchMode("signin")}
              className={`lbl rounded-md px-3 py-2 text-center transition-colors ${
                mode === "signin"
                  ? "bg-[var(--ink)] text-[var(--paper)]"
                  : "text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signup"}
              onClick={() => switchMode("signup")}
              className={`lbl rounded-md px-3 py-2 text-center transition-colors ${
                mode === "signup"
                  ? "bg-[var(--ink)] text-[var(--paper)]"
                  : "text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              Create Account
            </button>
          </div>
        )}

        {mode === "signin" && (
          <form onSubmit={handleSignIn} className="mt-5 space-y-3.5 sm:mt-6 sm:space-y-4">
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
                autoCapitalize="none"
                autoCorrect="off"
                enterKeyHint="next"
                autoFocus
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="name@example.com or username"
                className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="auth-password"
                  className="lbl block text-[var(--muted)]"
                >
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (identifier.includes("@")) {
                      setForgotEmail(identifier.trim());
                    }
                    switchMode("forgot");
                  }}
                  className="lbl text-[11px] text-[var(--muted)] underline underline-offset-2 hover:text-[var(--ink)]"
                >
                  Forgot password?
                </button>
              </div>
              <input
                id="auth-password"
                name="password"
                type="password"
                autoComplete="current-password"
                enterKeyHint="go"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password..."
                className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
              />
            </div>

            <label
              htmlFor="auth-remember-me"
              className="flex cursor-pointer items-center justify-between gap-2 text-xs text-[var(--muted)]"
            >
              <span className="inline-flex items-center gap-2">
                <input
                  id="auth-remember-me"
                  name="rememberMe"
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[var(--rule)] accent-[var(--cobalt)]"
                />
                <span className="text-[var(--ink)]">Keep me signed in</span>
              </span>
              <span className="text-[11px] text-[var(--muted)]">
                {rememberMe ? "30 days (auto-renews)" : "24h shared session"}
              </span>
            </label>

            {notice && (
              <p
                role="status"
                className="rounded-md border border-[var(--rule)] bg-[#FAF8F3] px-3 py-2 text-xs text-[var(--ink)]"
              >
                {notice}
              </p>
            )}

            {error && (
              <div
                role="alert"
                className="space-y-2 rounded-md border border-[var(--danger)]/30 bg-[var(--danger)]/5 px-3 py-2 text-xs text-[var(--danger)]"
              >
                <p>{error}</p>
                {unverifiedEmail && unverifiedEmail.includes("@") && (
                  <button
                    type="button"
                    disabled={resending || resendCooldown > 0}
                    onClick={() => triggerResend(unverifiedEmail)}
                    className="lbl inline-block underline underline-offset-2 disabled:opacity-60"
                  >
                    {resending
                      ? "Sending..."
                      : resendCooldown > 0
                        ? `Resend available in ${resendCooldown}s`
                        : "Resend verification email"}
                  </button>
                )}
                {unverifiedEmail && !unverifiedEmail.includes("@") && (
                  <button
                    type="button"
                    onClick={() => {
                      setResendEmailInput("");
                      switchMode("resend");
                    }}
                    className="lbl inline-block underline underline-offset-2"
                  >
                    Resend verification email
                  </button>
                )}
                {showRecoveryResendLink && (
                  <button
                    type="button"
                    onClick={() => switchMode("resend")}
                    className="lbl inline-block underline underline-offset-2"
                  >
                    Request a new verification link
                  </button>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="lbl box-btn box-btn-solid h-10 w-full sm:h-11"
            >
              {submitting ? "Signing in..." : "Sign In"}
            </button>
          </form>
        )}

        {mode === "signup" && (
          <form onSubmit={handleSignUp} className="mt-5 space-y-3.5 sm:mt-6 sm:space-y-4">
            <div>
              <label
                htmlFor="signup-email"
                className="lbl block text-[var(--muted)]"
              >
                Email
              </label>
              <input
                id="signup-email"
                name="email"
                type="email"
                autoComplete="email"
                autoFocus
                required
                value={signupEmail}
                onChange={(e) => setSignupEmail(e.target.value)}
                placeholder="name@example.com"
                className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="signup-display-name"
                  className="lbl block text-[var(--muted)]"
                >
                  Display name (optional)
                </label>
                <input
                  id="signup-display-name"
                  name="displayName"
                  type="text"
                  autoComplete="name"
                  maxLength={80}
                  value={signupDisplayName}
                  onChange={(e) => setSignupDisplayName(e.target.value)}
                  placeholder="Alex"
                  className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
                />
              </div>
              <div>
                <label
                  htmlFor="signup-username"
                  className="lbl block text-[var(--muted)]"
                >
                  Username (optional)
                </label>
                <input
                  id="signup-username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  maxLength={32}
                  value={signupUsername}
                  onChange={(e) => setSignupUsername(e.target.value)}
                  placeholder="alex"
                  className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="signup-password"
                className="lbl block text-[var(--muted)]"
              >
                Password
              </label>
              <input
                id="signup-password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={signupPassword}
                onChange={(e) => setSignupPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
              />
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-md border border-[var(--danger)]/30 bg-[var(--danger)]/5 px-3 py-2 text-xs text-[var(--danger)]"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="lbl box-btn box-btn-solid h-10 w-full sm:h-11"
            >
              {submitting ? "Creating account..." : "Create Account"}
            </button>
          </form>
        )}

        {googleEnabled && (mode === "signin" || mode === "signup") && (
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

        {mode === "check-inbox" && (
          <div className="mt-6 space-y-4 text-center">
            <div className="rounded-lg border border-[var(--rule)] bg-[#FAF8F3] p-4 text-left">
              <p className="lbl text-[var(--cobalt)]">Check your inbox</p>
              <p className="serif mt-2 text-sm text-[var(--ink)]">
                We sent a verification link to{" "}
                <span className="font-medium [overflow-wrap:anywhere]">{pendingEmail}</span>.
              </p>
              <p className="mt-1.5 text-xs text-[var(--muted)]">
                Click the link in that email within 24 hours to verify your
                address and open your personal bookshelf.
              </p>
            </div>

            {notice && (
              <p
                role="status"
                className="rounded-md border border-[var(--rule)] bg-[#FAF8F3] px-3 py-2 text-xs text-[var(--ink)]"
              >
                {notice}
              </p>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-md border border-[var(--danger)]/30 bg-[var(--danger)]/5 px-3 py-2 text-xs text-[var(--danger)]"
              >
                {error}
              </p>
            )}

            <button
              type="button"
              disabled={resending || resendCooldown > 0}
              onClick={() => triggerResend(pendingEmail)}
              className="lbl box-btn w-full py-2.5 disabled:opacity-60"
            >
              {resending
                ? "Sending..."
                : resendCooldown > 0
                  ? `Resend verification email (${resendCooldown}s)`
                  : "Resend verification email"}
            </button>

            <button
              type="button"
              onClick={() => switchMode("signin")}
              className="lbl block w-full pt-1 text-center text-xs text-[var(--muted)] underline underline-offset-2 hover:text-[var(--ink)]"
            >
              Back to Sign In
            </button>
          </div>
        )}

        {mode === "resend" && (
          <form onSubmit={handleRecoveryResend} className="mt-6 space-y-4">
            <div>
              <p className="lbl text-[var(--cobalt)]">Verify your email</p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Enter your email address and we will send you a fresh
                verification link.
              </p>
            </div>

            <div>
              <label
                htmlFor="resend-email"
                className="lbl block text-[var(--muted)]"
              >
                Email
              </label>
              <input
                id="resend-email"
                name="email"
                type="email"
                autoComplete="email"
                autoFocus
                required
                value={resendEmailInput}
                onChange={(e) => setResendEmailInput(e.target.value)}
                placeholder="name@example.com"
                className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
              />
            </div>

            {notice && (
              <p
                role="status"
                className="rounded-md border border-[var(--rule)] bg-[#FAF8F3] px-3 py-2 text-xs text-[var(--ink)]"
              >
                {notice}
              </p>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-md border border-[var(--danger)]/30 bg-[var(--danger)]/5 px-3 py-2 text-xs text-[var(--danger)]"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={resending || resendCooldown > 0}
              className="lbl box-btn box-btn-solid h-10 w-full disabled:opacity-60 sm:h-11"
            >
              {resending
                ? "Sending..."
                : resendCooldown > 0
                  ? `Resend available in ${resendCooldown}s`
                  : "Send verification link"}
            </button>

            <button
              type="button"
              onClick={() => switchMode("signin")}
              className="lbl block w-full pt-1 text-center text-xs text-[var(--muted)] underline underline-offset-2 hover:text-[var(--ink)]"
            >
              Back to Sign In
            </button>
          </form>
        )}

        {mode === "forgot" && (
          <form onSubmit={handleForgotPassword} className="mt-6 space-y-4">
            <div>
              <p className="lbl text-[var(--cobalt)]">Forgot password</p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Enter your email address and we will send you a single-use link
                to reset your password.
              </p>
            </div>

            <div>
              <label
                htmlFor="forgot-email"
                className="lbl block text-[var(--muted)]"
              >
                Email
              </label>
              <input
                id="forgot-email"
                name="email"
                type="email"
                autoComplete="email"
                autoFocus
                required
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="name@example.com"
                className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
              />
            </div>

            {notice && (
              <p
                role="status"
                className="rounded-md border border-[var(--rule)] bg-[#FAF8F3] px-3 py-2 text-xs text-[var(--ink)]"
              >
                {notice}
              </p>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-md border border-[var(--danger)]/30 bg-[var(--danger)]/5 px-3 py-2 text-xs text-[var(--danger)]"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="lbl box-btn box-btn-solid h-10 w-full disabled:opacity-60 sm:h-11"
            >
              {submitting ? "Sending..." : "Send reset link"}
            </button>

            <button
              type="button"
              onClick={() => switchMode("signin")}
              className="lbl block w-full pt-1 text-center text-xs text-[var(--muted)] underline underline-offset-2 hover:text-[var(--ink)]"
            >
              Back to Sign In
            </button>
          </form>
        )}

        {mode === "reset" && (
          <form onSubmit={handleResetPassword} className="mt-6 space-y-4">
            <div>
              <p className="lbl text-[var(--cobalt)]">Reset password</p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Choose a new password (at least 8 characters). This will sign
                out every active session on all devices.
              </p>
            </div>

            <div>
              <label
                htmlFor="reset-password"
                className="lbl block text-[var(--muted)]"
              >
                New password
              </label>
              <input
                id="reset-password"
                name="password"
                type="password"
                autoComplete="new-password"
                autoFocus
                required
                minLength={8}
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
              />
            </div>

            <div>
              <label
                htmlFor="reset-confirm-password"
                className="lbl block text-[var(--muted)]"
              >
                Confirm new password
              </label>
              <input
                id="reset-confirm-password"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={resetConfirmPassword}
                onChange={(e) => setResetConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                className="stationery-input mt-1.5 h-10 w-full px-3.5 text-sm sm:h-11"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="space-y-2 rounded-md border border-[var(--danger)]/30 bg-[var(--danger)]/5 px-3 py-2 text-xs text-[var(--danger)]"
              >
                <p>{error}</p>
                {resetInvalidOrExpired && (
                  <button
                    type="button"
                    onClick={() => switchMode("forgot")}
                    className="lbl inline-block underline underline-offset-2"
                  >
                    Request a new reset link
                  </button>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="lbl box-btn box-btn-solid h-10 w-full disabled:opacity-60 sm:h-11"
            >
              {submitting ? "Resetting..." : "Reset password"}
            </button>

            <button
              type="button"
              onClick={() => switchMode("signin")}
              className="lbl block w-full pt-1 text-center text-xs text-[var(--muted)] underline underline-offset-2 hover:text-[var(--ink)]"
            >
              Back to Sign In
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
