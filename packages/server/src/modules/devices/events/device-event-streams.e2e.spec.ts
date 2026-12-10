import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { DeviceItem, DeviceStatus, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { terminalEventsOf } from '../../../testing/terminal-events';
import {
  deployExceedMaxResponse,
  notSupportResponse,
  startFakeIsapiDevice,
  type FakeAcsEventInput,
  type FakeIsapiDevice,
} from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository } from '../devices.repository';
import { DEFAULT_DEVICE_CLOCK_SETTINGS, DEVICE_CLOCK_SETTINGS, type DeviceClockSettings } from '../runtime/device-clocks';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DeviceTerminalSettings } from '../settings/device-terminal-settings';
import {
  DEFAULT_DEVICE_EVENT_STREAM_SETTINGS,
  DEVICE_EVENT_STREAM_SETTINGS,
  DeviceEventStreams,
  streamSilenceMs,
  type DeviceEventStreamSettings,
} from './device-event-streams';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents, type DeviceEventSettings } from './device-events';

const MINUTE = 60_000;
const SERIAL = 'DS-STREAM-0101';
const ACS_EVENT = '/ISAPI/AccessControl/AcsEvent';
const SUBSCRIBE = '/ISAPI/Event/notification/subscribeEvent';
const DEVICE_INFO = '/ISAPI/System/deviceInfo';
const TIME = '/ISAPI/System/time';

// 0x5/0x4b — проход по лицу.
const PASS: FakeAcsEventInput = { major: 5, minor: 0x4b, doorNo: 1, currentVerifyMode: 'cardOrFace' };

/** Polls `condition` until it holds; the stream works in the background, not in the test's await chain. */
async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error('condition not met in time');
    await Bun.sleep(10);
  }
}

/**
 * The event stream as a signal (step 101; stage2 plan, «События устройств»;
 * ADR-0016, «Поток-сигнал»): an adopted online device keeps a `subscribeEvent`
 * stream open, an event in it makes the search by cursor run at once, the
 * search stays the only writer. One fake terminal for the file, heartbeats
 * every 100 ms instead of 10 s.
 */
describe('Поток событий терминала как сигнал (e2e)', () => {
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
  const eventDefaults: DeviceEventSettings = { ...DEFAULT_DEVICE_EVENT_SETTINGS, signalDebounceMs: 20, lateLogRetryMs: [100, 200, 300] };
  const eventSettings: DeviceEventSettings = { ...eventDefaults };
  const streamDefaults: DeviceEventStreamSettings = {
    ...DEFAULT_DEVICE_EVENT_STREAM_SETTINGS,
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    unavailableRetryMs: 60 * MINUTE,
  };
  const streamSettings: DeviceEventStreamSettings = { ...streamDefaults };
  // Heartbeat checks right after the connect's: the tests do not wait a minute.
  const clockDefaults: DeviceClockSettings = { ...DEFAULT_DEVICE_CLOCK_SETTINGS, heartbeatRecheckMinMs: 0 };
  const clockSettings: DeviceClockSettings = { ...clockDefaults };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: SERIAL }, streamHeartbeatMs: 100 });
    e2e = await createE2eApp('device-event-streams', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(DEVICE_EVENT_SETTINGS)
          .useValue(eventSettings)
          .overrideProvider(DEVICE_EVENT_STREAM_SETTINGS)
          .useValue(streamSettings)
          .overrideProvider(DEVICE_CLOCK_SETTINGS)
          .useValue(clockSettings),
    });
    manager = await e2e.operator(['devices.manage', 'devices.view']);
  });

  afterAll(async () => {
    // Closing the app cuts the streams: a fetch left reading one would hang bun test.
    await e2e?.close();
    await fake?.stop();
  });

  beforeEach(async () => {
    Object.assign(eventSettings, eventDefaults);
    Object.assign(streamSettings, streamDefaults);
    Object.assign(clockSettings, clockDefaults);
    fake.setClock({ skewMs: 0 });
    connectionSettings.livenessIntervalMs = 60 * MINUTE;
    fake.silenceStreams(false);
    fake.clearFaults();
    // Earlier tests' devices leave the runtime: their streams are cut.
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
    await tick();
    await until(() => fake.subscriptions === 0);
    fake.clearEventLog();
    fake.clearJournal();
  });

  const events = () => e2e.get(DeviceEvents);
  const streams = () => e2e.get(DeviceEventStreams);

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await events().whenIdle();
  }

  const runtimeDevices = () => e2e.get(DevicesRepository).findRuntimeDevices(e2e.prisma);

  let counter = 0;
  /** Connected, online, adopted — and its stream live (unless not adopted). */
  async function device(options: { adopted?: boolean } = {}): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Поток ${counter}-${Date.now()}` });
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
      // Adoption: the cursor is put at the end of the log, the stream opens.
      await tick();
      await until(() => streams().statusOf(created.body.id).state === 'live');
      await events().whenIdle();
      // Настройки терминала (с картами — на каждом подключении) идут фоном в той же
      // очереди устройства: тест о проверке связи не должен ждать их за ней.
      await e2e.get(DeviceTerminalSettings).whenIdle();
      fake.clearJournal();
    }
    return res.body;
  }

  const rows = (deviceId: string) => terminalEventsOf(e2e.prisma, deviceId);
  const serials = async (deviceId: string) => (await rows(deviceId)).map((row) => Number(row.serialNo));
  const audit = (deviceId: string, type: string) => e2e.prisma.event.findMany({ where: { deviceId, type } });
  const searches = () => fake.journal.filter((r) => r.method === 'POST' && r.path.startsWith(ACS_EVENT) && r.auth === 'ok');
  // Authenticated ones: an opening without a cached nonce adds its 401 handshake to the journal.
  const subscribes = () => fake.journal.filter((r) => r.method === 'POST' && r.path === SUBSCRIBE && r.auth === 'ok');

  it('принятое устройство на связи держит поток: subscribeEvent с heartbeat 10 с, channelMode и eventMode all', async () => {
    const item = await device();

    expect(fake.subscriptions).toBe(1);
    expect(streams().statusOf(item.id)).toMatchObject({ state: 'live', error: null });
    // Further ticks keep the one stream: no second subscription.
    await tick();
    await tick();
    expect(subscribes()).toHaveLength(0);
    expect(fake.subscriptions).toBe(1);
  });

  it('подписка: тело запроса — heartbeat 10, channelMode all, eventMode all', async () => {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Поток тело ${counter}` });
    await manager.put<DeviceItem>(`/devices/${created.body.id}/connection`, {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    } satisfies SaveDeviceConnectionDto);
    await tick();
    await e2e.prisma.device.update({ where: { id: created.body.id }, data: { adoptionState: 'adopted' } });
    await tick();
    await until(() => subscribes().some((r) => r.status === 200));

    const body = new TextDecoder().decode(subscribes().find((r) => r.status === 200)!.body);
    expect(body).toContain('<heartbeat>10</heartbeat>');
    expect(body).toContain('<channelMode>all</channelMode>');
    expect(body).toContain('<eventMode>all</eventMode>');
  });

  it('непринятое устройство: потока нет (как нет и выборки)', async () => {
    const item = await device({ adopted: false });
    await tick();

    expect(fake.subscriptions).toBe(0);
    expect(subscribes()).toHaveLength(0);
    expect(streams().statusOf(item.id).state).toBe('off');
  });

  it('проход в потоке → строка в журнале проходов без опроса, быстрее 2 с', async () => {
    const item = await device();
    const started = performance.now();

    fake.addEvents(PASS);

    await until(async () => (await serials(item.id)).length === 1);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(await serials(item.id)).toEqual([1]);
    // The stream only signalled: the row came from one search by cursor.
    expect(searches()).toHaveLength(1);
    expect(JSON.parse(new TextDecoder().decode(searches()[0]!.body)).AcsEventCond).toMatchObject({ beginSerialNo: 1 });
  });

  it('пачка сигналов: одна выборка в полёте, сигнал во время выборки — ещё одна после неё, без дублей', async () => {
    const item = await device();

    for (let i = 0; i < 40; i++) {
      fake.addEvents(PASS);
      if (i % 10 === 9) await Bun.sleep(15);
    }

    await until(async () => (await serials(item.id)).length === 40);
    await events().whenIdle();
    expect(await serials(item.id)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    // 40 signals, a handful of searches: debounced and one at a time (pages of 30 count twice).
    expect(searches().length).toBeLessThanOrEqual(8);
  });

  it('журнал пишется позже потока: повтор выборки, пока номер не появится; это не потеря', async () => {
    const item = await device();
    fake.hideEvents([1]);
    fake.addEvents(PASS);

    await until(() => searches().length >= 2);
    expect(await serials(item.id)).toEqual([]);
    fake.showEvents();

    await until(async () => (await serials(item.id)).length === 1);
    await events().whenIdle();
    expect(await audit(item.id, 'device.eventsGap')).toHaveLength(0);
  });

  it('номер так и не появился: три повтора (0,5 / 1 / 2 с в бою) — и дальше ждёт опрос', async () => {
    await device();
    fake.hideEvents([1]);
    fake.addEvents(PASS);

    await until(() => searches().length >= 1);
    await events().whenIdle();

    expect(searches()).toHaveLength(1 + eventSettings.lateLogRetryMs.length);
  });

  it('дыра по сигналам потока не объявляется потерей раньше holeConfirmMs: номер, записанный с опозданием, не теряется', async () => {
    const item = await device();
    eventSettings.lateLogRetryMs = [];
    fake.hideEvents([1]);
    fake.addEvents(PASS);
    await until(() => searches().length >= 1);
    await events().whenIdle();

    // Signals keep coming faster than the hole could be judged.
    fake.addEvents(PASS);
    await until(async () => searches().length >= 2);
    fake.addEvents(PASS);
    await until(async () => searches().length >= 3);
    await Bun.sleep(50);
    expect(await audit(item.id, 'device.eventsGap')).toHaveLength(0);

    fake.showEvents();
    fake.addEvents(PASS);
    await until(async () => (await serials(item.id)).length === 4);
    expect(await serials(item.id)).toEqual([1, 2, 3, 4]);
    expect(await audit(item.id, 'device.eventsGap')).toHaveLength(0);
  });

  it('дыра, которая не закрылась за holeConfirmMs, — потеря: проверка назначается сама, без опроса', async () => {
    const item = await device();
    eventSettings.lateLogRetryMs = [];
    eventSettings.holeConfirmMs = 300;
    fake.addEvents(PASS, PASS, PASS);
    fake.removeEvents([2]);

    await until(async () => (await audit(item.id, 'device.eventsGap')).length === 1, 5_000);
    await until(async () => (await serials(item.id)).length === 2);
    expect(await serials(item.id)).toEqual([1, 3]);
    expect((await audit(item.id, 'device.eventsGap'))[0]!.summary).toBe(`Устройство ${item.name}: потеряны события с № 2 по № 2`);
  });

  it('пока поток жив, опрос — страховочный, раз в 5 минут; без потока — раз в 10 с', async () => {
    const item = await device();
    const now = Date.now();
    const list = await runtimeDevices();

    events().maintain(list, now + DEFAULT_DEVICE_EVENT_SETTINGS.pollIntervalMs + 1_000);
    await events().whenIdle();
    expect(searches()).toHaveLength(0);

    events().maintain(list, now + DEFAULT_DEVICE_EVENT_SETTINGS.safetyPollIntervalMs + 1_000);
    await events().whenIdle();
    expect(searches()).toHaveLength(1);

    // The terminal is gone quiet and the stream cut: the next search is due within a poll interval.
    fake.silenceStreams();
    streams().maintain(list, Date.now() + streamSilenceMs(streamSettings) + 1_000);
    await until(() => streams().statusOf(item.id).state !== 'live');
    fake.clearJournal();
    events().maintain(await runtimeDevices(), Date.now() + DEFAULT_DEVICE_EVENT_SETTINGS.pollIntervalMs + 1_000);
    await events().whenIdle();
    expect(searches()).toHaveLength(1);
  });

  it('сторож: поток молчит дольше бюджета (asked+late)×N — оборван и открыт заново', async () => {
    const item = await device();
    fake.silenceStreams();
    const list = await runtimeDevices();
    const silence = streamSilenceMs(streamSettings);

    // Inside the budget (with late skew): kept.
    streams().maintain(list, Date.now() + silence - 5_000);
    expect(streams().statusOf(item.id).state).toBe('live');

    streams().maintain(list, Date.now() + silence + 1_000);
    await until(() => streams().statusOf(item.id).state === 'connecting');
    fake.silenceStreams(false);

    await tick();
    await until(() => streams().statusOf(item.id).state === 'live');
    expect(subscribes()).toHaveLength(1);
    await until(() => fake.subscriptions === 1);
  });

  it('терминал закрыл поток — переподключение с паузой (backoff), не сразу', async () => {
    const item = await device();
    streamSettings.backoffInitialMs = 60_000;
    streamSettings.backoffMaxMs = 60_000;
    // Shorter than stableAfterMs: clean close still uses backoff (not the
    // immediate reopen path for long-lived streams after a face pass).
    streamSettings.stableAfterMs = 60_000;

    fake.closeStreams();
    await until(() => streams().statusOf(item.id).state === 'connecting');
    await tick();
    expect(subscribes()).toHaveLength(0);
    // Clean close must not poke deviceInfo (F-KD after a face pass).
    expect(fake.journal.filter((r) => r.path === DEVICE_INFO)).toHaveLength(0);

    streams().maintain(await runtimeDevices(), Date.now() + 61_000);
    await until(() => streams().statusOf(item.id).state === 'live');
    expect(subscribes()).toHaveLength(1);
  });

  it('терминал закрыл долгий поток после прохода — переоткрытие сразу, без deviceInfo', async () => {
    // livenessInterval far away: only noteTrouble would request deviceInfo.
    const item = await device();
    streamSettings.stableAfterMs = 0;

    fake.closeStreams();
    await until(() => streams().statusOf(item.id).state === 'connecting');
    expect(fake.journal.filter((r) => r.path === DEVICE_INFO)).toHaveLength(0);

    await tick();
    await until(() => streams().statusOf(item.id).state === 'live');
    expect(subscribes()).toHaveLength(1);
    expect((await manager.get<{ state: string }>(`/devices/${item.id}/status`)).body.state).toBe('online');
    expect(fake.journal.filter((r) => r.path === DEVICE_INFO)).toHaveLength(0);
  });

  it('терминал отверг подписку — «только опрос» раз в 10 с, подписка не повторяется до unavailableRetryMs', async () => {
    const original = fake.routeOf('POST', SUBSCRIBE)!;
    fake.route('POST', SUBSCRIBE, () => notSupportResponse());
    try {
      const item = await device({ adopted: false });
      await e2e.prisma.device.update({ where: { id: item.id }, data: { adoptionState: 'adopted' } });
      await tick();
      await until(() => streams().statusOf(item.id).state === 'pollOnly');
      expect(streams().statusOf(item.id).error?.code).toBe('device.notSupported');

      await tick();
      await tick();
      expect(subscribes()).toHaveLength(1);

      // Polling is all there is — every 10 s.
      fake.clearJournal();
      fake.addEvents(PASS);
      events().maintain(await runtimeDevices(), Date.now() + DEFAULT_DEVICE_EVENT_SETTINGS.pollIntervalMs + 1_000);
      await events().whenIdle();
      expect(await serials(item.id)).toEqual([1]);

      // Asked again after unavailableRetryMs.
      fake.route('POST', SUBSCRIBE, original);
      streams().maintain(await runtimeDevices(), Date.now() + streamSettings.unavailableRetryMs + 1_000);
      await until(() => streams().statusOf(item.id).state === 'live');
    } finally {
      fake.route('POST', SUBSCRIBE, original);
    }
  });

  it('терминал ещё держит прежнюю подписку (deployExceedMax) — переподключение с backoff, не «только опрос»', async () => {
    const original = fake.routeOf('POST', SUBSCRIBE)!;
    // The old subscription lets go after two refusals.
    let refusals = 2;
    fake.route('POST', SUBSCRIBE, (request) => (refusals-- > 0 ? deployExceedMaxResponse() : original(request)));
    try {
      const item = await device({ adopted: false });
      await e2e.prisma.device.update({ where: { id: item.id }, data: { adoptionState: 'adopted' } });
      await tick();
      await until(() => streams().statusOf(item.id).error?.code === 'device.subscriptionsTaken');
      expect(streams().statusOf(item.id).state).toBe('connecting');

      // Backoff 0 in this file: the next ticks ask again, long before unavailableRetryMs.
      await until(async () => {
        await tick();
        return streams().statusOf(item.id).state === 'live';
      });
      expect(subscribes()).toHaveLength(3);
      expect(streams().statusOf(item.id).error).toBeNull();
    } finally {
      fake.route('POST', SUBSCRIBE, original);
    }
  });

  it('heartbeat потока — признак «на связи»: пока он идёт, deviceInfo для проверки связи не запрашивается', async () => {
    // Before connecting: the interval is laid out at the connection.
    connectionSettings.livenessIntervalMs = 150;
    const item = await device();

    for (let i = 0; i < 6; i++) {
      await Bun.sleep(100);
      await tick();
    }
    expect(fake.journal.filter((r) => r.path === DEVICE_INFO)).toHaveLength(0);
    const seen = (await manager.get<{ lastSeenAt: string }>(`/devices/${item.id}/status`)).body.lastSeenAt;
    expect(Date.now() - Date.parse(seen)).toBeLessThan(1_000);

    // The stream goes silent: the connection is checked again the old way.
    fake.silenceStreams();
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(100);
      await tick();
    }
    expect(fake.journal.filter((r) => r.path === DEVICE_INFO).length).toBeGreaterThan(0);
  });

  it('поток замолчал — сторож рвёт поток; silent-cut сам deviceInfo не форсирует', async () => {
    // livenessIntervalMs is far away: only an explicit noteTrouble would poke.
    // Silent cut must not poke — half-open sockets are still found when
    // heartbeats stop and the ordinary liveness interval expires (test above).
    const item = await device();

    fake.silenceStreams();
    streams().maintain(await runtimeDevices(), Date.now() + streamSilenceMs(streamSettings) + 1_000);
    await until(() => streams().statusOf(item.id).state === 'connecting');
    await tick();
    expect(fake.journal.filter((r) => r.path === DEVICE_INFO)).toHaveLength(0);
    expect((await manager.get<{ state: string }>(`/devices/${item.id}/status`)).body.state).toBe('online');
  });

  it('устройство выключено — поток закрыт, состояние «нет потока»', async () => {
    const item = await device();

    await e2e.prisma.device.update({ where: { id: item.id }, data: { enabled: false } });
    await tick();

    await until(() => fake.subscriptions === 0);
    await until(() => streams().statusOf(item.id).state === 'off');
  });

  const timeReads = () => fake.journal.filter((r) => r.method === 'GET' && r.path === TIME);
  const timeWrites = () => fake.journal.filter((r) => r.method === 'PUT' && r.path === TIME);

  it('часы терминала ушли больше чем на 3 с — время выставляется по heartbeat сразу, не через час', async () => {
    const item = await device();
    fake.setClock({ skewMs: -10_000 });

    // Heartbeats every 100 ms carry the drifted clock; the next tick checks and sets it.
    await until(async () => {
      await tick();
      return timeWrites().length === 1;
    });
    const clock = (await manager.get<DeviceStatus>(`/devices/${item.id}/status`)).body.clock;
    expect(clock).toMatchObject({ outcome: 'corrected' });
    expect(Math.abs(clock!.skewMs! + 10_000)).toBeLessThan(1_500);

    // Set: the heartbeats agree with the server again — no more checks.
    fake.clearJournal();
    await Bun.sleep(300);
    await tick();
    expect(timeReads()).toHaveLength(0);
  });

  it('heartbeat в пределах 3 с — проверки часов нет', async () => {
    await device();
    fake.setClock({ skewMs: 2_000 });

    await Bun.sleep(300);
    await tick();
    expect(timeReads()).toHaveLength(0);
  });

  it('проверка по heartbeat — не чаще раза в heartbeatRecheckMinMs после предыдущей', async () => {
    await device();
    clockSettings.heartbeatRecheckMinMs = 60 * MINUTE;
    fake.setClock({ skewMs: 10_000 });

    // The connect has just checked: an hour has not passed since.
    await Bun.sleep(300);
    await tick();
    expect(timeReads()).toHaveLength(0);
  });
});
