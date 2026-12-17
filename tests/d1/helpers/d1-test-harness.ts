import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

let migrationsApplied = false;

export async function ensureLocalD1Migrated(): Promise<void> {
  if (!env.TEST_MIGRATIONS || env.TEST_MIGRATIONS.length === 0) {
    throw new Error('TEST_MIGRATIONS binding is missing in Vitest D1 test environment');
  }

  if (!migrationsApplied) {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    migrationsApplied = true;
  }
}

export async function cleanupTransientD1Tables(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM audit_logs'),
    env.DB.prepare('DELETE FROM security_events'),
    env.DB.prepare('DELETE FROM user_bans'),
    env.DB.prepare('DELETE FROM ip_bans'),
    env.DB.prepare('DELETE FROM password_resets'),
    env.DB.prepare('DELETE FROM sessions'),
    env.DB.prepare('DELETE FROM rate_limits'),
    env.DB.prepare('DELETE FROM user_admin_roles'),
    env.DB.prepare('DELETE FROM user_profiles'),
    env.DB.prepare('DELETE FROM notification_preferences'),
    env.DB.prepare('DELETE FROM system_settings'),
    env.DB.prepare('DELETE FROM users'),
  ]);
}

export function createUniqueTestId(): string {
  return crypto.randomUUID();
}

export function createUniqueTestEmail(prefix = 'd1test'): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}@gmail.com`;
}
