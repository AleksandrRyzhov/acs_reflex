/**
 * Временный сниффер: слушает ВСЕ методы/пути на :3000 и печатает запросы.
 * Запуск: bun scripts/zkteco-push-sniffer.ts
 * Остановка: Ctrl+C
 */
const host = process.env.HOST ?? '0.0.0.0';
const port = Number(process.env.PORT ?? 3000);

let n = 0;

const server = Bun.serve({
  hostname: host,
  port,
  async fetch(req) {
    n += 1;
    const url = new URL(req.url);
    const chunks: Buffer[] = [];
    if (req.body) {
      const reader = req.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) chunks.push(Buffer.from(value));
      }
    }
    const bodyBuf = chunks.length > 0 ? Buffer.concat(chunks) : Buffer.alloc(0);
    const bodyText = bodyBuf.length > 0 ? bodyBuf.toString('utf8') : '';
    const headers: Record<string, string> = {};
    req.headers.forEach((value, key) => {
      headers[key] = value;
    });

    const stamp = new Date().toISOString();
    console.log('────────────────────────────────────────');
    console.log(`#${n} ${stamp}`);
    console.log(`${req.method} ${url.pathname}${url.search}`);
    console.log(`remote: ${server.requestIP(req)?.address ?? '?'}`);
    console.log('headers:', JSON.stringify(headers, null, 2));
    if (bodyBuf.length > 0) {
      console.log(`body (${bodyBuf.length} bytes):`);
      console.log(bodyText.length > 4000 ? `${bodyText.slice(0, 4000)}\n…[truncated]` : bodyText);
    } else {
      console.log('body: <empty>');
    }
    console.log('────────────────────────────────────────');

    // Типичный ответ Push-сервера — plain OK, чтобы терминал не уходил в backoff.
    return new Response('OK\n', {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=UTF-8' },
    });
  },
});

console.log(`ZKTeco push sniffer on http://${host}:${port}/  (all methods/paths)`);
console.log('Waiting for terminal…');
