"use client";

import { useEffect, useState } from "react";
import { SignOut, UserCircle, X } from "@phosphor-icons/react";
import type { AuthenticatedUser } from "@/lib/auth";

interface AccountModalProps {
  open: boolean;
  onClose: () => void;
  user: AuthenticatedUser;
  onPasswordSet?: () => void;
}

export function AccountModal({
  open,
  onClose,
  user,
  onPasswordSet
}: AccountModalProps) {
  const [signingOut, setSigningOut] = useState<"current" | "all" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [hasPassword, setHasPassword] = useState(user.hasPassword);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  useEffect(() => {
    setHasPassword(user.hasPassword);
  }, [user.hasPassword]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);

    if (hasPassword && !currentPassword) {
      setPwError("Please enter your current password.");
      return;
    }
    if (newPassword.length < 8) {
      setPwError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError("New passwords do not match.");
      return;
    }

    setSavingPassword(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: hasPassword ? currentPassword : undefined,
          newPassword
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setPwError(data.error || "Failed to update password.");
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setHasPassword(true);
      onPasswordSet?.();
      setPwSuccess(
        data.message ||
          (hasPassword
            ? "Password updated."
            : "Password set. You can now sign in with your email or username and password.")
      );
    } catch {
      setPwError("Network error while updating password.");
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSignOut = async (allDevices: boolean) => {
    setError(null);
    setSigningOut(allDevices ? "all" : "current");
    try {
      const url = allDevices ? "/api/auth?all=true" : "/api/auth";
      const res = await fetch(url, { method: "DELETE" });
      if (!res.ok) {
        setError("Failed to sign out. Please try again.");
        return;
      }
      window.location.reload();
    } catch {
      setError("Network error while signing out.");
    } finally {
      setSigningOut(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink)]/35 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="stationery-card max-h-[90dvh] w-full max-w-md overflow-y-auto p-5 sm:p-6">
        <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-3">
          <div className="flex items-center gap-2.5">
            <UserCircle size={22} className="text-[var(--cobalt)]" />
            <h2
              id="account-modal-title"
              className="serif text-xl font-normal text-[var(--ink)]"
            >
              Account
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account modal"
            className="box-btn h-8 w-8 px-0"
          >
            <X size={15} />
          </button>
        </div>

        <dl className="mt-4 space-y-3 text-sm">
          <div className="flex items-baseline justify-between gap-4 border-b border-[var(--hairline)] pb-2.5">
            <dt className="lbl text-[var(--muted)]">Display Name</dt>
            <dd className="font-medium text-[var(--ink)]">
              {user.displayName || user.username || "Reader"}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 border-b border-[var(--hairline)] pb-2.5">
            <dt className="lbl text-[var(--muted)]">Username</dt>
            <dd className="mono text-xs text-[var(--ink)]">
              {user.username ? `@${user.username}` : "Not set"}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 border-b border-[var(--hairline)] pb-2.5">
            <dt className="lbl text-[var(--muted)]">Email</dt>
            <dd className="truncate text-xs text-[var(--ink)]">{user.email}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 border-b border-[var(--hairline)] pb-2.5">
            <dt className="lbl text-[var(--muted)]">Sign-In Method</dt>
            <dd className="mono rounded-full bg-[var(--surface)] px-2.5 py-0.5 text-[11px] text-[var(--ink)]">
              {user.googleConnected
                ? hasPassword
                  ? "Google + Password"
                  : "Google"
                : "Password"}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 pb-1">
            <dt className="lbl text-[var(--muted)]">Google Sign-In</dt>
            <dd
              className={
                user.googleConnected
                  ? "mono rounded-full bg-[var(--cobalt)]/10 px-2.5 py-0.5 text-[11px] text-[var(--cobalt)]"
                  : "mono rounded-full bg-[var(--surface)] px-2.5 py-0.5 text-[11px] text-[var(--muted)]"
              }
            >
              {user.googleConnected ? "Connected" : "Not connected"}
            </dd>
          </div>
        </dl>

        <form
          onSubmit={handlePasswordSubmit}
          className="mt-5 space-y-3 border-t border-[var(--hairline)] pt-4"
        >
          <h3 className="lbl text-[var(--cobalt)]">
            {hasPassword ? "Change Password" : "Set Password"}
          </h3>
          {!hasPassword && (
            <p className="text-xs text-[var(--muted)]">
              Add a password so you can also sign in with your email or username.
            </p>
          )}

          {hasPassword && (
            <div>
              <label
                htmlFor="account-current-password"
                className="lbl block text-[var(--muted)]"
              >
                Current password
              </label>
              <input
                id="account-current-password"
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                className="stationery-input mt-1 h-9 w-full px-3 text-sm"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="account-new-password"
              className="lbl block text-[var(--muted)]"
            >
              {hasPassword ? "New password" : "Password"}
            </label>
            <input
              id="account-new-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="stationery-input mt-1 h-9 w-full px-3 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="account-confirm-password"
              className="lbl block text-[var(--muted)]"
            >
              Confirm password
            </label>
            <input
              id="account-confirm-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              className="stationery-input mt-1 h-9 w-full px-3 text-sm"
            />
          </div>

          {pwError && (
            <p
              role="alert"
              className="rounded-md border border-[var(--danger)]/30 bg-[var(--danger)]/5 px-3 py-2 text-xs text-[var(--danger)]"
            >
              {pwError}
            </p>
          )}

          {pwSuccess && (
            <p
              role="status"
              className="rounded-md border border-[var(--rule)] bg-[#FAF8F3] px-3 py-2 text-xs text-[var(--ink)]"
            >
              {pwSuccess}
            </p>
          )}

          <button
            type="submit"
            disabled={savingPassword}
            className="lbl box-btn h-9 w-full disabled:opacity-60"
          >
            {savingPassword
              ? "Saving..."
              : hasPassword
                ? "Update Password"
                : "Set Password"}
          </button>
        </form>

        {error && (
          <p role="alert" className="mt-3 text-xs text-[var(--danger)]">
            {error}
          </p>
        )}

        <div className="mt-6 flex flex-col gap-2.5 border-t border-[var(--hairline)] pt-4">
          <button
            type="button"
            disabled={signingOut !== null}
            onClick={() => void handleSignOut(false)}
            className="lbl box-btn box-btn-solid h-10 w-full"
          >
            <SignOut size={15} />
            {signingOut === "current" ? "Signing out..." : "Sign Out"}
          </button>
          <button
            type="button"
            disabled={signingOut !== null}
            onClick={() => void handleSignOut(true)}
            className="lbl box-btn h-10 w-full text-[var(--danger)]"
          >
            {signingOut === "all"
              ? "Signing out all devices..."
              : "Sign Out All Devices"}
          </button>
        </div>
      </div>
    </div>
  );
}
