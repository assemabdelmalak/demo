import { next } from '@radd/config/eslint/next';

export default [
  ...next({ tsconfigRootDir: import.meta.dirname }),
  // Built from sw/sw.ts by scripts/build-sw.mjs (P3-T06); the source is linted instead.
  { ignores: ['public/sw.js'] },
];
