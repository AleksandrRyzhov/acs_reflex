import { RequestMethod, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { IncomingMessage, ServerResponse } from 'node:http';
import cookieParser from 'cookie-parser';

/**
 * Настройка приложения после создания — общая для боевого сервера
 * (main.ts) и e2e-тестов (testing/e2e-app.ts). Раньше это копировалось
 * в main.ts и в каждую e2e-спеку по отдельности, и тестовое приложение
 * могло незаметно разойтись с боевым.
 */
export function configureApp(app: INestApplication): void {
  // В production перед сервером стоит nginx на той же машине
  // (deploy/nginx/nginx.conf). Без доверия к нему `request.ip` у всех был бы
  // 127.0.0.1: лимит входов (шаг 24) стал бы общим на всех операторов —
  // пять ошибок одного блокировали бы вход всем, — а `request.secure` был бы
  // false за HTTPS. Доверяем только loopback: X-Forwarded-* от любого другого
  // адреса игнорируются, а nginx заголовок не дописывает, а перезаписывает
  // ($remote_addr), так что клиент свой адрес подставить не может.
  (app as NestExpressApplication).set('trust proxy', 'loopback');

  // Cookie сессии подписывать не нужно: значение — случайный токен,
  // подделать его нельзя, а хранится в БД только хэш (см. AuthService).
  app.use(cookieParser());

  // ZKTeco Push (ADR-0053): терминал шлёт `application/push` на `/iclock/*` —
  // тело читаем сырой строкой (без JSON-парсера Nest). Без новой зависимости.
  app.use('/iclock', readIclockBody);

  // Префикс /api — весь остальной путь nginx отдаёт под статику клиента.
  // `/iclock/*` вне префикса: так в документации Push и настраивается терминал.
  app.setGlobalPrefix('api', {
    exclude: [
      { path: 'iclock', method: RequestMethod.ALL },
      { path: 'iclock/(.*)', method: RequestMethod.ALL },
    ],
  });
}

const ICLOCK_BODY_LIMIT = 16 * 1024 * 1024;

function readIclockBody(req: IncomingMessage & { body?: unknown; method?: string }, res: ServerResponse, next: (err?: unknown) => void): void {
  const method = req.method ?? 'GET';
  if (method === 'GET' || method === 'HEAD') {
    next();
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > ICLOCK_BODY_LIMIT) {
      res.statusCode = 413;
      res.end();
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    req.body = Buffer.concat(chunks).toString('utf8');
    next();
  });
  req.on('error', next);
}
