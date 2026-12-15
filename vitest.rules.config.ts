import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/rules/**/*.test.ts'],
    env: { VITE_USE_EMULATORS: 'true' },
    testTimeout: 20000,
    fileParallelism: false,
  },
});
