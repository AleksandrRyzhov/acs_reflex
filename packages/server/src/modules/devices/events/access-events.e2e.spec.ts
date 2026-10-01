import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeAccessEventsCursor, type AccessEventEntry, type AccessEventsPage } from '@reflex/shared';
import type { Prisma } from '../../../../generated/prisma/client';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { EventsPartitionService } from '../../events/events-partition.service';
import { PassagePhotoStorage, passagePhotoKeyOfRow } from './passage-photo-storage';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * The journal of passages, `GET /access-events` (step 103; stage2 plan,
 * «Журнал проходов»). Rows are put into `access_events` directly — how they
 * get there is the ingestion's tests (device-events.e2e.spec.ts); here — what
 * the operator reads: filters, pages, names resolved on reading, rights.
 */
describe('Журнал проходов — GET /access-events (e2e)', () => {
  let e2e: E2eApp;
  let viewer: E2eClient;
  let photosDir: string;
  // Everything of this file happens within the last hour: the default period (a day) holds it.
  const base = Date.now() - HOUR;

  const ids = {} as {
    deviceA: string;
    deviceB: string;
    deletedDevice: string;
    parent: string;
    child: string;
    other: string;
    worker: string;
    childWorker: string;
    fired: string;
  };

  let serial = 0;
  function row(data: Partial<Prisma.AccessEventCreateManyInput> & { at: number }): Prisma.AccessEventCreateManyInput {
    const { at, ...rest } = data;
    serial += 1;
    return {
      deviceId: ids.deviceA,
      serialNo: BigInt(serial),
      occurredAt: new Date(at),
      deviceNameSnapshot: 'Проходная (снимок)',
      major: 5,
      minor: 0x4b,
      receivedAt: new Date(at),
      ...rest,
    };
  }

  async function insert(...rows: Prisma.AccessEventCreateManyInput[]): Promise<void> {
    await e2e.get(EventsPartitionService).ensurePartitionsFor('access_events', rows.map((r) => r.occurredAt as Date));
    await e2e.prisma.accessEvent.createMany({ data: rows });
  }

  beforeAll(async () => {
    photosDir = await mkdtemp(join(tmpdir(), 'reflex-e2e-access-events-'));
    e2e = await createE2eApp('access-events', { config: { passagePhotosDir: photosDir } });
    viewer = await e2e.operator(['accessEvents.view']);

    const prisma = e2e.prisma;
    ids.deviceA = (await prisma.device.create({ data: { name: 'Главный вход' } })).id;
    ids.deviceB = (await prisma.device.create({ data: { name: 'Склад' } })).id;
    // The id of a device deleted after its passages: rows keep only the snapshot.
    ids.deletedDevice = crypto.randomUUID();

    const parent = await prisma.department.create({ data: { name: 'Производство', parentId: null, depth: 0 } });
    const child = await prisma.department.create({ data: { name: 'Цех 1', parentId: parent.id, depth: 1 } });
    const other = await prisma.department.create({ data: { name: 'Бухгалтерия', parentId: null, depth: 0 } });
    Object.assign(ids, { parent: parent.id, child: child.id, other: other.id });

    const group = await prisma.accessGroup.create({ data: { name: 'Группа проходов', slot: 103 } });
    const persona = (lastName: string, departmentId: string) =>
      prisma.persona.create({
        data: {
          lastName,
          firstName: 'Иван',
          middleName: 'Петрович',
          searchName: `${lastName} иван петрович`.toLowerCase(),
          departmentId,
          accessGroupId: group.id,
        },
      });
    ids.worker = (await persona('Иванов', parent.id)).id;
    ids.childWorker = (await persona('Петров', child.id)).id;
    ids.fired = (await persona('Сидоров', other.id)).id;
    await prisma.persona.update({ where: { id: ids.fired }, data: { deletedAt: new Date() } });
  });

  afterAll(async () => {
    await e2e?.close();
    await rm(photosDir, { recursive: true, force: true });
  });

  const list = (query: Record<string, string> = {}) => viewer.get<AccessEventsPage>('/access-events', query);

  /** All pages of a query, following `nextCursor`. */
  async function all(query: Record<string, string>): Promise<AccessEventEntry[]> {
    const items: AccessEventEntry[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await list({ ...query, ...(cursor && { cursor }) });
      expect(res.status).toBe(200);
      items.push(...res.body.items);
      if (!res.body.nextCursor) return items;
      cursor = encodeAccessEventsCursor(res.body.nextCursor);
    }
    throw new Error('too many pages');
  }

  describe('права', () => {
    it('без accessEvents.view — 403, без сессии — 401; журнал действий (journal.view) права на проходы не даёт', async () => {
      const journal = await e2e.operator(['journal.view', 'devices.view', 'personas.view']);
      expect((await journal.get('/access-events')).status).toBe(403);
      expect((await e2e.anonymous().get('/access-events')).status).toBe(401);
    });
  });

  describe('строка журнала', () => {
    it('название, категория и код — из каталога; ФИО и подразделение — при чтении; направление словом', async () => {
      await insert(
        row({ at: base + 1_000, personaId: ids.worker, departmentId: ids.parent, employeeNo: '17', direction: 1, verifyMode: 'cardOrfaceOrPw' }),
      );
      const res = await list({ devices: ids.deviceA, personas: ids.worker });

      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        deviceId: ids.deviceA,
        deviceName: 'Главный вход',
        code: '0x5/0x4b',
        category: 'passage',
        severity: 'info',
        title: 'Проход по лицу',
        personaId: ids.worker,
        personaName: 'Иванов Иван Петрович',
        personaDeleted: false,
        departmentName: 'Производство',
        employeeNo: '17',
        direction: 'in',
        deviceReportedAt: null,
        photoUrl: null,
        photoExpired: false,
      });
    });

    it('удалённый сотрудник — с ФИО и пометкой; чужой на терминале — имя с устройства; удалённое устройство — имя на момент приёма', async () => {
      await insert(
        row({ at: base + 2_000, deviceId: ids.deviceB, personaId: ids.fired, departmentId: ids.other }),
        row({ at: base + 3_000, deviceId: ids.deviceB, employeeNo: '999', deviceUserName: 'Гость с терминала', minor: 0x4c }),
        row({ at: base + 4_000, deviceId: ids.deletedDevice, deviceNameSnapshot: 'Старая проходная', minor: 0x1 }),
      );

      const fired = (await list({ personas: ids.fired })).body.items[0]!;
      expect(fired).toMatchObject({ personaName: 'Сидоров Иван Петрович', personaDeleted: true, departmentName: 'Бухгалтерия' });

      const stranger = (await list({ devices: ids.deviceB, categories: 'denied' })).body.items[0]!;
      expect(stranger).toMatchObject({ personaId: null, personaName: null, deviceUserName: 'Гость с терминала', category: 'denied' });

      const gone = (await list({ devices: ids.deletedDevice })).body.items[0]!;
      expect(gone).toMatchObject({ deviceName: 'Старая проходная', title: 'Проход по карте' });
    });

    it('кадр прохода: есть файл — ссылка, по ней отдаётся JPEG; нет файла — null', async () => {
      const withPhoto = row({ at: base + 5_000, deviceId: ids.deviceB, minor: 0x4b });
      await insert(withPhoto);
      const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 0xff, 0xd9]);
      await e2e.get(PassagePhotoStorage).save(
        passagePhotoKeyOfRow({ deviceId: ids.deviceB, serialNo: withPhoto.serialNo as bigint, occurredAt: withPhoto.occurredAt as Date, deviceReportedAt: null }),
        jpeg,
      );

      const item = (await list({ devices: ids.deviceB, from: new Date(base + 5_000).toISOString(), to: new Date(base + 5_000).toISOString() })).body.items[0]!;
      expect(item.photoUrl).toStartWith('/api/access-events/');
      const photo = await viewer.raw(item.photoUrl!.replace(/^\/api/, ''));
      expect(photo.status).toBe(200);
      expect(new Uint8Array(await photo.arrayBuffer())).toEqual(jpeg);
      expect(item.photoExpired).toBe(false);
    });

    it('кадра нет и событие старше срока хранения кадров (90 дней) — photoExpired; моложе срока — нет', async () => {
      const old = base - 100 * 24 * HOUR;
      await insert(row({ at: old, deviceId: ids.deviceB }));
      const item = (await list({ devices: ids.deviceB, from: new Date(old).toISOString(), to: new Date(old).toISOString() })).body.items[0]!;
      expect(item).toMatchObject({ photoUrl: null, photoExpired: true });

      const fresh = (await list({ devices: ids.deviceA, personas: ids.worker })).body.items[0]!;
      expect(fresh).toMatchObject({ photoUrl: null, photoExpired: false });
    });

    it('неправдоподобное время устройства — в deviceReportedAt, строка — по времени приёма', async () => {
      const reported = new Date('2001-01-01T00:00:00Z');
      await insert(row({ at: base + 6_000, deviceId: ids.deviceB, deviceReportedAt: reported, minor: 0x1 }));
      const item = (await list({ devices: ids.deviceB, from: new Date(base + 6_000).toISOString(), to: new Date(base + 6_000).toISOString() })).body.items[0]!;
      expect(item.deviceReportedAt).toBe(reported.toISOString());
    });
  });

  describe('период и страницы', () => {
    it('по умолчанию — последние сутки; from открывает более раннее', async () => {
      const old = row({ at: Date.now() - 30 * HOUR, deviceId: ids.deviceB, minor: 0x17 });
      await insert(old);
      const inDay = await all({ devices: ids.deviceB });
      expect(inDay.some((item) => item.serialNo === old.serialNo!.toString())).toBe(false);

      const wider = await all({ devices: ids.deviceB, from: new Date(Date.now() - 31 * HOUR).toISOString() });
      expect(wider.some((item) => item.serialNo === old.serialNo!.toString())).toBe(true);
    });

    it('новые сверху, страницы по 50 по курсору: 120 проходов двух устройств в одни и те же секунды — каждый ровно один раз', async () => {
      const second = base + 10 * MINUTE;
      const rows = Array.from({ length: 120 }, (_, i) =>
        row({ at: second + Math.floor(i / 7) * 1_000, deviceId: i % 2 === 0 ? ids.deviceA : ids.deviceB, minor: 0x1 }),
      );
      await insert(...rows);
      const window = { from: new Date(second).toISOString(), to: new Date(second + 20_000).toISOString() };

      const first = await list(window);
      expect(first.body.items).toHaveLength(50);
      expect(first.body.nextCursor).not.toBeNull();

      const items = await all(window);
      const keys = items.map((item) => `${item.deviceId}:${item.serialNo}`);
      expect(new Set(keys).size).toBe(120);
      const times = items.map((item) => item.occurredAt);
      expect(times).toEqual([...times].sort().reverse());
    });

    it('after — только строки строго новее ключа, новые сверху; больше страницы — догрузка тем же after с курсором', async () => {
      const second = base + 20 * MINUTE;
      const rows = Array.from({ length: 60 }, (_, i) =>
        row({ at: second + Math.floor(i / 7) * 1_000, deviceId: i % 2 === 0 ? ids.deviceA : ids.deviceB, minor: 0x1 }),
      );
      await insert(...rows);
      const window = { from: new Date(second).toISOString(), to: new Date(second + 10_000).toISOString() };
      const items = await all(window);
      expect(items).toHaveLength(60);
      const keyOf = (item: AccessEventEntry) =>
        encodeAccessEventsCursor({ occurredAt: item.occurredAt, deviceId: item.deviceId, serialNo: item.serialNo });

      // Строки одной секунды разных устройств — ключ различает их и по устройству, и по номеру.
      const tail = await list({ ...window, after: keyOf(items[10]!) });
      expect(tail.status).toBe(200);
      expect(tail.body.items).toEqual(items.slice(0, 10));
      expect(tail.body.nextCursor).toBeNull();

      expect((await list({ ...window, after: keyOf(items[0]!) })).body.items).toEqual([]);

      const newest = await list({ ...window, after: keyOf(items[59]!) });
      expect(newest.body.items).toEqual(items.slice(0, 50));
      expect(newest.body.nextCursor).not.toBeNull();
      const rest = await list({ ...window, after: keyOf(items[59]!), cursor: encodeAccessEventsCursor(newest.body.nextCursor!) });
      expect(rest.body.items).toEqual(items.slice(50, 59));
      expect(rest.body.nextCursor).toBeNull();
    });

    it('after без from — от ключа, а не за последние сутки: лента, открытая дольше суток, не теряет строк', async () => {
      const device = (await e2e.prisma.device.create({ data: { name: 'Лента' } })).id;
      const old = row({ at: Date.now() - 30 * HOUR, deviceId: device });
      const recent = row({ at: base + 25 * MINUTE, deviceId: device });
      await insert(old, recent);

      expect((await list({ devices: device })).body.items.map((item) => item.serialNo)).toEqual([recent.serialNo!.toString()]);

      const after = encodeAccessEventsCursor({ occurredAt: new Date(Date.now() - 48 * HOUR).toISOString(), deviceId: device, serialNo: '1' });
      const res = await list({ devices: device, after });
      expect(res.body.items.map((item) => item.serialNo)).toEqual([recent.serialNo!.toString(), old.serialNo!.toString()]);
    });

    it('кривой курсор — 400', async () => {
      expect((await list({ cursor: 'вчера' })).status).toBe(400);
      expect((await list({ cursor: `${new Date().toISOString()}|${ids.deviceA}` })).status).toBe(400);
      expect((await list({ after: 'вчера' })).status).toBe(400);
    });
  });

  describe('фильтры', () => {
    const window = () => ({ from: new Date(base + 30 * MINUTE).toISOString(), to: new Date(base + 40 * MINUTE).toISOString() });
    let marks: Record<string, string>;

    beforeAll(async () => {
      const at = (minute: number) => base + (30 + minute) * MINUTE;
      const rows = {
        parentPass: row({ at: at(1), personaId: ids.worker, departmentId: ids.parent, direction: 1 }),
        childPass: row({ at: at(2), deviceId: ids.deviceB, personaId: ids.childWorker, departmentId: ids.child, direction: 2 }),
        denied: row({ at: at(3), minor: 0x4c }),
        forced: row({ at: at(4), minor: 0x1b }), // дверь взломана — категория «дверь», тревога
        unknownAlarm: row({ at: at(5), major: 0x1, minor: 0x7fff }), // неизвестный код major 1 — «тревога»
        unknownDevice: row({ at: at(6), major: 0x2, minor: 0x7fff }), // неизвестный код прочих major — «устройство»
      };
      await insert(...Object.values(rows));
      marks = Object.fromEntries(Object.entries(rows).map(([name, r]) => [name, r.serialNo!.toString()]));
    });

    const names = async (query: Record<string, string>) => {
      const items = await all({ ...window(), ...query });
      const bySerial = new Map(Object.entries(marks).map(([name, serialNo]) => [serialNo, name]));
      return items.map((item) => bySerial.get(item.serialNo)).filter(Boolean).sort();
    };

    it('устройства', async () => {
      expect(await names({ devices: ids.deviceB })).toEqual(['childPass']);
    });

    it('сотрудники', async () => {
      expect(await names({ personas: `${ids.worker},${ids.childWorker}` })).toEqual(['childPass', 'parentPass']);
    });

    it('подразделение — вместе с вложенными', async () => {
      expect(await names({ departments: ids.parent })).toEqual(['childPass', 'parentPass']);
      expect(await names({ departments: ids.child })).toEqual(['childPass']);
      expect(await names({ departments: ids.other })).toEqual([]);
    });

    it('категории — по каталогу, неизвестные коды — по major, как их описывает каталог', async () => {
      expect(await names({ categories: 'passage' })).toEqual(['childPass', 'parentPass']);
      expect(await names({ categories: 'denied,door' })).toEqual(['denied', 'forced']);
      expect(await names({ categories: 'alarm' })).toEqual(['unknownAlarm']);
      expect(await names({ categories: 'device' })).toEqual(['unknownDevice']);
      const unknown = (await all({ ...window(), categories: 'alarm' })).find((item) => item.serialNo === marks.unknownAlarm);
      expect(unknown).toMatchObject({ category: 'alarm', code: '0x1/0x7fff', title: 'Событие устройства 0x1/0x7fff' });
    });

    it('направление', async () => {
      expect(await names({ direction: 'in' })).toEqual(['parentPass']);
      expect(await names({ direction: 'out' })).toEqual(['childPass']);
    });

    it('разные фильтры — «и»', async () => {
      expect(await names({ departments: ids.parent, direction: 'out' })).toEqual(['childPass']);
      expect(await names({ devices: ids.deviceA, categories: 'passage' })).toEqual(['parentPass']);
    });

    it('неизвестная категория, кривой id — 400', async () => {
      expect((await list({ categories: 'faces' })).status).toBe(400);
      expect((await list({ devices: 'not-a-uuid' })).status).toBe(400);
      expect((await list({ direction: 'both' })).status).toBe(400);
    });
  });

  describe('тревоги двери — GET /access-events/door-alarms (шаг 105)', () => {
    it('без accessEvents.view — 403, без сессии — 401', async () => {
      const devices = await e2e.operator(['devices.view', 'journal.view']);
      expect((await devices.get('/access-events/door-alarms')).status).toBe(403);
      expect((await e2e.anonymous().get('/access-events/door-alarms')).status).toBe(401);
    });

    it('взлом и «не закрыта» — принятые за последние 10 минут, новые сверху; догнанная после обрыва — тоже; прочее — нет', async () => {
      const now = Date.now();
      const rows = {
        forced: row({ at: now - 2 * MINUTE, deviceId: ids.deviceB, minor: 0x1b }),
        // Happened an hour ago, fetched only now — after the device was offline.
        caughtUp: { ...row({ at: now - HOUR, deviceId: ids.deviceB, minor: 0x1c }), receivedAt: new Date(now - MINUTE) },
        passage: row({ at: now - MINUTE, deviceId: ids.deviceB, minor: 0x4b }),
        doorOpen: row({ at: now - MINUTE, deviceId: ids.deviceB, minor: 0x19 }),
        stale: row({ at: now - 20 * MINUTE, deviceId: ids.deviceB, minor: 0x1b }),
        // Older than a day on catching up — history for the journal, not a notification.
        dayOld: { ...row({ at: now - 30 * HOUR, deviceId: ids.deviceB, minor: 0x1b }), receivedAt: new Date(now - MINUTE) },
      };
      await insert(...Object.values(rows));

      const res = await viewer.get<AccessEventEntry[]>('/access-events/door-alarms');
      expect(res.status).toBe(200);
      const bySerial = new Map(Object.entries(rows).map(([name, r]) => [r.serialNo!.toString(), name]));
      expect(res.body.map((item) => bySerial.get(item.serialNo))).toEqual(['forced', 'caughtUp']);
      expect(res.body[0]).toMatchObject({ deviceName: 'Склад', title: 'Взлом двери', severity: 'alarm', code: '0x5/0x1b' });
      expect(res.body[1]).toMatchObject({ title: 'Дверь не закрыта вовремя' });
    });
  });
});
