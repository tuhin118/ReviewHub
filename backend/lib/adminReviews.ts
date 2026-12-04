import type { D1Client } from '../db/client';
import {
  listAdminReviewsPage,
  type AdminReviewsDbReader,
  type AdminReviewsQueryInput,
} from '../db/queries/adminReviews.queries.ts';
import type { ApiRequestContext, AuthenticatedUser } from '../types/env';
import type { AdminListingStatusFilter } from './adminApps.ts';
import {
  ADMIN_USERS_DEFAULT_LIMIT,
  ADMIN_USERS_MAX_LIMIT,
  ADMIN_USERS_MAX_PAGE,
  ADMIN_USERS_MAX_SEARCH_LENGTH,
  escapeSqlLike,
  parseAllowedEnum,
  parseStrictPositiveInt,
} from './adminUsers.ts';
import { ValidationError } from './errors.ts';

export const ADMIN_REVIEWS_DEFAULT_LIMIT = ADMIN_USERS_DEFAULT_LIMIT;
export const ADMIN_REVIEWS_MAX_LIMIT = ADMIN_USERS_MAX_LIMIT;

export interface AdminReviewDto {
  id: string;
  rating: number;
  title: string;
  body: string;
  screenshotUrl: string | null;
  status: 'Pending' | 'Approved' | 'Rejected';
  helpfulCount: number;
  createdAt: string;
  updatedAt: string;
  reviewer: {
    id: string;
    name: string;
    username: string;
  };
  listing: {
    id: string;
    title: string;
    slug: string;
    type: 'app' | 'website';
  };
  publisher: {
    id: string;
    name: string;
    username: string;
    isPublisher: boolean;
  };
}

export interface AdminReviewsListResult {
  items: AdminReviewDto[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
  filters: {
    search: string;
    status: AdminListingStatusFilter;
    rating: number | null;
  };
}

const STATUS_ENUM_MAP: Record<
  'all' | 'pending' | 'approved' | 'rejected',
  AdminListingStatusFilter
> = {
  all: 'all',
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
};

export function parseAdminReviewsQuery(searchParams: URLSearchParams): {
  searchText: string;
  page: number;
  limit: number;
  queryInput: AdminReviewsQueryInput;
} {
  const page = parseStrictPositiveInt(
    searchParams.get('page'),
    'page',
    1,
    ADMIN_USERS_MAX_PAGE,
  );
  const limit = parseStrictPositiveInt(
    searchParams.get('limit'),
    'limit',
    ADMIN_REVIEWS_DEFAULT_LIMIT,
    ADMIN_REVIEWS_MAX_LIMIT,
  );

  const rawSearch = searchParams.get('search') ?? '';
  const searchText = rawSearch.trim();
  if (searchText.length > ADMIN_USERS_MAX_SEARCH_LENGTH) {
    throw new ValidationError(
      `Query parameter "search" cannot exceed ${ADMIN_USERS_MAX_SEARCH_LENGTH} characters`,
    );
  }

  const rawStatus = parseAllowedEnum(
    searchParams.get('status'),
    'status',
    ['all', 'pending', 'approved', 'rejected'] as const,
    'all',
  );
  const status = STATUS_ENUM_MAP[rawStatus];

  const rawRating = searchParams.get('rating');
  const rating =
    rawRating === null ||
    rawRating.trim() === '' ||
    rawRating.trim().toLowerCase() === 'all'
      ? null
      : parseStrictPositiveInt(rawRating, 'rating', 1, 5);

  const searchLike = searchText.length > 0 ? `%${escapeSqlLike(searchText.toLowerCase())}%` : null;

  return {
    searchText,
    page,
    limit,
    queryInput: {
      searchLike,
      status,
      rating,
      limit,
      offset: (page - 1) * limit,
    },
  };
}

export async function handleListAdminReviews(
  ctx: ApiRequestContext,
  deps: {
    db: AdminReviewsDbReader;
    requirePermission: (
      ctx: ApiRequestContext,
      db: D1Client,
      permissionCode: string,
    ) => Promise<AuthenticatedUser>;
  },
): Promise<AdminReviewsListResult> {
  await deps.requirePermission(ctx, deps.db as D1Client, 'module.reviews');

  const { searchText, page, limit, queryInput } = parseAdminReviewsQuery(ctx.url.searchParams);
  const { rows, total } = await listAdminReviewsPage(deps.db, queryInput);

  const items: AdminReviewDto[] = rows.map((row) => ({
    id: row.id,
    rating: row.rating,
    title: row.title,
    body: row.body,
    screenshotUrl: row.screenshot_url,
    status: row.status,
    helpfulCount: row.helpful_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reviewer: {
      id: row.user_id,
      name: row.reviewer_name,
      username: row.reviewer_username,
    },
    listing: {
      id: row.listing_id,
      title: row.listing_title,
      slug: row.listing_slug,
      type: row.listing_type,
    },
    publisher: {
      id: row.publisher_id,
      name: row.publisher_name,
      username: row.publisher_username,
      isPublisher: row.publisher_is_verified === 1,
    },
  }));

  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: totalPages > 0 && page < totalPages,
      hasPreviousPage: page > 1,
    },
    filters: {
      search: searchText,
      status: queryInput.status,
      rating: queryInput.rating,
    },
  };
}
