import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';

/**
 * Настройка приложения после создания — общая для боевого сервера
 * (main.ts) и e2e-тестов (testing/e2e-app.ts). Раньше это копировалось
 * в main.ts и в каждую e2e-спеку по отдельности, и тестовое приложение
 * могло незаметно разойтись с боевым.
 */
export function configureApp(app: INestApplication): void {
  // Cookie сессии подписывать не нужно: значение — случайный токен,
  // подделать его нельзя, а хранится в БД только хэш (см. AuthService).
  app.use(cookieParser());

  // Префикс /api — весь остальной путь nginx отдаёт под статику клиента.
  app.setGlobalPrefix('api');
}
