import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../generated/prisma/client';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../testing/e2e-database';
import { expectRejects } from '../../testing/expect-rejects';
import { AuditWriter } from '../audit/audit.writer';
import { EventsPartitionService } from './events-partition.service';

/**
 * Integration: инварианты таблицы access_events (шаг 98, ADR-0015) на
 * реальной БД. Писать в неё будет приём событий (шаг 100) — здесь проверяется
 * то, на что он опирается: PK как дедупликация, отсутствие FK, CHECK-и,
 * границы партиций по UTC при любом поясе процесса.
 */
describe('access_events', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;

  beforeAll(async () => {
    database = await createIsolatedPrisma('access-events-table');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  function row(overrides: Partial<Parameters<PrismaClient['accessEvent']['create']>[0]['data']> = {}) {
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

  describe('дедупликация', () => {
    it('повторно прочитанная страница не даёт дублей: PK (device_id, serial_no, occurred_at) + skipDuplicates', async () => {
      const deviceId = crypto.randomUUID();
      const occurredAt = new Date();
      const page = [1n, 2n, 3n].map((serialNo) => row({ deviceId, serialNo, occurredAt }));

      const first = await prisma.accessEvent.createMany({ data: page, skipDuplicates: true });
      // Страница прочитана ещё раз (курсор не успел сдвинуться) плюс одно новое событие.
      const second = await prisma.accessEvent.createMany({
        data: [...page, row({ deviceId, serialNo: 4n, occurredAt })],
        skipDuplicates: true,
      });

      expect(first.count).toBe(3);
      expect(second.count).toBe(1);
      expect(await prisma.accessEvent.count({ where: { deviceId } })).toBe(4);
    });

    it('тот же serial_no с другим временем — отдельная строка: журнал устройства сброшен, новая эпоха', async () => {
      const deviceId = crypto.randomUUID();
      await prisma.accessEvent.createMany({
        data: [
          row({ deviceId, serialNo: 1n, occurredAt: new Date(Date.now() - 60_000) }),
          row({ deviceId, serialNo: 1n, occurredAt: new Date() }),
        ],
      });

      expect(await prisma.accessEvent.count({ where: { deviceId } })).toBe(2);
    });

    it('тот же serial_no на другом устройстве — отдельная строка', async () => {
      const occurredAt = new Date();
      await prisma.accessEvent.createMany({ data: [row({ occurredAt }), row({ occurredAt })] });

      expect(await prisma.accessEvent.count({ where: { occurredAt } })).toBe(2);
    });
  });

  describe('без внешних ключей', () => {
    it('строка ссылается на несуществующие устройство, сотрудника и подразделение — вставка проходит', async () => {
      // Приём событий не должен падать на проверке ссылок: устройство могли
      // удалить, пока шла страница, сотрудника — стереть задолго до прохода.
      const data = row({ personaId: crypto.randomUUID(), departmentId: crypto.randomUUID() });
      await prisma.accessEvent.create({ data });

      expect(await prisma.accessEvent.count({ where: { deviceId: data.deviceId } })).toBe(1);
    });

    it('удаление устройства не трогает его проходы, а курсор удаляет', async () => {
      const device = await prisma.device.create({ data: { name: `Удаляемое ${crypto.randomUUID()}` } });
      await prisma.deviceEventCursor.create({ data: { deviceId: device.id, lastSerialNo: 3_000_000_000n } });
      await prisma.accessEvent.create({ data: row({ deviceId: device.id }) });

      await prisma.device.delete({ where: { id: device.id } });

      expect(await prisma.accessEvent.count({ where: { deviceId: device.id } })).toBe(1);
      expect(await prisma.deviceEventCursor.count({ where: { deviceId: device.id } })).toBe(0);
    });
  });

  describe('ограничения', () => {
    it('направление — только 1 (вход) или 2 (выход)', async () => {
      await prisma.accessEvent.create({ data: row({ direction: 1 }) });
      await prisma.accessEvent.create({ data: row({ direction: 2 }) });
      await prisma.accessEvent.create({ data: row({ direction: null }) });
      await expectRejects(() => prisma.accessEvent.create({ data: row({ direction: 3 }) }));
    });

    it('кадр — sha256 в 64 hex-символа нижнего регистра', async () => {
      await prisma.accessEvent.create({ data: row({ pictureSha256: 'a'.repeat(64) }) });
      await expectRejects(() => prisma.accessEvent.create({ data: row({ pictureSha256: 'A'.repeat(64) }) }));
    });

    it('курсор: эпоха с 1, номер не отрицательный', async () => {
      const device = await prisma.device.create({ data: { name: `Курсор ${crypto.randomUUID()}` } });
      const cursor = await prisma.deviceEventCursor.create({ data: { deviceId: device.id } });
      expect(cursor.epoch).toBe(1);
      expect(cursor.lastSerialNo).toBe(0n);

      await expectRejects(() =>
        prisma.deviceEventCursor.update({ where: { deviceId: device.id }, data: { epoch: 0 } }),
      );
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

      const partitions = new EventsPartitionService(
        prisma as never,
        new DomainEventsService(),
        new AuditWriter(),
        { poke: () => {} },
        3_600_000,
        365,
        0,
      );
      await partitions.ensurePartitionsFor('access_events', [occurredAt]);

      const data = row({ occurredAt, receivedAt: occurredAt });
      await prisma.accessEvent.createMany({ data: [data] });

      const [stored] = await prisma.$queryRaw<Array<{ partition: string; utc: string }>>`
        SELECT tableoid::regclass::text AS partition, to_char(occurred_at, 'YYYY-MM-DD HH24:MI:SS') AS utc
        FROM "access_events" WHERE device_id = ${data.deviceId}::uuid
      `;
      expect(stored).toEqual({ partition: 'access_events_2026_10', utc: '2026-10-31 22:30:00' });
      const read = await prisma.accessEvent.findFirstOrThrow({ where: { deviceId: data.deviceId } });
      expect(read.occurredAt.toISOString()).toBe('2026-10-31T22:30:00.000Z');
    });
  });
});
