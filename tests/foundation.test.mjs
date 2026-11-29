// --- Phase 1 Static Source Regression Tests (appended; preserves existing 6 static tests) ---
const [phase1Test, phase1Assert, phase1Fs, phase1Path] = await Promise.all([
  import('node:test'),
  import('node:assert/strict'),
  import('node:fs'),
  import('node:path'),
]);

const phase1RepoRoot = phase1Path.resolve(import.meta.dirname, '..');
const phase1ReadText = (relPath) =>
  phase1Fs.readFileSync(phase1Path.join(phase1RepoRoot, relPath), 'utf8');

phase1Test.test('Phase 1 Static: CI workflow enforces Node 24 and test:unit without auto-deploy', () => {
  const workflow = phase1ReadText('.github/workflows/main.yml');
  phase1Assert.match(workflow, /node-version:\s*['"]?24['"]?/);
  phase1Assert.match(workflow, /npm run typecheck/);
  phase1Assert.match(workflow, /npm run test:unit/);
  phase1Assert.match(workflow, /npm run build/);
  phase1Assert.doesNotMatch(workflow, /wrangler\s+pages\s+deploy/i);
  phase1Assert.doesNotMatch(workflow, /d1\s+migrations\s+apply/i);
});

phase1Test.test('Phase 1 Static: wrangler.toml keeps secrets external and omits R2 in Phase 1', () => {
  const wrangler = phase1ReadText('wrangler.toml');
  phase1Assert.match(wrangler, /TURNSTILE_SECRET_KEY/);
  phase1Assert.match(wrangler, /PASSWORD_PEPPER/);
  phase1Assert.match(wrangler, /ADMIN_BOOTSTRAP_SECRET/);
  phase1Assert.match(wrangler, /BREVO_API_KEY/);
  phase1Assert.match(wrangler, /NEXORA_AI_API_KEY/);
  phase1Assert.match(wrangler, /XELVOR_AI_API_KEY/);
  phase1Assert.doesNotMatch(wrangler, /^\s*\[\[r2_buckets\]\]/m);
});

phase1Test.test('Phase 1 Static: backend app.ts and db/client.ts use safe category-only logging and DB classification', () => {
  const appTs = phase1ReadText('backend/app.ts');
  phase1Assert.match(appTs, /sanitizePathnameForLog/);
  phase1Assert.match(appTs, /ALLOWED_ERROR_NAMES/);
  phase1Assert.match(appTs, /errorCategory/);
  phase1Assert.doesNotMatch(appTs, /error\.message/);
  phase1Assert.doesNotMatch(appTs, /error\.stack/);

  const clientTs = phase1ReadText('backend/db/client.ts');
  phase1Assert.match(clientTs, /DatabaseInternalError/);
  phase1Assert.match(clientTs, /foreign_key_constraint/);
  phase1Assert.match(clientTs, /schema_or_sql_error/);
  phase1Assert.match(clientTs, /d1_unavailable/);
  phase1Assert.doesNotMatch(clientTs, /ValidationError/);
});

phase1Test.test('Phase 1 Static: validation.ts enforces streaming cancellation, lock release, and full IPv4/IPv6 checks', () => {
  const validationTs = phase1ReadText('backend/lib/validation.ts');
  phase1Assert.match(validationTs, /content-length/);
  phase1Assert.match(validationTs, /reader\.cancel\(\)/);
  phase1Assert.match(validationTs, /reader\.releaseLock\(\)/);
  phase1Assert.match(validationTs, /parseIpv6Hextets/);
  phase1Assert.match(validationTs, /isPrivateOrReservedIpv6/);
  phase1Assert.match(validationTs, /DNS rebinding/i);
});

phase1Test.test('Phase 1 Static: frontend apiClient, api types, and HomepageBackdrop follow Phase 1 fixes', () => {
  const apiClientTs = phase1ReadText('src/lib/apiClient.ts');
  phase1Assert.match(apiClientTs, /instanceof FormData/);

  const apiTypesTs = phase1ReadText('src/types/api.ts');
  phase1Assert.match(apiTypesTs, /schemaReady:\s*boolean/);

  const backdropTsx = phase1ReadText('src/components/homepage/HomepageBackdrop.tsx');
  phase1Assert.doesNotMatch(backdropTsx, /BG_CANDIDATES/);
  phase1Assert.doesNotMatch(backdropTsx, /\/images\/homepage-bg/);
});
