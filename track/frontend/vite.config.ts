import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  server: { proxy: { '/api': 'http://localhost:4000' } },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'DashTrack',
        short_name: 'DashTrack',
        theme_color: '#14201c',
        background_color: '#f2f4f3',
        display: 'standalone',
        // Replace with 192/512 PNGs for full installability on all Android browsers.
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      // App shell is cached; /api calls always go to the network (offline writes are handled by the outbox).
      workbox: { navigateFallbackDenylist: [/^\/api/] },
    }),
  ],
});
