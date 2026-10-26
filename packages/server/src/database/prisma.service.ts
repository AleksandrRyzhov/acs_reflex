import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { waitForDatabase } from './database-readiness';
import { SerialPrismaPg } from './serial-prisma-pg';
import { AppConfigService } from '../config/app-config.service';
import { PrismaClient } from '../../generated/prisma/client';

/**
 * Сколько ждать запуска Postgres при старте сервера. После загрузки Pi база
 * в Docker поднимается дольше сервера, а после отключения питания ещё и
 * восстанавливается — на SD-карте это десятки секунд.
 */
const DATABASE_WAIT_TIMEOUT_MS = 120_000;
const DATABASE_WAIT_INTERVAL_MS = 1_000;

/**
 * Имя схемы из строки подключения.
 *
 * Берётся из `?schema=`, а при его отсутствии — из `options=-c search_path=`,
 * которым схему задают e2e-спеки. По умолчанию public.
 */
function schemaFromUrl(url: string): string {
  const params = new URL(url).searchParams;
  const explicit = params.get('schema');
  if (explicit) return explicit;

  const searchPath = params.get('options')?.match(/-c\s+search_path=([^\s,]+)/)?.[1];
  return searchPath ?? 'public';
}

/**
 * Клиент Prisma как провайдер NestJS.
 *
 * Соединение закрывается по сигналу остановки: при перезапуске
 * сервиса на проходной нельзя оборвать запись событий на середине.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: AppConfigService) {
    const url = config.databaseUrl;
    super({
      // Схему адаптеру нужно передать отдельно: строку подключения он
      // отдаёт драйверу pg, который про `?schema=` ничего не знает,
      // и без этой опции Prisma подставляет в запросы public.
      // В обычном запуске это тот же public, а e2e-спеки так получают
      // приватную схему на файл (src/testing/e2e-database.ts).
      // Размер пула — по профилю памяти (ADR-0039): каждое соединение — процесс Postgres.
      adapter: new SerialPrismaPg(
        { connectionString: url, max: config.memoryProfile.databasePoolSize },
        { schema: schemaFromUrl(url) },
      ),
    });
  }

  async onModuleInit(): Promise<void> {
    // Готовность проверяем запросом: соединение может оборваться и на нём.
    // Хуки остальных модулей идут после этого: им база уже отвечает.
    await waitForDatabase({
      probe: async () => {
        await this.$connect();
        await this.$queryRaw`SELECT 1`;
      },
      timeoutMs: DATABASE_WAIT_TIMEOUT_MS,
      intervalMs: DATABASE_WAIT_INTERVAL_MS,
      onWaiting: () => this.logger.warn(`Database is not ready yet, retrying for up to ${DATABASE_WAIT_TIMEOUT_MS / 1000} s`),
    });
    this.logger.log('Подключение к базе данных установлено');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
