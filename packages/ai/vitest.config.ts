import { defineConfig, mergeConfig } from 'vitest/config';

import { raddProject } from '@radd/config/vitest';

// The allergen safety code must stay at 95% lines and branches or above (CLAUDE §8).
export default mergeConfig(
  raddProject({ name: 'ai' }),
  defineConfig({
    test: {
      coverage: {
        provider: 'v8',
        include: ['src/safety/**/*.ts'],
        exclude: ['**/*.test.ts'],
        thresholds: { lines: 95, branches: 95, functions: 95, statements: 95 },
      },
    },
  }),
);
