import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.VITE_TB_HOST || 'https://thingsboard.cloud';
  // Proxy /api (REST + WebSocket) ke ThingsBoard supaya browser tidak terkena CORS.
  // TLS tetap diverifikasi (secure: true).
  const proxy = { '/api': { target, changeOrigin: true, ws: true, secure: true } };
  return {
    plugins: [react()],
    server: { proxy },
    preview: { proxy },
    test: { environment: 'node' },
  };
});
