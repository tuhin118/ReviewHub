import type { D1Client } from '../db/client';
import {
  listAdminRolesForUserIds,
  listAdminUsersPage,
  type AdminUsersDbReader,
  type AdminUsersQueryInput,
} from '../db/queries/admin.queries.ts';
import type { ApiRequestContext, AuthenticatedUser } from '../types/env';
import { ValidationError } from './errors.ts';

export const ADMIN_USERS_DEFAULT_LIMIT = 20;
export const ADMIN_USERS_MAX_LIMIT = 50;
export const ADMIN_USERS_MAX_PAGE = 10000;
export const ADMIN_USERS_MAX_SEARCH_LENGTH = 100;

export interface AdminUserRoleTag {
  id: string;
  slug: string;
  name: string;
}

export interface AdminUserDto {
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
  adminRoles: AdminUserRoleTag[];
}

export interface AdminUsersListResult {
  items: AdminUserDto[];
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
    role: 'all' | 'user' | 'admin';
    publisher: 'all' | 'true' | 'false';
    status: 'all' | 'active' | 'disabled';
    verified: 'all' | 'true' | 'false';
  };
}

export function parseStrictPositiveInt(
  raw: string | null,
  fieldName: string,
  fallback: number,
  max: number,
): number {
  if (raw === null || raw.trim() === '') return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ValidationError(
      `Query parameter "${fieldName}" must be an integer between 1 and ${max}`,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new ValidationError(
      `Query parameter "${fieldName}" must be an integer between 1 and ${max}`,
    );
  }
  return parsed;
}

export function parseAllowedEnum<T extends string>(
  raw: string | null,
  fieldName: string,
  allowed: readonly T[],
  fallback: T,
): T {
  if (raw === null || raw.trim() === '') return fallback;
  const value = raw.trim().toLowerCase() as T;
  if (!allowed.includes(value)) {
    throw new ValidationError(
      `Query parameter "${fieldName}" must be one of: ${allowed.join(', ')}`,
    );
  }
  return value;
}

export function escapeSqlLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function maskEmailAddress(rawEmail: string): string {
  const atIndex = rawEmail.indexOf('@');
  if (atIndex <= 0) return '***';

  const localPart = rawEmail.slice(0, atIndex);
  const domainPart = rawEmail.slice(atIndex + 1);
  if (!domainPart) return '***';

  if (localPart.length === 1) {
    return `*@${domainPart}`;
  }
  if (localPart.length === 2) {
    return `${localPart[0]}*@${domainPart}`;
  }
  return `${localPart.slice(0, 2)}***@${domainPart}`;
}

export function parseAdminUsersQuery(searchParams: URLSearchParams): {
  searchText: string;
  page: number;
  limit: number;
  queryInput: AdminUsersQueryInput;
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
    ADMIN_USERS_DEFAULT_LIMIT,
    ADMIN_USERS_MAX_LIMIT,
  );

  const rawSearch = searchParams.get('search') ?? '';
  const searchText = rawSearch.trim();
  if (searchText.length > ADMIN_USERS_MAX_SEARCH_LENGTH) {
    throw new ValidationError(
      `Query parameter "search" cannot exceed ${ADMIN_USERS_MAX_SEARCH_LENGTH} characters`,
    );
  }

  const role = parseAllowedEnum(
    searchParams.get('role'),
    'role',
    ['all', 'user', 'admin'] as const,
    'all',
  );
  const publisher = parseAllowedEnum(
    searchParams.get('publisher'),
    'publisher',
    ['all', 'true', 'false'] as const,
    'all',
  );
  const status = parseAllowedEnum(
    searchParams.get('status'),
    'status',
    ['all', 'active', 'disabled'] as const,
    'all',
  );
  const verified = parseAllowedEnum(
    searchParams.get('verified'),
    'verified',
    ['all', 'true', 'false'] as const,
    'all',
  );

  const searchLike = searchText.length > 0 ? `%${escapeSqlLike(searchText.toLowerCase())}%` : null;

  return {
    searchText,
    page,
    limit,
    queryInput: {
      searchLike,
      role,
      publisher,
      status,
      verified,
      limit,
      offset: (page - 1) * limit,
    },
  };
}

export async function handleListAdminUsers(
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
): Promise<AdminUsersListResult> {
  await deps.requirePermission(ctx, deps.db as D1Client, 'module.users');

  const { searchText, page, limit, queryInput } = parseAdminUsersQuery(ctx.url.searchParams);
  const { rows, total } = await listAdminUsersPage(deps.db, queryInput);

  const userIds = rows.map((row) => row.id);
  const roleRows = await listAdminRolesForUserIds(deps.db, userIds);

  const rolesByUserId = new Map<string, AdminUserRoleTag[]>();
  for (const r of roleRows) {
    const existing = rolesByUserId.get(r.user_id) ?? [];
    existing.push({ id: r.role_id, slug: r.slug, name: r.name });
    rolesByUserId.set(r.user_id, existing);
  }

  const items: AdminUserDto[] = rows.map((row) => {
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
      adminRoles: rolesByUserId.get(row.id) ?? [],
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
      role: queryInput.role,
      publisher: queryInput.publisher,
      status: queryInput.status,
      verified: queryInput.verified,
    },
  };
}
