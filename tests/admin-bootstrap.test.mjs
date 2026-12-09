import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ApiClientError, apiRequest } from '../src/lib/apiClient.ts';
import {
  classifyBootstrapError,
  createBootstrapSubmitter,
  validateAdminBootstrapInput,
} from '../src/lib/adminBootstrap.ts';

const repoRoot = path.resolve(import.meta.dirname, '..');
const readRepoFile = (relativePath) =>
  fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

function createJsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('1. Validates name, email, password match, and minimum 24-char bootstrap secret client-side', () => {
  const shortName = validateAdminBootstrapInput({
    name: 'A',
    email: 'admin@gmail.com',
    password: 'StrongPassword123',
    confirmPassword: 'StrongPassword123',
    bootstrapSecret: 'x'.repeat(24),
  });
  assert.equal(shortName.ok, false);

  const badEmail = validateAdminBootstrapInput({
    name: 'Root Admin',
    email: 'not-an-email',
    password: 'StrongPassword123',
    confirmPassword: 'StrongPassword123',
    bootstrapSecret: 'x'.repeat(24),
  });
  assert.equal(badEmail.ok, false);

  const mismatch = validateAdminBootstrapInput({
    name: 'Root Admin',
    email: 'admin@gmail.com',
    password: 'StrongPassword123',
    confirmPassword: 'OtherPassword123',
    bootstrapSecret: 'x'.repeat(24),
  });
  assert.equal(mismatch.ok, false);

  const shortSecret = validateAdminBootstrapInput({
    name: 'Root Admin',
    email: 'admin@gmail.com',
    password: 'StrongPassword123',
    confirmPassword: 'StrongPassword123',
    bootstrapSecret: 'too-short-secret',
  });
  assert.equal(shortSecret.ok, false);

  const valid = validateAdminBootstrapInput({
    name: '  Root Admin  ',
    email: 'ADMIN@GMAIL.COM',
    password: 'StrongPassword123',
    confirmPassword: 'StrongPassword123',
    bootstrapSecret: `  ${'s'.repeat(24)}  `,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.payload.name, 'Root Admin');
    assert.equal(valid.payload.email, 'admin@gmail.com');
    assert.equal(valid.payload.bootstrapSecret, 's'.repeat(24));
  }
});

test('2. Sends same-origin POST /api/v1/admin/bootstrap with X-Bootstrap-Secret header and excludes secret from JSON body', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedInit = null;

  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    return createJsonResponse(201, {
      success: true,
      data: {
        bootstrapped: true,
        adminId: 'adm-uuid-1',
        assignedRole: 'super_admin',
        nextAction: 'Remove ADMIN_BOOTSTRAP_SECRET from Cloudflare environment secrets.',
      },
      requestId: 'req-boot-201',
    });
  };

  try {
    const submitter = createBootstrapSubmitter(apiRequest);
    const res = await submitter.submit({
      name: 'Root Admin',
      email: 'admin@gmail.com',
      password: 'StrongPassword123',
      bootstrapSecret: 'test-bootstrap-secret-24-chars',
    });

    assert.equal(capturedUrl, '/api/v1/admin/bootstrap');
    assert.equal(capturedInit.method, 'POST');
    assert.equal(capturedInit.credentials, 'include');

    const headers = new Headers(capturedInit.headers);
    assert.equal(headers.get('X-Bootstrap-Secret'), 'test-bootstrap-secret-24-chars');
    assert.equal(headers.get('Content-Type'), 'application/json');

    const parsedBody = JSON.parse(capturedInit.body);
    assert.deepEqual(parsedBody, {
      name: 'Root Admin',
      email: 'admin@gmail.com',
      password: 'StrongPassword123',
    });
    assert.equal('bootstrapSecret' in parsedBody, false);
    assert.equal('confirmPassword' in parsedBody, false);

    assert.equal(res.data.bootstrapped, true);
    assert.equal(res.data.assignedRole, 'super_admin');
    assert.match(res.data.nextAction, /ADMIN_BOOTSTRAP_SECRET/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('3. Prevents duplicate concurrent bootstrap submissions', async () => {
  let fetchCount = 0;
  let release;
  const submitter = createBootstrapSubmitter(async () => {
    fetchCount += 1;
    await new Promise((resolve) => {
      release = resolve;
    });
    return {
      data: {
        bootstrapped: true,
        adminId: 'adm-1',
        assignedRole: 'super_admin',
        nextAction: 'Remove ADMIN_BOOTSTRAP_SECRET from Cloudflare environment secrets.',
      },
      requestId: 'req-dup',
    };
  });

  const payload = {
    name: 'Root Admin',
    email: 'admin@gmail.com',
    password: 'StrongPassword123',
    bootstrapSecret: 'test-bootstrap-secret-24-chars',
  };

  const first = submitter.submit(payload);
  assert.equal(submitter.isInFlight(), true);

  await assert.rejects(
    () => submitter.submit(payload),
    (err) => err && err.code === 'DUPLICATE_REQUEST',
  );

  release();
  await first;
  assert.equal(fetchCount, 1);
  assert.equal(submitter.isInFlight(), false);
});

test('4. Classifies API failure responses safely without exposing internal details', () => {
  const netErr = classifyBootstrapError(
    new ApiClientError(0, 'NETWORK_ERROR', 'Unable to reach ReviewHub API.'),
  );
  assert.equal(netErr.kind, 'network');
  assert.equal(netErr.alreadyBootstrapped, false);

  const disabledErr = classifyBootstrapError(
    new ApiClientError(503, 'SERVICE_UNAVAILABLE', 'Admin bootstrap is not enabled'),
  );
  assert.equal(disabledErr.kind, 'config');

  const alreadyErr = classifyBootstrapError(
    new ApiClientError(403, 'FORBIDDEN', 'Initial Super Admin bootstrap has already been completed'),
  );
  assert.equal(alreadyErr.kind, 'forbidden');
  assert.equal(alreadyErr.alreadyBootstrapped, true);

  const badSecretErr = classifyBootstrapError(
    new ApiClientError(403, 'FORBIDDEN', 'Invalid bootstrap credentials'),
  );
  assert.equal(badSecretErr.kind, 'forbidden');
  assert.equal(badSecretErr.alreadyBootstrapped, false);

  const serverErr = classifyBootstrapError(
    new ApiClientError(500, 'INTERNAL_SERVER_ERROR', 'SQLITE_INTERNAL raw details should not show'),
  );
  assert.equal(serverErr.kind, 'server');
  assert.doesNotMatch(serverErr.message, /SQLITE/i);
});

test('5. Static security audit: no secret storage, no console logging, route wired, and inputs cleared on success', () => {
  const libSource = readRepoFile('src/lib/adminBootstrap.ts');
  const pageSource = readRepoFile('src/pages/AdminBootstrapPage.tsx');
  const appSource = readRepoFile('src/App.tsx');

  for (const src of [libSource, pageSource]) {
    assert.doesNotMatch(src, /localStorage|sessionStorage|document\.cookie/i);
    assert.doesNotMatch(src, /console\.(log|info|warn|error|debug)/);
  }

  assert.match(pageSource, /setPassword\(''\)/);
  assert.match(pageSource, /setConfirmPassword\(''\)/);
  assert.match(pageSource, /setBootstrapSecret\(''\)/);
  assert.match(pageSource, /ADMIN_BOOTSTRAP_SECRET/);
  assert.match(appSource, /path="\/admin\/bootstrap"/);
});
