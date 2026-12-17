
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const repoRoot = path.resolve(import.meta.dirname, '..');
const readRepoFile = (relativePath) =>
  fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');

// Static Source Regression Tests (5 Phase 1 tests + 1 Task 1 Dashboard API integration test = 6 tests)

test('Phase 1 Static: CI workflow uses Node 24, checkout@v4, setup-node@v4, approved command order, and no auto-deploy or D1 migration', () => {
  const workflow = readRepoFile('.github/workflows/main.yml');

  assert.match(workflow, /^\s*jobs:/m);
  assert.match(workflow, /uses:\s*actions\/checkout@v4/);
  assert.match(workflow, /uses:\s*actions\/setup-node@v4/);
  assert.match(workflow, /node-version:\s*['"]?24['"]?/);

  // Accept either npm ci (lockfile-based install) or npm install.
  const installMatch = workflow.match(
    /^\s*run:\s*npm\s+(?:ci|install)\s*$/m,
  );
  const installIdx = installMatch ? installMatch.index : -1;

  const typecheckIdx = workflow.indexOf('npm run typecheck');
  const testIdx = workflow.indexOf('npm run test:unit');
  const buildIdx = workflow.indexOf('npm run build');

  assert.ok(
    installIdx !== -1,
    'npm ci or npm install dependency installation step must exist',
  );
  assert.ok(
    typecheckIdx > installIdx,
    'npm run typecheck must follow dependency installation',
  );
  assert.ok(
    testIdx > typecheckIdx,
    'npm run test:unit must follow npm run typecheck',
  );
  assert.ok(
    buildIdx > testIdx,
    'npm run build must follow npm run test:unit',
  );

  assert.doesNotMatch(workflow, /wrangler\s+pages\s+deploy/i);
  assert.doesNotMatch(workflow, /wrangler\s+deploy/i);
  assert.doesNotMatch(workflow, /d1\s+migrations\s+apply/i);
});

test('Phase 1 Static: wrangler.toml configures real D1 binding matching Env.DB and documents runtime secret names without plaintext secrets or R2 bindings', () => {
  const wrangler = readRepoFile('wrangler.toml');
  const envTs = readRepoFile('backend/types/env.ts');

  for (const secretName of [
    'TURNSTILE_SECRET_KEY',
    'PASSWORD_PEPPER',
    'ADMIN_BOOTSTRAP_SECRET',
    'BREVO_API_KEY',
    'NEXORA_AI_API_KEY',
    'XELVOR_AI_API_KEY',
  ]) {
    assert.match(wrangler, new RegExp(`\\b${secretName}\\b`));
  }

  assert.doesNotMatch(wrangler, /^\s*\[\[r2_buckets\]\]/m);
  assert.match(wrangler, /^\s*\[\[d1_databases\]\]/m);
  assert.match(wrangler, /^\s*binding\s*=\s*"DB"/m);
  assert.match(wrangler, /^\s*database_name\s*=\s*"reviewhub-db"/m);
  assert.match(
    wrangler,
    /^\s*database_id\s*=\s*"a36d7ac5-80bb-4289-b6e6-fcda87d489c7"/m,
  );
  assert.match(envTs, /\bDB:\s*D1Database\b/);
  assert.doesNotMatch(
    wrangler,
    /^\s*(?:TURNSTILE_SECRET_KEY|PASSWORD_PEPPER|ADMIN_BOOTSTRAP_SECRET|BREVO_API_KEY|NEXORA_AI_API_KEY|XELVOR_AI_API_KEY)\s*=/m,
  );
});

test('Phase 1 Static: app.ts permits AppError.message in responses while excluding raw error and sensitive request data from unexpected-error logging', () => {
  const appTs = readRepoFile('backend/app.ts');

  // AppError responses are permitted to return error.message
  assert.match(appTs, /if\s*\(\s*error\s+instanceof\s+AppError\s*\)\s*\{[\s\S]*?error\.message/);

  // Unexpected errors must return 500 INTERNAL_SERVER_ERROR with requestId
  assert.match(appTs, /'INTERNAL_SERVER_ERROR'/);
  assert.match(appTs, /\b500\b/);
  assert.match(appTs, /requestId/);

  // Path normalization must mask dynamic segments before logging
  assert.match(appTs, /':param'/);

  // Scope sensitive-field prohibition strictly to unexpected-error handling block
  const appErrorIdx = appTs.indexOf('if (error instanceof AppError)');
  const fallbackIdx = appTs.indexOf("'INTERNAL_SERVER_ERROR'");
  assert.ok(appErrorIdx !== -1 && fallbackIdx > appErrorIdx, 'Expected AppError and fallback error sections');

  const afterAppErrorStart = appTs.indexOf('}', appErrorIdx);
  assert.ok(afterAppErrorStart !== -1 && afterAppErrorStart < fallbackIdx);
  const unexpectedSection = appTs.slice(afterAppErrorStart + 1, fallbackIdx);

  const consoleErrorIdx = unexpectedSection.indexOf('console.error(');
  assert.ok(consoleErrorIdx !== -1, 'Unexpected error section must emit safe structured log');
  const unexpectedLogBlock = unexpectedSection.slice(consoleErrorIdx);

  assert.match(unexpectedLogBlock, /requestId/);
  assert.match(unexpectedLogBlock, /errorName/);
  assert.match(unexpectedLogBlock, /errorCategory/);
  assert.doesNotMatch(
    unexpectedLogBlock,
    /error\.message|error\.stack|error\.cause|request\.body|request\.text|request\.json|cookie|authorization/i,
  );
});

test('Phase 1 Static: db/client.ts implements D1 error classification order, error.cause inspection, safe logging, and no auto-retry', () => {
  const clientTs = readRepoFile('backend/db/client.ts');

  // 1. Unique -> 409 ConflictError; never auto-map FK to 400 ValidationError
  assert.match(clientTs, /ConflictError/);
  assert.doesNotMatch(clientTs, /ValidationError/);

  // 2. Inspect error.cause compatibility
  assert.match(clientTs, /\.cause\b/);

  // 3. Missing D1 binding -> 500 internal configuration path, not 503 ServiceUnavailableError
  const constructorIdx = clientTs.indexOf('constructor(db: D1Database | undefined)');
  const prepareIdx = clientTs.indexOf('prepare(');
  assert.ok(constructorIdx !== -1 && prepareIdx > constructorIdx);
  const constructorBlock = clientTs.slice(constructorIdx, prepareIdx);
  assert.match(constructorBlock, /if\s*\(\s*!db\s*\)/);
  assert.doesNotMatch(constructorBlock, /ServiceUnavailableError/);

  // 4. Verify D1ServiceUnavailableError preserves ServiceUnavailableError inheritance and 503 contract
  assert.match(clientTs, /class\s+D1ServiceUnavailableError\s+extends\s+ServiceUnavailableError/);

  // 5. Inspect classifyDbError ordering and specific non-503 vs 503 rules (comments stripped to inspect executable conditions only)
  const classifyIdx = clientTs.indexOf('function classifyDbError');
  const logFnIdx = clientTs.indexOf('function logSafeDbError');
  assert.ok(classifyIdx !== -1 && logFnIdx > classifyIdx);
  const classifyCodeOnly = clientTs
    .slice(classifyIdx, logFnIdx)
    .replace(/^\s*\/\/.*$/gm, '');

  const resourceIdx = classifyCodeOnly.indexOf("category: 'query_resource_limit'");
  const configIdx = classifyCodeOnly.indexOf("category: 'config_or_provisioning_error'");
  const quotaIdx = classifyCodeOnly.indexOf("category: 'd1_quota_or_storage_exhausted'");
  const timeoutIdx = classifyCodeOnly.indexOf("category: 'd1_storage_timeout'");
  const transientIdx = classifyCodeOnly.indexOf("category: 'd1_transient_unavailable'");
  const schemaIdx = classifyCodeOnly.indexOf("category: 'schema_or_sql_error'");
  const fallbackIdx = classifyCodeOnly.indexOf("category: 'unexpected_db_error'");

  assert.ok(resourceIdx !== -1 && configIdx !== -1 && quotaIdx !== -1);
  assert.ok(timeoutIdx !== -1 && transientIdx !== -1 && schemaIdx !== -1 && fallbackIdx !== -1);

  assert.ok(resourceIdx < transientIdx, 'query_resource_limit must precede d1_transient_unavailable');
  assert.ok(transientIdx < schemaIdx, 'd1_transient_unavailable must precede schema_or_sql_error (D1_EXEC_ERROR)');
  assert.ok(quotaIdx < schemaIdx, 'd1_quota_or_storage_exhausted must precede schema_or_sql_error');
  assert.ok(schemaIdx < fallbackIdx, 'schema_or_sql_error must precede unexpected_db_error');

  const quotaConditionStart = classifyCodeOnly.indexOf("exceeded D1's free tier");
  const transientConditionEnd = classifyCodeOnly.indexOf("return { category: 'd1_transient_unavailable'");
  assert.ok(quotaConditionStart !== -1 && transientConditionEnd > quotaConditionStart);
  const serviceUnavailableBranches = classifyCodeOnly.slice(quotaConditionStart, transientConditionEnd);
  assert.doesNotMatch(
    serviceUnavailableBranches,
    /\bD1_ERROR\b|\b7500\b|\b7404\b|\b7406\b|D1_EXEC_ERROR|D1_TYPE_ERROR|D1_COLUMN_NOTFOUND|SQLITE_CANTOPEN|SQLITE_IOERR/,
  );

  const schemaIfIdx = classifyCodeOnly.lastIndexOf('if (', schemaIdx);
  const schemaReturnEnd = classifyCodeOnly.indexOf('}', schemaIdx);
  assert.ok(schemaIfIdx !== -1 && schemaReturnEnd > schemaIdx, 'Expected schema_or_sql_error if/return block');
  const schemaSection = classifyCodeOnly.slice(schemaIfIdx, schemaReturnEnd + 1);
  assert.match(schemaSection, /D1_EXEC_ERROR/);
  assert.match(schemaSection, /D1_TYPE_ERROR/);
  assert.match(schemaSection, /D1_COLUMN_NOTFOUND/);
  assert.match(schemaSection, /SQLITE_CANTOPEN/);
  assert.match(schemaSection, /SQLITE_IOERR/);

  assert.match(classifyCodeOnly, /7404/);
  assert.match(classifyCodeOnly, /7406/);
  assert.match(serviceUnavailableBranches, /7429/);
  assert.match(serviceUnavailableBranches, /SQLITE_FULL/);

  assert.match(classifyCodeOnly, /category:\s*'query_resource_limit',\s*retryableHint:\s*false/);
  assert.match(classifyCodeOnly, /category:\s*'config_or_provisioning_error',\s*retryableHint:\s*false/);
  assert.match(classifyCodeOnly, /category:\s*'d1_quota_or_storage_exhausted',\s*retryableHint:\s*false/);
  assert.match(classifyCodeOnly, /category:\s*'d1_storage_timeout',\s*retryableHint:\s*false/);
  assert.match(classifyCodeOnly, /category:\s*'unexpected_db_error',\s*retryableHint:\s*false/);

  // 6. Verify D1Client does not implement automatic retry loops
  const clientClassIdx = clientTs.indexOf('export class D1Client');
  assert.ok(clientClassIdx !== -1);
  const clientClassBody = clientTs.slice(clientClassIdx);
  assert.doesNotMatch(clientClassBody, /\bwhile\s*\(|\bfor\s*\(/);

  // 7. Ensure DB logging never exposes raw message, cause, stack, SQL, or parameters
  const logSlice = clientTs.slice(logFnIdx, clientClassIdx);
  assert.match(logSlice, /operation/);
  assert.match(logSlice, /errorCategory/);
  assert.match(logSlice, /retryable/);
  assert.doesNotMatch(logSlice, /error\.message|error\.stack|error\.cause|\bsql\b|\bparams\b|\btext\b/i);
});

test('Phase 1 Static: validation.ts and frontend Phase 1 contracts match approved Acceptance Criteria', () => {
  const validationTs = readRepoFile('backend/lib/validation.ts');
  assert.match(validationTs, /64\s*\*\s*1024|65536/);
  assert.match(validationTs, /content-length/i);
  assert.match(validationTs, /getReader\(\)/);
  assert.match(validationTs, /\.cancel\(\)/);
  assert.match(validationTs, /finally[\s\S]*\.releaseLock\(\)/);
  assert.match(validationTs, /https:/);
  assert.match(validationTs, /0xffff/);
  assert.match(validationTs, /DNS rebinding/i);

  const apiClientTs = readRepoFile('src/lib/apiClient.ts');
  assert.match(apiClientTs, /instanceof FormData/);

  const apiTypesTs = readRepoFile('src/types/api.ts');
  assert.match(apiTypesTs, /schemaReady:\s*boolean/);

  const backdropTsx = readRepoFile('src/components/homepage/HomepageBackdrop.tsx');
  assert.doesNotMatch(backdropTsx, /\/images\/homepage-bg/);
  assert.doesNotMatch(backdropTsx, /<img\b/i);
  assert.doesNotMatch(backdropTsx, /onError=/);
});

test('Task 1 Static: admin dashboard integrates /api/v1/admin/foundation-status with loading, error/retry, live KPIs, and demo separation', () => {
  const apiTypes = readRepoFile('src/types/api.ts');
  assert.match(apiTypes, /interface\s+AdminFoundationCounts/);
  for (const field of [
    'users',
    'categories',
    'listings',
    'reviews',
    'openTickets',
    'activeBans',
    'permissionsSeeded',
  ]) {
    assert.match(apiTypes, new RegExp(`\\b${field}:\\s*number`));
  }
  assert.match(apiTypes, /interface\s+AdminFoundationStatusData/);

  const adminPage = readRepoFile('src/pages/AdminCommandCenterPage.tsx');
  assert.match(
    adminPage,
    /apiRequest<\s*AdminFoundationStatusData\s*>\(\s*'\/admin\/foundation-status'\s*\)/,
  );
  assert.doesNotMatch(adminPage, /localStorage|sessionStorage/i);

  const workspace = readRepoFile('src/components/admin/AdminModuleWorkspace.tsx');
  assert.doesNotMatch(workspace, /\bADMIN_DASHBOARD_KPI\b/);
  assert.match(workspace, /foundationState\.status\s*===\s*'loading'/);
  assert.match(workspace, /foundationState\.status\s*===\s*'error'/);
  assert.match(workspace, /onRetryFoundationStatus/);
  assert.match(workspace, /foundationState\.status\s*===\s*'success'/);
  for (const field of [
    'users',
    'categories',
    'listings',
    'reviews',
    'openTickets',
    'activeBans',
    'permissionsSeeded',
  ]) {
    assert.match(workspace, new RegExp(`counts\\.${field}`));
  }
  assert.match(workspace, /STATIC DEMO DATA/);
});
