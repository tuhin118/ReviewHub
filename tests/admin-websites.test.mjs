import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ADMIN_WEBSITES_DEFAULT_LIMIT,
  ADMIN_WEBSITES_MAX_LIMIT,
  handleListAdminWebsites,
  parseAdminWebsitesQuery,
} from '../backend/lib/adminWebsites.ts';
import { ValidationError } from '../backend/lib/errors.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const readRepoFile = (relativePath) =>
  fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

function createMockCtx(queryString = '') {
  const url = new URL(`https://reviewhub.example/api/v1/admin/websites${queryString}`);
  return {
    request: new Request(url.toString(), { method: 'GET' }),
    env: {},
    requestId: 'req-test-websites',
    params: {},
    url,
  };
}

function createInMemoryWebsitesDb(listings, categories, users) {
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

    if (/\bl\.type\s*=\s*'website'/i.test(sql)) {
      rows = rows.filter((r) => r.type === 'website');
    }

    if (/LIKE\s+\?\s+ESCAPE/i.test(sql)) {
      const rawPattern = String(params[idx]).toLowerCase();
      idx += 7;
      const needle = rawPattern.slice(1, -1).replace(/\\([%_\\])/g, '$1');
      rows = rows.filter(
        (r) =>
          r.title.toLowerCase().includes(needle) ||
          r.slug.toLowerCase().includes(needle) ||
          r.tagline.toLowerCase().includes(needle) ||
          r.official_url.toLowerCase().includes(needle) ||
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
  { id: 'cat-net', slug: 'network-cloud', name: 'Network & Cloud', code: 'NET-06' },
  { id: 'cat-sec', slug: 'security-privacy', name: 'Security & Privacy', code: 'SEC-01' },
];

const SAMPLE_USERS = [
  {
    id: 'u-pub-1',
    name: 'CoreRoute Systems',
    username: 'coreroute',
    email: 'secret-ops@outlook.com',
    password_hash: 'pbkdf2_sha256$100000$salt$secret_hash',
    is_publisher: 1,
  },
  {
    id: 'u-pub-2',
    name: 'Kestrel Sec Labs',
    username: 'kestrel_sec',
    email: 'secret-kestrel@gmail.com',
    password_hash: 'pbkdf2_sha256$100000$salt$secret_hash',
    is_publisher: 1,
  },
];

const SAMPLE_LISTINGS = [
  {
    id: 'web-1',
    slug: 'edgepulse-inspector',
    type: 'website',
    category_id: 'cat-net',
    author_id: 'u-pub-1',
    title: 'EdgePulse Inspector',
    tagline: 'DNS and TLS diagnostics web portal.',
    official_url: 'https://edgepulse.example.net',
    status: 'Approved',
    avg_rating: 4.8,
    review_count: 95,
    created_at: '2026-12-03T10:00:00.000Z',
    updated_at: '2026-12-03T10:00:00.000Z',
  },
  {
    id: 'web-2',
    slug: 'synthnote-matrix',
    type: 'website',
    category_id: 'cat-net',
    author_id: 'u-pub-1',
    title: 'SynthNote Matrix',
    tagline: 'Local-first Markdown web studio.',
    official_url: 'https://synthnote.example.io',
    status: 'Pending',
    avg_rating: 0,
    review_count: 0,
    created_at: '2026-12-02T10:00:00.000Z',
    updated_at: '2026-12-02T10:00:00.000Z',
  },
  {
    id: 'app-1',
    slug: 'packetguard-inspector',
    type: 'app',
    category_id: 'cat-sec',
    author_id: 'u-pub-2',
    title: 'PacketGuard Inspector',
    tagline: 'Android DNS filter.',
    official_url: 'https://packetguard.example.org',
    status: 'Approved',
    avg_rating: 4.9,
    review_count: 140,
    created_at: '2026-12-04T10:00:00.000Z',
    updated_at: '2026-12-04T10:00:00.000Z',
  },
];

test('1. Permission enforcement requires module.websites before querying database', async () => {
  const db = createInMemoryWebsitesDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);

  await assert.rejects(
    () =>
      handleListAdminWebsites(createMockCtx(), {
        db,
        requirePermission: async (_ctx, _db, permissionCode) => {
          assert.equal(permissionCode, 'module.websites');
          throw new Error('FORBIDDEN');
        },
      }),
    /FORBIDDEN/,
  );

  assert.equal(db.recordedQueries.length, 0);

  const adminRoutes = readRepoFile('backend/routes/admin.routes.ts');
  assert.match(adminRoutes, /router\.get\(\s*'\/api\/v1\/admin\/websites'/);
  assert.match(adminRoutes, /handleListAdminWebsites/);

  const appTs = readRepoFile('backend/app.ts');
  assert.match(appTs, /'websites'/);
});

test('2 & 3. Website type filtering returns websites only and excludes app listings', async () => {
  const db = createInMemoryWebsitesDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);

  // "Inspector" matches both web-1 (EdgePulse Inspector) and app-1 (PacketGuard Inspector)
  const res = await handleListAdminWebsites(createMockCtx('?search=Inspector'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].id, 'web-1');
  assert.equal(res.items[0].type, 'website');
  assert.equal(res.items[0].officialUrl, 'https://edgepulse.example.net');
  assert.equal(
    res.items.some((item) => item.id === 'app-1'),
    false,
  );
});

test('4. Search matches website title, URL, category, and publisher with wildcard escaping', async () => {
  const db = createInMemoryWebsitesDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);

  const byUrl = await handleListAdminWebsites(createMockCtx('?search=synthnote.example.io'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(byUrl.items.length, 1);
  assert.equal(byUrl.items[0].id, 'web-2');

  const wildcard = parseAdminWebsitesQuery(new URLSearchParams('search=100%_web\\site'));
  assert.equal(wildcard.queryInput.searchLike, '%100\\%\\_web\\\\site%');
});

test('5. Status filtering supports Pending, Approved, and Rejected case-insensitively', async () => {
  const db = createInMemoryWebsitesDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);

  const pendingOnly = await handleListAdminWebsites(createMockCtx('?status=pending'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });
  assert.equal(pendingOnly.items.length, 1);
  assert.equal(pendingOnly.items[0].status, 'Pending');
  assert.equal(pendingOnly.filters.status, 'Pending');
});

test('6. Pagination enforces defaults and calculates metadata accurately', async () => {
  const db = createInMemoryWebsitesDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);

  const defaults = parseAdminWebsitesQuery(new URLSearchParams());
  assert.equal(defaults.page, 1);
  assert.equal(defaults.limit, ADMIN_WEBSITES_DEFAULT_LIMIT);

  const page2 = await handleListAdminWebsites(createMockCtx('?page=2&limit=1'), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.equal(page2.items.length, 1);
  assert.equal(page2.items[0].id, 'web-2');
  assert.deepEqual(page2.pagination, {
    page: 2,
    limit: 1,
    total: 2,
    totalPages: 2,
    hasNextPage: false,
    hasPreviousPage: true,
  });
});

test('7. Invalid query parameters throw ValidationError', () => {
  const invalidQueries = [
    'page=0',
    'page=-1',
    'page=1.5',
    'page=abc',
    'limit=0',
    `limit=${ADMIN_WEBSITES_MAX_LIMIT + 1}`,
    'status=active',
    'status=deleted',
    `search=${'w'.repeat(101)}`,
  ];

  for (const qs of invalidQueries) {
    assert.throws(
      () => parseAdminWebsitesQuery(new URLSearchParams(qs)),
      ValidationError,
      `Expected ValidationError for "${qs}"`,
    );
  }
});

test('8. Sensitive user fields (email, password_hash, token_hash) are excluded from SQL and responses', async () => {
  const adminQueriesTs = readRepoFile('backend/db/queries/admin.queries.ts');
  const websitesSqlSection = adminQueriesTs.slice(adminQueriesTs.indexOf('listAdminWebsitesPage'));
  assert.doesNotMatch(websitesSqlSection, /\bu\.email\b|\bpassword_hash\b|\btoken_hash\b/);

  const db = createInMemoryWebsitesDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);
  const res = await handleListAdminWebsites(createMockCtx(), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  const serialized = JSON.stringify(res);
  assert.doesNotMatch(serialized, /secret-ops@outlook\.com|secret-kestrel@gmail\.com|password_hash/);
  for (const item of res.items) {
    assert.equal('email' in item.publisher, false);
    assert.equal('password_hash' in item.publisher, false);
  }
});

test('9. Empty database returns empty items and zero pagination totals', async () => {
  const db = createInMemoryWebsitesDb([], SAMPLE_CATEGORIES, SAMPLE_USERS);

  const res = await handleListAdminWebsites(createMockCtx(), {
    db,
    requirePermission: async () => ({ id: 'u-admin' }),
  });

  assert.deepEqual(res.items, []);
  assert.deepEqual(res.pagination, {
    page: 1,
    limit: ADMIN_WEBSITES_DEFAULT_LIMIT,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  });
});

test('10. SQL queries strictly enforce l.type = website and parameterized placeholders', async () => {
  const db = createInMemoryWebsitesDb(SAMPLE_LISTINGS, SAMPLE_CATEGORIES, SAMPLE_USERS);
  const injectionProbe = "'; DROP TABLE listings; --";

  await handleListAdminWebsites(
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
  assert.match(dataQuery.sql, /l\.type = 'website'/i);
  assert.match(dataQuery.sql, /LIKE \? ESCAPE/i);
  assert.match(dataQuery.sql, /l\.status = \?/i);
  assert.match(dataQuery.sql, /LIMIT \? OFFSET \?/i);
  assert.ok(dataQuery.params.includes('Approved'));
  assert.ok(dataQuery.params.includes(10));
  assert.ok(dataQuery.params.includes(0));
});

test('11. Frontend website_management integrates /api/v1/admin/websites while keeping apps_management intact', () => {
  const workspace = readRepoFile('src/components/admin/AdminModuleWorkspace.tsx');
  assert.match(workspace, /apiRequest<AdminWebsitesListData>\(\s*`\/admin\/websites\?/);
  assert.match(workspace, /websitesState\.status === 'loading'/);
  assert.match(workspace, /websitesState\.status === 'error'/);
  assert.match(workspace, /No websites found/);
  assert.match(workspace, /apiRequest<AdminAppsListData>\(\s*`\/admin\/apps\?/);
});
