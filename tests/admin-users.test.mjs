import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ADMIN_USERS_DEFAULT_LIMIT,
  ADMIN_USERS_MAX_LIMIT,
  handleListAdminUsers,
  maskEmailAddress,
  parseAdminUsersQuery,
} from '../backend/lib/adminUsers.ts';
import { ValidationError } from '../backend/lib/errors.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const readRepoFile = (relativePath) =>
  fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

function createMockCtx(queryString = '') {
  const url = new URL(`https://reviewhub.example/api/v1/admin/users${queryString}`);
  return {
    request: new Request(url.toString(), { method: 'GET' }),
    env: {},
    requestId: 'req-test-b1',
    params: {},
    url,
  };
}

function createInMemoryUsersDb(users, roleMappings = []) {
  const recordedQueries = [];

  return {
    recordedQueries,
    async queryFirst(sql, params = []) {
      recordedQueries.push({ sql, params });
      if (/SELECT\s+COUNT\(\*\)\s+AS\s+total\s+FROM\s+users/i.test(sql)) {
        const matched = applyUsersFilter(users, sql, params);
        return { total: matched.length };
      }
      return null;
    },
    async queryAll(sql, params = []) {
      recordedQueries.push({ sql, params });
      if (/FROM\s+users\s+u/i.test(sql)) {
        const matched = applyUsersFilter(users, sql, params);
        const limit = Number(params[params.length - 2]);
        const offset = Number(params[params.length - 1]);
        return matched.slice(offset, offset + limit);
      }
      if (/FROM\s+user_admin_roles\s+uar/i.test(sql)) {
        const userIdSet = new Set(params);
        return roleMappings.filter((r) => userIdSet.has(r.user_id));
      }
      return [];
    },
  };
}

function applyUsersFilter(users, sql, params) {
  let idx = 0;
  let result = [...users];

  if (/LIKE\s+\?\s+ESCAPE/i.test(sql)) {
    const rawPattern = String(params[idx]).toLowerCase();
    idx += 3;
    // Strip outer %...% and unescape SQLite ESCAPE '\' characters
    const needle = rawPattern
      .slice(1, -1)
      .replace(/\\([%_\\])/g, '$1');

    result = result.filter(
      (u) =>
        u.name.toLowerCase().includes(needle) ||
        u.username.toLowerCase().includes(needle) ||
        u.email.toLowerCase().includes(needle),
    );
  }
  if (/u\.role\s*=\s*\?/i.test(sql)) {
    const role = params[idx++];
    result = result.filter((u) => u.role === role);
  }
  if (/u\.is_publisher\s*=\s*\?/i.test(sql)) {
    const pub = params[idx++];
    result = result.filter((u) => u.is_publisher === pub);
  }
  if (/u\.account_status\s*=\s*\?/i.test(sql)) {
    const st = params[idx++];
    result = result.filter((u) => u.account_status === st);
  }
  if (/u\.email_verified\s*=\s*\?/i.test(sql)) {
    const ver = params[idx++];
    result = result.filter((u) => u.email_verified === ver);
  }

  return result;
}

const SAMPLE_DB_USERS = [
  {
    id: 'u-admin-1',
    name: 'Root Admin',
    username: 'root_admin',
    email: 'admin.owner@gmail.com',
    password_hash: 'pbkdf2_sha256$100000$secret_salt$secret_hash',
    role: 'admin',
    is_publisher: 0,
    email_verified: 1,
    account_status: 'active',
    locked_until: null,
    created_at: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'u-pub-1',
    name: 'Tariq Hasan',
    username: 'tariq_sec',
    email: 'tariq.hasan@outlook.com',
    password_hash: 'pbkdf2_sha256$100000$secret_salt$secret_hash',
    role: 'user',
    is_publisher: 1,
    email_verified: 1,
    account_status: 'active',
    locked_until: null,
    created_at: '2026-11-30T10:00:00.000Z',
  },
  {
    id: 'u-user-2',
    name: 'Nadia Rahman',
    username: 'nadia_r',
    email: 'nadia@yahoo.com',
    password_hash: 'pbkdf2_sha256$100000$secret_salt$secret_hash',
    role: 'user',
    is_publisher: 0,
    email_verified: 0,
    account_status: 'disabled',
    locked_until: '2099-01-01T00:00:00.000Z',
    created_at: '2026-11-29T10:00:00.000Z',
  },
];

const SAMPLE_ROLE_MAPPINGS = [
  {
    user_id: 'u-admin-1',
    role_id: 'role_super_admin',
    slug: 'super_admin',
    name: 'Super Admin',
  },
];

test('Task B1: Permission enforcement requires module.users before querying database', async () => {
  const db = createInMemoryUsersDb(SAMPLE_DB_USERS, SAMPLE_ROLE_MAPPINGS);

  await assert.rejects(
    () =>
      handleListAdminUsers(createMockCtx(), {
        db,
        requirePermission: async (_ctx, _db, permissionCode) => {
          assert.equal(permissionCode, 'module.users');
          throw new Error('FORBIDDEN');
        },
      }),
    /FORBIDDEN/,
  );

  assert.equal(db.recordedQueries.length, 0);

  const adminRoutes = readRepoFile('backend/routes/admin.routes.ts');
  assert.match(adminRoutes, /router\.get\(\s*'\/api\/v1\/admin\/users'/);
  assert.match(adminRoutes, /requirePermission:\s*requireAdminPermission/);

  const appTs = readRepoFile('backend/app.ts');
  assert.match(appTs, /'users'/);
});

test('Task B1: Search filters by name, username, and email with SQL wildcard escaping', async () => {
  const db = createInMemoryUsersDb(SAMPLE_DB_USERS, SAMPLE_ROLE_MAPPINGS);

  const byEmail = await handleListAdminUsers(createMockCtx('?search=outlook.com'), {
    db,
    requirePermission: async () => ({ id: 'u-admin-1' }),
  });

  assert.equal(byEmail.items.length, 1);
  assert.equal(byEmail.items[0].username, 'tariq_sec');
  assert.equal(byEmail.items[0].isPublisher, true);
  assert.equal(byEmail.items[0].role, 'user');
  assert.equal(byEmail.items[0].emailMasked, 'ta***@outlook.com');

  const parsedWildcard = parseAdminUsersQuery(new URLSearchParams('search=100%_test\\x'));
  assert.equal(parsedWildcard.queryInput.searchLike, '%100\\%\\_test\\\\x%');
});

test('Task B1: Filters use real schema fields (role, is_publisher, account_status, email_verified) and RBAC adminRoles', async () => {
  const db = createInMemoryUsersDb(SAMPLE_DB_USERS, SAMPLE_ROLE_MAPPINGS);

  const adminsOnly = await handleListAdminUsers(createMockCtx('?role=admin'), {
    db,
    requirePermission: async () => ({ id: 'u-admin-1' }),
  });
  assert.equal(adminsOnly.items.length, 1);
  assert.equal(adminsOnly.items[0].adminRoles[0]?.slug, 'super_admin');

  const disabledLocked = await handleListAdminUsers(
    createMockCtx('?publisher=false&status=disabled&verified=false'),
    {
      db,
      requirePermission: async () => ({ id: 'u-admin-1' }),
    },
    Date.parse('2026-12-02T00:00:00.000Z'),
  );
  assert.equal(disabledLocked.items.length, 1);
  assert.equal(disabledLocked.items[0].username, 'nadia_r');
  assert.equal(disabledLocked.items[0].isLocked, true);
});

test('Task B1: Pagination calculates limits, offsets, and metadata accurately', async () => {
  const db = createInMemoryUsersDb(SAMPLE_DB_USERS, SAMPLE_ROLE_MAPPINGS);

  const page2 = await handleListAdminUsers(createMockCtx('?page=2&limit=2'), {
    db,
    requirePermission: async () => ({ id: 'u-admin-1' }),
  });

  assert.equal(page2.items.length, 1);
  assert.equal(page2.items[0].id, 'u-user-2');
  assert.deepEqual(page2.pagination, {
    page: 2,
    limit: 2,
    total: 3,
    totalPages: 2,
    hasNextPage: false,
    hasPreviousPage: true,
  });

  const defaults = parseAdminUsersQuery(new URLSearchParams());
  assert.equal(defaults.page, 1);
  assert.equal(defaults.limit, ADMIN_USERS_DEFAULT_LIMIT);
});

test('Task B1: Invalid query parameters throw ValidationError', () => {
  const invalidQueries = [
    'page=0',
    'page=-1',
    'page=1.5',
    'page=abc',
    'limit=0',
    `limit=${ADMIN_USERS_MAX_LIMIT + 1}`,
    'role=moderator',
    'role=publisher',
    'publisher=yes',
    'status=banned',
    'verified=maybe',
    `search=${'a'.repeat(101)}`,
  ];

  for (const qs of invalidQueries) {
    assert.throws(
      () => parseAdminUsersQuery(new URLSearchParams(qs)),
      ValidationError,
      `Expected ValidationError for "${qs}"`,
    );
  }
});

test('Task B1: Sensitive fields are never selected in SQL or returned in API response', async () => {
  const adminQueriesTs = readRepoFile('backend/db/queries/admin.queries.ts');
  assert.doesNotMatch(adminQueriesTs, /\bpassword_hash\b|\btoken_hash\b|\bfailed_login_attempts\b/);

  assert.equal(maskEmailAddress('x@gmail.com'), '*@gmail.com');
  assert.equal(maskEmailAddress('ab@gmail.com'), 'a*@gmail.com');
  assert.equal(maskEmailAddress('tariq.hasan@outlook.com'), 'ta***@outlook.com');

  const db = createInMemoryUsersDb(SAMPLE_DB_USERS, SAMPLE_ROLE_MAPPINGS);
  const res = await handleListAdminUsers(createMockCtx(), {
    db,
    requirePermission: async () => ({ id: 'u-admin-1' }),
  });

  const serialized = JSON.stringify(res);
  assert.doesNotMatch(serialized, /password_hash|passwordHash|secret_salt|secret_hash/);
  assert.doesNotMatch(serialized, /admin\.owner@gmail\.com|tariq\.hasan@outlook\.com|nadia@yahoo\.com/);

  for (const item of res.items) {
    assert.equal('password_hash' in item, false);
    assert.equal('email' in item, false);
    assert.equal('token_hash' in item, false);
  }
});

test('Task B1 Static: Frontend user_management connects to /api/v1/admin/users with loading/empty/error/retry and disabled actions', () => {
  const workspace = readRepoFile('src/components/admin/AdminModuleWorkspace.tsx');
  assert.match(workspace, /apiRequest<AdminUsersListData>\(\s*`\/admin\/users\?/);
  assert.match(workspace, /Actions Pending/);
  assert.match(workspace, /usersState\.status === 'loading'/);
  assert.match(workspace, /usersState\.status === 'error'/);
  assert.match(workspace, /No users found/);
});
