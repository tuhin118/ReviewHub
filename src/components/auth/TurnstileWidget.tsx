import { useEffect, useRef, useState } from 'react';
import { isTurnstileConfigured } from '../../lib/authLogic';

interface TurnstileRenderOptions {
  sitekey: string;
  theme?: 'dark' | 'light' | 'auto';
  size?: 'normal' | 'compact' | 'flexible';
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: () => void;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

type WindowWithTurnstile = Window & {
  turnstile?: TurnstileApi;
};

const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let turnstileScriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstileApi(): Promise<TurnstileApi> {
  const win = window as WindowWithTurnstile;
  if (win.turnstile) {
    return Promise.resolve(win.turnstile);
  }

  if (turnstileScriptPromise) {
    return turnstileScriptPromise;
  }

  turnstileScriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
    );

    const onReady = () => {
      if (win.turnstile) {
        resolve(win.turnstile);
      } else {
        turnstileScriptPromise = null;
        reject(new Error('Cloudflare Turnstile failed to initialize.'));
      }
    };

    const onError = () => {
      turnstileScriptPromise = null;
      reject(new Error('Unable to load Cloudflare Turnstile verification widget.'));
    };

    if (existing) {
      existing.addEventListener('load', onReady, { once: true });
      existing.addEventListener('error', onError, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', onReady, { once: true });
    script.addEventListener('error', onError, { once: true });
    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

interface TurnstileWidgetProps {
  siteKey: string;
  resetSignal: number;
  onTokenChange: (token: string) => void;
}

export function TurnstileWidget({
  siteKey,
  resetSignal,
  onTokenChange,
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenChangeRef = useRef(onTokenChange);

  const [widgetError, setWidgetError] = useState<string | null>(null);
  const configured = isTurnstileConfigured(siteKey);

  useEffect(() => {
    onTokenChangeRef.current = onTokenChange;
  }, [onTokenChange]);

  useEffect(() => {
    if (!configured) {
      onTokenChangeRef.current('');
      return;
    }

    let cancelled = false;
    setWidgetError(null);

    loadTurnstileApi()
      .then((api) => {
        if (cancelled || !containerRef.current) return;

        if (widgetIdRef.current) {
          api.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }

        widgetIdRef.current = api.render(containerRef.current, {
          sitekey: siteKey.trim(),
          theme: 'dark',
          size: 'flexible',
          callback: (token) => {
            if (!cancelled) {
              setWidgetError(null);
              onTokenChangeRef.current(token);
            }
          },
          'expired-callback': () => {
            if (!cancelled) {
              onTokenChangeRef.current('');
            }
          },
          'error-callback': () => {
            if (!cancelled) {
              onTokenChangeRef.current('');
              setWidgetError('Security verification encountered an error. Please retry.');
            }
          },
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        onTokenChangeRef.current('');
        setWidgetError(
          err instanceof Error
            ? err.message
            : 'Unable to load Cloudflare Turnstile verification.',
        );
      });

    return () => {
      cancelled = true;
      const win = window as WindowWithTurnstile;
      if (widgetIdRef.current && win.turnstile) {
        try {
          win.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore widget teardown errors on unmount
        }
        widgetIdRef.current = null;
      }
    };
  }, [configured, siteKey]);

  useEffect(() => {
    if (resetSignal === 0 || !configured) return;
    const win = window as WindowWithTurnstile;
    onTokenChangeRef.current('');
    if (widgetIdRef.current && win.turnstile) {
      try {
        win.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore reset failure if widget was unmounted
      }
    }
  }, [resetSignal, configured]);

  if (!configured) {
    return (
      <div className="auth-status-banner auth-status-banner--error" role="alert">
        <strong>Security Verification Not Configured:</strong> Cloudflare Turnstile public site key (
        <code>VITE_TURNSTILE_SITE_KEY</code>) is missing. Login and registration require valid
        Turnstile verification.
      </div>
    );
  }

  return (
    <div className="auth-turnstile-wrap">
      <div ref={containerRef} className="auth-turnstile-box" />
      {widgetError && (
        <div className="auth-status-banner auth-status-banner--error" role="alert">
          {widgetError}
        </div>
      )}
    </div>
  );
}
