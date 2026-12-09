import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ApiClientError, apiRequest } from '../src/lib/apiClient.ts';
import {
  classifyBootstrapError,
  createBootstrapSubmitter,
  executeBootstrapSubmission,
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

test('1. Preserves exact bootstrapSecret including leading/trailing whitespace without trimming', async () => {
  const rawSecretWithSpaces = '  raw-secret-value-24-chars  ';

  const valid = validateAdminBootstrapInput({
    name: '  Root Admin  ',
    email: 'ADMIN@GMAIL.COM',
    password: 'StrongPassword123',
    confirmPassword: 'StrongPassword123',
    bootstrapSecret: rawSecretWithSpaces,
  });

  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.payload.bootstrapSecret, rawSecretWithSpaces);
  }

  let capturedHeaderSecret = '';
  const submitter = createBootstrapSubmitter(async (_path, init) => {
    capturedHeaderSecret = init.headers['X-Bootstrap-Secret'];
    return {
      data: {
        bootstrapped: true,
        adminId: 'adm-1',
        assignedRole: 'super_admin',
        nextAction: 'Remove ADMIN_BOOTSTRAP_SECRET from Cloudflare environment secrets.',
      },
      requestId: 'req-exact',
    };
  });

  if (valid.ok) {
    await submitter.submit(valid.payload);
  }
  assert.equal(capturedHeaderSecret, rawSecretWithSpaces);

  const shortSecret = validateAdminBootstrapInput({
    name: 'Root Admin',
    email: 'admin@gmail.com',
    password: 'StrongPassword123',
    confirmPassword: 'StrongPassword123',
    bootstrapSecret: 'x'.repeat(23),
  });
  assert.equal(shortSecret.ok, false);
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
    await submitter.submit({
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

    const parsedBody = JSON.parse(capturedInit.body);
    assert.deepEqual(parsedBody, {
      name: 'Root Admin',
      email: 'admin@gmail.com',
      password: 'StrongPassword123',
    });
    assert.equal('bootstrapSecret' in parsedBody, false);
    assert.equal('confirmPassword' in parsedBody, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('3. Distinguishes validation failure vs API failure: clears sensitive state after failed API request while preserving name/email', async () => {
  let clearCount = 0;
  let validationErr = null;
  let apiErr = null;
  let finished = 0;

  // Client-side validation failure must NOT clear sensitive inputs
  const submitter = createBootstrapSubmitter(async () => {
    throw new ApiClientError(403, 'FORBIDDEN', 'Invalid bootstrap credentials');
  });

  await executeBootstrapSubmission(
    {
      name: 'Root Admin',
      email: 'admin@gmail.com',
      password: 'StrongPassword123',
      confirmPassword: 'MismatchPassword123',
      bootstrapSecret: 'test-bootstrap-secret-24-chars',
    },
    submitter,
    {
      isMounted: () => true,
      onStart: () => {},
      onClearSensitiveInputs: () => {
        clearCount += 1;
      },
      onValidationError: (err) => {
        validationErr = err;
      },
      onSuccess: () => {},
      onApiError: () => {},
      onFinish: () => {
        finished += 1;
      },
    },
  );

  assert.equal(clearCount, 0);
  assert.equal(validationErr?.reenterSensitiveHint, false);

  // Failed API request (403 invalid credentials) MUST clear sensitive inputs and show re-enter hint
  await executeBootstrapSubmission(
    {
      name: 'Root Admin',
      email: 'admin@gmail.com',
      password: 'StrongPassword123',
      confirmPassword: 'StrongPassword123',
      bootstrapSecret: 'test-bootstrap-secret-24-chars',
    },
    submitter,
    {
      isMounted: () => true,
      onStart: () => {},
      onClearSensitiveInputs: () => {
        clearCount += 1;
      },
      onValidationError: () => {},
      onSuccess: () => {},
      onApiError: (err) => {
        apiErr = err;
      },
      onFinish: () => {
        finished += 1;
      },
    },
  );

  assert.equal(clearCount, 1);
  assert.equal(apiErr?.alreadyBootstrapped, false);
  assert.equal(apiErr?.reenterSensitiveHint, true);
  assert.equal(finished, 1);
});

test('4. Prevents duplicate submission and handles invalid secret vs already-completed bootstrap distinctly', async () => {
  const alreadyCompleted = classifyBootstrapError(
    new ApiClientError(403, 'FORBIDDEN', 'Initial Super Admin bootstrap has already been completed'),
  );
  assert.equal(alreadyCompleted.alreadyBootstrapped, true);
  assert.equal(alreadyCompleted.reenterSensitiveHint, false);

  const invalidSecret = classifyBootstrapError(
    new ApiClientError(403, 'FORBIDDEN', 'Invalid bootstrap credentials'),
  );
  assert.equal(invalidSecret.alreadyBootstrapped, false);
  assert.equal(invalidSecret.reenterSensitiveHint, true);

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
  await assert.rejects(
    () => submitter.submit(payload),
    (err) => err && err.code === 'DUPLICATE_REQUEST',
  );
  release();
  await first;
  assert.equal(fetchCount, 1);
});

test('5. Static security audit: no trim on bootstrapSecret, no storage/logging, and no setState in unmount cleanup', () => {
  const libSource = readRepoFile('src/lib/adminBootstrap.ts');
  const pageSource = readRepoFile('src/pages/AdminBootstrapPage.tsx');
  const appSource = readRepoFile('src/App.tsx');

  assert.doesNotMatch(libSource, /bootstrapSecret\.trim\(/);
  for (const src of [libSource, pageSource]) {
    assert.doesNotMatch(src, /localStorage|sessionStorage|document\.cookie/i);
    assert.doesNotMatch(src, /console\.(log|info|warn|error|debug)/);
  }

  const cleanupMatch = pageSource.match(/useEffect\(\(\)\s*=>\s*\{[\s\S]*?return\s*\(\)\s*=>\s*\{([\s\S]*?)\};[\s\S]*?\},\s*\[\]\);/);
  assert.ok(cleanupMatch, 'Expected mount/unmount useEffect');
  assert.doesNotMatch(cleanupMatch[1], /\bsetPassword\b|\bsetConfirmPassword\b|\bsetBootstrapSecret\b/);
  assert.match(appSource, /path="\/admin\/bootstrap"/);
});
