-- Migration 0003: Password Recovery, Rate Limits, Claim Lifecycle & Event Retention
-- Additive and backward-compatible with 0001_foundation.sql and 0002_platform_core.sql

ALTER TABLE password_resets ADD COLUMN claimed_by TEXT;
ALTER TABLE password_resets ADD COLUMN claimed_until TEXT;

CREATE INDEX IF NOT EXISTS idx_password_resets_user_active
  ON password_resets(user_id, used_at, expires_at);

ALTER TABLE security_events ADD COLUMN retention_until TEXT;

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
