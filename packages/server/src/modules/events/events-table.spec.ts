import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { Prisma, PrismaClient } from '../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';
import { EventsPartitionService } from './events-partition.service';

/**
 * Integration: инварианты единого журнала events (ADR-0023; события
 * терминала — шаг 98, ADR-0015) на реальной БД. Здесь проверяется то, на что
 * опираются приём событий и AuditWriter: уникальный ключ как дедупликация,
 * вид строки (CHECK events_kind), отсутствие FK, границы партиций по UTC при
 * любом поясе процесса.
 */
describe('events', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;

  beforeAll(async () => {
    database = await createIsolatedPrisma('events-table');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  /** Событие терминала — как его пишет приём (DeviceEventsRepository). */
  function terminalRow(overrides: Partial<Prisma.EventCreateManyInput> = {}): Prisma.EventCreateManyInput {
    return {
      deviceId: crypto.randomUUID(),
      serialNo: 1n,
      occurredAt: new Date(),
      deviceNameSnapshot: 'Проходная',
      major: 5,
      minor: 75,
      receivedAt: new Date(),
      ...overrides,
    };
  }

  /** Запись аудита — как её пишет AuditWriter. */
  function auditRow(overrides: Partial<Prisma.EventCreateManyInput> = {}): Prisma.EventCreateManyInput {
    return { type: 'device.connectionLost', summary: 'Потеряна связь с устройством Проходная', ...overrides };
  }

  describe('дедупликация', () => {
    it('повторно прочитанная страница не даёт дублей: уникальный (device_id, occurred_at, serial_no) + skipDuplicates', async () => {
      const deviceId = crypto.randomUUID();
      const occurredAt = new Date();
      const page = [1n, 2n, 3n].map((serialNo) => terminalRow({ deviceId, serialNo, occurredAt }));

      const first = await prisma.event.createMany({ data: page, skipDuplicates: true });
      // Страница прочитана ещё раз (курсор не успел сдвинуться) плюс одно новое событие.
      const second = await prisma.event.createMany({
        data: [...page, terminalRow({ deviceId, serialNo: 4n, occurredAt })],
        skipDuplicates: true,
      });

      expect(first.count).toBe(3);
      expect(second.count).toBe(1);
      expect(await prisma.event.count({ where: { deviceId } })).toBe(4);
    });

    it('тот же serial_no с другим временем — отдельная строка: журнал устройства сброшен, новая эпоха', async () => {
      const deviceId = crypto.randomUUID();
      await prisma.event.createMany({
        data: [
          terminalRow({ deviceId, serialNo: 1n, occurredAt: new Date(Date.now() - 60_000) }),
          terminalRow({ deviceId, serialNo: 1n, occurredAt: new Date() }),
        ],
      });

      expect(await prisma.event.count({ where: { deviceId } })).toBe(2);
    });

    it('тот же serial_no на другом устройстве — отдельная строка', async () => {
      const occurredAt = new Date();
      await prisma.event.createMany({ data: [terminalRow({ occurredAt }), terminalRow({ occurredAt })] });

      expect(await prisma.event.count({ where: { occurredAt } })).toBe(2);
    });

    it('записи аудита об одном устройстве в одну миллисекунду уникальностью не задеты: serial_no у них NULL', async () => {
      const deviceId = crypto.randomUUID();
      const occurredAt = new Date();
      await prisma.event.createMany({ data: [auditRow({ deviceId, occurredAt }), auditRow({ deviceId, occurredAt })] });

      expect(await prisma.event.count({ where: { deviceId } })).toBe(2);
    });
  });

  describe('вид строки: CHECK events_kind', () => {
    it('событие терминала без устройства, номера, кода или времени приёма не пишется', async () => {
      for (const missing of ['deviceId', 'serialNo', 'deviceNameSnapshot', 'major', 'minor', 'receivedAt'] as const) {
        await expectRejects(() => prisma.event.create({ data: terminalRow({ [missing]: null }) }));
      }
    });

    it('событие терминала с описанием аудита не пишется — описание берётся из каталога кодов', async () => {
      await expectRejects(() => prisma.event.create({ data: terminalRow({ summary: 'Проход' }) }));
    });

    it('запись аудита без описания не пишется', async () => {
      await expectRejects(() => prisma.event.create({ data: auditRow({ summary: null }) }));
    });

    it('запись аудита с номером или кодом терминала не пишется — строка либо одно, либо другое', async () => {
      await expectRejects(() => prisma.event.create({ data: auditRow({ serialNo: 1n }) }));
      await expectRejects(() => prisma.event.create({ data: auditRow({ major: 5, minor: 75 }) }));
    });

    it('у каждой строки свой порядковый номер — второй ключ сортировки ленты', async () => {
      const occurredAt = new Date();
      const audit = await prisma.event.create({ data: auditRow({ occurredAt }) });
      const terminal = await prisma.event.create({ data: terminalRow({ occurredAt }) });

      expect(terminal.id).toBeGreaterThan(audit.id);
    });
  });

  describe('без внешних ключей', () => {
    it('строка ссылается на несуществующие устройство, сотрудника, подразделение, оператора — вставка проходит', async () => {
      // Приём событий не должен падать на проверке ссылок: устройство могли
      // удалить, пока шла страница, сотрудника — стереть задолго до прохода.
      const terminal = terminalRow({ personaId: crypto.randomUUID(), departmentId: crypto.randomUUID() });
      await prisma.event.create({ data: terminal });
      await prisma.event.create({ data: auditRow({ actorUserId: crypto.randomUUID(), deviceId: terminal.deviceId }) });

      expect(await prisma.event.count({ where: { deviceId: terminal.deviceId } })).toBe(2);
    });

    it('удаление устройства не трогает его события, а курсор удаляет', async () => {
      const device = await prisma.device.create({ data: { name: `Удаляемое ${crypto.randomUUID()}` } });
      await prisma.deviceEventCursor.create({ data: { deviceId: device.id, lastSerialNo: 3_000_000_000n } });
      await prisma.event.create({ data: terminalRow({ deviceId: device.id }) });
      await prisma.event.create({ data: auditRow({ deviceId: device.id, deviceNameSnapshot: device.name }) });

      await prisma.device.delete({ where: { id: device.id } });

      expect(await prisma.event.count({ where: { deviceId: device.id } })).toBe(2);
      expect(await prisma.deviceEventCursor.count({ where: { deviceId: device.id } })).toBe(0);
    });
  });

  describe('ограничения', () => {
    it('направление — только 1 (вход) или 2 (выход)', async () => {
      await prisma.event.create({ data: terminalRow({ direction: 1 }) });
      await prisma.event.create({ data: terminalRow({ direction: 2 }) });
      await prisma.event.create({ data: terminalRow({ direction: null }) });
      await expectRejects(() => prisma.event.create({ data: terminalRow({ direction: 3 }) }));
    });

    it('курсор: эпоха с 1, номер не отрицательный', async () => {
      const device = await prisma.device.create({ data: { name: `Курсор ${crypto.randomUUID()}` } });
      const cursor = await prisma.deviceEventCursor.create({ data: { deviceId: device.id } });
      expect(cursor.epoch).toBe(1);
      expect(cursor.lastSerialNo).toBe(0n);

      await expectRejects(() => prisma.deviceEventCursor.update({ where: { deviceId: device.id }, data: { epoch: 0 } }));
      await expectRejects(() =>
        prisma.deviceEventCursor.update({ where: { deviceId: device.id }, data: { lastSerialNo: -1n } }),
      );
    });
  });

  // bun test идёт в UTC, а Pi — в поясе объекта: ошибки поясов в тестах
  // невидимы, пока пояс процесса не сменён (stage2-devices.md, «События устройств»).
  describe('TZ=Europe/Minsk', () => {
    const original = process.env.TZ;
    afterEach(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });

    it('событие в 01:30 1 ноября по Минску (22:30 UTC 31 октября) — в партиции октября, время не сдвигается', async () => {
      process.env.TZ = 'Europe/Minsk';
      // Смена пояса подействовала — иначе тест ничего не доказывает.
      const occurredAt = new Date(2026, 10, 1, 1, 30);
      expect(occurredAt.toISOString()).toBe('2026-10-31T22:30:00.000Z');

      await new EventsPartitionService(prisma as never, 3_600_000).ensurePartitionsFor([occurredAt]);

      const data = terminalRow({ occurredAt, receivedAt: occurredAt });
      await prisma.event.createMany({ data: [data] });

      const [stored] = await prisma.$queryRaw<Array<{ partition: string; utc: string }>>`
        SELECT tableoid::regclass::text AS partition, to_char(occurred_at, 'YYYY-MM-DD HH24:MI:SS') AS utc
        FROM "events" WHERE device_id = ${data.deviceId}::uuid
      `;
      expect(stored).toEqual({ partition: 'events_2026_10', utc: '2026-10-31 22:30:00' });
      const read = await prisma.event.findFirstOrThrow({ where: { deviceId: data.deviceId! } });
      expect(read.occurredAt.toISOString()).toBe('2026-10-31T22:30:00.000Z');
    });
  });
});
