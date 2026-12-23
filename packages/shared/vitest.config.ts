import { defineConfig, mergeConfig } from 'vitest/config';

import { raddProject } from '@radd/config/vitest';

// Money and billing must stay at 95% lines and branches or above (TESTING §2).
export default mergeConfig(
  raddProject({ name: 'shared' }),
  defineConfig({
    test: {
      coverage: {
        provider: 'v8',
        include: ['src/money/**/*.ts', 'src/billing/**/*.ts'],
        exclude: ['**/*.test.ts', '**/index.ts'],
        thresholds: { lines: 95, branches: 95, functions: 95, statements: 95 },
      },
    },
  }),
);
