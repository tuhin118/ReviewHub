import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AdminModuleWorkspace } from '../components/admin/AdminModuleWorkspace';
import { AdminStatusBadge } from '../components/admin/AdminShellPrimitives';
import { useAuth } from '../contexts/AuthContext';
import {
  ADMIN_MODULE_GROUPS,
  ADMIN_MODULES,
  ADMIN_NOTIFICATIONS,
  type AdminModuleId,
} from '../data/adminDemoData';
import { ApiClientError, apiRequest } from '../lib/apiClient';
import type { AdminFoundationStatusData } from '../types/api';

export type AdminFoundationStatusState =
  | { status: 'loading' }
  | { status: 'preview' }
  | {
      status: 'error';
      code: string;
      httpStatus: number;
      message: string;
      requestId?: string;
    }
  | {
      status: 'success';
      data: AdminFoundationStatusData;
      requestId: string;
    };

interface AdminCommandCenterPageProps {
  isUiPreview?: boolean;
}

function MenuIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

function CollapseIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      {collapsed ? (
        <path d="M9 18l6-6-6-6M4 5v14" />
      ) : (
        <path d="M15 18l-6-6 6-6M20 5v14" />
      )}
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.35-4.35" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M18 8a6 6 0 00-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 01-3.46 0" />
    </svg>
  );
}

export default function AdminCommandCenterPage({
  isUiPreview = false,
}: AdminCommandCenterPageProps) {
  const [activeModule, setActiveModule] = useState<AdminModuleId>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [foundationState, setFoundationState] = useState<AdminFoundationStatusState>(
    isUiPreview ? { status: 'preview' } : { status: 'loading' },
  );

  const {
    user,
    logout,
    isLoggingOut,
    logoutError,
    clearLogoutError,
    markSessionExpired,
  } = useAuth();
  const navigate = useNavigate();

  const mobileMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const fetchRequestSeqRef = useRef(0);

  const activeMeta =
    ADMIN_MODULES.find((mod) => mod.id === activeModule) ?? ADMIN_MODULES[0];

  const loadFoundationStatus = useCallback(async () => {
    if (isUiPreview) {
      setFoundationState({ status: 'preview' });
      return;
    }

    const requestSeq = fetchRequestSeqRef.current + 1;
    fetchRequestSeqRef.current = requestSeq;

    setFoundationState({ status: 'loading' });

    try {
      const response = await apiRequest<AdminFoundationStatusData>('/admin/foundation-status');
      if (!isMountedRef.current || fetchRequestSeqRef.current !== requestSeq) {
        return;
      }
      setFoundationState({
        status: 'success',
        data: response.data,
        requestId: response.requestId,
      });
    } catch (error) {
      if (!isMountedRef.current || fetchRequestSeqRef.current !== requestSeq) {
        return;
      }
      if (error instanceof ApiClientError) {
        if (error.status === 401) {
          markSessionExpired('Your admin session has expired. Please log in again.');
          return;
        }
        setFoundationState({
          status: 'error',
          code: error.code,
          httpStatus: error.status,
          message: error.message,
          requestId: error.requestId,
        });
        return;
      }
      setFoundationState({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 0,
        message: 'Unable to load live admin dashboard metrics.',
      });
    }
  }, [isUiPreview, markSessionExpired]);

  useEffect(() => {
    isMountedRef.current = true;
    void loadFoundationStatus();

    return () => {
      isMountedRef.current = false;
    };
  }, [loadFoundationStatus]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileDrawerOpen(false);
        mobileMenuBtnRef.current?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileDrawerOpen]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNotificationsOpen(false);
        setProfileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showPreviewToast = (actionLabel: string) => {
    setToastMessage(
      `UI Preview Only (${actionLabel}): No backend API call or real administrative change was executed.`,
    );
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  const handleSelectModule = (moduleId: AdminModuleId) => {
    setActiveModule(moduleId);
    setMobileDrawerOpen(false);
    setNotificationsOpen(false);
    setProfileMenuOpen(false);
  };

  const handleTopbarSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    setActiveModule('global_search');
    setNotificationsOpen(false);
    setProfileMenuOpen(false);
  };

  const handleLogout = async () => {
    try {
      await logout();
      setProfileMenuOpen(false);
      navigate('/login', { replace: true });
    } catch {
      // AuthContext retains active session and exposes safe logoutError feedback
    }
  };

  const operatorInitials = user?.name
    ? user.name
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('') || 'AD'
    : 'OP';

  const logoutErrorHeading = logoutError
    ? logoutError.isNetworkError
      ? 'Network Error:'
      : `Logout Failed (${logoutError.code}):`
    : '';

  const renderSidebarNavigation = (isMobileDrawer: boolean) => (
    <div className="adm-nav-scroll">
      {ADMIN_MODULE_GROUPS.map((group) => {
        const items = ADMIN_MODULES.filter((mod) => mod.group === group);
        return (
          <div key={group} className="adm-nav-group">
            {(!sidebarCollapsed || isMobileDrawer) && (
              <div className="adm-nav-group__title">{group}</div>
            )}
            <div className="adm-nav-list">
              {items.map((mod) => {
                const isActive = mod.id === activeModule;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    title={mod.label}
                    aria-current={isActive ? 'page' : undefined}
                    className={`adm-nav-item ${isActive ? 'adm-nav-item--active' : ''}`}
                    onClick={() => handleSelectModule(mod.id)}
                  >
                    <span className="adm-nav-item__num">{mod.number}</span>
                    {(!sidebarCollapsed || isMobileDrawer) && (
                      <>
                        <span className="adm-nav-item__label">{mod.label}</span>
                        {mod.badgeText && (
                          <span className="adm-nav-item__badge">{mod.badgeText}</span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="adm-root">
      <div
        className={`adm-shell ${sidebarCollapsed ? 'adm-shell--collapsed' : ''}`}
      >
        <aside className="adm-sidebar" aria-label="Admin Command Center Modules">
          <div className="adm-sidebar__brand">
            <Link to="/" className="adm-brand-link" aria-label="Return to ReviewHub Public Site">
              <span className="adm-brand-mark" aria-hidden="true">
                RH
              </span>
              {!sidebarCollapsed && (
                <span className="adm-brand-text">
                  <strong>
                    Review<span>Hub</span>
                  </strong>
                  <small>ADMIN COMMAND</small>
                </span>
              )}
            </Link>
            <button
              type="button"
              className="adm-icon-btn"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!sidebarCollapsed}
              onClick={() => setSidebarCollapsed((prev) => !prev)}
            >
              <CollapseIcon collapsed={sidebarCollapsed} />
            </button>
          </div>

          {renderSidebarNavigation(false)}

          <div className="adm-sidebar__foot">
            {!sidebarCollapsed ? (
              <div className="adm-sidebar__meta">
                <span>22 Modules Ready (UI)</span>
                <small>
                  {foundationState.status === 'success'
                    ? 'Dashboard KPIs: Live API'
                    : isUiPreview
                      ? 'Dashboard KPIs: UI Preview'
                      : 'Dashboard KPIs: Verifying'}
                </small>
              </div>
            ) : (
              <span className="adm-nav-item__num" title="22 Admin Modules">
                22
              </span>
            )}
          </div>
        </aside>

        <div className="adm-main">
          <header className="adm-topbar">
            <div className="adm-topbar__left">
              <button
                ref={mobileMenuBtnRef}
                type="button"
                className="adm-icon-btn adm-mobile-only"
                aria-label="Open admin module drawer"
                aria-expanded={mobileDrawerOpen}
                onClick={() => setMobileDrawerOpen(true)}
              >
                <MenuIcon />
              </button>

              <div className="adm-breadcrumb">
                <span className="adm-breadcrumb__root">Admin</span>
                <span aria-hidden="true">/</span>
                <strong className="adm-breadcrumb__current">{activeMeta.shortLabel}</strong>
              </div>

              <div className="adm-topbar__quick-links">
                <Link to="/" className="adm-nav-pill">
                  Public Site
                </Link>
                <Link
                  to={isUiPreview ? '/admin/xelvor?preview=ui' : '/admin/xelvor'}
                  className="adm-nav-pill"
                >
                  XELVOR {isUiPreview ? 'Preview' : 'Console'}
                </Link>
              </div>
            </div>

            <form className="adm-topbar__search" role="search" onSubmit={handleTopbarSearchSubmit}>
              <span className="adm-topbar__search-icon">
                <SearchIcon />
              </span>
              <label htmlFor="adm-global-search-input" className="sr-only">
                Global search across Admin Command Center
              </label>
              <input
                id="adm-global-search-input"
                type="search"
                className="adm-topbar__search-input"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search 22 modules or demo records..."
              />
            </form>

            <div className="adm-topbar__right">
              <div className="adm-popover-wrap">
                <button
                  type="button"
                  className="adm-icon-btn"
                  aria-label="Toggle notifications preview"
                  aria-expanded={notificationsOpen}
                  onClick={() => {
                    setNotificationsOpen((prev) => !prev);
                    setProfileMenuOpen(false);
                  }}
                >
                  <BellIcon />
                  <span className="adm-notif-dot" aria-hidden="true" />
                </button>

                {notificationsOpen && (
                  <div className="adm-popover" role="region" aria-label="Demo Notifications">
                    <div className="adm-popover__head">
                      <strong>Notifications (Demo)</strong>
                      <AdminStatusBadge tone="warn" label="PREVIEW" />
                    </div>
                    <div className="adm-popover__list">
                      {ADMIN_NOTIFICATIONS.map((item) => (
                        <div key={item.id} className="adm-popover__item">
                          <strong>{item.title}</strong>
                          <span>
                            {item.audience} • {item.updatedAt}
                          </span>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ width: '100%' }}
                      onClick={() => handleSelectModule('notification_center')}
                    >
                      Open Notification Center
                    </button>
                  </div>
                )}
              </div>

              <div className="adm-popover-wrap">
                <button
                  type="button"
                  className="adm-profile-btn"
                  aria-expanded={profileMenuOpen}
                  onClick={() => {
                    setProfileMenuOpen((prev) => !prev);
                    setNotificationsOpen(false);
                  }}
                >
                  <span className="adm-avatar" aria-hidden="true">
                    {operatorInitials}
                  </span>
                  <span className="adm-profile-btn__text">
                    <strong>{user ? user.name : 'Operator'}</strong>
                    <small>
                      {user ? `@${user.username}` : 'Demo Preview'}
                    </small>
                  </span>
                </button>

                {profileMenuOpen && (
                  <div className="adm-popover" role="region" aria-label="Admin Profile Menu">
                    <div className="adm-popover__head">
                      <strong>Admin Profile</strong>
                      <AdminStatusBadge
                        tone={user ? 'ok' : 'warn'}
                        label={user ? 'AUTHENTICATED' : 'UI PREVIEW'}
                      />
                    </div>
                    {logoutError && (
                      <div className="nav-logout-alert--inline" role="alert">
                        <span>
                          <strong>{logoutErrorHeading}</strong> {logoutError.message} Your session
                          is still active.
                        </span>
                      </div>
                    )}
                    <div className="adm-popover__actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => handleSelectModule('admin_profile')}
                      >
                        Profile &amp; Personalization
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => handleSelectModule('admin_settings')}
                      >
                        Admin Settings
                      </button>
                      <Link to="/" className="btn btn-secondary">
                        Exit to Public Site
                      </Link>
                      {user && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={isLoggingOut}
                          onClick={() => {
                            void handleLogout();
                          }}
                        >
                          {isLoggingOut
                            ? 'Logging out...'
                            : logoutError
                              ? 'Retry Logout'
                              : 'Logout'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>

          <main className="adm-content">
            <div className="adm-demo-strip" role="note">
              <AdminStatusBadge
                tone={foundationState.status === 'success' ? 'ok' : 'warn'}
                label={
                  isUiPreview
                    ? 'UI PREVIEW (NO AUTH)'
                    : foundationState.status === 'success'
                      ? 'DASHBOARD LIVE + DEMO'
                      : 'MIXED LIVE / DEMO'
                }
              />
              <span>
                {isUiPreview
                  ? 'Visual UI Preview Mode: Live admin API requests and protected actions are disabled without authentication.'
                  : 'Dashboard counts fetch live from /api/v1/admin/foundation-status. Activity charts, approval queues, and all other module tables remain Static Demo Data until their endpoints are implemented.'}
              </span>
            </div>

            {logoutError && (
              <div className="adm-toast adm-toast--error" role="alert">
                <span>
                  <strong>{logoutErrorHeading}</strong> {logoutError.message} Your admin session is
                  still active.
                </span>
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
                    className="adm-toast__close"
                    aria-label="Dismiss logout error"
                    onClick={clearLogoutError}
                  >
                    ✕
                  </button>
                </div>
              </div>
            )}

            {toastMessage && (
              <div className="adm-toast" role="status" aria-live="polite">
                <span>{toastMessage}</span>
                <button
                  type="button"
                  className="adm-toast__close"
                  aria-label="Dismiss notice"
                  onClick={() => setToastMessage(null)}
                >
                  ✕
                </button>
              </div>
            )}

            <AdminModuleWorkspace
              activeModule={activeModule}
              globalSearch={globalSearch}
              foundationState={foundationState}
              onRetryFoundationStatus={() => {
                void loadFoundationStatus();
              }}
              onGlobalSearchChange={setGlobalSearch}
              onSelectModule={handleSelectModule}
              onPreviewAction={showPreviewToast}
            />
          </main>
        </div>
      </div>

      {mobileDrawerOpen && (
        <div
          className="adm-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Admin Modules Drawer"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <div className="adm-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="adm-drawer__head">
              <span className="adm-brand-text">
                <strong>
                  Review<span>Hub</span>
                </strong>
                <small>22 ADMIN MODULES</small>
              </span>
              <button
                type="button"
                className="adm-icon-btn"
                aria-label="Close admin drawer"
                onClick={() => setMobileDrawerOpen(false)}
              >
                ✕
              </button>
            </div>

            <div className="adm-drawer__quick">
              <Link
                to="/"
                className="btn btn-secondary"
                onClick={() => setMobileDrawerOpen(false)}
              >
                Public Site
              </Link>
              <Link
                to={isUiPreview ? '/admin/xelvor?preview=ui' : '/admin/xelvor'}
                className="btn btn-secondary"
                onClick={() => setMobileDrawerOpen(false)}
              >
                XELVOR
              </Link>
            </div>

            {renderSidebarNavigation(true)}
          </div>
        </div>
      )}
    </div>
  );
}
