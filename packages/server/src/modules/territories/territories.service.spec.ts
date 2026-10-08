import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { isAppException, type ErrorCode } from '@reflex/shared';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { TerritoriesRepository } from './territories.repository';
import { TerritoriesService } from './territories.service';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяется
 * частичный уникальный индекс имени (только среди нескрытых, ADR-0025, п. 3).
 */
describe('TerritoriesService', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let territoriesService: TerritoriesService;
  const repository = new TerritoriesRepository();
  let database: IsolatedPrisma;
  let actor: User;

  beforeAll(async () => {
    database = await createIsolatedPrisma('territories-service');
    prisma = database.prisma;
    const outbox: OutboxPoker = { poke: () => undefined };
    territoriesService = new TerritoriesService(
      prisma as never,
      repository,
      new AuditWriter(),
      new DomainEventsService(),
      outbox,
    );

    actor = await prisma.user.create({
      data: {
        login: `actor-territories-${Date.now()}`,
        passwordHash: await passwordService.hash('Passw0rd!'),
        displayName: 'Тестовый актёр',
        isActive: true,
        isSuperadmin: true,
      },
    });
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.territory.deleteMany();
  });

  async function expectCode(run: () => unknown, code: ErrorCode): Promise<unknown> {
    const error = await expectRejects(run);
    expect(isAppException(error)).toBe(true);
    if (isAppException(error)) expect(error.code).toBe(code);
    return error;
  }

  it('имя зоны уникально среди нескрытых', async () => {
    await territoriesService.create({ name: 'Склад', description: null }, actor);

    const error = await expectCode(
      () => territoriesService.create({ name: 'Склад', description: null }, actor),
      'territory.nameTaken',
    );
    expect((error as { fieldErrors?: Record<string, string> }).fieldErrors?.name).toBeTruthy();

    // Индекс, а не проверка в сервисе: прямая вставка тоже отклоняется.
    await expectRejects(() => prisma.territory.create({ data: { name: 'Склад' } }));
  });

  it('имя скрытой зоны можно занять новой', async () => {
    const hidden = await territoriesService.create({ name: 'Склад', description: null }, actor);
    await territoriesService.remove(hidden.id, actor);

    const fresh = await territoriesService.create({ name: 'Склад', description: null }, actor);

    expect(fresh.id).not.toBe(hidden.id);
    expect(await prisma.territory.count({ where: { name: 'Склад' } })).toBe(2);
  });

  it('восстановление при занятом имени — territory.nameTaken', async () => {
    const hidden = await territoriesService.create({ name: 'Офис', description: null }, actor);
    await territoriesService.remove(hidden.id, actor);
    await territoriesService.create({ name: 'Офис', description: null }, actor);

    await expectCode(() => territoriesService.restore(hidden.id, actor), 'territory.nameTaken');

    expect((await territoriesService.get(hidden.id)).deleted).toBe(true);
    expect(await prisma.event.count({ where: { type: 'territory.restored' } })).toBe(0);
  });

  it('скрытая зона не попадает в список, но читается по id', async () => {
    const visible = await territoriesService.create({ name: 'Офис', description: null }, actor);
    const hidden = await territoriesService.create({ name: 'Серверная', description: 'Второй этаж' }, actor);
    await territoriesService.remove(hidden.id, actor);

    const list = await territoriesService.list({});
    expect(list.map((item) => item.id)).toEqual([visible.id]);

    const hiddenList = await territoriesService.list({ deleted: 'true' });
    expect(hiddenList.map((item) => item.id)).toEqual([hidden.id]);

    const read = await territoriesService.get(hidden.id);
    expect(read.deleted).toBe(true);
    expect(read.name).toBe('Серверная');
    expect(read.description).toBe('Второй этаж');

    // Скрытую не меняют и повторно не скрывают.
    await expectCode(
      () => territoriesService.update(hidden.id, { name: 'Другое', description: null }, actor),
      'territory.notFound',
    );
    await expectCode(() => territoriesService.remove(hidden.id, actor), 'territory.notFound');
  });

  it('сохранение без изменений не пишет событие', async () => {
    const territory = await territoriesService.create({ name: 'Офис', description: 'Первый этаж' }, actor);

    await territoriesService.update(territory.id, { name: 'Офис', description: 'Первый этаж' }, actor);
    expect(await prisma.event.count({ where: { type: 'territory.updated' } })).toBe(0);

    await territoriesService.update(territory.id, { name: 'Офис', description: null }, actor);
    expect(await prisma.event.count({ where: { type: 'territory.updated' } })).toBe(1);

    // Восстановление нескрытой — тоже без события.
    await territoriesService.restore(territory.id, actor);
    expect(await prisma.event.count({ where: { type: 'territory.restored' } })).toBe(0);
  });

  it('скрытие пишет territory.deleted с entityType territory и entityId номером', async () => {
    const territory = await territoriesService.create({ name: 'Склад', description: null }, actor);

    await territoriesService.remove(territory.id, actor);

    const row = await prisma.territory.findUniqueOrThrow({ where: { id: territory.id } });
    expect(row.deletedAt).not.toBeNull();

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'territory.deleted' } });
    expect(event.entityType).toBe('territory');
    expect(event.entityId).toBe(String(territory.id));
    expect(event.summary).toBe('Скрыта зона Склад');
    expect(event.actorUserId).toBe(actor.id);
    expect(await prisma.eventOutbox.count({ where: { eventId: event.id } })).toBe(1);

    await territoriesService.restore(territory.id, actor);
    const restored = await prisma.event.findFirstOrThrow({ where: { type: 'territory.restored' } });
    expect(restored.entityId).toBe(String(territory.id));
    expect((await territoriesService.get(territory.id)).deleted).toBe(false);
  });

  it('findNamesByIdsIncludingDeleted отдаёт скрытые с пометкой', async () => {
    const office = await territoriesService.create({ name: 'Офис', description: null }, actor);
    const store = await territoriesService.create({ name: 'Склад', description: null }, actor);
    await territoriesService.remove(store.id, actor);

    const names = await repository.findNamesByIdsIncludingDeleted(prisma as never, [
      office.id,
      store.id,
      store.id,
      2_000_000_000,
    ]);

    expect(names.size).toBe(2);
    expect(names.get(office.id)).toEqual({ name: 'Офис', deleted: false });
    expect(names.get(store.id)).toEqual({ name: 'Склад', deleted: true });
    expect((await repository.findNamesByIdsIncludingDeleted(prisma as never, [])).size).toBe(0);
  });
});
