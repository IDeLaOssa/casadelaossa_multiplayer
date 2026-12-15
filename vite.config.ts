import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/casadelaossa_multiplayer/',
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        chess: resolve(import.meta.dirname, 'dev/chess.html'),
      },
    },
  },
  test: {
    environment: 'jsdom',
    exclude: ['tests/rules/**', 'node_modules/**'],
  },
});
