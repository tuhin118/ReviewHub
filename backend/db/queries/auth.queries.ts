import type { D1Client } from '../client.ts';

export interface DbAuthUserRow {
  id: string;
  name: string;
  username: string;
  email: string;
  password_hash: string;
  role: 'user' | 'admin';
  is_publisher: number;
  email_verified: number;
  account_status: 'active' | 'disabled';
  failed_login_attempts: number;
  locked_until: string | null;
}

export interface DbSessionUserRow {
  session_id: string;
  user_id: string;
  name: string;
  username: string;
  email: string;
  role: 'user' | 'admin';
  is_publisher: number;
  email_verified: number;
  account_status: 'active' | 'disabled';
}

export interface DbEmailVerificationRow {
  id: string;
  user_id: string;
  email: string;
  purpose: 'register' | 'change_email';
  attempts: number;
  expires_at: string;
  verified_at: string | null;
}

export interface DbPasswordResetLookupRow {
  id: string;
  user_id: string;
  used_at: string | null;
  expires_at: string;
  is_unexpired: number;
}

export interface DbUserCasStateRow {
  id: string;
  password_hash: string;
  updated_at: string;
  account_status: 'active' | 'disabled';
}

export async function findUserForLogin(
  db: D1Client,
  email: string,
): Promise<DbAuthUserRow | null> {
  return db.queryFirst<DbAuthUserRow>(
    `SELECT id, name, username, email, password_hash, role, is_publisher,
            email_verified, account_status, failed_login_attempts, locked_until
     FROM users
     WHERE email = ?
     LIMIT 1`,
    [email],
  );
}

/**
 * Atomically increments failed_login_attempts inside SQLite so concurrent
 * requests cannot bypass the 5-attempt, 15-minute lock threshold.
 */
export async function recordFailedLoginAttemptAtomic(
  db: D1Client,
  userId: string,
): Promise<{ failed_login_attempts: number; locked_until: string | null } | null> {
  return db.queryFirst<{ failed_login_attempts: number; locked_until: string | null }>(
    `UPDATE users
     SET failed_login_attempts = CASE
           WHEN locked_until IS NOT NULL AND locked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN 1
           ELSE failed_login_attempts + 1
         END,
         locked_until = CASE
           WHEN (
             CASE
               WHEN locked_until IS NOT NULL AND locked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN 1
               ELSE failed_login_attempts + 1
             END
           ) >= 5 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+15 minutes')
           ELSE NULL
         END,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?
       AND (locked_until IS NULL OR locked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     RETURNING failed_login_attempts, locked_until`,
    [userId],
  );
}

/**
 * Clears failed attempts ONLY if password_hash still matches verifiedPasswordHash,
 * account is active, and account is currently unlocked (NULL or expired in DB time).
 */
export async function clearFailedLoginIfUnlocked(
  db: D1Client,
  userId: string,
  verifiedPasswordHash: string,
): Promise<boolean> {
  const row = await db.queryFirst<{ id: string }>(
    `UPDATE users
     SET failed_login_attempts = 0,
         locked_until = NULL,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?
       AND password_hash = ?
       AND account_status = 'active'
       AND (locked_until IS NULL OR locked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     RETURNING id`,
    [userId, verifiedPasswordHash],
  );
  return row !== null;
}

export async function upgradeLegacyPasswordHashIfUnchanged(
  db: D1Client,
  userId: string,
  oldVerifiedHash: string,
  migratedHash: string,
): Promise<boolean> {
  const row = await db.queryFirst<{ id: string }>(
    `UPDATE users
     SET password_hash = ?,
         failed_login_attempts = 0,
         locked_until = NULL,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?
       AND password_hash = ?
       AND account_status = 'active'
       AND (locked_until IS NULL OR locked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     RETURNING id`,
    [migratedHash, userId, oldVerifiedHash],
  );
  return row !== null;
}

/**
 * Conditional session insertion guarding against concurrent password reset,
 * lockout, account disable, or login ban using SQL execution-time DB UTC clock.
 */
export async function insertSession(
  db: D1Client,
  input: {
    id: string;
    userId: string;
    verifiedPasswordHash: string;
    tokenHash: string;
    ipAddress: string | null;
    userAgentSummary: string | null;
    expiresAt: string;
  },
): Promise<boolean> {
  const row = await db.queryFirst<{ id: string }>(
    `INSERT INTO sessions (id, user_id, token_hash, ip_address, user_agent_summary, expires_at)
     SELECT ?, u.id, ?, ?, ?, ?
     FROM users u
     WHERE u.id = ?
       AND u.password_hash = ?
       AND u.account_status = 'active'
       AND (u.locked_until IS NULL OR u.locked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       AND ? > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       AND NOT EXISTS (
         SELECT 1
         FROM user_bans ub
         WHERE ub.user_id = u.id
           AND ub.ban_type = 'login'
           AND ub.revoked_at IS NULL
           AND (
             ub.is_permanent = 1
             OR (
               ub.expires_at IS NOT NULL
               AND ub.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             )
           )
       )
     RETURNING id`,
    [
      input.id,
      input.tokenHash,
      input.ipAddress,
      input.userAgentSummary,
      input.expiresAt,
      input.userId,
      input.verifiedPasswordHash,
      input.expiresAt,
    ],
  );
  return row !== null;
}

export async function findActiveSessionUser(
  db: D1Client,
  tokenHash: string,
): Promise<DbSessionUserRow | null> {
  return db.queryFirst<DbSessionUserRow>(
    `SELECT s.id AS session_id,
            u.id AS user_id,
            u.name,
            u.username,
            u.email,
            u.role,
            u.is_publisher,
            u.email_verified,
            u.account_status
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.revoked_at IS NULL
       AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     LIMIT 1`,
    [tokenHash],
  );
}

export async function revokeSessionById(
  db: D1Client,
  sessionId: string,
  reason: string,
): Promise<void> {
  await db.execute(
    `UPDATE sessions
     SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
         revoke_reason = ?
     WHERE id = ? AND revoked_at IS NULL`,
    [reason, sessionId],
  );
}

export async function revokeAllSessionsForUser(
  db: D1Client,
  userId: string,
  reason: string,
): Promise<void> {
  await db.execute(
    `UPDATE sessions
     SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
         revoke_reason = ?
     WHERE user_id = ? AND revoked_at IS NULL`,
    [reason, userId],
  );
}

export async function registerUserAtomically(
  db: D1Client,
  input: {
    userId: string;
    name: string;
    username: string;
    email: string;
    passwordHash: string;
    verificationId: string;
    verificationTokenHash: string;
    verificationExpiresAt: string;
  },
): Promise<void> {
  await db.batch([
    db.prepare(
      `INSERT INTO users (id, name, username, email, password_hash, role, is_publisher, email_verified, account_status)
       VALUES (?, ?, ?, ?, ?, 'user', 0, 0, 'active')`,
      [input.userId, input.name, input.username, input.email, input.passwordHash],
    ),
    db.prepare(`INSERT INTO user_profiles (user_id) VALUES (?)`, [input.userId]),
    db.prepare(`INSERT INTO notification_preferences (user_id) VALUES (?)`, [input.userId]),
    db.prepare(
      `INSERT INTO email_verifications (id, user_id, email, token_hash, purpose, expires_at)
       VALUES (?, ?, ?, ?, 'register', ?)`,
      [
        input.verificationId,
        input.userId,
        input.email,
        input.verificationTokenHash,
        input.verificationExpiresAt,
      ],
    ),
  ]);
}

export async function findEmailVerificationByHash(
  db: D1Client,
  tokenHash: string,
): Promise<DbEmailVerificationRow | null> {
  return db.queryFirst<DbEmailVerificationRow>(
    `SELECT id, user_id, email, purpose, attempts, expires_at, verified_at
     FROM email_verifications
     WHERE token_hash = ?
     LIMIT 1`,
    [tokenHash],
  );
}

export async function completeEmailVerificationAtomically(
  db: D1Client,
  verificationId: string,
  userId: string,
): Promise<boolean> {
  const results = await db.batch([
    db.prepare(
      `UPDATE email_verifications
       SET verified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?
         AND verified_at IS NULL
         AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      [verificationId],
    ),
    db.prepare(
      `UPDATE users
       SET email_verified = 1,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
      [userId],
    ),
  ]);

  return (results[0]?.meta?.changes ?? 0) === 1;
}

export async function findActiveUserForPasswordResetRequest(
  db: D1Client,
  email: string,
): Promise<{ id: string; name: string; email: string; account_status: 'active' | 'disabled' } | null> {
  return db.queryFirst<{
    id: string;
    name: string;
    email: string;
    account_status: 'active' | 'disabled';
  }>(
    `SELECT id, name, email, account_status
     FROM users
     WHERE email = ?
     LIMIT 1`,
    [email],
  );
}

export async function invalidateAndInsertPasswordResetAtomically(
  db: D1Client,
  input: {
    resetId: string;
    userId: string;
    tokenHash: string;
  },
): Promise<void> {
  await db.batch([
    db.prepare(
      `UPDATE password_resets
       SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE user_id = ? AND used_at IS NULL`,
      [input.userId],
    ),
    db.prepare(
      `INSERT INTO password_resets (id, user_id, token_hash, expires_at)
       VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 minutes'))`,
      [input.resetId, input.userId, input.tokenHash],
    ),
  ]);
}

export async function invalidatePasswordResetTokenById(
  db: D1Client,
  resetId: string,
): Promise<void> {
  await db.execute(
    `UPDATE password_resets
     SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ? AND used_at IS NULL`,
    [resetId],
  );
}

export async function findPasswordResetPrecheckByHash(
  db: D1Client,
  tokenHash: string,
): Promise<DbPasswordResetLookupRow | null> {
  return db.queryFirst<DbPasswordResetLookupRow>(
    `SELECT id,
            user_id,
            used_at,
            expires_at,
            CASE
              WHEN expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN 1
              ELSE 0
            END AS is_unexpired
     FROM password_resets
     WHERE token_hash = ?
     LIMIT 1`,
    [tokenHash],
  );
}

export async function claimPasswordResetTokenTemp(
  db: D1Client,
  input: {
    tokenId: string;
    userId: string;
    tokenHash: string;
    lockOwnerId: string;
  },
): Promise<{ id: string; user_id: string; claimed_until: string } | null> {
  return db.queryFirst<{ id: string; user_id: string; claimed_until: string }>(
    `UPDATE password_resets
     SET claimed_by = ?,
         claimed_until = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 seconds')
     WHERE id = ?
       AND user_id = ?
       AND token_hash = ?
       AND used_at IS NULL
       AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       AND (claimed_until IS NULL OR claimed_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       AND EXISTS (
         SELECT 1
         FROM users u
         WHERE u.id = password_resets.user_id
           AND u.account_status = 'active'
       )
       AND NOT EXISTS (
         SELECT 1
         FROM user_bans ub
         WHERE ub.user_id = password_resets.user_id
           AND ub.ban_type = 'login'
           AND ub.revoked_at IS NULL
           AND (
             ub.is_permanent = 1
             OR (
               ub.expires_at IS NOT NULL
               AND ub.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             )
           )
       )
     RETURNING id, user_id, claimed_until`,
    [input.lockOwnerId, input.tokenId, input.userId, input.tokenHash],
  );
}

export async function findUserResetCasState(
  db: D1Client,
  userId: string,
): Promise<DbUserCasStateRow | null> {
  return db.queryFirst<DbUserCasStateRow>(
    `SELECT id, password_hash, updated_at, account_status
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [userId],
  );
}

export async function completePasswordResetStepB(
  db: D1Client,
  input: {
    tokenId: string;
    userId: string;
    tokenHash: string;
    lockKeyUsed: string;
    lockOwnerId: string;
    expectedPasswordHash: string;
    expectedUpdatedAt: string;
    newPasswordHash: string;
  },
): Promise<{
  consumed: boolean;
  updatedUser: boolean;
  revokedSessions: number;
  invalidatedOtherTokens: number;
  releasedLock: boolean;
}> {
  const batchNowIso = new Date().toISOString();

  const results = await db.batch([
    // S0: Permanent token consumption first inside Step B (DB UTC time for expiry & lock)
    db.prepare(
      `UPDATE password_resets
       SET used_at = ?
       WHERE id = ?
         AND user_id = ?
         AND token_hash = ?
         AND used_at IS NULL
         AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         AND claimed_by = ?
         AND claimed_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         AND EXISTS (
           SELECT 1
           FROM rate_limits rl
           WHERE rl.identifier_type = 'reset_lock'
             AND rl.identifier_hash = ?
             AND rl.id = ?
             AND rl.blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         )
         AND EXISTS (
           SELECT 1
           FROM users u
           WHERE u.id = password_resets.user_id
             AND u.account_status = 'active'
         )
         AND NOT EXISTS (
           SELECT 1
           FROM user_bans ub
           WHERE ub.user_id = password_resets.user_id
             AND ub.ban_type = 'login'
             AND ub.revoked_at IS NULL
             AND (
               ub.is_permanent = 1
               OR (
                 ub.expires_at IS NOT NULL
                 AND ub.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               )
             )
         )`,
      [
        batchNowIso,
        input.tokenId,
        input.userId,
        input.tokenHash,
        input.lockOwnerId,
        input.lockKeyUsed,
        input.lockOwnerId,
      ],
    ),
    // S1: User password update, email verification & lockout reset (requires S0 + CAS + Lock)
    db.prepare(
      `UPDATE users
       SET password_hash = ?,
           email_verified = 1,
           failed_login_attempts = 0,
           locked_until = NULL,
           updated_at = ?
       WHERE id = ?
         AND account_status = 'active'
         AND password_hash = ?
         AND updated_at = ?
         AND EXISTS (
           SELECT 1
           FROM password_resets pr
           WHERE pr.id = ?
             AND pr.user_id = ?
             AND pr.used_at = ?
             AND pr.claimed_by = ?
         )
         AND EXISTS (
           SELECT 1
           FROM rate_limits rl
           WHERE rl.identifier_type = 'reset_lock'
             AND rl.identifier_hash = ?
             AND rl.id = ?
             AND rl.blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         )
         AND NOT EXISTS (
           SELECT 1
           FROM user_bans ub
           WHERE ub.user_id = users.id
             AND ub.ban_type = 'login'
             AND ub.revoked_at IS NULL
             AND (
               ub.is_permanent = 1
               OR (
                 ub.expires_at IS NOT NULL
                 AND ub.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               )
             )
         )`,
      [
        input.newPasswordHash,
        batchNowIso,
        input.userId,
        input.expectedPasswordHash,
        input.expectedUpdatedAt,
        input.tokenId,
        input.userId,
        batchNowIso,
        input.lockOwnerId,
        input.lockKeyUsed,
        input.lockOwnerId,
      ],
    ),
    // S2: Revoke all active sessions (only if S1 + S0 + Lock succeeded)
    db.prepare(
      `UPDATE sessions
       SET revoked_at = ?,
           revoke_reason = 'password_reset'
       WHERE user_id = ?
         AND revoked_at IS NULL
         AND EXISTS (
           SELECT 1
           FROM users u
           WHERE u.id = ?
             AND u.account_status = 'active'
             AND u.password_hash = ?
             AND u.updated_at = ?
         )
         AND EXISTS (
           SELECT 1
           FROM password_resets pr
           WHERE pr.id = ?
             AND pr.user_id = ?
             AND pr.used_at = ?
             AND pr.claimed_by = ?
         )
         AND EXISTS (
           SELECT 1
           FROM rate_limits rl
           WHERE rl.identifier_type = 'reset_lock'
             AND rl.identifier_hash = ?
             AND rl.id = ?
             AND rl.blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         )
         AND NOT EXISTS (
           SELECT 1
           FROM user_bans ub
           WHERE ub.user_id = sessions.user_id
             AND ub.ban_type = 'login'
             AND ub.revoked_at IS NULL
             AND (
               ub.is_permanent = 1
               OR (
                 ub.expires_at IS NOT NULL
                 AND ub.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               )
             )
         )`,
      [
        batchNowIso,
        input.userId,
        input.userId,
        input.newPasswordHash,
        batchNowIso,
        input.tokenId,
        input.userId,
        batchNowIso,
        input.lockOwnerId,
        input.lockKeyUsed,
        input.lockOwnerId,
      ],
    ),
    // S3: Invalidate all OTHER unused reset tokens for this user
    db.prepare(
      `UPDATE password_resets
       SET used_at = ?
       WHERE user_id = ?
         AND id != ?
         AND used_at IS NULL
         AND EXISTS (
           SELECT 1
           FROM users u
           WHERE u.id = ?
             AND u.account_status = 'active'
             AND u.password_hash = ?
             AND u.updated_at = ?
         )
         AND EXISTS (
           SELECT 1
           FROM password_resets pr
           WHERE pr.id = ?
             AND pr.user_id = ?
             AND pr.used_at = ?
             AND pr.claimed_by = ?
         )
         AND EXISTS (
           SELECT 1
           FROM rate_limits rl
           WHERE rl.identifier_type = 'reset_lock'
             AND rl.identifier_hash = ?
             AND rl.id = ?
             AND rl.blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         )
         AND NOT EXISTS (
           SELECT 1
           FROM user_bans ub
           WHERE ub.user_id = password_resets.user_id
             AND ub.ban_type = 'login'
             AND ub.revoked_at IS NULL
             AND (
               ub.is_permanent = 1
               OR (
                 ub.expires_at IS NOT NULL
                 AND ub.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               )
             )
         )`,
      [
        batchNowIso,
        input.userId,
        input.tokenId,
        input.userId,
        input.newPasswordHash,
        batchNowIso,
        input.tokenId,
        input.userId,
        batchNowIso,
        input.lockOwnerId,
        input.lockKeyUsed,
        input.lockOwnerId,
      ],
    ),
    // S4: Conditional lock release owned by this worker
    db.prepare(
      `DELETE FROM rate_limits
       WHERE identifier_type = 'reset_lock'
         AND identifier_hash = ?
         AND id = ?`,
      [input.lockKeyUsed, input.lockOwnerId],
    ),
  ]);

  return {
    consumed: (results[0]?.meta?.changes ?? 0) === 1,
    updatedUser: (results[1]?.meta?.changes ?? 0) === 1,
    revokedSessions: results[2]?.meta?.changes ?? 0,
    invalidatedOtherTokens: results[3]?.meta?.changes ?? 0,
    releasedLock: (results[4]?.meta?.changes ?? 0) === 1,
  };
}

export async function claimBootstrapSlot(db: D1Client): Promise<boolean> {
  const row = await db.queryFirst<{ id: number }>(
    `UPDATE system_bootstrap
     SET is_completed = 1,
         completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = 1 AND is_completed = 0
     RETURNING id`,
  );
  return row !== null;
}

export async function releaseBootstrapSlot(db: D1Client): Promise<void> {
  await db.execute(
    `UPDATE system_bootstrap
     SET is_completed = 0,
         bootstrapped_user_id = NULL,
         completed_at = NULL
     WHERE id = 1 AND bootstrapped_user_id IS NULL`,
  );
}

export async function createBootstrappedSuperAdminAtomically(
  db: D1Client,
  input: {
    userId: string;
    name: string;
    username: string;
    email: string;
    passwordHash: string;
  },
): Promise<void> {
  await db.batch([
    db.prepare(
      `INSERT INTO users (id, name, username, email, password_hash, role, is_publisher, email_verified, account_status)
       VALUES (?, ?, ?, ?, ?, 'admin', 0, 1, 'active')`,
      [input.userId, input.name, input.username, input.email, input.passwordHash],
    ),
    db.prepare(`INSERT INTO user_profiles (user_id) VALUES (?)`, [input.userId]),
    db.prepare(`INSERT INTO notification_preferences (user_id) VALUES (?)`, [input.userId]),
    db.prepare(
      `INSERT INTO user_admin_roles (user_id, role_id, assigned_by_admin_id)
       VALUES (?, 'role_super_admin', ?)`,
      [input.userId, input.userId],
    ),
    db.prepare(`UPDATE system_bootstrap SET bootstrapped_user_id = ? WHERE id = 1`, [
      input.userId,
    ]),
  ]);
}
