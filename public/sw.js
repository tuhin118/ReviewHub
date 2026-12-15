const CACHE_NAME = 'reviewhub-shell-v2';
const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/offline.html',
  '/icons/icon.svg',
];

function isSensitiveBypassPath(pathname) {
  const lower = pathname.toLowerCase();
  return (
    lower === '/reset-password' ||
    lower.startsWith('/reset-password/') ||
    lower === '/forgot-password' ||
    lower.startsWith('/forgot-password/') ||
    lower === '/login' ||
    lower.startsWith('/login/') ||
    lower === '/register' ||
    lower.startsWith('/register/')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((oldKey) => caches.delete(oldKey)),
      ),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache or intercept API endpoints or sensitive auth/reset routes
  if (url.pathname.startsWith('/api/') || isSensitiveBypassPath(url.pathname)) {
    return;
  }

  // Navigation requests: network first, fallback to cached shell or offline.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cachedHome = await caches.match('/');
        return cachedHome || caches.match('/offline.html');
      }),
    );
    return;
  }

  // Static assets: cache first, then network
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      });
    }),
  );
});
