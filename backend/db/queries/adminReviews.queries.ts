import type { D1Client, SqlParam } from '../client';

export type AdminReviewsDbReader = Pick<D1Client, 'queryFirst' | 'queryAll'>;

export interface AdminReviewsQueryInput {
  searchLike: string | null;
  status: 'all' | 'Pending' | 'Approved' | 'Rejected';
  rating: number | null;
  limit: number;
  offset: number;
}

export interface DbAdminReviewListRow {
  id: string;
  listing_id: string;
  user_id: string;
  rating: number;
  title: string;
  body: string;
  screenshot_url: string | null;
  status: 'Pending' | 'Approved' | 'Rejected';
  helpful_count: number;
  created_at: string;
  updated_at: string;
  reviewer_name: string;
  reviewer_username: string;
  listing_title: string;
  listing_slug: string;
  listing_type: 'app' | 'website';
  publisher_id: string;
  publisher_name: string;
  publisher_username: string;
  publisher_is_verified: number;
}

function buildAdminReviewsWhereClause(input: AdminReviewsQueryInput): {
  whereSql: string;
  params: SqlParam[];
} {
  const conditions: string[] = [];
  const params: SqlParam[] = [];

  if (input.searchLike !== null) {
    conditions.push(
      `(LOWER(r.id) LIKE ? ESCAPE '\\' OR LOWER(r.title) LIKE ? ESCAPE '\\' OR LOWER(r.body) LIKE ? ESCAPE '\\' OR LOWER(rev_u.name) LIKE ? ESCAPE '\\' OR LOWER(rev_u.username) LIKE ? ESCAPE '\\' OR LOWER(l.title) LIKE ? ESCAPE '\\' OR LOWER(l.slug) LIKE ? ESCAPE '\\' OR LOWER(pub_u.name) LIKE ? ESCAPE '\\' OR LOWER(pub_u.username) LIKE ? ESCAPE '\\')`,
    );
    params.push(
      input.searchLike,
      input.searchLike,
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
    conditions.push('r.status = ?');
    params.push(input.status);
  }

  if (input.rating !== null) {
    conditions.push('r.rating = ?');
    params.push(input.rating);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereSql, params };
}

export async function listAdminReviewsPage(
  db: AdminReviewsDbReader,
  input: AdminReviewsQueryInput,
): Promise<{ rows: DbAdminReviewListRow[]; total: number }> {
  const { whereSql, params } = buildAdminReviewsWhereClause(input);

  const [countRow, rows] = await Promise.all([
    db.queryFirst<{ total: number }>(
      `SELECT COUNT(*) AS total
       FROM reviews r
       INNER JOIN users rev_u ON rev_u.id = r.user_id
       INNER JOIN listings l ON l.id = r.listing_id
       INNER JOIN users pub_u ON pub_u.id = l.author_id
       ${whereSql}`,
      params,
    ),
    db.queryAll<DbAdminReviewListRow>(
      `SELECT r.id,
              r.listing_id,
              r.user_id,
              r.rating,
              r.title,
              r.body,
              r.screenshot_url,
              r.status,
              r.helpful_count,
              r.created_at,
              r.updated_at,
              rev_u.name AS reviewer_name,
              rev_u.username AS reviewer_username,
              l.title AS listing_title,
              l.slug AS listing_slug,
              l.type AS listing_type,
              pub_u.id AS publisher_id,
              pub_u.name AS publisher_name,
              pub_u.username AS publisher_username,
              pub_u.is_publisher AS publisher_is_verified
       FROM reviews r
       INNER JOIN users rev_u ON rev_u.id = r.user_id
       INNER JOIN listings l ON l.id = r.listing_id
       INNER JOIN users pub_u ON pub_u.id = l.author_id
       ${whereSql}
       ORDER BY r.created_at DESC, r.id ASC
       LIMIT ? OFFSET ?`,
      [...params, input.limit, input.offset],
    ),
  ]);

  return {
    rows,
    total: countRow?.total ?? 0,
  };
}
