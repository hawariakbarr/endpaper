import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export const OWNER_USER_ID = "user-owner-mila";

export interface UserRecord {
  id: string;
  email: string;
  username: string | null;
  displayName: string | null;
  passwordHash: string | null;
  isOwner: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OAuthAccountRecord {
  id: string;
  provider: string;
  providerAccountId: string;
  userId: string;
  providerEmail: string | null;
  createdAt: string;
}

export interface AuthSessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
  lastSeenAt: string;
  userAgent: string | null;
  rememberMe: boolean;
}

export interface VerificationTokenRecord {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface PasswordResetTokenRecord {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

/**
 * Hashes a password with Node's scrypt and a 16-byte random salt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

/**
 * Verifies a plaintext password against a stored `scrypt$<salt>$<hash>` string
 * using constant-time comparison.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expected = Buffer.from(hexHash, "hex");
    const derived = crypto.scryptSync(password, salt, 64);
    if (expected.length !== derived.length) return false;
    return crypto.timingSafeEqual(expected, derived);
  } catch {
    return false;
  }
}

/**
 * Computes a SHA-256 hex digest for session, verification, and reset tokens.
 */
export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function getOwnerSeedConfig(): {
  email: string;
  username: string;
  password: string;
  displayName: string;
} {
  const rawEmail = process.env.OWNER_EMAIL?.trim() || "mila@endpaper.local";
  const rawUsername = process.env.OWNER_USERNAME?.trim() || "mila";
  const rawPassword =
    process.env.OWNER_PASSWORD?.trim() ||
    process.env.MILA_PASSCODE?.trim() ||
    "mila";

  return {
    email: normalizeEmail(rawEmail),
    username: normalizeUsername(rawUsername),
    password: rawPassword,
    displayName: "Mila"
  };
}

function mapUserRow(row: Record<string, unknown>): UserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    username: row.username != null ? String(row.username) : null,
    displayName: row.display_name != null ? String(row.display_name) : null,
    passwordHash: row.password_hash != null ? String(row.password_hash) : null,
    isOwner: Boolean(row.is_owner),
    emailVerifiedAt:
      row.email_verified_at != null ? String(row.email_verified_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

/**
 * Ensures the pre-verified owner account (`is_owner = 1`) exists in `users`,
 * seeding it from environment configuration if absent. Idempotent on subsequent calls.
 */
export function ensureOwnerUser(db: DatabaseSync): UserRecord {
  const existing = db
    .prepare("SELECT * FROM users WHERE is_owner = 1 LIMIT 1")
    .get() as Record<string, unknown> | undefined;
  if (existing) {
    return mapUserRow(existing);
  }

  const seed = getOwnerSeedConfig();
  const now = new Date().toISOString();
  const passwordHash = hashPassword(seed.password);

  db.prepare(
    `INSERT INTO users (
      id, email, username, display_name, password_hash, is_owner,
      email_verified_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
  ).run(
    OWNER_USER_ID,
    seed.email,
    seed.username,
    seed.displayName,
    passwordHash,
    now,
    now,
    now
  );

  const inserted = db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(OWNER_USER_ID) as Record<string, unknown>;
  return mapUserRow(inserted);
}

export function getOwnerUserId(db: DatabaseSync): string {
  return ensureOwnerUser(db).id;
}

export function createUser(
  db: DatabaseSync,
  input: {
    id?: string;
    email: string;
    username?: string | null;
    displayName?: string | null;
    passwordHash?: string | null;
    isOwner?: boolean;
    emailVerifiedAt?: string | null;
  }
): UserRecord {
  const now = new Date().toISOString();
  const id = input.id || `user-${crypto.randomBytes(8).toString("hex")}`;
  const email = normalizeEmail(input.email);
  const username = input.username?.trim()
    ? normalizeUsername(input.username)
    : null;
  const displayName = input.displayName?.trim() || null;

  db.prepare(
    `INSERT INTO users (
      id, email, username, display_name, password_hash, is_owner,
      email_verified_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    email,
    username,
    displayName,
    input.passwordHash ?? null,
    input.isOwner ? 1 : 0,
    input.emailVerifiedAt ?? null,
    now,
    now
  );

  const row = db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(id) as Record<string, unknown>;
  return mapUserRow(row);
}

export function findUserById(db: DatabaseSync, id: string): UserRecord | null {
  const row = db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapUserRow(row) : null;
}

export function findUserByEmail(
  db: DatabaseSync,
  email: string
): UserRecord | null {
  const norm = normalizeEmail(email);
  const row = db
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(norm) as Record<string, unknown> | undefined;
  return row ? mapUserRow(row) : null;
}

export function findUserByUsername(
  db: DatabaseSync,
  username: string
): UserRecord | null {
  const norm = normalizeUsername(username);
  if (!norm) return null;
  const row = db
    .prepare("SELECT * FROM users WHERE username = ?")
    .get(norm) as Record<string, unknown> | undefined;
  return row ? mapUserRow(row) : null;
}

export function findUserByIdentifier(
  db: DatabaseSync,
  identifier: string
): UserRecord | null {
  const norm = identifier.trim().toLowerCase();
  if (!norm) return null;
  const row = db
    .prepare("SELECT * FROM users WHERE email = ? OR username = ? LIMIT 1")
    .get(norm, norm) as Record<string, unknown> | undefined;
  return row ? mapUserRow(row) : null;
}

export function updateUser(
  db: DatabaseSync,
  id: string,
  patch: {
    username?: string | null;
    displayName?: string | null;
    passwordHash?: string | null;
    emailVerifiedAt?: string | null;
  }
): UserRecord | null {
  const existing = findUserById(db, id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextUsername =
    patch.username !== undefined
      ? patch.username?.trim()
        ? normalizeUsername(patch.username)
        : null
      : existing.username;
  const nextDisplayName =
    patch.displayName !== undefined
      ? patch.displayName?.trim() || null
      : existing.displayName;
  const nextPasswordHash =
    patch.passwordHash !== undefined ? patch.passwordHash : existing.passwordHash;
  const nextVerifiedAt =
    patch.emailVerifiedAt !== undefined
      ? patch.emailVerifiedAt
      : existing.emailVerifiedAt;

  db.prepare(
    `UPDATE users
     SET username = ?, display_name = ?, password_hash = ?, email_verified_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextUsername,
    nextDisplayName,
    nextPasswordHash,
    nextVerifiedAt,
    now,
    id
  );

  return findUserById(db, id);
}

export function findOAuthAccount(
  db: DatabaseSync,
  provider: string,
  providerAccountId: string
): OAuthAccountRecord | null {
  const row = db
    .prepare(
      "SELECT * FROM oauth_accounts WHERE provider = ? AND provider_account_id = ?"
    )
    .get(provider, providerAccountId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    provider: String(row.provider),
    providerAccountId: String(row.provider_account_id),
    userId: String(row.user_id),
    providerEmail:
      row.provider_email != null ? String(row.provider_email) : null,
    createdAt: String(row.created_at)
  };
}

export function hasOAuthProvider(
  db: DatabaseSync,
  userId: string,
  provider: string
): boolean {
  const row = db
    .prepare(
      "SELECT 1 AS ok FROM oauth_accounts WHERE user_id = ? AND provider = ? LIMIT 1"
    )
    .get(userId, provider) as { ok: number } | undefined;
  return Boolean(row?.ok);
}

export function linkOAuthAccount(
  db: DatabaseSync,
  input: {
    userId: string;
    provider: string;
    providerAccountId: string;
    providerEmail?: string | null;
  }
): OAuthAccountRecord {
  const existing = findOAuthAccount(db, input.provider, input.providerAccountId);
  if (existing) return existing;

  const id = `oauth-${crypto.randomBytes(8).toString("hex")}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO oauth_accounts (id, provider, provider_account_id, user_id, provider_email, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.provider,
    input.providerAccountId,
    input.userId,
    input.providerEmail ? normalizeEmail(input.providerEmail) : null,
    now
  );

  return {
    id,
    provider: input.provider,
    providerAccountId: input.providerAccountId,
    userId: input.userId,
    providerEmail: input.providerEmail
      ? normalizeEmail(input.providerEmail)
      : null,
    createdAt: now
  };
}

export function createAuthSession(
  db: DatabaseSync,
  input: {
    userId: string;
    rawToken: string;
    expiresAt: string;
    userAgent?: string | null;
    rememberMe?: boolean;
  }
): AuthSessionRecord {
  const id = `sess-${crypto.randomBytes(8).toString("hex")}`;
  const tokenHash = hashToken(input.rawToken);
  const now = new Date().toISOString();
  const rememberMe = input.rememberMe !== false;
  db.prepare(
    `INSERT INTO auth_sessions (id, token_hash, user_id, expires_at, created_at, last_seen_at, user_agent, remember_me)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    tokenHash,
    input.userId,
    input.expiresAt,
    now,
    now,
    input.userAgent ?? null,
    rememberMe ? 1 : 0
  );

  return {
    id,
    tokenHash,
    userId: input.userId,
    expiresAt: input.expiresAt,
    createdAt: now,
    lastSeenAt: now,
    userAgent: input.userAgent ?? null,
    rememberMe
  };
}

function rowToAuthSession(row: Record<string, unknown>): AuthSessionRecord {
  return {
    id: String(row.id),
    tokenHash: String(row.token_hash),
    userId: String(row.user_id),
    expiresAt: String(row.expires_at),
    createdAt: String(row.created_at),
    lastSeenAt: String(row.last_seen_at),
    userAgent: row.user_agent != null ? String(row.user_agent) : null,
    rememberMe: row.remember_me == null ? true : Number(row.remember_me) !== 0
  };
}

export function findAuthSessionByToken(
  db: DatabaseSync,
  rawToken: string
): AuthSessionRecord | null {
  const tokenHash = hashToken(rawToken);
  const now = new Date().toISOString();
  const row = db
    .prepare(
      "SELECT * FROM auth_sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1"
    )
    .get(tokenHash, now) as Record<string, unknown> | undefined;
  if (!row) return null;
  return rowToAuthSession(row);
}

export function listActiveAuthSessionsForUser(
  db: DatabaseSync,
  userId: string
): AuthSessionRecord[] {
  const now = new Date().toISOString();
  const rows = db
    .prepare(
      "SELECT * FROM auth_sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC, created_at DESC"
    )
    .all(userId, now) as Array<Record<string, unknown>>;
  return rows.map(rowToAuthSession);
}

export function touchAuthSession(
  db: DatabaseSync,
  sessionId: string,
  lastSeenAt = new Date().toISOString(),
  newExpiresAt?: string
): void {
  if (newExpiresAt) {
    db.prepare(
      "UPDATE auth_sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?"
    ).run(lastSeenAt, newExpiresAt, sessionId);
  } else {
    db.prepare("UPDATE auth_sessions SET last_seen_at = ? WHERE id = ?").run(
      lastSeenAt,
      sessionId
    );
  }
}

export function deleteAuthSessionByIdForUser(
  db: DatabaseSync,
  sessionId: string,
  userId: string
): boolean {
  const res = db
    .prepare("DELETE FROM auth_sessions WHERE id = ? AND user_id = ?")
    .run(sessionId, userId);
  return Number(res.changes) > 0;
}

export function deleteAuthSessionByToken(
  db: DatabaseSync,
  rawToken: string
): boolean {
  const tokenHash = hashToken(rawToken);
  const res = db
    .prepare("DELETE FROM auth_sessions WHERE token_hash = ?")
    .run(tokenHash);
  return Number(res.changes) > 0;
}

export function deleteAllAuthSessionsForUser(
  db: DatabaseSync,
  userId: string
): number {
  const res = db
    .prepare("DELETE FROM auth_sessions WHERE user_id = ?")
    .run(userId);
  return Number(res.changes);
}

export function createEmailVerificationToken(
  db: DatabaseSync,
  input: { userId: string; rawToken: string; expiresAt: string }
): VerificationTokenRecord {
  const id = `evt-${crypto.randomBytes(8).toString("hex")}`;
  const tokenHash = hashToken(input.rawToken);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO email_verification_tokens (id, token_hash, user_id, expires_at, used_at, created_at)
     VALUES (?, ?, ?, ?, NULL, ?)`
  ).run(id, tokenHash, input.userId, input.expiresAt, now);

  return {
    id,
    tokenHash,
    userId: input.userId,
    expiresAt: input.expiresAt,
    usedAt: null,
    createdAt: now
  };
}

export function consumeEmailVerificationToken(
  db: DatabaseSync,
  rawToken: string
): VerificationTokenRecord | null {
  const tokenHash = hashToken(rawToken);
  const now = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT * FROM email_verification_tokens
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
       LIMIT 1`
    )
    .get(tokenHash, now) as Record<string, unknown> | undefined;
  if (!row) return null;

  const updateRes = db
    .prepare(
      "UPDATE email_verification_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL"
    )
    .run(now, String(row.id));
  if (Number(updateRes.changes) !== 1) return null;

  return {
    id: String(row.id),
    tokenHash: String(row.token_hash),
    userId: String(row.user_id),
    expiresAt: String(row.expires_at),
    usedAt: now,
    createdAt: String(row.created_at)
  };
}

export function deleteEmailVerificationTokensForUser(
  db: DatabaseSync,
  userId: string
): number {
  const res = db
    .prepare("DELETE FROM email_verification_tokens WHERE user_id = ?")
    .run(userId);
  return Number(res.changes);
}

export function createPasswordResetToken(
  db: DatabaseSync,
  input: { userId: string; rawToken: string; expiresAt: string }
): PasswordResetTokenRecord {
  const id = `prt-${crypto.randomBytes(8).toString("hex")}`;
  const tokenHash = hashToken(input.rawToken);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO password_reset_tokens (id, token_hash, user_id, expires_at, used_at, created_at)
     VALUES (?, ?, ?, ?, NULL, ?)`
  ).run(id, tokenHash, input.userId, input.expiresAt, now);

  return {
    id,
    tokenHash,
    userId: input.userId,
    expiresAt: input.expiresAt,
    usedAt: null,
    createdAt: now
  };
}

export function consumePasswordResetToken(
  db: DatabaseSync,
  rawToken: string
): PasswordResetTokenRecord | null {
  const tokenHash = hashToken(rawToken);
  const now = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT * FROM password_reset_tokens
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
       LIMIT 1`
    )
    .get(tokenHash, now) as Record<string, unknown> | undefined;
  if (!row) return null;

  const updateRes = db
    .prepare(
      "UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL"
    )
    .run(now, String(row.id));
  if (Number(updateRes.changes) !== 1) return null;

  return {
    id: String(row.id),
    tokenHash: String(row.token_hash),
    userId: String(row.user_id),
    expiresAt: String(row.expires_at),
    usedAt: now,
    createdAt: String(row.created_at)
  };
}

export function deletePasswordResetTokensForUser(
  db: DatabaseSync,
  userId: string
): number {
  const res = db
    .prepare("DELETE FROM password_reset_tokens WHERE user_id = ?")
    .run(userId);
  return Number(res.changes);
}
