import type { D1Migration } from '@cloudflare/vitest-plugin';
import type { Env } from '../../backend/types/env.ts';

declare module 'cloudflare:workers' {
  interface ProvidedEnv extends Env {
    TEST_MIGRATIONS?: D1Migration[];
  }
}
