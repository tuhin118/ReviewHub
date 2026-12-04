import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError, apiRequest } from '../../lib/apiClient';
import type { AdminReviewsListData } from '../../types/api';
import { AdminEmptyState, AdminGlassPanel, AdminStatusBadge } from './AdminShellPrimitives';

interface AdminReviewsModuleProps {
  isUiPreview: boolean;
}

type AdminReviewsFetchState =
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
      data: AdminReviewsListData;
      requestId: string;
    };

const REVIEWS_PAGE_LIMIT = 20;

export function AdminReviewsModule({ isUiPreview }: AdminReviewsModuleProps) {
  const [searchInput, setSearchInput] = useState('');
  const [searchApplied, setSearchApplied] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Pending' | 'Approved' | 'Rejected'>(
    'all',
  );
  const [ratingFilter, setRatingFilter] = useState<'all' | '5' | '4' | '3' | '2' | '1'>('all');
  const [page, setPage] = useState(1);
  const [reviewsState, setReviewsState] = useState<AdminReviewsFetchState>({ status: 'idle' });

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

  const loadLiveReviews = useCallback(async () => {
    if (isUiPreview) return;

    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    setReviewsState({ status: 'loading' });

    const params = new URLSearchParams({
      page: String(page),
      limit: String(REVIEWS_PAGE_LIMIT),
    });

    if (searchApplied) params.set('search', searchApplied);
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (ratingFilter !== 'all') params.set('rating', ratingFilter);

    try {
      const response = await apiRequest<AdminReviewsListData>(`/admin/reviews?${params.toString()}`);
      if (!isMountedRef.current || requestSeqRef.current !== requestSeq) {
        return;
      }
      setReviewsState({
        status: 'success',
        data: response.data,
        requestId: response.requestId,
      });
    } catch (error) {
      if (!isMountedRef.current || requestSeqRef.current !== requestSeq) {
        return;
      }
      if (error instanceof ApiClientError) {
        setReviewsState({
          status: 'error',
          code: error.code,
          httpStatus: error.status,
          message: error.message,
          requestId: error.requestId,
        });
        return;
      }
      setReviewsState({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 0,
        message: 'Unable to load reviews from the backend API.',
      });
    }
  }, [isUiPreview, page, searchApplied, statusFilter, ratingFilter]);

  useEffect(() => {
    if (!isUiPreview) {
      void loadLiveReviews();
    }
  }, [isUiPreview, loadLiveReviews]);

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

  return (
    <AdminGlassPanel
      title="Reviews & Moderation Queue"
      subtitle="Source: GET /api/v1/admin/reviews (Cloudflare D1)"
      badge={
        isUiPreview
          ? 'UI PREVIEW ONLY'
          : reviewsState.status === 'success'
            ? 'LIVE D1 DATA'
            : reviewsState.status === 'loading'
              ? 'LOADING'
              : reviewsState.status === 'error'
                ? 'API ERROR'
                : 'LIVE API'
      }
      actions={
        !isUiPreview ? (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={reviewsState.status === 'loading'}
            onClick={() => {
              void loadLiveReviews();
            }}
          >
            {reviewsState.status === 'loading' ? 'Loading...' : 'Refresh Reviews'}
          </button>
        ) : (
          <Link to="/login" className="btn btn-primary">
            Login as Admin
          </Link>
        )
      }
    >
      {isUiPreview ? (
        <div className="adm-empty" role="note">
          <AdminStatusBadge tone="warn" label="NOT AUTHENTICATED // UI PREVIEW" />
          <p className="adm-empty__title">Live Reviews Registry Disabled in UI Preview</p>
          <p className="adm-empty__desc">
            Viewing user reviews from Cloudflare D1 requires an authenticated Administrator session
            with <code>module.reviews</code> permission.
          </p>
          <Link to="/login" className="btn btn-primary">
            Go to Login
          </Link>
        </div>
      ) : (
        <>
          <form className="adm-toolbar" onSubmit={handleSearchSubmit}>
            <div className="adm-row-btns" style={{ flex: '1 1 280px' }}>
              <input
                type="search"
                className="adm-input"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search review ID, text, reviewer, listing, or publisher..."
                aria-label="Search reviews"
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
              <div className="adm-tabs" role="group" aria-label="Filter reviews by status">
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
                aria-label="Filter reviews by rating"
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

          {reviewsState.status === 'loading' && (
            <div className="adm-empty" role="status" aria-live="polite">
              <AdminStatusBadge tone="info" label="LOADING" />
              <p className="adm-empty__title">Loading reviews...</p>
              <p className="adm-empty__desc">
                Querying Cloudflare D1 via /api/v1/admin/reviews.
              </p>
            </div>
          )}

          {reviewsState.status === 'error' && (
            <div className="adm-empty" role="alert">
              <AdminStatusBadge
                tone="danger"
                label={
                  reviewsState.httpStatus > 0
                    ? `HTTP ${reviewsState.httpStatus} • ${reviewsState.code}`
                    : reviewsState.code
                }
              />
              <p className="adm-empty__title">{reviewsState.message}</p>
              <p className="adm-empty__desc">
                {reviewsState.httpStatus === 401 || reviewsState.httpStatus === 403
                  ? 'Requires an authenticated Administrator session with module.reviews permission.'
                  : 'Could not retrieve reviews from the backend API.'}
                {reviewsState.requestId ? ` (Request ID: ${reviewsState.requestId})` : ''}
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  void loadLiveReviews();
                }}
              >
                Retry
              </button>
            </div>
          )}

          {reviewsState.status === 'success' && reviewsState.data.items.length === 0 && (
            <AdminEmptyState
              title="No reviews found"
              message={
                hasActiveFilter
                  ? 'No reviews matched your search, status, or rating filter.'
                  : 'No reviews exist in the database yet.'
              }
              onReset={hasActiveFilter ? resetFilters : undefined}
            />
          )}

          {reviewsState.status === 'success' && reviewsState.data.items.length > 0 && (
            <>
              <div className="adm-list">
                {reviewsState.data.items.map((rev) => (
                  <article key={rev.id} className="adm-list-row">
                    <div className="adm-list-row__main">
                      <strong>
                        {rev.listing.title} ({rev.listing.type === 'app' ? 'APP' : 'WEBSITE'}) — ★{' '}
                        {rev.rating}/5 by {rev.reviewer.name} (@{rev.reviewer.username})
                      </strong>
                      <p className="adm-list-row__sub">
                        <strong>{rev.title}:</strong> {rev.body}
                      </p>
                      <p className="adm-list-row__sub">
                        Review ID: {rev.id} • Publisher: {rev.publisher.name} (@
                        {rev.publisher.username}) • Helpful: {rev.helpfulCount} • Created:{' '}
                        {rev.createdAt.slice(0, 10)} • Updated: {rev.updatedAt.slice(0, 10)}
                      </p>
                    </div>
                    <div className="adm-list-row__actions">
                      <AdminStatusBadge
                        tone={
                          rev.status === 'Approved'
                            ? 'ok'
                            : rev.status === 'Rejected'
                              ? 'danger'
                              : 'warn'
                        }
                        label={rev.status}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled
                        title="Review moderation actions (approve/reject/edit/delete/ban) will be implemented in the Moderation Workflow task"
                      >
                        Actions Pending
                      </button>
                    </div>
                  </article>
                ))}
              </div>

              <div
                className="adm-list-row"
                style={{ marginTop: '0.85rem' }}
                aria-label="Reviews pagination"
              >
                <span className="adm-note">
                  Showing {reviewsState.data.items.length} of{' '}
                  {reviewsState.data.pagination.total.toLocaleString()} reviews • Page{' '}
                  {reviewsState.data.pagination.page} of{' '}
                  {Math.max(1, reviewsState.data.pagination.totalPages)} • Request ID:{' '}
                  {reviewsState.requestId}
                </span>
                <div className="adm-row-btns">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!reviewsState.data.pagination.hasPreviousPage}
                    onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!reviewsState.data.pagination.hasNextPage}
                    onClick={() => setPage((prev) => prev + 1)}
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
  );
}
