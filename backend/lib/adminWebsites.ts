import type { D1Client } from '../db/client';
import {
  listAdminWebsitesPage,
  type AdminUsersDbReader,
  type AdminWebsitesQueryInput,
} from '../db/queries/admin.queries.ts';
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

export const ADMIN_WEBSITES_DEFAULT_LIMIT = ADMIN_USERS_DEFAULT_LIMIT;
export const ADMIN_WEBSITES_MAX_LIMIT = ADMIN_USERS_MAX_LIMIT;

export interface AdminWebsiteDto {
  id: string;
  slug: string;
  type: 'website';
  title: string;
  tagline: string;
  officialUrl: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  avgRating: number;
  reviewCount: number;
  createdAt: string;
  updatedAt: string;
  category: {
    id: string;
    slug: string;
    name: string;
    code: string;
  };
  publisher: {
    id: string;
    name: string;
    username: string;
    isPublisher: boolean;
  };
}

export interface AdminWebsitesListResult {
  items: AdminWebsiteDto[];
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

export function parseAdminWebsitesQuery(searchParams: URLSearchParams): {
  searchText: string;
  page: number;
  limit: number;
  queryInput: AdminWebsitesQueryInput;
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
    ADMIN_WEBSITES_DEFAULT_LIMIT,
    ADMIN_WEBSITES_MAX_LIMIT,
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

  const searchLike = searchText.length > 0 ? `%${escapeSqlLike(searchText.toLowerCase())}%` : null;

  return {
    searchText,
    page,
    limit,
    queryInput: {
      searchLike,
      status,
      limit,
      offset: (page - 1) * limit,
    },
  };
}

export async function handleListAdminWebsites(
  ctx: ApiRequestContext,
  deps: {
    db: AdminUsersDbReader;
    requirePermission: (
      ctx: ApiRequestContext,
      db: D1Client,
      permissionCode: string,
    ) => Promise<AuthenticatedUser>;
  },
): Promise<AdminWebsitesListResult> {
  await deps.requirePermission(ctx, deps.db as D1Client, 'module.websites');

  const { searchText, page, limit, queryInput } = parseAdminWebsitesQuery(ctx.url.searchParams);
  const { rows, total } = await listAdminWebsitesPage(deps.db, queryInput);

  const items: AdminWebsiteDto[] = rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    type: 'website',
    title: row.title,
    tagline: row.tagline,
    officialUrl: row.official_url,
    status: row.status,
    avgRating: row.avg_rating,
    reviewCount: row.review_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    category: {
      id: row.category_id,
      slug: row.category_slug,
      name: row.category_name,
      code: row.category_code,
    },
    publisher: {
      id: row.author_id,
      name: row.author_name,
      username: row.author_username,
      isPublisher: row.author_is_publisher === 1,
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
    },
  };
}
