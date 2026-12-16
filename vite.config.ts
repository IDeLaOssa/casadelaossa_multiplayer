import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Las páginas de dev/ (banco de pruebas del ajedrez) solo se sirven con
// `npm run dev`; el build de producción (dist/) lleva únicamente index.html,
// salvo con `vite build --mode development`.
export default defineConfig(({ mode }) => ({
  base: '/casadelaossa_multiplayer/',
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        ...(mode === 'development' ? { chess: resolve(import.meta.dirname, 'dev/chess.html') } : {}),
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['tests/setup.ts'],
    exclude: ['tests/rules/**', 'node_modules/**'],
  },
}));
