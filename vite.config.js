import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        mainEn: resolve(__dirname, 'en/index.html'),
        admin: resolve(__dirname, 'admin.html'),
        adminPermissions: resolve(__dirname, 'admin-permissions.html'),
        download: resolve(__dirname, 'download.html'),
        platformAccess: resolve(__dirname, 'platform-access.html'),
        privacy: resolve(__dirname, 'privacy.html'),
        dataDeletion: resolve(__dirname, 'data-deletion.html'),
        terms: resolve(__dirname, 'terms.html'),
        platformAccessEn: resolve(__dirname, 'en/platform-access.html'),
        privacyEn: resolve(__dirname, 'en/privacy.html'),
        dataDeletionEn: resolve(__dirname, 'en/data-deletion.html'),
        termsEn: resolve(__dirname, 'en/terms.html'),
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
