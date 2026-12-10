/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Build identity (shown in the footer; lets tests prove a new build loaded).
const BUILD_ID = process.env.VITE_BHQ_BUILD_ID ?? new Date().toISOString();

// Content-Security-Policy is injected for production builds only
// (the dev server needs inline scripts for hot reload).
const csp: Plugin = {
  name: 'bhq-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const policy = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "connect-src 'self'",
      "worker-src 'self'",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'none'",
    ].join('; ');
    return html.replace('<!--CSP-->', `<meta http-equiv="Content-Security-Policy" content="${policy}">`);
  },
};

export default defineConfig({
  base: './',
  define: { __BHQ_BUILD__: JSON.stringify(BUILD_ID) },
  plugins: [
    react(),
    csp,
    VitePWA({
      registerType: 'prompt',          // never auto-reload: user taps "Update"
      injectRegister: null,            // we register from React (src/pwa)
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Basketball HQ',
        short_name: 'Hoops HQ',
        description: 'Private basketball training and shooting tracker. Data stays on this device.',
        theme_color: '#0B0B0D',
        background_color: '#0B0B0D',
        display: 'standalone',
        orientation: 'portrait',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Static app files only. No runtime caching, no data, no IndexedDB.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        runtimeCaching: [],
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
        skipWaiting: false,
        clientsClaim: false,
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
    setupFiles: ['tests/unit/setup.ts'],
  },
});
