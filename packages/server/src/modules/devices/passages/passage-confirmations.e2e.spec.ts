import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { AccessJournalEntry, DeviceItem, JournalPage, PassageOutcomeMark, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { expectRejects } from '../../../testing/expect-rejects';
import { notSupportResponse, startFakeIsapiDevice, type FakeAcsEventInput, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents } from '../events/device-events';
import { TransientEventsPublisher } from '../../sse/transient-events.publisher';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import {
  DEFAULT_PASSAGE_CONFIRMATION_SETTINGS,
  PASSAGE_CONFIRMATION_SETTINGS,
  type PassageConfirmationSettings,
} from './passage-confirmations';

const MINUTE = 60_000;
const SERIAL = 'DS-PASSAGE-CONFIRM';

// 0x5/0x4b — проход по лицу; 0x5/0x15 — замок открыт (шум); 0x5/0x19 — дверь открыта (датчик);
// 0x5/0x17 — кнопка выхода; 0x5/0x1b — взлом двери.
const pass = (time: Date, employeeNoString = '901'): FakeAcsEventInput => ({
  major: 5,
  minor: 0x4b,
  doorNo: 1,
  employeeNoString,
  name: `Гость ${employeeNoString}`,
  time,
});
const lockOpened = (time: Date): FakeAcsEventInput => ({ major: 5, minor: 0x15, doorNo: 1, time });
const doorOpened = (time: Date): FakeAcsEventInput => ({ major: 5, minor: 0x19, doorNo: 1, time });
const exitButton = (time: Date): FakeAcsEventInput => ({ major: 5, minor: 0x17, doorNo: 1, time });
const forced = (time: Date): FakeAcsEventInput => ({ major: 5, minor: 0x1b, doorNo: 1, time });

/**
 * Passage confirmation by the door sensor (ADR-0024) against the fake
 * terminal: ingestion reads the log, the matching decides each passage of a
 * device in the `doorSensor` mode. The lock's open time is not read from the
 * terminal here — the fallback (1 s), no margin, no settle time: a passage a
 * minute old is judged by the first search.
 */
describe('Фиксация прохода по датчику двери (e2e)', () => {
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
  const confirmationSettings: PassageConfirmationSettings = {
    ...DEFAULT_PASSAGE_CONFIRMATION_SETTINGS,
    windowMarginMs: 0,
    settleMs: 0,
    fallbackOpenDurationS: 1,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: SERIAL } });
    // Searches are the tests' own: no stream signals.
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('passage-confirmations', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(DEVICE_EVENT_SETTINGS)
          .useValue({ ...DEFAULT_DEVICE_EVENT_SETTINGS, pollIntervalMs: 60 * MINUTE, holeConfirmMs: 0 })
          .overrideProvider(PASSAGE_CONFIRMATION_SETTINGS)
          .useValue(confirmationSettings),
    });
    manager = await e2e.operator(['devices.manage', 'devices.view', 'journal.view']);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  beforeEach(async () => {
    fake.clearEventLog();
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
  });

  const events = () => e2e.get(DeviceEvents);

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await events().whenIdle();
  }

  let counter = 0;
  /** Connected, adopted, its cursor at the end of the empty log; the mode as given. */
  async function device(mode: 'presentation' | 'doorSensor', since = new Date(Date.now() - 10 * MINUTE)): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Датчик ${counter}-${Date.now()}` });
    expect(created.status).toBe(201);
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    };
    expect((await manager.put(`/devices/${created.body.id}/connection`, connection)).status).toBe(200);
    await tick();
    await e2e.prisma.device.update({
      where: { id: created.body.id },
      data: {
        adoptionState: 'adopted',
        passageConfirmation: mode,
        passageConfirmationSince: mode === 'doorSensor' ? since : null,
      },
    });
    // The tick makes it the ingestion's live device: only such a device gets its searches scheduled.
    await tick();
    return created.body;
  }

  const outcomes = (deviceId: string) =>
    e2e.prisma.passageOutcome.findMany({ where: { deviceId }, orderBy: [{ occurredAt: 'asc' }, { serialNo: 'asc' }] });
  // Итог — отметка у строки доступа, а не вторая строка журнала: кроме строк терминала, о проходах ничего не пишется.
  const auditRows = (deviceId: string) => e2e.prisma.event.count({ where: { deviceId, type: { not: null } } });
  const ago = (seconds: number) => new Date(Math.floor(Date.now() / 1000) * 1000 - seconds * 1000);

  it('дверь открыта после предъявления — прошёл; без открытия — не прошёл; итог — у строки доступа, второй записи нет', async () => {
    const item = await device('doorSensor');
    const [t60, t30] = [ago(60), ago(30)];
    const [confirmedNo, , doorNo, abandonedNo] = fake.addEvents(
      pass(t60),
      lockOpened(t60),
      doorOpened(t60),
      pass(t30, '902'),
      lockOpened(t30),
    );
    await events().fetchOnce(item.id);

    expect(await outcomes(item.id)).toMatchObject([
      { serialNo: BigInt(confirmedNo!), outcome: 'confirmed', doorSerialNo: BigInt(doorNo!) },
      { serialNo: BigInt(abandonedNo!), outcome: 'abandoned', doorSerialNo: null, doorOccurredAt: null },
    ]);
    const audit = await auditRows(item.id);

    // В ленте журнала — итог у строки прохода.
    const page = await manager.get<JournalPage>(`/events?devices=${item.id}&sources=access&from=${ago(600).toISOString()}`);
    expect(page.status).toBe(200);
    const passages = page.body.items.filter((entry): entry is AccessJournalEntry => entry.kind === 'access' && entry.category === 'passage');
    expect(passages.map((entry) => [entry.serialNo, entry.passageOutcome])).toEqual([
      [String(abandonedNo), 'abandoned'],
      [String(confirmedNo), 'confirmed'],
    ]);
    expect(await auditRows(item.id)).toBe(audit);

    // Живая лента: итоги последних минут — без страниц журнала.
    const marks = await manager.get<PassageOutcomeMark[]>('/events/passage-outcomes');
    expect(marks.status).toBe(200);
    expect(marks.body.filter((mark) => mark.deviceId === item.id)).toEqual([
      { deviceId: item.id, occurredAt: t30.toISOString(), serialNo: String(abandonedNo), outcome: 'abandoned' },
      { deviceId: item.id, occurredAt: t60.toISOString(), serialNo: String(confirmedNo), outcome: 'confirmed' },
    ]);
  });

  it('повторное чтение того же журнала ничего не добавляет', async () => {
    const item = await device('doorSensor');
    fake.addEvents(pass(ago(40)));
    await events().fetchOnce(item.id);
    fake.addEvents(pass(ago(20), '903'));
    await events().fetchOnce(item.id);
    await events().fetchOnce(item.id);

    expect((await outcomes(item.id)).map((row) => row.outcome)).toEqual(['abandoned', 'abandoned']);
  });

  it('решён проход — транзитный сигнал journal.passageDecided; решать нечего — сигнала нет', async () => {
    const item = await device('doorSensor');
    const publisher = e2e.get(TransientEventsPublisher);
    const sent: string[] = [];
    const original = publisher.publish.bind(publisher);
    publisher.publish = (signal) => {
      sent.push(signal.type);
      original(signal);
    };
    try {
      fake.addEvents(lockOpened(ago(60)));
      await events().fetchOnce(item.id);
      expect(sent).not.toContain('journal.passageDecided');

      fake.addEvents(pass(ago(40)), doorOpened(ago(40)));
      await events().fetchOnce(item.id);
      expect(sent.filter((type) => type === 'journal.passageDecided')).toHaveLength(1);
    } finally {
      publisher.publish = original;
    }
  });

  it('кнопка выхода и взлом проход не подтверждают', async () => {
    const item = await device('doorSensor');
    fake.addEvents(pass(ago(60)), exitButton(ago(60)), doorOpened(ago(60)), pass(ago(30)), forced(ago(30)));
    await events().fetchOnce(item.id);
    expect((await outcomes(item.id)).map((row) => row.outcome)).toEqual(['abandoned', 'abandoned']);
  });

  it('режим «по предъявлению» — проходы не сопоставляются', async () => {
    const item = await device('presentation');
    fake.addEvents(pass(ago(60)));
    await events().fetchOnce(item.id);
    expect(await outcomes(item.id)).toEqual([]);
  });

  it('проходы до включения режима не становятся отказами', async () => {
    const item = await device('doorSensor', ago(45));
    const t30 = ago(30);
    fake.addEvents(pass(ago(60)), pass(t30));
    await events().fetchOnce(item.id);
    expect(await outcomes(item.id)).toMatchObject([{ occurredAt: t30, outcome: 'abandoned' }]);
  });

  it('окно открыто — проход ждёт; по его концу журнал читается снова, и проход становится отказом', async () => {
    const item = await device('doorSensor');
    fake.addEvents(pass(new Date()));
    await events().fetchOnce(item.id);
    expect(await outcomes(item.id)).toEqual([]);

    // Поиск, назначенный на конец окна (1 с), — без сигнала и без опроса.
    await events().whenIdle();
    expect((await outcomes(item.id)).map((row) => row.outcome)).toEqual(['abandoned']);
  });

  it('одно открытие двери — один проход: CHECK и уникальный индекс в passage_outcomes', async () => {
    const item = await device('doorSensor');
    const occurredAt = ago(10);
    const door = { doorOccurredAt: occurredAt, doorSerialNo: 77n };
    await e2e.prisma.passageOutcome.create({
      data: { deviceId: item.id, occurredAt, serialNo: 75n, outcome: 'confirmed', ...door },
    });
    await expectRejects(() =>
      e2e.prisma.passageOutcome.create({ data: { deviceId: item.id, occurredAt, serialNo: 76n, outcome: 'confirmed', ...door } }),
    );
    // Подтверждённый — с открытием, отказ — без него; других итогов нет.
    await expectRejects(() =>
      e2e.prisma.passageOutcome.create({ data: { deviceId: item.id, occurredAt, serialNo: 78n, outcome: 'confirmed' } }),
    );
    await expectRejects(() =>
      e2e.prisma.passageOutcome.create({ data: { deviceId: item.id, occurredAt, serialNo: 79n, outcome: 'abandoned', ...door } }),
    );
    await expectRejects(() =>
      e2e.prisma.passageOutcome.create({ data: { deviceId: item.id, occurredAt, serialNo: 80n, outcome: 'maybe' } }),
    );
  });
});
