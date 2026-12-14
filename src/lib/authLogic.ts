import type {
  AuthForgotPasswordData,
  AuthForgotPasswordRequest,
  AuthLoginData,
  AuthLoginRequest,
  AuthLogoutData,
  AuthRegisterData,
  AuthRegisterRequest,
  AuthResetPasswordData,
  AuthResetPasswordRequest,
  AuthSessionData,
  AuthUser,
  UserRole,
} from '../types/api.ts';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'error';

export interface AuthErrorInfo {
  status: number;
  code: string;
  message: string;
  isNetworkError: boolean;
}

export interface AuthSessionSnapshot {
  status: AuthStatus;
  user: AuthUser | null;
  role: UserRole;
  error: AuthErrorInfo | null;
  sessionNotice: string | null;
}

export type AuthRequestFn = <T>(
  path: string,
  init?: RequestInit,
) => Promise<{ data: T; requestId: string }>;

const ROLE_LEVEL: Record<UserRole, number> = {
  guest: 0,
  user: 1,
  publisher: 2,
  admin: 3,
};

const AUTH_ROUTES = new Set([
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
]);

export function mapBackendUserRole(user: Pick<AuthUser, 'role' | 'isPublisher'>): UserRole {
  if (user.role === 'admin') return 'admin';
  if (user.isPublisher) return 'publisher';
  return 'user';
}

export function hasRequiredRole(
  currentRole: UserRole,
  requiredRole: Exclude<UserRole, 'guest'>,
): boolean {
  return ROLE_LEVEL[currentRole] >= ROLE_LEVEL[requiredRole];
}

export function getDefaultRouteForRole(role: UserRole): string {
  if (role === 'admin') return '/admin';
  if (role === 'publisher') return '/publisher';
  if (role === 'user') return '/dashboard';
  return '/';
}

function getRequiredRoleForPath(pathname: string): Exclude<UserRole, 'guest'> | null {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin';
  if (pathname === '/publisher' || pathname.startsWith('/publisher/')) return 'publisher';
  if (
    pathname === '/dashboard' ||
    pathname.startsWith('/dashboard/') ||
    pathname === '/settings' ||
    pathname.startsWith('/settings/')
  ) {
    return 'user';
  }
  return null;
}

export function resolvePostLoginRedirect(
  role: UserRole,
  requestedFrom?: string | null,
): string {
  const fallback = getDefaultRouteForRole(role);
  if (!requestedFrom || typeof requestedFrom !== 'string') {
    return fallback;
  }

  const trimmed = requestedFrom.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }

  const pathname = trimmed.split('?')[0].split('#')[0];
  if (AUTH_ROUTES.has(pathname)) {
    return fallback;
  }

  const requiredRole = getRequiredRoleForPath(pathname);
  if (requiredRole && !hasRequiredRole(role, requiredRole)) {
    return fallback;
  }

  return trimmed;
}

export function isTurnstileConfigured(siteKey: string | undefined | null): boolean {
  return typeof siteKey === 'string' && siteKey.trim().length > 0;
}

export function validateLoginSubmission(input: {
  email: string;
  password: string;
  turnstileSiteKey: string;
  turnstileToken: string;
}): { ok: true; payload: AuthLoginRequest } | { ok: false; message: string } {
  const email = input.email.trim().toLowerCase();
  if (email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, message: 'Please enter a valid email address.' };
  }

  if (input.password.length < 8 || input.password.length > 128) {
    return { ok: false, message: 'Password must be between 8 and 128 characters.' };
  }

  if (!isTurnstileConfigured(input.turnstileSiteKey)) {
    return {
      ok: false,
      message:
        'Security verification (Cloudflare Turnstile) is not configured. Please set VITE_TURNSTILE_SITE_KEY.',
    };
  }

  const turnstileToken = input.turnstileToken.trim();
  if (!turnstileToken) {
    return { ok: false, message: 'Please complete the security CAPTCHA check before logging in.' };
  }

  return {
    ok: true,
    payload: {
      email,
      password: input.password,
      turnstileToken,
    },
  };
}

export function validateRegisterSubmission(input: {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  termsAccepted: boolean;
  turnstileSiteKey: string;
  turnstileToken: string;
}): { ok: true; payload: AuthRegisterRequest } | { ok: false; message: string } {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    return { ok: false, message: 'Full name must be between 2 and 80 characters.' };
  }

  const email = input.email.trim().toLowerCase();
  if (email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, message: 'Please enter a valid email address.' };
  }

  if (input.password.length < 8 || input.password.length > 128) {
    return { ok: false, message: 'Password must be between 8 and 128 characters.' };
  }

  if (input.password !== input.confirmPassword) {
    return { ok: false, message: 'Password and Confirm Password do not match.' };
  }

  if (!input.termsAccepted) {
    return { ok: false, message: 'You must agree to the Terms and Privacy Policy.' };
  }

  if (!isTurnstileConfigured(input.turnstileSiteKey)) {
    return {
      ok: false,
      message:
        'Security verification (Cloudflare Turnstile) is not configured. Please set VITE_TURNSTILE_SITE_KEY.',
    };
  }

  const turnstileToken = input.turnstileToken.trim();
  if (!turnstileToken) {
    return { ok: false, message: 'Please complete the security CAPTCHA check before registering.' };
  }

  return {
    ok: true,
    payload: {
      name,
      email,
      password: input.password,
      turnstileToken,
    },
  };
}

export function validateForgotPasswordSubmission(input: {
  email: string;
  turnstileSiteKey: string;
  turnstileToken: string;
}): { ok: true; payload: AuthForgotPasswordRequest } | { ok: false; message: string } {
  const email = input.email.trim().toLowerCase();
  if (email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, message: 'Please enter a valid email address.' };
  }

  if (!isTurnstileConfigured(input.turnstileSiteKey)) {
    return {
      ok: false,
      message:
        'Security verification (Cloudflare Turnstile) is not configured. Please set VITE_TURNSTILE_SITE_KEY.',
    };
  }

  const turnstileToken = input.turnstileToken.trim();
  if (!turnstileToken) {
    return {
      ok: false,
      message: 'Please complete the security CAPTCHA check before requesting recovery.',
    };
  }

  return {
    ok: true,
    payload: {
      email,
      turnstileToken,
    },
  };
}

export function validateResetPasswordSubmission(input: {
  token: string;
  password: string;
  confirmPassword: string;
  turnstileSiteKey: string;
  turnstileToken: string;
}): { ok: true; payload: AuthResetPasswordRequest } | { ok: false; message: string } {
  const token = input.token.trim();
  if (token.length < 32 || token.length > 256 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return {
      ok: false,
      message: 'Please provide a valid recovery token from your password reset email.',
    };
  }

  if (input.password.length < 8 || input.password.length > 128) {
    return { ok: false, message: 'New password must be between 8 and 128 characters.' };
  }

  if (input.password !== input.confirmPassword) {
    return { ok: false, message: 'New Password and Confirm Password do not match.' };
  }

  if (!isTurnstileConfigured(input.turnstileSiteKey)) {
    return {
      ok: false,
      message:
        'Security verification (Cloudflare Turnstile) is not configured. Please set VITE_TURNSTILE_SITE_KEY.',
    };
  }

  const turnstileToken = input.turnstileToken.trim();
  if (!turnstileToken) {
    return {
      ok: false,
      message: 'Please complete the security CAPTCHA check before resetting your password.',
    };
  }

  return {
    ok: true,
    payload: {
      token,
      password: input.password,
      turnstileToken,
    },
  };
}

export function classifyAuthError(error: unknown): AuthErrorInfo {
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    'code' in error &&
    'message' in error
  ) {
    const err = error as { status: number; code: string; message: string };
    const isNetworkError = err.status === 0 || err.code === 'NETWORK_ERROR';

    if (isNetworkError) {
      return {
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Network error: Unable to reach ReviewHub API. Check your internet connection.',
        isNetworkError: true,
      };
    }

    if (err.status === 503) {
      return {
        status: 503,
        code: err.code,
        message: err.message || 'Authentication security service is currently unavailable.',
        isNetworkError: false,
      };
    }

    return {
      status: err.status,
      code: err.code,
      message: err.message || 'Authentication request failed.',
      isNetworkError: false,
    };
  }

  return {
    status: 0,
    code: 'UNEXPECTED_ERROR',
    message: 'An unexpected error occurred. Please try again.',
    isNetworkError: false,
  };
}

export type AuthSnapshotListener = (snapshot: AuthSessionSnapshot) => void;

export interface AuthSessionController {
  getSnapshot: () => AuthSessionSnapshot;
  subscribe: (listener: AuthSnapshotListener) => () => void;
  refreshSession: () => Promise<AuthSessionSnapshot>;
  login: (payload: AuthLoginRequest) => Promise<AuthUser>;
  register: (payload: AuthRegisterRequest) => Promise<AuthRegisterData>;
  logout: () => Promise<void>;
  markSessionExpired: (message?: string) => AuthSessionSnapshot;
  clearSessionNotice: () => AuthSessionSnapshot;
}

export function createAuthSessionController(requestFn: AuthRequestFn): AuthSessionController {
  let snapshot: AuthSessionSnapshot = {
    status: 'loading',
    user: null,
    role: 'guest',
    error: null,
    sessionNotice: null,
  };

  const listeners = new Set<AuthSnapshotListener>();

  // Generation & sequence guards prevent stale session responses from overwriting newer login/logout state
  let authGeneration = 0;
  let refreshSeq = 0;
  let inFlightRefresh: Promise<AuthSessionSnapshot> | null = null;
  let inFlightRefreshSeq = 0;
  let inFlightRefreshGen = -1;
  let inFlightMutation = false;

  const setSnapshot = (next: AuthSessionSnapshot) => {
    snapshot = next;
    for (const listener of listeners) {
      listener(snapshot);
    }
  };

  const subscribe = (listener: AuthSnapshotListener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const refreshSession = (): Promise<AuthSessionSnapshot> => {
    if (inFlightRefresh && inFlightRefreshGen === authGeneration) {
      return inFlightRefresh;
    }

    const expectedGen = authGeneration;
    const seq = ++refreshSeq;

    if (snapshot.status !== 'loading' || snapshot.error !== null) {
      setSnapshot({
        ...snapshot,
        status: 'loading',
        error: null,
      });
    }

    inFlightRefreshGen = expectedGen;
    inFlightRefreshSeq = seq;

    const task = (async () => {
      try {
        const res = await requestFn<AuthSessionData>('/auth/session', { method: 'GET' });
        if (expectedGen !== authGeneration || seq !== refreshSeq) {
          return snapshot;
        }

        if (res.data.authenticated && res.data.user) {
          setSnapshot({
            status: 'authenticated',
            user: res.data.user,
            role: mapBackendUserRole(res.data.user),
            error: null,
            sessionNotice: null,
          });
        } else {
          setSnapshot({
            status: 'unauthenticated',
            user: null,
            role: 'guest',
            error: null,
            sessionNotice: snapshot.sessionNotice,
          });
        }
      } catch (error) {
        if (expectedGen !== authGeneration || seq !== refreshSeq) {
          return snapshot;
        }

        setSnapshot({
          status: 'error',
          user: null,
          role: 'guest',
          error: classifyAuthError(error),
          sessionNotice: null,
        });
      } finally {
        if (inFlightRefreshSeq === seq) {
          inFlightRefresh = null;
        }
      }

      return snapshot;
    })();

    inFlightRefresh = task;
    return task;
  };

  const login = async (payload: AuthLoginRequest): Promise<AuthUser> => {
    if (inFlightMutation) {
      throw {
        status: 409,
        code: 'DUPLICATE_REQUEST',
        message: 'A request is already in progress. Please wait.',
      };
    }

    inFlightMutation = true;
    try {
      const res = await requestFn<AuthLoginData>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const loggedInUser = res.data.user;
      authGeneration += 1;
      inFlightRefresh = null;

      setSnapshot({
        status: 'authenticated',
        user: loggedInUser,
        role: mapBackendUserRole(loggedInUser),
        error: null,
        sessionNotice: null,
      });
      return loggedInUser;
    } finally {
      inFlightMutation = false;
    }
  };

  const register = async (payload: AuthRegisterRequest): Promise<AuthRegisterData> => {
    if (inFlightMutation) {
      throw {
        status: 409,
        code: 'DUPLICATE_REQUEST',
        message: 'A request is already in progress. Please wait.',
      };
    }

    inFlightMutation = true;
    try {
      const res = await requestFn<AuthRegisterData>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return res.data;
    } finally {
      inFlightMutation = false;
    }
  };

  const logout = async (): Promise<void> => {
    if (inFlightMutation) {
      throw {
        status: 409,
        code: 'DUPLICATE_REQUEST',
        message: 'A logout request is already in progress.',
      };
    }

    inFlightMutation = true;
    try {
      await requestFn<AuthLogoutData>('/auth/logout', { method: 'POST' });

      // Only clear local session after backend confirms logout
      authGeneration += 1;
      inFlightRefresh = null;

      setSnapshot({
        status: 'unauthenticated',
        user: null,
        role: 'guest',
        error: null,
        sessionNotice: null,
      });
    } finally {
      inFlightMutation = false;
    }
  };

  const markSessionExpired = (
    message = 'Your session has expired. Please log in again.',
  ): AuthSessionSnapshot => {
    authGeneration += 1;
    inFlightRefresh = null;

    setSnapshot({
      status: 'unauthenticated',
      user: null,
      role: 'guest',
      error: null,
      sessionNotice: message,
    });
    return snapshot;
  };

  const clearSessionNotice = (): AuthSessionSnapshot => {
    if (snapshot.sessionNotice === null) {
      return snapshot;
    }
    setSnapshot({
      ...snapshot,
      sessionNotice: null,
    });
    return snapshot;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe,
    refreshSession,
    login,
    register,
    logout,
    markSessionExpired,
    clearSessionNotice,
  };
}
