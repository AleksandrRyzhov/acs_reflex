import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import type { DeviceItem, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { terminalEventsOf } from '../../../testing/terminal-events';
import {
  notSupportResponse,
  startFakeIsapiDevice,
  type FakeAcsEventInput,
  type FakeIsapiDevice,
} from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { TransientEventsPublisher } from '../../sse/transient-events.publisher';
import { DeviceLanes } from '../runtime/device-lanes';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents, type DeviceEventSettings } from './device-events';

const MINUTE = 60_000;
const SERIAL = 'DS-EVENTS-0100';
const ACS_EVENT = '/ISAPI/AccessControl/AcsEvent';

// 0x5/0x4b — проход по лицу; 0x5/0x15 — «замок открыт» (шум, не хранится); 0x1/0x40b — нет памяти.
const PASS: FakeAcsEventInput = { major: 5, minor: 0x4b, doorNo: 1, currentVerifyMode: 'cardOrFace' };
const LOCK_OPENED: FakeAcsEventInput = { major: 5, minor: 0x15, doorNo: 1 };

/**
 * Event ingestion by cursor against the fake terminal (step 100; stage2 plan,
 * «События устройств»; ADR-0016; acceptance scenario 12 — "N passes while
 * offline → exactly N rows"). One fake terminal for the file; earlier tests'
 * devices leave the runtime in beforeEach, and the log starts empty.
 */
describe('Приём событий по курсору (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };
  // Poll far away: a tick fetches only on a new connection; the tests call fetchOnce.
  // Holes are judged by the next search at once: here the searches are the
  // tests' own, not the stream's bursts (step 101 keeps them 10 s apart).
  const eventSettings: DeviceEventSettings = { ...DEFAULT_DEVICE_EVENT_SETTINGS, pollIntervalMs: 60 * MINUTE, holeConfirmMs: 0 };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: SERIAL } });
    // The search itself is tested here: no stream, whose signals would add
    // searches of their own ("poll only" — step 101, device-event-streams.e2e.spec.ts).
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('device-events', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(DEVICE_EVENT_SETTINGS)
          .useValue(eventSettings),
    });
    manager = await e2e.operator(['devices.manage', 'devices.view']);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  beforeEach(async () => {
    fake.clearJournal();
    fake.clearFaults();
    fake.clearEventLog();
    fake.setIdentity({ serialNumber: SERIAL });
    Object.assign(eventSettings, DEFAULT_DEVICE_EVENT_SETTINGS, { pollIntervalMs: 60 * MINUTE, holeConfirmMs: 0 });
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
  });

  const events = () => e2e.get(DeviceEvents);

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await events().whenIdle();
  }

  let counter = 0;
  /** Connected, online and — unless told otherwise — adopted (the adoption itself is step 116). */
  async function device(options: { adopted?: boolean } = {}): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Проходы ${counter}-${Date.now()}` });
    expect(created.status).toBe(201);
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    };
    const res = await manager.put<DeviceItem>(`/devices/${created.body.id}/connection`, connection);
    expect(res.status).toBe(200);
    await tick();
    if (options.adopted ?? true) {
      await e2e.prisma.device.update({ where: { id: created.body.id }, data: { adoptionState: 'adopted' } });
    }
    return res.body;
  }

  const fetchOnce = (deviceId: string) => events().fetchOnce(deviceId);
  const cursor = (deviceId: string) => e2e.prisma.deviceEventCursor.findUnique({ where: { deviceId } });
  const rows = (deviceId: string) => terminalEventsOf(e2e.prisma, deviceId);
  const serials = async (deviceId: string) => (await rows(deviceId)).map((row) => Number(row.serialNo));
  const audit = (deviceId: string, type: string) => e2e.prisma.event.findMany({ where: { deviceId, type } });
  const searches = () => fake.journal.filter((r) => r.method === 'POST' && r.path.startsWith(ACS_EVENT));

  /** Adopted with a cursor at the end of an empty log. */
  async function started(): Promise<DeviceItem> {
    const item = await device();
    await fetchOnce(item.id);
    expect(await cursor(item.id)).toMatchObject({ epoch: 1, lastSerialNo: 0n });
    return item;
  }

  it('непринятое устройство не читается: ни курсора, ни одного поиска по журналу', async () => {
    fake.addEvents(PASS, PASS);
    const item = await device({ adopted: false });
    await tick();
    await fetchOnce(item.id);

    expect(await cursor(item.id)).toBeNull();
    expect(searches()).toHaveLength(0);
  });

  it('принятие: курсор — последнее событие терминала, история не загружается; дальше — только новое', async () => {
    fake.addEvents(PASS, PASS, LOCK_OPENED, PASS, PASS);
    const item = await device();

    // The tick after adoption: a connection the ingestion has not seen yet.
    await tick();
    expect(await cursor(item.id)).toMatchObject({ epoch: 1, lastSerialNo: 5n, resumeFrom: null });
    expect(await rows(item.id)).toHaveLength(0);

    fake.addEvents(PASS);
    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([6]);
  });

  it('новые события: строка на событие, шум двигает курсор, но не хранится; повторное чтение не дублирует', async () => {
    const item = await started();
    fake.addEvents(PASS, LOCK_OPENED, PASS);

    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1, 3]);
    const stored = (await rows(item.id))[0]!;
    expect(stored).toMatchObject({ major: 5, minor: 0x4b, doorNo: 1, verifyMode: 'cardOrFace', deviceNameSnapshot: item.name });
    expect(stored.deviceReportedAt).toBeNull();
    expect(Math.abs(stored.occurredAt.getTime() - fake.events[0]!.time.getTime())).toBeLessThan(1_000);
    const position = await cursor(item.id);
    expect(position).toMatchObject({ lastSerialNo: 3n });
    expect(position!.lastEventAt).not.toBeNull();

    // As after a kill -9 between the insert and a later cursor: the page is read again.
    await e2e.prisma.deviceEventCursor.update({ where: { deviceId: item.id }, data: { lastSerialNo: 0n } });
    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1, 3]);
    expect(await cursor(item.id)).toMatchObject({ lastSerialNo: 3n });
  });

  it('записаны проходы — транзитный сигнал journal.appended после коммита; только шум — сигнала нет (шаг 103)', async () => {
    const item = await started();
    const publisher = e2e.get(TransientEventsPublisher);
    const sent: string[] = [];
    const original = publisher.publish.bind(publisher);
    publisher.publish = (signal) => {
      sent.push(signal.type);
      original(signal);
    };
    try {
      fake.addEvents(LOCK_OPENED);
      await fetchOnce(item.id);
      expect(sent).not.toContain('journal.appended');
      expect(sent).not.toContain('photoControl.passage');

      fake.addEvents(PASS);
      await fetchOnce(item.id);
      expect(await serials(item.id)).toEqual([2]);
      expect(sent.filter((type) => type === 'journal.appended')).toHaveLength(1);
      // Фотоконтроль: окно устройства перечитывается на проход.
      expect(sent.filter((type) => type === 'photoControl.passage')).toHaveLength(1);
    } finally {
      publisher.publish = original;
    }
  });

  it('записана тревога двери — сигнал journal.doorAlarm с устройством; проход его не даёт (шаг 105)', async () => {
    const item = await started();
    const publisher = e2e.get(TransientEventsPublisher);
    const sent: Array<{ type: string; deviceId?: string }> = [];
    const original = publisher.publish.bind(publisher);
    publisher.publish = (signal) => {
      sent.push({ type: signal.type, deviceId: 'deviceId' in signal ? signal.deviceId : undefined });
      original(signal);
    };
    try {
      fake.addEvents(PASS);
      await fetchOnce(item.id);
      expect(sent.map((signal) => signal.type)).not.toContain('journal.doorAlarm');

      fake.addEvents({ major: 5, minor: 0x1b, doorNo: 1 }, PASS);
      await fetchOnce(item.id);
      expect(sent.filter((signal) => signal.type === 'journal.doorAlarm')).toEqual([
        { type: 'journal.doorAlarm', deviceId: item.id },
      ]);
    } finally {
      publisher.publish = original;
    }
  });

  it('сотрудник по номеру в терминале — и удалённый, с подразделением на момент прохода; чужой — имя с устройства', async () => {
    const department = await e2e.prisma.department.create({ data: { name: `Отдел ${Date.now()}`, parentId: null, depth: 0 } });
    const group = await e2e.prisma.accessGroup.create({ data: { name: `Группа ${Date.now()}`, slot: 100 } });
    const persona = (lastName: string) =>
      e2e.prisma.persona.create({
        data: { lastName, firstName: 'Иван', searchName: `${lastName} иван`.toLowerCase(), departmentId: department.id, accessGroupId: group.id },
      });
    const active = await persona('Работающий');
    const gone = await persona('Уволенный');
    await e2e.prisma.persona.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

    const item = await started();
    fake.addEvents(
      { ...PASS, employeeNoString: String(active.terminalNo), name: 'Работающий Иван' },
      { ...PASS, employeeNoString: String(gone.terminalNo), name: 'Уволенный Иван' },
      { ...PASS, employeeNoString: '1999999999', name: 'Чужой Человек' },
    );
    await fetchOnce(item.id);

    const [first, second, stranger] = await rows(item.id);
    expect(first).toMatchObject({ personaId: active.id, departmentId: department.id, deviceUserName: null });
    expect(second).toMatchObject({ personaId: gone.id, departmentId: department.id, deviceUserName: null });
    expect(stranger).toMatchObject({ personaId: null, departmentId: null, employeeNo: '1999999999', deviceUserName: 'Чужой Человек' });
  });

  it('выдача по времени: номер пришёл страницей позже большего — записаны все, курсор по непрерывному префиксу', async () => {
    const item = await started();
    const base = Date.now() - 10 * MINUTE;
    const log: FakeAcsEventInput[] = [];
    // №2 записан с более поздним временем, чем №3…35: первая страница — [1, 3…31], вторая — [32…35, 2].
    for (let n = 1; n <= 35; n++) log.push({ ...PASS, time: new Date(base + (n === 2 ? 5 * MINUTE : n * 1_000)) });
    fake.addEvents(...log);

    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual(Array.from({ length: 35 }, (_, i) => i + 1));
    expect(await cursor(item.id)).toMatchObject({ lastSerialNo: 35n });
    expect(searches()).toHaveLength(1 + 2);
  });

  it('номер, записанный терминалом с опозданием, — не потеря: ждёт второго поиска', async () => {
    const item = await started();
    fake.addEvents(PASS, PASS, PASS);
    fake.hideEvents([2]);

    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1]);
    expect(await cursor(item.id)).toMatchObject({ lastSerialNo: 1n });

    fake.showEvents();
    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1, 2, 3]);
    expect(await audit(item.id, 'device.eventsGap')).toHaveLength(0);
  });

  it('неправдоподобное время над дырой: строка пишется один раз — когда курсор до неё дошёл', async () => {
    const item = await started();
    fake.addEvents(PASS, PASS, { ...PASS, time: new Date(Date.UTC(2001, 0, 1)) });
    fake.hideEvents([2]);

    // №3 read, but not written: with the time of receipt as occurred_at, a
    // second read would make a second row the primary key does not catch.
    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1]);

    fake.showEvents();
    await fetchOnce(item.id);
    await fetchOnce(item.id);
    const third = (await rows(item.id)).filter((row) => row.serialNo === 3n);
    expect(third).toHaveLength(1);
    expect(third[0]!.deviceReportedAt).toEqual(new Date(Date.UTC(2001, 0, 1)));
    expect(third[0]!.occurredAt).toEqual(third[0]!.receivedAt);
  });

  it('дыра и во втором поиске — потеря на терминале: device.eventsGap, курсор через неё', async () => {
    const item = await started();
    fake.addEvents(PASS, PASS, PASS, PASS, PASS, PASS);
    fake.removeEvents([2, 3, 5]);

    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1]);
    expect(await audit(item.id, 'device.eventsGap')).toHaveLength(0);

    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1, 4, 6]);
    expect(await cursor(item.id)).toMatchObject({ lastSerialNo: 6n });
    const gaps = await audit(item.id, 'device.eventsGap');
    expect(gaps.map((gap) => gap.summary).sort()).toEqual([
      `Устройство ${item.name}: потеряны события с № 2 по № 3`,
      `Устройство ${item.name}: потеряны события с № 5 по № 5`,
    ]);
  });

  it('кольцо терминала затёрло курсор при долгом офлайне: память ограничена, потеря — со второго поиска', async () => {
    eventSettings.holeBufferLimit = 40;
    const item = await started();
    const numbers = fake.addEvents(...Array.from({ length: 100 }, () => PASS));
    fake.removeEvents(numbers.slice(0, 10));

    // The search stops once 40 events wait above the hole — nothing written yet.
    await fetchOnce(item.id);
    expect(await rows(item.id)).toHaveLength(0);

    await fetchOnce(item.id);
    const gaps = await audit(item.id, 'device.eventsGap');
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.summary).toBe(`Устройство ${item.name}: потеряны события с № 1 по № 10`);
    // The rest of the catch-up — the next poll.
    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual(numbers.slice(10));
    expect(await cursor(item.id)).toMatchObject({ lastSerialNo: 100n });
  });

  it('обрыв посреди догона: принятая страница остаётся, повтор дочитывает без дублей', async () => {
    const item = await started();
    fake.addEvents(...Array.from({ length: 45 }, () => PASS));
    // The second page of the search: 503 busy.
    fake.inject({ kind: 'busy' }, { path: ACS_EVENT, skip: 1, times: 1 });

    await fetchOnce(item.id);
    expect(await rows(item.id)).toHaveLength(30);
    expect(await cursor(item.id)).toMatchObject({ lastSerialNo: 30n });
    expect(events().statusOf(item.id)?.error).not.toBeNull();

    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual(Array.from({ length: 45 }, (_, i) => i + 1));
    expect(events().statusOf(item.id)?.error).toBeNull();
  });

  it('страница — отдельная задача очереди: отзыв доступа не ждёт конца догона', async () => {
    const item = await started();
    fake.clearJournal();
    fake.addEvents(...Array.from({ length: 45 }, () => PASS));
    fake.inject({ kind: 'delay', ms: 300 }, { path: ACS_EVENT });

    const fetching = fetchOnce(item.id);
    await Bun.sleep(100);
    // Queued while the first page is in flight: runs before the second one is asked.
    const pagesBeforeRevoke = await e2e.get(DeviceLanes).laneOf(item.id).run('revoke', async () => searches().length);
    await fetching;

    expect(pagesBeforeRevoke).toBe(1);
    expect(searches()).toHaveLength(2);
    expect(await rows(item.id)).toHaveLength(45);
  });

  it('сброс журнала терминала — на подключении: новая эпоха, device.eventLogReset, журнал читается с начала', async () => {
    const item = await started();
    const hourAgo = Date.now() - 60 * MINUTE;
    fake.addEvents(...[0, 1, 2].map((i) => ({ ...PASS, time: new Date(hourAgo + i * 1_000) })));
    await fetchOnce(item.id);
    expect(await cursor(item.id)).toMatchObject({ epoch: 1, lastSerialNo: 3n });

    fake.clearEventLog();
    fake.addEvents(PASS, PASS);
    // The same connection: no probe, nothing new past the cursor.
    await fetchOnce(item.id);
    expect(await cursor(item.id)).toMatchObject({ epoch: 1, lastSerialNo: 3n });

    // A reconnect: offline for one attempt, then back.
    fake.inject({ kind: 'busy' }, { path: '/ISAPI/System/deviceInfo', times: 1 });
    e2e.get(DeviceConnections).poke(item.id);
    await tick();
    expect(e2e.get(DeviceConnections).onlineSince(item.id)).toBeNull();
    await tick();
    await tick();

    expect(await cursor(item.id)).toMatchObject({ epoch: 2, lastSerialNo: 2n });
    const resets = await audit(item.id, 'device.eventLogReset');
    expect(resets).toHaveLength(1);
    expect(resets[0]!.summary).toBe(`Журнал событий устройства ${item.name} сброшен`);
    // Numbers 1 and 2 twice: another epoch, another time — separate rows.
    expect(await serials(item.id)).toEqual([1, 1, 2, 2, 3]);
  });

  it('замена терминала: новая эпоха с момента обнаружения; после принятия — события нового терминала с этого момента, без его истории', async () => {
    const item = await started();
    fake.addEvents(PASS);
    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1]);

    // Another terminal at the address, with a history of its own.
    fake.clearEventLog();
    fake.addEvents(...[3, 2, 1].map((h) => ({ ...PASS, time: new Date(Date.now() - h * 60 * MINUTE) })));
    fake.setIdentity({ serialNumber: 'DS-EVENTS-SWAP' });
    e2e.get(DeviceConnections).poke(item.id);
    await tick();

    expect((await e2e.prisma.device.findUniqueOrThrow({ where: { id: item.id } })).adoptionState).toBe('replaced');
    const quarantined = await cursor(item.id);
    expect(quarantined).toMatchObject({ epoch: 2, lastSerialNo: 0n });
    expect(quarantined!.resumeFrom).not.toBeNull();

    // Passages on the new terminal while the operator decides.
    fake.addEvents(PASS, PASS);
    expect((await manager.post(`/devices/${item.id}/confirm-replacement`, {})).status).toBe(200);
    await tick();
    // Not adopted again yet — not read.
    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1]);

    // Adoption (step 116).
    await e2e.prisma.device.update({ where: { id: item.id }, data: { adoptionState: 'adopted' } });
    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1, 4, 5]);
    expect(await cursor(item.id)).toMatchObject({ epoch: 2, lastSerialNo: 5n, resumeFrom: null });
  });

  it('тревога «нет памяти для событий» — в состоянии приёма, событие записано', async () => {
    const item = await started();
    expect(events().statusOf(item.id)?.storageAlarmAt).toBeNull();
    fake.addEvents({ major: 1, minor: 0x40b }, PASS);

    await fetchOnce(item.id);
    expect(await serials(item.id)).toEqual([1, 2]);
    expect(events().statusOf(item.id)?.storageAlarmAt).not.toBeNull();
  });

  it('приём пишет вид события в строку журнала', async () => {
    const item = await started();
    // Проход, отказ «лицо не найдено», тревога двери; minor 0x400 у major 3 — удалённое открытие.
    fake.addEvents(PASS, { major: 5, minor: 0x50, doorNo: 1 }, { major: 5, minor: 0x1b, doorNo: 1 }, { major: 3, minor: 0x400 });

    await fetchOnce(item.id);
    expect((await rows(item.id)).map((row) => row.kind)).toEqual([
      'passage.face',
      'denied.faceUnknown',
      'door.forcedOpen',
      'remote.doorOpened',
    ]);
  });

  it('неизвестный код хранится как device.unknown, предупреждение — один раз', async () => {
    const item = await started();
    // Шпион — на логгере этого приёма, а не на Logger.prototype: строки других тестов не мешают.
    const warn = spyOn(events()['logger'], 'warn').mockImplementation(() => undefined);
    try {
      fake.addEvents({ major: 5, minor: 0x7ff1, doorNo: 1 }, { major: 5, minor: 0x7ff1, doorNo: 1 });
      await fetchOnce(item.id);
      fake.addEvents({ major: 5, minor: 0x7ff1, doorNo: 1 }, { major: 1, minor: 0x7ff1 });
      await fetchOnce(item.id);

      expect((await rows(item.id)).map((row) => [row.major, row.minor, row.kind])).toEqual([
        [5, 0x7ff1, 'device.unknown'],
        [5, 0x7ff1, 'device.unknown'],
        [5, 0x7ff1, 'device.unknown'],
        [1, 0x7ff1, 'alarm.unknown'],
      ]);
      const lines = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('Unknown ISAPI event code'));
      expect(lines).toEqual([
        `Unknown ISAPI event code 0x5/0x7ff1 stored as device.unknown (device ${item.id})`,
        `Unknown ISAPI event code 0x1/0x7ff1 stored as alarm.unknown (device ${item.id})`,
      ]);
    } finally {
      warn.mockRestore();
    }
  });
});
