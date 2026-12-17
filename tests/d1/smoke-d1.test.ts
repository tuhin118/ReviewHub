import { env } from 'cloudflare:workers';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  cleanupTransientD1Tables,
  createUniqueTestId,
  ensureLocalD1Migrated,
} from './helpers/d1-test-harness.ts';
import {
  clearInterceptedUnmatchedRequests,
  getInterceptedUnmatchedRequests,
  network,
  networkSetupExecuted,
} from './setup/network-setup.ts';
import testWorker from './test-worker.ts';

describe('Batch A — Local D1, Migrations, workerd Runtime & MSW Isolation Smoke Suite', () => {
  beforeEach(async () => {
    clearInterceptedUnmatchedRequests();
    await ensureLocalD1Migrated();
    await cleanupTransientD1Tables();
  });

  it('applies migrations 0001 -> 0002 -> 0003 in order and verifies required tables, columns and indexes', async () => {
    const appliedRows = await env.DB.prepare(
      'SELECT name FROM d1_migrations ORDER BY id ASC',
    ).all<{ name: string }>();

    expect(appliedRows.results.map((r) => r.name)).toEqual([
      '0001_foundation.sql',
      '0002_platform_core.sql',
      '0003_password_recovery.sql',
    ]);

    const tablesRes = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'`,
    ).all<{ name: string }>();
    const tableNames = new Set(tablesRes.results.map((r) => r.name));

    for (const expectedTable of [
      'users',
      'sessions',
      'password_resets',
      'rate_limits',
      'security_events',
      'system_settings',
      'user_bans',
      'audit_logs',
    ]) {
      expect(tableNames.has(expectedTable)).toBe(true);
    }

    const prCols = await env.DB.prepare(`PRAGMA table_info(password_resets)`).all<{
      name: string;
    }>();
    const prColNames = new Set(prCols.results.map((c) => c.name));
    expect(prColNames.has('claimed_by')).toBe(true);
    expect(prColNames.has('claimed_until')).toBe(true);

    const seCols = await env.DB.prepare(`PRAGMA table_info(security_events)`).all<{
      name: string;
    }>();
    const seColNames = new Set(seCols.results.map((c) => c.name));
    expect(seColNames.has('retention_until')).toBe(true);

    const idxRes = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'index'`,
    ).all<{ name: string }>();
    const idxNames = new Set(idxRes.results.map((i) => i.name));

    expect(idxNames.has('idx_password_resets_user_active')).toBe(true);
    expect(idxNames.has('idx_security_events_retention')).toBe(true);
    expect(idxNames.has('idx_rate_limits_cleanup')).toBe(true);
  });

  it('runs in workerd runtime with WebSocketPair, caches.default, local env.DB and handleApiRequest()', async () => {
    expect(networkSetupExecuted).toBe(true);
    expect(typeof WebSocketPair).toBe('function');
    expect(typeof caches.default).toBe('object');

    const probeId = createUniqueTestId();
    const probeHash = `probe_${probeId.replace(/-/g, '')}`;
    await env.DB.prepare(
      `INSERT INTO rate_limits (id, identifier_hash, identifier_type, window_started_at, request_count)
       VALUES (?, ?, 'ip', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 1)`,
    )
      .bind(probeId, probeHash)
      .run();

    const readBack = await env.DB.prepare(
      `SELECT id, identifier_hash FROM rate_limits WHERE id = ?`,
    )
      .bind(probeId)
      .first<{ id: string; identifier_hash: string }>();
    expect(readBack).toEqual({ id: probeId, identifier_hash: probeHash });

    // Note: exercises handleApiRequest() inside workerd, NOT production Cloudflare Pages routing
    const res = await testWorker.fetch(
      new Request('https://reviewhub-8lg.pages.dev/api/v1/health/db'),
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      data: { connected: boolean; schemaReady: boolean };
    };
    expect(body.success).toBe(true);
    expect(body.data.connected).toBe(true);
    expect(body.data.schemaReady).toBe(true);
  });

  it('MSW 1/4: blocks unmatched external outbound fetch via http.all(*) fail-closed handler', async () => {
    const targetUrl = 'https://example.invalid/ping';
    await expect(fetch(targetUrl)).rejects.toThrow();

    expect(getInterceptedUnmatchedRequests()).toEqual([
      { method: 'GET', url: targetUrl },
    ]);
  });

  it('MSW 2/4: allows explicit Brevo mock with higher precedence than default fail-closed handler', async () => {
    network.use(
      http.post('https://api.brevo.com/v3/smtp/email', () =>
        HttpResponse.json({ messageId: 'mock-brevo-1' }, { status: 201 }),
      ),
    );

    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: 'Test' }),
    });

    expect(res.status).toBe(201);
    const payload = (await res.json()) as { messageId: string };
    expect(payload.messageId).toBe('mock-brevo-1');
    expect(getInterceptedUnmatchedRequests()).toEqual([]);
  });

  it('MSW 3/4: re-enforces fail-closed blocking on Brevo URL after afterEach resetHandlers()', async () => {
    const brevoUrl = 'https://api.brevo.com/v3/smtp/email';
    await expect(
      fetch(brevoUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject: 'After Reset' }),
      }),
    ).rejects.toThrow();

    expect(getInterceptedUnmatchedRequests()).toEqual([
      { method: 'POST', url: brevoUrl },
    ]);
  });

  it('MSW 4/4: blocks another unmatched external URL cleanly without duplicate handler side-effects', async () => {
    const turnstileUrl = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
    await expect(
      fetch(turnstileUrl, {
        method: 'POST',
        body: 'secret=test&response=test',
      }),
    ).rejects.toThrow();

    expect(getInterceptedUnmatchedRequests()).toEqual([
      { method: 'POST', url: turnstileUrl },
    ]);
  });
});
