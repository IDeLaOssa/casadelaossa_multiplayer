import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Las páginas de dev/ (bancos de pruebas del ajedrez, del air hockey, del fútbol sala, del baloncesto y de las carreras) solo se sirven con
// `npm run dev`; el build de producción (dist/) lleva únicamente index.html,
// salvo con `vite build --mode development`.
export default defineConfig(({ mode }) => ({
  base: '/casadelaossa_multiplayer/',
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        ...(mode === 'development'
          ? {
              chess: resolve(import.meta.dirname, 'dev/chess.html'),
              airhockey: resolve(import.meta.dirname, 'dev/airhockey.html'),
              futsal: resolve(import.meta.dirname, 'dev/futsal.html'),
              basketball: resolve(import.meta.dirname, 'dev/basketball.html'),
              racing: resolve(import.meta.dirname, 'dev/racing.html'),
            }
          : {}),
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['tests/setup.ts'],
    exclude: ['tests/rules/**', 'node_modules/**'],
  },
}));
