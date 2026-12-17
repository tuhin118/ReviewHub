
import type { D1Migration } from '@cloudflare/vitest-plugin';
import type { Env as BackendEnv } from '../../backend/types/env.ts';

declare global {
  namespace Cloudflare {
    interface Env extends BackendEnv {
      TEST_MIGRATIONS?: D1Migration[];
    }
  }
}

declare module 'cloudflare:workers' {
  interface ProvidedEnv extends BackendEnv {
    TEST_MIGRATIONS?: D1Migration[];
  }
}

export {};
