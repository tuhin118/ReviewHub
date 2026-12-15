import { safeRedactedJson } from '../../lib/redact.ts';
import type { D1Client } from '../client.ts';

export type SecuritySeverity = 'info' | 'low' | 'medium' | 'high' | 'critical';

const TIER_180_DAY_EVENTS = new Set([
  'ACCOUNT_LOCKED_15M',
  'PEPPER_CONFIG_FAILURE',
  'PEPPER_CANARY_SEEDED',
  'BREVO_CONFIRMED_REJECTION',
  'BREVO_DAILY_QUOTA_EXHAUSTED',
  'BREVO_CONFIG_REJECTED',
  'PASSWORD_RESET_COMPLETED',
  'ADMIN_BOOTSTRAP_COMPLETED',
  'ADMIN_BOOTSTRAP_DENIED',
]);

const TIER_90_DAY_EVENTS = new Set([
  'PASSWORD_RESET_CONCURRENT_CONFLICT',
  'LOGIN_REJECTED_STATE_CHANGED',
  'PASSWORD_RESET_RATE_LIMITED',
  'BREVO_RATE_LIMITED_429',
  'BREVO_TIMEOUT_408',
  'BREVO_UPSTREAM_5XX',
  'BREVO_NETWORK_TIMEOUT',
  'BREVO_AMBIGUOUS_DELIVERY',
  'RATE_LIMIT_CLEANUP_FAILED',
  'SECURITY_EVENT_CLEANUP_FAILED',
  'SECURITY_EVENT_CLEANUP_BACKLOG',
  'PASSWORD_HASH_MIGRATED',
  'PASSWORD_RESET_TOKEN_CLEANUP_FAILED',
  'LOGIN_ATTEMPT_DURING_LOCK',
  'LOGIN_BLOCKED_ACCOUNT_STATUS',
  'LOGIN_REJECTED_CONCURRENT_LOCK',
  'EMAIL_DISPATCH_FAILED',
]);

const TIER_30_DAY_EVENTS = new Set([
  'LOGIN_SUCCEEDED',
  'LOGIN_FAILED',
  'LOGIN_FAILED_UNKNOWN',
  'USER_REGISTERED',
  'REGISTER_CONFLICT',
  'EMAIL_VERIFIED',
  'EMAIL_VERIFICATION_FAILED',
  'PASSWORD_RESET_REQUESTED',
  'PASSWORD_RESET_TOKEN_CLAIMED',
  'PASSWORD_RESET_REJECTED',
  'TURNSTILE_VERIFICATION_FAILED',
]);

export function getSecurityEventRetentionDays(
  eventType: string,
  severity: SecuritySeverity,
): 180 | 90 | 30 {
  if (severity === 'high' || severity === 'critical') return 180;
  if (TIER_180_DAY_EVENTS.has(eventType)) return 180;
  if (TIER_90_DAY_EVENTS.has(eventType)) return 90;
  if (TIER_30_DAY_EVENTS.has(eventType)) return 30;
  return 90;
}

export function getSecurityEventRetentionModifier(
  eventType: string,
  severity: SecuritySeverity,
): '+180 days' | '+90 days' | '+30 days' {
  const days = getSecurityEventRetentionDays(eventType, severity);
  if (days === 180) return '+180 days';
  if (days === 30) return '+30 days';
  return '+90 days';
}

export async function recordSecurityEvent(
  db: D1Client,
  input: {
    eventType: string;
    severity?: SecuritySeverity;
    userId?: string | null;
    ipAddress?: string | null;
    endpoint?: string | null;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  const severity = input.severity ?? 'info';
  const retentionModifier = getSecurityEventRetentionModifier(input.eventType, severity);

  await db.execute(
    `INSERT INTO security_events (
       id,
       event_type,
       severity,
       user_id,
       ip_address,
       endpoint,
       details_json,
       retention_until
     )
     VALUES (
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       ?,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)
     )`,
    [
      crypto.randomUUID(),
      input.eventType,
      severity,
      input.userId ?? null,
      input.ipAddress ?? null,
      input.endpoint ?? null,
      safeRedactedJson(input.details ?? {}),
      retentionModifier,
    ],
  );
}

export async function cleanupExpiredSecurityEventsBounded(
  db: D1Client,
): Promise<{ deletedCount: number; batchesRun: number; backlogDetected: boolean }> {
  const maxBatches = 3;
  const batchLimit = 200;
  let deletedCount = 0;
  let batchesRun = 0;
  let lastBatchDeleted = 0;

  try {
    for (let i = 0; i < maxBatches; i += 1) {
      const result = await db.execute(
        `DELETE FROM security_events
         WHERE id IN (
           SELECT id
           FROM security_events
           WHERE retention_until IS NOT NULL
             AND retention_until < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           LIMIT ?
         )`,
        [batchLimit],
      );
      const changes = result?.meta?.changes ?? 0;
      deletedCount += changes;
      batchesRun += 1;
      lastBatchDeleted = changes;
      if (changes < batchLimit) {
        break;
      }
    }

    const backlogDetected = batchesRun === maxBatches && lastBatchDeleted === batchLimit;
    if (backlogDetected) {
      await recordSecurityEvent(db, {
        eventType: 'SECURITY_EVENT_CLEANUP_BACKLOG',
        severity: 'medium',
        details: { deletedCount, batchesRun },
      });
    }

    return { deletedCount, batchesRun, backlogDetected };
  } catch {
    try {
      await recordSecurityEvent(db, {
        eventType: 'SECURITY_EVENT_CLEANUP_FAILED',
        severity: 'medium',
        details: { batchesRun, deletedCount },
      });
    } catch {
      // Ignore secondary logging failure during cleanup
    }
    return { deletedCount, batchesRun, backlogDetected: false };
  }
}

export async function recordAuditLog(
  db: D1Client,
  input: {
    actorUserId?: string | null;
    action: string;
    targetType: string;
    targetId?: string | null;
    metadata?: Record<string, unknown>;
    ipAddress?: string | null;
  },
): Promise<void> {
  await db.execute(
    `INSERT INTO audit_logs (id, actor_user_id, action, target_type, target_id, metadata_json, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      input.actorUserId ?? null,
      input.action,
      input.targetType,
      input.targetId ?? null,
      safeRedactedJson(input.metadata ?? {}),
      input.ipAddress ?? null,
    ],
  );
}

export async function isIpBlocked(db: D1Client, ipAddress: string): Promise<boolean> {
  const row = await db.queryFirst<{ id: string }>(
    `SELECT id
     FROM ip_bans
     WHERE ip_address = ?
       AND is_active = 1
       AND unblocked_at IS NULL
       AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     LIMIT 1`,
    [ipAddress],
  );
  return row !== null;
}

export async function hasActiveUserBan(
  db: D1Client,
  userId: string,
  banType: 'login' | 'posting',
): Promise<boolean> {
  const row = await db.queryFirst<{ id: string }>(
    `SELECT id
     FROM user_bans
     WHERE user_id = ?
       AND ban_type = ?
       AND revoked_at IS NULL
       AND (is_permanent = 1 OR (expires_at IS NOT NULL AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))
     LIMIT 1`,
    [userId, banType],
  );
  return row !== null;
}

export async function isAllowedEmailDomain(db: D1Client, email: string): Promise<boolean> {
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  if (!domain) return false;
  const row = await db.queryFirst<{ id: number }>(
    `SELECT id FROM allowed_email_domains WHERE domain = ? AND is_active = 1 LIMIT 1`,
    [domain],
  );
  return row !== null;
}
