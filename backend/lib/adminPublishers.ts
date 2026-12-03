import type { D1Client } from '../db/client';
import {
  listAdminPublishersPage,
  listOwnedListingsByAuthorIds,
  type AdminPublishersQueryInput,
  type AdminUsersDbReader,
  type DbPublisherOwnedListingRow,
} from '../db/queries/admin.queries.ts';
import type { ApiRequestContext, AuthenticatedUser } from '../types/env';
import {
  ADMIN_USERS_DEFAULT_LIMIT,
  ADMIN_USERS_MAX_LIMIT,
  ADMIN_USERS_MAX_PAGE,
  ADMIN_USERS_MAX_SEARCH_LENGTH,
  escapeSqlLike,
  maskEmailAddress,
  parseAllowedEnum,
  parseStrictPositiveInt,
} from './adminUsers.ts';
import { ValidationError } from './errors.ts';

export const ADMIN_PUBLISHERS_DEFAULT_LIMIT = ADMIN_USERS_DEFAULT_LIMIT;
export const ADMIN_PUBLISHERS_MAX_LIMIT = ADMIN_USERS_MAX_LIMIT;
export const ADMIN_PUBLISHERS_MAX_OWNED_PREVIEW = 5;

export interface AdminPublisherOwnedListingDto {
  id: string;
  slug: string;
  title: string;
  type: 'app' | 'website';
  status: 'Pending' | 'Approved' | 'Rejected';
  avgRating: number;
  reviewCount: number;
  createdAt: string;
}

export interface AdminPublisherDto {
  id: string;
  name: string;
  username: string;
  emailMasked: string;
  role: 'user' | 'admin';
  isPublisher: boolean;
  emailVerified: boolean;
  accountStatus: 'active' | 'disabled';
  isLocked: boolean;
  createdAt: string;
  listingsCount: number;
  approvedListingsCount: number;
  pendingListingsCount: number;
  rejectedListingsCount: number;
  avgRating: number | null;
  lastSubmissionAt: string | null;
  ownedListings: AdminPublisherOwnedListingDto[];
}

export interface AdminPublishersListResult {
  items: AdminPublisherDto[];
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
    verification: 'all' | 'verified' | 'unverified';
    status: 'all' | 'active' | 'disabled';
  };
}

export function parseAdminPublishersQuery(searchParams: URLSearchParams): {
  searchText: string;
  page: number;
  limit: number;
  queryInput: AdminPublishersQueryInput;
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
    ADMIN_PUBLISHERS_DEFAULT_LIMIT,
    ADMIN_PUBLISHERS_MAX_LIMIT,
  );

  const rawSearch = searchParams.get('search') ?? '';
  const searchText = rawSearch.trim();
  if (searchText.length > ADMIN_USERS_MAX_SEARCH_LENGTH) {
    throw new ValidationError(
      `Query parameter "search" cannot exceed ${ADMIN_USERS_MAX_SEARCH_LENGTH} characters`,
    );
  }

  const verification = parseAllowedEnum(
    searchParams.get('verification'),
    'verification',
    ['all', 'verified', 'unverified'] as const,
    'all',
  );
  const status = parseAllowedEnum(
    searchParams.get('status'),
    'status',
    ['all', 'active', 'disabled'] as const,
    'all',
  );

  const searchLike = searchText.length > 0 ? `%${escapeSqlLike(searchText.toLowerCase())}%` : null;

  return {
    searchText,
    page,
    limit,
    queryInput: {
      searchLike,
      verification,
      status,
      limit,
      offset: (page - 1) * limit,
    },
  };
}

export async function handleListAdminPublishers(
  ctx: ApiRequestContext,
  deps: {
    db: AdminUsersDbReader;
    requirePermission: (
      ctx: ApiRequestContext,
      db: D1Client,
      permissionCode: string,
    ) => Promise<AuthenticatedUser>;
  },
  nowMs = Date.now(),
): Promise<AdminPublishersListResult> {
  await deps.requirePermission(ctx, deps.db as D1Client, 'module.publishers');

  const { searchText, page, limit, queryInput } = parseAdminPublishersQuery(ctx.url.searchParams);
  const { rows, total } = await listAdminPublishersPage(deps.db, queryInput);

  const publisherIds = rows.map((row) => row.id);
  const listingRows = await listOwnedListingsByAuthorIds(deps.db, publisherIds);

  const listingsByAuthor = new Map<string, DbPublisherOwnedListingRow[]>();
  for (const listing of listingRows) {
    const existing = listingsByAuthor.get(listing.author_id) ?? [];
    existing.push(listing);
    listingsByAuthor.set(listing.author_id, existing);
  }

  const items: AdminPublisherDto[] = rows.map((row) => {
    const owned = listingsByAuthor.get(row.id) ?? [];
    let approvedListingsCount = 0;
    let pendingListingsCount = 0;
    let rejectedListingsCount = 0;
    let ratedListingSum = 0;
    let ratedListingCount = 0;

    for (const listing of owned) {
      if (listing.status === 'Approved') {
        approvedListingsCount += 1;
        if (listing.review_count > 0) {
          ratedListingSum += listing.avg_rating;
          ratedListingCount += 1;
        }
      } else if (listing.status === 'Pending') {
        pendingListingsCount += 1;
      } else if (listing.status === 'Rejected') {
        rejectedListingsCount += 1;
      }
    }

    const lockedUntilMs = row.locked_until ? Date.parse(row.locked_until) : 0;

    return {
      id: row.id,
      name: row.name,
      username: row.username,
      emailMasked: maskEmailAddress(row.email),
      role: row.role,
      isPublisher: row.is_publisher === 1,
      emailVerified: row.email_verified === 1,
      accountStatus: row.account_status,
      isLocked: Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs,
      createdAt: row.created_at,
      listingsCount: owned.length,
      approvedListingsCount,
      pendingListingsCount,
      rejectedListingsCount,
      avgRating:
        ratedListingCount > 0 ? Number((ratedListingSum / ratedListingCount).toFixed(2)) : null,
      lastSubmissionAt: owned[0]?.created_at ?? null,
      ownedListings: owned.slice(0, ADMIN_PUBLISHERS_MAX_OWNED_PREVIEW).map((listing) => ({
        id: listing.id,
        slug: listing.slug,
        title: listing.title,
        type: listing.type,
        status: listing.status,
        avgRating: listing.avg_rating,
        reviewCount: listing.review_count,
        createdAt: listing.created_at,
      })),
    };
  });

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
      verification: queryInput.verification,
      status: queryInput.status,
    },
  };
}
