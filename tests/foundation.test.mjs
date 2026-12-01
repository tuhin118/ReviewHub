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
