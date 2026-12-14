import type { D1Client } from '../db/client.ts';
import {
  claimPasswordResetTokenTemp,
  completePasswordResetStepB,
  findActiveUserForPasswordResetRequest,
  findPasswordResetPrecheckByHash,
  findUserResetCasState,
  invalidateAndInsertPasswordResetAtomically,
  invalidatePasswordResetTokenById,
} from '../db/queries/auth.queries.ts';
import { cleanupExpiredRateLimitsBounded } from '../db/queries/rateLimit.queries.ts';
import {
  cleanupExpiredSecurityEventsBounded,
  hasActiveUserBan,
  isIpBlocked,
  recordSecurityEvent,
} from '../db/queries/security.queries.ts';
import {
  assertSameOriginMutation,
  requireTrustedClientIp,
  verifyTurnstileIfConfigured,
} from '../middleware/auth.ts';
import type { ApiRequestContext } from '../types/env.ts';
import {
  generateSecureToken,
  hashPasswordVersioned,
  sha256Hex,
} from './crypto.ts';
import {
  sendPasswordResetEmailViaBrevo,
  validateEmailServiceConfig,
  type BrevoDispatchResult,
} from './email.ts';
import {
  ConflictError,
  ForbiddenError,
  RateLimitError,
  ValidationError,
} from './errors.ts';
import { resolveActivePepperForWrite } from './pepper.ts';
import {
  acquirePerUserResetLockOrThrow,
  assertGlobalEmailDispatchAvailable,
  assertNotInRotationDrain,
  enforceForgotPasswordEmailCooldown,
  enforceForgotPasswordIpLimit,
  releasePerUserResetLockSafely,
  tryReserveGlobalEmailDispatch,
  activateProviderQuotaCircuitBreaker,
  validateHmacSecrets,
} from './rateLimit.ts';
import { normalizeEmail, parseJsonBody, validatePasswordInput } from './validation.ts';

const GENERIC_FORGOT_NOTICE =
  'If an account matches this email, password recovery instructions have been dispatched.';

interface ForgotPasswordPayload {
  email?: unknown;
  turnstileToken?: unknown;
}

interface ResetPasswordPayload {
  token?: unknown;
  password?: unknown;
  turnstileToken?: unknown;
}

function shouldRunOpportunisticCleanup(): boolean {
  const bytes = new Uint8Array(1);
  crypto.getRandomValues(bytes);
  return bytes[0] % 50 === 0;
}

export async function runOpportunisticMaintenanceCleanup(db: D1Client): Promise<void> {
  if (!shouldRunOpportunisticCleanup()) return;
  await cleanupExpiredRateLimitsBounded(db);
  await cleanupExpiredSecurityEventsBounded(db);
}

async function handleBrevoFailureOutcome(
  db: D1Client,
  dispatch: Exclude<BrevoDispatchResult, { outcome: 'sent' }>,
  resetId: string,
  userId: string,
  ip: string,
  endpoint: string,
): Promise<void> {
  const invalidateIfConfirmed = async () => {
    try {
      await invalidatePasswordResetTokenById(db, resetId);
    } catch {
      try {
        await recordSecurityEvent(db, {
          eventType: 'PASSWORD_RESET_TOKEN_CLEANUP_FAILED',
          severity: 'medium',
          userId,
          ipAddress: ip,
          endpoint,
          details: { outcome: dispatch.outcome },
        });
      } catch {
        // Never leak cleanup failure to client
      }
    }
  };

  if (dispatch.outcome === 'confirmed_rejection') {
    await invalidateIfConfirmed();
    await recordSecurityEvent(db, {
      eventType:
        dispatch.status === 401 || dispatch.status === 403
          ? 'BREVO_CONFIG_REJECTED'
          : 'BREVO_CONFIRMED_REJECTION',
      severity: 'high',
      userId,
      ipAddress: ip,
      endpoint,
      details: { status: dispatch.status },
    });
    return;
  }

  if (dispatch.outcome === 'rate_limited_429') {
    await invalidateIfConfirmed();
    await recordSecurityEvent(db, {
      eventType: 'BREVO_RATE_LIMITED_429',
      severity: 'medium',
      userId,
      ipAddress: ip,
      endpoint,
      details: { status: dispatch.status },
    });
    return;
  }

  if (dispatch.outcome === 'daily_quota_exhausted') {
    await invalidateIfConfirmed();
    await activateProviderQuotaCircuitBreaker(db);
    await recordSecurityEvent(db, {
      eventType: 'BREVO_DAILY_QUOTA_EXHAUSTED',
      severity: 'high',
      userId,
      ipAddress: ip,
      endpoint,
      details: { status: dispatch.status },
    });
    return;
  }

  // Ambiguous outcomes (408, 5xx, network timeout, ambiguous delivery):
  // Do NOT invalidate token immediately so a delayed/queued email still works within 30m.
  const eventMap = {
    timeout_408: 'BREVO_TIMEOUT_408',
    upstream_5xx: 'BREVO_UPSTREAM_5XX',
    network_timeout: 'BREVO_NETWORK_TIMEOUT',
    ambiguous_delivery: 'BREVO_AMBIGUOUS_DELIVERY',
  } as const;

  await recordSecurityEvent(db, {
    eventType: eventMap[dispatch.outcome],
    severity: 'medium',
    userId,
    ipAddress: ip,
    endpoint,
    details: 'status' in dispatch ? { status: dispatch.status } : {},
  });
}

export async function processForgotPassword(
  ctx: ApiRequestContext,
  db: D1Client,
  deps: {
    sendEmail?: typeof sendPasswordResetEmailViaBrevo;
    verifyTurnstile?: typeof verifyTurnstileIfConfigured;
  } = {},
): Promise<{ requested: true; notice: string }> {
  assertSameOriginMutation(ctx.request, ctx.url);
  assertNotInRotationDrain(ctx.env);

  const ip = requireTrustedClientIp(ctx.request, ctx.env);
  if (ip !== 'unknown' && (await isIpBlocked(db, ip))) {
    throw new ForbiddenError('Access restricted for this network address');
  }

  const body = await parseJsonBody<ForgotPasswordPayload>(ctx.request);
  const verifyTurnstile = deps.verifyTurnstile ?? verifyTurnstileIfConfigured;

  try {
    await verifyTurnstile(ctx.env, body.turnstileToken, ip);
  } catch (err) {
    if (err instanceof ValidationError) {
      await recordSecurityEvent(db, {
        eventType: 'TURNSTILE_VERIFICATION_FAILED',
        severity: 'low',
        ipAddress: ip,
        endpoint: ctx.url.pathname,
      });
    }
    throw err;
  }

  const email = normalizeEmail(body.email);

  // Fail-closed config checks BEFORE user lookup (uniform 503, zero enumeration)
  const hmacSecrets = validateHmacSecrets(ctx.env);
  const emailConfig = validateEmailServiceConfig(ctx.env);
  await resolveActivePepperForWrite(db, ctx.env, {
    ipAddress: ip,
    endpoint: ctx.url.pathname,
  });

  await assertGlobalEmailDispatchAvailable(db);

  try {
    await enforceForgotPasswordIpLimit(db, hmacSecrets, ip);
  } catch (err) {
    if (err instanceof RateLimitError) {
      await recordSecurityEvent(db, {
        eventType: 'PASSWORD_RESET_RATE_LIMITED',
        severity: 'medium',
        ipAddress: ip,
        endpoint: ctx.url.pathname,
        details: { scope: 'ip', keyVersion: hmacSecrets.keyVersion },
      });
    }
    throw err;
  }

  const cooldown = await enforceForgotPasswordEmailCooldown(db, hmacSecrets, email);
  if (!cooldown.cooldownWon) {
    await recordSecurityEvent(db, {
      eventType: 'PASSWORD_RESET_RATE_LIMITED',
      severity: 'medium',
      ipAddress: ip,
      endpoint: ctx.url.pathname,
      details: { scope: 'email', keyVersion: hmacSecrets.keyVersion },
    });
    await runOpportunisticMaintenanceCleanup(db);
    return { requested: true, notice: GENERIC_FORGOT_NOTICE };
  }

  const user = await findActiveUserForPasswordResetRequest(db, email);
  if (!user || user.account_status !== 'active' || (await hasActiveUserBan(db, user.id, 'login'))) {
    await recordSecurityEvent(db, {
      eventType: 'PASSWORD_RESET_REQUESTED',
      severity: 'info',
      ipAddress: ip,
      endpoint: ctx.url.pathname,
      details: { keyVersion: hmacSecrets.keyVersion },
    });
    await runOpportunisticMaintenanceCleanup(db);
    return { requested: true, notice: GENERIC_FORGOT_NOTICE };
  }

  const reserved = await tryReserveGlobalEmailDispatch(db);
  if (!reserved) {
    await recordSecurityEvent(db, {
      eventType: 'BREVO_DAILY_QUOTA_EXHAUSTED',
      severity: 'high',
      ipAddress: ip,
      endpoint: ctx.url.pathname,
      details: { source: 'global_250_cap' },
    });
    return { requested: true, notice: GENERIC_FORGOT_NOTICE };
  }

  const rawToken = generateSecureToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const resetId = crypto.randomUUID();

  await invalidateAndInsertPasswordResetAtomically(db, {
    resetId,
    userId: user.id,
    tokenHash,
  });

  const sendEmail = deps.sendEmail ?? sendPasswordResetEmailViaBrevo;
  const dispatch = await sendEmail(emailConfig, {
    toEmail: user.email,
    toName: user.name,
    rawToken,
  });

  if (dispatch.outcome === 'sent') {
    await recordSecurityEvent(db, {
      eventType: 'PASSWORD_RESET_REQUESTED',
      severity: 'info',
      userId: user.id,
      ipAddress: ip,
      endpoint: ctx.url.pathname,
      details: { keyVersion: hmacSecrets.keyVersion, dispatched: true },
    });
  } else {
    await handleBrevoFailureOutcome(db, dispatch, resetId, user.id, ip, ctx.url.pathname);
  }

  await runOpportunisticMaintenanceCleanup(db);
  return { requested: true, notice: GENERIC_FORGOT_NOTICE };
}

export async function processResetPassword(
  ctx: ApiRequestContext,
  db: D1Client,
  deps: {
    verifyTurnstile?: typeof verifyTurnstileIfConfigured;
  } = {},
): Promise<{ reset: true; requiresLogin: true }> {
  assertSameOriginMutation(ctx.request, ctx.url);
  assertNotInRotationDrain(ctx.env);

  const ip = requireTrustedClientIp(ctx.request, ctx.env);
  if (ip !== 'unknown' && (await isIpBlocked(db, ip))) {
    throw new ForbiddenError('Access restricted for this network address');
  }

  const body = await parseJsonBody<ResetPasswordPayload>(ctx.request);
  const verifyTurnstile = deps.verifyTurnstile ?? verifyTurnstileIfConfigured;

  try {
    await verifyTurnstile(ctx.env, body.turnstileToken, ip);
  } catch (err) {
    if (err instanceof ValidationError) {
      await recordSecurityEvent(db, {
        eventType: 'TURNSTILE_VERIFICATION_FAILED',
        severity: 'low',
        ipAddress: ip,
        endpoint: ctx.url.pathname,
      });
    }
    throw err;
  }

  const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
  if (rawToken.length < 32 || rawToken.length > 256 || !/^[A-Za-z0-9_-]+$/.test(rawToken)) {
    await recordSecurityEvent(db, {
      eventType: 'PASSWORD_RESET_REJECTED',
      severity: 'low',
      ipAddress: ip,
      endpoint: ctx.url.pathname,
      details: { reason: 'malformed_token' },
    });
    throw new ValidationError('Invalid or expired password reset token');
  }

  const newPassword = validatePasswordInput(body.password);
  const hmacSecrets = validateHmacSecrets(ctx.env);
  const activePepper = await resolveActivePepperForWrite(db, ctx.env, {
    ipAddress: ip,
    endpoint: ctx.url.pathname,
  });

  const tokenHash = await sha256Hex(rawToken);
  const precheck = await findPasswordResetPrecheckByHash(db, tokenHash);

  if (!precheck || precheck.used_at !== null || precheck.is_unexpired !== 1) {
    await recordSecurityEvent(db, {
      eventType: 'PASSWORD_RESET_REJECTED',
      severity: 'low',
      userId: precheck?.user_id ?? null,
      ipAddress: ip,
      endpoint: ctx.url.pathname,
      details: { reason: 'missing_used_or_expired' },
    });
    throw new ValidationError('Invalid or expired password reset token');
  }

  const lock = await acquirePerUserResetLockOrThrow(db, hmacSecrets, precheck.user_id);

  try {
    const claimed = await claimPasswordResetTokenTemp(db, {
      tokenId: precheck.id,
      userId: precheck.user_id,
      tokenHash,
      lockOwnerId: lock.lockOwnerId,
    });

    if (!claimed) {
      await recordSecurityEvent(db, {
        eventType: 'PASSWORD_RESET_REJECTED',
        severity: 'low',
        userId: precheck.user_id,
        ipAddress: ip,
        endpoint: ctx.url.pathname,
        details: { reason: 'claim_rejected' },
      });
      throw new ValidationError('Invalid or expired password reset token');
    }

    await recordSecurityEvent(db, {
      eventType: 'PASSWORD_RESET_TOKEN_CLAIMED',
      severity: 'info',
      userId: claimed.user_id,
      ipAddress: ip,
      endpoint: ctx.url.pathname,
      details: { keyVersion: hmacSecrets.keyVersion },
    });

    const userCas = await findUserResetCasState(db, claimed.user_id);
    if (!userCas || userCas.account_status !== 'active') {
      await recordSecurityEvent(db, {
        eventType: 'PASSWORD_RESET_REJECTED',
        severity: 'low',
        userId: claimed.user_id,
        ipAddress: ip,
        endpoint: ctx.url.pathname,
        details: { reason: 'inactive_user_state' },
      });
      throw new ValidationError('Invalid or expired password reset token');
    }

    const newPasswordHash = await hashPasswordVersioned(
      newPassword,
      activePepper.secret,
      activePepper.version,
    );

    const outcome = await completePasswordResetStepB(db, {
      tokenId: claimed.id,
      userId: claimed.user_id,
      tokenHash,
      lockKeyUsed: lock.lockKeyUsed,
      lockOwnerId: lock.lockOwnerId,
      expectedPasswordHash: userCas.password_hash,
      expectedUpdatedAt: userCas.updated_at,
      newPasswordHash,
    });

    if (!outcome.consumed) {
      await recordSecurityEvent(db, {
        eventType: 'PASSWORD_RESET_REJECTED',
        severity: 'low',
        userId: claimed.user_id,
        ipAddress: ip,
        endpoint: ctx.url.pathname,
        details: { reason: 'step_b_claim_or_lock_expired' },
      });
      throw new ValidationError('Invalid or expired password reset token');
    }

    if (!outcome.updatedUser) {
      // Documented S0=1 / S1=0 fail-closed trade-off: token consumed, password untouched
      await recordSecurityEvent(db, {
        eventType: 'PASSWORD_RESET_CONCURRENT_CONFLICT',
        severity: 'medium',
        userId: claimed.user_id,
        ipAddress: ip,
        endpoint: ctx.url.pathname,
        details: { keyVersion: hmacSecrets.keyVersion },
      });
      throw new ConflictError(
        'Unable to complete password reset because your account state changed. Your link has been invalidated for security—please request a new reset link.',
      );
    }

    await recordSecurityEvent(db, {
      eventType: 'PASSWORD_RESET_COMPLETED',
      severity: 'high',
      userId: claimed.user_id,
      ipAddress: ip,
      endpoint: ctx.url.pathname,
      details: {
        revokedSessions: outcome.revokedSessions,
        invalidatedOtherTokens: outcome.invalidatedOtherTokens,
        pepperVersion: activePepper.version,
      },
    });

    await runOpportunisticMaintenanceCleanup(db);
    return { reset: true, requiresLogin: true };
  } finally {
    await releasePerUserResetLockSafely(db, lock);
  }
}
