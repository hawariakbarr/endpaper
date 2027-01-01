"use client";

import { useEffect, useState } from "react";
import { Desktop, SignOut, Trash, UserCircle, X } from "@phosphor-icons/react";
import type { ActiveSessionSummary, AuthenticatedUser } from "@/lib/auth";

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "recently";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatShortDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric"
  });
}

interface AccountModalProps {
  open: boolean;
  onClose: () => void;
  user: AuthenticatedUser;
  onPasswordSet?: () => void;
  onProfileUpdated?: (user: AuthenticatedUser) => void;
}

export function AccountModal({
  open,
  onClose,
  user,
  onPasswordSet,
  onProfileUpdated
}: AccountModalProps) {
  const [signingOut, setSigningOut] = useState<"current" | "all" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [editingProfile, setEditingProfile] = useState(false);
  const [displayNameInput, setDisplayNameInput] = useState(user.displayName ?? "");
  const [usernameInput, setUsernameInput] = useState(user.username ?? "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);

  const [hasPassword, setHasPassword] = useState(user.hasPassword);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  const [sessions, setSessions] = useState<ActiveSessionSummary[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  useEffect(() => {
    setHasPassword(user.hasPassword);
  }, [user.hasPassword]);

  useEffect(() => {
    if (!editingProfile) {
      setDisplayNameInput(user.displayName ?? "");
      setUsernameInput(user.username ?? "");
    }
  }, [user.displayName, user.username, editingProfile]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingSessions(true);
    setSessionsError(null);
    fetch("/api/auth/sessions", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load sessions");
        return (await res.json()) as { sessions?: ActiveSessionSummary[] };
      })
      .then((data) => {
        if (!cancelled) {
          setSessions(Array.isArray(data.sessions) ? data.sessions : []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSessionsError("Could not load active sessions.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSessions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleRevokeSession = async (sessionId: string) => {
    setRevokingSessionId(sessionId);
    setSessionsError(null);
    try {
      const res = await fetch(
        `/api/auth/sessions?id=${encodeURIComponent(sessionId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setSessionsError(data.error || "Could not revoke session.");
        return;
      }
      const data = (await res.json()) as { revokedCurrent?: boolean };
      if (data.revokedCurrent) {
        window.location.assign("/");
        return;
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    } catch {
      setSessionsError("Network error while revoking session.");
    } finally {
      setRevokingSessionId(null);
    }
  };

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileSuccess(null);

    const trimmedUsername = usernameInput.trim();
    if (
      trimmedUsername &&
      (trimmedUsername.length < 3 || !/^[a-zA-Z0-9_.-]+$/.test(trimmedUsername))
    ) {
      setProfileError(
        "Username must be at least 3 characters (letters, numbers, dots, underscores, or hyphens)."
      );
      return;
    }

    setSavingProfile(true);
    try {
      const res = await fetch("/api/auth", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: displayNameInput.trim(),
          username: trimmedUsername
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setProfileError(data.error || "Failed to update profile.");
        return;
      }
      if (data.user) {
        onProfileUpdated?.(data.user as AuthenticatedUser);
      }
      setEditingProfile(false);
      setProfileSuccess("Profile updated.");
    } catch {
      setProfileError("Network error while updating profile.");
    } finally {
      setSavingProfile(false);
    }
  };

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
      className="motion-backdrop fixed inset-0 z-50 flex items-center justify-center bg-[var(--ink)]/35 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="stationery-card motion-modal max-h-[90dvh] w-full max-w-md overflow-y-auto p-5 sm:p-6">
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

        {editingProfile ? (
          <form onSubmit={handleProfileSubmit} className="mt-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="lbl text-[var(--cobalt)]">Edit Profile</h3>
              <button
                type="button"
                onClick={() => {
                  setEditingProfile(false);
                  setProfileError(null);
                  setDisplayNameInput(user.displayName ?? "");
                  setUsernameInput(user.username ?? "");
                }}
                className="lbl text-[11px] text-[var(--muted)] hover:text-[var(--ink)]"
              >
                Cancel
              </button>
            </div>
            <div>
              <label
                htmlFor="account-display-name"
                className="lbl block text-[var(--muted)]"
              >
                Display Name
              </label>
              <input
                id="account-display-name"
                type="text"
                maxLength={80}
                value={displayNameInput}
                onChange={(e) => setDisplayNameInput(e.target.value)}
                placeholder="Your name"
                className="stationery-input mt-1 h-10 w-full px-3 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="account-username"
                className="lbl block text-[var(--muted)]"
              >
                Username (optional)
              </label>
              <input
                id="account-username"
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                maxLength={32}
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                placeholder="e.g. alex_reads"
                className="stationery-input mt-1 h-10 w-full px-3 text-sm"
              />
            </div>
            <div>
              <span className="lbl block text-[var(--muted)]">Email (read-only)</span>
              <p
                title={user.email}
                className="mt-1 truncate text-xs text-[var(--muted)]"
              >
                {user.email}
              </p>
            </div>
            {profileError && (
              <p role="alert" className="text-xs text-[var(--danger)]">
                {profileError}
              </p>
            )}
            <button
              type="submit"
              disabled={savingProfile}
              className="lbl box-btn box-btn-solid h-10 w-full"
            >
              {savingProfile ? "Saving..." : "Save Profile"}
            </button>
          </form>
        ) : (
          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="lbl text-[var(--cobalt)]">Profile</h3>
              <button
                type="button"
                onClick={() => {
                  setProfileSuccess(null);
                  setProfileError(null);
                  setEditingProfile(true);
                }}
                className="lbl box-btn h-7 px-2.5 text-[11px]"
              >
                Edit
              </button>
            </div>
            {profileSuccess && (
              <p
                role="status"
                className="mb-2 rounded-lg bg-[var(--surface)] px-3 py-2 text-xs text-[var(--cobalt)]"
              >
                {profileSuccess}
              </p>
            )}
            <dl className="space-y-3 text-sm">
              <div className="flex items-baseline justify-between gap-4 border-b border-[var(--hairline)] pb-2.5">
                <dt className="lbl shrink-0 text-[var(--muted)]">Display Name</dt>
                <dd
                  title={user.displayName || user.username || "Reader"}
                  className="min-w-0 truncate text-right font-medium text-[var(--ink)]"
                >
                  {user.displayName || user.username || "Reader"}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 border-b border-[var(--hairline)] pb-2.5">
                <dt className="lbl shrink-0 text-[var(--muted)]">Username</dt>
                <dd
                  title={user.username ? `@${user.username}` : "Not set"}
                  className="mono min-w-0 truncate text-right text-xs text-[var(--ink)]"
                >
                  {user.username ? `@${user.username}` : "Not set"}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 border-b border-[var(--hairline)] pb-2.5">
                <dt className="lbl shrink-0 text-[var(--muted)]">Email</dt>
                <dd
                  title={user.email}
                  className="min-w-0 truncate text-right text-xs text-[var(--ink)]"
                >
                  {user.email}
                </dd>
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
          </div>
        )}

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

        <div
          className="mt-5 space-y-2.5 border-t border-[var(--hairline)] pt-4"
          data-testid="active-sessions-section"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="lbl text-[var(--cobalt)]">Active Sessions</h3>
            <span className="mono text-[11px] text-[var(--muted)]">
              {loadingSessions
                ? "Loading..."
                : `${sessions.length} ${sessions.length === 1 ? "device" : "devices"}`}
            </span>
          </div>

          {sessionsError && (
            <p role="alert" className="text-xs text-[var(--danger)]">
              {sessionsError}
            </p>
          )}

          <div className="min-h-[58px]">
            {loadingSessions && sessions.length === 0 ? (
              <div
                aria-hidden="true"
                className="flex h-[58px] items-center justify-between gap-2 rounded-lg border border-[var(--hairline)] bg-[var(--paper)] px-2.5 py-2"
              >
                <div className="space-y-1.5">
                  <div className="h-3 w-32 rounded bg-[var(--surface)]" />
                  <div className="h-2.5 w-44 rounded bg-[var(--surface)]" />
                </div>
              </div>
            ) : sessions.length > 0 ? (
              <ul className="max-h-40 space-y-1.5 overflow-y-auto pr-0.5">
                {sessions.map((s) => (
                  <li
                    key={s.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--hairline)] bg-[var(--paper)] px-2.5 py-2"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <Desktop
                        size={15}
                        className="mt-0.5 shrink-0 text-[var(--muted)]"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-[var(--ink)]">
                            {s.deviceLabel}
                          </span>
                          {s.isCurrent && (
                            <span className="lbl rounded-full bg-[var(--cobalt)]/10 px-1.5 py-0.5 text-[9px] text-[var(--cobalt)]">
                              This device
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                          Active {formatRelativeTime(s.lastSeenAt)} ·{" "}
                          {s.rememberMe ? "30d sliding" : "24h"} · exp{" "}
                          {formatShortDate(s.expiresAt)}
                        </p>
                      </div>
                    </div>
                    {!s.isCurrent && (
                      <button
                        type="button"
                        disabled={revokingSessionId === s.id}
                        onClick={() => void handleRevokeSession(s.id)}
                        aria-label={`Revoke session ${s.deviceLabel}`}
                        className="lbl box-btn h-7 min-w-[74px] shrink-0 px-2 text-[10px] text-[var(--danger)]"
                      >
                        <Trash size={12} />
                        {revokingSessionId === s.id ? "..." : "Revoke"}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2.5 border-t border-[var(--hairline)] pt-4">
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
