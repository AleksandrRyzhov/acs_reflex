import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { AccessJournalEntry, DeviceItem, JournalPage, PhotoControlLatest, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { expectRejects } from '../../../testing/expect-rejects';
import {
  notSupportResponse,
  startFakeIsapiDevice,
  type FakeAcsEventInput,
  type FakeIsapiDevice,
} from '../../../testing/fake-isapi-device';
import { terminalEventsOf } from '../../../testing/terminal-events';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents, type DeviceEventSettings } from './device-events';

const MINUTE = 60_000;
const SERIAL = 'DS-MOVEMENT-0134';

// 0x5/0x4b — доступ по лицу; 0x5/0x50 — отказ: лицо не распознано.
const PASS: FakeAcsEventInput = { major: 5, minor: 0x4b, doorNo: 1, currentVerifyMode: 'cardOrFace' };
const DENIED: FakeAcsEventInput = { major: 5, minor: 0x50, doorNo: 1 };
// Кнопка выхода: нажата / отпущена.
const BUTTON_PRESSED: FakeAcsEventInput = { major: 5, minor: 0x17, doorNo: 1 };
const BUTTON_RELEASED: FakeAcsEventInput = { major: 5, minor: 0x18, doorNo: 1 };
// «Дверь открыта» (датчик) и удалённое открытие.
const DOOR_OPENED: FakeAcsEventInput = { major: 5, minor: 0x19, doorNo: 1 };
const REMOTE_OPEN: FakeAcsEventInput = { major: 3, minor: 0x400, doorNo: 1 };

/**
 * Направление в событиях (шаг 134, ADR-0025, п. 5–9): приём пишет «откуда —
 * куда» по размещению двери, журнал и фотоконтроль отдают его с именами зон,
 * удаление устройства и скрытие зоны его не стирают.
 */
describe('Направление в событиях (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  let viewer: E2eClient;
  const zones = {} as { street: number; office: number; hall: number; store: number };
  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };
  const eventSettings: DeviceEventSettings = { ...DEFAULT_DEVICE_EVENT_SETTINGS, pollIntervalMs: 60 * MINUTE, holeConfirmMs: 0 };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: SERIAL } });
    // Только поиск по курсору: поток добавил бы свои поиски (как в device-events.e2e.spec.ts).
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('event-movement', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(DEVICE_EVENT_SETTINGS)
          .useValue(eventSettings),
    });
    manager = await e2e.operator(['devices.manage', 'devices.view', 'territories.manage', 'territories.view']);
    viewer = await e2e.operator(['journal.view', 'devices.view', 'photoControl.view']);
    for (const [key, name] of [
      ['street', 'Улица'],
      ['office', 'Офис'],
      ['hall', 'Холл'],
      ['store', 'Склад'],
    ] as const) {
      zones[key] = (await e2e.prisma.territory.create({ data: { name } })).id;
    }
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
    // Одна фейковая дверь на файл: устройства прежних тестов выходят из работы.
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  let counter = 0;
  /** Подключено, принято, курсор — в конце пустого журнала терминала. */
  async function door(): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Дверь ${counter}-${Date.now()}` });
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
    await e2e.prisma.device.update({ where: { id: created.body.id }, data: { adoptionState: 'adopted' } });
    await fetchOnce(created.body.id);
    return res.body;
  }

  async function place(
    deviceId: string,
    placement: {
      territoryId: number | null;
      outerTerritoryId?: number | null;
      terminalDirection?: 'in' | 'out' | null;
      buttonDirection?: 'in' | 'out' | null;
    },
  ): Promise<void> {
    const res = await manager.put(`/devices/${deviceId}/placement`, {
      outerTerritoryId: null,
      terminalDirection: null,
      buttonDirection: null,
      ...placement,
    });
    expect(res.status).toBe(200);
  }

  const fetchOnce = (deviceId: string) => e2e.get(DeviceEvents).fetchOnce(deviceId);
  const movements = async (deviceId: string) =>
    (await terminalEventsOf(e2e.prisma, deviceId)).map((row) => ({
      minor: row.minor,
      from: row.fromTerritoryId,
      to: row.toTerritoryId,
    }));

  async function journal(query: string): Promise<JournalPage> {
    const res = await viewer.get<JournalPage>(`/events?${query}`);
    expect(res.status).toBe(200);
    return res.body;
  }
  const accessEntries = (page: JournalPage) =>
    page.items.filter((entry): entry is AccessJournalEntry => entry.kind === 'access');

  it('проход пишет откуда-куда по размещению двери', async () => {
    const item = await door();
    // Вход в офис с улицы: терминал пускает внутрь.
    await place(item.id, { territoryId: zones.office, outerTerritoryId: zones.street, terminalDirection: 'in' });
    fake.addEvents(PASS, DENIED);
    await fetchOnce(item.id);

    expect(await movements(item.id)).toEqual([
      { minor: 0x4b, from: zones.street, to: zones.office },
      { minor: 0x50, from: zones.street, to: zones.office },
    ]);

    // Вторая сторона снаружи, терминал выпускает: из офиса наружу.
    await place(item.id, { territoryId: zones.office, terminalDirection: 'out' });
    fake.addEvents(PASS);
    await fetchOnce(item.id);
    expect((await movements(item.id)).at(-1)).toEqual({ minor: 0x4b, from: zones.office, to: null });

    // Журнал отдаёт направление с именами зон.
    const [newest] = accessEntries(await journal(`devices=${item.id}`));
    expect(newest!.movement).toEqual({ from: { id: zones.office, name: 'Офис', deleted: false }, to: null });

    // Фотоконтроль: «Офис → Снаружи».
    const latest = await viewer.get<PhotoControlLatest>(`/photo-control/devices/${item.id}/latest`);
    expect(latest.status).toBe(200);
    expect(latest.body.passage?.movement).toEqual({ from: { id: zones.office, name: 'Офис', deleted: false }, to: null });
  });

  it('нажатие кнопки пишет направление кнопки, отпускание — нет', async () => {
    const item = await door();
    await place(item.id, { territoryId: zones.office, terminalDirection: 'in', buttonDirection: 'out' });
    fake.addEvents(BUTTON_PRESSED, BUTTON_RELEASED);
    await fetchOnce(item.id);

    expect(await movements(item.id)).toEqual([
      { minor: 0x17, from: zones.office, to: null },
      { minor: 0x18, from: null, to: null },
    ]);
  });

  it('событие двери и удалённое открытие направления не получают', async () => {
    const item = await door();
    await place(item.id, { territoryId: zones.office, terminalDirection: 'in', buttonDirection: 'out' });
    fake.addEvents(DOOR_OPENED, REMOTE_OPEN);
    await fetchOnce(item.id);

    const rows = await terminalEventsOf(e2e.prisma, item.id);
    expect(rows.map((row) => [row.major, row.minor])).toEqual([
      [5, 0x19],
      [3, 0x400],
    ]);
    expect(rows.every((row) => row.fromTerritoryId === null && row.toTerritoryId === null)).toBe(true);
    const entries = accessEntries(await journal(`devices=${item.id}`));
    expect(entries.map((entry) => entry.movement)).toEqual([null, null]);
  });

  it('смена размещения не меняет уже записанные строки', async () => {
    const item = await door();
    await place(item.id, { territoryId: zones.office, outerTerritoryId: zones.hall, terminalDirection: 'in' });
    fake.addEvents(PASS);
    await fetchOnce(item.id);

    // Дверь перевесили: новые проходы — по новому размещению, прошлые остаются.
    await place(item.id, { territoryId: zones.store, terminalDirection: 'out' });
    fake.addEvents(PASS);
    await fetchOnce(item.id);
    // Сняли с зоны: направления больше нет.
    await place(item.id, { territoryId: null });
    fake.addEvents(PASS);
    await fetchOnce(item.id);

    expect(await movements(item.id)).toEqual([
      { minor: 0x4b, from: zones.hall, to: zones.office },
      { minor: 0x4b, from: zones.store, to: null },
      { minor: 0x4b, from: null, to: null },
    ]);
  });

  it('проходы удалённого устройства сохраняют направление в журнале', async () => {
    const item = await door();
    await place(item.id, { territoryId: zones.office, outerTerritoryId: zones.street, terminalDirection: 'in' });
    fake.addEvents(PASS);
    await fetchOnce(item.id);

    const removed = await manager.delete(`/devices/${item.id}?notCleared=true`);
    expect(removed.status).toBe(204);
    expect(await e2e.prisma.device.findUnique({ where: { id: item.id } })).toBeNull();

    const [entry] = accessEntries(await journal(`devices=${item.id}`));
    expect(entry).toMatchObject({ deviceDeleted: true, deviceName: item.name });
    expect(entry!.movement).toEqual({
      from: { id: zones.street, name: 'Улица', deleted: false },
      to: { id: zones.office, name: 'Офис', deleted: false },
    });
  });

  it('скрытая зона в журнале — с пометкой deleted', async () => {
    const archive = (await e2e.prisma.territory.create({ data: { name: 'Архив' } })).id;
    const item = await door();
    await place(item.id, { territoryId: archive, terminalDirection: 'in' });
    fake.addEvents(PASS);
    await fetchOnce(item.id);

    // Зону с дверью скрыть нельзя (territory.hasDoors) — сначала дверь уходит из неё.
    await place(item.id, { territoryId: null });
    const hidden = await manager.delete(`/territories/${archive}`);
    expect(hidden.status).toBe(204);

    const [entry] = accessEntries(await journal(`devices=${item.id}`));
    expect(entry!.movement).toEqual({ from: null, to: { id: archive, name: 'Архив', deleted: true } });
  });

  it('фильтр по зоне берёт и откуда, и куда, и не берёт записи аудита', async () => {
    const lab = (await e2e.prisma.territory.create({ data: { name: 'Лаборатория' } })).id;
    const entrance = await door();
    // Вход в лабораторию из холла.
    await place(entrance.id, { territoryId: lab, outerTerritoryId: zones.hall, terminalDirection: 'in' });
    fake.addEvents(PASS);
    await fetchOnce(entrance.id);

    const exit = await door();
    // Выход из лаборатории на склад: лаборатория — «откуда».
    await place(exit.id, { territoryId: lab, outerTerritoryId: zones.store, terminalDirection: 'out' });
    // Проход мимо лаборатории: холл → офис.
    fake.addEvents(PASS);
    await fetchOnce(exit.id);
    await place(exit.id, { territoryId: zones.office, outerTerritoryId: zones.hall, terminalDirection: 'in' });
    fake.addEvents(PASS);
    await fetchOnce(exit.id);

    // У этих устройств есть записи аудита (размещение изменено) — фильтр по зоне их не выводит.
    const audit = await e2e.prisma.event.count({ where: { deviceId: { in: [entrance.id, exit.id] }, type: { not: null } } });
    expect(audit).toBeGreaterThan(0);

    const page = await journal(`territories=${lab}`);
    expect(page.items.every((entry) => entry.kind === 'access')).toBe(true);
    expect(
      page.items.map((entry) => {
        const { movement } = entry as AccessJournalEntry;
        return [movement?.from?.id ?? null, movement?.to?.id ?? null];
      }),
    ).toEqual([
      [lab, zones.store],
      [zones.hall, lab],
    ]);
  });

  it('CHECK: запись аудита с зоной отвергается БД', async () => {
    const auditRow = { type: 'device.placementChanged', summary: 'Размещение изменено' };
    await expectRejects(() => e2e.prisma.event.create({ data: { ...auditRow, toTerritoryId: zones.office } }));
    // Та же запись без зоны — проходит: отказ дал именно CHECK events_movement.
    await e2e.prisma.event.create({ data: auditRow });
  });

  it('CHECK: откуда равно куда отвергается БД', async () => {
    const terminalRow = {
      deviceId: crypto.randomUUID(),
      deviceNameSnapshot: 'Дверь (снимок)',
      major: 5,
      minor: 0x4b,
      kind: 'passage.face',
      receivedAt: new Date(),
    };
    await expectRejects(() =>
      e2e.prisma.event.create({
        data: { ...terminalRow, serialNo: 900_001n, fromTerritoryId: zones.office, toTerritoryId: zones.office },
      }),
    );
    // Та же строка с разными сторонами — проходит: отказ дал именно CHECK events_movement.
    await e2e.prisma.event.create({
      data: { ...terminalRow, serialNo: 900_002n, fromTerritoryId: zones.hall, toTerritoryId: zones.office },
    });
  });
});
