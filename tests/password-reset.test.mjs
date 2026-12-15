import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createDbClient } from '../backend/db/client.ts';
import {
  clearFailedLoginIfUnlocked,
  insertSession,
} from '../backend/db/queries/auth.queries.ts';
import {
  cleanupExpiredRateLimitsBounded,
  releasePerUserResetLockIfOwner,
} from '../backend/db/queries/rateLimit.queries.ts';
import {
  cleanupExpiredSecurityEventsBounded,
  getSecurityEventRetentionModifier,
  recordSecurityEvent,
} from '../backend/db/queries/security.queries.ts';
import {
  hashPassword,
  hashPasswordVersioned,
  sha256Hex,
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
  activateHmacKeyCutover,
  enforceHmacRotationGate,
  finalizeHmacRotationState,
  startBridgeBackedHmacRotationDrain,
  SUPPORTED_HMAC_BRIDGE_VERSION,
  validateHmacSecrets,
  verifyBridgeDeploymentReady,
  verifyDrainCompletedForCutover,
  verifySafeToFinalizeHmacRotation,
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
  HMAC_ROTATION_BRIDGE_VERSION: SUPPORTED_HMAC_BRIDGE_VERSION,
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
          return sqlite.prepare(sql).get(...boundParams) ?? null;
        },
        async all() {
          return {
            success: true,
            results: sqlite.prepare(sql).all(...boundParams),
            meta: { changes: 0 },
          };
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
        for (const st of statements) out.push(await st.run());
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

test('authLogic.ts unused-import regression & reset fragment scrubbing', () => {
  const authLogicSource = readFileSync(
    new URL('../src/lib/authLogic.ts', import.meta.url),
    'utf8',
  );
  assert.equal(authLogicSource.includes('AuthForgotPasswordData'), false);
  assert.equal(authLogicSource.includes('AuthResetPasswordData'), false);
  assert.equal(authLogicSource.includes('@ts-ignore'), false);
  assert.equal(authLogicSource.includes('@ts-nocheck'), false);
  assert.equal(/: any\b/.test(authLogicSource), false);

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

test('public/sw.js bypasses /reset-password, auth routes, /api/v1/* & preserves static caching', async () => {
  const swSource = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  const listeners = new Map();
  const cacheStats = { match: 0, open: 0, put: 0 };

  const mockCache = {
    async addAll() {},
    async match() {
      cacheStats.match += 1;
      return undefined;
    },
    async put() {
      cacheStats.put += 1;
    },
  };

  const sandbox = {
    URL,
    Response,
    Promise,
    self: {
      location: { origin: 'https://reviewhub-8lg.pages.dev' },
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      skipWaiting() {},
      clients: { claim() {} },
    },
    caches: {
      async open() {
        cacheStats.open += 1;
        return mockCache;
      },
      async match() {
        cacheStats.match += 1;
        return undefined;
      },
      async keys() {
        return [];
      },
      async delete() {
        return true;
      },
    },
    fetch: async () => ({
      ok: true,
      type: 'basic',
      clone() {
        return this;
      },
    }),
  };
  sandbox.self.self = sandbox.self;
  vm.runInNewContext(swSource, sandbox);

  const onFetch = listeners.get('fetch');
  assert.equal(typeof onFetch, 'function');

  const dispatchFetch = async (urlStr, mode = 'navigate') => {
    let respondedWith = false;
    let responsePromise = null;
    onFetch({
      request: { url: urlStr, method: 'GET', mode },
      respondWith(p) {
        respondedWith = true;
        responsePromise = p;
      },
    });
    if (responsePromise) {
      await responsePromise;
      await new Promise((r) => setTimeout(r, 0));
    }
    return respondedWith;
  };

  for (const bypassUrl of [
    'https://reviewhub-8lg.pages.dev/reset-password',
    'https://reviewhub-8lg.pages.dev/reset-password/',
    'https://reviewhub-8lg.pages.dev/reset-password/verify',
    'https://reviewhub-8lg.pages.dev/reset-password#token=abc123',
    'https://reviewhub-8lg.pages.dev/forgot-password',
    'https://reviewhub-8lg.pages.dev/login',
    'https://reviewhub-8lg.pages.dev/register',
  ]) {
    assert.equal(await dispatchFetch(bypassUrl, 'navigate'), false);
    assert.equal(await dispatchFetch(bypassUrl, 'cors'), false);
  }

  assert.equal(await dispatchFetch('https://reviewhub-8lg.pages.dev/api/v1/auth/session', 'cors'), false);
  assert.equal(await dispatchFetch('https://reviewhub-8lg.pages.dev/api/v1/auth/reset-password', 'cors'), false);
  assert.deepEqual(cacheStats, { match: 0, open: 0, put: 0 });

  assert.equal(await dispatchFetch('https://reviewhub-8lg.pages.dev/assets/app.js', 'cors'), true);
  assert.equal(cacheStats.open, 1);
  assert.equal(cacheStats.put, 1);

  assert.equal(await dispatchFetch('https://reviewhub-8lg.pages.dev/apps', 'navigate'), true);
});

test('Brevo error classification handles rejection, 429 burst, quota, 408, 5xx & timeout', async () => {
  const cfg = validateEmailServiceConfig(BASE_ENV);
  const sample = { toEmail: 'u@gmail.com', toName: 'U', rawToken: 'x'.repeat(43) };

  assert.equal((await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('{}', { status: 201 }))).outcome, 'sent');
  assert.equal((await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('{}', { status: 400 }))).outcome, 'confirmed_rejection');
  assert.equal((await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('{"code":"too_many_requests"}', { status: 429 }))).outcome, 'rate_limited_429');
  assert.equal((await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('{"message":"daily limit exceeded"}', { status: 429 }))).outcome, 'daily_quota_exhausted');
  assert.equal((await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('', { status: 408 }))).outcome, 'timeout_408');
  assert.equal((await sendPasswordResetEmailViaBrevo(cfg, sample, async () => new Response('', { status: 503 }))).outcome, 'upstream_5xx');
  assert.equal(
    (await sendPasswordResetEmailViaBrevo(cfg, sample, async () => { throw new Error('AbortError'); })).outcome,
    'network_timeout',
  );
});

test(
  'Migration 0003 idempotent backfill & DB-time security_events retention',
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
      sqlite.prepare(`SELECT id, retention_until FROM security_events`).all().map((r) => [r.id, r.retention_until]),
    );
    assert.equal(rows['ev-crit'], '2026-06-30T00:00:00.000Z');
    assert.equal(rows['ev-med'], '2026-04-01T00:00:00.000Z');
    assert.equal(rows['ev-low'], '2026-01-31T00:00:00.000Z');
    assert.equal(rows['ev-unk-info'], '2026-04-01T00:00:00.000Z');
    assert.equal(rows['ev-unk-crit'], '2026-06-30T00:00:00.000Z');

    sqlite
      .prepare(`INSERT INTO security_events (id, event_type, severity, created_at, retention_until) VALUES ('ev-keep', 'LOGIN_FAILED', 'low', ?, '2035-01-01T00:00:00.000Z')`)
      .run(oldTs);

    const backfillSql = MIGRATION_0003.slice(
      MIGRATION_0003.indexOf('UPDATE security_events'),
      MIGRATION_0003.indexOf('CREATE INDEX IF NOT EXISTS idx_security_events_retention'),
    );
    assert.equal(sqlite.prepare(backfillSql).run().changes, 0);
    assert.equal(
      sqlite.prepare(`SELECT retention_until FROM security_events WHERE id = 'ev-keep'`).get().retention_until,
      '2035-01-01T00:00:00.000Z',
    );

    const { db } = wrapSqliteAsD1(sqlite);
    assert.equal((await cleanupExpiredSecurityEventsBounded(db)).deletedCount, 5);
    assert.equal(getSecurityEventRetentionModifier('UNKNOWN_EVT', 'info'), '+90 days');
    assert.equal(getSecurityEventRetentionModifier('UNKNOWN_EVT', 'critical'), '+180 days');
    await recordSecurityEvent(db, { eventType: 'LOGIN_SUCCEEDED', severity: 'info' });
    const freshEv = sqlite.prepare(`SELECT retention_until FROM security_events WHERE event_type = 'LOGIN_SUCCEEDED' LIMIT 1`).get();
    assert.match(freshEv.retention_until, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  },
);

test(
  'SQLite/D1 full security suite: env fail-closed, pepper, DB lockout, CAS race, reset, HMAC Bridge lifecycle',
  { skip: DatabaseSync === null },
  async () => {
    const sqlite = createBaseSchemaSqlite();
    sqlite.exec(MIGRATION_0003);
    const { db, setInjectedSqlError } = wrapSqliteAsD1(sqlite);
    const passTurnstile = async () => {};

    // 1. Environment config fail-closed validation
    assert.throws(
      () => validateHmacSecrets({ ...BASE_ENV, HMAC_ROTATION_BRIDGE_VERSION: undefined }),
      (err) => err.status === 503,
    );
    assert.throws(
      () => validateHmacSecrets({ ...BASE_ENV, HMAC_ROTATION_BRIDGE_VERSION: 'legacy_v0' }),
      (err) => err.status === 503,
    );
    assert.throws(
      () => validateHmacSecrets({ ...BASE_ENV, RATE_LIMIT_KEY_VERSION: 'bad key!' }),
      (err) => err.status === 503,
    );

    // 2. Unpeppered fallback rejected; historical pepper accepted; p1->p2; Canary 503
    const uUnpeppered = await seedUser(sqlite, { email: 'unpep@gmail.com', legacy: true, pepper: null });
    await assert.rejects(
      () => authenticateCredentialsWithLockout(db, BASE_ENV, 'unpep@gmail.com', uUnpeppered.password, '203.0.113.10', '/api/v1/auth/login'),
      (err) => err.status === 401,
    );

    const uLeg = await seedUser(sqlite, { email: 'leg@gmail.com', legacy: true, pepper: BASE_ENV.PASSWORD_PEPPER });
    const legAuth = await authenticateCredentialsWithLockout(db, BASE_ENV, 'leg@gmail.com', uLeg.password, '203.0.113.10', '/api/v1/auth/login');
    assert.ok(legAuth.verifiedPasswordHash.startsWith('pbkdf2_sha256_p1$'));

    const p2Auth = await authenticateCredentialsWithLockout(
      db,
      { ...BASE_ENV, PASSWORD_PEPPER_ACTIVE_VERSION: 'p2' },
      'leg@gmail.com',
      uLeg.password,
      '203.0.113.10',
      '/api/v1/auth/login',
    );
    assert.ok(p2Auth.verifiedPasswordHash.startsWith('pbkdf2_sha256_p2$'));

    await seedInitialPepperCanaryOnce(db, uLeg.id, BASE_ENV.PASSWORD_PEPPER);
    await assert.rejects(
      () =>
        authenticateCredentialsWithLockout(
          db,
          { ...BASE_ENV, PASSWORD_PEPPER: 'wrong_pepper_0123456789abcdef' },
          'leg@gmail.com',
          uLeg.password,
          '203.0.113.10',
          '/api/v1/auth/login',
        ),
      (err) => err.status === 503,
    );
    assert.equal(sqlite.prepare(`SELECT failed_login_attempts FROM users WHERE id = ?`).get(uLeg.id).failed_login_attempts, 0);

    // 3. DB-time lockout & CAS race preventing session insertion
    const uLocked = await seedUser(sqlite, { email: 'locked@gmail.com', failed_login_attempts: 5, locked_until: '2099-01-01T00:00:00.000Z' });
    await assert.rejects(
      () => authenticateCredentialsWithLockout(db, BASE_ENV, 'locked@gmail.com', uLocked.password, '203.0.113.10', '/api/v1/auth/login'),
      (err) => err.status === 401,
    );
    assert.equal(await clearFailedLoginIfUnlocked(db, uLocked.id, uLocked.hash), false);

    const uRace = await seedUser(sqlite, { email: 'race@gmail.com', locked_until: null });
    sqlite.prepare(`UPDATE users SET password_hash = 'changed_hash' WHERE id = ?`).run(uRace.id);
    assert.equal(await clearFailedLoginIfUnlocked(db, uRace.id, uRace.hash), false);
    assert.equal(
      await insertSession(db, {
        id: 's-stale',
        userId: uRace.id,
        verifiedPasswordHash: uRace.hash,
        tokenHash: 'th-stale',
        ipAddress: '203.0.113.10',
        userAgentSummary: 'ua',
        expiresAt: '2099-01-01T00:00:00.000Z',
      }),
      false,
    );

    // 4. Reset + Session revocation + SQL error rollback
    const uReset = await seedUser(sqlite, { email: 'reset@gmail.com' });
    sqlite.prepare(`INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ('s1', ?, 'th1', '2099-01-01T00:00:00.000Z')`).run(uReset.id);
    let tok = null;
    await processForgotPassword(makeCtx('/api/v1/auth/forgot-password', { email: 'reset@gmail.com', turnstileToken: 'ok' }), db, {
      verifyTurnstile: passTurnstile,
      sendEmail: async (_c, input) => {
        tok = input.rawToken;
        return { outcome: 'sent' };
      },
    });
    await processResetPassword(makeCtx('/api/v1/auth/reset-password', { token: tok, password: 'NewResetPass123!', turnstileToken: 'ok' }), db, {
      verifyTurnstile: passTurnstile,
    });
    assert.equal(sqlite.prepare(`SELECT revoke_reason FROM sessions WHERE id = 's1'`).get().revoke_reason, 'password_reset');

    const rawRb = 'r'.repeat(43);
    sqlite.prepare(`INSERT INTO password_resets (id, user_id, token_hash, expires_at) VALUES ('pr-rb', ?, ?, '2099-01-01T00:00:00.000Z')`).run(uReset.id, await sha256Hex(rawRb));
    setInjectedSqlError('UPDATE sessions');
    await assert.rejects(() =>
      processResetPassword(makeCtx('/api/v1/auth/reset-password', { token: rawRb, password: 'AnotherPass123!', turnstileToken: 'ok' }), db, {
        verifyTurnstile: passTurnstile,
      }),
    );
    setInjectedSqlError(null);
    assert.equal(sqlite.prepare(`SELECT used_at FROM password_resets WHERE id = 'pr-rb'`).get().used_at, null);

    // 5. HMAC Bridge Lifecycle: Incompatible Old Worker -> Drain -> Cutover Proof -> Overlap -> Finalize
    assert.throws(
      () =>
        verifyBridgeDeploymentReady({
          workerBridgeVersion: undefined,
          allServingWorkersBridgeVerified: true,
          oldIncompatibleWorkersActive: false,
        }),
      (err) => err.status === 503,
    );
    assert.throws(
      () =>
        verifyBridgeDeploymentReady({
          workerBridgeVersion: SUPPORTED_HMAC_BRIDGE_VERSION,
          allServingWorkersBridgeVerified: false,
          oldIncompatibleWorkersActive: true,
        }),
      (err) => err.status === 503,
    );

    const ipOverlap = '198.51.100.88';
    for (let i = 0; i < 5; i += 1) {
      await processForgotPassword(
        makeCtx('/api/v1/auth/forgot-password', { email: `ov${i}@gmail.com`, turnstileToken: 'ok' }, BASE_ENV, ipOverlap),
        db,
        { verifyTurnstile: passTurnstile },
      );
    }

    await startBridgeBackedHmacRotationDrain(db, BASE_ENV, {
      targetKeyVersion: 'k2',
      currentKeyVersion: 'k1',
      drainSeconds: 60,
      allServingWorkersBridgeVerified: true,
      oldIncompatibleWorkersActive: false,
      actorAdminId: uReset.id,
    });

    const newEnvK2 = {
      ...BASE_ENV,
      RATE_LIMIT_HMAC_SECRET: 'hmac_secret_v2_new_0123456789abcdef',
      RATE_LIMIT_HMAC_SECRET_PREVIOUS: BASE_ENV.RATE_LIMIT_HMAC_SECRET,
      RATE_LIMIT_ROTATION_ACTIVE: 'true',
      RATE_LIMIT_KEY_VERSION: 'k2',
    };

    // During draining: bridge Workers enforce 503 and cutover is blocked
    await assert.rejects(
      () => processForgotPassword(makeCtx('/api/v1/auth/forgot-password', { email: 'dr@gmail.com', turnstileToken: 'ok' }, BASE_ENV, '198.51.100.99'), db, { verifyTurnstile: passTurnstile }),
      (err) => err.status === 503,
    );
    await assert.rejects(() => verifyDrainCompletedForCutover(db, { inFlightRequestsObserved: 0 }), (err) => err.status === 409);

    // Expired drain + active reset_lock or active in-flight or incompatible worker STILL blocks cutover
    sqlite.prepare(`UPDATE system_settings SET value_json = json_set(value_json, '$.drainUntil', '2020-01-01T00:00:00.000Z') WHERE key = 'auth_hmac_rotation_state_v1'`).run();
    const k1Secrets = validateHmacSecrets(BASE_ENV);
    const activeLock = await acquirePerUserResetLockOrThrow(db, k1Secrets, uReset.id);
    await assert.rejects(() => verifyDrainCompletedForCutover(db, { inFlightRequestsObserved: 0 }), (err) => err.status === 409);
    await releasePerUserResetLockIfOwner(db, activeLock.lockKeyUsed, activeLock.lockOwnerId);
    await assert.rejects(() => verifyDrainCompletedForCutover(db, { inFlightRequestsObserved: 1 }), (err) => err.status === 409);
    await assert.rejects(() => verifyDrainCompletedForCutover(db, { inFlightRequestsObserved: 0, oldIncompatibleWorkersActive: true }), (err) => err.status === 503);

    // Cutover allowed only when drain proof passes
    await activateHmacKeyCutover(db, { inFlightRequestsObserved: 0, oldIncompatibleWorkersActive: false, actorAdminId: uReset.id });

    // k2 without previousSecret during cutover_active fails closed 503; k1 blocked 503; k2 with PREVIOUS enforces k1 IP block (429)
    const badK2Secrets = validateHmacSecrets({ ...newEnvK2, RATE_LIMIT_ROTATION_ACTIVE: 'false', RATE_LIMIT_HMAC_SECRET_PREVIOUS: undefined });
    await assert.rejects(() => enforceHmacRotationGate(db, badK2Secrets, newEnvK2), (err) => err.status === 503);
    await assert.rejects(
      () => processForgotPassword(makeCtx('/api/v1/auth/forgot-password', { email: 'oldk1@gmail.com', turnstileToken: 'ok' }, BASE_ENV, '198.51.100.99'), db, { verifyTurnstile: passTurnstile }),
      (err) => err.status === 503,
    );
    await assert.rejects(
      () => processForgotPassword(makeCtx('/api/v1/auth/forgot-password', { email: 'ov6@gmail.com', turnstileToken: 'ok' }, newEnvK2, ipOverlap), db, { verifyTurnstile: passTurnstile }),
      (err) => err.status === 429,
    );

    // Finalize blocked before 60m elapsed, while old-key events > 0, or while pre-cutover rows exist
    await assert.rejects(() => verifySafeToFinalizeHmacRotation(db, { observedOldKeyActiveEvents: 0 }), (err) => err.status === 409);
    sqlite.prepare(`UPDATE system_settings SET value_json = json_set(value_json, '$.cutoverAt', '2020-01-01T00:00:00.000Z') WHERE key = 'auth_hmac_rotation_state_v1'`).run();
    sqlite.prepare(`UPDATE rate_limits SET window_started_at = '2019-12-31T23:59:00.000Z', blocked_until = '2099-01-01T00:00:00.000Z' WHERE identifier_type = 'ip'`).run();
    await assert.rejects(() => verifySafeToFinalizeHmacRotation(db, { observedOldKeyActiveEvents: 0 }), (err) => err.status === 409);
    await assert.rejects(() => verifySafeToFinalizeHmacRotation(db, { observedOldKeyActiveEvents: 2 }), (err) => err.status === 409);

    sqlite.prepare(`UPDATE rate_limits SET window_started_at = '2020-01-01T00:00:00.000Z', blocked_until = '2020-01-01T00:15:00.000Z' WHERE identifier_type = 'ip'`).run();
    await cleanupExpiredRateLimitsBounded(db);
    await finalizeHmacRotationState(db, { observedOldKeyActiveEvents: 0 });
    assert.equal(sqlite.prepare(`SELECT key FROM system_settings WHERE key = 'auth_hmac_rotation_state_v1'`).get(), undefined);

    // Complete step-B CAS & lock check smoke
    const rawC = 'c'.repeat(43);
    const hashC = await sha256Hex(rawC);
    sqlite.prepare(`INSERT INTO password_resets (id, user_id, token_hash, expires_at, claimed_by, claimed_until) VALUES ('pr-c', ?, ?, '2099-01-01T00:00:00.000Z', 'own1', '2099-01-01T00:00:00.000Z')`).run(uReset.id, hashC);
    const lKey = await hmacSha256Hex(newEnvK2.RATE_LIMIT_HMAC_SECRET, `rl:v1:password_reset:user_lock:${uReset.id}`);
    sqlite.prepare(`INSERT INTO rate_limits (id, identifier_hash, identifier_type, window_started_at, request_count, blocked_until) VALUES ('own1', ?, 'reset_lock', '2026-01-01T00:00:00.000Z', 1, '2099-01-01T00:00:00.000Z')`).run(lKey);
    const stepBRes = await completePasswordResetStepB(db, {
      tokenId: 'pr-c',
      userId: uReset.id,
      tokenHash: hashC,
      lockKeyUsed: lKey,
      lockOwnerId: 'own1',
      expectedPasswordHash: 'wrong_cas',
      expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
      newPasswordHash: 'pbkdf2_sha256_p1$100000$x$y',
    });
    assert.equal(stepBRes.consumed, true);
    assert.equal(stepBRes.updatedUser, false);
  },
);
