import { createDbClient } from '../db/client.ts';
import {
  getPhase1FoundationCounts,
  listAdminRolesForUserIds,
} from '../db/queries/admin.queries.ts';
import {
  claimBootstrapSlot,
  createBootstrappedSuperAdminAtomically,
  findUserForLogin,
  releaseBootstrapSlot,
} from '../db/queries/auth.queries.ts';
import { cleanupExpiredRateLimitsBounded } from '../db/queries/rateLimit.queries.ts';
import {
  cleanupExpiredSecurityEventsBounded,
  recordAuditLog,
  recordSecurityEvent,
} from '../db/queries/security.queries.ts';
import { handleListAdminApps } from '../lib/adminApps.ts';
import { handleListAdminPublishers } from '../lib/adminPublishers.ts';
import { handleListAdminRatings } from '../lib/adminRatings.ts';
import { handleListAdminReviews } from '../lib/adminReviews.ts';
import { handleListAdminUsers } from '../lib/adminUsers.ts';
import { handleListAdminWebsites } from '../lib/adminWebsites.ts';
import {
  constantTimeStringDigestEqual,
  hashPasswordVersioned,
  verifyPassword,
} from '../lib/crypto.ts';
import {
  ConflictError,
  ForbiddenError,
  ServiceUnavailableError,
  ValidationError,
} from '../lib/errors.ts';
import {
  getPepperSecretForVersion,
  resolveActivePepperForWrite,
  seedInitialPepperCanaryOnce,
} from '../lib/pepper.ts';
import { jsonSuccess } from '../lib/response.ts';
import type { ApiRouter } from '../lib/router.ts';
import {
  normalizeEmail,
  parseJsonBody,
  validatePasswordInput,
} from '../lib/validation.ts';
import {
  assertSameOriginMutation,
  getClientIp,
  requireAdminPermission,
} from '../middleware/auth.ts';

const ADMIN_MODULES_READINESS = [
  { id: 1, key: 'dashboard', permission: 'module.dashboard', status: 'foundation_ready' },
  { id: 2, key: 'user_management', permission: 'module.users', status: 'live_read_ready' },
  { id: 3, key: 'publisher_management', permission: 'module.publishers', status: 'live_read_ready' },
  { id: 4, key: 'apps_management', permission: 'module.apps', status: 'live_read_ready' },
  { id: 5, key: 'website_management', permission: 'module.websites', status: 'live_read_ready' },
  { id: 6, key: 'reviews_management', permission: 'module.reviews', status: 'live_read_ready' },
  { id: 7, key: 'ratings_management', permission: 'module.ratings', status: 'live_read_ready' },
  { id: 8, key: 'approval_center', permission: 'module.approvals', status: 'schema_ready' },
  { id: 9, key: 'ban_management', permission: 'module.bans', status: 'schema_ready' },
  { id: 10, key: 'security_center', permission: 'module.security', status: 'foundation_ready' },
  { id: 11, key: 'reports_analytics', permission: 'module.analytics', status: 'schema_ready' },
  { id: 12, key: 'audit_logs', permission: 'module.audit_logs', status: 'foundation_ready' },
  { id: 13, key: 'admin_settings', permission: 'module.settings', status: 'schema_ready' },
  { id: 14, key: 'support_center', permission: 'module.support', status: 'schema_ready' },
  { id: 15, key: 'content_categories', permission: 'module.content', status: 'schema_ready' },
  { id: 16, key: 'notification_center', permission: 'module.notifications', status: 'schema_ready' },
  { id: 17, key: 'system_maintenance', permission: 'module.maintenance', status: 'foundation_ready' },
  { id: 18, key: 'backup_recovery', permission: 'module.backups', status: 'schema_ready' },
  { id: 19, key: 'role_permission_management', permission: 'module.rbac', status: 'foundation_ready' },
  { id: 20, key: 'global_search', permission: 'module.search', status: 'schema_ready' },
  { id: 21, key: 'admin_profile', permission: 'module.admin_profile', status: 'schema_ready' },
  { id: 22, key: 'email_domain_management', permission: 'module.email_domains', status: 'foundation_ready' },
] as const;

interface BootstrapPayload {
  name?: unknown;
  email?: unknown;
  password?: unknown;
  bootstrapSecret?: unknown;
}

interface SeedCanaryPayload {
  password?: unknown;
}

export function registerAdminRoutes(router: ApiRouter): void {
  router.get('/api/v1/admin/foundation-status', async (ctx) => {
    const db = createDbClient(ctx.env.DB);
    const admin = await requireAdminPermission(ctx, db, 'module.dashboard');
    const counts = await getPhase1FoundationCounts(db);

    return jsonSuccess(
      {
        adminId: admin.id,
        counts,
        modules: ADMIN_MODULES_READINESS,
      },
      ctx.requestId,
    );
  });

  router.get('/api/v1/admin/users', async (ctx) => {
    const db = createDbClient(ctx.env.DB);
    const result = await handleListAdminUsers(ctx, {
      db,
      requirePermission: requireAdminPermission,
    });

    return jsonSuccess(result, ctx.requestId);
  });

  router.get('/api/v1/admin/publishers', async (ctx) => {
    const db = createDbClient(ctx.env.DB);
    const result = await handleListAdminPublishers(ctx, {
      db,
      requirePermission: requireAdminPermission,
    });

    return jsonSuccess(result, ctx.requestId);
  });

  router.get('/api/v1/admin/apps', async (ctx) => {
    const db = createDbClient(ctx.env.DB);
    const result = await handleListAdminApps(ctx, {
      db,
      requirePermission: requireAdminPermission,
    });

    return jsonSuccess(result, ctx.requestId);
  });

  router.get('/api/v1/admin/websites', async (ctx) => {
    const db = createDbClient(ctx.env.DB);
    const result = await handleListAdminWebsites(ctx, {
      db,
      requirePermission: requireAdminPermission,
    });

    return jsonSuccess(result, ctx.requestId);
  });

  router.get('/api/v1/admin/reviews', async (ctx) => {
    const db = createDbClient(ctx.env.DB);
    const result = await handleListAdminReviews(ctx, {
      db,
      requirePermission: requireAdminPermission,
    });

    return jsonSuccess(result, ctx.requestId);
  });

  router.get('/api/v1/admin/ratings', async (ctx) => {
    const db = createDbClient(ctx.env.DB);
    const result = await handleListAdminRatings(ctx, {
      db,
      requirePermission: requireAdminPermission,
    });

    return jsonSuccess(result, ctx.requestId);
  });

  router.post('/api/v1/admin/security/pepper-canary/seed', async (ctx) => {
    assertSameOriginMutation(ctx.request, ctx.url);
    const db = createDbClient(ctx.env.DB);
    const ip = getClientIp(ctx.request);
    const admin = await requireAdminPermission(ctx, db, 'module.security');

    const roles = await listAdminRolesForUserIds(db, [admin.id]);
    const isSuperAdmin = roles.some(
      (r) => r.role_id === 'role_super_admin' || r.slug === 'super_admin',
    );
    if (!isSuperAdmin) {
      throw new ForbiddenError('Only Super Admin can initialize the pepper canary');
    }

    const body = await parseJsonBody<SeedCanaryPayload>(ctx.request);
    const stepUpPassword = validatePasswordInput(body.password);

    const pepperP1 = getPepperSecretForVersion(ctx.env, 'p1');
    if (!pepperP1) {
      throw new ServiceUnavailableError('PASSWORD_PEPPER must be configured before seeding canary');
    }

    const adminUser = await findUserForLogin(db, admin.email);
    if (!adminUser || adminUser.account_status !== 'active') {
      throw new ForbiddenError('Admin step-up verification failed');
    }

    // Verify Super Admin password strictly using current PASSWORD_PEPPER (no unpeppered fallback)
    const verified = await verifyPassword(stepUpPassword, adminUser.password_hash, pepperP1);
    if (!verified) {
      await recordSecurityEvent(db, {
        eventType: 'PEPPER_CONFIG_FAILURE',
        severity: 'critical',
        userId: admin.id,
        ipAddress: ip,
        endpoint: ctx.url.pathname,
        details: { reason: 'canary_seed_step_up_failed' },
      });
      throw new ForbiddenError('Step-up verification failed with current PASSWORD_PEPPER');
    }

    const seedResult = await seedInitialPepperCanaryOnce(db, admin.id, pepperP1);
    if (!seedResult.seeded) {
      throw new ConflictError('Pepper canary has already been initialized');
    }

    await recordAuditLog(db, {
      actorUserId: admin.id,
      action: 'PEPPER_CANARY_SEEDED',
      targetType: 'system_settings',
      targetId: 'auth_pepper_canary_v1',
      ipAddress: ip,
      metadata: { version: 'p1' },
    });

    await recordSecurityEvent(db, {
      eventType: 'PEPPER_CANARY_SEEDED',
      severity: 'high',
      userId: admin.id,
      ipAddress: ip,
      endpoint: ctx.url.pathname,
      details: { version: 'p1' },
    });

    return jsonSuccess({ seeded: true, version: 'p1' }, ctx.requestId, 201);
  });

  router.post('/api/v1/admin/maintenance/cleanup', async (ctx) => {
    assertSameOriginMutation(ctx.request, ctx.url);
    const db = createDbClient(ctx.env.DB);
    const ip = getClientIp(ctx.request);
    const admin = await requireAdminPermission(ctx, db, 'module.maintenance');

    const rateLimitsDeleted = await cleanupExpiredRateLimitsBounded(db);
    const securityEventsResult = await cleanupExpiredSecurityEventsBounded(db);

    await recordAuditLog(db, {
      actorUserId: admin.id,
      action: 'MAINTENANCE_CLEANUP_EXECUTED',
      targetType: 'system_maintenance',
      ipAddress: ip,
      metadata: {
        rateLimitsDeleted,
        securityEventsDeleted: securityEventsResult.deletedCount,
        backlogDetected: securityEventsResult.backlogDetected,
      },
    });

    return jsonSuccess(
      {
        rateLimitsDeleted,
        securityEventsDeleted: securityEventsResult.deletedCount,
        backlogDetected: securityEventsResult.backlogDetected,
      },
      ctx.requestId,
    );
  });

  router.post('/api/v1/admin/bootstrap', async (ctx) => {
    assertSameOriginMutation(ctx.request, ctx.url);

    if (!ctx.env.ADMIN_BOOTSTRAP_SECRET || ctx.env.ADMIN_BOOTSTRAP_SECRET.length < 24) {
      throw new ServiceUnavailableError('Admin bootstrap is not enabled');
    }

    const db = createDbClient(ctx.env.DB);
    const ip = getClientIp(ctx.request);
    const body = await parseJsonBody<BootstrapPayload>(ctx.request);

    const headerSecret = ctx.request.headers.get('X-Bootstrap-Secret');
    const providedSecret =
      typeof headerSecret === 'string' && headerSecret.length > 0
        ? headerSecret
        : typeof body.bootstrapSecret === 'string'
          ? body.bootstrapSecret
          : '';

    const secretMatches =
      providedSecret.length > 0 &&
      (await constantTimeStringDigestEqual(providedSecret, ctx.env.ADMIN_BOOTSTRAP_SECRET));

    if (!secretMatches) {
      await recordSecurityEvent(db, {
        eventType: 'ADMIN_BOOTSTRAP_DENIED',
        severity: 'high',
        ipAddress: ip,
        endpoint: ctx.url.pathname,
      });
      throw new ForbiddenError('Invalid bootstrap credentials');
    }

    if (
      typeof body.name !== 'string' ||
      body.name.trim().length < 2 ||
      body.name.trim().length > 80
    ) {
      throw new ValidationError('Valid admin name is required');
    }

    const name = body.name.trim();
    const email = normalizeEmail(body.email);
    const password = validatePasswordInput(body.password);

    const activePepper = await resolveActivePepperForWrite(db, ctx.env, {
      ipAddress: ip,
      endpoint: ctx.url.pathname,
    });
    const passwordHash = await hashPasswordVersioned(
      password,
      activePepper.secret,
      activePepper.version,
    );

    // Atomically claim the single-use bootstrap slot before creating the admin
    const claimed = await claimBootstrapSlot(db);
    if (!claimed) {
      throw new ForbiddenError('Initial Super Admin bootstrap has already been completed');
    }

    const adminId = crypto.randomUUID();
    const username = `admin_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;

    try {
      await createBootstrappedSuperAdminAtomically(db, {
        userId: adminId,
        name,
        username,
        email,
        passwordHash,
      });
    } catch (error) {
      await releaseBootstrapSlot(db);
      throw error;
    }

    await recordAuditLog(db, {
      actorUserId: adminId,
      action: 'ADMIN_BOOTSTRAP_COMPLETED',
      targetType: 'system_bootstrap',
      targetId: adminId,
      ipAddress: ip,
      metadata: { role: 'role_super_admin', pepperVersion: activePepper.version },
    });

    await recordSecurityEvent(db, {
      eventType: 'ADMIN_BOOTSTRAP_COMPLETED',
      severity: 'info',
      userId: adminId,
      ipAddress: ip,
      endpoint: ctx.url.pathname,
    });

    return jsonSuccess(
      {
        bootstrapped: true,
        adminId,
        assignedRole: 'super_admin',
        nextAction: 'Remove ADMIN_BOOTSTRAP_SECRET from Cloudflare environment secrets.',
      },
      ctx.requestId,
      201,
    );
  });
}
