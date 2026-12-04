import type { D1Client, SqlParam } from '../client';

export type AdminUsersDbReader = Pick<D1Client, 'queryFirst' | 'queryAll'>;

export interface AdminPermissionRow {
  code: string;
  module_key: string;
}

export interface DbAdminUserListRow {
  id: string;
  name: string;
  username: string;
  email: string;
  role: 'user' | 'admin';
  is_publisher: number;
  email_verified: number;
  account_status: 'active' | 'disabled';
  locked_until: string | null;
  created_at: string;
}

export interface DbUserAdminRoleRow {
  user_id: string;
  role_id: string;
  slug: string;
  name: string;
}

export interface AdminUsersQueryInput {
  searchLike: string | null;
  role: 'all' | 'user' | 'admin';
  publisher: 'all' | 'true' | 'false';
  status: 'all' | 'active' | 'disabled';
  verified: 'all' | 'true' | 'false';
  limit: number;
  offset: number;
}

export interface AdminPublishersQueryInput {
  searchLike: string | null;
  verification: 'all' | 'verified' | 'unverified';
  status: 'all' | 'active' | 'disabled';
  limit: number;
  offset: number;
}

export interface DbPublisherOwnedListingRow {
  id: string;
  author_id: string;
  slug: string;
  title: string;
  type: 'app' | 'website';
  status: 'Pending' | 'Approved' | 'Rejected';
  avg_rating: number;
  review_count: number;
  created_at: string;
}

export interface AdminAppsQueryInput {
  searchLike: string | null;
  status: 'all' | 'Pending' | 'Approved' | 'Rejected';
  limit: number;
  offset: number;
}

export interface DbAdminAppListRow {
  id: string;
  slug: string;
  type: 'app';
  title: string;
  tagline: string;
  official_url: string;
  download_url: string | null;
  status: 'Pending' | 'Approved' | 'Rejected';
  avg_rating: number;
  review_count: number;
  created_at: string;
  updated_at: string;
  category_id: string;
  category_slug: string;
  category_name: string;
  category_code: string;
  author_id: string;
  author_name: string;
  author_username: string;
  author_is_publisher: number;
}

export interface AdminWebsitesQueryInput {
  searchLike: string | null;
  status: 'all' | 'Pending' | 'Approved' | 'Rejected';
  limit: number;
  offset: number;
}

export interface DbAdminWebsiteListRow {
  id: string;
  slug: string;
  type: 'website';
  title: string;
  tagline: string;
  official_url: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  avg_rating: number;
  review_count: number;
  created_at: string;
  updated_at: string;
  category_id: string;
  category_slug: string;
  category_name: string;
  category_code: string;
  author_id: string;
  author_name: string;
  author_username: string;
  author_is_publisher: number;
}

export async function getUserPermissionCodes(
  db: AdminUsersDbReader,
  userId: string,
): Promise<string[]> {
  const rows = await db.queryAll<AdminPermissionRow>(
    `SELECT DISTINCT p.code, p.module_key
     FROM user_admin_roles uar
     INNER JOIN admin_role_permissions arp ON arp.role_id = uar.role_id
     INNER JOIN admin_permissions p ON p.id = arp.permission_id
     WHERE uar.user_id = ?`,
    [userId],
  );
  return rows.map((row) => row.code);
}

export async function getPhase1FoundationCounts(db: AdminUsersDbReader): Promise<{
  users: number;
  categories: number;
  listings: number;
  reviews: number;
  openTickets: number;
  activeBans: number;
  permissionsSeeded: number;
}> {
  const [usersRow, catsRow, listingsRow, reviewsRow, ticketsRow, bansRow, permsRow] =
    await Promise.all([
      db.queryFirst<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM users'),
      db.queryFirst<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM categories'),
      db.queryFirst<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM listings'),
      db.queryFirst<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM reviews'),
      db.queryFirst<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM support_tickets WHERE status IN ('Open', 'InProgress')",
      ),
      db.queryFirst<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM user_bans WHERE revoked_at IS NULL',
      ),
      db.queryFirst<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM admin_permissions'),
    ]);

  return {
    users: usersRow?.cnt ?? 0,
    categories: catsRow?.cnt ?? 0,
    listings: listingsRow?.cnt ?? 0,
    reviews: reviewsRow?.cnt ?? 0,
    openTickets: ticketsRow?.cnt ?? 0,
    activeBans: bansRow?.cnt ?? 0,
    permissionsSeeded: permsRow?.cnt ?? 0,
  };
}

function buildAdminUsersWhereClause(input: AdminUsersQueryInput): {
  whereSql: string;
  params: SqlParam[];
} {
  const conditions: string[] = [];
  const params: SqlParam[] = [];

  if (input.searchLike !== null) {
    conditions.push(
      `(LOWER(u.name) LIKE ? ESCAPE '\\' OR LOWER(u.username) LIKE ? ESCAPE '\\' OR LOWER(u.email) LIKE ? ESCAPE '\\')`,
    );
    params.push(input.searchLike, input.searchLike, input.searchLike);
  }

  if (input.role !== 'all') {
    conditions.push('u.role = ?');
    params.push(input.role);
  }

  if (input.publisher !== 'all') {
    conditions.push('u.is_publisher = ?');
    params.push(input.publisher === 'true' ? 1 : 0);
  }

  if (input.status !== 'all') {
    conditions.push('u.account_status = ?');
    params.push(input.status);
  }

  if (input.verified !== 'all') {
    conditions.push('u.email_verified = ?');
    params.push(input.verified === 'true' ? 1 : 0);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereSql, params };
}

export async function listAdminUsersPage(
  db: AdminUsersDbReader,
  input: AdminUsersQueryInput,
): Promise<{ rows: DbAdminUserListRow[]; total: number }> {
  const { whereSql, params } = buildAdminUsersWhereClause(input);

  const [countRow, rows] = await Promise.all([
    db.queryFirst<{ total: number }>(
      `SELECT COUNT(*) AS total FROM users u ${whereSql}`,
      params,
    ),
    db.queryAll<DbAdminUserListRow>(
      `SELECT u.id,
              u.name,
              u.username,
              u.email,
              u.role,
              u.is_publisher,
              u.email_verified,
              u.account_status,
              u.locked_until,
              u.created_at
       FROM users u
       ${whereSql}
       ORDER BY u.created_at DESC, u.id ASC
       LIMIT ? OFFSET ?`,
      [...params, input.limit, input.offset],
    ),
  ]);

  return {
    rows,
    total: countRow?.total ?? 0,
  };
}

export async function listAdminRolesForUserIds(
  db: AdminUsersDbReader,
  userIds: readonly string[],
): Promise<DbUserAdminRoleRow[]> {
  if (userIds.length === 0) return [];
  const placeholders = userIds.map(() => '?').join(', ');

  return db.queryAll<DbUserAdminRoleRow>(
    `SELECT uar.user_id, ar.id AS role_id, ar.slug, ar.name
     FROM user_admin_roles uar
     INNER JOIN admin_roles ar ON ar.id = uar.role_id
     WHERE uar.user_id IN (${placeholders})
     ORDER BY ar.name ASC`,
    [...userIds],
  );
}

function buildAdminPublishersWhereClause(input: AdminPublishersQueryInput): {
  whereSql: string;
  params: SqlParam[];
} {
  const conditions: string[] = [
    '(u.is_publisher = 1 OR EXISTS (SELECT 1 FROM listings l WHERE l.author_id = u.id))',
  ];
  const params: SqlParam[] = [];

  if (input.searchLike !== null) {
    conditions.push(
      `(LOWER(u.name) LIKE ? ESCAPE '\\' OR LOWER(u.username) LIKE ? ESCAPE '\\' OR LOWER(u.email) LIKE ? ESCAPE '\\')`,
    );
    params.push(input.searchLike, input.searchLike, input.searchLike);
  }

  if (input.verification === 'verified') {
    conditions.push('u.is_publisher = 1');
  } else if (input.verification === 'unverified') {
    conditions.push('u.is_publisher = 0');
  }

  if (input.status !== 'all') {
    conditions.push('u.account_status = ?');
    params.push(input.status);
  }

  return {
    whereSql: `WHERE ${conditions.join(' AND ')}`,
    params,
  };
}

export async function listAdminPublishersPage(
  db: AdminUsersDbReader,
  input: AdminPublishersQueryInput,
): Promise<{ rows: DbAdminUserListRow[]; total: number }> {
  const { whereSql, params } = buildAdminPublishersWhereClause(input);

  const [countRow, rows] = await Promise.all([
    db.queryFirst<{ total: number }>(
      `SELECT COUNT(*) AS total FROM users u ${whereSql}`,
      params,
    ),
    db.queryAll<DbAdminUserListRow>(
      `SELECT u.id,
              u.name,
              u.username,
              u.email,
              u.role,
              u.is_publisher,
              u.email_verified,
              u.account_status,
              u.locked_until,
              u.created_at
       FROM users u
       ${whereSql}
       ORDER BY u.is_publisher DESC, u.created_at DESC, u.id ASC
       LIMIT ? OFFSET ?`,
      [...params, input.limit, input.offset],
    ),
  ]);

  return {
    rows,
    total: countRow?.total ?? 0,
  };
}

export async function listOwnedListingsByAuthorIds(
  db: AdminUsersDbReader,
  authorIds: readonly string[],
): Promise<DbPublisherOwnedListingRow[]> {
  if (authorIds.length === 0) return [];
  const placeholders = authorIds.map(() => '?').join(', ');

  return db.queryAll<DbPublisherOwnedListingRow>(
    `SELECT l.id,
            l.author_id,
            l.slug,
            l.title,
            l.type,
            l.status,
            l.avg_rating,
            l.review_count,
            l.created_at
     FROM listings l
     WHERE l.author_id IN (${placeholders})
     ORDER BY l.created_at DESC, l.id ASC`,
    [...authorIds],
  );
}

function buildAdminAppsWhereClause(input: AdminAppsQueryInput): {
  whereSql: string;
  params: SqlParam[];
} {
  const conditions: string[] = ["l.type = 'app'"];
  const params: SqlParam[] = [];

  if (input.searchLike !== null) {
    conditions.push(
      `(LOWER(l.title) LIKE ? ESCAPE '\\' OR LOWER(l.slug) LIKE ? ESCAPE '\\' OR LOWER(l.tagline) LIKE ? ESCAPE '\\' OR LOWER(c.name) LIKE ? ESCAPE '\\' OR LOWER(u.name) LIKE ? ESCAPE '\\' OR LOWER(u.username) LIKE ? ESCAPE '\\')`,
    );
    params.push(
      input.searchLike,
      input.searchLike,
      input.searchLike,
      input.searchLike,
      input.searchLike,
      input.searchLike,
    );
  }

  if (input.status !== 'all') {
    conditions.push('l.status = ?');
    params.push(input.status);
  }

  return {
    whereSql: `WHERE ${conditions.join(' AND ')}`,
    params,
  };
}

export async function listAdminAppsPage(
  db: AdminUsersDbReader,
  input: AdminAppsQueryInput,
): Promise<{ rows: DbAdminAppListRow[]; total: number }> {
  const { whereSql, params } = buildAdminAppsWhereClause(input);

  const [countRow, rows] = await Promise.all([
    db.queryFirst<{ total: number }>(
      `SELECT COUNT(*) AS total
       FROM listings l
       INNER JOIN categories c ON c.id = l.category_id
       INNER JOIN users u ON u.id = l.author_id
       ${whereSql}`,
      params,
    ),
    db.queryAll<DbAdminAppListRow>(
      `SELECT l.id,
              l.slug,
              l.type,
              l.title,
              l.tagline,
              l.official_url,
              l.download_url,
              l.status,
              l.avg_rating,
              l.review_count,
              l.created_at,
              l.updated_at,
              c.id AS category_id,
              c.slug AS category_slug,
              c.name AS category_name,
              c.code AS category_code,
              u.id AS author_id,
              u.name AS author_name,
              u.username AS author_username,
              u.is_publisher AS author_is_publisher
       FROM listings l
       INNER JOIN categories c ON c.id = l.category_id
       INNER JOIN users u ON u.id = l.author_id
       ${whereSql}
       ORDER BY l.created_at DESC, l.id ASC
       LIMIT ? OFFSET ?`,
      [...params, input.limit, input.offset],
    ),
  ]);

  return {
    rows,
    total: countRow?.total ?? 0,
  };
}

function buildAdminWebsitesWhereClause(input: AdminWebsitesQueryInput): {
  whereSql: string;
  params: SqlParam[];
} {
  const conditions: string[] = ["l.type = 'website'"];
  const params: SqlParam[] = [];

  if (input.searchLike !== null) {
    conditions.push(
      `(LOWER(l.title) LIKE ? ESCAPE '\\' OR LOWER(l.slug) LIKE ? ESCAPE '\\' OR LOWER(l.tagline) LIKE ? ESCAPE '\\' OR LOWER(l.official_url) LIKE ? ESCAPE '\\' OR LOWER(c.name) LIKE ? ESCAPE '\\' OR LOWER(u.name) LIKE ? ESCAPE '\\' OR LOWER(u.username) LIKE ? ESCAPE '\\')`,
    );
    params.push(
      input.searchLike,
      input.searchLike,
      input.searchLike,
      input.searchLike,
      input.searchLike,
      input.searchLike,
      input.searchLike,
    );
  }

  if (input.status !== 'all') {
    conditions.push('l.status = ?');
    params.push(input.status);
  }

  return {
    whereSql: `WHERE ${conditions.join(' AND ')}`,
    params,
  };
}

export async function listAdminWebsitesPage(
  db: AdminUsersDbReader,
  input: AdminWebsitesQueryInput,
): Promise<{ rows: DbAdminWebsiteListRow[]; total: number }> {
  const { whereSql, params } = buildAdminWebsitesWhereClause(input);

  const [countRow, rows] = await Promise.all([
    db.queryFirst<{ total: number }>(
      `SELECT COUNT(*) AS total
       FROM listings l
       INNER JOIN categories c ON c.id = l.category_id
       INNER JOIN users u ON u.id = l.author_id
       ${whereSql}`,
      params,
    ),
    db.queryAll<DbAdminWebsiteListRow>(
      `SELECT l.id,
              l.slug,
              l.type,
              l.title,
              l.tagline,
              l.official_url,
              l.status,
              l.avg_rating,
              l.review_count,
              l.created_at,
              l.updated_at,
              c.id AS category_id,
              c.slug AS category_slug,
              c.name AS category_name,
              c.code AS category_code,
              u.id AS author_id,
              u.name AS author_name,
              u.username AS author_username,
              u.is_publisher AS author_is_publisher
       FROM listings l
       INNER JOIN categories c ON c.id = l.category_id
       INNER JOIN users u ON u.id = l.author_id
       ${whereSql}
       ORDER BY l.created_at DESC, l.id ASC
       LIMIT ? OFFSET ?`,
      [...params, input.limit, input.offset],
    ),
  ]);

  return {
    rows,
    total: countRow?.total ?? 0,
  };
}
