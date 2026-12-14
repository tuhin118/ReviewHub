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
} from '../backend/db/queries/rateLimit.queries.ts';
import {
  cleanupExpiredSecurityEventsBounded,
  computeSecurityEventRetentionUntil,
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

function createTestD1() {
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
  sqlite.exec(MIGRATION_0003);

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
        _sql: sql,
        _getParams: () => boundParams,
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
  const forgotBad = validateForgotPasswordSubmission({
    email: 'invalid',
    turnstileSiteKey: 'site_key',
    turnstileToken: 'ts_tok',
  });
  assert.equal(forgotBad.ok, false);

  const resetBad = validateResetPasswordSubmission({
    token: 'short',
    password: 'NewPassword123!',
    confirmPassword: 'NewPassword123!',
    turnstileSiteKey: 'site_key',
    turnstileToken: 'ts_tok',
  });
  assert.equal(resetBad.ok, false);

  const validTok = 'a'.repeat(43);
  let replacedPath = null;
  globalThis.window = {
    location: {
      pathname: '/reset-password',
      search: '?token=leaked_query_token',
      hash: `#token=${validTok}`,
    },
    history: {
      replaceState(_s, _t, nextPath) {
        replacedPath = nextPath;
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
    assert.equal(replacedPath, '/reset-password');
    assert.equal(globalThis.window.location.hash, '');
    assert.equal(globalThis.window.location.search, '');
  } finally {
    clearCapturedResetToken();
    delete globalThis.window;
  }
});

test('Brevo error classification handles rejection, 429 burst, quota, 408, 5xx & timeout', async () => {
  const cfg = validateEmailServiceConfig(BASE_ENV);

  const rSent = await sendPasswordResetEmailViaBrevo(
    cfg,
    { toEmail: 'u@gmail.com', toName: 'U', rawToken: 'x'.repeat(43) },
    async () => new Response('{}', { status: 201 }),
  );
  assert.equal(rSent.outcome, 'sent');

  const rReject = await sendPasswordResetEmailViaBrevo(
    cfg,
    { toEmail: 'u@gmail.com', toName: 'U', rawToken: 'x'.repeat(43) },
    async () => new Response('{"code":"invalid_parameter"}', { status: 400 }),
  );
  assert.equal(rReject.outcome, 'confirmed_rejection');

  const rBurst = await sendPasswordResetEmailViaBrevo(
    cfg,
    { toEmail: 'u@gmail.com', toName: 'U', rawToken: 'x'.repeat(43) },
    async () => new Response('{"code":"too_many_requests"}', { status: 429 }),
  );
  assert.equal(rBurst.outcome, 'rate_limited_429');

  const rQuota = await sendPasswordResetEmailViaBrevo(
    cfg,
    { toEmail: 'u@gmail.com', toName: 'U', rawToken: 'x'.repeat(43) },
    async () => new Response('{"message":"daily limit exceeded"}', { status: 429 }),
  );
  assert.equal(rQuota.outcome, 'daily_quota_exhausted');

  const r408 = await sendPasswordResetEmailViaBrevo(
    cfg,
    { toEmail: 'u@gmail.com', toName: 'U', rawToken: 'x'.repeat(43) },
    async () => new Response('', { status: 408 }),
  );
  assert.equal(r408.outcome, 'timeout_408');

  const r503 = await sendPasswordResetEmailViaBrevo(
    cfg,
    { toEmail: 'u@gmail.com', toName: 'U', rawToken: 'x'.repeat(43) },
    async () => new Response('', { status: 503 }),
  );
  assert.equal(r503.outcome, 'upstream_5xx');

  const rNet = await sendPasswordResetEmailViaBrevo(
    cfg,
    { toEmail: 'u@gmail.com', toName: 'U', rawToken: 'x'.repeat(43) },
    async () => {
      throw new Error('AbortError');
    },
  );
  assert.equal(rNet.outcome, 'network_timeout');
});

test(
  'SQLite/D1 full integration: reset, crash recovery, S0/S1 & rollback, login race, pepper canary, rate limits & retention',
  { skip: DatabaseSync === null },
  async () => {
    const { sqlite, db, setInjectedSqlError } = createTestD1();
    const passTurnstile = async () => {};

    // 1. Successful forgot-password + reset-password + session revocation + single-use
    const u1 = await seedUser(sqlite, {
      email: 'alice@gmail.com',
      failed_login_attempts: 3,
      locked_until: '2020-01-01T00:00:00.000Z',
    });
    sqlite
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)`,
      )
      .run('sess-old-1', u1.id, 'old_tok_hash_1', '2099-01-01T00:00:00.000Z');

    let capturedToken = null;
    const forgotRes = await processForgotPassword(
      makeCtx('/api/v1/auth/forgot-password', {
        email: 'alice@gmail.com',
        turnstileToken: 'ok',
      }),
      db,
      {
        verifyTurnstile: passTurnstile,
        sendEmail: async (_cfg, input) => {
          capturedToken = input.rawToken;
          return { outcome: 'sent' };
        },
      },
    );
    assert.equal(forgotRes.requested, true);
    assert.ok(capturedToken && capturedToken.length >= 32);

    const resetRes = await processResetPassword(
      makeCtx('/api/v1/auth/reset-password', {
        token: capturedToken,
        password: 'NewStrongPassword123!',
        turnstileToken: 'ok',
      }),
      db,
      { verifyTurnstile: passTurnstile },
    );
    assert.deepEqual(resetRes, { reset: true, requiresLogin: true });

    const aliceAfter = sqlite.prepare(`SELECT * FROM users WHERE id = ?`).get(u1.id);
    assert.equal(aliceAfter.email_verified, 1);
    assert.equal(aliceAfter.failed_login_attempts, 0);
    assert.equal(aliceAfter.locked_until, null);
    assert.ok(aliceAfter.password_hash.startsWith('pbkdf2_sha256_p1$'));
    assert.equal(
      await verifyPassword('NewStrongPassword123!', aliceAfter.password_hash, BASE_ENV.PASSWORD_PEPPER),
      true,
    );

    const oldSess = sqlite.prepare(`SELECT revoked_at, revoke_reason FROM sessions WHERE id = ?`).get('sess-old-1');
    assert.ok(oldSess.revoked_at !== null);
    assert.equal(oldSess.revoke_reason, 'password_reset');

    // Reused token rejected
    await assert.rejects(
      () =>
        processResetPassword(
          makeCtx('/api/v1/auth/reset-password', {
            token: capturedToken,
            password: 'AnotherPassword123!',
            turnstileToken: 'ok',
          }),
          db,
          { verifyTurnstile: passTurnstile },
        ),
      (err) => err.status === 400,
    );

    // 2. Worker crash & 30s lease/claim recovery + stale lock protection
    const u2 = await seedUser(sqlite, { email: 'bob@gmail.com' });
    const rawCrashTok = 'c'.repeat(43);
    const hashCrashTok = await sha256Hex(rawCrashTok);
    sqlite
      .prepare(
        `INSERT INTO password_resets (id, user_id, token_hash, expires_at, claimed_by, claimed_until)
         VALUES (?, ?, ?, '2099-01-01T00:00:00.000Z', 'crashed_worker', '2020-01-01T00:00:00.000Z')`,
      )
      .run('pr-crash-1', u2.id, hashCrashTok);

    const secrets = validateHmacSecrets(BASE_ENV);
    const lockHmac = await hmacSha256Hex(
      secrets.currentSecret,
      `rl:v1:password_reset:user_lock:${u2.id}`,
    );
    sqlite
      .prepare(
        `INSERT INTO rate_limits (id, identifier_hash, identifier_type, window_started_at, request_count, blocked_until)
         VALUES ('crashed_worker', ?, 'reset_lock', '2020-01-01T00:00:00.000Z', 1, '2020-01-01T00:00:30.000Z')`,
      )
      .run(lockHmac);

    const recovered = await processResetPassword(
      makeCtx('/api/v1/auth/reset-password', {
        token: rawCrashTok,
        password: 'RecoveredPass123!',
        turnstileToken: 'ok',
      }),
      db,
      { verifyTurnstile: passTurnstile },
    );
    assert.equal(recovered.reset, true);

    // Stale worker cannot release new owner's lock
    const activeLock = await acquirePerUserResetLockOrThrow(db, secrets, u2.id);
    const staleDeleted = await releasePerUserResetLockIfOwner(
      db,
      activeLock.lockKeyUsed,
      'stale_worker_id',
    );
    assert.equal(staleDeleted, false);
    await releasePerUserResetLockIfOwner(db, activeLock.lockKeyUsed, activeLock.lockOwnerId);

    // 3. S0=1 / S1=0 CAS conflict vs SQL error full rollback
    const u3 = await seedUser(sqlite, { email: 'cas@gmail.com' });
    const rawCasTok = 'd'.repeat(43);
    const hashCasTok = await sha256Hex(rawCasTok);
    sqlite
      .prepare(
        `INSERT INTO password_resets (id, user_id, token_hash, expires_at, claimed_by, claimed_until)
         VALUES (?, ?, ?, '2099-01-01T00:00:00.000Z', 'owner_cas', '2099-01-01T00:00:00.000Z')`,
      )
      .run('pr-cas-1', u3.id, hashCasTok);
    sqlite
      .prepare(
        `INSERT INTO rate_limits (id, identifier_hash, identifier_type, window_started_at, request_count, blocked_until)
         VALUES ('owner_cas', ?, 'reset_lock', '2026-01-01T00:00:00.000Z', 1, '2099-01-01T00:00:00.000Z')`,
      )
      .run(
        await hmacSha256Hex(secrets.currentSecret, `rl:v1:password_reset:user_lock:${u3.id}`),
      );

    const casConflict = await completePasswordResetStepB(db, {
      tokenId: 'pr-cas-1',
      userId: u3.id,
      tokenHash: hashCasTok,
      lockKeyUsed: await hmacSha256Hex(
        secrets.currentSecret,
        `rl:v1:password_reset:user_lock:${u3.id}`,
      ),
      lockOwnerId: 'owner_cas',
      expectedPasswordHash: 'stale_hash_mismatch',
      expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
      newPasswordHash: 'pbkdf2_sha256_p1$100000$x$y',
    });
    assert.equal(casConflict.consumed, true);
    assert.equal(casConflict.updatedUser, false);
    assert.equal(casConflict.revokedSessions, 0);

    // Mid-batch SQL error rolls back S0 AND S1
    const rawRollbackTok = 'e'.repeat(43);
    const hashRollbackTok = await sha256Hex(rawRollbackTok);
    sqlite
      .prepare(
        `INSERT INTO password_resets (id, user_id, token_hash, expires_at)
         VALUES ('pr-rb-1', ?, ?, '2099-01-01T00:00:00.000Z')`,
      )
      .run(u3.id, hashRollbackTok);

    setInjectedSqlError('UPDATE sessions');
    await assert.rejects(() =>
      processResetPassword(
        makeCtx('/api/v1/auth/reset-password', {
          token: rawRollbackTok,
          password: 'RollbackPass123!',
          turnstileToken: 'ok',
        }),
        db,
        { verifyTurnstile: passTurnstile },
      ),
    );
    setInjectedSqlError(null);
    const rbTokenRow = sqlite
      .prepare(`SELECT used_at FROM password_resets WHERE id = 'pr-rb-1'`)
      .get();
    assert.equal(rbTokenRow.used_at, null);

    // 4. Login vs Reset race, NULL/expired/active lock & Login conditional session insert
    const u4 = await seedUser(sqlite, {
      email: 'race@gmail.com',
      locked_until: null,
      failed_login_attempts: 2,
    });
    const authRes = await authenticateCredentialsWithLockout(
      db,
      BASE_ENV,
      'race@gmail.com',
      u4.password,
      '203.0.113.10',
      '/api/v1/auth/login',
    );
    assert.equal(authRes.verifiedPasswordHash, u4.hash);

    // Simulate concurrent reset changing hash before insertSession
    sqlite
      .prepare(`UPDATE users SET password_hash = 'new_reset_hash' WHERE id = ?`)
      .run(u4.id);

    const staleCleared = await clearFailedLoginIfUnlocked(db, u4.id, u4.hash);
    assert.equal(staleCleared, false);

    const staleSessionCreated = await insertSession(db, {
      id: 'sess-stale',
      userId: u4.id,
      verifiedPasswordHash: u4.hash,
      tokenHash: 'stale_sess_hash',
      ipAddress: '203.0.113.10',
      userAgentSummary: 'test',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    assert.equal(staleSessionCreated, false);

    // NULL lock clears cleanly and active login ban blocks insertSession
    const u5 = await seedUser(sqlite, { email: 'ban@gmail.com', locked_until: null });
    assert.equal(await clearFailedLoginIfUnlocked(db, u5.id, u5.hash), true);
    sqlite
      .prepare(
        `INSERT INTO user_bans (id, user_id, ban_type, is_permanent) VALUES ('ban-1', ?, 'login', 1)`,
      )
      .run(u5.id);
    assert.equal(
      await insertSession(db, {
        id: 'sess-banned',
        userId: u5.id,
        verifiedPasswordHash: u5.hash,
        tokenHash: 'banned_sess_hash',
        ipAddress: '203.0.113.10',
        userAgentSummary: 'test',
        expiresAt: '2099-01-01T00:00:00.000Z',
      }),
      false,
    );

    // 5. Legacy hash upgrade + Pepper Canary mismatch (503, zero lockout increment)
    const uLegacy = await seedUser(sqlite, { email: 'legacy@gmail.com', legacy: true });
    await seedInitialPepperCanaryOnce(db, u1.id, BASE_ENV.PASSWORD_PEPPER);

    const legacyLogin = await authenticateCredentialsWithLockout(
      db,
      BASE_ENV,
      'legacy@gmail.com',
      uLegacy.password,
      '203.0.113.10',
      '/api/v1/auth/login',
    );
    assert.ok(legacyLogin.verifiedPasswordHash.startsWith('pbkdf2_sha256_p1$'));

    await assert.rejects(
      () =>
        authenticateCredentialsWithLockout(
          db,
          { ...BASE_ENV, PASSWORD_PEPPER: 'wrong_pepper_0123456789abcdef' },
          'legacy@gmail.com',
          uLegacy.password,
          '203.0.113.10',
          '/api/v1/auth/login',
        ),
      (err) => err.status === 503,
    );
    const legacyAfterCanaryFail = sqlite
      .prepare(`SELECT failed_login_attempts FROM users WHERE id = ?`)
      .get(uLegacy.id);
    assert.equal(legacyAfterCanaryFail.failed_login_attempts, 0);

    // 6. Rate limits, Mixed-Version HMAC rotation, Global 250 cap & Cleanup protection
    const ipTest = '198.51.100.77';
    for (let i = 0; i < 5; i += 1) {
      const r = await processForgotPassword(
        makeCtx(
          '/api/v1/auth/forgot-password',
          { email: `unknown${i}@gmail.com`, turnstileToken: 'ok' },
          BASE_ENV,
          ipTest,
        ),
        db,
        { verifyTurnstile: passTurnstile },
      );
      assert.equal(r.requested, true);
    }

    // 6th request from same IP blocked 429; during rotation with PREVIOUS secret, block persists!
    const rotatingEnv = {
      ...BASE_ENV,
      RATE_LIMIT_HMAC_SECRET: 'hmac_secret_v2_new_0123456789abcdef',
      RATE_LIMIT_HMAC_SECRET_PREVIOUS: BASE_ENV.RATE_LIMIT_HMAC_SECRET,
      RATE_LIMIT_ROTATION_ACTIVE: 'true',
      RATE_LIMIT_KEY_VERSION: 'k2',
    };

    await assert.rejects(
      () =>
        processForgotPassword(
          makeCtx(
            '/api/v1/auth/forgot-password',
            { email: 'unknown99@gmail.com', turnstileToken: 'ok' },
            rotatingEnv,
            ipTest,
          ),
          db,
          { verifyTurnstile: passTurnstile },
        ),
      (err) => err.status === 429,
    );

    // Invalid rotation config fails closed 503
    assert.throws(
      () =>
        validateHmacSecrets({
          ...BASE_ENV,
          RATE_LIMIT_ROTATION_ACTIVE: 'true',
          RATE_LIMIT_HMAC_SECRET_PREVIOUS: 'short',
        }),
      (err) => err.status === 503,
    );

    // Cleanup preserves today's global row and removes expired rows
    sqlite
      .prepare(
        `INSERT INTO rate_limits (id, identifier_hash, identifier_type, window_started_at, request_count, blocked_until)
         VALUES ('gl-today', ('brevo_reset_day:' || strftime('%Y-%m-%d', 'now')), 'global', strftime('%Y-%m-%dT00:00:00.000Z', 'now'), 10, strftime('%Y-%m-%dT00:00:00.000Z', 'now', '+1 day'))`,
      )
      .run();
    sqlite
      .prepare(
        `INSERT INTO rate_limits (id, identifier_hash, identifier_type, window_started_at, request_count, blocked_until)
         VALUES ('ip-old', 'old_hash_123', 'ip', '2020-01-01T00:00:00.000Z', 2, '2020-01-01T00:15:00.000Z')`,
      )
      .run();

    const rlDeleted = await cleanupExpiredRateLimitsBounded(db);
    assert.equal(rlDeleted, 1);
    assert.ok(sqlite.prepare(`SELECT id FROM rate_limits WHERE id = 'gl-today'`).get());

    // Security event retention tiers & cleanup
    const unkHigh = computeSecurityEventRetentionUntil('CUSTOM_UNKNOWN_EVT', 'high', 0);
    const unkInfo = computeSecurityEventRetentionUntil('CUSTOM_UNKNOWN_EVT', 'info', 0);
    assert.equal(unkHigh, new Date(180 * 86400_000).toISOString());
    assert.equal(unkInfo, new Date(90 * 86400_000).toISOString());

    sqlite
      .prepare(
        `INSERT INTO security_events (id, event_type, severity, retention_until) VALUES ('se-exp', 'LOGIN_FAILED', 'low', '2020-01-01T00:00:00.000Z')`,
      )
      .run();
    const seCleanup = await cleanupExpiredSecurityEventsBounded(db);
    assert.equal(seCleanup.deletedCount, 1);

    // Verify EXPLAIN QUERY PLAN uses cleanup indexes
    const rlPlan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN SELECT id FROM rate_limits WHERE window_started_at < '2025-01-01T00:00:00.000Z' LIMIT 100`,
      )
      .all();
    assert.ok(JSON.stringify(rlPlan).includes('idx_rate_limits_cleanup'));

    const sePlan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN SELECT id FROM security_events WHERE retention_until IS NOT NULL AND retention_until < '2025-01-01T00:00:00.000Z' LIMIT 200`,
      )
      .all();
    assert.ok(JSON.stringify(sePlan).includes('idx_security_events_retention'));
  },
);
