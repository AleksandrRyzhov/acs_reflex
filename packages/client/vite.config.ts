import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { ensureDevTls } from './dev-tls.ts';

export default defineConfig(({ command }) => ({
  plugins: [react()],
  server: {
    port: 5173,
    // HTTPS и в разработке (шаг 229): иначе с телефона по адресу в сети нет
    // ни микрофона, ни звука терминала — браузер даёт их только по HTTPS.
    https:
      command === 'serve'
        ? (ensureDevTls(fileURLToPath(new URL('../../.cache/dev-tls', import.meta.url))) ?? undefined)
        : undefined,
    proxy: {
      // В разработке запросы к /api уходят на NestJS.
      // В production ту же роль выполняет nginx (шаг 82),
      // поэтому клиент всегда ходит по относительным путям
      // и не знает адреса сервера.
      '/api': {
        target: 'http://127.0.0.1:3000',
        // Host — как прислал браузер, как и у nginx ($http_host): по нему
        // CsrfGuard узнаёт свою страницу. С changeOrigin Host становился
        // 127.0.0.1:3000, и изменения со страницы, открытой по адресу в сети
        // (телефон, http://192.168.x.x:5173), отклонялись как с чужого сайта.
        changeOrigin: false,
        // X-Forwarded-Proto: https — сервер (trust proxy: loopback) видит схему
        // страницы, как за nginx: Origin `https://…:5173` совпадает со своим
        // адресом, cookie сессии — Secure.
        xfwd: true,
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
    // Библиотеки (React, Mantine, TanStack, Zod) — ~900 КБ одним файлом намеренно:
    // меняются редко и кэшируются; предупреждение о 500 КБ здесь не о чём.
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      output: {
        // Библиотеки — отдельным файлом: между выпусками он обычно не меняется
        // и остаётся в кэше браузера; страницы грузятся лениво (router.ts).
        codeSplitting: { groups: [{ name: 'vendor', test: /node_modules/ }] },
      },
    },
  },
}));
