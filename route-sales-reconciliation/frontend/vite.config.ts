import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: false,
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Route Sales and Cash Reconciliation System',
        short_name: 'Route Sales',
        description: 'Route Sales and Cash Reconciliation System for Dashen Brewery Company',
        start_url: '/',
        scope: '/',
        theme_color: '#14201c',
        background_color: '#f2f4f3',
        display: 'standalone',
        // Replace with 192/512 PNGs for full installability on all Android browsers.
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      // App shell is cached; /api calls always go to the network (offline writes are handled by the outbox).
      workbox: { navigateFallback: '/index.html', navigateFallbackDenylist: [/^\/api/] },
    }),
  ],
});
