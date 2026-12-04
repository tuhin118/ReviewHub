import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ADMIN_APPS,
  ADMIN_APPROVAL_QUEUE,
  ADMIN_AUDIT_LOGS,
  ADMIN_MODULES,
  ADMIN_RECENT_ACTIVITIES,
  ADMIN_REVIEWS,
  ADMIN_SUPPORT_TICKETS,
  ADMIN_USERS,
  ADMIN_WEBSITES,
  ADMIN_WEEKLY_ACTIVITY,
  type AdminModuleId,
} from '../../data/adminDemoData';
import { ApiClientError, apiRequest } from '../../lib/apiClient';
import type { AdminFoundationStatusState } from '../../pages/AdminCommandCenterPage';
import type {
  AdminAppsListData,
  AdminPublishersListData,
  AdminUsersListData,
  AdminWebsitesListData,
} from '../../types/api';
import { AdminDemoModulesPanel } from './AdminDemoModulesPanel';
import { AdminRatingsModule } from './AdminRatingsModule';
import { AdminReviewsModule } from './AdminReviewsModule';
import {
  AdminEmptyState,
  AdminGlassPanel,
  AdminSectionHeader,
  AdminStatTile,
  AdminStatusBadge,
} from './AdminShellPrimitives';

interface AdminModuleWorkspaceProps {
  activeModule: AdminModuleId;
  globalSearch: string;
  foundationState: AdminFoundationStatusState;
  onRetryFoundationStatus: () => void;
  onGlobalSearchChange: (value: string) => void;
  onSelectModule: (moduleId: AdminModuleId) => void;
  onPreviewAction: (actionLabel: string) => void;
}

type AdminUsersFetchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'error';
      code: string;
      httpStatus: number;
      message: string;
      requestId?: string;
    }
  | {
      status: 'success';
      data: AdminUsersListData;
      requestId: string;
    };

type AdminPublishersFetchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'error';
      code: string;
      httpStatus: number;
      message: string;
      requestId?: string;
    }
  | {
      status: 'success';
      data: AdminPublishersListData;
      requestId: string;
    };

type AdminAppsFetchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'error';
      code: string;
      httpStatus: number;
      message: string;
      requestId?: string;
    }
  | {
      status: 'success';
      data: AdminAppsListData;
      requestId: string;
    };

type AdminWebsitesFetchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'error';
      code: string;
      httpStatus: number;
      message: string;
      requestId?: string;
    }
  | {
      status: 'success';
      data: AdminWebsitesListData;
      requestId: string;
    };

const LOADING_KPI_LABELS = [
  'Total Users',
  'Categories',
  'Total Listings',
  'Total Reviews',
  'Open Support Tickets',
  'Active Bans',
  'Seeded Admin Permissions',
] as const;

const USERS_PAGE_LIMIT = 20;
const PUBLISHERS_PAGE_LIMIT = 20;
const APPS_PAGE_LIMIT = 20;
const WEBSITES_PAGE_LIMIT = 20;

export function AdminModuleWorkspace({
  activeModule,
  globalSearch,
  foundationState,
  onRetryFoundationStatus,
  onGlobalSearchChange,
  onSelectModule,
  onPreviewAction,
}: AdminModuleWorkspaceProps) {
  const [globalScope, setGlobalScope] = useState<string>('All');

  // Task B1: Live User Management State
  const [usersSearchInput, setUsersSearchInput] = useState('');
  const [usersSearchApplied, setUsersSearchApplied] = useState('');
  const [usersRoleFilter, setUsersRoleFilter] = useState<'all' | 'user' | 'admin'>('all');
  const [usersPublisherFilter, setUsersPublisherFilter] = useState<'all' | 'true' | 'false'>('all');
  const [usersStatusFilter, setUsersStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
  const [usersVerifiedFilter, setUsersVerifiedFilter] = useState<'all' | 'true' | 'false'>('all');
  const [usersPage, setUsersPage] = useState(1);
  const [usersState, setUsersState] = useState<AdminUsersFetchState>({ status: 'idle' });

  // Task B2: Live Publisher Management State
  const [publishersSearchInput, setPublishersSearchInput] = useState('');
  const [publishersSearchApplied, setPublishersSearchApplied] = useState('');
  const [publishersVerificationFilter, setPublishersVerificationFilter] = useState<
    'all' | 'verified' | 'unverified'
  >('all');
  const [publishersStatusFilter, setPublishersStatusFilter] = useState<'all' | 'active' | 'disabled'>(
    'all',
  );
  const [publishersPage, setPublishersPage] = useState(1);
  const [publishersState, setPublishersState] = useState<AdminPublishersFetchState>({
    status: 'idle',
  });

  // Module 04: Live Apps Management State
  const [appsSearchInput, setAppsSearchInput] = useState('');
  const [appsSearchApplied, setAppsSearchApplied] = useState('');
  const [appsStatusFilter, setAppsStatusFilter] = useState<
    'all' | 'Pending' | 'Approved' | 'Rejected'
  >('all');
  const [appsPage, setAppsPage] = useState(1);
  const [appsState, setAppsState] = useState<AdminAppsFetchState>({ status: 'idle' });

  // Module 05: Live Website Management State
  const [websitesSearchInput, setWebsitesSearchInput] = useState('');
  const [websitesSearchApplied, setWebsitesSearchApplied] = useState('');
  const [websitesStatusFilter, setWebsitesStatusFilter] = useState<
    'all' | 'Pending' | 'Approved' | 'Rejected'
  >('all');
  const [websitesPage, setWebsitesPage] = useState(1);
  const [websitesState, setWebsitesState] = useState<AdminWebsitesFetchState>({ status: 'idle' });

  const isMountedRef = useRef(true);
  const usersRequestSeqRef = useRef(0);
  const publishersRequestSeqRef = useRef(0);
  const appsRequestSeqRef = useRef(0);
  const websitesRequestSeqRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const trimmed = usersSearchInput.trim();
    if (trimmed === usersSearchApplied) return;

    const timer = window.setTimeout(() => {
      setUsersSearchApplied(trimmed);
      setUsersPage(1);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [usersSearchInput, usersSearchApplied]);

  useEffect(() => {
    const trimmed = publishersSearchInput.trim();
    if (trimmed === publishersSearchApplied) return;

    const timer = window.setTimeout(() => {
      setPublishersSearchApplied(trimmed);
      setPublishersPage(1);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [publishersSearchInput, publishersSearchApplied]);

  useEffect(() => {
    const trimmed = appsSearchInput.trim();
    if (trimmed === appsSearchApplied) return;

    const timer = window.setTimeout(() => {
      setAppsSearchApplied(trimmed);
      setAppsPage(1);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [appsSearchInput, appsSearchApplied]);

  useEffect(() => {
    const trimmed = websitesSearchInput.trim();
    if (trimmed === websitesSearchApplied) return;

    const timer = window.setTimeout(() => {
      setWebsitesSearchApplied(trimmed);
      setWebsitesPage(1);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [websitesSearchInput, websitesSearchApplied]);

  const loadLiveUsers = useCallback(async () => {
    if (activeModule !== 'user_management' || foundationState.status === 'preview') {
      return;
    }

    const requestSeq = usersRequestSeqRef.current + 1;
    usersRequestSeqRef.current = requestSeq;
    setUsersState({ status: 'loading' });

    const params = new URLSearchParams({
      page: String(usersPage),
      limit: String(USERS_PAGE_LIMIT),
    });

    if (usersSearchApplied) params.set('search', usersSearchApplied);
    if (usersRoleFilter !== 'all') params.set('role', usersRoleFilter);
    if (usersPublisherFilter !== 'all') params.set('publisher', usersPublisherFilter);
    if (usersStatusFilter !== 'all') params.set('status', usersStatusFilter);
    if (usersVerifiedFilter !== 'all') params.set('verified', usersVerifiedFilter);

    try {
      const response = await apiRequest<AdminUsersListData>(`/admin/users?${params.toString()}`);
      if (!isMountedRef.current || usersRequestSeqRef.current !== requestSeq) {
        return;
      }
      setUsersState({
        status: 'success',
        data: response.data,
        requestId: response.requestId,
      });
    } catch (error) {
      if (!isMountedRef.current || usersRequestSeqRef.current !== requestSeq) {
        return;
      }
      if (error instanceof ApiClientError) {
        setUsersState({
          status: 'error',
          code: error.code,
          httpStatus: error.status,
          message: error.message,
          requestId: error.requestId,
        });
        return;
      }
      setUsersState({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 0,
        message: 'Unable to load users from the backend API.',
      });
    }
  }, [
    activeModule,
    foundationState.status,
    usersPage,
    usersSearchApplied,
    usersRoleFilter,
    usersPublisherFilter,
    usersStatusFilter,
    usersVerifiedFilter,
  ]);

  const loadLivePublishers = useCallback(async () => {
    if (activeModule !== 'publisher_management' || foundationState.status === 'preview') {
      return;
    }

    const requestSeq = publishersRequestSeqRef.current + 1;
    publishersRequestSeqRef.current = requestSeq;
    setPublishersState({ status: 'loading' });

    const params = new URLSearchParams({
      page: String(publishersPage),
      limit: String(PUBLISHERS_PAGE_LIMIT),
    });

    if (publishersSearchApplied) params.set('search', publishersSearchApplied);
    if (publishersVerificationFilter !== 'all') {
      params.set('verification', publishersVerificationFilter);
    }
    if (publishersStatusFilter !== 'all') params.set('status', publishersStatusFilter);

    try {
      const response = await apiRequest<AdminPublishersListData>(
        `/admin/publishers?${params.toString()}`,
      );
      if (!isMountedRef.current || publishersRequestSeqRef.current !== requestSeq) {
        return;
      }
      setPublishersState({
        status: 'success',
        data: response.data,
        requestId: response.requestId,
      });
    } catch (error) {
      if (!isMountedRef.current || publishersRequestSeqRef.current !== requestSeq) {
        return;
      }
      if (error instanceof ApiClientError) {
        setPublishersState({
          status: 'error',
          code: error.code,
          httpStatus: error.status,
          message: error.message,
          requestId: error.requestId,
        });
        return;
      }
      setPublishersState({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 0,
        message: 'Unable to load publishers from the backend API.',
      });
    }
  }, [
    activeModule,
    foundationState.status,
    publishersPage,
    publishersSearchApplied,
    publishersVerificationFilter,
    publishersStatusFilter,
  ]);

  const loadLiveApps = useCallback(async () => {
    if (activeModule !== 'apps_management' || foundationState.status === 'preview') {
      return;
    }

    const requestSeq = appsRequestSeqRef.current + 1;
    appsRequestSeqRef.current = requestSeq;
    setAppsState({ status: 'loading' });

    const params = new URLSearchParams({
      page: String(appsPage),
      limit: String(APPS_PAGE_LIMIT),
    });

    if (appsSearchApplied) params.set('search', appsSearchApplied);
    if (appsStatusFilter !== 'all') params.set('status', appsStatusFilter);

    try {
      const response = await apiRequest<AdminAppsListData>(`/admin/apps?${params.toString()}`);
      if (!isMountedRef.current || appsRequestSeqRef.current !== requestSeq) {
        return;
      }
      setAppsState({
        status: 'success',
        data: response.data,
        requestId: response.requestId,
      });
    } catch (error) {
      if (!isMountedRef.current || appsRequestSeqRef.current !== requestSeq) {
        return;
      }
      if (error instanceof ApiClientError) {
        setAppsState({
          status: 'error',
          code: error.code,
          httpStatus: error.status,
          message: error.message,
          requestId: error.requestId,
        });
        return;
      }
      setAppsState({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 0,
        message: 'Unable to load apps from the backend API.',
      });
    }
  }, [activeModule, foundationState.status, appsPage, appsSearchApplied, appsStatusFilter]);

  const loadLiveWebsites = useCallback(async () => {
    if (activeModule !== 'website_management' || foundationState.status === 'preview') {
      return;
    }

    const requestSeq = websitesRequestSeqRef.current + 1;
    websitesRequestSeqRef.current = requestSeq;
    setWebsitesState({ status: 'loading' });

    const params = new URLSearchParams({
      page: String(websitesPage),
      limit: String(WEBSITES_PAGE_LIMIT),
    });

    if (websitesSearchApplied) params.set('search', websitesSearchApplied);
    if (websitesStatusFilter !== 'all') params.set('status', websitesStatusFilter);

    try {
      const response = await apiRequest<AdminWebsitesListData>(
        `/admin/websites?${params.toString()}`,
      );
      if (!isMountedRef.current || websitesRequestSeqRef.current !== requestSeq) {
        return;
      }
      setWebsitesState({
        status: 'success',
        data: response.data,
        requestId: response.requestId,
      });
    } catch (error) {
      if (!isMountedRef.current || websitesRequestSeqRef.current !== requestSeq) {
        return;
      }
      if (error instanceof ApiClientError) {
        setWebsitesState({
          status: 'error',
          code: error.code,
          httpStatus: error.status,
          message: error.message,
          requestId: error.requestId,
        });
        return;
      }
      setWebsitesState({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 0,
        message: 'Unable to load websites from the backend API.',
      });
    }
  }, [
    activeModule,
    foundationState.status,
    websitesPage,
    websitesSearchApplied,
    websitesStatusFilter,
  ]);

  useEffect(() => {
    if (activeModule === 'user_management' && foundationState.status !== 'preview') {
      void loadLiveUsers();
    }
  }, [activeModule, foundationState.status, loadLiveUsers]);

  useEffect(() => {
    if (activeModule === 'publisher_management' && foundationState.status !== 'preview') {
      void loadLivePublishers();
    }
  }, [activeModule, foundationState.status, loadLivePublishers]);

  useEffect(() => {
    if (activeModule === 'apps_management' && foundationState.status !== 'preview') {
      void loadLiveApps();
    }
  }, [activeModule, foundationState.status, loadLiveApps]);

  useEffect(() => {
    if (activeModule === 'website_management' && foundationState.status !== 'preview') {
      void loadLiveWebsites();
    }
  }, [activeModule, foundationState.status, loadLiveWebsites]);

  const meta = useMemo(
    () => ADMIN_MODULES.find((m) => m.id === activeModule) ?? ADMIN_MODULES[0],
    [activeModule],
  );

  const normalizedGlobal = globalSearch.trim().toLowerCase();

  const globalResults = useMemo(() => {
    const entries = [
      ...ADMIN_USERS.map((u) => ({
        id: u.id,
        entity: 'Users',
        title: `${u.name} (@${u.username})`,
        meta: `${u.role} • ${u.status}`,
        targetModule: 'user_management' as AdminModuleId,
      })),
      ...ADMIN_APPS.map((a) => ({
        id: a.id,
        entity: 'Apps',
        title: a.title,
        meta: `${a.category} • ${a.status}`,
        targetModule: 'apps_management' as AdminModuleId,
      })),
      ...ADMIN_WEBSITES.map((w) => ({
        id: w.id,
        entity: 'Websites',
        title: w.title,
        meta: `${w.category} • ${w.status}`,
        targetModule: 'website_management' as AdminModuleId,
      })),
      ...ADMIN_REVIEWS.map((r) => ({
        id: r.id,
        entity: 'Reviews',
        title: `${r.listingTitle} (${r.rating}★)`,
        meta: `${r.reviewer} • ${r.status}`,
        targetModule: 'reviews_management' as AdminModuleId,
      })),
      ...ADMIN_SUPPORT_TICKETS.map((t) => ({
        id: t.id,
        entity: 'Support',
        title: t.subject,
        meta: `${t.priority} • ${t.status}`,
        targetModule: 'support_center' as AdminModuleId,
      })),
      ...ADMIN_AUDIT_LOGS.map((l) => ({
        id: l.id,
        entity: 'Audit',
        title: l.action,
        meta: `${l.actor} • ${l.targetId}`,
        targetModule: 'audit_logs' as AdminModuleId,
      })),
    ];

    return entries.filter((entry) => {
      if (globalScope !== 'All' && entry.entity !== globalScope) return false;
      if (!normalizedGlobal) return true;
      return `${entry.entity} ${entry.title} ${entry.meta}`
        .toLowerCase()
        .includes(normalizedGlobal);
    });
  }, [globalScope, normalizedGlobal]);

  const resetUsersFilters = () => {
    setUsersSearchInput('');
    setUsersSearchApplied('');
    setUsersRoleFilter('all');
    setUsersPublisherFilter('all');
    setUsersStatusFilter('all');
    setUsersVerifiedFilter('all');
    setUsersPage(1);
  };

  const handleUsersSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    setUsersSearchApplied(usersSearchInput.trim());
    setUsersPage(1);
  };

  const hasActiveUsersFilter =
    usersSearchApplied.length > 0 ||
    usersRoleFilter !== 'all' ||
    usersPublisherFilter !== 'all' ||
    usersStatusFilter !== 'all' ||
    usersVerifiedFilter !== 'all';

  const resetPublishersFilters = () => {
    setPublishersSearchInput('');
    setPublishersSearchApplied('');
    setPublishersVerificationFilter('all');
    setPublishersStatusFilter('all');
    setPublishersPage(1);
  };

  const handlePublishersSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    setPublishersSearchApplied(publishersSearchInput.trim());
    setPublishersPage(1);
  };

  const hasActivePublishersFilter =
    publishersSearchApplied.length > 0 ||
    publishersVerificationFilter !== 'all' ||
    publishersStatusFilter !== 'all';

  const resetAppsFilters = () => {
    setAppsSearchInput('');
    setAppsSearchApplied('');
    setAppsStatusFilter('all');
    setAppsPage(1);
  };

  const handleAppsSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    setAppsSearchApplied(appsSearchInput.trim());
    setAppsPage(1);
  };

  const hasActiveAppsFilter = appsSearchApplied.length > 0 || appsStatusFilter !== 'all';

  const resetWebsitesFilters = () => {
    setWebsitesSearchInput('');
    setWebsitesSearchApplied('');
    setWebsitesStatusFilter('all');
    setWebsitesPage(1);
  };

  const handleWebsitesSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    setWebsitesSearchApplied(websitesSearchInput.trim());
    setWebsitesPage(1);
  };

  const hasActiveWebsitesFilter = websitesSearchApplied.length > 0 || websitesStatusFilter !== 'all';

  return (
    <div className="adm-workspace">
      <AdminSectionHeader
        moduleCode={meta.number}
        title={meta.label}
        description={meta.description}
        permission={meta.permission}
      />

      {activeModule === 'dashboard' && (
        <>
          <AdminGlassPanel
            title="Live Platform KPIs"
            subtitle="Source: GET /api/v1/admin/foundation-status"
            badge={
              foundationState.status === 'success'
                ? 'LIVE D1 DATA'
                : foundationState.status === 'preview'
                  ? 'UI PREVIEW ONLY'
                  : foundationState.status === 'loading'
                    ? 'LOADING'
                    : 'API ERROR'
            }
            actions={
              foundationState.status !== 'preview' ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={foundationState.status === 'loading'}
                  onClick={onRetryFoundationStatus}
                >
                  {foundationState.status === 'loading' ? 'Loading...' : 'Refresh Live Data'}
                </button>
              ) : (
                <Link to="/login" className="btn btn-primary">
                  Login as Admin
                </Link>
              )
            }
          >
            {foundationState.status === 'preview' && (
              <div className="adm-empty" role="note">
                <AdminStatusBadge tone="warn" label="NOT AUTHENTICATED // DEMO PREVIEW" />
                <p className="adm-empty__title">Live Admin KPIs Disabled in UI Preview</p>
                <p className="adm-empty__desc">
                  UI Preview is strictly for inspecting layout. Live D1 counts and administrative
                  actions require authenticated Administrator access.
                </p>
                <Link to="/login" className="btn btn-primary">
                  Go to Login
                </Link>
              </div>
            )}

            {foundationState.status === 'loading' && (
              <div role="status" aria-live="polite">
                <p className="adm-note" style={{ marginBottom: '0.75rem' }}>
                  Fetching live platform counts from /api/v1/admin/foundation-status...
                </p>
                <div className="adm-kpi-grid">
                  {LOADING_KPI_LABELS.map((label) => (
                    <AdminStatTile
                      key={label}
                      label={label}
                      value="—"
                      delta="LOADING"
                      tone="info"
                      hint="Awaiting backend response"
                    />
                  ))}
                </div>
              </div>
            )}

            {foundationState.status === 'error' && (
              <div className="adm-empty" role="alert">
                <AdminStatusBadge
                  tone="danger"
                  label={
                    foundationState.httpStatus > 0
                      ? `HTTP ${foundationState.httpStatus} • ${foundationState.code}`
                      : foundationState.code
                  }
                />
                <p className="adm-empty__title">{foundationState.message}</p>
                <p className="adm-empty__desc">
                  {(foundationState.httpStatus === 401 || foundationState.httpStatus === 403)
                    ? 'Backend permission enforcement requires an authenticated administrator session with module.dashboard permission.'
                    : 'Live counts could not be loaded from the backend API.'}
                  {foundationState.requestId ? ` (Request ID: ${foundationState.requestId})` : ''}
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onRetryFoundationStatus}
                >
                  Retry
                </button>
              </div>
            )}

            {foundationState.status === 'success' && (
              <>
                <div className="adm-kpi-grid">
                  <AdminStatTile
                    label="Total Users"
                    value={foundationState.data.counts.users.toLocaleString()}
                    delta="LIVE D1"
                    tone="ok"
                    hint="Table: users"
                  />
                  <AdminStatTile
                    label="Categories"
                    value={foundationState.data.counts.categories.toLocaleString()}
                    delta="LIVE D1"
                    tone="ok"
                    hint="Table: categories"
                  />
                  <AdminStatTile
                    label="Total Listings"
                    value={foundationState.data.counts.listings.toLocaleString()}
                    delta="LIVE D1"
                    tone="ok"
                    hint="Table: listings"
                  />
                  <AdminStatTile
                    label="Total Reviews"
                    value={foundationState.data.counts.reviews.toLocaleString()}
                    delta="LIVE D1"
                    tone="ok"
                    hint="Table: reviews"
                  />
                  <AdminStatTile
                    label="Open Support Tickets"
                    value={foundationState.data.counts.openTickets.toLocaleString()}
                    delta="LIVE D1"
                    tone={foundationState.data.counts.openTickets > 0 ? 'warn' : 'ok'}
                    hint="Status: Open / InProgress"
                  />
                  <AdminStatTile
                    label="Active Bans"
                    value={foundationState.data.counts.activeBans.toLocaleString()}
                    delta="LIVE D1"
                    tone={foundationState.data.counts.activeBans > 0 ? 'danger' : 'ok'}
                    hint="user_bans (revoked_at IS NULL)"
                  />
                  <AdminStatTile
                    label="Seeded Admin Permissions"
                    value={foundationState.data.counts.permissionsSeeded.toLocaleString()}
                    delta="LIVE D1"
                    tone="info"
                    hint="Table: admin_permissions"
                  />
                </div>
                <p className="adm-note" style={{ marginTop: '0.75rem' }}>
                  Verified Admin ID: {foundationState.data.adminId} • Backend Modules Returned:{' '}
                  {foundationState.data.modules.length} • Request ID: {foundationState.requestId}
                </p>
              </>
            )}
          </AdminGlassPanel>

          <div className="adm-grid-2">
            <AdminGlassPanel
              title="Activity Overview (Static Demo)"
              subtitle="Sample daily reviews vs moderated approvals (Backend analytics pending)"
              badge="STATIC DEMO DATA"
            >
              <div className="adm-chart" role="img" aria-label="7-day demo review and approval activity">
                {ADMIN_WEEKLY_ACTIVITY.map((point) => (
                  <div key={point.day} className="adm-chart__col">
                    <div className="adm-chart__bars">
                      <span
                        className="adm-chart__bar adm-chart__bar--primary"
                        style={{ height: `${point.reviews}%` }}
                        title={`${point.day}: ${point.reviews} demo reviews`}
                      />
                      <span
                        className="adm-chart__bar adm-chart__bar--cyan"
                        style={{ height: `${point.approvals}%` }}
                        title={`${point.day}: ${point.approvals} demo approvals`}
                      />
                    </div>
                    <span className="adm-chart__label">{point.day}</span>
                  </div>
                ))}
              </div>
              <div className="adm-chart__legend">
                <span>
                  <i className="adm-dot adm-dot--neon" /> Demo Submissions
                </span>
                <span>
                  <i className="adm-dot adm-dot--cyan" /> Demo Approvals
                </span>
              </div>
            </AdminGlassPanel>

            <AdminGlassPanel
              title="Free-Tier Quota & Health (Static Demo)"
              subtitle="Backend monitoring connects in Phase 12"
              badge="STATIC DEMO DATA"
            >
              <div className="adm-meter-list">
                <div className="adm-meter-item">
                  <div className="adm-meter-item__head">
                    <span>D1 Storage Budget (500 MB cap)</span>
                    <span>14.2 MB (Sample)</span>
                  </div>
                  <div className="adm-progress">
                    <span style={{ width: '8%' }} />
                  </div>
                </div>
                <div className="adm-meter-item">
                  <div className="adm-meter-item__head">
                    <span>D1 Daily Writes (100k/day cap)</span>
                    <span>Demo Sample</span>
                  </div>
                  <div className="adm-progress">
                    <span style={{ width: '14%' }} />
                  </div>
                </div>
                <div className="adm-meter-item">
                  <div className="adm-meter-item__head">
                    <span>Brevo Daily Quota (300/day free)</span>
                    <span>Adapter Pending</span>
                  </div>
                  <div className="adm-progress">
                    <span className="adm-progress__cyan" style={{ width: '5%' }} />
                  </div>
                </div>
              </div>
            </AdminGlassPanel>
          </div>

          <div className="adm-grid-2">
            <AdminGlassPanel
              title="Pending Approvals (Static Demo)"
              subtitle="Sample queue preview (Approval API pending)"
              badge="STATIC DEMO DATA"
              actions={
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onSelectModule('approval_center')}
                >
                  Open Approval Center
                </button>
              }
            >
              <div className="adm-list">
                {ADMIN_APPROVAL_QUEUE.map((item) => (
                  <div key={item.id} className="adm-list-row">
                    <div className="adm-list-row__main">
                      <strong>{item.title}</strong>
                      <p className="adm-list-row__sub">
                        {item.kind} • {item.submittedBy} • {item.submittedAt}
                      </p>
                    </div>
                    <div className="adm-list-row__actions">
                      <AdminStatusBadge
                        tone={
                          item.priority === 'High'
                            ? 'danger'
                            : item.priority === 'Normal'
                              ? 'warn'
                              : 'info'
                        }
                        label={item.priority}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => onPreviewAction(`Inspect ${item.title}`)}
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </AdminGlassPanel>

            <AdminGlassPanel
              title="Recent Admin Activity (Static Demo)"
              subtitle="Sample audit timeline (Audit API pending)"
              badge="STATIC DEMO DATA"
              actions={
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onSelectModule('audit_logs')}
                >
                  View Audit Logs
                </button>
              }
            >
              <div className="adm-list">
                {ADMIN_RECENT_ACTIVITIES.map((act) => (
                  <div key={act.id} className="adm-list-row">
                    <div className="adm-list-row__main">
                      <strong>{act.action}</strong>
                      <p className="adm-list-row__sub">
                        {act.actor} → {act.target}
                      </p>
                    </div>
                    <AdminStatusBadge tone={act.tone} label={act.timestamp} />
                  </div>
                ))}
              </div>
            </AdminGlassPanel>
          </div>
        </>
      )}

      {activeModule === 'user_management' && (
        <AdminGlassPanel
          title="Registered Users Directory"
          subtitle="Source: GET /api/v1/admin/users (Cloudflare D1)"
          badge={
            foundationState.status === 'preview'
              ? 'UI PREVIEW ONLY'
              : usersState.status === 'success'
                ? 'LIVE D1 DATA'
                : usersState.status === 'loading'
                  ? 'LOADING'
                  : usersState.status === 'error'
                    ? 'API ERROR'
                    : 'LIVE API'
          }
          actions={
            foundationState.status !== 'preview' ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={usersState.status === 'loading'}
                onClick={() => {
                  void loadLiveUsers();
                }}
              >
                {usersState.status === 'loading' ? 'Loading...' : 'Refresh Users'}
              </button>
            ) : (
              <Link to="/login" className="btn btn-primary">
                Login as Admin
              </Link>
            )
          }
        >
          {foundationState.status === 'preview' ? (
            <div className="adm-empty" role="note">
              <AdminStatusBadge tone="warn" label="NOT AUTHENTICATED // UI PREVIEW" />
              <p className="adm-empty__title">Live User Directory Disabled in UI Preview</p>
              <p className="adm-empty__desc">
                Viewing registered users requires an authenticated Administrator session with{' '}
                <code>module.users</code> permission.
              </p>
              <Link to="/login" className="btn btn-primary">
                Go to Login
              </Link>
            </div>
          ) : (
            <>
              <form className="adm-toolbar" onSubmit={handleUsersSearchSubmit}>
                <div className="adm-row-btns" style={{ flex: '1 1 280px' }}>
                  <input
                    type="search"
                    className="adm-input"
                    value={usersSearchInput}
                    onChange={(e) => setUsersSearchInput(e.target.value)}
                    placeholder="Search by name, username, or email..."
                    aria-label="Search registered users"
                    maxLength={100}
                  />
                  <button type="submit" className="btn btn-secondary">
                    Search
                  </button>
                  {hasActiveUsersFilter && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={resetUsersFilters}
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div className="adm-row-btns">
                  <select
                    className="adm-select"
                    aria-label="Filter by account role"
                    value={usersRoleFilter}
                    onChange={(e) => {
                      setUsersRoleFilter(e.target.value as 'all' | 'user' | 'admin');
                      setUsersPage(1);
                    }}
                  >
                    <option value="all">Role: All</option>
                    <option value="user">Role: User</option>
                    <option value="admin">Role: Admin</option>
                  </select>

                  <select
                    className="adm-select"
                    aria-label="Filter by publisher flag"
                    value={usersPublisherFilter}
                    onChange={(e) => {
                      setUsersPublisherFilter(e.target.value as 'all' | 'true' | 'false');
                      setUsersPage(1);
                    }}
                  >
                    <option value="all">Publisher: All</option>
                    <option value="true">Verified Publisher</option>
                    <option value="false">Non-Publisher</option>
                  </select>

                  <select
                    className="adm-select"
                    aria-label="Filter by account status"
                    value={usersStatusFilter}
                    onChange={(e) => {
                      setUsersStatusFilter(e.target.value as 'all' | 'active' | 'disabled');
                      setUsersPage(1);
                    }}
                  >
                    <option value="all">Status: All</option>
                    <option value="active">Active</option>
                    <option value="disabled">Disabled</option>
                  </select>

                  <select
                    className="adm-select"
                    aria-label="Filter by email verification"
                    value={usersVerifiedFilter}
                    onChange={(e) => {
                      setUsersVerifiedFilter(e.target.value as 'all' | 'true' | 'false');
                      setUsersPage(1);
                    }}
                  >
                    <option value="all">Email: All</option>
                    <option value="true">Verified Email</option>
                    <option value="false">Unverified Email</option>
                  </select>
                </div>
              </form>

              {usersState.status === 'loading' && (
                <div className="adm-empty" role="status" aria-live="polite">
                  <AdminStatusBadge tone="info" label="LOADING" />
                  <p className="adm-empty__title">Loading registered users...</p>
                  <p className="adm-empty__desc">
                    Querying Cloudflare D1 via /api/v1/admin/users.
                  </p>
                </div>
              )}

              {usersState.status === 'error' && (
                <div className="adm-empty" role="alert">
                  <AdminStatusBadge
                    tone="danger"
                    label={
                      usersState.httpStatus > 0
                        ? `HTTP ${usersState.httpStatus} • ${usersState.code}`
                        : usersState.code
                    }
                  />
                  <p className="adm-empty__title">{usersState.message}</p>
                  <p className="adm-empty__desc">
                    {usersState.httpStatus === 401 || usersState.httpStatus === 403
                      ? 'Requires an authenticated Administrator session with module.users permission.'
                      : 'Could not retrieve users from the backend API.'}
                    {usersState.requestId ? ` (Request ID: ${usersState.requestId})` : ''}
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      void loadLiveUsers();
                    }}
                  >
                    Retry
                  </button>
                </div>
              )}

              {usersState.status === 'success' && usersState.data.items.length === 0 && (
                <AdminEmptyState
                  title="No users found"
                  message={
                    hasActiveUsersFilter
                      ? 'No registered accounts matched your search or filter criteria.'
                      : 'No users exist in the database yet.'
                  }
                  onReset={hasActiveUsersFilter ? resetUsersFilters : undefined}
                />
              )}

              {usersState.status === 'success' && usersState.data.items.length > 0 && (
                <>
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>User</th>
                          <th>Role &amp; RBAC</th>
                          <th>Email State</th>
                          <th>Account Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {usersState.data.items.map((u) => (
                          <tr key={u.id}>
                            <td>
                              <strong>{u.name}</strong>
                              <div className="adm-table__sub">
                                @{u.username} • {u.emailMasked}
                              </div>
                              <div className="adm-table__sub">
                                Joined: {u.createdAt.slice(0, 10)}
                              </div>
                            </td>
                            <td>
                              <div className="adm-row-btns">
                                <AdminStatusBadge
                                  tone={u.role === 'admin' ? 'info' : 'ok'}
                                  label={u.role === 'admin' ? 'Admin' : 'User'}
                                />
                                {u.isPublisher && (
                                  <AdminStatusBadge tone="info" label="Publisher" />
                                )}
                                {u.adminRoles.map((ar) => (
                                  <AdminStatusBadge
                                    key={ar.id}
                                    tone="info"
                                    label={ar.name}
                                  />
                                ))}
                              </div>
                            </td>
                            <td>
                              <AdminStatusBadge
                                tone={u.emailVerified ? 'ok' : 'warn'}
                                label={u.emailVerified ? 'Verified' : 'Unverified'}
                              />
                            </td>
                            <td>
                              <div className="adm-row-btns">
                                <AdminStatusBadge
                                  tone={u.accountStatus === 'active' ? 'ok' : 'danger'}
                                  label={u.accountStatus === 'active' ? 'Active' : 'Disabled'}
                                />
                                {u.isLocked && (
                                  <AdminStatusBadge tone="danger" label="Locked" />
                                )}
                              </div>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                disabled
                                title="User edit, ban, and session revocation endpoints are pending"
                              >
                                Actions Pending
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div
                    className="adm-list-row"
                    style={{ marginTop: '0.85rem' }}
                    aria-label="Users pagination"
                  >
                    <span className="adm-note">
                      Showing {usersState.data.items.length} of{' '}
                      {usersState.data.pagination.total.toLocaleString()} users • Page{' '}
                      {usersState.data.pagination.page} of{' '}
                      {Math.max(1, usersState.data.pagination.totalPages)} • Request ID:{' '}
                      {usersState.requestId}
                    </span>
                    <div className="adm-row-btns">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!usersState.data.pagination.hasPreviousPage}
                        onClick={() => setUsersPage((prev) => Math.max(1, prev - 1))}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!usersState.data.pagination.hasNextPage}
                        onClick={() => setUsersPage((prev) => prev + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </AdminGlassPanel>
      )}

      {activeModule === 'publisher_management' && (
        <AdminGlassPanel
          title="Publishers & Listing Ownership"
          subtitle="Source: GET /api/v1/admin/publishers (Cloudflare D1)"
          badge={
            foundationState.status === 'preview'
              ? 'UI PREVIEW ONLY'
              : publishersState.status === 'success'
                ? 'LIVE D1 DATA'
                : publishersState.status === 'loading'
                  ? 'LOADING'
                  : publishersState.status === 'error'
                    ? 'API ERROR'
                    : 'LIVE API'
          }
          actions={
            foundationState.status !== 'preview' ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={publishersState.status === 'loading'}
                onClick={() => {
                  void loadLivePublishers();
                }}
              >
                {publishersState.status === 'loading' ? 'Loading...' : 'Refresh Publishers'}
              </button>
            ) : (
              <Link to="/login" className="btn btn-primary">
                Login as Admin
              </Link>
            )
          }
        >
          {foundationState.status === 'preview' ? (
            <div className="adm-empty" role="note">
              <AdminStatusBadge tone="warn" label="NOT AUTHENTICATED // UI PREVIEW" />
              <p className="adm-empty__title">Live Publishers Directory Disabled in UI Preview</p>
              <p className="adm-empty__desc">
                Viewing publisher verification status and listing ownership requires an authenticated
                Administrator session with <code>module.publishers</code> permission.
              </p>
              <Link to="/login" className="btn btn-primary">
                Go to Login
              </Link>
            </div>
          ) : (
            <>
              <form className="adm-toolbar" onSubmit={handlePublishersSearchSubmit}>
                <div className="adm-row-btns" style={{ flex: '1 1 280px' }}>
                  <input
                    type="search"
                    className="adm-input"
                    value={publishersSearchInput}
                    onChange={(e) => setPublishersSearchInput(e.target.value)}
                    placeholder="Search publisher by name, username, or email..."
                    aria-label="Search publishers"
                    maxLength={100}
                  />
                  <button type="submit" className="btn btn-secondary">
                    Search
                  </button>
                  {hasActivePublishersFilter && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={resetPublishersFilters}
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div className="adm-row-btns">
                  <select
                    className="adm-select"
                    aria-label="Filter by publisher verification status"
                    value={publishersVerificationFilter}
                    onChange={(e) => {
                      setPublishersVerificationFilter(
                        e.target.value as 'all' | 'verified' | 'unverified',
                      );
                      setPublishersPage(1);
                    }}
                  >
                    <option value="all">Verification: All</option>
                    <option value="verified">Verified (is_publisher)</option>
                    <option value="unverified">Unverified / Revoked</option>
                  </select>

                  <select
                    className="adm-select"
                    aria-label="Filter by publisher account status"
                    value={publishersStatusFilter}
                    onChange={(e) => {
                      setPublishersStatusFilter(
                        e.target.value as 'all' | 'active' | 'disabled',
                      );
                      setPublishersPage(1);
                    }}
                  >
                    <option value="all">Account: All</option>
                    <option value="active">Active</option>
                    <option value="disabled">Disabled</option>
                  </select>
                </div>
              </form>

              {publishersState.status === 'loading' && (
                <div className="adm-empty" role="status" aria-live="polite">
                  <AdminStatusBadge tone="info" label="LOADING" />
                  <p className="adm-empty__title">Loading publishers...</p>
                  <p className="adm-empty__desc">
                    Querying Cloudflare D1 via /api/v1/admin/publishers.
                  </p>
                </div>
              )}

              {publishersState.status === 'error' && (
                <div className="adm-empty" role="alert">
                  <AdminStatusBadge
                    tone="danger"
                    label={
                      publishersState.httpStatus > 0
                        ? `HTTP ${publishersState.httpStatus} • ${publishersState.code}`
                        : publishersState.code
                    }
                  />
                  <p className="adm-empty__title">{publishersState.message}</p>
                  <p className="adm-empty__desc">
                    {publishersState.httpStatus === 401 || publishersState.httpStatus === 403
                      ? 'Requires an authenticated Administrator session with module.publishers permission.'
                      : 'Could not retrieve publishers from the backend API.'}
                    {publishersState.requestId
                      ? ` (Request ID: ${publishersState.requestId})`
                      : ''}
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      void loadLivePublishers();
                    }}
                  >
                    Retry
                  </button>
                </div>
              )}

              {publishersState.status === 'success' && publishersState.data.items.length === 0 && (
                <AdminEmptyState
                  title="No publishers found"
                  message={
                    hasActivePublishersFilter
                      ? 'No publisher accounts matched your search or filter criteria.'
                      : 'No verified publishers or listing authors exist in the database yet.'
                  }
                  onReset={hasActivePublishersFilter ? resetPublishersFilters : undefined}
                />
              )}

              {publishersState.status === 'success' && publishersState.data.items.length > 0 && (
                <>
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>Publisher</th>
                          <th>Verification &amp; Account</th>
                          <th>Owned Listings</th>
                          <th>Avg Rating</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {publishersState.data.items.map((p) => (
                          <tr key={p.id}>
                            <td>
                              <strong>{p.name}</strong>
                              <div className="adm-table__sub">
                                @{p.username} • {p.emailMasked}
                              </div>
                              <div className="adm-table__sub">
                                Joined: {p.createdAt.slice(0, 10)}
                                {p.lastSubmissionAt
                                  ? ` • Last listing: ${p.lastSubmissionAt.slice(0, 10)}`
                                  : ''}
                              </div>
                            </td>
                            <td>
                              <div className="adm-row-btns">
                                <AdminStatusBadge
                                  tone={p.isPublisher ? 'ok' : 'warn'}
                                  label={p.isPublisher ? 'Verified Publisher' : 'Not Verified'}
                                />
                                <AdminStatusBadge
                                  tone={p.accountStatus === 'active' ? 'ok' : 'danger'}
                                  label={p.accountStatus === 'active' ? 'Active' : 'Disabled'}
                                />
                                <AdminStatusBadge
                                  tone={p.emailVerified ? 'ok' : 'warn'}
                                  label={p.emailVerified ? 'Email Verified' : 'Email Unverified'}
                                />
                                {p.isLocked && (
                                  <AdminStatusBadge tone="danger" label="Locked" />
                                )}
                              </div>
                            </td>
                            <td>
                              <strong>{p.listingsCount} total</strong>
                              <div className="adm-table__sub">
                                {p.approvedListingsCount} Approved • {p.pendingListingsCount} Pending
                                {' • '}
                                {p.rejectedListingsCount} Rejected
                              </div>
                              {p.ownedListings.length > 0 && (
                                <div className="adm-table__sub">
                                  Owned:{' '}
                                  {p.ownedListings
                                    .slice(0, 3)
                                    .map((l) => `${l.title} (${l.status})`)
                                    .join(', ')}
                                </div>
                              )}
                            </td>
                            <td>{p.avgRating !== null ? `★ ${p.avgRating.toFixed(1)}` : '—'}</td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                disabled
                                title="Publisher privilege grant/revoke requires dedicated authorization, audit logging, and confirmation"
                              >
                                Actions Pending
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div
                    className="adm-list-row"
                    style={{ marginTop: '0.85rem' }}
                    aria-label="Publishers pagination"
                  >
                    <span className="adm-note">
                      Showing {publishersState.data.items.length} of{' '}
                      {publishersState.data.pagination.total.toLocaleString()} publishers • Page{' '}
                      {publishersState.data.pagination.page} of{' '}
                      {Math.max(1, publishersState.data.pagination.totalPages)} • Request ID:{' '}
                      {publishersState.requestId}
                    </span>
                    <div className="adm-row-btns">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!publishersState.data.pagination.hasPreviousPage}
                        onClick={() => setPublishersPage((prev) => Math.max(1, prev - 1))}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!publishersState.data.pagination.hasNextPage}
                        onClick={() => setPublishersPage((prev) => prev + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </AdminGlassPanel>
      )}

      {activeModule === 'apps_management' && (
        <AdminGlassPanel
          title="Android Apps Registry"
          subtitle="Source: GET /api/v1/admin/apps (Cloudflare D1)"
          badge={
            foundationState.status === 'preview'
              ? 'UI PREVIEW ONLY'
              : appsState.status === 'success'
                ? 'LIVE D1 DATA'
                : appsState.status === 'loading'
                  ? 'LOADING'
                  : appsState.status === 'error'
                    ? 'API ERROR'
                    : 'LIVE API'
          }
          actions={
            foundationState.status !== 'preview' ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={appsState.status === 'loading'}
                onClick={() => {
                  void loadLiveApps();
                }}
              >
                {appsState.status === 'loading' ? 'Loading...' : 'Refresh Apps'}
              </button>
            ) : (
              <Link to="/login" className="btn btn-primary">
                Login as Admin
              </Link>
            )
          }
        >
          {foundationState.status === 'preview' ? (
            <div className="adm-empty" role="note">
              <AdminStatusBadge tone="warn" label="NOT AUTHENTICATED // UI PREVIEW" />
              <p className="adm-empty__title">Live Apps Registry Disabled in UI Preview</p>
              <p className="adm-empty__desc">
                Viewing Android app listings from D1 requires an authenticated Administrator session
                with <code>module.apps</code> permission.
              </p>
              <Link to="/login" className="btn btn-primary">
                Go to Login
              </Link>
            </div>
          ) : (
            <>
              <form className="adm-toolbar" onSubmit={handleAppsSearchSubmit}>
                <div className="adm-row-btns" style={{ flex: '1 1 280px' }}>
                  <input
                    type="search"
                    className="adm-input"
                    value={appsSearchInput}
                    onChange={(e) => setAppsSearchInput(e.target.value)}
                    placeholder="Search app title, slug, category, or publisher..."
                    aria-label="Search Android apps"
                    maxLength={100}
                  />
                  <button type="submit" className="btn btn-secondary">
                    Search
                  </button>
                  {hasActiveAppsFilter && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={resetAppsFilters}
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div className="adm-tabs" role="group" aria-label="Filter apps by status">
                  {(['all', 'Pending', 'Approved', 'Rejected'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={`adm-tab ${appsStatusFilter === st ? 'adm-tab--active' : ''}`}
                      onClick={() => {
                        setAppsStatusFilter(st);
                        setAppsPage(1);
                      }}
                    >
                      {st === 'all' ? 'All' : st}
                    </button>
                  ))}
                </div>
              </form>

              {appsState.status === 'loading' && (
                <div className="adm-empty" role="status" aria-live="polite">
                  <AdminStatusBadge tone="info" label="LOADING" />
                  <p className="adm-empty__title">Loading Android apps...</p>
                  <p className="adm-empty__desc">
                    Querying Cloudflare D1 via /api/v1/admin/apps.
                  </p>
                </div>
              )}

              {appsState.status === 'error' && (
                <div className="adm-empty" role="alert">
                  <AdminStatusBadge
                    tone="danger"
                    label={
                      appsState.httpStatus > 0
                        ? `HTTP ${appsState.httpStatus} • ${appsState.code}`
                        : appsState.code
                    }
                  />
                  <p className="adm-empty__title">{appsState.message}</p>
                  <p className="adm-empty__desc">
                    {appsState.httpStatus === 401 || appsState.httpStatus === 403
                      ? 'Requires an authenticated Administrator session with module.apps permission.'
                      : 'Could not retrieve app listings from the backend API.'}
                    {appsState.requestId ? ` (Request ID: ${appsState.requestId})` : ''}
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      void loadLiveApps();
                    }}
                  >
                    Retry
                  </button>
                </div>
              )}

              {appsState.status === 'success' && appsState.data.items.length === 0 && (
                <AdminEmptyState
                  title="No apps found"
                  message={
                    hasActiveAppsFilter
                      ? 'No Android app listings matched your search or status filter.'
                      : 'No Android app listings exist in the database yet.'
                  }
                  onReset={hasActiveAppsFilter ? resetAppsFilters : undefined}
                />
              )}

              {appsState.status === 'success' && appsState.data.items.length > 0 && (
                <>
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>App Listing</th>
                          <th>Category</th>
                          <th>Publisher / Owner</th>
                          <th>Status</th>
                          <th>Rating &amp; Reviews</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {appsState.data.items.map((app) => (
                          <tr key={app.id}>
                            <td>
                              <strong>{app.title}</strong>
                              <div className="adm-table__sub">
                                /{app.slug} • Created: {app.createdAt.slice(0, 10)}
                              </div>
                              <div className="adm-table__sub">{app.tagline}</div>
                            </td>
                            <td>
                              <strong>{app.category.name}</strong>
                              <div className="adm-table__sub">{app.category.code}</div>
                            </td>
                            <td>
                              <strong>{app.publisher.name}</strong>
                              <div className="adm-table__sub">@{app.publisher.username}</div>
                              {app.publisher.isPublisher && (
                                <AdminStatusBadge tone="info" label="Verified Publisher" />
                              )}
                            </td>
                            <td>
                              <AdminStatusBadge
                                tone={
                                  app.status === 'Approved'
                                    ? 'ok'
                                    : app.status === 'Rejected'
                                      ? 'danger'
                                      : 'warn'
                                }
                                label={app.status}
                              />
                            </td>
                            <td>
                              ★ {app.avgRating.toFixed(1)} ({app.reviewCount})
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                disabled
                                title="Listing moderation (approve/reject/edit/delete) will be implemented in the Moderation Workflow task"
                              >
                                Actions Pending
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div
                    className="adm-list-row"
                    style={{ marginTop: '0.85rem' }}
                    aria-label="Apps pagination"
                  >
                    <span className="adm-note">
                      Showing {appsState.data.items.length} of{' '}
                      {appsState.data.pagination.total.toLocaleString()} apps • Page{' '}
                      {appsState.data.pagination.page} of{' '}
                      {Math.max(1, appsState.data.pagination.totalPages)} • Request ID:{' '}
                      {appsState.requestId}
                    </span>
                    <div className="adm-row-btns">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!appsState.data.pagination.hasPreviousPage}
                        onClick={() => setAppsPage((prev) => Math.max(1, prev - 1))}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!appsState.data.pagination.hasNextPage}
                        onClick={() => setAppsPage((prev) => prev + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </AdminGlassPanel>
      )}

      {activeModule === 'website_management' && (
        <AdminGlassPanel
          title="Websites Registry"
          subtitle="Source: GET /api/v1/admin/websites (Cloudflare D1)"
          badge={
            foundationState.status === 'preview'
              ? 'UI PREVIEW ONLY'
              : websitesState.status === 'success'
                ? 'LIVE D1 DATA'
                : websitesState.status === 'loading'
                  ? 'LOADING'
                  : websitesState.status === 'error'
                    ? 'API ERROR'
                    : 'LIVE API'
          }
          actions={
            foundationState.status !== 'preview' ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={websitesState.status === 'loading'}
                onClick={() => {
                  void loadLiveWebsites();
                }}
              >
                {websitesState.status === 'loading' ? 'Loading...' : 'Refresh Websites'}
              </button>
            ) : (
              <Link to="/login" className="btn btn-primary">
                Login as Admin
              </Link>
            )
          }
        >
          {foundationState.status === 'preview' ? (
            <div className="adm-empty" role="note">
              <AdminStatusBadge tone="warn" label="NOT AUTHENTICATED // UI PREVIEW" />
              <p className="adm-empty__title">Live Websites Registry Disabled in UI Preview</p>
              <p className="adm-empty__desc">
                Viewing website listings from D1 requires an authenticated Administrator session with{' '}
                <code>module.websites</code> permission.
              </p>
              <Link to="/login" className="btn btn-primary">
                Go to Login
              </Link>
            </div>
          ) : (
            <>
              <form className="adm-toolbar" onSubmit={handleWebsitesSearchSubmit}>
                <div className="adm-row-btns" style={{ flex: '1 1 280px' }}>
                  <input
                    type="search"
                    className="adm-input"
                    value={websitesSearchInput}
                    onChange={(e) => setWebsitesSearchInput(e.target.value)}
                    placeholder="Search website title, URL, slug, category, or publisher..."
                    aria-label="Search websites"
                    maxLength={100}
                  />
                  <button type="submit" className="btn btn-secondary">
                    Search
                  </button>
                  {hasActiveWebsitesFilter && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={resetWebsitesFilters}
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div className="adm-tabs" role="group" aria-label="Filter websites by status">
                  {(['all', 'Pending', 'Approved', 'Rejected'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={`adm-tab ${websitesStatusFilter === st ? 'adm-tab--active' : ''}`}
                      onClick={() => {
                        setWebsitesStatusFilter(st);
                        setWebsitesPage(1);
                      }}
                    >
                      {st === 'all' ? 'All' : st}
                    </button>
                  ))}
                </div>
              </form>

              {websitesState.status === 'loading' && (
                <div className="adm-empty" role="status" aria-live="polite">
                  <AdminStatusBadge tone="info" label="LOADING" />
                  <p className="adm-empty__title">Loading websites...</p>
                  <p className="adm-empty__desc">
                    Querying Cloudflare D1 via /api/v1/admin/websites.
                  </p>
                </div>
              )}

              {websitesState.status === 'error' && (
                <div className="adm-empty" role="alert">
                  <AdminStatusBadge
                    tone="danger"
                    label={
                      websitesState.httpStatus > 0
                        ? `HTTP ${websitesState.httpStatus} • ${websitesState.code}`
                        : websitesState.code
                    }
                  />
                  <p className="adm-empty__title">{websitesState.message}</p>
                  <p className="adm-empty__desc">
                    {websitesState.httpStatus === 401 || websitesState.httpStatus === 403
                      ? 'Requires an authenticated Administrator session with module.websites permission.'
                      : 'Could not retrieve website listings from the backend API.'}
                    {websitesState.requestId ? ` (Request ID: ${websitesState.requestId})` : ''}
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      void loadLiveWebsites();
                    }}
                  >
                    Retry
                  </button>
                </div>
              )}

              {websitesState.status === 'success' && websitesState.data.items.length === 0 && (
                <AdminEmptyState
                  title="No websites found"
                  message={
                    hasActiveWebsitesFilter
                      ? 'No website listings matched your search or status filter.'
                      : 'No website listings exist in the database yet.'
                  }
                  onReset={hasActiveWebsitesFilter ? resetWebsitesFilters : undefined}
                />
              )}

              {websitesState.status === 'success' && websitesState.data.items.length > 0 && (
                <>
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead>
                        <tr>
                          <th>Website Listing</th>
                          <th>Category</th>
                          <th>Publisher / Owner</th>
                          <th>Status</th>
                          <th>Rating &amp; Reviews</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {websitesState.data.items.map((site) => (
                          <tr key={site.id}>
                            <td>
                              <strong>{site.title}</strong>
                              <div className="adm-table__sub">
                                /{site.slug} • Created: {site.createdAt.slice(0, 10)}
                              </div>
                              <div className="adm-table__sub">{site.officialUrl}</div>
                              <div className="adm-table__sub">{site.tagline}</div>
                            </td>
                            <td>
                              <strong>{site.category.name}</strong>
                              <div className="adm-table__sub">{site.category.code}</div>
                            </td>
                            <td>
                              <strong>{site.publisher.name}</strong>
                              <div className="adm-table__sub">@{site.publisher.username}</div>
                              {site.publisher.isPublisher && (
                                <AdminStatusBadge tone="info" label="Verified Publisher" />
                              )}
                            </td>
                            <td>
                              <AdminStatusBadge
                                tone={
                                  site.status === 'Approved'
                                    ? 'ok'
                                    : site.status === 'Rejected'
                                      ? 'danger'
                                      : 'warn'
                                }
                                label={site.status}
                              />
                            </td>
                            <td>
                              ★ {site.avgRating.toFixed(1)} ({site.reviewCount})
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                disabled
                                title="Listing moderation (approve/reject/edit/delete) will be implemented in the Moderation Workflow task"
                              >
                                Actions Pending
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div
                    className="adm-list-row"
                    style={{ marginTop: '0.85rem' }}
                    aria-label="Websites pagination"
                  >
                    <span className="adm-note">
                      Showing {websitesState.data.items.length} of{' '}
                      {websitesState.data.pagination.total.toLocaleString()} websites • Page{' '}
                      {websitesState.data.pagination.page} of{' '}
                      {Math.max(1, websitesState.data.pagination.totalPages)} • Request ID:{' '}
                      {websitesState.requestId}
                    </span>
                    <div className="adm-row-btns">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!websitesState.data.pagination.hasPreviousPage}
                        onClick={() => setWebsitesPage((prev) => Math.max(1, prev - 1))}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!websitesState.data.pagination.hasNextPage}
                        onClick={() => setWebsitesPage((prev) => prev + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </AdminGlassPanel>
      )}

      {activeModule === 'reviews_management' && (
        <AdminReviewsModule isUiPreview={foundationState.status === 'preview'} />
      )}

      {activeModule === 'ratings_management' && (
        <AdminRatingsModule isUiPreview={foundationState.status === 'preview'} />
      )}

      {activeModule === 'global_search' && (
        <AdminGlassPanel title="Global Search & Command Index (Demo)" badge={`${globalResults.length} RESULTS`}>
          <div className="adm-toolbar">
            <input
              type="search"
              className="adm-input"
              value={globalSearch}
              onChange={(e) => onGlobalSearchChange(e.target.value)}
              placeholder="Search across demo users, apps, websites, reviews, tickets, logs..."
              aria-label="Global admin search"
            />
            <div className="adm-tabs">
              {['All', 'Users', 'Apps', 'Websites', 'Reviews', 'Support', 'Audit'].map((scope) => (
                <button
                  key={scope}
                  type="button"
                  className={`adm-tab ${globalScope === scope ? 'adm-tab--active' : ''}`}
                  onClick={() => setGlobalScope(scope)}
                >
                  {scope}
                </button>
              ))}
            </div>
          </div>

          {globalResults.length === 0 ? (
            <AdminEmptyState
              title="No global results"
              message="No demo records matched your search query."
              onReset={() => {
                onGlobalSearchChange('');
                setGlobalScope('All');
              }}
            />
          ) : (
            <div className="adm-list">
              {globalResults.map((res) => (
                <div key={`${res.entity}-${res.id}`} className="adm-list-row">
                  <div className="adm-list-row__main">
                    <strong>{res.title}</strong>
                    <p className="adm-list-row__sub">
                      {res.entity} • {res.meta}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => onSelectModule(res.targetModule)}
                  >
                    Open Module
                  </button>
                </div>
              ))}
            </div>
          )}
        </AdminGlassPanel>
      )}

      <AdminDemoModulesPanel
        activeModule={activeModule}
        isUiPreview={foundationState.status === 'preview'}
        onPreviewAction={onPreviewAction}
      />
    </div>
  );
}
