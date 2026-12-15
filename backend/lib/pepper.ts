import type { D1Client } from '../db/client.ts';
import { recordSecurityEvent } from '../db/queries/security.queries.ts';
import type { Env } from '../types/env.ts';
import {
  constantTimeStringDigestEqual,
  hashPasswordVersioned,
  hmacSha256Hex,
  parsePasswordHash,
  verifyPassword,
  type PasswordHashVersion,
} from './crypto.ts';
import { ServiceUnavailableError } from './errors.ts';

const PEPPER_CANARY_KEY = 'auth_pepper_canary_v1';
const MIN_PEPPER_LENGTH = 16;

interface PepperCanaryVersionEntry {
  digest: string;
  seededAt: string;
}

export interface PepperCanaryRecord {
  initializedAt: string;
  initializedByAdminId: string;
  versions: Partial<Record<PasswordHashVersion, PepperCanaryVersionEntry>>;
}

interface SystemSettingRow {
  value_json: string;
}

export function getActivePepperVersion(env: Env): PasswordHashVersion {
  const raw = env.PASSWORD_PEPPER_ACTIVE_VERSION?.trim();
  if (!raw || raw === 'p1') return 'p1';
  if (raw === 'p2') return 'p2';
  throw new ServiceUnavailableError('Password security version configuration is invalid');
}

export function getPepperSecretForVersion(
  env: Env,
  version: PasswordHashVersion,
): string | null {
  const raw = version === 'p2' ? env.PASSWORD_PEPPER_V2 : env.PASSWORD_PEPPER;
  if (typeof raw !== 'string') return null;
  if (raw.length < MIN_PEPPER_LENGTH) return null;
  return raw;
}

export async function computePepperCanaryDigest(
  pepper: string,
  version: PasswordHashVersion,
): Promise<string> {
  return hmacSha256Hex(pepper, `reviewhub:pepper-canary:${version}`);
}

export async function readPepperCanaryRecord(
  db: D1Client,
): Promise<PepperCanaryRecord | null> {
  const row = await db.queryFirst<SystemSettingRow>(
    `SELECT value_json FROM system_settings WHERE key = ? LIMIT 1`,
    [PEPPER_CANARY_KEY],
  );
  if (!row) return null;

  try {
    const parsed = JSON.parse(row.value_json) as Partial<PepperCanaryRecord>;
    if (!parsed || typeof parsed !== 'object' || !parsed.versions) {
      throw new Error('Malformed canary structure');
    }
    return {
      initializedAt: typeof parsed.initializedAt === 'string' ? parsed.initializedAt : '',
      initializedByAdminId:
        typeof parsed.initializedByAdminId === 'string' ? parsed.initializedByAdminId : '',
      versions: parsed.versions,
    };
  } catch {
    throw new ServiceUnavailableError('Password canary configuration is corrupted');
  }
}

async function recordPepperConfigFailure(
  db: D1Client,
  reason: string,
  ipAddress: string | null,
  endpoint: string | null,
  userId?: string | null,
): Promise<void> {
  try {
    await recordSecurityEvent(db, {
      eventType: 'PEPPER_CONFIG_FAILURE',
      severity: 'critical',
      userId: userId ?? null,
      ipAddress,
      endpoint,
      details: { reason },
    });
  } catch {
    // Do not mask 503 fail-closed response if security logging fails
  }
}

export async function validatePepperCanaryIfSeeded(
  db: D1Client,
  version: PasswordHashVersion,
  pepper: string,
  context: { ipAddress: string | null; endpoint: string | null; userId?: string | null },
): Promise<void> {
  const canary = await readPepperCanaryRecord(db);
  if (!canary) return;

  const entry = canary.versions[version];
  if (!entry || typeof entry.digest !== 'string' || !entry.digest) {
    await recordPepperConfigFailure(
      db,
      `canary_version_missing:${version}`,
      context.ipAddress,
      context.endpoint,
      context.userId,
    );
    throw new ServiceUnavailableError('Password security canary is missing for this version');
  }

  const actualDigest = await computePepperCanaryDigest(pepper, version);
  const matched = await constantTimeStringDigestEqual(actualDigest, entry.digest);
  if (!matched) {
    await recordPepperConfigFailure(
      db,
      `canary_mismatch:${version}`,
      context.ipAddress,
      context.endpoint,
      context.userId,
    );
    throw new ServiceUnavailableError('Password security configuration mismatch');
  }
}

export async function resolveActivePepperForWrite(
  db: D1Client,
  env: Env,
  context: { ipAddress: string | null; endpoint: string | null; userId?: string | null },
): Promise<{ version: PasswordHashVersion; secret: string }> {
  const version = getActivePepperVersion(env);
  const secret = getPepperSecretForVersion(env, version);
  if (!secret) {
    await recordPepperConfigFailure(
      db,
      `active_pepper_missing:${version}`,
      context.ipAddress,
      context.endpoint,
      context.userId,
    );
    throw new ServiceUnavailableError('Password security service is not configured');
  }

  await validatePepperCanaryIfSeeded(db, version, secret, context);
  return { version, secret };
}

/**
 * Strictly requires a configured historical pepper even for legacy unversioned hashes.
 * Unpeppered verification is never permitted.
 */
export async function verifyUserPasswordWithVersioning(
  db: D1Client,
  env: Env,
  password: string,
  storedHash: string,
  context: { ipAddress: string | null; endpoint: string | null; userId: string },
): Promise<{
  valid: boolean;
  needsMigration: boolean;
  migratedHash: string | null;
}> {
  const parsed = parsePasswordHash(storedHash);

  if (parsed.format === 'unknown_version') {
    await recordPepperConfigFailure(
      db,
      'unknown_hash_version',
      context.ipAddress,
      context.endpoint,
      context.userId,
    );
    throw new ServiceUnavailableError('Unsupported password hash version');
  }

  if (parsed.format === 'invalid') {
    return { valid: false, needsMigration: false, migratedHash: null };
  }

  if (parsed.format === 'p1' || parsed.format === 'p2') {
    const versionSecret = getPepperSecretForVersion(env, parsed.format);
    if (!versionSecret) {
      await recordPepperConfigFailure(
        db,
        `version_pepper_missing:${parsed.format}`,
        context.ipAddress,
        context.endpoint,
        context.userId,
      );
      throw new ServiceUnavailableError('Password security service is not configured');
    }

    await validatePepperCanaryIfSeeded(db, parsed.format, versionSecret, context);
    const valid = await verifyPassword(password, storedHash, versionSecret);
    if (!valid) {
      return { valid: false, needsMigration: false, migratedHash: null };
    }

    const active = await resolveActivePepperForWrite(db, env, context);
    if (active.version !== parsed.format) {
      const migratedHash = await hashPasswordVersioned(password, active.secret, active.version);
      return { valid: true, needsMigration: true, migratedHash };
    }

    return { valid: true, needsMigration: false, migratedHash: null };
  }

  // Legacy unversioned format (pbkdf2_sha256$100000$...): must verify with configured p1 historical pepper
  const historicalPepper = getPepperSecretForVersion(env, 'p1');
  if (!historicalPepper) {
    await recordPepperConfigFailure(
      db,
      'legacy_pepper_missing:p1',
      context.ipAddress,
      context.endpoint,
      context.userId,
    );
    throw new ServiceUnavailableError('Password security service is not configured');
  }

  await validatePepperCanaryIfSeeded(db, 'p1', historicalPepper, context);
  const valid = await verifyPassword(password, storedHash, historicalPepper);
  if (!valid) {
    return { valid: false, needsMigration: false, migratedHash: null };
  }

  const active = await resolveActivePepperForWrite(db, env, context);
  const migratedHash = await hashPasswordVersioned(password, active.secret, active.version);
  return { valid: true, needsMigration: true, migratedHash };
}

export async function seedInitialPepperCanaryOnce(
  db: D1Client,
  adminId: string,
  pepperP1: string,
): Promise<{ seeded: boolean }> {
  const nowIso = new Date().toISOString();
  const digest = await computePepperCanaryDigest(pepperP1, 'p1');

  const record: PepperCanaryRecord = {
    initializedAt: nowIso,
    initializedByAdminId: adminId,
    versions: {
      p1: {
        digest,
        seededAt: nowIso,
      },
    },
  };

  const inserted = await db.queryFirst<{ key: string }>(
    `INSERT INTO system_settings (key, value_json, updated_by_admin_id, updated_at)
     VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(key) DO NOTHING
     RETURNING key`,
    [PEPPER_CANARY_KEY, JSON.stringify(record), adminId],
  );

  return { seeded: inserted !== null };
}
