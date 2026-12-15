-- Migration 0003: Password Recovery, Rate Limits, Claim Lifecycle & Event Retention
-- Additive and backward-compatible with 0001_foundation.sql and 0002_platform_core.sql

ALTER TABLE password_resets ADD COLUMN claimed_by TEXT;
ALTER TABLE password_resets ADD COLUMN claimed_until TEXT;

CREATE INDEX IF NOT EXISTS idx_password_resets_user_active
  ON password_resets(user_id, used_at, expires_at);

ALTER TABLE security_events ADD COLUMN retention_until TEXT;

-- Idempotent backfill for existing security_events rows (preserves non-NULL retention_until)
UPDATE security_events
SET retention_until = CASE
  WHEN severity IN ('high', 'critical')
    OR event_type IN (
      'ACCOUNT_LOCKED_15M',
      'PEPPER_CONFIG_FAILURE',
      'PEPPER_CANARY_SEEDED',
      'BREVO_CONFIRMED_REJECTION',
      'BREVO_DAILY_QUOTA_EXHAUSTED',
      'BREVO_CONFIG_REJECTED',
      'PASSWORD_RESET_COMPLETED',
      'ADMIN_BOOTSTRAP_COMPLETED',
      'ADMIN_BOOTSTRAP_DENIED'
    )
  THEN COALESCE(
    strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+180 days'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+180 days')
  )
  WHEN severity IN ('info', 'low')
    AND event_type IN (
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
      'TURNSTILE_VERIFICATION_FAILED'
    )
  THEN COALESCE(
    strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+30 days'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 days')
  )
  ELSE COALESCE(
    strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+90 days'),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+90 days')
  )
END
WHERE retention_until IS NULL;

CREATE INDEX IF NOT EXISTS idx_security_events_retention
  ON security_events(retention_until);

CREATE TABLE IF NOT EXISTS rate_limits (
  id TEXT PRIMARY KEY,
  identifier_hash TEXT NOT NULL,
  identifier_type TEXT NOT NULL CHECK (
    identifier_type IN ('email', 'ip', 'global', 'provider_quota', 'reset_lock')
  ),
  window_started_at TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1 CHECK (request_count >= 0),
  blocked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (identifier_type, identifier_hash),
  CHECK (
    identifier_type NOT IN ('global', 'provider_quota', 'reset_lock')
    OR blocked_until IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_cleanup
  ON rate_limits(window_started_at, blocked_until);
