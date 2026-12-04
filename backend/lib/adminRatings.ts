import type { D1Client } from '../db/client';
import {
  getAdminRatingsOverview,
  listAdminRatingsPage,
  type AdminRatingsDbReader,
  type AdminRatingsQueryInput,
} from '../db/queries/adminRatings.queries.ts';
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

export const ADMIN_RATINGS_DEFAULT_LIMIT = ADMIN_USERS_DEFAULT_LIMIT;
export const ADMIN_RATINGS_MAX_LIMIT = ADMIN_USERS_MAX_LIMIT;

export interface AdminRatingDistributionRowDto {
  stars: 5 | 4 | 3 | 2 | 1;
  approvedCount: number;
  totalCount: number;
  approvedPercent: number;
}

export interface AdminRatingsOverviewDto {
  totalRatings: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  approvedAverageRating: number | null;
  distribution: AdminRatingDistributionRowDto[];
}

export interface AdminRatingDto {
  id: string;
  rating: number;
  reviewTitle: string;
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
    avgRating: number;
    reviewCount: number;
  };
  publisher: {
    id: string;
    name: string;
    username: string;
    isPublisher: boolean;
  };
}

export interface AdminRatingsListResult {
  overview: AdminRatingsOverviewDto;
  items: AdminRatingDto[];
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

const STAR_LEVELS: readonly (5 | 4 | 3 | 2 | 1)[] = [5, 4, 3, 2, 1];

export function parseAdminRatingsQuery(searchParams: URLSearchParams): {
  searchText: string;
  page: number;
  limit: number;
  queryInput: AdminRatingsQueryInput;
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
    ADMIN_RATINGS_DEFAULT_LIMIT,
    ADMIN_RATINGS_MAX_LIMIT,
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

export async function handleListAdminRatings(
  ctx: ApiRequestContext,
  deps: {
    db: AdminRatingsDbReader;
    requirePermission: (
      ctx: ApiRequestContext,
      db: D1Client,
      permissionCode: string,
    ) => Promise<AuthenticatedUser>;
  },
): Promise<AdminRatingsListResult> {
  await deps.requirePermission(ctx, deps.db as D1Client, 'module.ratings');

  const { searchText, page, limit, queryInput } = parseAdminRatingsQuery(ctx.url.searchParams);
  const [{ summary, buckets }, { rows, total }] = await Promise.all([
    getAdminRatingsOverview(deps.db),
    listAdminRatingsPage(deps.db, queryInput),
  ]);

  const approvedCount = summary?.approved_count ?? 0;
  const bucketMap = new Map<number, { approvedCount: number; totalCount: number }>();
  for (const b of buckets) {
    bucketMap.set(b.rating, {
      approvedCount: b.approved_count ?? 0,
      totalCount: b.total_count ?? 0,
    });
  }

  const distribution: AdminRatingDistributionRowDto[] = STAR_LEVELS.map((stars) => {
    const entry = bucketMap.get(stars);
    const starApproved = entry?.approvedCount ?? 0;
    const starTotal = entry?.totalCount ?? 0;
    return {
      stars,
      approvedCount: starApproved,
      totalCount: starTotal,
      approvedPercent: approvedCount > 0 ? Math.round((starApproved / approvedCount) * 100) : 0,
    };
  });

  const approvedAverageRating =
    summary?.approved_avg_rating !== null && summary?.approved_avg_rating !== undefined
      ? Number(summary.approved_avg_rating.toFixed(2))
      : null;

  const items: AdminRatingDto[] = rows.map((row) => ({
    id: row.id,
    rating: row.rating,
    reviewTitle: row.title,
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
      avgRating: row.listing_avg_rating,
      reviewCount: row.listing_review_count,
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
    overview: {
      totalRatings: summary?.total_ratings ?? 0,
      approvedCount,
      pendingCount: summary?.pending_count ?? 0,
      rejectedCount: summary?.rejected_count ?? 0,
      approvedAverageRating,
      distribution,
    },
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
