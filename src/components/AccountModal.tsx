"use client";

import { useEffect, useState } from "react";
import { SignOut, UserCircle, X } from "@phosphor-icons/react";
import type { AuthenticatedUser } from "@/lib/auth";

interface AccountModalProps {
  open: boolean;
  onClose: () => void;
  user: AuthenticatedUser;
}

export function AccountModal({ open, onClose, user }: AccountModalProps) {
  const [signingOut, setSigningOut] = useState<"current" | "all" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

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
                ? user.hasPassword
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
