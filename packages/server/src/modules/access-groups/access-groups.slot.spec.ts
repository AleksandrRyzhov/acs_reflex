import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { PrismaClient, User } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import type { OutboxPoker } from '../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectAppException } from '../../testing/expect-app-exception';
import { AuditWriter } from '../audit/audit.writer';
import { PasswordService } from '../auth/password.service';
import { DevicesRepository } from '../devices/devices.repository';
import { SchedulesRepository } from '../schedules/schedules.repository';
import { AccessGroupsRepository } from './access-groups.repository';
import { AccessGroupsService } from './access-groups.service';
import { expectRejects } from '../../testing/expect-rejects';

/**
 * Интеграционные тесты лимита групп доступа (шаг 55): реальная БД,
 * Prisma не мокается — проверяются ограничения БД (`slot` + CHECK + unique)
 * и назначение наименьшего свободного номера, включая гонки.
 */
describe('AccessGroupsService — лимит 128 (slot)', () => {
  let prisma: PrismaClient;
  const passwordService = new PasswordService();
  let service: AccessGroupsService;
  let database: IsolatedPrisma;
  let actor: User;

  beforeAll(async () => {
    database = await createIsolatedPrisma('access-groups-slot');
    prisma = database.prisma;
    const domainEvents = new DomainEventsService();
    const outbox: OutboxPoker = { poke: () => undefined };
    service = new AccessGroupsService(
      prisma as never,
      new AccessGroupsRepository(),
      new DevicesRepository(),
      new SchedulesRepository(),
      new AuditWriter(),
      domainEvents,
      outbox,
    );

    actor = await prisma.user.create({
      data: {
        login: `actor-access-groups-slot-${Date.now()}`,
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

  beforeEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.accessGroupItem.deleteMany();
    await prisma.accessGroup.deleteMany();
  });

  async function fillAllSlots(): Promise<void> {
    await prisma.accessGroup.createMany({
      data: Array.from({ length: 128 }, (_, index) => ({
        name: `Заполнение-${index + 1}-${Date.now()}`,
        slot: index + 1,
      })),
    });
  }

  it('129-я группа доступа отклоняется', async () => {
    await fillAllSlots();

    await expectAppException(
      service.create({ name: `Лишняя-${Date.now()}`, description: null, items: [] }, actor),
      'accessGroup.limitReached',
    );
  });

  it('БД не допускает номер группы вне 1..128', async () => {
    await expectRejects(async () => {
      await prisma.accessGroup.create({ data: { name: `Вне-диапазона-${Date.now()}`, slot: 129 } });
    });

    await expectRejects(async () => {
      await prisma.accessGroup.create({ data: { name: `Ноль-${Date.now()}`, slot: 0 } });
    });
  });

  it('номер группы уникален', async () => {
    await prisma.accessGroup.create({ data: { name: `Первая-${Date.now()}`, slot: 1 } });

    await expectRejects(async () => {
      await prisma.accessGroup.create({ data: { name: `Дубль-номера-${Date.now()}`, slot: 1 } });
    });
  });

  it('удаление освобождает номер: из полной таблицы удалили slot=5 — новая группа получает 5', async () => {
    await fillAllSlots();
    const freed = await prisma.accessGroup.findFirstOrThrow({ where: { slot: 5 } });
    await prisma.accessGroup.delete({ where: { id: freed.id } });

    const created = await service.create({ name: `Освобождённый-${Date.now()}`, description: null, items: [] }, actor);

    const stored = await prisma.accessGroup.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.slot).toBe(5);
  });

  it('параллельные создания получают разные номера', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        service.create({ name: `Параллельная-${index}-${Date.now()}`, description: null, items: [] }, actor),
      ),
    );

    const stored = await prisma.accessGroup.findMany({
      where: { id: { in: results.map((group) => group.id) } },
      select: { slot: true },
    });
    const slots = stored.map((group) => group.slot).sort((a, b) => a - b);
    expect(slots).toEqual([...new Set(slots)]);
    expect(slots).toHaveLength(5);
  });

  it('изменение группы номер не меняет', async () => {
    const created = await service.create({ name: `Исходная-${Date.now()}`, description: null, items: [] }, actor);
    const before = await prisma.accessGroup.findUniqueOrThrow({ where: { id: created.id } });

    await service.update(created.id, { name: `Переименована-${Date.now()}`, description: null, items: [] }, actor);

    const after = await prisma.accessGroup.findUniqueOrThrow({ where: { id: created.id } });
    expect(after.slot).toBe(before.slot);
  });
});
