import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDbClient } from '../backend/db/client.ts';
import {
  clearFailedLoginIfUnlocked,
  completePasswordResetStepB,
  insertSession,
} from '../backend/db/queries/auth.queries.ts';
import {
  cleanupExpiredRateLimitsBounded,
  releasePerUserResetLockIfOwner,
  setHmacRotationDrainState,
} from '../backend/db/queries/rateLimit.queries.ts';
import {
  cleanupExpiredSecurityEventsBounded,
  getSecurityEventRetentionModifier,
  recordSecurityEvent,
} from '../backend/db/queries/security.queries.ts';
import {
  hashPassword,
  hashPasswordVersioned,
  hmacSha256Hex,
  sha256Hex,
  verifyPassword,
} from '../backend/lib/crypto.ts';
import {
  sendPasswordResetEmailViaBrevo,
  validateEmailServiceConfig,
} from '../backend/lib/email.ts';
import {
  processForgotPassword,
  processResetPassword,
} from '../backend/lib/passwordRecovery.ts';
import { seedInitialPepperCanaryOnce } from '../backend/lib/pepper.ts';
import {
  acquirePerUserResetLockOrThrow,
  validateHmacSecrets,
} from '../backend/lib/rateLimit.ts';
import { authenticateCredentialsWithLockout } from '../backend/middleware/auth.ts';
import {
  validateForgotPasswordSubmission,
  validateResetPasswordSubmission,
} from '../src/lib/authLogic.ts';
import {
  captureAndScrubResetTokenFromUrl,
  clearCapturedResetToken,
  getCapturedResetTokenState,
} from '../src/lib/resetTokenStore.ts';

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  DatabaseSync = null;
}

const MIGRATION_0003 = readFileSync(
  new URL('../db/migrations/0003_password_recovery.sql', import.meta.url),
  'utf8',
);

const BASE_ENV = {
  ENVIRONMENT: 'production',
  APP_NAME: 'ReviewHub',
  APP_ORIGIN: 'https://reviewhub-8lg.pages.dev',
  TURNSTILE_SECRET_KEY: 'turnstile_test_secret_123456',
  PASSWORD_PEPPER: 'prod_pepper_v1_secret_0123456789abcdef',
  PASSWORD_PEPPER_V2: 'prod_pepper_v2_secret_fedcba9876543210',
  PASSWORD_PEPPER_ACTIVE_VERSION: 'p1',
  RATE_LIMIT_HMAC_SECRET: 'hmac_secret_v1_0123456789abcdef_secret',
  RATE_LIMIT_KEY_VERSION: 'k1',
  BREVO_API_KEY: 'xkeysib-test-key-not-real',
  EMAIL_FROM: 'noreply@reviewhub.example.org',
  EMAIL_FROM_NAME: 'ReviewHub',
};

function createBaseSchemaSqlite() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      is_publisher INTEGER NOT NULL DEFAULT 0,
      email_verified INTEGER NOT NULL DEFAULT 0,
      account_status TEXT NOT NULL DEFAULT 'active',
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      token_hash TEXT NOT NULL UNIQUE,
      device_label TEXT,
      ip_address TEXT,
      user_agent_summary TEXT,
      last_seen_at TEXT,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      revoke_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      token_hash TEXT NOT NULL UNIQUE,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE user_bans (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      ban_type TEXT NOT NULL,
      is_permanent INTEGER NOT NULL DEFAULT 0,
      duration_value INTEGER,
      duration_unit TEXT,
      expires_at TEXT,
      reason TEXT,
      issued_by_admin_id TEXT,
      revoked_at TEXT,
      revoked_by_admin_id TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE ip_bans (
      id TEXT PRIMARY KEY,
      ip_address TEXT NOT NULL,
      ban_mode TEXT NOT NULL,
      reason TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT,
      created_by_admin_id TEXT,
      unblocked_at TEXT,
      unblocked_by_admin_id TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE security_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      user_id TEXT,
      ip_address TEXT,
      endpoint TEXT,
      details_json TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      metadata_json TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE system_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_by_admin_id TEXT,
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);
  return sqlite;
}

function wrapSqliteAsD1(sqlite) {
  let injectedErrorSubstring = null;

  const d1 = {
    prepare(sql) {
      let boundParams = [];
      const stmtApi = {
        bind(...params) {
          boundParams = params;
          return stmtApi;
        },
        async first() {
          const row = sqlite.prepare(sql).get(...boundParams);
          return row ?? null;
        },
        async all() {
          const results = sqlite.prepare(sql).all(...boundParams);
          return { success: true, results, meta: { changes: 0 } };
        },
        async run() {
          if (injectedErrorSubstring && sql.includes(injectedErrorSubstring)) {
            throw new Error('D1_EXEC_ERROR: simulated SQL failure');
          }
          const info = sqlite.prepare(sql).run(...boundParams);
          return {
            success: true,
            results: [],
            meta: { changes: Number(info.changes ?? 0) },
          };
        },
      };
      return stmtApi;
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = [];
        for (const st of statements) {
          out.push(await st.run());
        }
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };

  return {
    sqlite,
    d1,
    db: createDbClient(d1),
    setInjectedSqlError: (pattern) => {
      injectedErrorSubstring = pattern;
    },
  };
}

function makeCtx(path, body, env = BASE_ENV, ip = '203.0.113.10') {
  const url = new URL(`https://reviewhub-8lg.pages.dev${path}`);
  const request = new Request(url.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://reviewhub-8lg.pages.dev',
      'CF-Connecting-IP': ip,
    },
    body: JSON.stringify(body),
  });
  return { request, env, requestId: crypto.randomUUID(), params: {}, url };
}

async function seedUser(sqlite, overrides = {}) {
  const id = overrides.id ?? crypto.randomUUID();
  const password = overrides.password ?? 'OriginalPass123!';
  const pepper = overrides.pepper === undefined ? BASE_ENV.PASSWORD_PEPPER : overrides.pepper;
  const hash =
    overrides.password_hash ??
    (overrides.legacy
      ? await hashPassword(password, pepper ?? undefined)
      : await hashPasswordVersioned(password, pepper, overrides.version ?? 'p1'));

  sqlite
    .prepare(
      `INSERT INTO users (id, name, username, email, password_hash, role, email_verified, account_status, failed_login_attempts, locked_until)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      overrides.name ?? 'Test User',
      overrides.username ?? `user_${id.slice(0, 8)}`,
      overrides.email ?? 'user@gmail.com',
      hash,
      overrides.role ?? 'user',
      overrides.email_verified ?? 0,
      overrides.account_status ?? 'active',
      overrides.failed_login_attempts ?? 0,
      overrides.locked_until ?? null,
    );
  return { id, password, hash };
}

test('Frontend validators & pre-React fragment token scrubbing reject ?token= and scrub URL', () => {
  assert.equal(
    validateForgotPasswordSubmission({
      email: 'bad',
      turnstileSiteKey: 'site_key',
      turnstileToken: 'ts_tok',
    }).ok,
    false,
  );
  assert.equal(
    validateResetPasswordSubmission({
      token: 'short',
      password: 'NewPassword123!',
      confirmPassword: 'NewPassword123!',
      turnstileSiteKey: 'site_key',
      turnstileToken: 'ts_tok',
    }).ok,
    false,
  );

  const validTok = 'a'.repeat(43);
  globalThis.window = {
    location: {
      pathname: '/reset-password',
      search: '?token=leaked_query_token',
      hash: `#token=${validTok}`,
    },
    history: {
      replaceState() {
        globalThis.window.location.search = '';
        globalThis.window.location.hash = '';
      },
    },
  };

  try {
    clearCapturedResetToken();
    captureAndScrubResetTokenFromUrl();
    const state = getCapturedResetTokenState();
    assert.equal(state.token, validTok);
    assert.equal(state.queryTokenRejected, true);
    assert.equal(globalThis.window.location.hash, '');
    assert.equal(globalThis.window.location.search, '');
  } finally {
    clearCapturedResetToken();
    delete globalThis.window;
  }
});

test('Brevo error classification handles rejection, 429 burst, quota, 408, 5xx & timeout', async () => {
  const cfg = validateEmailServiceConfig(BASE_ENV);
  const sample = { toEmail: 'u@gmail.com', toName: 'U', rawToken: 'x'.repeat(43) };

  assert.equal(
    (await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('{}', { status: 201 }))).outcome,
    'sent',
  );
  assert.equal(
    (await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('{}', { status: 400 }))).outcome,
    'confirmed_rejection',
  );
  assert.equal(
    (await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('{"code":"too_many_requests"}', { status: 429 }))).outcome,
    'rate_limited_429',
  );
  assert.equal(
    (await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('{"message":"daily limit exceeded"}', { status: 429 }))).outcome,
    'daily_quota_exhausted',
  );
  assert.equal(
    (await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('', { status: 408 }))).outcome,
    'timeout_408',
  );
  assert.equal(
    (await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('', { status: 503 }))).outcome,
    'upstream_5xx',
  );
  assert.equal(
    (
      await sendPasswordResetEmailViaBrevo(cfg, sample, async () => {
        throw new Error('AbortError');
      })
    ).outcome,
    'network_timeout',
  );
});

test(
  'Migration 0003 idempotently backfills security_events retention_until and preserves non-NULL values',
  { skip: DatabaseSync === null },
  async () => {
    const sqlite = createBaseSchemaSqlite();
    const oldTs = '2026-01-01T00:00:00.000Z';

    sqlite.exec(`
      INSERT INTO security_events (id, event_type, severity, created_at) VALUES
        ('ev-crit', 'ACCOUNT_LOCKED_15M', 'high', '${oldTs}'),
        ('ev-med', 'PASSWORD_RESET_RATE_LIMITED', 'medium', '${oldTs}'),
        ('ev-low', 'LOGIN_FAILED', 'low', '${oldTs}'),
        ('ev-unk-info', 'UNKNOWN_CUSTOM_EVT', 'info', '${oldTs}'),
        ('ev-unk-crit', 'UNKNOWN_CUSTOM_CRIT', 'critical', '${oldTs}');
    `);

    sqlite.exec(MIGRATION_0003);

    const rows = Object.fromEntries(
      sqlite
        .prepare(`SELECT id, retention_until FROM security_events`)
        .all()
        .map((r) => [r.id, r.retention_until]),
    );

    assert.equal(rows['ev-crit'], '2026-06-30T00:00:00.000Z'); // +180d
    assert.equal(rows['ev-med'], '2026-04-01T00:00:00.000Z'); // +90d
    assert.equal(rows['ev-low'], '2026-01-31T00:00:00.000Z'); // +30d
    assert.equal(rows['ev-unk-info'], '2026-04-01T00:00:00.000Z'); // unknown info -> 90d
    assert.equal(rows['ev-unk-crit'], '2026-06-30T00:00:00.000Z'); // unknown critical -> 180d

    // Existing non-NULL retention_until must be preserved when backfill runs again
    sqlite
      .prepare(`INSERT INTO security_events (id, event_type, severity, created_at, retention_until) VALUES ('ev-keep', 'LOGIN_FAILED', 'low', ?, '2035-01-01T00:00:00.000Z')`)
      .run(oldTs);

    const backfillSql = MIGRATION_0003.slice(
      MIGRATION_0003.indexOf('UPDATE security_events'),
      MIGRATION_0003.indexOf('CREATE INDEX IF NOT EXISTS idx_security_events_retention'),
    );
    const rerun = sqlite.prepare(backfillSql).run();
    assert.equal(rerun.changes, 0);

    const kept = sqlite.prepare(`SELECT retention_until FROM security_events WHERE id = 'ev-keep'`).get();
    assert.equal(kept.retention_until, '2035-01-01T00:00:00.000Z');

    // Backfilled expired rows clean up properly via DB time
    const { db } = wrapSqliteAsD1(sqlite);
    const cleaned = await cleanupExpiredSecurityEventsBounded(db);
    assert.equal(cleaned.deletedCount, 5);
    assert.ok(sqlite.prepare(`SELECT id FROM security_events WHERE id = 'ev-keep'`).get());

    // DB-time retention calculation check
    assert.equal(getSecurityEventRetentionModifier('UNKNOWN_EVT', 'info'), '+90 days');
    assert.equal(getSecurityEventRetentionModifier('UNKNOWN_EVT', 'critical'), '+180 days');
    await recordSecurityEvent(db, { eventType: 'LOGIN_SUCCEEDED', severity: 'info' });
    const freshEv = sqlite
      .prepare(`SELECT retention_until FROM security_events WHERE event_type = 'LOGIN_SUCCEEDED' LIMIT 1`)
      .get();
    assert.match(freshEv.retention_until, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  },
);

test(
  'SQLite/D1 security corrections: no unpeppered fallback, p1/p2 compat, DB lockout, CAS race, reset & HMAC rotation',
  { skip: DatabaseSync === null },
  async () => {
    const sqlite = createBaseSchemaSqlite();
    sqlite.exec(MIGRATION_0003);
    const { db, setInjectedSqlError } = wrapSqliteAsD1(sqlite);
    const passTurnstile = async () => {};

    // 1. Unpeppered fallback MUST be rejected; legacy with historical pepper accepted; p1->p2 compatible
    const uUnpeppered = await seedUser(sqlite, {
      email: 'unpeppered@gmail.com',
      legacy: true,
      pepper: null,
    });
    await assert.rejects(
      () =>
        authenticateCredentialsWithLockout(
          db,
          { ...BASE_ENV, ALLOW_LEGACY_UNPEPPERED_LOGIN: 'true' },
          'unpeppered@gmail.com',
          uUnpeppered.password,
          '203.0.113.10',
          '/api/v1/auth/login',
        ),
      (err) => err.status === 401,
    );

    const uLegacyPeppered = await seedUser(sqlite, {
      email: 'legacypep@gmail.com',
      legacy: true,
      pepper: BASE_ENV.PASSWORD_PEPPER,
    });
    // Missing pepper fails closed 503 without incrementing failed_login_attempts
    await assert.rejects(
      () =>
        authenticateCredentialsWithLockout(
          db,
          { ...BASE_ENV, PASSWORD_PEPPER: '' },
          'legacypep@gmail.com',
          uLegacyPeppered.password,
          '203.0.113.10',
          '/api/v1/auth/login',
        ),
      (err) => err.status === 503,
    );
    assert.equal(
      sqlite.prepare(`SELECT failed_login_attempts FROM users WHERE id = ?`).get(uLegacyPeppered.id)
        .failed_login_attempts,
      0,
    );

    // Valid historical pepper upgrades legacy -> p1, then p1 -> p2
    const legAuth = await authenticateCredentialsWithLockout(
      db,
      BASE_ENV,
      'legacypep@gmail.com',
      uLegacyPeppered.password,
      '203.0.113.10',
      '/api/v1/auth/login',
    );
    assert.ok(legAuth.verifiedPasswordHash.startsWith('pbkdf2_sha256_p1$'));

    const p2Auth = await authenticateCredentialsWithLockout(
      db,
      { ...BASE_ENV, PASSWORD_PEPPER_ACTIVE_VERSION: 'p2' },
      'legacypep@gmail.com',
      uLegacyPeppered.password,
      '203.0.113.10',
      '/api/v1/auth/login',
    );
    assert.ok(p2Auth.verifiedPasswordHash.startsWith('pbkdf2_sha256_p2$'));

    // Canary mismatch fails closed 503 with 0 failed_login_attempts increment
    await seedInitialPepperCanaryOnce(db, uLegacyPeppered.id, BASE_ENV.PASSWORD_PEPPER);
    await assert.rejects(
      () =>
        authenticateCredentialsWithLockout(
          db,
          { ...BASE_ENV, PASSWORD_PEPPER: 'wrong_pepper_0123456789abcdef' },
          'legacypep@gmail.com',
          uLegacyPeppered.password,
          '203.0.113.10',
          '/api/v1/auth/login',
        ),
      (err) => err.status === 503,
    );

    // 2. DB-time login lockout: active lock cannot be bypassed even with correct password
    const uLocked = await seedUser(sqlite, {
      email: 'locked@gmail.com',
      failed_login_attempts: 5,
      locked_until: '2099-01-01T00:00:00.000Z',
    });
    await assert.rejects(
      () =>
        authenticateCredentialsWithLockout(
          db,
          BASE_ENV,
          'locked@gmail.com',
          uLocked.password,
          '203.0.113.10',
          '/api/v1/auth/login',
        ),
      (err) => err.status === 401,
    );
    assert.equal(await clearFailedLoginIfUnlocked(db, uLocked.id, uLocked.hash), false);

    // Expired lock and NULL lock both clear cleanly
    const uExpiredLock = await seedUser(sqlite, {
      email: 'expiredlock@gmail.com',
      failed_login_attempts: 5,
      locked_until: '2020-01-01T00:00:00.000Z',
    });
    const expAuth = await authenticateCredentialsWithLockout(
      db,
      BASE_ENV,
      'expiredlock@gmail.com',
      uExpiredLock.password,
      '203.0.113.10',
      '/api/v1/auth/login',
    );
    assert.equal(expAuth.verifiedPasswordHash, uExpiredLock.hash);

    // 3. Reset + Session revocation + Crash recovery + S0/S1 conflict + SQL rollback
    const uReset = await seedUser(sqlite, { email: 'reset@gmail.com' });
    sqlite
      .prepare(`INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ('s-old', ?, 'h-old', '2099-01-01T00:00:00.000Z')`)
      .run(uReset.id);

    let tok = null;
    await processForgotPassword(
      makeCtx('/api/v1/auth/forgot-password', { email: 'reset@gmail.com', turnstileToken: 'ok' }),
      db,
      {
        verifyTurnstile: passTurnstile,
        sendEmail: async (_c, input) => {
          tok = input.rawToken;
          return { outcome: 'sent' };
        },
      },
    );
    await processResetPassword(
      makeCtx('/api/v1/auth/reset-password', {
        token: tok,
        password: 'NewResetPass123!',
        turnstileToken: 'ok',
      }),
      db,
      { verifyTurnstile: passTurnstile },
    );
    assert.equal(
      sqlite.prepare(`SELECT revoke_reason FROM sessions WHERE id = 's-old'`).get().revoke_reason,
      'password_reset',
    );

    // S0=1 / S1=0 CAS conflict & SQL error rollback
    const rawRb = 'r'.repeat(43);
    sqlite
      .prepare(`INSERT INTO password_resets (id, user_id, token_hash, expires_at) VALUES ('pr-rb', ?, ?, '2099-01-01T00:00:00.000Z')`)
      .run(uReset.id, await sha256Hex(rawRb));
    setInjectedSqlError('UPDATE sessions');
    await assert.rejects(() =>
      processResetPassword(
        makeCtx('/api/v1/auth/reset-password', {
          token: rawRb,
          password: 'AnotherPass123!',
          turnstileToken: 'ok',
        }),
        db,
        { verifyTurnstile: passTurnstile },
      ),
    );
    setInjectedSqlError(null);
    assert.equal(
      sqlite.prepare(`SELECT used_at FROM password_resets WHERE id = 'pr-rb'`).get().used_at,
      null,
    );

    // Zero-row clearFailedLoginIfUnlocked prevents insertSession
    sqlite.prepare(`UPDATE users SET password_hash = 'changed_mid_login' WHERE id = ?`).run(uReset.id);
    assert.equal(await clearFailedLoginIfUnlocked(db, uReset.id, uReset.hash), false);
    assert.equal(
      await insertSession(db, {
        id: 's-stale',
        userId: uReset.id,
        verifiedPasswordHash: uReset.hash,
        tokenHash: 'th-stale',
        ipAddress: '203.0.113.10',
        userAgentSummary: 'ua',
        expiresAt: '2099-01-01T00:00:00.000Z',
      }),
      false,
    );

    // 4. Mixed-version HMAC rotation drain, Old/New Worker overlap & active reset_lock protection
    const ipOverlap = '198.51.100.88';
    for (let i = 0; i < 5; i += 1) {
      await processForgotPassword(
        makeCtx('/api/v1/auth/forgot-password', { email: `ov${i}@gmail.com`, turnstileToken: 'ok' }, BASE_ENV, ipOverlap),
        db,
        { verifyTurnstile: passTurnstile },
      );
    }

    // Stage 1: Activate D1 Drain Gate -> BOTH Old (k1) and New (k2) Workers fail closed 503
    await setHmacRotationDrainState(db, {
      activeKeyVersion: 'k2',
      previousKeyVersion: 'k1',
      drainSeconds: 60,
      actorAdminId: uReset.id,
    });

    const newEnvK2 = {
      ...BASE_ENV,
      RATE_LIMIT_HMAC_SECRET: 'hmac_secret_v2_new_0123456789abcdef',
      RATE_LIMIT_HMAC_SECRET_PREVIOUS: BASE_ENV.RATE_LIMIT_HMAC_SECRET,
      RATE_LIMIT_ROTATION_ACTIVE: 'true',
      RATE_LIMIT_KEY_VERSION: 'k2',
    };

    await assert.rejects(
      () =>
        processForgotPassword(
          makeCtx('/api/v1/auth/forgot-password', { email: 'drain1@gmail.com', turnstileToken: 'ok' }, BASE_ENV, '198.51.100.99'),
          db,
          { verifyTurnstile: passTurnstile },
        ),
      (err) => err.status === 503,
    );
    await assert.rejects(
      () =>
        processForgotPassword(
          makeCtx('/api/v1/auth/forgot-password', { email: 'drain2@gmail.com', turnstileToken: 'ok' }, newEnvK2, '198.51.100.99'),
          db,
          { verifyTurnstile: passTurnstile },
        ),
      (err) => err.status === 503,
    );

    // After drain expires: Old Worker (k1) STILL blocked 503 (version mismatch), New Worker (k2) proceeds & enforces k1 IP block
    await setHmacRotationDrainState(db, {
      activeKeyVersion: 'k2',
      previousKeyVersion: 'k1',
      drainSeconds: 0,
      actorAdminId: uReset.id,
    });

    await assert.rejects(
      () =>
        processForgotPassword(
          makeCtx('/api/v1/auth/forgot-password', { email: 'oldworker@gmail.com', turnstileToken: 'ok' }, BASE_ENV, '198.51.100.99'),
          db,
          { verifyTurnstile: passTurnstile },
        ),
      (err) => err.status === 503,
    );

    // New Worker k2 honors existing k1 IP block on 198.51.100.88 (429)
    await assert.rejects(
      () =>
        processForgotPassword(
          makeCtx('/api/v1/auth/forgot-password', { email: 'ov6@gmail.com', turnstileToken: 'ok' }, newEnvK2, ipOverlap),
          db,
          { verifyTurnstile: passTurnstile },
        ),
      (err) => err.status === 429,
    );

    // Active reset_lock under k1 blocks New Worker k2 with 409 Conflict
    const k1Secrets = validateHmacSecrets(BASE_ENV);
    const k2Secrets = validateHmacSecrets(newEnvK2);
    const lockK1 = await acquirePerUserResetLockOrThrow(db, k1Secrets, uReset.id);
    await assert.rejects(
      () => acquirePerUserResetLockOrThrow(db, k2Secrets, uReset.id),
      (err) => err.status === 409,
    );
    await releasePerUserResetLockIfOwner(db, lockK1.lockKeyUsed, lockK1.lockOwnerId);

    // Active reset_lock is never deleted by bounded rate-limit cleanup
    const activeK2Lock = await acquirePerUserResetLockOrThrow(db, k2Secrets, uReset.id);
    await cleanupExpiredRateLimitsBounded(db);
    assert.ok(
      sqlite
        .prepare(`SELECT id FROM rate_limits WHERE identifier_type = 'reset_lock' AND id = ?`)
        .get(activeK2Lock.lockOwnerId),
    );
    await releasePerUserResetLockIfOwner(db, activeK2Lock.lockKeyUsed, activeK2Lock.lockOwnerId);
  },
);
