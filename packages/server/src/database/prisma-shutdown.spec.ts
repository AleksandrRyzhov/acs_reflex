import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Global, Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppConfigService } from '../config/app-config.service';
import { createE2eDatabase, type E2eDatabase } from '../testing/e2e-database';
import { createTestAppConfig } from '../testing/test-app-config';
import { DatabaseModule } from './database.module';
import { PrismaService } from './prisma.service';

/**
 * Shutdown order (stage2-devices.md, «Эксплуатация»): workers finish their last
 * query in their own `onModuleDestroy`, and the database closes after all of
 * them — in `onApplicationShutdown`, which Nest calls after every
 * `onModuleDestroy`.
 *
 * A query after `$disconnect` does not fail: Prisma silently reconnects. So a
 * worker still running after `app.close()` keeps a live connection behind the
 * caller's back. In e2e runs that showed up as `deadlock detected`: the test
 * dropped its schema while the outbox dispatcher was still querying it.
 * Hence the test checks the order, not an error.
 */

/** What happened during shutdown, in order. */
const shutdownLog: string[] = [];

@Injectable()
class FinishingWorker implements OnModuleDestroy {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleDestroy(): Promise<void> {
    // A worker's last query that is still in flight when shutdown begins.
    await this.prisma.$queryRaw`SELECT 1 AS ok FROM pg_sleep(0.1)`;
    shutdownLog.push('worker finished');
  }
}

@Module({ imports: [DatabaseModule], providers: [FinishingWorker], exports: [FinishingWorker] })
class WorkerModule {}

describe('PrismaService: порядок остановки', () => {
  let database: E2eDatabase;

  beforeAll(async () => {
    database = await createE2eDatabase('prisma-shutdown');
  });

  afterAll(async () => {
    await database.drop();
  });

  it('база закрывается после того, как воркеры дописали последний запрос', async () => {
    const config = createTestAppConfig({ databaseUrl: database.databaseUrl, licensePublicKey: '' });

    @Global()
    @Module({ providers: [{ provide: AppConfigService, useValue: config }], exports: [AppConfigService] })
    class TestConfigModule {}

    @Module({ imports: [TestConfigModule, WorkerModule] })
    class RootModule {}

    const moduleRef = await Test.createTestingModule({ imports: [RootModule] }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    await app.init();

    const prisma = app.get(PrismaService);
    const disconnect = prisma.$disconnect.bind(prisma);
    prisma.$disconnect = async () => {
      shutdownLog.push('database disconnected');
      await disconnect();
    };

    await app.close();

    expect(shutdownLog).toEqual(['worker finished', 'database disconnected']);
  });
});
