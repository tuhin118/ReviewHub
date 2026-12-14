export interface Env {
  DB: D1Database;
  ENVIRONMENT?: string;
  APP_NAME?: string;
  APP_ORIGIN?: string;
  TURNSTILE_SECRET_KEY?: string;
  PASSWORD_PEPPER?: string;
  PASSWORD_PEPPER_V2?: string;
  PASSWORD_PEPPER_ACTIVE_VERSION?: string;
  ALLOW_LEGACY_UNPEPPERED_LOGIN?: string;
  RATE_LIMIT_HMAC_SECRET?: string;
  RATE_LIMIT_HMAC_SECRET_PREVIOUS?: string;
  RATE_LIMIT_ROTATION_ACTIVE?: string;
  RATE_LIMIT_KEY_VERSION?: string;
  AUTH_HMAC_ROTATION_DRAIN?: string;
  BREVO_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_FROM_NAME?: string;
  ADMIN_BOOTSTRAP_SECRET?: string;
}

export interface AuthenticatedUser {
  id: string;
  name: string;
  username: string;
  email: string;
  role: 'user' | 'admin';
  isPublisher: boolean;
  emailVerified: boolean;
  sessionId: string;
  permissions: string[];
}

export interface ApiRequestContext {
  request: Request;
  env: Env;
  requestId: string;
  params: Record<string, string>;
  url: URL;
  user?: AuthenticatedUser;
}

export type RouteHandler = (ctx: ApiRequestContext) => Promise<Response>;
