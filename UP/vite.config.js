import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        admin: resolve(__dirname, 'admin.html'),
        adminPermissions: resolve(__dirname, 'admin-permissions.html'),
        tracking: resolve(__dirname, 'tracking.html'),
        download: resolve(__dirname, 'download.html'),
        downloadCenter: resolve(__dirname, 'download-center.js'),
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        secure: false,
      },
      '/trackingbot/socket.io': {
        target: 'ws://localhost:3000',
        ws: true,
      },
    },
  },
});
