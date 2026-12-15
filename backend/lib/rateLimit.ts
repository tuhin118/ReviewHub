import type { D1Client } from '../db/client.ts';
import {
  acquirePerUserResetLockAtomic,
  checkGlobalAndProviderQuotaState,
  findActiveEmailWindowMatch,
  findActiveIpWindowMatch,
  hasActivePerUserResetLock,
  readHmacRotationStateRow,
  releasePerUserResetLockIfOwner,
  reserveGlobalDispatchAttemptAtomic,
  tripProviderQuotaCircuitBreaker,
  upsertForgotPasswordEmailRateLimit,
  upsertForgotPasswordIpRateLimit,
} from '../db/queries/rateLimit.queries.ts';
import type { Env } from '../types/env.ts';
import { hmacSha256Hex } from './crypto.ts';
import { ConflictError, RateLimitError, ServiceUnavailableError } from './errors.ts';

const MIN_HMAC_SECRET_LENGTH = 24;
export const GLOBAL_DAILY_EMAIL_CAP = 250;

export interface ValidatedHmacSecrets {
  currentSecret: string;
  previousSecret: string | null;
  keyVersion: string;
}

export interface AcquiredResetLock {
  lockKeyUsed: string;
  lockOwnerId: string;
}

interface ParsedHmacRotationState {
  activeKeyVersion: string;
  previousKeyVersion?: string | null;
  drainUntil: string;
}

export function validateHmacSecrets(env: Env): ValidatedHmacSecrets {
  const currentSecret = env.RATE_LIMIT_HMAC_SECRET;
  if (typeof currentSecret !== 'string' || currentSecret.length < MIN_HMAC_SECRET_LENGTH) {
    throw new ServiceUnavailableError('Rate limit security configuration is missing');
  }

  const keyVersion = env.RATE_LIMIT_KEY_VERSION?.trim() || 'k1';
  const rotationActive = env.RATE_LIMIT_ROTATION_ACTIVE === 'true';
  const hasPreviousProp = env.RATE_LIMIT_HMAC_SECRET_PREVIOUS !== undefined;

  if (rotationActive || hasPreviousProp) {
    const previousSecret = env.RATE_LIMIT_HMAC_SECRET_PREVIOUS;
    if (
      typeof previousSecret !== 'string' ||
      previousSecret.length < MIN_HMAC_SECRET_LENGTH ||
      previousSecret === currentSecret
    ) {
      throw new ServiceUnavailableError(
        'Rate limit rotation secret configuration is invalid',
      );
    }

    return {
      currentSecret,
      previousSecret,
      keyVersion,
    };
  }

  return {
    currentSecret,
    previousSecret: null,
    keyVersion,
  };
}

/**
 * Enforces D1-backed rotation drain and activeKeyVersion coordination across
 * both Old Workers and New Workers during mixed-version deployments.
 */
export async function enforceHmacRotationGate(
  db: D1Client,
  secrets: ValidatedHmacSecrets,
): Promise<void> {
  const row = await readHmacRotationStateRow(db);
  if (!row) return;

  if (row.is_valid_json !== 1) {
    throw new ServiceUnavailableError(
      'Password recovery security rotation state is corrupted',
    );
  }

  let parsed: Partial<ParsedHmacRotationState>;
  try {
    parsed = JSON.parse(row.value_json) as Partial<ParsedHmacRotationState>;
  } catch {
    throw new ServiceUnavailableError(
      'Password recovery security rotation state is unreadable',
    );
  }

  if (
    !parsed ||
    typeof parsed.activeKeyVersion !== 'string' ||
    !parsed.activeKeyVersion.trim() ||
    typeof parsed.drainUntil !== 'string' ||
    !parsed.drainUntil.trim()
  ) {
    throw new ServiceUnavailableError(
      'Password recovery security rotation state is incomplete',
    );
  }

  if (row.is_draining === 1) {
    throw new ServiceUnavailableError(
      'Password recovery is temporarily paused for security key rotation drain. Please try again shortly.',
    );
  }

  if (parsed.activeKeyVersion.trim() !== secrets.keyVersion) {
    throw new ServiceUnavailableError(
      'Password recovery worker key version mismatch during rotation.',
    );
  }
}

async function deriveScopedHashes(
  secrets: ValidatedHmacSecrets,
  domainPrefix: string,
  identifier: string,
): Promise<{ currentHash: string; previousHash: string | null }> {
  const payload = `${domainPrefix}${identifier}`;
  const currentHash = await hmacSha256Hex(secrets.currentSecret, payload);
  const previousHash = secrets.previousSecret
    ? await hmacSha256Hex(secrets.previousSecret, payload)
    : null;
  return { currentHash, previousHash };
}

export async function enforceForgotPasswordIpLimit(
  db: D1Client,
  secrets: ValidatedHmacSecrets,
  clientIp: string,
): Promise<{ allowed: boolean; requestCount: number }> {
  const { currentHash, previousHash } = await deriveScopedHashes(
    secrets,
    'rl:v1:forgot_password:ip:',
    clientIp,
  );

  let targetHash = currentHash;
  if (previousHash) {
    const activePrevious = await findActiveIpWindowMatch(db, [previousHash]);
    if (activePrevious) {
      targetHash = activePrevious;
    }
  }

  const row = await upsertForgotPasswordIpRateLimit(db, targetHash);
  if (row.is_blocked === 1 || row.request_count > 5) {
    throw new RateLimitError(
      'Too many password recovery attempts from this network. Please wait 15 minutes and try again.',
    );
  }

  return {
    allowed: true,
    requestCount: row.request_count,
  };
}

export async function enforceForgotPasswordEmailCooldown(
  db: D1Client,
  secrets: ValidatedHmacSecrets,
  normalizedEmail: string,
): Promise<{ cooldownWon: boolean; requestCount: number }> {
  const { currentHash, previousHash } = await deriveScopedHashes(
    secrets,
    'rl:v1:forgot_password:email:',
    normalizedEmail,
  );

  let targetHash = currentHash;
  if (previousHash) {
    const activePrevious = await findActiveEmailWindowMatch(db, [previousHash]);
    if (activePrevious) {
      targetHash = activePrevious;
    }
  }

  const row = await upsertForgotPasswordEmailRateLimit(db, targetHash);
  return {
    cooldownWon: row.request_count === 1,
    requestCount: row.request_count,
  };
}

export async function acquirePerUserResetLockOrThrow(
  db: D1Client,
  secrets: ValidatedHmacSecrets,
  userId: string,
): Promise<AcquiredResetLock> {
  const { currentHash, previousHash } = await deriveScopedHashes(
    secrets,
    'rl:v1:password_reset:user_lock:',
    userId,
  );

  if (previousHash && (await hasActivePerUserResetLock(db, previousHash))) {
    throw new ConflictError(
      'A password reset is already in progress for this account. Please wait a moment and try again.',
    );
  }

  const lockOwnerId = crypto.randomUUID();
  const acquired = await acquirePerUserResetLockAtomic(db, currentHash, lockOwnerId);
  if (!acquired) {
    throw new ConflictError(
      'A password reset is already in progress for this account. Please wait a moment and try again.',
    );
  }

  return {
    lockKeyUsed: currentHash,
    lockOwnerId,
  };
}

export async function releasePerUserResetLockSafely(
  db: D1Client,
  lock: AcquiredResetLock,
): Promise<void> {
  try {
    await releasePerUserResetLockIfOwner(db, lock.lockKeyUsed, lock.lockOwnerId);
  } catch {
    // Lease expires automatically within 30 seconds if release fails
  }
}

export async function assertGlobalEmailDispatchAvailable(db: D1Client): Promise<void> {
  const state = await checkGlobalAndProviderQuotaState(db, GLOBAL_DAILY_EMAIL_CAP);
  if (state.globalCapReached || state.providerBreakerActive) {
    throw new ServiceUnavailableError(
      'Password recovery email service is temporarily at daily capacity. Please try again later.',
    );
  }
}

export async function tryReserveGlobalEmailDispatch(db: D1Client): Promise<boolean> {
  const result = await reserveGlobalDispatchAttemptAtomic(db, GLOBAL_DAILY_EMAIL_CAP);
  return result.reserved;
}

export async function activateProviderQuotaCircuitBreaker(db: D1Client): Promise<void> {
  await tripProviderQuotaCircuitBreaker(db);
}
