import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiClientError, apiRequest } from '../src/lib/apiClient.ts';
import {
  classifyAuthError,
  createAuthSessionController,
  getDefaultRouteForRole,
  hasRequiredRole,
  isTurnstileConfigured,
  mapBackendUserRole,
  resolvePostLoginRedirect,
  validateLoginSubmission,
  validateRegisterSubmission,
} from '../src/lib/authLogic.ts';

function createJsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('1. Unauthenticated session hydration transitions to guest', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(url, '/api/v1/auth/session');
    return createJsonResponse(200, {
      success: true,
      data: { authenticated: false, user: null },
      requestId: 'req-unauth',
    });
  };

  try {
    const controller = createAuthSessionController(apiRequest);
    const snap = await controller.refreshSession();
    assert.equal(snap.status, 'unauthenticated');
    assert.equal(snap.role, 'guest');
    assert.equal(snap.user, null);
    assert.equal(snap.error, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('2. Authenticated session hydration maps user, publisher, and admin roles', async () => {
  assert.equal(mapBackendUserRole({ role: 'user', isPublisher: false }), 'user');
  assert.equal(mapBackendUserRole({ role: 'user', isPublisher: true }), 'publisher');
  assert.equal(mapBackendUserRole({ role: 'admin', isPublisher: false }), 'admin');
  assert.equal(mapBackendUserRole({ role: 'admin', isPublisher: true }), 'admin');

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    createJsonResponse(200, {
      success: true,
      data: {
        authenticated: true,
        user: {
          id: 'u-pub-1',
          name: 'Verified Pub',
          username: 'pub_user',
          role: 'user',
          isPublisher: true,
          emailVerified: true,
        },
      },
      requestId: 'req-auth',
    });

  try {
    const controller = createAuthSessionController(apiRequest);
    const snap = await controller.refreshSession();
    assert.equal(snap.status, 'authenticated');
    assert.equal(snap.role, 'publisher');
    assert.equal(snap.user?.username, 'pub_user');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('3. Successful login updates session state and resolves safe role-based redirects', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/v1/auth/login');
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'include');
    return createJsonResponse(200, {
      success: true,
      data: {
        authenticated: true,
        user: {
          id: 'u-adm-1',
          name: 'Super Admin',
          username: 'admin_root',
          role: 'admin',
          isPublisher: false,
        },
      },
      requestId: 'req-login-ok',
    });
  };

  try {
    const controller = createAuthSessionController(apiRequest);
    const user = await controller.login({
      email: 'admin@gmail.com',
      password: 'StrongPassword123',
      turnstileToken: 'valid-token-value',
    });

    const snap = controller.getSnapshot();
    assert.equal(user.role, 'admin');
    assert.equal(snap.status, 'authenticated');
    assert.equal(snap.role, 'admin');
    assert.equal(getDefaultRouteForRole('admin'), '/admin');
    assert.equal(resolvePostLoginRedirect('admin', '/admin/xelvor'), '/admin/xelvor');
    assert.equal(resolvePostLoginRedirect('user', '/admin'), '/dashboard');
    assert.equal(resolvePostLoginRedirect('user', 'https://evil.example'), '/dashboard');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('4. Invalid credentials (401) throw ApiClientError and keep user unauthenticated', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    createJsonResponse(401, {
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Invalid email or password.' },
      requestId: 'req-login-401',
    });

  try {
    const controller = createAuthSessionController(apiRequest);
    await assert.rejects(
      () =>
        controller.login({
          email: 'user@gmail.com',
          password: 'WrongPassword123',
          turnstileToken: 'valid-token-value',
        }),
      (err) => err instanceof ApiClientError && err.status === 401 && err.code === 'UNAUTHORIZED',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('5. Session expired clears user and sets session expiration notice', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    createJsonResponse(200, {
      success: true,
      data: {
        authenticated: true,
        user: {
          id: 'u-1',
          name: 'User One',
          username: 'user_one',
          role: 'user',
          isPublisher: false,
          emailVerified: true,
        },
      },
      requestId: 'req-init',
    });

  try {
    const controller = createAuthSessionController(apiRequest);
    await controller.refreshSession();
    assert.equal(controller.getSnapshot().status, 'authenticated');

    const expiredSnap = controller.markSessionExpired();
    assert.equal(expiredSnap.status, 'unauthenticated');
    assert.equal(expiredSnap.role, 'guest');
    assert.equal(expiredSnap.user, null);
    assert.match(expiredSnap.sessionNotice ?? '', /expired/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('6. Logout calls POST /api/v1/auth/logout and clears session state', async () => {
  const originalFetch = globalThis.fetch;
  let callIndex = 0;
  globalThis.fetch = async (url, init) => {
    callIndex += 1;
    if (callIndex === 1) {
      return createJsonResponse(200, {
        success: true,
        data: {
          authenticated: true,
          user: {
            id: 'u-1',
            name: 'User One',
            username: 'user_one',
            role: 'user',
            isPublisher: false,
            emailVerified: true,
          },
        },
        requestId: 'req-1',
      });
    }
    assert.equal(url, '/api/v1/auth/logout');
    assert.equal(init.method, 'POST');
    return createJsonResponse(200, {
      success: true,
      data: { loggedOut: true },
      requestId: 'req-logout',
    });
  };

  try {
    const controller = createAuthSessionController(apiRequest);
    await controller.refreshSession();
    assert.equal(controller.getSnapshot().status, 'authenticated');

    await controller.logout();
    const afterLogout = controller.getSnapshot();
    assert.equal(afterLogout.status, 'unauthenticated');
    assert.equal(afterLogout.role, 'guest');
    assert.equal(afterLogout.user, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('7. Unauthorized role access checks enforce hierarchy strictly', () => {
  assert.equal(hasRequiredRole('guest', 'user'), false);
  assert.equal(hasRequiredRole('user', 'user'), true);
  assert.equal(hasRequiredRole('user', 'publisher'), false);
  assert.equal(hasRequiredRole('user', 'admin'), false);
  assert.equal(hasRequiredRole('publisher', 'user'), true);
  assert.equal(hasRequiredRole('publisher', 'publisher'), true);
  assert.equal(hasRequiredRole('publisher', 'admin'), false);
  assert.equal(hasRequiredRole('admin', 'user'), true);
  assert.equal(hasRequiredRole('admin', 'publisher'), true);
  assert.equal(hasRequiredRole('admin', 'admin'), true);
});

test('8. Network errors are distinguished from backend errors', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };

  try {
    const controller = createAuthSessionController(apiRequest);
    const snap = await controller.refreshSession();
    assert.equal(snap.status, 'error');
    assert.equal(snap.error?.isNetworkError, true);
    assert.equal(snap.error?.code, 'NETWORK_ERROR');

    const backendErr = classifyAuthError(
      new ApiClientError(503, 'SERVICE_UNAVAILABLE', 'CAPTCHA provider missing'),
    );
    assert.equal(backendErr.isNetworkError, false);
    assert.equal(backendErr.status, 503);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('9. Missing Turnstile configuration rejects submission without fake tokens', () => {
  assert.equal(isTurnstileConfigured(''), false);
  assert.equal(isTurnstileConfigured('   '), false);
  assert.equal(isTurnstileConfigured('0x4AAAAAA_valid_site_key'), true);

  const loginCheck = validateLoginSubmission({
    email: 'user@gmail.com',
    password: 'StrongPassword123',
    turnstileSiteKey: '',
    turnstileToken: '',
  });
  assert.equal(loginCheck.ok, false);

  const regCheck = validateRegisterSubmission({
    name: 'Test User',
    email: 'user@gmail.com',
    password: 'StrongPassword123',
    confirmPassword: 'StrongPassword123',
    termsAccepted: true,
    turnstileSiteKey: '',
    turnstileToken: '',
  });
  assert.equal(regCheck.ok, false);
});

test('10. Duplicate submit and concurrent session refresh are prevented', async () => {
  const originalFetch = globalThis.fetch;
  let sessionFetchCount = 0;
  let loginFetchCount = 0;
  let releaseLogin;

  globalThis.fetch = async (url) => {
    if (url === '/api/v1/auth/session') {
      sessionFetchCount += 1;
      return createJsonResponse(200, {
        success: true,
        data: { authenticated: false, user: null },
        requestId: 'req-s',
      });
    }
    loginFetchCount += 1;
    await new Promise((resolve) => {
      releaseLogin = resolve;
    });
    return createJsonResponse(200, {
      success: true,
      data: {
        authenticated: true,
        user: {
          id: 'u-1',
          name: 'User',
          username: 'user_1',
          role: 'user',
          isPublisher: false,
        },
      },
      requestId: 'req-l',
    });
  };

  try {
    const controller = createAuthSessionController(apiRequest);
    await Promise.all([controller.refreshSession(), controller.refreshSession()]);
    assert.equal(sessionFetchCount, 1);

    const firstLogin = controller.login({
      email: 'user@gmail.com',
      password: 'StrongPassword123',
      turnstileToken: 'token-1',
    });

    await assert.rejects(
      () =>
        controller.login({
          email: 'user@gmail.com',
          password: 'StrongPassword123',
          turnstileToken: 'token-2',
        }),
      (err) => err && err.code === 'DUPLICATE_REQUEST',
    );

    releaseLogin();
    await firstLogin;
    assert.equal(loginFetchCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('11. Registration validates confirmPassword locally and handles emailDeliveryAvailable: false', async () => {
  const mismatch = validateRegisterSubmission({
    name: 'Test User',
    email: 'user@gmail.com',
    password: 'StrongPassword123',
    confirmPassword: 'DifferentPassword123',
    termsAccepted: true,
    turnstileSiteKey: 'site-key-123',
    turnstileToken: 'cf-token-123',
  });
  assert.equal(mismatch.ok, false);

  const valid = validateRegisterSubmission({
    name: 'Test User',
    email: 'user@gmail.com',
    password: 'StrongPassword123',
    confirmPassword: 'StrongPassword123',
    termsAccepted: true,
    turnstileSiteKey: 'site-key-123',
    turnstileToken: 'cf-token-123',
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal('confirmPassword' in valid.payload, false);
  }

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/v1/auth/register');
    assert.equal(init.method, 'POST');
    return createJsonResponse(201, {
      success: true,
      data: {
        registered: true,
        emailVerificationPending: true,
        emailDeliveryAvailable: false,
        notice: 'Verification email was not dispatched because no free email delivery provider is configured yet.',
      },
      requestId: 'req-reg',
    });
  };

  try {
    const controller = createAuthSessionController(apiRequest);
    const res = await controller.register(valid.payload);
    assert.equal(res.registered, true);
    assert.equal(res.emailDeliveryAvailable, false);
    assert.notEqual(controller.getSnapshot().status, 'authenticated');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
