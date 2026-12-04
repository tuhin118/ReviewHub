import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ADMIN_REVIEWS_DEFAULT_LIMIT,
  ADMIN_REVIEWS_MAX_LIMIT,
  handleListAdminReviews,
  parseAdminReviewsQuery,
} from '../backend/lib/adminReviews.ts';
import { ValidationError } from '../backend/lib/errors.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const readRepoFile = (relativePath) =>
  fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

function createMockCtx(queryString = '') {
  const url = new URL(`https://reviewhub.example/api/v1/admin/reviews${queryString}`);
  return {
    request: new Request(url.toString(), { method: 'GET' }),
    env: {},
    requestId: 'req-test-reviews',
    params: {},
    url,
  };
}

function createInMemoryReviewsDb(reviews, listings, users) {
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
        publisher_id: pubUser.id,
        publisher_name: pubUser.name,
        publisher_username: pubUser.username,
        publisher_is_verified: pubUser.is_publisher,
      };
    });

    if (/LIKE\s+\?\s+ESCAPE/i.test(sql)) {
      const rawPattern = String(params[idx]).toLowerCase();
      idx += 9;
      const needle = rawPattern.slice(1, -1).replace(/\\([%_\\])/g, '$1');
      rows = rows.filter(
        (r) =>
          r.id.toLowerCase().includes(needle) ||
          r.title.toLowerCase().includes(needle) ||
          r.body.toLowerCase().includes(needle) ||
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
      if (/SELECT\s+COUNT\(\*\)\s+AS\s+total/i.test(sql)) {
        return { total: filterAndJoin(sql, params).length };
      }
      return null;
    },
    async queryAll(sql, params = []) {
      recordedQueries.push({ sql, params });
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
  { id: 'u-rev-1', name: 'Nadia Rahman', username: 'nadia_r', email: 'secret-nadia@gmail.com', password_hash: 'hash_1', is_publisher: 0 },
  { id: 'u-rev-2', name: 'Siam Chowdhury', username: 'siam_c', email: 'secret-siam@yahoo.com', password_hash: 'hash_2', is_publisher: 0 },
  { id: 'u-pub-1', name: 'Kestrel Sec Labs', username: 'kestrel_sec', email: 'secret-pub@outlook.com', password_hash: 'hash_3', is_publisher: 1 },
];

const SAMPLE_LISTINGS = [
  { id: 'lst-app-1', title: 'AegisGrid Vault', slug: 'aegisgrid-vault', type: 'app', author_id: 'u-pub-1' },
  { id: 'lst-web-1', title: 'EdgePulse Inspector', slug: 'edgepulse-inspector', type: 'website', author_id: 'u-pub-1' },
];

const SAMPLE_REVIEWS = [
  {
    id: 'rev-101',
    listing_id: 'lst-app-1',
    user_id: 'u-rev-1',
    rating: 5,
    title: 'Reliable encrypted vault',
    body: 'Fast cold start and zero background trackers.',
    screenshot_url: null,
    status: 'Approved',
    helpful_count: 18,
    created_at: '2026-12-03T10:00:00.000Z',
    updated_at: '2026-12-03T12:00:00.000Z',
  },
  {
    id: 'rev-102',
    listing_id: 'lst-web-1',
    user_id: 'u-rev-2',
    rating: 2,
    title: 'Slow TLS scan on mobile',
    body: 'Needs better timeout feedback.',
    screenshot_url: null,
    status: 'Pending',
    helpful_count: 1,
    created_at: '2026-12-04T09:00:00.000Z',
    updated_at: '2026-12-04T09:00:00.000Z',
  },
];

test('1 & 2. Enforces module.reviews permission before querying database', async () => {
  const db = createInMemoryReviewsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS);
  await assert.rejects(
    () =>
      handleListAdminReviews(createMockCtx(), {
        db,
        requirePermission: async (_ctx, _db, perm) => {
          assert.equal(perm, 'module.reviews');
          throw new Error('FORBIDDEN');
        },
      }),
    /FORBIDDEN/,
  );
  assert.equal(db.recordedQueries.length, 0);

  assert.match(readRepoFile('backend/routes/admin.routes.ts'), /'\/api\/v1\/admin\/reviews'/);
  assert.match(readRepoFile('backend/app.ts'), /'reviews'/);
});

test('3, 4 & 5. Returns real review schema with reviewer, listing, publisher JOINs and search', async () => {
  const db = createInMemoryReviewsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS);

  const byId = await handleListAdminReviews(createMockCtx('?search=rev-101'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(byId.items.length, 1);
  assert.equal(byId.items[0].reviewer.username, 'nadia_r');
  assert.equal(byId.items[0].listing.slug, 'aegisgrid-vault');
  assert.equal(byId.items[0].publisher.username, 'kestrel_sec');
  assert.equal(byId.items[0].helpfulCount, 18);

  const byPublisher = await handleListAdminReviews(createMockCtx('?search=kestrel_sec'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(byPublisher.items.length, 2);
});

test('6, 7 & 8. Supports status, rating (1-5) filters and pagination metadata', async () => {
  const db = createInMemoryReviewsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS);

  const filtered = await handleListAdminReviews(createMockCtx('?status=pending&rating=2'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(filtered.items.length, 1);
  assert.equal(filtered.items[0].id, 'rev-102');
  assert.equal(filtered.filters.status, 'Pending');
  assert.equal(filtered.filters.rating, 2);

  const page2 = await handleListAdminReviews(createMockCtx('?page=2&limit=1'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(page2.items[0].id, 'rev-101');
  assert.deepEqual(page2.pagination, {
    page: 2,
    limit: 1,
    total: 2,
    totalPages: 2,
    hasNextPage: false,
    hasPreviousPage: true,
  });

  const defaults = parseAdminReviewsQuery(new URLSearchParams());
  assert.equal(defaults.limit, ADMIN_REVIEWS_DEFAULT_LIMIT);
});

test('9. Rejects invalid query parameters with ValidationError', () => {
  const invalid = [
    'page=0',
    'page=-1',
    'limit=0',
    `limit=${ADMIN_REVIEWS_MAX_LIMIT + 1}`,
    'status=hidden',
    'status=pending_revision',
    'rating=0',
    'rating=6',
    'rating=4.5',
    'rating=abc',
    `search=${'r'.repeat(101)}`,
  ];
  for (const qs of invalid) {
    assert.throws(() => parseAdminReviewsQuery(new URLSearchParams(qs)), ValidationError);
  }
});

test('10, 11 & 12. Excludes sensitive data, escapes wildcards, parameterizes SQL, and handles empty DB', async () => {
  const queriesFile = readRepoFile('backend/db/queries/adminReviews.queries.ts');
  assert.doesNotMatch(queriesFile, /\bemail\b|\bpassword_hash\b|\btoken_hash\b/);

  const wildcard = parseAdminReviewsQuery(new URLSearchParams('search=100%_rev\\test'));
  assert.equal(wildcard.queryInput.searchLike, '%100\\%\\_rev\\\\test%');

  const db = createInMemoryReviewsDb(SAMPLE_REVIEWS, SAMPLE_LISTINGS, SAMPLE_USERS);
  const res = await handleListAdminReviews(
    createMockCtx(`?search=${encodeURIComponent("'; DROP TABLE reviews; --")}&status=Approved`),
    { db, requirePermission: async () => ({ id: 'u-admin' }) },
  );
  assert.equal(res.items.length, 0);
  const dataQuery = db.recordedQueries.find((q) => /SELECT\s+r\.id\b/i.test(q.sql));
  assert.ok(dataQuery);
  assert.doesNotMatch(dataQuery.sql, /DROP TABLE/i);
  assert.match(dataQuery.sql, /LIKE \? ESCAPE/i);
  assert.match(dataQuery.sql, /r\.status = \?/i);

  const emptyRes = await handleListAdminReviews(createMockCtx(), {
    db: createInMemoryReviewsDb([], SAMPLE_LISTINGS, SAMPLE_USERS),
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.deepEqual(emptyRes.items, []);
  assert.equal(emptyRes.pagination.total, 0);
});

test('13 & 14. Frontend integrates live reviews API and keeps other modules unchanged', () => {
  const reviewsComp = readRepoFile('src/components/admin/AdminReviewsModule.tsx');
  assert.match(reviewsComp, /apiRequest<AdminReviewsListData>\(\s*`\/admin\/reviews\?/);
  assert.match(reviewsComp, /Actions Pending/);
  assert.match(reviewsComp, /No reviews found/);

  const workspace = readRepoFile('src/components/admin/AdminModuleWorkspace.tsx');
  assert.match(workspace, /<AdminReviewsModule/);
  assert.match(workspace, /apiRequest<AdminUsersListData>\(\s*`\/admin\/users\?/);
  assert.match(workspace, /apiRequest<AdminPublishersListData>\(\s*`\/admin\/publishers\?/);
  assert.match(workspace, /apiRequest<AdminAppsListData>\(\s*`\/admin\/apps\?/);
  assert.match(workspace, /apiRequest<AdminWebsitesListData>\(\s*`\/admin\/websites\?/);
});
