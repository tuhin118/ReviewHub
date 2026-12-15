import type { D1Client } from '../client.ts';
import { recordSecurityEvent } from './security.queries.ts';

export const HMAC_ROTATION_STATE_KEY = 'auth_hmac_rotation_state_v1';

export interface DbRateLimitResultRow {
  request_count: number;
  window_started_at: string;
  blocked_until: string | null;
  is_blocked: number;
}

export interface DbActiveRateLimitRow {
  identifier_hash: string;
  request_count: number;
  window_started_at: string;
  blocked_until: string | null;
}

export interface DbHmacRotationStateRow {
  value_json: string;
  is_valid_json: number;
  is_draining: number;
  has_cutover_elapsed_60m: number;
}

export async function readHmacRotationStateRow(
  db: D1Client,
): Promise<DbHmacRotationStateRow | null> {
  return db.queryFirst<DbHmacRotationStateRow>(
    `SELECT value_json,
            json_valid(value_json) AS is_valid_json,
            CASE
              WHEN json_valid(value_json) = 1
               AND json_extract(value_json, '$.drainUntil') IS NOT NULL
               AND json_extract(value_json, '$.drainUntil') > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
              THEN 1
              ELSE 0
            END AS is_draining,
            CASE
              WHEN json_valid(value_json) = 1
               AND json_extract(value_json, '$.cutoverAt') IS NOT NULL
               AND json_extract(value_json, '$.cutoverAt') <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-60 minutes')
              THEN 1
              ELSE 0
            END AS has_cutover_elapsed_60m
     FROM system_settings
     WHERE key = ?
     LIMIT 1`,
    [HMAC_ROTATION_STATE_KEY],
  );
}

export async function setHmacRotationState(
  db: D1Client,
  input: {
    phase: 'draining' | 'cutover_active' | 'steady';
    bridgeVersion: string;
    activeKeyVersion: string;
    previousKeyVersion: string | null;
    drainSeconds: number;
    setCutoverNow: boolean;
    actorAdminId: string | null;
  },
): Promise<void> {
  const safeSeconds = Math.max(0, Math.min(3600, Math.floor(input.drainSeconds)));
  const drainModifier = `+${safeSeconds} seconds`;

  await db.execute(
    `INSERT INTO system_settings (key, value_json, updated_by_admin_id, updated_at)
     VALUES (
       ?,
       json_object(
         'phase', ?,
         'bridgeVersion', ?,
         'activeKeyVersion', ?,
         'previousKeyVersion', ?,
         'drainUntil', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?),
         'cutoverAt', CASE WHEN ? = 1 THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE NULL END,
         'updatedAt', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       ),
       ?,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     )
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_by_admin_id = excluded.updated_by_admin_id,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [
      HMAC_ROTATION_STATE_KEY,
      input.phase,
      input.bridgeVersion,
      input.activeKeyVersion,
      input.previousKeyVersion,
      drainModifier,
      input.setCutoverNow ? 1 : 0,
      input.actorAdminId,
    ],
  );
}

export async function clearHmacRotationDrainState(db: D1Client): Promise<void> {
  await db.execute(`DELETE FROM system_settings WHERE key = ?`, [HMAC_ROTATION_STATE_KEY]);
}

export async function countActivePerUserResetLocks(db: D1Client): Promise<number> {
  const row = await db.queryFirst<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt
     FROM rate_limits
     WHERE identifier_type = 'reset_lock'
       AND blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  );
  return row?.cnt ?? 0;
}

export async function countActivePreCutoverRateLimits(
  db: D1Client,
  cutoverAtUtc: string,
): Promise<number> {
  const row = await db.queryFirst<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt
     FROM rate_limits
     WHERE identifier_type IN ('email', 'ip', 'reset_lock')
       AND window_started_at <= ?
       AND (
         (blocked_until IS NOT NULL AND blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         OR (identifier_type = 'email' AND window_started_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-5 minutes'))
         OR (identifier_type = 'ip' AND window_started_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes'))
       )`,
    [cutoverAtUtc],
  );
  return row?.cnt ?? 0;
}

export async function findActiveEmailWindowMatch(
  db: D1Client,
  hashes: readonly string[],
): Promise<string | null> {
  if (hashes.length === 0) return null;
  const placeholders = hashes.map(() => '?').join(', ');
  const rows = await db.queryAll<DbActiveRateLimitRow>(
    `SELECT identifier_hash, request_count, window_started_at, blocked_until
     FROM rate_limits
     WHERE identifier_type = 'email'
       AND identifier_hash IN (${placeholders})
       AND (
         (blocked_until IS NOT NULL AND blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         OR window_started_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-5 minutes')
       )`,
    [...hashes],
  );
  return rows[0]?.identifier_hash ?? null;
}

export async function upsertForgotPasswordEmailRateLimit(
  db: D1Client,
  targetHash: string,
): Promise<DbRateLimitResultRow> {
  const row = await db.queryFirst<DbRateLimitResultRow>(
    `INSERT INTO rate_limits (
       id,
       identifier_hash,
       identifier_type,
       window_started_at,
       request_count,
       blocked_until,
       created_at,
       updated_at
     )
     VALUES (
       ?,
       ?,
       'email',
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       1,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+5 minutes'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     )
     ON CONFLICT(identifier_type, identifier_hash) DO UPDATE SET
       window_started_at = CASE
         WHEN (rate_limits.blocked_until IS NULL OR rate_limits.blocked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
          AND rate_limits.window_started_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-5 minutes')
         THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         ELSE rate_limits.window_started_at
       END,
       request_count = CASE
         WHEN (rate_limits.blocked_until IS NULL OR rate_limits.blocked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
          AND rate_limits.window_started_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-5 minutes')
         THEN 1
         ELSE MIN(rate_limits.request_count + 1, 1000000)
       END,
       blocked_until = CASE
         WHEN (rate_limits.blocked_until IS NULL OR rate_limits.blocked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
          AND rate_limits.window_started_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-5 minutes')
         THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+5 minutes')
         ELSE COALESCE(rate_limits.blocked_until, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+5 minutes'))
       END,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     RETURNING
       request_count,
       window_started_at,
       blocked_until,
       CASE
         WHEN blocked_until IS NOT NULL AND blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN 1
         ELSE 0
       END AS is_blocked`,
    [crypto.randomUUID(), targetHash],
  );

  if (!row) {
    throw new Error('Email rate limit upsert returned no row');
  }
  return row;
}

export async function findActiveIpWindowMatch(
  db: D1Client,
  hashes: readonly string[],
): Promise<string | null> {
  if (hashes.length === 0) return null;
  const placeholders = hashes.map(() => '?').join(', ');
  const rows = await db.queryAll<DbActiveRateLimitRow>(
    `SELECT identifier_hash, request_count, window_started_at, blocked_until
     FROM rate_limits
     WHERE identifier_type = 'ip'
       AND identifier_hash IN (${placeholders})
       AND (
         (blocked_until IS NOT NULL AND blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         OR window_started_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')
       )`,
    [...hashes],
  );
  return rows[0]?.identifier_hash ?? null;
}

export async function upsertForgotPasswordIpRateLimit(
  db: D1Client,
  targetHash: string,
): Promise<DbRateLimitResultRow> {
  const row = await db.queryFirst<DbRateLimitResultRow>(
    `INSERT INTO rate_limits (
       id,
       identifier_hash,
       identifier_type,
       window_started_at,
       request_count,
       blocked_until,
       created_at,
       updated_at
     )
     VALUES (
       ?,
       ?,
       'ip',
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       1,
       NULL,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     )
     ON CONFLICT(identifier_type, identifier_hash) DO UPDATE SET
       window_started_at = CASE
         WHEN (rate_limits.blocked_until IS NULL OR rate_limits.blocked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
          AND rate_limits.window_started_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')
         THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         ELSE rate_limits.window_started_at
       END,
       request_count = CASE
         WHEN (rate_limits.blocked_until IS NULL OR rate_limits.blocked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
          AND rate_limits.window_started_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')
         THEN 1
         ELSE MIN(rate_limits.request_count + 1, 1000000)
       END,
       blocked_until = CASE
         WHEN (rate_limits.blocked_until IS NULL OR rate_limits.blocked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
          AND rate_limits.window_started_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')
         THEN NULL
         WHEN rate_limits.blocked_until IS NOT NULL
          AND rate_limits.blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         THEN rate_limits.blocked_until
         WHEN rate_limits.request_count + 1 > 5
         THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+15 minutes')
         ELSE NULL
       END,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     RETURNING
       request_count,
       window_started_at,
       blocked_until,
       CASE
         WHEN blocked_until IS NOT NULL AND blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN 1
         ELSE 0
       END AS is_blocked`,
    [crypto.randomUUID(), targetHash],
  );

  if (!row) {
    throw new Error('IP rate limit upsert returned no row');
  }
  return row;
}

export async function hasActivePerUserResetLock(
  db: D1Client,
  lockHash: string,
): Promise<boolean> {
  const row = await db.queryFirst<{ id: string }>(
    `SELECT id
     FROM rate_limits
     WHERE identifier_type = 'reset_lock'
       AND identifier_hash = ?
       AND blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     LIMIT 1`,
    [lockHash],
  );
  return row !== null;
}

export async function acquirePerUserResetLockAtomic(
  db: D1Client,
  lockHash: string,
  lockOwnerId: string,
): Promise<boolean> {
  const row = await db.queryFirst<{ id: string }>(
    `INSERT INTO rate_limits (
       id,
       identifier_hash,
       identifier_type,
       window_started_at,
       request_count,
       blocked_until,
       created_at,
       updated_at
     )
     VALUES (
       ?,
       ?,
       'reset_lock',
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       1,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 seconds'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     )
     ON CONFLICT(identifier_type, identifier_hash) DO UPDATE SET
       id = excluded.id,
       window_started_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       request_count = 1,
       blocked_until = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 seconds'),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE rate_limits.blocked_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     RETURNING id`,
    [lockOwnerId, lockHash],
  );
  return row !== null && row.id === lockOwnerId;
}

export async function releasePerUserResetLockIfOwner(
  db: D1Client,
  lockHash: string,
  lockOwnerId: string,
): Promise<boolean> {
  const result = await db.execute(
    `DELETE FROM rate_limits
     WHERE identifier_type = 'reset_lock'
       AND identifier_hash = ?
       AND id = ?`,
    [lockHash, lockOwnerId],
  );
  return (result?.meta?.changes ?? 0) === 1;
}

export async function checkGlobalAndProviderQuotaState(
  db: D1Client,
  dailyCap = 250,
): Promise<{
  globalCapReached: boolean;
  providerBreakerActive: boolean;
}> {
  const [globalRow, breakerRow] = await Promise.all([
    db.queryFirst<{ request_count: number }>(
      `SELECT request_count
       FROM rate_limits
       WHERE identifier_type = 'global'
         AND identifier_hash = ('brevo_reset_day:' || strftime('%Y-%m-%d', 'now'))
       LIMIT 1`,
    ),
    db.queryFirst<{ id: string }>(
      `SELECT id
       FROM rate_limits
       WHERE identifier_type = 'provider_quota'
         AND identifier_hash = ('brevo_quota_breaker:' || strftime('%Y-%m-%d', 'now'))
         AND blocked_until > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       LIMIT 1`,
    ),
  ]);

  return {
    globalCapReached: (globalRow?.request_count ?? 0) >= dailyCap,
    providerBreakerActive: breakerRow !== null,
  };
}

export async function reserveGlobalDispatchAttemptAtomic(
  db: D1Client,
  dailyCap = 250,
): Promise<{ reserved: boolean; count: number | null }> {
  await db.execute(
    `INSERT OR IGNORE INTO rate_limits (
       id,
       identifier_hash,
       identifier_type,
       window_started_at,
       request_count,
       blocked_until,
       created_at,
       updated_at
     )
     VALUES (
       ?,
       ('brevo_reset_day:' || strftime('%Y-%m-%d', 'now')),
       'global',
       strftime('%Y-%m-%dT00:00:00.000Z', 'now'),
       0,
       strftime('%Y-%m-%dT00:00:00.000Z', 'now', '+1 day'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     )`,
    [crypto.randomUUID()],
  );

  const row = await db.queryFirst<{ request_count: number }>(
    `UPDATE rate_limits
     SET request_count = request_count + 1,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE identifier_type = 'global'
       AND identifier_hash = ('brevo_reset_day:' || strftime('%Y-%m-%d', 'now'))
       AND request_count < ?
     RETURNING request_count`,
    [dailyCap],
  );

  return {
    reserved: row !== null,
    count: row?.request_count ?? null,
  };
}

export async function tripProviderQuotaCircuitBreaker(db: D1Client): Promise<void> {
  await db.execute(
    `INSERT INTO rate_limits (
       id,
       identifier_hash,
       identifier_type,
       window_started_at,
       request_count,
       blocked_until,
       created_at,
       updated_at
     )
     VALUES (
       ?,
       ('brevo_quota_breaker:' || strftime('%Y-%m-%d', 'now')),
       'provider_quota',
       strftime('%Y-%m-%dT00:00:00.000Z', 'now'),
       1,
       strftime('%Y-%m-%dT00:00:00.000Z', 'now', '+1 day'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     )
     ON CONFLICT(identifier_type, identifier_hash) DO UPDATE SET
       request_count = MIN(rate_limits.request_count + 1, 1000000),
       blocked_until = strftime('%Y-%m-%dT00:00:00.000Z', 'now', '+1 day'),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    [crypto.randomUUID()],
  );
}

export async function cleanupExpiredRateLimitsBounded(db: D1Client): Promise<number> {
  try {
    const result = await db.execute(
      `DELETE FROM rate_limits
       WHERE id IN (
         SELECT id
         FROM rate_limits
         WHERE (
           (
             identifier_type IN ('email', 'ip')
             AND window_started_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')
             AND (blocked_until IS NULL OR blocked_until < strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
           )
           OR (
             identifier_type IN ('global', 'provider_quota')
             AND blocked_until IS NOT NULL
             AND blocked_until < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             AND window_started_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')
           )
           OR (
             identifier_type = 'reset_lock'
             AND blocked_until IS NOT NULL
             AND blocked_until < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             AND window_started_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')
           )
         )
         LIMIT 100
       )`,
    );
    return result?.meta?.changes ?? 0;
  } catch {
    try {
      await recordSecurityEvent(db, {
        eventType: 'RATE_LIMIT_CLEANUP_FAILED',
        severity: 'medium',
        details: { scope: 'rate_limits' },
      });
    } catch {
      // Ignore secondary logging failure
    }
    return 0;
  }
}
