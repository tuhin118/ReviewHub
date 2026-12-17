import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const currentDir = dirname(fileURLToPath(import.meta.url));
const migrationsDir = resolve(currentDir, './db/migrations');

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      main: './tests/d1/test-worker.ts',
      remoteBindings: false,
      miniflare: {
        compatibilityDate: '2026-11-01',
        d1Databases: {
          DB: 'reviewhub-test-local',
        },
        bindings: {
          ENVIRONMENT: 'production',
          APP_NAME: 'ReviewHub',
          APP_ORIGIN: 'https://reviewhub-8lg.pages.dev',
          TURNSTILE_SECRET_KEY: 'test_turnstile_secret_123456',
          PASSWORD_PEPPER: 'test_pepper_v1_0123456789abcdef',
          PASSWORD_PEPPER_V2: 'test_pepper_v2_fedcba9876543210',
          PASSWORD_PEPPER_ACTIVE_VERSION: 'p1',
          RATE_LIMIT_HMAC_SECRET: 'test_hmac_secret_v1_0123456789abcdef',
          RATE_LIMIT_ROTATION_ACTIVE: 'false',
          RATE_LIMIT_KEY_VERSION: 'k1',
          HMAC_ROTATION_BRIDGE_VERSION: 'bridge_v1',
          BREVO_API_KEY: 'test_brevo_api_key_not_real',
          EMAIL_FROM: 'noreply@reviewhub.example.invalid',
          EMAIL_FROM_NAME: 'ReviewHub',
          ADMIN_BOOTSTRAP_SECRET: 'test_admin_bootstrap_secret_012345',
          TEST_MIGRATIONS: await readD1Migrations(migrationsDir),
        },
      },
    })),
  ],
  test: {
    include: ['tests/d1/**/*.test.ts'],
    setupFiles: ['./tests/d1/setup/network-setup.ts'],
  },
});
