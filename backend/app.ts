import { DatabaseInternalError } from './db/client.ts';
import { AppError } from './lib/errors.ts';
import { createRequestId, jsonError } from './lib/response.ts';
import { ApiRouter } from './lib/router.ts';
import { registerAdminRoutes } from './routes/admin.routes.ts';
import { registerAuthRoutes } from './routes/auth.routes.ts';
import { registerHealthRoutes } from './routes/health.ts';
import type { Env } from './types/env.ts';

const ALLOWED_ERROR_NAMES = new Set([
  'AppError',
  'DatabaseError',
  'SyntaxError',
  'TypeError',
  'RangeError',
  'UnknownError',
]);

const ALLOWED_STATIC_SEGMENTS = new Set([
  'api',
  'v1',
  'health',
  'db',
  'auth',
  'session',
  'login',
  'register',
  'verify-email',
  'forgot-password',
  'reset-password',
  'logout',
  'admin',
  'users',
  'publishers',
  'apps',
  'websites',
  'reviews',
  'ratings',
  'foundation-status',
  'bootstrap',
  'security',
  'pepper-canary',
  'seed',
  'maintenance',
  'cleanup',
]);

function sanitizePathnameForLog(rawPathname: string): string {
  const segments = rawPathname
    .split('/')
    .filter((segment) => segment.length > 0)
    .slice(0, 8);

  if (segments.length === 0) {
    return '/';
  }

  return `/${segments
    .map((segment) => (ALLOWED_STATIC_SEGMENTS.has(segment) ? segment : ':param'))
    .join('/')}`;
}

function getSafeErrorName(error: unknown): string {
  if (error instanceof Error && ALLOWED_ERROR_NAMES.has(error.name)) {
    return error.name;
  }
  return 'UnknownError';
}

function getSafeErrorCategory(error: unknown): string {
  if (error instanceof DatabaseInternalError) {
    return error.category;
  }
  return 'unexpected_runtime_error';
}

function getSafeRequestPath(request: Request): string {
  try {
    return sanitizePathnameForLog(new URL(request.url).pathname);
  } catch {
    return '/:invalid';
  }
}

function buildRouter(): ApiRouter {
  const router = new ApiRouter();
  registerHealthRoutes(router);
  registerAuthRoutes(router);
  registerAdminRoutes(router);
  return router;
}

const apiRouter = buildRouter();

export async function handleApiRequest(request: Request, env: Env): Promise<Response> {
  const requestId = createRequestId();

  try {
    return await apiRouter.handle(request, env, requestId);
  } catch (error) {
    if (error instanceof AppError) {
      return jsonError(error.code, error.message, requestId, error.status);
    }

    console.error(
      JSON.stringify({
        level: 'error',
        event: 'API_UNHANDLED_ERROR',
        requestId,
        method: request.method.toUpperCase(),
        path: getSafeRequestPath(request),
        errorName: getSafeErrorName(error),
        errorCategory: getSafeErrorCategory(error),
      }),
    );

    return jsonError(
      'INTERNAL_SERVER_ERROR',
      'An unexpected server error occurred',
      requestId,
      500,
    );
  }
}
