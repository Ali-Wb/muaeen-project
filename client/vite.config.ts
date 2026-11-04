import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// The repository root holds the single .env; Vite exposes only VITE_* variables
// to the browser, so server secrets never reach it (NFR-17).
const envDir = '..';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, '');
  const apiPort = env.PORT || '3000';
  return {
    envDir,
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      // In development the browser calls /api on the Vite server, which forwards
      // REST, SSE and WebSocket traffic to the API process.
      proxy: {
        '/api': { target: `http://localhost:${apiPort}`, changeOrigin: true, ws: true },
      },
    },
    build: { outDir: 'dist', sourcemap: true },
  };
});
