import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ADMIN_APPS_DEFAULT_LIMIT,
  ADMIN_APPS_MAX_LIMIT,
  handleListAdminApps,
  parseAdminAppsQuery,
} from '../backend/lib/adminApps.ts';
import { ValidationError } from '../backend/lib/errors.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const readRepoFile = (relativePath) =>
  fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

function createMockCtx(queryString = '') {
  const url = new URL(`https://reviewhub.example/api/v1/admin/apps${queryString}`);
  return {
    request: new Request(url.toString(), { method: 'GET' }),
    env: {},
    requestId: 'req-test-apps',
    params: {},
    url,
  };
}

function createInMemoryAppsDb(listings, categories, users) {
  const recordedQueries = [];
  const categoriesById = new Map(categories.map((c) => [c.id, c]));
  const usersById = new Map(users.map((u) => [u.id, u]));

  function filterAndJoin(sql, params) {
    let idx = 0;
    let rows = listings.map((l) => {
      const cat = categoriesById.get(l.category_id);
      const usr = usersById.get(l.author_id);
      return {
        ...l,
        category_slug: cat.slug,
        category_name: cat.name,
        category_code: cat.code,
        author_name: usr.name,
        author_username: usr.username,
        author_is_publisher: usr.is_publisher,
      };
    });

    if (/\bl\.type\s*=\s*'app'/i.test(sql)) {
      rows = rows.filter((r) => r.type === 'app');
    }

    if (/LIKE\s+\?\s+ESCAPE/i.test(sql)) {
      const rawPattern = String(params[idx]).toLowerCase();
      idx += 6;
      const needle = rawPattern.slice(1, -1).replace(/\\([%_\\])/g, '$1');
      rows = rows.filter(
        (r) =>
          r.title.toLowerCase().includes(needle) ||
          r.slug.toLowerCase().includes(needle) ||
          r.tagline.toLowerCase().includes(needle) ||
          r.category_name.toLowerCase().includes(needle) ||
          r.author_name.toLowerCase().includes(needle) ||
          r.author_username.toLowerCase().includes(needle),
      );
    }

    if (/\bl\.status\s*=\s*\?/i.test(sql)) {
      const status = params[idx++];
      rows = rows.filter((r) => r.status === status);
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
      if (/SELECT\s+l\.id\b/i.test(sql)) {
        const matched = filterAndJoin(sql, params);
        const limit = Number(params[params.length - 2]);
        const offset = Number(params[params.length - 1]);
        return matched.slice(offset, offset + limit);
      }
      return [];
    },
  };
}

const SAMPLE_CATEGORIES = [
  { id: 'cat-sec', slug: 'security-privacy', name: 'Security & Privacy', code: 'SEC-01' },
  { id: 'cat-dev', slug: 'developer-tools', name: 'Developer Utilities', code: 'DEV-03' },
];

const SAMPLE_USERS = [
  {
    id: 'u-pub-1',
    name: 'Kestrel Sec Labs',
    username: 'kestrel_sec',
    email: 'secret-kestrel@gmail.com',
    password_hash: 'pbkdf2_sha256$100000$salt$secret_hash',
    is_publisher: 1,
  },
  {
    id: 'u-pub-2',
    name: 'CoreRoute Systems',
    username: 'coreroute',
    email: 'secret-ops@outlook.com',
    password_hash: 'pbkdf2_sha256$100000$salt$secret_hash',
    is_publisher: 1,
  },
];

const SAMPLE_LISTINGS = [
  {
    id: 'app-1',
    slug: 'aegisgrid-vault',
    type: 'app',
    category_id: 'cat-sec',
    author_id: 'u-pub-1',
    title: 'AegisGrid Vault',
    tagline: 'Zero-knowledge TOTP authenticator for Android.',
    official_url: 'https://aegisgrid.example.org',
    download_url: 'https://aegisgrid.example.org/apk',
    status: 'Approved',
    avg_rating: 4.9,
    review_count: 140,
    created_at: '2026-12-03T10:00:00.000Z',
    updated_at: '2026-12-03T10:00:00.000Z',
  },
  {
    id: 'app-2',
    slug: 'packetguard-inspector',
    type: 'app',
    category_id: 'cat-sec',
    author_id: 'u-pub-1',
    title: 'PacketGuard Inspector',
    tagline: 'Lightweight Android DNS filter.',
    official_url: 'https://packetguard.example.org',
    download_url: null,
    status: 'Pending',
    avg_rating: 0,
    review_count: 0,
    created_at: '2026-12-02T10:00:00.000Z',
    updated_at: '2026-12-02T10:00:00.000Z',
  },
  {
    id: 'web-1',
    slug: 'edgepulse-inspector',
    type: 'website',
    category_id: 'cat-dev',
    author_id: 'u-pub-2',
    title: 'EdgePulse Inspector',
    tagline: 'Web TLS and DNS diagnostics suite.',
    official_url: 'https://edgepulse.example.net',
    download_url: null,
    status: 'Approved',
    avg_rating: 4.8,
    review_count: 90,
    created_at: '2026-12-04T10:00:00.000Z',
    updated_at: '2026-12-04T10:00:00.000Z',
  },
];

test('1. Permission enforcement requires module.apps before querying database', async () => {
  const db = createInMemoryAppsDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);

  await assert.rejects(
    () =>
      handleListAdminApps(createMockCtx(), {
        db,
        requirePermission: async (_ctx, _db, permissionCode) => {
          assert.equal(permissionCode, 'module.apps');
          throw new Error('FORBIDDEN');
        },
      }),
    /FORBIDDEN/,
  );

  assert.equal(db.recordedQueries.length, 0);

  const adminRoutes = readRepoFile('backend/routes/admin.routes.ts');
  assert.match(adminRoutes, /router\.get\(\s*'\/api\/v1\/admin\/apps'/);
  assert.match(adminRoutes, /handleListAdminApps/);

  const appTs = readRepoFile('backend/app.ts');
  assert.match(appTs, /'apps'/);
});

test('2. Returns only listings.type = app and never includes website listings', async () => {
  const db = createInMemoryAppsDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);

  // "Inspector" matches both app-2 (PacketGuard Inspector) and web-1 (EdgePulse Inspector)
  const res = await handleListAdminApps(createMockCtx('?search=Inspector'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].id, 'app-2');
  assert.equal(res.items[0].type, 'app');
  assert.equal(
    res.items.some((item) => item.id === 'web-1'),
    false,
  );
});

test('3. Search matches title, slug, tagline, category, and publisher with wildcard escaping', async () => {
  const db = createInMemoryAppsDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);

  const byPublisher = await handleListAdminApps(createMockCtx('?search=kestrel_sec'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(byPublisher.items.length, 2);

  const wildcard = parseAdminAppsQuery(new URLSearchParams('search=50%_app\\v1'));
  assert.equal(wildcard.queryInput.searchLike, '%50\\%\\_app\\\\v1%');
});

test('4. Status filtering supports Pending, Approved, and Rejected case-insensitively', async () => {
  const db = createInMemoryAppsDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);

  const pendingOnly = await handleListAdminApps(createMockCtx('?status=pending'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(pendingOnly.items.length, 1);
  assert.equal(pendingOnly.items[0].status, 'Pending');
  assert.equal(pendingOnly.filters.status, 'Pending');

  const approvedOnly = await handleListAdminApps(createMockCtx('?status=Approved'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(approvedOnly.items.length, 1);
  assert.equal(approvedOnly.items[0].id, 'app-1');
});

test('5. Pagination uses defaults and calculates metadata accurately', async () => {
  const db = createInMemoryAppsDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);

  const defaults = parseAdminAppsQuery(new URLSearchParams());
  assert.equal(defaults.page, 1);
  assert.equal(defaults.limit, ADMIN_APPS_DEFAULT_LIMIT);

  const page2 = await handleListAdminApps(createMockCtx('?page=2&limit=1'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.equal(page2.items.length, 1);
  assert.equal(page2.items[0].id, 'app-2');
  assert.deepEqual(page2.pagination, {
    page: 2,
    limit: 1,
    total: 2,
    totalPages: 2,
    hasNextPage: false,
    hasPreviousPage: true,
  });
});

test('6. Invalid query parameters throw ValidationError', () => {
  const invalidQueries = [
    'page=0',
    'page=-1',
    'page=1.5',
    'page=abc',
    'limit=0',
    `limit=${ADMIN_APPS_MAX_LIMIT + 1}`,
    'status=active',
    'status=deleted',
    `search=${'a'.repeat(101)}`,
  ];

  for (const qs of invalidQueries) {
    assert.throws(
      () => parseAdminAppsQuery(new URLSearchParams(qs)),
      ValidationError,
      `Expected ValidationError for "${qs}"`,
    );
  }
});

test('7. Sensitive user fields (email, password_hash, token_hash) are excluded from SQL and responses', async () => {
  const adminQueriesTs = readRepoFile('backend/db/queries/admin.queries.ts');
  const appsSqlSection = adminQueriesTs.slice(adminQueriesTs.indexOf('listAdminAppsPage'));
  assert.doesNotMatch(appsSqlSection, /\bu\.email\b|\bpassword_hash\b|\btoken_hash\b/);

  const db = createInMemoryAppsDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);
  const res = await handleListAdminApps(createMockCtx(), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  const serialized = JSON.stringify(res);
  assert.doesNotMatch(serialized, /secret-kestrel@gmail\.com|secret-ops@outlook\.com|password_hash/);
  for (const item of res.items) {
    assert.equal('email' in item.publisher, false);
    assert.equal('password_hash' in item.publisher, false);
  }
});

test('8. Empty database result returns empty items and zero pagination totals', async () => {
  const db = createInMemoryAppsDb([], SAMPLE_CATEGORIES, SAMPLE_USERS);

  const res = await handleListAdminApps(createMockCtx(), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.deepEqual(res.items, []);
  assert.deepEqual(res.pagination, {
    page: 1,
    limit: ADMIN_APPS_DEFAULT_LIMIT,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  });
});

test('9. SQL queries strictly enforce l.type = app and parameterized placeholders', async () => {
  const db = createInMemoryAppsDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);
  const injectionProbe = "'; DROP TABLE listings; --";

  await handleListAdminApps(
    createMockCtx(`?search=${encodeURIComponent(injectionProbe)}&status=Approved&page=1&limit=10`),
    {
      db,
      requirePermission: async () => ({ id: 'u-admin' }),
    },
  );

  for (const q of db.recordedQueries) {
    assert.doesNotMatch(q.sql, /DROP TABLE/i);
    assert.doesNotMatch(q.sql, /'Approved'/);
  }

  const dataQuery = db.recordedQueries.find((q) => /SELECT\s+l\.id\b/i.test(q.sql));
  assert.ok(dataQuery);
  assert.match(dataQuery.sql, /l\.type = 'app'/i);
  assert.match(dataQuery.sql, /LIKE \? ESCAPE/i);
  assert.match(dataQuery.sql, /l\.status = \?/i);
  assert.match(dataQuery.sql, /LIMIT \? OFFSET \?/i);
  assert.ok(dataQuery.params.includes('Approved'));
  assert.ok(dataQuery.params.includes(10));
  assert.ok(dataQuery.params.includes(0));
});

test('10. Frontend apps_management integrates /api/v1/admin/apps and keeps website_management demo separate', () => {
  const workspace = readRepoFile('src/components/admin/AdminModuleWorkspace.tsx');
  assert.match(workspace, /apiRequest<AdminAppsListData>\(\s*`\/admin\/apps\?/);
  assert.match(workspace, /appsState\.status === 'loading'/);
  assert.match(workspace, /appsState\.status === 'error'/);
  assert.match(workspace, /No apps found/);
  assert.match(workspace, /activeModule === 'website_management'/);
  assert.match(workspace, /ADMIN_WEBSITES/);
});
