import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Keep the REACT_APP_ prefix from Create React App so the existing
  // REACT_APP_URL setting (local .env and Heroku config var) keeps working.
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
