import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'scripts/tests/**/*.test.ts',
      'server/test/**/*.test.ts',
      'shared/test/**/*.test.ts',
      'web/test/**/*.test.ts',
    ],
  },
});
