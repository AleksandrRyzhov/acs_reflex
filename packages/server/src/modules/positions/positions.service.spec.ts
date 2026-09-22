import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectAppException } from '../../testing/expect-app-exception';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { PositionsRepository } from './positions.repository';
import { PositionsService } from './positions.service';

/**
 * Интеграционный тест: реальная БД, Prisma не мокается — проверяется
 * уникальный индекс имени должности.
 */
describe('PositionsService', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let positionsService: PositionsService;
  let database: IsolatedPrisma;
  let actor: User;

  beforeAll(async () => {
    database = await createIsolatedPrisma('positions-service');
    prisma = database.prisma;
    const domainEvents = new DomainEventsService();
    const repository = new PositionsRepository();
    const outbox: OutboxPoker = { poke: () => undefined };
    positionsService = new PositionsService(prisma as never, repository, new AuditWriter(), domainEvents, outbox);

    actor = await prisma.user.create({
      data: {
        login: `actor-positions-${Date.now()}`,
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
    await prisma.position.deleteMany();
  });

  it('создание записывает должность, событие position.created с entityType/entityId и запись в outbox', async () => {
    const created = await positionsService.create({ name: `Охранник-${Date.now()}` }, actor);

    expect(created.name.startsWith('Охранник-')).toBe(true);
    expect(await prisma.position.count()).toBe(1);

    const event = await prisma.event.findFirstOrThrow({ where: { type: 'position.created' } });
    expect(event.entityType).toBe('position');
    expect(event.entityId).toBe(created.id);
    expect(event.actorUserId).toBe(actor.id);
    expect(await prisma.eventOutbox.count({ where: { eventId: event.id } })).toBe(1);
  });

  it('дубль названия отклоняется с position.nameTaken, в fieldErrors.name есть текст', async () => {
    const name = `Дубль-${Date.now()}`;
    await positionsService.create({ name }, actor);

    await expectAppException(positionsService.create({ name }, actor), 'position.nameTaken');

    try {
      await positionsService.create({ name }, actor);
    } catch (error) {
      const appError = error as { fieldErrors?: Record<string, string> };
      expect(appError.fieldErrors?.name).toBeTruthy();
    }
  });

  it('переименование записывает position.updated; сохранение без изменений событий не пишет', async () => {
    const position = await positionsService.create({ name: `Было-${Date.now()}` }, actor);

    const newName = `Стало-${Date.now()}`;
    await positionsService.update(position.id, { name: newName }, actor);
    expect(await prisma.event.count({ where: { type: 'position.updated' } })).toBe(1);

    await positionsService.update(position.id, { name: newName }, actor);
    expect(await prisma.event.count({ where: { type: 'position.updated' } })).toBe(1);
  });

  it('удаление должности: строки нет, событие position.deleted записано', async () => {
    const name = `Удаляемая-${Date.now()}`;
    const position = await positionsService.create({ name }, actor);

    await positionsService.remove(position.id, actor);

    expect(await prisma.position.findUnique({ where: { id: position.id } })).toBeNull();
    const event = await prisma.event.findFirstOrThrow({ where: { type: 'position.deleted' } });
    expect(event.entityId).toBe(position.id);
  });
});
