import { afterEach, describe, expect, it } from 'bun:test';
import type { AppConfigService } from '../../../config/app-config.service';
import type { PrismaService } from '../../../database/prisma.service';
import type { ActivationService } from '../../license/activation.service';
import type { LicenseService } from '../../license/license.service';
import type { DeviceConnections } from '../connection/device-connections';
import type { DevicesRepository, RuntimeDevice } from '../devices.repository';
import type { DeviceEventStreams } from '../events/device-event-streams';
import type { DeviceEvents } from '../events/device-events';
import type { DevicePassagePhotos } from '../events/device-passage-photos';
import type { DeviceNetworkService } from '../settings/device-network.service';
import type { IntercomPhonebookSync } from '../intercom/intercom-phonebook-sync';
import type { DeviceTerminalSettings } from '../settings/device-terminal-settings';
import type { SyncTrigger } from '../sync/sync-trigger';
import { DeviceLanes } from './device-lanes';
import { DeviceSupervisor } from './device-supervisor';

/**
 * Supervisor logic on stubs: readiness, timer, lanes, shutdown. The device
 * list query itself runs against a real database in device-supervisor.e2e.spec.ts.
 */
type Stubs = {
  /** Лицензия записана (действует или в ограниченном режиме). */
  licensed: boolean;
  /** Ограниченный режим (ADR-0027): записана, но недействительна. */
  restricted: boolean;
  stage: 'activation' | 'setup' | 'ready';
  deviceIds: string[];
  workersEnabled: boolean;
  stageCalls: number;
  listCalls: number;
  maintained: string[][];
};

const supervisors: DeviceSupervisor[] = [];

afterEach(async () => {
  for (const supervisor of supervisors.splice(0)) await supervisor.onModuleDestroy();
});

function makeSupervisor(overrides: Partial<Stubs> = {}, options: { tickMs?: number; deadlineMs?: number } = {}) {
  const stubs: Stubs = {
    licensed: true,
    restricted: false,
    stage: 'ready',
    deviceIds: [],
    workersEnabled: false,
    stageCalls: 0,
    listCalls: 0,
    maintained: [],
    ...overrides,
  };
  const lanes = new DeviceLanes(15_000);
  const supervisor = new DeviceSupervisor(
    { get deviceWorkersEnabled() { return stubs.workersEnabled; } } as unknown as AppConfigService,
    {} as PrismaService,
    {
      getState: () => ({
        licensed: stubs.licensed,
        activated: stubs.licensed && !stubs.restricted,
        restricted: stubs.restricted,
        degraded: false,
        changedComponents: [],
        hasSuperadmin: true,
      }),
    } as unknown as LicenseService,
    {
      stage: async () => {
        stubs.stageCalls++;
        return stubs.stage;
      },
    } as unknown as ActivationService,
    {
      findRuntimeDevices: async () => {
        stubs.listCalls++;
        return stubs.deviceIds.map((id) => ({ id }) as RuntimeDevice);
      },
    } as unknown as DevicesRepository,
    lanes,
    // The state machine has its own tests (device-connections.e2e.spec.ts).
    {
      maintain: (devices: readonly RuntimeDevice[]) => {
        stubs.maintained.push(devices.map((device) => device.id));
      },
      shutdown: async () => true,
    } as unknown as DeviceConnections,
    // Ingestion has its own tests (device-events.e2e.spec.ts).
    { maintain: () => undefined, shutdown: async () => true } as unknown as DeviceEvents,
    // The streams have their own tests (device-event-streams.e2e.spec.ts).
    { maintain: () => undefined, shutdown: async () => true } as unknown as DeviceEventStreams,
    // Passage photos too (device-passage-photos.e2e.spec.ts).
    { maintain: () => undefined, shutdown: async () => true } as unknown as DevicePassagePhotos,
    // Terminal settings too (device-settings.e2e.spec.ts).
    { maintain: () => undefined, shutdown: async () => true } as unknown as DeviceTerminalSettings,
    { maintain: () => undefined, shutdown: async () => true } as unknown as IntercomPhonebookSync,
    // The sync trigger too (sync-trigger.spec.ts).
    { maintain: () => undefined, shutdown: async () => true } as unknown as SyncTrigger,
    // The IP change too (device-network.e2e.spec.ts).
    { shutdown: async () => true } as unknown as DeviceNetworkService,
    options.tickMs ?? 1_000,
    options.deadlineMs ?? 8_000,
  );
  supervisors.push(supervisor);
  return { supervisor, lanes, stubs };
}

describe('DeviceSupervisor', () => {
  it('без лицензии устройства не трогаются: даже список не читается', async () => {
    const { supervisor, stubs } = makeSupervisor({ licensed: false });
    expect(await supervisor.runOnce()).toEqual({ kind: 'notReady' });
    expect(stubs.listCalls).toBe(0);
  });

  it('пока настройка не завершена — не работает; завершённая настройка запоминается', async () => {
    const { supervisor, stubs } = makeSupervisor({ stage: 'setup', deviceIds: ['a'] });
    expect(await supervisor.runOnce()).toEqual({ kind: 'notReady' });

    stubs.stage = 'ready';
    expect(await supervisor.runOnce()).toEqual({ kind: 'ran', deviceIds: ['a'] });
    await supervisor.runOnce();
    // Setup is checked until it is done, then never again: no extra query a second.
    expect(stubs.stageCalls).toBe(2);
  });

  it('тик отдаёт устройства машине состояний связи; без готовности — нет', async () => {
    const { supervisor, stubs } = makeSupervisor({ deviceIds: ['a', 'b'] });
    await supervisor.runOnce();
    stubs.licensed = false;
    await supervisor.runOnce();
    expect(stubs.maintained).toEqual([['a', 'b']]);
  });

  it('лицензия, которой не стало, останавливает работу и после завершённой настройки', async () => {
    const { supervisor, stubs } = makeSupervisor();
    expect((await supervisor.runOnce()).kind).toBe('ran');
    stubs.licensed = false;
    expect((await supervisor.runOnce()).kind).toBe('notReady');
  });

  it('ограниченный режим (ADR-0027) устройства не останавливает: отзыв доступа должен дойти до терминалов', async () => {
    const { supervisor } = makeSupervisor({ restricted: true, deviceIds: ['a'] });
    expect(await supervisor.runOnce()).toEqual({ kind: 'ran', deviceIds: ['a'] });
  });

  it('тик убирает простаивающие очереди устройств, которых больше нет в работе, и не трогает занятые', async () => {
    const { supervisor, lanes, stubs } = makeSupervisor({ deviceIds: ['kept'] });
    lanes.laneOf('kept');
    const removed = lanes.laneOf('removed');
    let release!: () => void;
    const busyTask = lanes.laneOf('busy').run('settings', () => new Promise<void>((resolve) => (release = resolve)));

    await supervisor.runOnce();
    expect(lanes.deviceIds().sort()).toEqual(['busy', 'kept']);
    expect(removed.closed).toBe(true);

    release();
    await busyTask;
    stubs.deviceIds = [];
    await supervisor.runOnce();
    expect(lanes.deviceIds()).toEqual([]);
  });

  it('при выключенных воркерах таймер не запускается', async () => {
    const { supervisor, stubs } = makeSupervisor({ workersEnabled: false }, { tickMs: 5 });
    supervisor.onModuleInit();
    await Bun.sleep(40);
    expect(stubs.listCalls).toBe(0);
  });

  it('при включённых воркерах тик идёт по таймеру', async () => {
    const { supervisor, stubs } = makeSupervisor({ workersEnabled: true }, { tickMs: 5 });
    supervisor.onModuleInit();
    await Bun.sleep(60);
    expect(stubs.listCalls).toBeGreaterThan(1);
  });

  it('остановка обрывает запрос в полёте и отклоняет очередь', async () => {
    const { supervisor, lanes } = makeSupervisor();
    const lane = lanes.laneOf('device');
    let aborted = false;
    const inFlight = lane.run('bulk', ({ signal }) => {
      return new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          resolve();
        });
      });
    });
    const queued = lane.run('apply', async () => 'never').catch(() => 'rejected');

    await supervisor.onModuleDestroy();
    await inFlight;
    expect(aborted).toBe(true);
    expect(await queued).toBe('rejected');
    // After shutdown a lane refuses at once: no request goes out after app.close().
    expect(await lanes.laneOf('device').run('door', async () => 'late').catch(() => 'refused')).toBe('refused');
  });

  it('остановка укладывается в дедлайн, даже если задача не слушает сигнал', async () => {
    const { supervisor, lanes } = makeSupervisor({}, { deadlineMs: 50 });
    let finish!: () => void;
    void lanes.laneOf('device').run('bulk', () => new Promise<void>((resolve) => (finish = resolve)));
    await Bun.sleep(0);

    const started = performance.now();
    await supervisor.onModuleDestroy();
    expect(performance.now() - started).toBeLessThan(1_000);
    finish();
  });
});
