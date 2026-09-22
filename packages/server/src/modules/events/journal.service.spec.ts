import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { expandPermissions, JOURNAL_PAGE_SIZE } from '@reflex/shared';
import type { PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { AuditWriter } from '../audit/audit.writer';
import { JournalRepository } from './journal.repository';
import { JournalService } from './journal.service';

/**
 * Integration: реальная (изолированная) БД — проверяются инварианты,
 * которые на моке Prisma были бы неотличимы от простого findMany
 * (фильтрация по правам, keyset без дублей/пропусков, дефолтный период).
 */
describe('JournalService', () => {
  let prisma: PrismaClient;
  let database: IsolatedPrisma;
  let audit: AuditWriter;
  let service: JournalService;

  beforeAll(async () => {
    database = await createIsolatedPrisma('journal-service');
    prisma = database.prisma;
    audit = new AuditWriter();
    service = new JournalService(prisma as never, new JournalRepository());
  });

  afterAll(async () => {
    await database?.close();
  });

  afterEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.device.deleteMany();
    await prisma.user.deleteMany();
  });

  async function writeEvent(
    type: Parameters<AuditWriter['write']>[1]['type'],
    overrides: Partial<Parameters<AuditWriter['write']>[1]> = {},
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await audit.write(tx, { type, actor: null, ...overrides });
    });
  }

  // journal.view сам по себе не покрывает ни один тип события — видимость
  // конкретных типов задаёт их собственный requiredPermission (шаг 34).
  // Поэтому «оператор журнала» в тестах ниже — это journal.view плюс то
  // доменное право, которое требует проверяемый тип.
  const journalOnly = expandPermissions(['journal.view']);
  const journalAndUsers = expandPermissions(['journal.view', 'users.view']);
  const journalAndDevices = expandPermissions(['journal.view', 'devices.view']);

  it('без users.view события user.* не попадают в выдачу — журнал.view один не открывает всё', async () => {
    await writeEvent('user.created', { params: { login: 'x' } });

    const page = await service.getPage({ cursor: undefined }, journalOnly);

    expect(page.items).toHaveLength(0);
  });

  it('с users.view события user.* видны', async () => {
    await writeEvent('user.created', { params: { login: 'x' } });

    const page = await service.getPage({ cursor: undefined }, journalAndUsers);

    expect(page.items.map((item) => item.type)).toContain('user.created');
  });

  it('запрос без явного периода не возвращает событие старше суток по умолчанию', async () => {
    await insertRaw(new Date(Date.now() - 48 * 60 * 60_000), 'system.started');
    await insertRaw(new Date(), 'system.started');

    const page = await service.getPage({ cursor: undefined }, journalAndUsers);

    expect(page.items).toHaveLength(1);
  });

  it('диапазон дат работает поверх партиций (текущий и следующий месяц)', async () => {
    const thisMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 5));
    const nextMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 5));
    await insertRaw(thisMonth, 'system.started');
    await insertRaw(nextMonth, 'system.started');

    const page = await service.getPage(
      { from: thisMonth.toISOString(), to: nextMonth.toISOString(), cursor: undefined },
      journalAndUsers,
    );

    expect(page.items).toHaveLength(2);
  });

  it('keyset-пагинация не пропускает и не дублирует записи', async () => {
    const base = Date.now();
    for (let i = 0; i < JOURNAL_PAGE_SIZE + 5; i++) {
      await insertRaw(new Date(base - i * 1000), 'system.started');
    }

    const firstPage = await service.getPage({ cursor: undefined }, journalAndUsers);
    expect(firstPage.items).toHaveLength(JOURNAL_PAGE_SIZE);
    expect(firstPage.nextCursor).not.toBeNull();

    const cursor = firstPage.nextCursor;
    if (!cursor) throw new Error('nextCursor не должен быть null');

    const secondPage = await service.getPage(
      { cursor: { occurredAt: cursor.occurredAt, id: cursor.id } },
      journalAndUsers,
    );

    const allIds = [...firstPage.items, ...secondPage.items].map((item) => item.id);
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(secondPage.items).toHaveLength(5);
  });

  it('событие с удалённым устройством отдаётся со снапшотом имени и deviceId = null', async () => {
    const device = await prisma.device.create({ data: { name: `Турникет-${Date.now()}` } });

    await writeEvent('device.deleted', {
      target: { device: { id: device.id, name: device.name } },
      params: { name: device.name },
    });

    await prisma.device.delete({ where: { id: device.id } });

    const page = await service.getPage({ cursor: undefined }, journalAndDevices);

    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.deviceId).toBeNull();
    expect(page.items[0]?.deviceNameSnapshot).toBe(device.name);
  });

  async function insertRaw(occurredAt: Date, type: string): Promise<void> {
    await prisma.$executeRaw`
      INSERT INTO "events" (id, occurred_at, type, summary)
      VALUES (${crypto.randomUUID()}, ${occurredAt}, ${type}, 'тест')
    `;
  }
});
