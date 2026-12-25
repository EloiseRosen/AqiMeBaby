import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Keep the local REACT_APP_URL override and browser Maps configuration.
  envPrefix: 'REACT_APP_',
  server: {
    port: 3000,
    proxy: { '/api': 'http://localhost:3001' },
  },
  build: {
    // The backend serves ../frontend/build.
    outDir: 'build',
  },
});
