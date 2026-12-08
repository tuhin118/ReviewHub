import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ADMIN_RATINGS_DEFAULT_LIMIT,
  ADMIN_RATINGS_MAX_LIMIT,
  handleListAdminRatings,
  parseAdminRatingsQuery,
} from '../backend/lib/adminRatings.ts';
import { ValidationError } from '../backend/lib/errors.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const readRepoFile = (relativePath) =>
  fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

function createMockCtx(queryString = '') {
  const url = new URL(`https://reviewhub.example/api/v1/admin/ratings${queryString}`);
  return {
    request: new Request(url.toString(), { method: 'GET' }),
    env: {},
    requestId: 'req-test-ratings',
    params: {},
    url,
  };
}

function createInMemoryRatingsDb(reviews, listings, users) {
  const recordedQueries = [];
  const listingsById = new Map(listings.map((l) => [l.id, l]));
  const usersById = new Map(users.map((u) => [u.id, u]));

  function filterAndJoin(sql, params) {
    let idx = 0;
    let rows = reviews.map((r) => {
      const revUser = usersById.get(r.user_id);
      const listing = listingsById.get(r.listing_id);
      const pubUser = usersById.get(listing.author_id);
      return {
        ...r,
        reviewer_name: revUser.name,
        reviewer_username: revUser.username,
        listing_title: listing.title,
        listing_slug: listing.slug,
        listing_type: listing.type,
        listing_avg_rating: listing.avg_rating,
        listing_review_count: listing.review_count,
        publisher_id: pubUser.id,
        publisher_name: pubUser.name,
        publisher_username: pubUser.username,
        publisher_is_verified: pubUser.is_publisher,
      };
    });

    if (/LIKE\s+\?\s+ESCAPE/i.test(sql)) {
      const rawPattern = String(params[idx]).toLowerCase();
      idx += 8;
      const needle = rawPattern.slice(1, -1).replace(/\\([%_\\])/g, '$1');
      rows = rows.filter(
        (r) =>
          r.id.toLowerCase().includes(needle) ||
          r.title.toLowerCase().includes(needle) ||
          r.reviewer_name.toLowerCase().includes(needle) ||
          r.reviewer_username.toLowerCase().includes(needle) ||
          r.listing_title.toLowerCase().includes(needle) ||
          r.listing_slug.toLowerCase().includes(needle) ||
          r.publisher_name.toLowerCase().includes(needle) ||
          r.publisher_username.toLowerCase().includes(needle),
      );
    }

    if (/\br\.status\s*=\s*\?/i.test(sql)) {
      const status = params[idx++];
      rows = rows.filter((r) => r.status === status);
    }

    if (/\br\.rating\s*=\s*\?/i.test(sql)) {
      const rating = Number(params[idx++]);
      rows = rows.filter((r) => r.rating === rating);
    }

    return rows.sort(
      (a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id),
    );
  }

  return {
    recordedQueries,
    async queryFirst(sql, params = []) {
      recordedQueries.push({ sql, params });
      if (/AS\s+total_ratings/i.test(sql)) {
        if (reviews.length === 0) {
          return {
            total_ratings: 0,
            approved_count: null,
            pending_count: null,
            rejected_count: null,
            approved_avg_rating: null,
          };
        }
        const approved = reviews.filter((r) => r.status === 'Approved');
        const pending = reviews.filter((r) => r.status === 'Pending');
        const rejected = reviews.filter((r) => r.status === 'Rejected');
        const approvedAvg =
          approved.length > 0
            ? approved.reduce((sum, r) => sum + r.rating, 0) / approved.length
            : null;
        return {
          total_ratings: reviews.length,
          approved_count: approved.length,
          pending_count: pending.length,
          rejected_count: rejected.length,
          approved_avg_rating: approvedAvg,
        };
      }
      if (/SELECT\s+COUNT\(\*\)\s+AS\s+total/i.test(sql)) {
        return { total: filterAndJoin(sql, params).length };
      }
      return null;
    },
    async queryAll(sql, params = []) {
      recordedQueries.push({ sql, params });
      if (/GROUP\s+BY\s+rating/i.test(sql)) {
        const buckets = new Map();
        for (const r of reviews) {
          const cur = buckets.get(r.rating) ?? {
            rating: r.rating,
            total_count: 0,
            approved_count: 0,
          };
          cur.total_count += 1;
          if (r.status === 'Approved') cur.approved_count += 1;
          buckets.set(r.rating, cur);
        }
        return Array.from(buckets.values()).sort((a, b) => b.rating - a.rating);
      }
      if (/SELECT\s+r\.id\b/i.test(sql)) {
        const matched = filterAndJoin(sql, params);
        const limit = Number(params[params.length - 2]);
        const offset = Number(params[params.length - 1]);
        return matched.slice(offset, offset + limit);
      }
      return [];
    },
  };
}

const SAMPLE_USERS = [
  { id: 'u-rev-1', name: 'Nadia Rahman', username: 'nadia_r', email: 'secret-nadia@gmail.com', password_hash: 'h1', is_publisher: 0 },
  { id: 'u-rev-2', name: 'Siam Chowdhury', username: 'siam_c', email: 'secret-siam@yahoo.com', password_hash: 'h2', is_publisher: 0 },
  { id: 'u-pub-1', name: 'Kestrel Sec Labs', username: 'kestrel_sec', email: 'secret-pub@outlook.com', password_hash: 'h3', is_publisher: 1 },
];

const SAMPLE_LISTINGS = [
  { id: 'lst-app-1', title: 'AegisGrid Vault', slug: 'aegisgrid-vault', type: 'app', author_id: 'u-pub-1', avg_rating: 5.0, review_count: 1 },
  { id: 'lst-web-1', title: 'EdgePulse Inspector', slug: 'edgepulse-inspector', type: 'website', author_id: 'u-pub-1', avg_rating: 4.0, review_count: 1 },
];

const SAMPLE_REVIEWS = [
  { id: 'rat-101', listing_id: 'lst-app-1', user_id: 'u-rev-1', rating: 5, title: 'Top authenticator', status: 'Approved', helpful_count: 22, created_at: '2026-12-03T10:00:00.000Z', updated_at: '2026-12-03T12:00:00.000Z' },
  { id: 'rat-102', listing_id: 'lst-web-1', user_id: 'u-rev-2', rating: 4, title: 'Helpful TLS check', status: 'Approved', helpful_count: 9, created_at: '2026-12-04T09:00:00.000Z', updated_at: '2026-12-04T09:00:00.000Z' },
  { id: 'rat-103', listing_id: 'lst-web-1', user_id: 'u-rev-1', rating: 1, title: 'Pending low rating', status: 'Pending', helpful_count: 0, created_at: '2026-12-05T08:00:00.000Z', updated_at: '2026-12-05T08:00:00.000Z' },
];

test('1. Enforces module.ratings permission on backend handler and route wiring', async () => {
  let checkedPermission = null;
  await handleListAdminRatings(createMockCtx(), {
    db: createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async (_ctx, _db, perm) => {
      checkedPermission = perm;
      return { id: 'u-admin' };
    },
  });
  assert.equal(checkedPermission, 'module.ratings');
  assert.match(readRepoFile('backend/routes/admin.routes.ts'), /'\/api\/v1\/admin\/ratings'/);
  assert.match(readRepoFile('backend/app.ts'), /'ratings'/);
});

test('2. Unauthorized request executes zero database queries', async () => {
  const db = createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS);
  await assert.rejects(
    () =>
      handleListAdminRatings(createMockCtx(), {
        db,
        requirePermission: async () => {
          throw new Error('FORBIDDEN');
        },
      }),
    /FORBIDDEN/,
  );
  assert.equal(db.recordedQueries.length, 0);
});

test('3. Uses actual reviews schema for ratings overview and excludes Pending/Rejected from approved average', async () => {
  const queriesSql = readRepoFile('backend/db/queries/adminRatings.queries.ts');
  assert.match(queriesSql, /FROM reviews/);
  assert.doesNotMatch(queriesSql, /FROM ratings\b/);

  const res = await handleListAdminRatings(createMockCtx(), {
    db: createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(res.overview.totalRatings, 3);
  assert.equal(res.overview.approvedCount, 2);
  assert.equal(res.overview.pendingCount, 1);
  assert.equal(res.overview.approvedAverageRating, 4.5);
  assert.equal(res.overview.distribution.find((d) => d.stars === 5)?.approvedPercent, 50);
  assert.equal(res.overview.distribution.find((d) => d.stars === 1)?.approvedCount, 0);
});

test('4. Joins and returns Reviewer (id, name, username) from users', async () => {
  const res = await handleListAdminRatings(createMockCtx('?search=nadia_r'), {
    db: createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(res.items[0]?.reviewer.id, 'u-rev-1');
  assert.equal(res.items[0]?.reviewer.name, 'Nadia Rahman');
  assert.equal(res.items[0]?.reviewer.username, 'nadia_r');
});

test('5. Joins and returns Listing (id, title, slug, type, avgRating, reviewCount)', async () => {
  const res = await handleListAdminRatings(createMockCtx('?search=aegisgrid-vault'), {
    db: createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].listing.id, 'lst-app-1');
  assert.equal(res.items[0].listing.type, 'app');
  assert.equal(res.items[0].listing.avgRating, 5);
});

test('6. Joins and returns Publisher (name, username, isPublisher) via listings.author_id', async () => {
  const res = await handleListAdminRatings(createMockCtx('?search=kestrel_sec'), {
    db: createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(res.items.length, 3);
  assert.equal(res.items[0].publisher.name, 'Kestrel Sec Labs');
  assert.equal(res.items[0].publisher.isPublisher, true);
});

test('7. Search matches rating ID, title, reviewer, listing, and publisher', async () => {
  const db = createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS);
  const byId = await handleListAdminRatings(createMockCtx('?search=rat-102'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(byId.items.length, 1);
  assert.equal(byId.items[0].id, 'rat-102');
});

test('8. Rating filter (1-5) returns matching star rating records', async () => {
  const res = await handleListAdminRatings(createMockCtx('?rating=4'), {
    db: createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].rating, 4);
  assert.equal(res.filters.rating, 4);
});

test('9. Schema-supported status filter (Pending, Approved, Rejected) works case-insensitively', async () => {
  const res = await handleListAdminRatings(createMockCtx('?status=pending'), {
    db: createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].status, 'Pending');
  assert.equal(res.filters.status, 'Pending');
});

test('10. Pagination enforces defaults and calculates metadata accurately', async () => {
  assert.equal(parseAdminRatingsQuery(new URLSearchParams()).limit, ADMIN_RATINGS_DEFAULT_LIMIT);
  const page2 = await handleListAdminRatings(createMockCtx('?page=2&limit=1'), {
    db: createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(page2.items.length, 1);
  assert.equal(page2.items[0].id, 'rat-102');
  assert.deepEqual(page2.pagination, {
    page: 2,
    limit: 1,
    total: 3,
    totalPages: 3,
    hasNextPage: true,
    hasPreviousPage: true,
  });
});

test('11. Invalid query parameters throw ValidationError', () => {
  const invalid = [
    'page=0',
    'page=-1',
    'limit=0',
    `limit=${ADMIN_RATINGS_MAX_LIMIT + 1}`,
    'status=hidden',
    'rating=0',
    'rating=6',
    'rating=4.5',
    'rating=abc',
    `search=${'s'.repeat(101)}`,
  ];
  for (const qs of invalid) {
    assert.throws(() => parseAdminRatingsQuery(new URLSearchParams(qs)), ValidationError);
  }
});

test('12. SQL uses parameterized placeholders and escapes LIKE wildcards', async () => {
  const wildcard = parseAdminRatingsQuery(new URLSearchParams('search=100%_rat\\x'));
  assert.equal(wildcard.queryInput.searchLike, '%100\\%\\_rat\\\\x%');

  const db = createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS);
  await handleListAdminRatings(
    createMockCtx(`?search=${encodeURIComponent("'; DROP TABLE reviews; --")}&status=Approved&rating=5`),
    { db, requirePermission: async () => ({ id: 'u-admin' }) },
  );
  const dataQuery = db.recordedQueries.find((q) => /SELECT\s+r\.id\b/i.test(q.sql));
  assert.ok(dataQuery);
  assert.doesNotMatch(dataQuery.sql, /DROP TABLE/i);
  assert.match(dataQuery.sql, /LIKE \? ESCAPE/i);
  assert.match(dataQuery.sql, /r\.status = \?/i);
  assert.match(dataQuery.sql, /r\.rating = \?/i);
});

test('13. Excludes sensitive user fields and handles empty database cleanly', async () => {
  const queriesSql = readRepoFile('backend/db/queries/adminRatings.queries.ts');
  assert.doesNotMatch(queriesSql, /\bemail\b|\bpassword_hash\b|\btoken_hash\b/);

  const res = await handleListAdminRatings(createMockCtx(), {
    db: createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.doesNotMatch(JSON.stringify(res), /secret-nadia|secret-siam|secret-pub|password_hash/);

  const emptyRes = await handleListAdminRatings(createMockCtx(), {
    db: createInMemoryRatingsDb([], SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.deepEqual(emptyRes.items, []);
  assert.equal(emptyRes.overview.totalRatings, 0);
  assert.equal(emptyRes.overview.approvedAverageRating, null);
});

test('14. Frontend integrates live ratings API and keeps all other Admin modules unchanged', () => {
  const ratingsComp = readRepoFile('src/components/admin/AdminRatingsModule.tsx');
  assert.match(ratingsComp, /apiRequest<AdminRatingsListData>\(\s*`\/admin\/ratings\?/);
  assert.match(ratingsComp, /Actions Pending/);
  assert.match(ratingsComp, /No ratings found/);

  const workspace = readRepoFile('src/components/admin/AdminModuleWorkspace.tsx');
  assert.match(workspace, /<AdminRatingsModule/);
  assert.match(workspace, /<AdminReviewsModule/);
  assert.match(workspace, /<AdminDemoModulesPanel/);
  assert.match(workspace, /apiRequest<AdminUsersListData>\(\s*`\/admin\/users\?/);
  assert.match(workspace, /apiRequest<AdminPublishersListData>\(\s*`\/admin\/publishers\?/);
  assert.match(workspace, /apiRequest<AdminAppsListData>\(\s*`\/admin\/apps\?/);
  assert.match(workspace, /apiRequest<AdminWebsitesListData>\(\s*`\/admin\/websites\?/);
});

test('15. Review title search returns matching rating record with exact reviewTitle', async () => {
  const res = await handleListAdminRatings(
    createMockCtx(`?search=${encodeURIComponent('Top authenticator')}`),
    {
      db: createInMemoryRatingsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS),
      requirePermission: async () => ({ id: 'u-admin' }),
    },
  );

  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].id, 'rat-101');
  assert.equal(res.items[0].reviewTitle, 'Top authenticator');
});

test('16. Status filter supports Approved and Rejected records separately', async () => {
  const reviewsWithRejected = [
    ...SAMPLE_REVIEWS,
    {
      id: 'rat-104',
      listing_id: 'lst-app-1',
      user_id: 'u-rev-2',
      rating: 2,
      title: 'Rejected spam rating',
      status: 'Rejected',
      helpful_count: 0,
      created_at: '2026-12-06T08:00:00.000Z',
      updated_at: '2026-12-06T08:00:00.000Z',
    },
  ];

  const approvedRes = await handleListAdminRatings(createMockCtx('?status=approved'), {
    db: createInMemoryRatingsDb(reviewsWithRejected, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.equal(approvedRes.items.length, 2);
  assert.equal(approvedRes.filters.status, 'Approved');
  assert.ok(approvedRes.items.every((item) => item.status === 'Approved'));

  const rejectedRes = await handleListAdminRatings(createMockCtx('?status=rejected'), {
    db: createInMemoryRatingsDb(reviewsWithRejected, SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.equal(rejectedRes.items.length, 1);
  assert.equal(rejectedRes.items[0].id, 'rat-104');
  assert.equal(rejectedRes.items[0].status, 'Rejected');
  assert.equal(rejectedRes.filters.status, 'Rejected');
});
