let capturedFragmentToken: string | null = null;
let rejectedQueryToken = false;

export function parseResetFragmentToken(hash: string): string | null {
  if (!hash || !hash.startsWith('#')) return null;
  const params = new URLSearchParams(hash.slice(1));
  const raw = params.get('token')?.trim() ?? '';
  if (raw.length < 32 || raw.length > 256 || !/^[A-Za-z0-9_-]+$/.test(raw)) {
    return null;
  }
  return raw;
}

/**
 * Must execute synchronously BEFORE React mounts or third-party scripts (Turnstile) load.
 * Rejects/ignores ?token= query parameters while scrubbing both query and hash from URL history.
 */
export function captureAndScrubResetTokenFromUrl(): void {
  if (typeof window === 'undefined') return;

  const normalizedPath = window.location.pathname.replace(/\/+$/, '') || '/';
  if (normalizedPath !== '/reset-password') return;

  const hasSearch = window.location.search.length > 0;
  const hasHash = window.location.hash.length > 0;

  if (hasSearch) {
    const queryParams = new URLSearchParams(window.location.search);
    if (queryParams.has('token')) {
      rejectedQueryToken = true;
    }
  }

  if (hasHash) {
    const parsed = parseResetFragmentToken(window.location.hash);
    if (parsed) {
      capturedFragmentToken = parsed;
    }
  }

  if (hasSearch || hasHash) {
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      // Ignore history restriction in sandboxed environments
    }
  }
}

export function getCapturedResetTokenState(): {
  token: string | null;
  queryTokenRejected: boolean;
} {
  return {
    token: capturedFragmentToken,
    queryTokenRejected: rejectedQueryToken,
  };
}

export function clearCapturedResetToken(): void {
  capturedFragmentToken = null;
  rejectedQueryToken = false;
}
