import type { D1Client } from '../db/client.ts';
import {
  acquirePerUserResetLockAtomic,
  checkGlobalAndProviderQuotaState,
  clearHmacRotationDrainState,
  countActivePerUserResetLocks,
  countActivePreCutoverRateLimits,
  findActiveEmailWindowMatch,
  findActiveIpWindowMatch,
  hasActivePerUserResetLock,
  readHmacRotationStateRow,
  releasePerUserResetLockIfOwner,
  reserveGlobalDispatchAttemptAtomic,
  setHmacRotationState,
  tripProviderQuotaCircuitBreaker,
  upsertForgotPasswordEmailRateLimit,
  upsertForgotPasswordIpRateLimit,
} from '../db/queries/rateLimit.queries.ts';
import type { Env } from '../types/env.ts';
import { hmacSha256Hex } from './crypto.ts';
import { ConflictError, RateLimitError, ServiceUnavailableError } from './errors.ts';

const MIN_HMAC_SECRET_LENGTH = 24;
const KEY_VERSION_PATTERN = /^[a-zA-Z0-9_-]{2,24}$/;

export const GLOBAL_DAILY_EMAIL_CAP = 250;
export const SUPPORTED_HMAC_BRIDGE_VERSION = 'bridge_v1';

export interface ValidatedHmacSecrets {
  currentSecret: string;
  previousSecret: string | null;
  keyVersion: string;
  bridgeVersion: string;
}

export interface AcquiredResetLock {
  lockKeyUsed: string;
  lockOwnerId: string;
}

export interface ParsedHmacRotationState {
  phase: 'draining' | 'cutover_active' | 'steady';
  bridgeVersion: string;
  activeKeyVersion: string;
  previousKeyVersion?: string | null;
  drainUntil: string;
  cutoverAt?: string | null;
}

function resolveBridgeVersionFailClosed(env: Env): string {
  const rawBridge = env.HMAC_ROTATION_BRIDGE_VERSION;
  if (rawBridge === undefined) {
    if (env.ENVIRONMENT === 'production') {
      throw new ServiceUnavailableError('Worker HMAC bridge version is not configured');
    }
    return SUPPORTED_HMAC_BRIDGE_VERSION;
  }
  const trimmed = rawBridge.trim();
  if (trimmed !== SUPPORTED_HMAC_BRIDGE_VERSION) {
    throw new ServiceUnavailableError('Worker HMAC bridge version is unsupported');
  }
  return trimmed;
}

function resolveKeyVersionFailClosed(env: Env): string {
  const rawKey = env.RATE_LIMIT_KEY_VERSION;
  if (rawKey === undefined) {
    if (env.ENVIRONMENT === 'production') {
      throw new ServiceUnavailableError('Rate limit key version is not configured');
    }
    return 'k1';
  }
  const trimmed = rawKey.trim();
  if (!KEY_VERSION_PATTERN.test(trimmed)) {
    throw new ServiceUnavailableError('Rate limit key version configuration is invalid');
  }
  return trimmed;
}

export function validateHmacSecrets(env: Env): ValidatedHmacSecrets {
  const currentSecret = env.RATE_LIMIT_HMAC_SECRET;
  if (typeof currentSecret !== 'string' || currentSecret.length < MIN_HMAC_SECRET_LENGTH) {
    throw new ServiceUnavailableError('Rate limit security configuration is missing');
  }

  const bridgeVersion = resolveBridgeVersionFailClosed(env);
  const keyVersion = resolveKeyVersionFailClosed(env);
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
      bridgeVersion,
    };
  }

  return {
    currentSecret,
    previousSecret: null,
    keyVersion,
    bridgeVersion,
  };
}

export function verifyBridgeDeploymentReady(input: {
  workerBridgeVersion: string | undefined;
  allServingWorkersBridgeVerified: boolean;
  oldIncompatibleWorkersActive: boolean;
}): void {
  if (
    input.workerBridgeVersion?.trim() !== SUPPORTED_HMAC_BRIDGE_VERSION ||
    !input.allServingWorkersBridgeVerified ||
    input.oldIncompatibleWorkersActive
  ) {
    throw new ServiceUnavailableError(
      'Cannot start HMAC rotation while non-bridge Workers may still be serving traffic',
    );
  }
}

export async function startBridgeBackedHmacRotationDrain(
  db: D1Client,
  env: Env,
  input: {
    targetKeyVersion: string;
    currentKeyVersion: string;
    drainSeconds: number;
    allServingWorkersBridgeVerified: boolean;
    oldIncompatibleWorkersActive: boolean;
    actorAdminId: string | null;
  },
): Promise<void> {
  verifyBridgeDeploymentReady({
    workerBridgeVersion: env.HMAC_ROTATION_BRIDGE_VERSION,
    allServingWorkersBridgeVerified: input.allServingWorkersBridgeVerified,
    oldIncompatibleWorkersActive: input.oldIncompatibleWorkersActive,
  });

  const secrets = validateHmacSecrets(env);
  if (
    !KEY_VERSION_PATTERN.test(input.targetKeyVersion) ||
    !KEY_VERSION_PATTERN.test(input.currentKeyVersion) ||
    input.targetKeyVersion === input.currentKeyVersion ||
    secrets.keyVersion !== input.currentKeyVersion
  ) {
    throw new ServiceUnavailableError('Invalid HMAC key version mapping for rotation start');
  }

  if (input.drainSeconds < 30) {
    throw new ConflictError(
      'Drain period must be at least 30 seconds to cover active reset leases',
    );
  }

  await setHmacRotationState(db, {
    phase: 'draining',
    bridgeVersion: SUPPORTED_HMAC_BRIDGE_VERSION,
    activeKeyVersion: input.targetKeyVersion,
    previousKeyVersion: input.currentKeyVersion,
    drainSeconds: input.drainSeconds,
    setCutoverNow: false,
    actorAdminId: input.actorAdminId,
  });
}

function parseRotationStateJson(rawJson: string): ParsedHmacRotationState {
  let parsed: Partial<ParsedHmacRotationState>;
  try {
    parsed = JSON.parse(rawJson) as Partial<ParsedHmacRotationState>;
  } catch {
    throw new ServiceUnavailableError(
      'Password recovery security rotation state is unreadable',
    );
  }

  if (
    !parsed ||
    (parsed.phase !== 'draining' &&
      parsed.phase !== 'cutover_active' &&
      parsed.phase !== 'steady') ||
    typeof parsed.bridgeVersion !== 'string' ||
    parsed.bridgeVersion.trim() !== SUPPORTED_HMAC_BRIDGE_VERSION ||
    typeof parsed.activeKeyVersion !== 'string' ||
    !KEY_VERSION_PATTERN.test(parsed.activeKeyVersion.trim()) ||
    typeof parsed.drainUntil !== 'string' ||
    !parsed.drainUntil.trim()
  ) {
    throw new ServiceUnavailableError(
      'Password recovery security rotation state is invalid or incompatible',
    );
  }

  const prev =
    typeof parsed.previousKeyVersion === 'string' ? parsed.previousKeyVersion.trim() : null;
  if (prev !== null && (!KEY_VERSION_PATTERN.test(prev) || prev === parsed.activeKeyVersion.trim())) {
    throw new ServiceUnavailableError(
      'Password recovery rotation key version mapping is invalid',
    );
  }

  return {
    phase: parsed.phase,
    bridgeVersion: parsed.bridgeVersion.trim(),
    activeKeyVersion: parsed.activeKeyVersion.trim(),
    previousKeyVersion: prev,
    drainUntil: parsed.drainUntil.trim(),
    cutoverAt: typeof parsed.cutoverAt === 'string' ? parsed.cutoverAt.trim() : null,
  };
}

export async function verifyDrainCompletedForCutover(
  db: D1Client,
  input: {
    inFlightRequestsObserved: number;
    oldIncompatibleWorkersActive?: boolean;
  },
): Promise<{ ready: true; activeResetLocks: 0 }> {
  if (input.oldIncompatibleWorkersActive) {
    throw new ServiceUnavailableError(
      'Cannot cut over while incompatible Workers remain active',
    );
  }

  const row = await readHmacRotationStateRow(db);
  if (!row || row.is_valid_json !== 1) {
    throw new ConflictError('HMAC rotation drain state is missing or invalid');
  }

  const state = parseRotationStateJson(row.value_json);
  if (state.phase !== 'draining') {
    throw new ConflictError('HMAC rotation is not currently in draining phase');
  }

  if (row.is_draining === 1) {
    throw new ConflictError('HMAC rotation drain window has not elapsed in database time');
  }

  if (input.inFlightRequestsObserved > 0) {
    throw new ConflictError('Cannot cut over while in-flight requests remain active');
  }

  const activeResetLocks = await countActivePerUserResetLocks(db);
  if (activeResetLocks > 0) {
    throw new ConflictError(
      'Cannot cut over while active per-user reset locks remain in D1',
    );
  }

  return { ready: true, activeResetLocks: 0 };
}

export async function activateHmacKeyCutover(
  db: D1Client,
  input: {
    inFlightRequestsObserved: number;
    oldIncompatibleWorkersActive?: boolean;
    actorAdminId: string | null;
  },
): Promise<void> {
  await verifyDrainCompletedForCutover(db, {
    inFlightRequestsObserved: input.inFlightRequestsObserved,
    oldIncompatibleWorkersActive: input.oldIncompatibleWorkersActive,
  });

  const row = await readHmacRotationStateRow(db);
  if (!row) {
    throw new ConflictError('HMAC rotation state missing during cutover');
  }
  const state = parseRotationStateJson(row.value_json);
  if (!state.previousKeyVersion) {
    throw new ConflictError('Previous key version mapping is required for cutover');
  }

  await setHmacRotationState(db, {
    phase: 'cutover_active',
    bridgeVersion: SUPPORTED_HMAC_BRIDGE_VERSION,
    activeKeyVersion: state.activeKeyVersion,
    previousKeyVersion: state.previousKeyVersion,
    drainSeconds: 0,
    setCutoverNow: true,
    actorAdminId: input.actorAdminId,
  });
}

export async function verifySafeToFinalizeHmacRotation(
  db: D1Client,
  input: { observedOldKeyActiveEvents: number },
): Promise<{ ready: true }> {
  const row = await readHmacRotationStateRow(db);
  if (!row || row.is_valid_json !== 1) {
    throw new ConflictError('HMAC rotation state is missing or invalid');
  }

  const state = parseRotationStateJson(row.value_json);
  if (state.phase !== 'cutover_active' || !state.cutoverAt) {
    throw new ConflictError('HMAC rotation cutover is not active');
  }

  if (row.has_cutover_elapsed_60m !== 1) {
    throw new ConflictError('Minimum 60-minute overlap period has not elapsed in database time');
  }

  if (input.observedOldKeyActiveEvents > 0) {
    throw new ConflictError('Active old-key telemetry references are still present');
  }

  const activeOldRows = await countActivePreCutoverRateLimits(db, state.cutoverAt);
  if (activeOldRows > 0) {
    throw new ConflictError('Active pre-cutover rate-limit windows still exist in D1');
  }

  return { ready: true };
}

export async function finalizeHmacRotationState(
  db: D1Client,
  input: { observedOldKeyActiveEvents: number },
): Promise<void> {
  await verifySafeToFinalizeHmacRotation(db, input);
  await clearHmacRotationDrainState(db);
}

/**
 * Enforces D1-backed rotation drain, bridge version, key version, and
 * previous-key overlap mapping across all serving Workers.
 */
export async function enforceHmacRotationGate(
  db: D1Client,
  secrets: ValidatedHmacSecrets,
  env?: Env,
): Promise<void> {
  if (env && env.HMAC_ROTATION_BRIDGE_VERSION?.trim() !== SUPPORTED_HMAC_BRIDGE_VERSION) {
    throw new ServiceUnavailableError('Worker HMAC rotation bridge version mismatch');
  }
  if (secrets.bridgeVersion !== SUPPORTED_HMAC_BRIDGE_VERSION) {
    throw new ServiceUnavailableError('Worker HMAC rotation bridge version mismatch');
  }

  const row = await readHmacRotationStateRow(db);
  if (!row) return;

  if (row.is_valid_json !== 1) {
    throw new ServiceUnavailableError(
      'Password recovery security rotation state is corrupted',
    );
  }

  const parsed = parseRotationStateJson(row.value_json);

  if (parsed.phase === 'draining' || row.is_draining === 1) {
    throw new ServiceUnavailableError(
      'Password recovery is temporarily paused for security key rotation drain. Please try again shortly.',
    );
  }

  if (parsed.activeKeyVersion !== secrets.keyVersion) {
    throw new ServiceUnavailableError(
      'Password recovery worker key version mismatch during rotation.',
    );
  }

  if (parsed.phase === 'cutover_active' && parsed.previousKeyVersion && !secrets.previousSecret) {
    throw new ServiceUnavailableError(
      'Previous HMAC secret is required during active rotation overlap.',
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
