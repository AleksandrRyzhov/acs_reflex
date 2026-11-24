import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import type { DeviceItem, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { moveMonthToArchiveForTest } from '../../../testing/events-archive';
import {
  notSupportResponse,
  startFakeIsapiDevice,
  type FakeAcsEventInput,
  type FakeIsapiDevice,
} from '../../../testing/fake-isapi-device';
import { terminalEventsOf } from '../../../testing/terminal-events';
import { EventsArchiveState } from '../../events/events-archive-state';
import { EventsPartitionService } from '../../events/events-partition.service';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents, type DeviceEventSettings } from './device-events';

const MINUTE = 60_000;
const SERIAL = 'DS-EVENTS-ARCHIVE';
const PASS: FakeAcsEventInput = { major: 5, minor: 0x4b, doorNo: 1, currentVerifyMode: 'cardOrFace' };

/** 10-е число месяца `monthsAgo` месяцев назад, полдень UTC. */
function dayOfMonthAgo(monthsAgo: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 10, 12));
}

/**
 * Поздние события терминала в месяц, который уже в архиве (шаг 234, ADR-0047,
 * п. 13): терминал после долгого обрыва присылает событие старше границы.
 * Перенос месяцев — голым SQL (`moveMonthToArchiveForTest`), сервиса ещё нет.
 */
describe('Приём событий: поздние события архивного месяца (e2e)', () => {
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
  const eventSettings: DeviceEventSettings = { ...DEFAULT_DEVICE_EVENT_SETTINGS, pollIntervalMs: 60 * MINUTE, holeConfirmMs: 0 };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: SERIAL } });
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('device-events-archive', {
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
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
  });

  const events = () => e2e.get(DeviceEvents);
  const state = () => e2e.get(EventsArchiveState);

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await events().whenIdle();
  }

  let counter = 0;
  /** Принят, на связи, курсор — в конце пустого журнала. */
  async function started(): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Архив ${counter}-${Date.now()}` });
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
    await events().fetchOnce(created.body.id);
    expect(await e2e.prisma.deviceEventCursor.findUnique({ where: { deviceId: created.body.id } })).toMatchObject({
      lastSerialNo: 0n,
    });
    return res.body;
  }

  const archivedOf = (deviceId: string) =>
    e2e.prisma.eventArchive.findMany({ where: { deviceId, type: null }, orderBy: { serialNo: 'asc' } });

  it('позднее событие архивного месяца пишется в архив; в events его нет; повтор страницы — без дубля', async () => {
    const late = dayOfMonthAgo(6);
    await moveMonthToArchiveForTest(e2e.prisma, late, state());
    const item = await started();
    fake.addEvents({ ...PASS, time: late }, PASS);

    await events().fetchOnce(item.id);

    const archived = await archivedOf(item.id);
    expect(archived).toHaveLength(1);
    // Время устройства правдоподобно: самая старая партиция — с учётом архива.
    expect(archived[0]).toMatchObject({ serialNo: 1n, deviceReportedAt: null, deviceNameSnapshot: item.name });
    expect(Math.abs(archived[0]!.occurredAt.getTime() - late.getTime())).toBeLessThan(1_000);
    const current = await terminalEventsOf(e2e.prisma, item.id);
    expect(current.map((row) => row.serialNo)).toEqual([2n]);
    // Номер — из последовательности events: одна нумерация на журнал с архивом.
    expect(archived[0]!.id).not.toBe(current[0]!.id);

    // Как после kill -9 между вставкой и курсором: страница читается снова.
    await e2e.prisma.deviceEventCursor.update({ where: { deviceId: item.id }, data: { lastSerialNo: 0n } });
    await events().fetchOnce(item.id);
    expect(await archivedOf(item.id)).toHaveLength(1);
    expect(await terminalEventsOf(e2e.prisma, item.id)).toHaveLength(1);
  });

  it('позднее событие в архиве — с видом', async () => {
    const late = dayOfMonthAgo(7);
    await moveMonthToArchiveForTest(e2e.prisma, late, state());
    const item = await started();
    fake.addEvents({ ...PASS, time: late }, { major: 5, minor: 0x1b, doorNo: 1, time: late });

    await events().fetchOnce(item.id);

    expect((await archivedOf(item.id)).map((row) => row.kind)).toEqual(['passage.face', 'door.forcedOpen']);
  });

  it('позднее событие после переноса посреди приёма: вставка падает «нет партиции», после refresh — в архиве, ошибки наружу нет', async () => {
    const late = dayOfMonthAgo(5);
    const item = await started();
    fake.addEvents({ ...PASS, time: late });

    // Перенос проходит между созданием партиции (оно же читает границу) и
    // вставкой: строка уходит в events по устаревшей границе — и получает отказ.
    const partitions = e2e.get(EventsPartitionService);
    const original = partitions.ensurePartitionsFor.bind(partitions);
    const ensure = spyOn(partitions, 'ensurePartitionsFor').mockImplementationOnce(async (dates) => {
      await original(dates);
      await moveMonthToArchiveForTest(e2e.prisma, late, null);
    });
    const refresh = spyOn(state(), 'refresh');
    try {
      await events().fetchOnce(item.id);

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(ensure).toHaveBeenCalledTimes(2);
      expect((await archivedOf(item.id)).map((row) => row.serialNo)).toEqual([1n]);
      expect(await terminalEventsOf(e2e.prisma, item.id)).toHaveLength(0);
      expect(await e2e.prisma.deviceEventCursor.findUnique({ where: { deviceId: item.id } })).toMatchObject({
        lastSerialNo: 1n,
      });
      expect(state().boundary()!.getTime()).toBeGreaterThan(late.getTime());
    } finally {
      ensure.mockRestore();
      refresh.mockRestore();
    }
  });

  it('событие свежего месяца при непустом архиве — в events, как раньше', async () => {
    const item = await started();
    fake.addEvents(PASS);

    await events().fetchOnce(item.id);

    expect(await archivedOf(item.id)).toHaveLength(0);
    expect(await terminalEventsOf(e2e.prisma, item.id)).toHaveLength(1);
  });
});
