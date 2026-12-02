import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';

const PROD_CSP_CONTENT =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none';";

function normalizeBasePath(raw: string | undefined): string {
  if (raw === undefined) return './';
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '/') return '/';
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

function productionCspPlugin(): Plugin {
  return {
    name: 'production-csp-head-prepend',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: PROD_CSP_CONTENT,
          },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

export default defineConfig({
  base: normalizeBasePath(process.env.VITE_BASE_PATH),
  plugins: [react(), tailwindcss(), productionCspPlugin()],
  build: {
    modulePreload: {
      polyfill: false,
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'core',
          environment: 'node',
          include: ['src/__tests__/*.test.ts'],
          exclude: ['src/__tests__/*.dom.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'jsdom',
          setupFiles: ['fake-indexeddb/auto', 'src/__tests__/setupDom.ts'],
          include: ['src/__tests__/*.dom.test.ts', 'src/__tests__/*.test.tsx'],
        },
      },
    ],
  },
});
