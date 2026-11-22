import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.VITE_DEV_BACKEND || 'http://127.0.0.1:8000';
  const proxy = {
    '/api': { target, changeOrigin: true },
    '/ws': { target: target.replace(/^http/, 'ws'), ws: true },
  };
  return {
    plugins: [react()],
    // host: true — dev-сервер доступен с телефона в той же Wi-Fi сети (http://<IP компьютера>:5173)
    server: { host: true, port: 5173, proxy },
    preview: { host: true, port: 4173, proxy },
    build: {
      outDir: 'dist',
      sourcemap: false,
      target: 'es2020',
      rollupOptions: {
        output: {
          // библиотеки отдельно: при обновлении кода сайта браузер не скачивает их заново
          manualChunks: { react: ['react', 'react-dom'], charts: ['lightweight-charts'] },
        },
      },
    },
  };
});
