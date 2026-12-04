import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError, apiRequest } from '../../lib/apiClient';
import type { AdminRatingsListData } from '../../types/api';
import {
  AdminEmptyState,
  AdminGlassPanel,
  AdminStatTile,
  AdminStatusBadge,
} from './AdminShellPrimitives';

interface AdminRatingsModuleProps {
  isUiPreview: boolean;
}

type AdminRatingsFetchState =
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
      data: AdminRatingsListData;
      requestId: string;
    };

const RATINGS_PAGE_LIMIT = 20;

export function AdminRatingsModule({ isUiPreview }: AdminRatingsModuleProps) {
  const [searchInput, setSearchInput] = useState('');
  const [searchApplied, setSearchApplied] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Pending' | 'Approved' | 'Rejected'>(
    'all',
  );
  const [ratingFilter, setRatingFilter] = useState<'all' | '5' | '4' | '3' | '2' | '1'>('all');
  const [page, setPage] = useState(1);
  const [ratingsState, setRatingsState] = useState<AdminRatingsFetchState>({ status: 'idle' });

  const isMountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === searchApplied) return;

    const timer = window.setTimeout(() => {
      setSearchApplied(trimmed);
      setPage(1);
    }, 300);

    return () => window.clearTimeout(timer);
  }, [searchInput, searchApplied]);

  const loadLiveRatings = useCallback(async () => {
    if (isUiPreview) return;

    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    setRatingsState({ status: 'loading' });

    const params = new URLSearchParams({
      page: String(page),
      limit: String(RATINGS_PAGE_LIMIT),
    });

    if (searchApplied) params.set('search', searchApplied);
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (ratingFilter !== 'all') params.set('rating', ratingFilter);

    try {
      const response = await apiRequest<AdminRatingsListData>(`/admin/ratings?${params.toString()}`);
      if (!isMountedRef.current || requestSeqRef.current !== requestSeq) {
        return;
      }
      setRatingsState({
        status: 'success',
        data: response.data,
        requestId: response.requestId,
      });
    } catch (error) {
      if (!isMountedRef.current || requestSeqRef.current !== requestSeq) {
        return;
      }
      if (error instanceof ApiClientError) {
        setRatingsState({
          status: 'error',
          code: error.code,
          httpStatus: error.status,
          message: error.message,
          requestId: error.requestId,
        });
        return;
      }
      setRatingsState({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 0,
        message: 'Unable to load ratings from the backend API.',
      });
    }
  }, [isUiPreview, page, searchApplied, statusFilter, ratingFilter]);

  useEffect(() => {
    if (!isUiPreview) {
      void loadLiveRatings();
    }
  }, [isUiPreview, loadLiveRatings]);

  const resetFilters = () => {
    setSearchInput('');
    setSearchApplied('');
    setStatusFilter('all');
    setRatingFilter('all');
    setPage(1);
  };

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    setSearchApplied(searchInput.trim());
    setPage(1);
  };

  const hasActiveFilter =
    searchApplied.length > 0 || statusFilter !== 'all' || ratingFilter !== 'all';

  if (isUiPreview) {
    return (
      <AdminGlassPanel
        title="Ratings Overview & Registry"
        subtitle="Source: GET /api/v1/admin/ratings (Cloudflare D1)"
        badge="UI PREVIEW ONLY"
        actions={
          <Link to="/login" className="btn btn-primary">
            Login as Admin
          </Link>
        }
      >
        <div className="adm-empty" role="note">
          <AdminStatusBadge tone="warn" label="NOT AUTHENTICATED // UI PREVIEW" />
          <p className="adm-empty__title">Live Ratings Overview Disabled in UI Preview</p>
          <p className="adm-empty__desc">
            Inspecting live D1 rating aggregates and entries requires an authenticated Administrator
            session with <code>module.ratings</code> permission.
          </p>
          <Link to="/login" className="btn btn-primary">
            Go to Login
          </Link>
        </div>
      </AdminGlassPanel>
    );
  }

  return (
    <>
      {ratingsState.status === 'success' && (
        <div className="adm-grid-2">
          <AdminGlassPanel
            title="Approved 1–5★ Rating Distribution"
            subtitle="Only Admin-approved reviews contribute to public averages"
            badge="LIVE D1 DATA"
          >
            <div className="adm-meter-list">
              {ratingsState.data.overview.distribution.map((row) => (
                <div key={row.stars} className="adm-meter-item">
                  <div className="adm-meter-item__head">
                    <span>★ {row.stars} Star</span>
                    <span>
                      {row.approvedCount} approved / {row.totalCount} total ({row.approvedPercent}%)
                    </span>
                  </div>
                  <div className="adm-progress">
                    <span style={{ width: `${row.approvedPercent}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </AdminGlassPanel>

          <AdminGlassPanel title="Live Rating Overview" badge="SCHEMA: REVIEWS">
            <div className="adm-kpi-grid">
              <AdminStatTile
                label="Approved Avg"
                value={
                  ratingsState.data.overview.approvedAverageRating !== null
                    ? `★ ${ratingsState.data.overview.approvedAverageRating.toFixed(2)}`
                    : '—'
                }
                delta="PUBLIC SCORE"
                tone="ok"
              />
              <AdminStatTile
                label="Approved"
                value={ratingsState.data.overview.approvedCount.toLocaleString()}
                delta="LIVE D1"
                tone="ok"
              />
              <AdminStatTile
                label="Pending"
                value={ratingsState.data.overview.pendingCount.toLocaleString()}
                delta="EXCLUDED"
                tone="warn"
              />
              <AdminStatTile
                label="Rejected"
                value={ratingsState.data.overview.rejectedCount.toLocaleString()}
                delta="EXCLUDED"
                tone="danger"
              />
            </div>
            <p className="adm-note" style={{ marginTop: '0.75rem' }}>
              Total rating records in D1: {ratingsState.data.overview.totalRatings.toLocaleString()}
              {' • '}One rating per user per listing enforced by UNIQUE constraint.
            </p>
          </AdminGlassPanel>
        </div>
      )}

      <AdminGlassPanel
        title="Ratings Directory"
        subtitle="Source: GET /api/v1/admin/ratings (Cloudflare D1)"
        badge={
          ratingsState.status === 'success'
            ? 'LIVE D1 DATA'
            : ratingsState.status === 'loading'
              ? 'LOADING'
              : ratingsState.status === 'error'
                ? 'API ERROR'
                : 'LIVE API'
        }
        actions={
          <button
            type="button"
            className="btn btn-secondary"
            disabled={ratingsState.status === 'loading'}
            onClick={() => {
              void loadLiveRatings();
            }}
          >
            {ratingsState.status === 'loading' ? 'Loading...' : 'Refresh Ratings'}
          </button>
        }
      >
        <form className="adm-toolbar" onSubmit={handleSearchSubmit}>
          <div className="adm-row-btns" style={{ flex: '1 1 280px' }}>
            <input
              type="search"
              className="adm-input"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search rating ID, title, reviewer, listing, or publisher..."
              aria-label="Search ratings"
              maxLength={100}
            />
            <button type="submit" className="btn btn-secondary">
              Search
            </button>
            {hasActiveFilter && (
              <button type="button" className="btn btn-secondary" onClick={resetFilters}>
                Reset
              </button>
            )}
          </div>

          <div className="adm-row-btns">
            <div className="adm-tabs" role="group" aria-label="Filter ratings by status">
              {(['all', 'Pending', 'Approved', 'Rejected'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`adm-tab ${statusFilter === st ? 'adm-tab--active' : ''}`}
                  onClick={() => {
                    setStatusFilter(st);
                    setPage(1);
                  }}
                >
                  {st === 'all' ? 'All' : st}
                </button>
              ))}
            </div>

            <select
              className="adm-select"
              aria-label="Filter by rating value"
              value={ratingFilter}
              onChange={(e) => {
                setRatingFilter(e.target.value as 'all' | '5' | '4' | '3' | '2' | '1');
                setPage(1);
              }}
            >
              <option value="all">Rating: All</option>
              <option value="5">★ 5 Stars</option>
              <option value="4">★ 4 Stars</option>
              <option value="3">★ 3 Stars</option>
              <option value="2">★ 2 Stars</option>
              <option value="1">★ 1 Star</option>
            </select>
          </div>
        </form>

        {ratingsState.status === 'loading' && (
          <div className="adm-empty" role="status" aria-live="polite">
            <AdminStatusBadge tone="info" label="LOADING" />
            <p className="adm-empty__title">Loading ratings...</p>
            <p className="adm-empty__desc">
              Querying Cloudflare D1 via /api/v1/admin/ratings.
            </p>
          </div>
        )}

        {ratingsState.status === 'error' && (
          <div className="adm-empty" role="alert">
            <AdminStatusBadge
              tone="danger"
              label={
                ratingsState.httpStatus > 0
                  ? `HTTP ${ratingsState.httpStatus} • ${ratingsState.code}`
                  : ratingsState.code
              }
            />
            <p className="adm-empty__title">{ratingsState.message}</p>
            <p className="adm-empty__desc">
              {ratingsState.httpStatus === 401 || ratingsState.httpStatus === 403
                ? 'Requires an authenticated Administrator session with module.ratings permission.'
                : 'Could not retrieve ratings from the backend API.'}
              {ratingsState.requestId ? ` (Request ID: ${ratingsState.requestId})` : ''}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void loadLiveRatings();
              }}
            >
              Retry
            </button>
          </div>
        )}

        {ratingsState.status === 'success' && ratingsState.data.items.length === 0 && (
          <AdminEmptyState
            title="No ratings found"
            message={
              hasActiveFilter
                ? 'No rating records matched your search, status, or star filter.'
                : 'No ratings exist in the database yet.'
            }
            onReset={hasActiveFilter ? resetFilters : undefined}
          />
        )}

        {ratingsState.status === 'success' && ratingsState.data.items.length > 0 && (
          <>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Rating &amp; Review</th>
                    <th>Listing</th>
                    <th>Reviewer</th>
                    <th>Publisher</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {ratingsState.data.items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <strong>★ {item.rating}/5</strong> — {item.reviewTitle}
                        <div className="adm-table__sub">
                          ID: {item.id} • Helpful: {item.helpfulCount}
                        </div>
                        <div className="adm-table__sub">
                          Created: {item.createdAt.slice(0, 10)} • Updated:{' '}
                          {item.updatedAt.slice(0, 10)}
                        </div>
                      </td>
                      <td>
                        <strong>{item.listing.title}</strong>
                        <div className="adm-table__sub">
                          {item.listing.type === 'app' ? 'APP' : 'WEBSITE'} • /{item.listing.slug}
                        </div>
                        <div className="adm-table__sub">
                          Listing Avg: ★ {item.listing.avgRating.toFixed(1)} (
                          {item.listing.reviewCount})
                        </div>
                      </td>
                      <td>
                        <strong>{item.reviewer.name}</strong>
                        <div className="adm-table__sub">@{item.reviewer.username}</div>
                      </td>
                      <td>
                        <strong>{item.publisher.name}</strong>
                        <div className="adm-table__sub">@{item.publisher.username}</div>
                        {item.publisher.isPublisher && (
                          <AdminStatusBadge tone="info" label="Verified Publisher" />
                        )}
                      </td>
                      <td>
                        <AdminStatusBadge
                          tone={
                            item.status === 'Approved'
                              ? 'ok'
                              : item.status === 'Rejected'
                                ? 'danger'
                                : 'warn'
                          }
                          label={item.status}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled
                          title="Rating/review moderation actions will be implemented in the Moderation Workflow task"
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
              aria-label="Ratings pagination"
            >
              <span className="adm-note">
                Showing {ratingsState.data.items.length} of{' '}
                {ratingsState.data.pagination.total.toLocaleString()} ratings • Page{' '}
                {ratingsState.data.pagination.page} of{' '}
                {Math.max(1, ratingsState.data.pagination.totalPages)} • Request ID:{' '}
                {ratingsState.requestId}
              </span>
              <div className="adm-row-btns">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!ratingsState.data.pagination.hasPreviousPage}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!ratingsState.data.pagination.hasNextPage}
                  onClick={() => setPage((prev) => prev + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </AdminGlassPanel>
    </>
  );
}
