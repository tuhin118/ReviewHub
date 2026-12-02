import { useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { getDefaultRouteForRole, hasRequiredRole } from '../../lib/authLogic';
import type { UserRole } from '../../types/api';

interface RouteGuardProps {
  requiredRole: Exclude<UserRole, 'guest'>;
  allowUiPreview?: boolean;
  children: ReactNode;
}

export function RouteGuard({
  requiredRole,
  allowUiPreview = false,
  children,
}: RouteGuardProps) {
  const [previewUnlocked, setPreviewUnlocked] = useState(false);
  const {
    status,
    role,
    error,
    sessionNotice,
    refreshSession,
    logout,
    isLoggingOut,
    logoutError,
    clearLogoutError,
  } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const explicitPreviewRequested = allowUiPreview && searchParams.get('preview') === 'ui';

  if (status === 'loading') {
    return (
      <section className="foundation-page">
        <div className="container">
          <div className="glass-panel glass-panel--elevated foundation-card" role="status" aria-live="polite">
            <div className="foundation-card__header">
              <span className="cyber-badge">VERIFYING SESSION</span>
              <span className="cyber-badge cyber-badge--muted">
                REQUIRED ROLE: {requiredRole.toUpperCase()}
              </span>
            </div>
            <h1 className="foundation-title">Checking Authentication</h1>
            <p className="foundation-subtitle">
              Verifying your active session with the backend server. Protected content remains
              locked until verification completes.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (status === 'error') {
    return (
      <section className="foundation-page">
        <div className="container">
          <div className="glass-panel glass-panel--elevated foundation-card" role="alert">
            <div className="foundation-card__header">
              <span className="cyber-badge">SESSION CHECK FAILED</span>
              <span className="cyber-badge cyber-badge--muted">
                {error?.isNetworkError ? 'NETWORK ERROR' : error?.code ?? 'API ERROR'}
              </span>
            </div>
            <h1 className="foundation-title">Unable to Verify Session</h1>
            <p className="foundation-subtitle">
              {error?.message ?? 'Could not verify session status with the ReviewHub server.'}
            </p>
            <div className="foundation-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  void refreshSession();
                }}
              >
                Retry Session Check
              </button>
              <Link to="/login" className="btn btn-secondary">
                Go to Login
              </Link>
              <Link to="/" className="btn btn-secondary">
                Back to Homepage
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (status === 'authenticated') {
    if (hasRequiredRole(role, requiredRole)) {
      return <>{children}</>;
    }

    const handleLogout = async () => {
      try {
        await logout();
        navigate('/login', { replace: true });
      } catch {
        // logoutError state in AuthContext displays safe error feedback and retry
      }
    };

    return (
      <section className="foundation-page">
        <div className="container">
          <div className="glass-panel glass-panel--elevated foundation-card" role="alert">
            <div className="foundation-card__header">
              <span className="cyber-badge">ACCESS DENIED // 403</span>
              <span className="cyber-badge cyber-badge--muted">
                CURRENT: {role.toUpperCase()} • REQUIRED: {requiredRole.toUpperCase()}
              </span>
            </div>
            <h1 className="foundation-title">Insufficient Permissions</h1>
            <p className="foundation-subtitle">
              Your account is signed in with role <strong>{role}</strong>, which does not have
              access to this <strong>{requiredRole}</strong> workspace.
            </p>

            {logoutError && (
              <div className="nav-logout-alert--inline" role="alert">
                <div>
                  <strong>
                    {logoutError.isNetworkError
                      ? 'Network Error:'
                      : `Logout Failed (${logoutError.code}):`}
                  </strong>{' '}
                  {logoutError.message} Your session is still active.
                </div>
                <div className="nav-logout-alert__actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isLoggingOut}
                    onClick={() => {
                      void handleLogout();
                    }}
                  >
                    {isLoggingOut ? 'Retrying...' : 'Retry Logout'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={clearLogoutError}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            <div className="foundation-actions">
              <Link to={getDefaultRouteForRole(role)} className="btn btn-primary">
                Go to Permitted Workspace
              </Link>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isLoggingOut}
                onClick={() => {
                  void handleLogout();
                }}
              >
                {isLoggingOut ? 'Logging out...' : 'Logout & Switch Account'}
              </button>
              <Link to="/" className="btn btn-secondary">
                Back to Homepage
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (explicitPreviewRequested) {
    if (previewUnlocked) {
      return (
        <>
          <div
            className="container"
            style={{ paddingTop: '0.85rem' }}
            role="note"
            aria-label="Visual UI Preview Disclaimer"
          >
            <div className="glass-panel active-filters-bar" style={{ marginBottom: 0 }}>
              <span className="cyber-badge">VISUAL UI PREVIEW ONLY</span>
              <span className="section-desc" style={{ fontSize: '0.84rem' }}>
                Not authenticated or authorized. Static demo layout only — no live backend data or
                protected actions are permitted.
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ marginLeft: 'auto' }}
                onClick={() => setPreviewUnlocked(false)}
              >
                Exit UI Preview
              </button>
            </div>
          </div>
          {children}
        </>
      );
    }

    return (
      <section className="foundation-page">
        <div className="container">
          <div className="glass-panel glass-panel--elevated foundation-card">
            <div className="foundation-card__header">
              <span className="cyber-badge">VISUAL UI PREVIEW GATE</span>
              <span className="cyber-badge cyber-badge--muted">
                NOT AUTHENTICATED • DEMO ONLY
              </span>
            </div>
            <h1 className="foundation-title">Visual Layout Preview Only</h1>
            <p className="foundation-subtitle">
              UI Preview is strictly for inspecting layout and design. It does NOT grant
              authentication, backend permissions, or access to live protected data.
            </p>
            <div className="foundation-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setPreviewUnlocked(true)}
              >
                Open Visual UI Preview (Not Auth — Demo Only)
              </button>
              <Link to="/login" className="btn btn-secondary">
                Go to Login
              </Link>
              <Link to="/" className="btn btn-secondary">
                Back to Homepage
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <Navigate
      to="/login"
      replace
      state={{
        from: `${location.pathname}${location.search}`,
        sessionExpired: Boolean(sessionNotice),
      }}
    />
  );
}
