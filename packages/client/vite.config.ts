import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // В разработке запросы к /api уходят на NestJS.
      // В production ту же роль выполняет nginx (шаг 82),
      // поэтому клиент всегда ходит по относительным путям
      // и не знает адреса сервера.
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        // SSE не должен буферизоваться, иначе события
        // придут пачкой после закрытия соединения.
        ws: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    // Исходные карты нужны для разбора ошибок у заказчика,
    // но в отдельных файлах — чтобы не раздувать бандл.
    sourcemap: true,
  },
});
