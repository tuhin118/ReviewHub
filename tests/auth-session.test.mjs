import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthBindings } from '../src/contexts/authRuntime.ts';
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

function depsChanged(prev, next) {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

/**
 * Lightweight zero-dependency React hooks & StrictMode simulator
 * that executes the actual production AuthProvider from authRuntime.ts.
 */
function mountProductionAuthProvider(requestFn, { strictMode = true } = {}) {
  const slots = [];
  const effectSlots = [];
  let hookCursor = 0;
  let effectCursor = 0;
  let mounted = false;
  let isRendering = false;
  let isFlushingEffects = false;
  let needsRerender = false;
  let latestValue = null;
  let unmountedSetStateCalls = 0;

  const hookAdapter = {
    createContext(defaultValue) {
      const ctx = {
        _default: defaultValue,
        Provider() {
          return null;
        },
      };
      return ctx;
    },
    createElement(type, props, ...children) {
      return { type, props: { ...(props ?? {}), children } };
    },
    useRef(initialValue) {
      const idx = hookCursor++;
      if (!(idx in slots)) {
        slots[idx] = { current: initialValue };
      }
      return slots[idx];
    },
    useState(initialArg) {
      const idx = hookCursor++;
      if (!(idx in slots)) {
        slots[idx] = typeof initialArg === 'function' ? initialArg() : initialArg;
      }
      const setState = (updater) => {
        if (!mounted && !isRendering && !isFlushingEffects) {
          unmountedSetStateCalls += 1;
          return;
        }
        const nextVal = typeof updater === 'function' ? updater(slots[idx]) : updater;
        if (Object.is(slots[idx], nextVal)) return;
        slots[idx] = nextVal;
        if (isRendering || isFlushingEffects) {
          needsRerender = true;
        } else if (mounted) {
          rerender();
        }
      };
      return [slots[idx], setState];
    },
    useCallback(fn, deps) {
      const idx = hookCursor++;
      const prev = slots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        slots[idx] = { fn, deps };
      }
      return slots[idx].fn;
    },
    useMemo(factory, deps) {
      const idx = hookCursor++;
      const prev = slots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        slots[idx] = { value: factory(), deps };
      }
      return slots[idx].value;
    },
    useEffect(effectFn, deps) {
      const idx = effectCursor++;
      const prev = effectSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        effectSlots[idx] = {
          effectFn,
          deps,
          cleanup: prev?.cleanup ?? null,
          pending: true,
        };
      }
    },
    useContext() {
      return latestValue;
    },
  };

  const { AuthProvider } = createAuthBindings(hookAdapter, requestFn);

  function flushPendingEffects() {
    isFlushingEffects = true;
    try {
      for (const slot of effectSlots) {
        if (slot.pending) {
          slot.pending = false;
          if (typeof slot.cleanup === 'function') {
            slot.cleanup();
          }
          slot.cleanup = slot.effectFn() ?? null;
        }
      }
    } finally {
      isFlushingEffects = false;
    }
  }

  function runCleanups() {
    isFlushingEffects = true;
    try {
      for (const slot of effectSlots) {
        if (typeof slot.cleanup === 'function') {
          slot.cleanup();
          slot.cleanup = null;
        }
      }
    } finally {
      isFlushingEffects = false;
    }
  }

  function rerender() {
    if (!mounted) return;
    do {
      needsRerender = false;
      isRendering = true;
      hookCursor = 0;
      effectCursor = 0;
      const el = AuthProvider({ children: null });
      latestValue = el.props.value;
      isRendering = false;
      flushPendingEffects();
    } while (needsRerender && mounted);
  }

  mounted = true;
  rerender();

  if (strictMode) {
    // React 19 StrictMode: simulated unmount cleanup -> simulated remount
    runCleanups();
    for (const slot of effectSlots) {
      slot.pending = true;
    }
    flushPendingEffects();
    if (needsRerender) {
      rerender();
    }
  }

  return {
    getValue: () => latestValue,
    getUnmountedSetStateCalls: () => unmountedSetStateCalls,
    unmount() {
      mounted = false;
      runCleanups();
    },
  };
}

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

test('1. Production AuthProvider (StrictMode) hydrates unauthenticated session with a single fetch', async () => {
  let sessionCalls = 0;
  const host = mountProductionAuthProvider(
    async (url) => {
      assert.equal(url, '/auth/session');
      sessionCalls += 1;
      return {
        data: { authenticated: false, user: null },
        requestId: 'req-unauth',
      };
    },
    { strictMode: true },
  );

  await flushMicrotasks();

  assert.equal(sessionCalls, 1);
  assert.equal(host.getValue().status, 'unauthenticated');
  assert.equal(host.getValue().role, 'guest');
  assert.equal(host.getValue().user, null);
  host.unmount();
});

test('2. Production AuthProvider (StrictMode) hydrates authenticated user and maps publisher/admin roles', async () => {
  const host = mountProductionAuthProvider(
    async () => ({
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
      requestId: 'req-auth-pub',
    }),
    { strictMode: true },
  );

  await flushMicrotasks();

  assert.equal(host.getValue().status, 'authenticated');
  assert.equal(host.getValue().role, 'publisher');
  assert.equal(host.getValue().user?.username, 'pub_user');
  host.unmount();

  assert.equal(mapBackendUserRole({ role: 'user', isPublisher: false }), 'user');
  assert.equal(mapBackendUserRole({ role: 'user', isPublisher: true }), 'publisher');
  assert.equal(mapBackendUserRole({ role: 'admin', isPublisher: false }), 'admin');
});

test('3. Production AuthProvider login handles invalid credentials (401) and successful admin login', async () => {
  let mode = 'unauth';
  const host = mountProductionAuthProvider(async (url) => {
    if (url === '/auth/session') {
      return { data: { authenticated: false, user: null }, requestId: 'req-s' };
    }
    if (url === '/auth/login' && mode === 'fail') {
      throw new ApiClientError(401, 'UNAUTHORIZED', 'Invalid email or password.');
    }
    return {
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
      requestId: 'req-l-ok',
    };
  });

  await flushMicrotasks();
  assert.equal(host.getValue().status, 'unauthenticated');

  mode = 'fail';
  await assert.rejects(
    () =>
      host.getValue().login({
        email: 'admin@gmail.com',
        password: 'WrongPassword123',
        turnstileToken: 'cf-token',
      }),
    (err) => err instanceof ApiClientError && err.status === 401,
  );
  assert.equal(host.getValue().status, 'unauthenticated');

  mode = 'ok';
  const loggedIn = await host.getValue().login({
    email: 'admin@gmail.com',
    password: 'CorrectPassword123',
    turnstileToken: 'cf-token',
  });
  assert.equal(loggedIn.role, 'admin');
  assert.equal(host.getValue().status, 'authenticated');
  assert.equal(host.getValue().role, 'admin');
  host.unmount();
});

test('4. Production AuthProvider logout succeeds and clears session state', async () => {
  const host = mountProductionAuthProvider(async (url, init) => {
    if (url === '/auth/session') {
      return {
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
        requestId: 'req-s',
      };
    }
    assert.equal(url, '/auth/logout');
    assert.equal(init.method, 'POST');
    return { data: { loggedOut: true }, requestId: 'req-out' };
  });

  await flushMicrotasks();
  assert.equal(host.getValue().status, 'authenticated');

  await host.getValue().logout();
  assert.equal(host.getValue().status, 'unauthenticated');
  assert.equal(host.getValue().role, 'guest');
  assert.equal(host.getValue().user, null);
  assert.equal(host.getValue().logoutError, null);
  assert.equal(host.getValue().isLoggingOut, false);
  host.unmount();
});

test('5. Production AuthProvider logout failure preserves session, distinguishes network vs server error, and supports retry', async () => {
  let logoutMode = 'network';
  const host = mountProductionAuthProvider(async (url) => {
    if (url === '/auth/session') {
      return {
        data: {
          authenticated: true,
          user: {
            id: 'u-adm',
            name: 'Admin User',
            username: 'admin_u',
            role: 'admin',
            isPublisher: false,
            emailVerified: true,
          },
        },
        requestId: 'req-s',
      };
    }
    if (url === '/auth/logout') {
      if (logoutMode === 'network') {
        throw new ApiClientError(0, 'NETWORK_ERROR', 'Unable to reach ReviewHub API.');
      }
      if (logoutMode === 'server') {
        throw new ApiClientError(500, 'INTERNAL_SERVER_ERROR', 'An unexpected server error occurred');
      }
      return { data: { loggedOut: true }, requestId: 'req-out-ok' };
    }
    throw new Error(`Unexpected URL: ${url}`);
  });

  await flushMicrotasks();
  assert.equal(host.getValue().status, 'authenticated');

  // Network error on logout -> keeps authenticated session + sets logoutError.isNetworkError = true
  await assert.rejects(() => host.getValue().logout());
  assert.equal(host.getValue().status, 'authenticated');
  assert.equal(host.getValue().user?.username, 'admin_u');
  assert.equal(host.getValue().logoutError?.isNetworkError, true);
  assert.equal(host.getValue().isLoggingOut, false);

  // Backend 500 error on retry -> keeps authenticated session + sets isNetworkError = false
  logoutMode = 'server';
  await assert.rejects(() => host.getValue().logout());
  assert.equal(host.getValue().status, 'authenticated');
  assert.equal(host.getValue().logoutError?.isNetworkError, false);
  assert.equal(host.getValue().logoutError?.code, 'INTERNAL_SERVER_ERROR');

  // Retry succeeds -> clears session & logoutError
  logoutMode = 'ok';
  await host.getValue().logout();
  assert.equal(host.getValue().status, 'unauthenticated');
  assert.equal(host.getValue().user, null);
  assert.equal(host.getValue().logoutError, null);
  host.unmount();
});

test('6. Race condition: slow initial session response must NOT overwrite completed login', async () => {
  let resolveSlowSession;
  const host = mountProductionAuthProvider(async (url) => {
    if (url === '/auth/session') {
      return new Promise((resolve) => {
        resolveSlowSession = resolve;
      });
    }
    if (url === '/auth/login') {
      return {
        data: {
          authenticated: true,
          user: {
            id: 'u-adm-2',
            name: 'Admin Two',
            username: 'admin_two',
            role: 'admin',
            isPublisher: false,
          },
        },
        requestId: 'req-login-fast',
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  });

  assert.equal(host.getValue().status, 'loading');

  await host.getValue().login({
    email: 'admin@gmail.com',
    password: 'StrongPassword123',
    turnstileToken: 'cf-token',
  });
  assert.equal(host.getValue().status, 'authenticated');
  assert.equal(host.getValue().user?.username, 'admin_two');

  // Slow initial /auth/session resolves late as unauthenticated -> must be ignored!
  resolveSlowSession({ data: { authenticated: false, user: null }, requestId: 'req-stale' });
  await flushMicrotasks();

  assert.equal(host.getValue().status, 'authenticated');
  assert.equal(host.getValue().role, 'admin');
  assert.equal(host.getValue().user?.username, 'admin_two');
  host.unmount();
});

test('7. Race condition: slow session response must NOT re-authenticate after logout', async () => {
  let sessionCall = 0;
  let resolveSlowRefresh;
  const host = mountProductionAuthProvider(async (url) => {
    if (url === '/auth/session') {
      sessionCall += 1;
      if (sessionCall === 1) {
        return {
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
          requestId: 'req-s1',
        };
      }
      return new Promise((resolve) => {
        resolveSlowRefresh = resolve;
      });
    }
    if (url === '/auth/logout') {
      return { data: { loggedOut: true }, requestId: 'req-out' };
    }
    throw new Error(`Unexpected URL: ${url}`);
  });

  await flushMicrotasks();
  assert.equal(host.getValue().status, 'authenticated');

  const slowRefresh = host.getValue().refreshSession();
  await host.getValue().logout();
  assert.equal(host.getValue().status, 'unauthenticated');

  // Stale refresh resolves late with old authenticated user -> must be ignored!
  resolveSlowRefresh({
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
    requestId: 'req-stale-auth',
  });
  await slowRefresh;

  assert.equal(host.getValue().status, 'unauthenticated');
  assert.equal(host.getValue().role, 'guest');
  assert.equal(host.getValue().user, null);
  host.unmount();
});

test('8. Production AuthProvider deduplicates concurrent refreshSession calls and prevents unmounted state updates', async () => {
  let sessionFetchCount = 0;
  let resolvePending;
  const host = mountProductionAuthProvider(async (url) => {
    assert.equal(url, '/auth/session');
    sessionFetchCount += 1;
    return new Promise((resolve) => {
      resolvePending = resolve;
    });
  });

  // Initial mount already triggered 1 fetch; calling refreshSession twice concurrently must reuse it
  await Promise.resolve();
  const r1 = host.getValue().refreshSession();
  const r2 = host.getValue().refreshSession();
  assert.equal(sessionFetchCount, 1);

  host.unmount();
  resolvePending({ data: { authenticated: false, user: null }, requestId: 'req-late' });
  await Promise.all([r1, r2]);

  assert.equal(host.getUnmountedSetStateCalls(), 0);
});

test('9. Network error via apiRequest distinguishes network failure from backend errors', async () => {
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

test('10. Role hierarchy, safe redirects, Turnstile missing guard, duplicate login guard, and registration validation', async () => {
  assert.equal(hasRequiredRole('guest', 'user'), false);
  assert.equal(hasRequiredRole('user', 'publisher'), false);
  assert.equal(hasRequiredRole('user', 'admin'), false);
  assert.equal(hasRequiredRole('publisher', 'admin'), false);
  assert.equal(hasRequiredRole('admin', 'admin'), true);

  assert.equal(getDefaultRouteForRole('admin'), '/admin');
  assert.equal(resolvePostLoginRedirect('admin', '/admin/xelvor'), '/admin/xelvor');
  assert.equal(resolvePostLoginRedirect('user', '/admin'), '/dashboard');
  assert.equal(resolvePostLoginRedirect('user', 'https://evil.example'), '/dashboard');

  assert.equal(isTurnstileConfigured(''), false);
  assert.equal(validateLoginSubmission({
    email: 'user@gmail.com',
    password: 'StrongPassword123',
    turnstileSiteKey: '',
    turnstileToken: '',
  }).ok, false);

  const regValid = validateRegisterSubmission({
    name: 'Test User',
    email: 'user@gmail.com',
    password: 'StrongPassword123',
    confirmPassword: 'StrongPassword123',
    termsAccepted: true,
    turnstileSiteKey: 'site-key-123',
    turnstileToken: 'cf-token-123',
  });
  assert.equal(regValid.ok, true);
  if (regValid.ok) {
    assert.equal('confirmPassword' in regValid.payload, false);
  }

  let releaseLogin;
  const controller = createAuthSessionController(async () => {
    await new Promise((resolve) => {
      releaseLogin = resolve;
    });
    return {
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
      requestId: 'req-dup',
    };
  });

  const first = controller.login({
    email: 'user@gmail.com',
    password: 'StrongPassword123',
    turnstileToken: 't1',
  });
  await assert.rejects(
    () =>
      controller.login({
        email: 'user@gmail.com',
        password: 'StrongPassword123',
        turnstileToken: 't2',
      }),
    (err) => err && err.code === 'DUPLICATE_REQUEST',
  );
  releaseLogin();
  await first;
});
