import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        admin: resolve(__dirname, 'admin.html'),
        adminPermissions: resolve(__dirname, 'admin-permissions.html'),
        download: resolve(__dirname, 'download.html'),
        platformAccess: resolve(__dirname, 'platform-access.html'),
        privacy: resolve(__dirname, 'privacy.html'),
        dataDeletion: resolve(__dirname, 'data-deletion.html'),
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
    },
  },
});
