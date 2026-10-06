import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeJournalCursor, type AccessJournalEntry, type JournalEntry, type JournalPage } from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { PassagePhotoStorage, passagePhotoKeyOfRow } from '../devices/events/passage-photo-storage';
import { EventsPartitionService } from '../events/events-partition.service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * The single journal, `GET /events` (ADR-0023; the terminal part — steps
 * 103–105). Rows are put into `events` directly — how they get there is the
 * tests of ingestion (device-events.e2e.spec.ts) and of AuditWriter; here —
 * what the operator reads: one feed of both kinds, filters, pages, names
 * resolved on reading, rights.
 */
describe('Журнал событий — GET /events (e2e)', () => {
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
    operator: string;
  };

  let serial = 0;
  /** A terminal event as ingestion writes it. */
  function row(data: Partial<Prisma.EventCreateManyInput> & { at: number }): Prisma.EventCreateManyInput {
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

  /** An audit entry as AuditWriter writes it, at a chosen time. */
  function audit(data: Partial<Prisma.EventCreateManyInput> & { at: number; type: string }): Prisma.EventCreateManyInput {
    const { at, ...rest } = data;
    return { occurredAt: new Date(at), summary: `Запись ${rest.type}`, ...rest };
  }

  async function insert(...rows: Prisma.EventCreateManyInput[]): Promise<void> {
    await e2e.get(EventsPartitionService).ensurePartitionsFor(rows.map((r) => r.occurredAt as Date));
    await e2e.prisma.event.createMany({ data: rows });
  }

  beforeAll(async () => {
    photosDir = await mkdtemp(join(tmpdir(), 'reflex-e2e-journal-'));
    e2e = await createE2eApp('journal', { config: { passagePhotosDir: photosDir } });
    viewer = await e2e.operator(['journal.view', 'personas.view', 'devices.view', 'users.view', 'departments.view']);

    const prisma = e2e.prisma;
    ids.deviceA = (await prisma.device.create({ data: { name: 'Главный вход' } })).id;
    ids.deviceB = (await prisma.device.create({ data: { name: 'Склад' } })).id;
    // The id of a device deleted after its events: rows keep only the snapshot.
    ids.deletedDevice = crypto.randomUUID();
    ids.operator = crypto.randomUUID();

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

  const list = (query: Record<string, string> = {}, client = viewer) => client.get<JournalPage>('/events', query);

  /** All pages of a query, following `nextCursor`. */
  async function all(query: Record<string, string>, client = viewer): Promise<JournalEntry[]> {
    const items: JournalEntry[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await list({ ...query, ...(cursor && { cursor }) }, client);
      expect(res.status).toBe(200);
      items.push(...res.body.items);
      if (!res.body.nextCursor) return items;
      cursor = encodeJournalCursor(res.body.nextCursor);
    }
    throw new Error('too many pages');
  }

  const keyOf = (item: JournalEntry) => encodeJournalCursor({ occurredAt: item.occurredAt, id: item.id });
  const only = (from: number, to: number) => ({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });

  describe('права (ADR-0023, п. 8)', () => {
    it('без journal.view — 403, без сессии — 401', async () => {
      const devices = await e2e.operator(['devices.view', 'personas.view']);
      expect((await devices.get('/events')).status).toBe(403);
      expect((await devices.get('/events/door-alarms')).status).toBe(403);
      expect((await e2e.anonymous().get('/events')).status).toBe(401);
    });

    it('journal.view открывает события терминала; запись аудита — только с правом своего типа', async () => {
      const at = base + 50 * MINUTE;
      const device = (await e2e.prisma.device.create({ data: { name: 'Права' } })).id;
      await insert(
        row({ at, deviceId: device }),
        audit({ at: at + 1, type: 'user.created', summary: 'Создан пользователь watched' }),
        audit({ at: at + 2, type: 'device.connectionLost', deviceId: ids.deviceA, deviceNameSnapshot: 'Главный вход' }),
      );
      const window = only(at, at + 2);

      const journalOnly = await e2e.operator(['journal.view']);
      expect((await all(window, journalOnly)).map((item) => item.kind)).toEqual(['access']);

      const withDevices = await e2e.operator(['journal.view', 'devices.view']);
      expect((await all(window, withDevices)).map((item) => item.type)).toEqual(['device.connectionLost', 'acs.passage']);

      // Явный фильтр по чужому типу не открывает его: видимость решает сервер.
      expect((await all({ ...window, types: 'user.created' }, journalOnly))).toEqual([]);
      expect((await all({ ...window, types: 'user.created' })).map((item) => item.type)).toEqual(['user.created']);
    });
  });

  describe('строка события терминала', () => {
    it('название, категория и код — из каталога; ФИО и подразделение — при чтении; направление словом', async () => {
      await insert(
        row({ at: base + 1_000, personaId: ids.worker, departmentId: ids.parent, employeeNo: '17', direction: 1, verifyMode: 'cardOrfaceOrPw' }),
      );
      const res = await list({ devices: ids.deviceA, personas: ids.worker, sources: 'access' });

      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        kind: 'access',
        type: 'acs.passage',
        deviceId: ids.deviceA,
        deviceName: 'Главный вход',
        deviceDeleted: false,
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

      const stranger = (await list({ devices: ids.deviceB, types: 'acs.denied' })).body.items[0]!;
      expect(stranger).toMatchObject({ personaId: null, personaName: null, deviceUserName: 'Гость с терминала', category: 'denied' });

      const gone = (await list({ devices: ids.deletedDevice })).body.items[0]!;
      expect(gone).toMatchObject({ deviceName: 'Старая проходная', deviceDeleted: true, title: 'Проход по карте' });
    });

    it('кадр прохода: есть файл — ссылка, по ней отдаётся JPEG; нет файла — null', async () => {
      const withPhoto = row({ at: base + 5_000, deviceId: ids.deviceB, minor: 0x4b });
      await insert(withPhoto);
      const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 0xff, 0xd9]);
      await e2e.get(PassagePhotoStorage).save(
        passagePhotoKeyOfRow({ deviceId: ids.deviceB, serialNo: withPhoto.serialNo as bigint, occurredAt: withPhoto.occurredAt as Date, deviceReportedAt: null }),
        jpeg,
      );

      const item = (await list({ devices: ids.deviceB, ...only(base + 5_000, base + 5_000) })).body.items[0] as AccessJournalEntry;
      expect(item.photoUrl).toStartWith('/api/events/');
      const photo = await viewer.raw(item.photoUrl!.replace(/^\/api/, ''));
      expect(photo.status).toBe(200);
      expect(new Uint8Array(await photo.arrayBuffer())).toEqual(jpeg);
      expect(item.photoExpired).toBe(false);

      const stranger = await e2e.operator(['devices.view']);
      expect((await stranger.raw(item.photoUrl!.replace(/^\/api/, ''))).status).toBe(403);
    });

    it('кадра нет и событие старше срока хранения кадров (90 дней) — photoExpired; моложе срока — нет', async () => {
      const old = base - 100 * 24 * HOUR;
      await insert(row({ at: old, deviceId: ids.deviceB }));
      const item = (await list({ devices: ids.deviceB, ...only(old, old) })).body.items[0]!;
      expect(item).toMatchObject({ photoUrl: null, photoExpired: true });

      const fresh = (await list({ devices: ids.deviceA, personas: ids.worker, sources: 'access' })).body.items[0]!;
      expect(fresh).toMatchObject({ photoUrl: null, photoExpired: false });
    });

    it('неправдоподобное время устройства — в deviceReportedAt, строка — по времени приёма', async () => {
      const reported = new Date('2001-01-01T00:00:00Z');
      await insert(row({ at: base + 6_000, deviceId: ids.deviceB, deviceReportedAt: reported, minor: 0x1 }));
      const item = (await list({ devices: ids.deviceB, ...only(base + 6_000, base + 6_000) })).body.items[0]!;
      expect(item).toMatchObject({ deviceReportedAt: reported.toISOString() });
    });
  });

  describe('строка записи аудита', () => {
    it('описание, оператор и важность из каталога; имена — текущие, удалённое устройство — по снимку без ссылки', async () => {
      const at = base + 7_000;
      await insert(
        audit({
          at,
          type: 'device.identityMismatch',
          summary: 'По адресу устройства Старая проходная отвечает другой терминал',
          deviceId: ids.deletedDevice,
          deviceNameSnapshot: 'Старая проходная',
        }),
        audit({
          at: at + 1,
          type: 'persona.updated',
          summary: 'Изменён сотрудник Иванов Иван',
          personaId: ids.worker,
          personaNameSnapshot: 'Иванов Иван (снимок)',
          actorUserId: ids.operator,
          actorNameSnapshot: 'Оператор Смены',
          actorLoginSnapshot: 'shift',
        }),
      );

      const [updated, mismatch] = await all(only(at, at + 1));
      expect(mismatch).toMatchObject({
        kind: 'audit',
        type: 'device.identityMismatch',
        title: 'Подмена устройства',
        severity: 'alarm',
        deviceName: 'Старая проходная',
        deviceDeleted: true,
        actorUserId: null,
      });
      expect(updated).toMatchObject({
        kind: 'audit',
        title: 'Изменение сотрудника',
        severity: 'info',
        summary: 'Изменён сотрудник Иванов Иван',
        personaName: 'Иванов Иван Петрович',
        actorName: 'Оператор Смены',
        actorLogin: 'shift',
      });
    });
  });

  describe('лента, период и страницы', () => {
    it('по умолчанию — последние сутки; from открывает более раннее', async () => {
      const old = row({ at: Date.now() - 30 * HOUR, deviceId: ids.deviceB, minor: 0x17 });
      const oldAudit = audit({ at: Date.now() - 30 * HOUR, type: 'system.started' });
      await insert(old, oldAudit);
      const inDay = await all({ devices: ids.deviceB });
      expect(inDay.some((item) => item.kind === 'access' && item.serialNo === old.serialNo!.toString())).toBe(false);
      expect((await all({ types: 'system.started' })).length).toBe(0);

      const wider = await all({ devices: ids.deviceB, from: new Date(Date.now() - 31 * HOUR).toISOString() });
      expect(wider.some((item) => item.kind === 'access' && item.serialNo === old.serialNo!.toString())).toBe(true);
      expect((await all({ types: 'system.started', from: new Date(Date.now() - 31 * HOUR).toISOString() })).length).toBe(1);
    });

    it('новые сверху, страницы по 50: 120 событий обоих видов в одни и те же секунды — каждое ровно один раз', async () => {
      const second = base + 10 * MINUTE;
      const rows = Array.from({ length: 120 }, (_, i) => {
        const at = second + Math.floor(i / 7) * 1_000;
        if (i % 3 === 0) return audit({ at, type: 'device.connectionRestored', deviceId: ids.deviceA });
        return row({ at, deviceId: i % 2 === 0 ? ids.deviceA : ids.deviceB, minor: 0x1 });
      });
      await insert(...rows);
      const window = only(second, second + 20_000);

      const first = await list(window);
      expect(first.body.items).toHaveLength(50);
      expect(first.body.nextCursor).not.toBeNull();

      const items = await all(window);
      expect(new Set(items.map((item) => item.id)).size).toBe(120);
      expect(items.filter((item) => item.kind === 'audit')).toHaveLength(40);
      const times = items.map((item) => item.occurredAt);
      expect(times).toEqual([...times].sort().reverse());
    });

    it('after — только строки строго новее ключа, новые сверху; больше страницы — догрузка тем же after с курсором', async () => {
      const second = base + 20 * MINUTE;
      const rows = Array.from({ length: 60 }, (_, i) => {
        const at = second + Math.floor(i / 7) * 1_000;
        return i % 4 === 0 ? audit({ at, type: 'device.rebooted', deviceId: ids.deviceB }) : row({ at, minor: 0x1 });
      });
      await insert(...rows);
      const window = only(second, second + 10_000);
      const items = await all(window);
      expect(items).toHaveLength(60);

      // Строки одной миллисекунды разных видов — ключ различает их по id.
      const tail = await list({ ...window, after: keyOf(items[10]!) });
      expect(tail.status).toBe(200);
      expect(tail.body.items).toEqual(items.slice(0, 10));
      expect(tail.body.nextCursor).toBeNull();

      expect((await list({ ...window, after: keyOf(items[0]!) })).body.items).toEqual([]);

      const newest = await list({ ...window, after: keyOf(items[59]!) });
      expect(newest.body.items).toEqual(items.slice(0, 50));
      expect(newest.body.nextCursor).not.toBeNull();
      const rest = await list({ ...window, after: keyOf(items[59]!), cursor: encodeJournalCursor(newest.body.nextCursor!) });
      expect(rest.body.items).toEqual(items.slice(50, 59));
      expect(rest.body.nextCursor).toBeNull();
    });

    it('after без from — от ключа, а не за последние сутки: лента, открытая дольше суток, не теряет строк', async () => {
      const device = (await e2e.prisma.device.create({ data: { name: 'Лента' } })).id;
      const old = row({ at: Date.now() - 30 * HOUR, deviceId: device });
      const recent = row({ at: base + 25 * MINUTE, deviceId: device });
      await insert(old, recent);

      const serials = (items: JournalEntry[]) => items.map((item) => (item.kind === 'access' ? item.serialNo : null));
      expect(serials((await list({ devices: device })).body.items)).toEqual([recent.serialNo!.toString()]);

      const after = encodeJournalCursor({ occurredAt: new Date(Date.now() - 48 * HOUR).toISOString(), id: '0' });
      const res = await list({ devices: device, after });
      expect(serials(res.body.items)).toEqual([recent.serialNo!.toString(), old.serialNo!.toString()]);
    });

    it('кривой курсор — 400', async () => {
      expect((await list({ cursor: 'вчера' })).status).toBe(400);
      expect((await list({ cursor: `${new Date().toISOString()}|abc` })).status).toBe(400);
      expect((await list({ cursor: `${new Date().toISOString()}|1|2` })).status).toBe(400);
      expect((await list({ after: 'вчера' })).status).toBe(400);
    });
  });

  describe('фильтры', () => {
    const window = () => only(base + 30 * MINUTE, base + 40 * MINUTE);
    let marks: Map<string, string>;

    beforeAll(async () => {
      const at = (minute: number) => base + (30 + minute) * MINUTE;
      const rows = {
        parentPass: row({ at: at(1), personaId: ids.worker, departmentId: ids.parent, direction: 1, cardNo: '0012345678' }),
        childPass: row({ at: at(2), deviceId: ids.deviceB, personaId: ids.childWorker, departmentId: ids.child, direction: 2 }),
        denied: row({ at: at(3), minor: 0x4c, deviceUserName: 'Гость Курьер' }),
        forced: row({ at: at(4), minor: 0x1b }), // дверь взломана — категория «дверь», тревога
        unknownAlarm: row({ at: at(5), major: 0x1, minor: 0x7fff }), // неизвестный код major 1 — «тревога»
        unknownDevice: row({ at: at(6), major: 0x2, minor: 0x7fff }), // неизвестный код прочих major — «терминал»
        cardIssued: audit({
          at: at(7),
          type: 'persona.cardAssigned',
          summary: 'Иванов Иван Петрович: выдана карта 0099',
          personaId: ids.worker,
          actorUserId: ids.operator,
        }),
        lost: audit({ at: at(8), type: 'device.connectionLost', deviceId: ids.deviceB, summary: 'Потеряна связь с устройством Склад' }),
        departmentRenamed: audit({ at: at(9), type: 'department.updated', departmentId: ids.child, actorUserId: ids.operator }),
      };
      await insert(...Object.values(rows));
      const items = await all(window());
      // Rows by their time — each one has its own minute.
      const byTime = new Map(Object.entries(rows).map(([name, r]) => [(r.occurredAt as Date).toISOString(), name]));
      marks = new Map(items.map((item) => [item.id, byTime.get(item.occurredAt)!]));
    });

    const names = async (query: Record<string, string>) => {
      const items = await all({ ...window(), ...query });
      return items.map((item) => marks.get(item.id)).filter(Boolean).sort();
    };

    it('без фильтров — оба вида в одной ленте', async () => {
      expect(await names({})).toEqual([
        'cardIssued',
        'childPass',
        'denied',
        'departmentRenamed',
        'forced',
        'lost',
        'parentPass',
        'unknownAlarm',
        'unknownDevice',
      ]);
    });

    it('источник: терминал, оператор, система (ADR-0023, п. 11)', async () => {
      expect(await names({ sources: 'operator' })).toEqual(['cardIssued', 'departmentRenamed']);
      expect(await names({ sources: 'system' })).toEqual(['lost']);
      expect(await names({ sources: 'operator,system' })).toEqual(['cardIssued', 'departmentRenamed', 'lost']);
      expect(await names({ sources: 'access' })).toEqual([
        'childPass',
        'denied',
        'forced',
        'parentPass',
        'unknownAlarm',
        'unknownDevice',
      ]);
    });

    it('устройства — события терминала и записи аудита о нём', async () => {
      expect(await names({ devices: ids.deviceB })).toEqual(['childPass', 'lost']);
    });

    it('сотрудник — его проходы и действия с его карточкой', async () => {
      expect(await names({ personas: ids.worker })).toEqual(['cardIssued', 'parentPass']);
      expect(await names({ personas: `${ids.worker},${ids.childWorker}` })).toEqual(['cardIssued', 'childPass', 'parentPass']);
    });

    it('подразделение — вместе с вложенными', async () => {
      expect(await names({ departments: ids.parent })).toEqual(['childPass', 'departmentRenamed', 'parentPass']);
      expect(await names({ departments: ids.child })).toEqual(['childPass', 'departmentRenamed']);
      expect(await names({ departments: ids.other })).toEqual([]);
    });

    it('операторы', async () => {
      expect(await names({ actors: ids.operator })).toEqual(['cardIssued', 'departmentRenamed']);
      expect(await names({ actors: crypto.randomUUID() })).toEqual([]);
    });

    it('типы: категории терминала и типы аудита вместе; неизвестные коды — по major, как их описывает каталог', async () => {
      expect(await names({ types: 'acs.passage' })).toEqual(['childPass', 'parentPass']);
      expect(await names({ types: 'acs.denied,acs.door' })).toEqual(['denied', 'forced']);
      expect(await names({ types: 'acs.alarm' })).toEqual(['unknownAlarm']);
      expect(await names({ types: 'acs.device' })).toEqual(['unknownDevice']);
      expect(await names({ types: 'acs.passage,persona.cardAssigned' })).toEqual(['cardIssued', 'childPass', 'parentPass']);
      expect(await names({ types: 'device.connectionLost' })).toEqual(['lost']);
      const unknown = (await all({ ...window(), types: 'acs.alarm' }))[0]!;
      expect(unknown).toMatchObject({ category: 'alarm', code: '0x1/0x7fff', title: 'Событие устройства 0x1/0x7fff' });
    });

    it('важность — у обоих видов (ADR-0023, п. 10)', async () => {
      expect(await names({ severities: 'alarm' })).toEqual(['forced']);
      expect(await names({ severities: 'warning,alarm' })).toEqual(['denied', 'forced', 'lost']);
      expect(await names({ severities: 'warning', sources: 'system' })).toEqual(['lost']);
    });

    it('направление — только события терминала', async () => {
      expect(await names({ direction: 'in' })).toEqual(['parentPass']);
      expect(await names({ direction: 'out' })).toEqual(['childPass']);
    });

    it('поиск — описание записи аудита, номер карты, имя с терминала', async () => {
      expect(await names({ search: 'СВЯЗЬ' })).toEqual(['lost']);
      expect(await names({ search: '00123' })).toEqual(['parentPass']);
      expect(await names({ search: 'курьер' })).toEqual(['denied']);
    });

    it('разные фильтры — «и»', async () => {
      expect(await names({ departments: ids.parent, direction: 'out' })).toEqual(['childPass']);
      expect(await names({ devices: ids.deviceA, types: 'acs.passage' })).toEqual(['parentPass']);
      expect(await names({ personas: ids.worker, sources: 'operator' })).toEqual(['cardIssued']);
    });

    it('неизвестный или транзитный тип, кривой id, неизвестный источник — 400', async () => {
      expect((await list({ types: 'acs.faces' })).status).toBe(400);
      expect((await list({ types: 'journal.appended' })).status).toBe(400);
      expect((await list({ devices: 'not-a-uuid' })).status).toBe(400);
      expect((await list({ direction: 'both' })).status).toBe(400);
      expect((await list({ sources: 'devices' })).status).toBe(400);
      expect((await list({ severities: 'critical' })).status).toBe(400);
    });
  });

  describe('тревоги двери — GET /events/door-alarms (шаг 105)', () => {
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

      const res = await viewer.get<AccessJournalEntry[]>('/events/door-alarms');
      expect(res.status).toBe(200);
      const bySerial = new Map(Object.entries(rows).map(([name, r]) => [r.serialNo!.toString(), name]));
      expect(res.body.map((item) => bySerial.get(item.serialNo))).toEqual(['forced', 'caughtUp']);
      expect(res.body[0]).toMatchObject({ deviceName: 'Склад', title: 'Взлом двери', severity: 'alarm', code: '0x5/0x1b' });
      expect(res.body[1]).toMatchObject({ title: 'Дверь не закрыта вовремя' });
    });
  });
});
