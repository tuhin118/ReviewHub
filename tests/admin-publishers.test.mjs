import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ADMIN_PUBLISHERS_DEFAULT_LIMIT,
  ADMIN_PUBLISHERS_MAX_LIMIT,
  handleListAdminPublishers,
  parseAdminPublishersQuery,
} from '../backend/lib/adminPublishers.ts';
import { ValidationError } from '../backend/lib/errors.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const readRepoFile = (relativePath) =>
  fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

function createMockCtx(queryString = '') {
  const url = new URL(`https://reviewhub.example/api/v1/admin/publishers${queryString}`);
  return {
    request: new Request(url.toString(), { method: 'GET' }),
    env: {},
    requestId: 'req-test-b2',
    params: {},
    url,
  };
}

function createInMemoryPublishersDb(users, listings = []) {
  const recordedQueries = [];

  return {
    recordedQueries,
    async queryFirst(sql, params = []) {
      recordedQueries.push({ sql, params });
      if (/SELECT\s+COUNT\(\*\)\s+AS\s+total\s+FROM\s+users/i.test(sql)) {
        const matched = applyPublishersFilter(users, listings, sql, params);
        return { total: matched.length };
      }
      return null;
    },
    async queryAll(sql, params = []) {
      recordedQueries.push({ sql, params });
      if (/FROM\s+users\s+u/i.test(sql)) {
        const matched = applyPublishersFilter(users, listings, sql, params);
        const limit = Number(params[params.length - 2]);
        const offset = Number(params[params.length - 1]);
        return matched.slice(offset, offset + limit);
      }
      if (/FROM\s+listings\s+l\s+WHERE\s+l\.author_id\s+IN/i.test(sql)) {
        const authorSet = new Set(params);
        return listings
          .filter((l) => authorSet.has(l.author_id))
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
      }
      return [];
    },
  };
}

function applyPublishersFilter(users, listings, sql, params) {
  let idx = 0;
  let result = users.filter(
    (u) => u.is_publisher === 1 || listings.some((l) => l.author_id === u.id),
  );

  if (/LIKE\s+\?\s+ESCAPE/i.test(sql)) {
    const rawPattern = String(params[idx]).toLowerCase();
    idx += 3;
    const needle = rawPattern.slice(1, -1).replace(/\\([%_\\])/g, '$1');
    result = result.filter(
      (u) =>
        u.name.toLowerCase().includes(needle) ||
        u.username.toLowerCase().includes(needle) ||
        u.email.toLowerCase().includes(needle),
    );
  }

  // Match optional verification filter appended after the base OR clause
  if (/\bAND\s+u\.is_publisher\s*=\s*1\b/i.test(sql)) {
    result = result.filter((u) => u.is_publisher === 1);
  } else if (/\bAND\s+u\.is_publisher\s*=\s*0\b/i.test(sql)) {
    result = result.filter((u) => u.is_publisher === 0);
  }

  if (/\bu\.account_status\s*=\s*\?/i.test(sql)) {
    const st = params[idx++];
    result = result.filter((u) => u.account_status === st);
  }

  return result.sort(
    (a, b) =>
      b.is_publisher - a.is_publisher ||
      b.created_at.localeCompare(a.created_at) ||
      a.id.localeCompare(b.id),
  );
}

const SAMPLE_USERS = [
  {
    id: 'u-pub-1',
    name: 'Kestrel Sec Labs',
    username: 'kestrel_sec',
    email: 'kestrel.publisher@gmail.com',
    password_hash: 'pbkdf2_sha256$100000$salt$secret_hash_1',
    role: 'user',
    is_publisher: 1,
    email_verified: 1,
    account_status: 'active',
    locked_until: null,
    created_at: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'u-pub-2',
    name: 'CoreRoute Systems',
    username: 'coreroute',
    email: 'ops@outlook.com',
    password_hash: 'pbkdf2_sha256$100000$salt$secret_hash_2',
    role: 'user',
    is_publisher: 1,
    email_verified: 1,
    account_status: 'disabled',
    locked_until: '2099-01-01T00:00:00.000Z',
    created_at: '2026-11-30T10:00:00.000Z',
  },
  {
    id: 'u-revoked-owner',
    name: 'Legacy Author',
    username: 'legacy_dev',
    email: 'legacy@yahoo.com',
    password_hash: 'pbkdf2_sha256$100000$salt$secret_hash_3',
    role: 'user',
    is_publisher: 0,
    email_verified: 1,
    account_status: 'active',
    locked_until: null,
    created_at: '2026-11-28T10:00:00.000Z',
  },
  {
    id: 'u-regular',
    name: 'Regular Reader',
    username: 'reader_only',
    email: 'reader@gmail.com',
    password_hash: 'pbkdf2_sha256$100000$salt$secret_hash_4',
    role: 'user',
    is_publisher: 0,
    email_verified: 1,
    account_status: 'active',
    locked_until: null,
    created_at: '2026-11-27T10:00:00.000Z',
  },
];

const SAMPLE_LISTINGS = [
  {
    id: 'lst-1',
    author_id: 'u-pub-1',
    slug: 'aegisgrid-vault',
    title: 'AegisGrid Vault',
    type: 'app',
    status: 'Approved',
    avg_rating: 4.9,
    review_count: 120,
    created_at: '2026-12-01T12:00:00.000Z',
  },
  {
    id: 'lst-2',
    author_id: 'u-pub-1',
    slug: 'packetguard-dns',
    title: 'PacketGuard DNS',
    type: 'app',
    status: 'Pending',
    avg_rating: 0,
    review_count: 0,
    created_at: '2026-12-02T09:00:00.000Z',
  },
  {
    id: 'lst-3',
    author_id: 'u-revoked-owner',
    slug: 'old-tool',
    title: 'Old Tool',
    type: 'website',
    status: 'Rejected',
    avg_rating: 0,
    review_count: 0,
    created_at: '2026-11-29T09:00:00.000Z',
  },
];

test('1. Permission enforcement requires module.publishers before querying database', async () => {
  const db = createInMemoryPublishersDb(SAMPLE_USERS, SAMPLE_LISTINGS);

  await assert.rejects(
    () =>
      handleListAdminPublishers(createMockCtx(), {
        db,
        requirePermission: async (_ctx, _db, permissionCode) => {
          assert.equal(permissionCode, 'module.publishers');
          throw new Error('FORBIDDEN');
        },
      }),
    /FORBIDDEN/,
  );

  assert.equal(db.recordedQueries.length, 0);

  const adminRoutes = readRepoFile('backend/routes/admin.routes.ts');
  assert.match(adminRoutes, /router\.get\(\s*'\/api\/v1\/admin\/publishers'/);
  assert.match(adminRoutes, /handleListAdminPublishers/);
});

test('2. Publisher search matches name, username, and email with SQL wildcard escaping', async () => {
  const db = createInMemoryPublishersDb(SAMPLE_USERS, SAMPLE_LISTINGS);

  const byEmail = await handleListAdminPublishers(createMockCtx('?search=outlook.com'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.equal(byEmail.items.length, 1);
  assert.equal(byEmail.items[0].username, 'coreroute');
  assert.equal(byEmail.items[0].emailMasked, 'op***@outlook.com');

  const wildcard = parseAdminPublishersQuery(new URLSearchParams('search=100%_pub\\test'));
  assert.equal(wildcard.queryInput.searchLike, '%100\\%\\_pub\\\\test%');
});

test('3. Pagination enforces defaults and calculates metadata accurately', async () => {
  const db = createInMemoryPublishersDb(SAMPLE_USERS, SAMPLE_LISTINGS);

  const defaults = parseAdminPublishersQuery(new URLSearchParams());
  assert.equal(defaults.page, 1);
  assert.equal(defaults.limit, ADMIN_PUBLISHERS_DEFAULT_LIMIT);

  const page2 = await handleListAdminPublishers(createMockCtx('?page=2&limit=1'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.equal(page2.items.length, 1);
  assert.equal(page2.items[0].id, 'u-pub-2');
  assert.deepEqual(page2.pagination, {
    page: 2,
    limit: 1,
    total: 3,
    totalPages: 3,
    hasNextPage: true,
    hasPreviousPage: true,
  });
});

test('4. Invalid query parameters throw ValidationError', () => {
  const invalidQueries = [
    'page=0',
    'page=-2',
    'page=1.5',
    'page=abc',
    'limit=0',
    `limit=${ADMIN_PUBLISHERS_MAX_LIMIT + 1}`,
    'verification=pending',
    'verification=true',
    'status=suspended',
    `search=${'x'.repeat(101)}`,
  ];

  for (const qs of invalidQueries) {
    assert.throws(
      () => parseAdminPublishersQuery(new URLSearchParams(qs)),
      ValidationError,
      `Expected ValidationError for "${qs}"`,
    );
  }
});

test('5. Publisher filtering and listing ownership aggregation use real schema fields', async () => {
  const db = createInMemoryPublishersDb(SAMPLE_USERS, SAMPLE_LISTINGS);

  const verifiedActive = await handleListAdminPublishers(
    createMockCtx('?verification=verified&status=active'),
    {
      db,
      requirePermission: async () => ({ id: 'u-admin' }),
    },
  );

  assert.equal(verifiedActive.items.length, 1);
  const kestrel = verifiedActive.items[0];
  assert.equal(kestrel.isPublisher, true);
  assert.equal(kestrel.accountStatus, 'active');
  assert.equal(kestrel.listingsCount, 2);
  assert.equal(kestrel.approvedListingsCount, 1);
  assert.equal(kestrel.pendingListingsCount, 1);
  assert.equal(kestrel.rejectedListingsCount, 0);
  assert.equal(kestrel.avgRating, 4.9);
  assert.equal(kestrel.ownedListings[0]?.title, 'PacketGuard DNS');

  const unverified = await handleListAdminPublishers(createMockCtx('?verification=unverified'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(unverified.items.length, 1);
  assert.equal(unverified.items[0].username, 'legacy_dev');
  assert.equal(unverified.items[0].rejectedListingsCount, 1);
});

test('6. Sensitive data (password_hash, token_hash, raw email) is excluded from SQL and responses', async () => {
  const adminQueriesTs = readRepoFile('backend/db/queries/admin.queries.ts');
  assert.doesNotMatch(adminQueriesTs, /\bpassword_hash\b|\btoken_hash\b|\bfailed_login_attempts\b/);

  const db = createInMemoryPublishersDb(SAMPLE_USERS, SAMPLE_LISTINGS);
  const res = await handleListAdminPublishers(createMockCtx(), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  const serialized = JSON.stringify(res);
  assert.doesNotMatch(serialized, /password_hash|secret_hash_1|secret_hash_2|secret_hash_3/);
  assert.doesNotMatch(
    serialized,
    /kestrel\.publisher@gmail\.com|ops@outlook\.com|legacy@yahoo\.com/,
  );

  for (const item of res.items) {
    assert.equal('password_hash' in item, false);
    assert.equal('email' in item, false);
    assert.equal('token_hash' in item, false);
  }
});

test('7. Empty database result returns empty array and avoids listing lookup query', async () => {
  const db = createInMemoryPublishersDb([], []);

  const res = await handleListAdminPublishers(createMockCtx(), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.deepEqual(res.items, []);
  assert.deepEqual(res.pagination, {
    page: 1,
    limit: ADMIN_PUBLISHERS_DEFAULT_LIMIT,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  });
  assert.equal(
    db.recordedQueries.some((q) => /WHERE\s+l\.author_id\s+IN\s*\(/i.test(q.sql)),
    false,
  );
});

test('8. SQL queries strictly use parameterized placeholders for search, status, pagination, and ownership', async () => {
  const db = createInMemoryPublishersDb(SAMPLE_USERS, SAMPLE_LISTINGS);
  const injectionProbe = "'; DROP TABLE users; --";

  await handleListAdminPublishers(
    createMockCtx(`?search=${encodeURIComponent(injectionProbe)}&status=disabled&page=1&limit=10`),
    {
      db,
      requirePermission: async () => ({ id: 'u-admin' }),
    },
  );

  for (const q of db.recordedQueries) {
    assert.doesNotMatch(q.sql, /DROP TABLE/i);
    assert.doesNotMatch(q.sql, /'disabled'/i);
  }

  const usersDataQuery = db.recordedQueries.find((q) =>
    /SELECT\s+u\.id\b[\s\S]*FROM\s+users\s+u/i.test(q.sql),
  );
  assert.ok(usersDataQuery, 'Expected paginated users data query');
  assert.match(usersDataQuery.sql, /LIKE \? ESCAPE/i);
  assert.match(usersDataQuery.sql, /u\.account_status = \?/i);
  assert.match(usersDataQuery.sql, /LIMIT \? OFFSET \?/i);
  assert.ok(usersDataQuery.params.includes('disabled'));
  assert.ok(usersDataQuery.params.includes(10));
  assert.ok(usersDataQuery.params.includes(0));
});

test('9. Frontend publisher_management connects to /api/v1/admin/publishers with safe disabled actions', () => {
  const workspace = readRepoFile('src/components/admin/AdminModuleWorkspace.tsx');
  assert.match(workspace, /apiRequest<AdminPublishersListData>\(\s*`\/admin\/publishers\?/);
  assert.match(workspace, /publishersState\.status === 'loading'/);
  assert.match(workspace, /publishersState\.status === 'error'/);
  assert.match(workspace, /No publishers found/);
});
