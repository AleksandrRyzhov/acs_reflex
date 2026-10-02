import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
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

  // Префикс /api — весь остальной путь nginx отдаёт под статику клиента.
  app.setGlobalPrefix('api');
}
