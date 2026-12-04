import type { D1Client, SqlParam } from '../client';

export type AdminRatingsDbReader = Pick<D1Client, 'queryFirst' | 'queryAll'>;

export interface AdminRatingsQueryInput {
  searchLike: string | null;
  status: 'all' | 'Pending' | 'Approved' | 'Rejected';
  rating: number | null;
  limit: number;
  offset: number;
}

export interface DbAdminRatingListRow {
  id: string;
  listing_id: string;
  user_id: string;
  rating: number;
  title: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  helpful_count: number;
  created_at: string;
  updated_at: string;
  reviewer_name: string;
  reviewer_username: string;
  listing_title: string;
  listing_slug: string;
  listing_type: 'app' | 'website';
  listing_avg_rating: number;
  listing_review_count: number;
  publisher_id: string;
  publisher_name: string;
  publisher_username: string;
  publisher_is_verified: number;
}

export interface DbAdminRatingsSummaryRow {
  total_ratings: number;
  approved_count: number | null;
  pending_count: number | null;
  rejected_count: number | null;
  approved_avg_rating: number | null;
}

export interface DbAdminRatingStarBucketRow {
  rating: number;
  total_count: number;
  approved_count: number | null;
}

function buildAdminRatingsWhereClause(input: AdminRatingsQueryInput): {
  whereSql: string;
  params: SqlParam[];
} {
  const conditions: string[] = [];
  const params: SqlParam[] = [];

  if (input.searchLike !== null) {
    conditions.push(
      `(LOWER(r.id) LIKE ? ESCAPE '\\' OR LOWER(r.title) LIKE ? ESCAPE '\\' OR LOWER(rev_u.name) LIKE ? ESCAPE '\\' OR LOWER(rev_u.username) LIKE ? ESCAPE '\\' OR LOWER(l.title) LIKE ? ESCAPE '\\' OR LOWER(l.slug) LIKE ? ESCAPE '\\' OR LOWER(pub_u.name) LIKE ? ESCAPE '\\' OR LOWER(pub_u.username) LIKE ? ESCAPE '\\')`,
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

export async function getAdminRatingsOverview(db: AdminRatingsDbReader): Promise<{
  summary: DbAdminRatingsSummaryRow | null;
  buckets: DbAdminRatingStarBucketRow[];
}> {
  const [summary, buckets] = await Promise.all([
    db.queryFirst<DbAdminRatingsSummaryRow>(
      `SELECT COUNT(*) AS total_ratings,
              SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END) AS approved_count,
              SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pending_count,
              SUM(CASE WHEN status = 'Rejected' THEN 1 ELSE 0 END) AS rejected_count,
              AVG(CASE WHEN status = 'Approved' THEN CAST(rating AS REAL) ELSE NULL END) AS approved_avg_rating
       FROM reviews`,
    ),
    db.queryAll<DbAdminRatingStarBucketRow>(
      `SELECT rating,
              COUNT(*) AS total_count,
              SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END) AS approved_count
       FROM reviews
       GROUP BY rating
       ORDER BY rating DESC`,
    ),
  ]);

  return { summary, buckets };
}

export async function listAdminRatingsPage(
  db: AdminRatingsDbReader,
  input: AdminRatingsQueryInput,
): Promise<{ rows: DbAdminRatingListRow[]; total: number }> {
  const { whereSql, params } = buildAdminRatingsWhereClause(input);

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
    db.queryAll<DbAdminRatingListRow>(
      `SELECT r.id,
              r.listing_id,
              r.user_id,
              r.rating,
              r.title,
              r.status,
              r.helpful_count,
              r.created_at,
              r.updated_at,
              rev_u.name AS reviewer_name,
              rev_u.username AS reviewer_username,
              l.title AS listing_title,
              l.slug AS listing_slug,
              l.type AS listing_type,
              l.avg_rating AS listing_avg_rating,
              l.review_count AS listing_review_count,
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
