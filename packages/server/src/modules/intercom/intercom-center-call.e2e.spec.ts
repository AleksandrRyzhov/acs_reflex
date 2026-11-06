import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { CurrentUser, DeviceItem, ErrorResponse, IncomingCallView, IntercomNumberView, JournalPage } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../testing/fake-isapi-device';
import { startFakeRtspServer, type FakeRtspServer } from '../../testing/fake-rtsp-server';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../devices/connection/device-connection.constants';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DeviceEventStreams } from '../devices/events/device-event-streams';
import { DeviceEvents } from '../devices/events/device-events';
import { DeviceSupervisor } from '../devices/runtime/device-supervisor';
import { SseHub } from '../sse/sse.hub';
import { INTERCOM_CALL_SETTINGS, type IntercomCallSettings } from './calls/intercom-call.settings';
import { IntercomCalls } from './calls/intercom-calls';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS, type IntercomTalkSettings } from './talk/intercom-talk.settings';

const MINUTE = 60_000;
const CREDENTIALS = { login: 'admin', password: 'Fake-Passw0rd-89' };

/** Окно звонка короткое: таймаут движка проверяется за секунды, а не за 130 с. */
const CALLS: IntercomCallSettings = { ringTimeoutMs: 2_500, admitDelayMs: 0 };

/** Тишина длиннее теста: разговор кладёт трубку оператор, а не таймер. */
const TALK: IntercomTalkSettings = { ...DEFAULT_INTERCOM_TALK_SETTINGS, silenceMs: 30_000, tickMs: 25, connectTimeoutMs: 1_000 };

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('condition not met in time');
    await Bun.sleep(20);
  }
}

interface Ear {
  events: string[];
  close: () => Promise<void>;
}

/**
 * Шаг 178: кнопка «Центр» — часть `voiceTalkEvent` потока `subscribeEvent` фейкового
 * терминала. Звонит адресатам номера «Центра» (общего или своего у терминала) тем же
 * движком, что вызов по номеру; ответ и отбой — `callSignal`, разговор — `TwoWayAudio`.
 * Отказа «Центру» нет: на него терминал говорит «линия занята» (ADR-0042).
 */
describe('Кнопка «Центр» (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let anna: E2eClient;
  let boris: E2eClient;
  let carl: E2eClient;
  let stranger: E2eClient;
  let isapi: FakeIsapiDevice;
  let rtsp: FakeRtspServer;
  let deviceId: string;
  const ids = { anna: '', boris: '', carl: '', stranger: '' };
  const numbers = { center: '', guard: '' };
  const ears: Ear[] = [];

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  const engine = () => e2e.get(IntercomCalls);

  beforeAll(async () => {
    rtsp = await startFakeRtspServer({ username: CREDENTIALS.login, password: CREDENTIALS.password, gopLength: 25 });
    isapi = startFakeIsapiDevice({ credentials: CREDENTIALS, identity: { serialNumber: 'DS-CENTER-0178' }, rtsp, streamHeartbeatMs: 200 });
    e2e = await createE2eApp('intercom-center-call', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(INTERCOM_TALK_SETTINGS)
          .useValue(TALK)
          .overrideProvider(INTERCOM_CALL_SETTINGS)
          .useValue(CALLS),
    });
    admin = await e2e.operator(['devices.manage', 'devices.control', 'intercom.manage', 'journal.view']);
    anna = await e2e.operator();
    boris = await e2e.operator();
    carl = await e2e.operator();
    stranger = await e2e.operator();
    for (const [key, client, name] of [
      ['anna', anna, 'Анна'],
      ['boris', boris, 'Борис'],
      ['carl', carl, 'Карл'],
      ['stranger', stranger, 'Посторонний'],
    ] as const) {
      ids[key] = (await client.get<CurrentUser>('/auth/me')).body.id;
      await e2e.prisma.user.update({ where: { id: ids[key] }, data: { displayName: name } });
    }

    const created = await admin.post<DeviceItem>('/devices', { name: 'Проходная' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection = { host: '127.0.0.1', port: isapi.port, scheme: 'http' as const, ...CREDENTIALS };
    expect((await admin.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });

    const center = await admin.post<IntercomNumberView>('/intercom/numbers', {
      number: '10',
      name: 'Центр',
      canOpenDoor: true,
      allTerminals: true,
      recipientIds: [ids.anna, ids.boris],
    });
    expect(center.status).toBe(201);
    numbers.center = center.body.id;
    // Номер не набирается с этого терминала, но «Центр» его выбрал явно — область не проверяется.
    const other = await admin.post<DeviceItem>('/devices', { name: 'Склад' });
    expect(other.status).toBe(201);
    const guard = await admin.post<IntercomNumberView>('/intercom/numbers', {
      number: '11',
      name: 'Охрана',
      canOpenDoor: false,
      allTerminals: false,
      recipientIds: [ids.carl],
      deviceIds: [other.body.id],
    });
    expect(guard.status).toBe(201);
    numbers.guard = guard.body.id;
    expect((await admin.put('/intercom/settings', { centerNumberId: numbers.center })).status).toBe(200);

    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();
    // Поток открывается со второго прохода: в первом связь ещё проверялась.
    await e2e.get(DeviceSupervisor).runOnce();
    await until(() => e2e.get(DeviceEventStreams).statusOf(deviceId).state === 'live');
    await e2e.get(DeviceEvents).whenIdle();
  });

  afterEach(async () => {
    await Promise.all(ears.splice(0).map((ear) => ear.close()));
    if (!e2e) return;
    if (engine().state.calls > 0) isapi.cancelCall();
    await until(() => engine().state.calls === 0, 3_000).catch(() => undefined);
    isapi.callSignals.length = 0;
  });

  afterAll(async () => {
    await e2e?.close();
    await isapi?.stop();
    await rtsp?.stop();
  });

  async function listen(client: E2eClient, userId: string): Promise<Ear> {
    const response = await client.raw('/sse');
    if (!response.ok || !response.body) throw new Error(`sse ${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const ear: Ear = { events: [], close: async () => undefined };
    let buffer = '';
    const pump = (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let split = buffer.indexOf('\n\n');
          while (split >= 0) {
            const line = buffer.slice(0, split).split('\n').find((item) => item.startsWith('event: '));
            if (line) ear.events.push(line.slice(7));
            buffer = buffer.slice(split + 2);
            split = buffer.indexOf('\n\n');
          }
        }
      } catch {
        // отмена чтения
      }
    })();
    ear.close = async () => {
      await reader.cancel().catch(() => undefined);
      await pump;
      await until(() => e2e.get(SseHub).connectionsOf(userId).length === 0).catch(() => undefined);
    };
    ears.push(ear);
    await until(() => e2e.get(SseHub).connectionsOf(userId).length > 0);
    return ear;
  }

  async function ringing(client: E2eClient): Promise<IncomingCallView> {
    let view: IncomingCallView | undefined;
    await until(async () => {
      view = (await client.get<IncomingCallView[]>('/intercom/calls/mine')).body.find((item) => item.state === 'ringing');
      return view !== undefined;
    });
    return view!;
  }

  async function summaries(type: string): Promise<string[]> {
    const rows = await e2e.prisma.event.findMany({ where: { type }, orderBy: { id: 'asc' }, select: { summary: true } });
    return rows.map((row) => row.summary ?? '');
  }

  async function missedAfter(before: number): Promise<string> {
    await until(async () => (await summaries('intercom.callMissed')).length === before + 1);
    return (await summaries('intercom.callMissed')).at(-1)!;
  }

  it('request → звонит адресатам номера «Центра», не другим', async () => {
    const annaEar = await listen(anna, ids.anna);
    const borisEar = await listen(boris, ids.boris);
    const carlEar = await listen(carl, ids.carl);
    const strangerEar = await listen(stranger, ids.stranger);
    isapi.ring();

    const view = await ringing(anna);
    await until(() => annaEar.events.includes('intercom.callForMe') && borisEar.events.includes('intercom.callForMe'));
    expect(view.device).toMatchObject({ id: deviceId, name: 'Проходная' });
    expect(view.number).toEqual({ number: '10', name: 'Центр', canOpenDoor: true });
    expect((await boris.get<IncomingCallView[]>('/intercom/calls/mine')).body.map((item) => item.callId)).toEqual([view.callId]);
    expect(carlEar.events).not.toContain('intercom.callForMe');
    expect(strangerEar.events).not.toContain('intercom.callForMe');
    expect((await carl.get<IncomingCallView[]>('/intercom/calls/mine')).body).toEqual([]);
    expect(isapi.callSignals).toEqual([]);
  });

  it('у терминала свой номер «Центра» — его адресатам; «не назначен» у терминала — общий не берётся', async () => {
    expect((await admin.put(`/intercom/devices/${deviceId}/center`, { centerNumberId: numbers.guard, inherit: false })).status).toBe(204);
    try {
      await listen(carl, ids.carl);
      const annaEar = await listen(anna, ids.anna);
      isapi.ring();
      const view = await ringing(carl);
      expect(view.number).toEqual({ number: '11', name: 'Охрана', canOpenDoor: false });
      expect(annaEar.events).not.toContain('intercom.callForMe');
      isapi.cancelCall();
      await until(() => engine().state.calls === 0);

      // Явное «Центр не назначен» у терминала: звонить некому, общая настройка не подставляется.
      expect((await admin.put(`/intercom/devices/${deviceId}/center`, { centerNumberId: null, inherit: false })).status).toBe(204);
      const before = (await summaries('intercom.callMissed')).length;
      isapi.ring();
      expect(await missedAfter(before)).toContain('никого нет в сети');
      expect(annaEar.events).not.toContain('intercom.callForMe');
    } finally {
      expect((await admin.put(`/intercom/devices/${deviceId}/center`, { centerNumberId: null, inherit: true })).status).toBe(204);
    }
  });

  it('номера «Центра» нет — пропущенный, callSignal не шлётся; cancel терминала снимает вызов', async () => {
    expect((await admin.put('/intercom/settings', { centerNumberId: null })).status).toBe(200);
    try {
      await listen(anna, ids.anna);
      const before = (await summaries('intercom.callMissed')).length;
      isapi.ring();
      expect(await missedAfter(before)).toContain('никого нет в сети');
      // Вызов ждёт cancel терминала («нет ответа» через ~64 с): отказ дал бы «линия занята».
      expect(engine().state.calls).toBe(1);
      expect(isapi.callSignals).toEqual([]);
      isapi.cancelCall();
      await until(() => engine().state.calls === 0);
      expect((await summaries('intercom.callMissed')).length).toBe(before + 1);
      expect(isapi.callSignals).toEqual([]);
    } finally {
      expect((await admin.put('/intercom/settings', { centerNumberId: numbers.center })).status).toBe(200);
    }
  });

  it('адресатов нет в сети — пропущенный, callSignal не шлётся', async () => {
    const before = (await summaries('intercom.callMissed')).length;
    isapi.ring();
    const summary = await missedAfter(before);
    expect(summary).toContain('никого нет в сети');
    expect(summary).toContain('Анна');
    expect(isapi.callSignals).toEqual([]);
    isapi.cancelCall();
    await until(() => engine().state.calls === 0);
    expect(isapi.callSignals).toEqual([]);
  });

  it('answer → callSignal answer на терминале, разговор TwoWayAudio; второй — 409 с именем; hangup → callSignal hangUp', async () => {
    await listen(anna, ids.anna);
    await listen(boris, ids.boris);
    const talksBefore = isapi.talkCalls.length;
    isapi.ring();
    const view = await ringing(anna);

    const answered = await anna.post<{ talkId: string }>(`/intercom/calls/${view.callId}/answer`);
    expect(answered.status).toBe(201);
    expect(isapi.callSignals).toEqual(['answer']);
    // Порядок разведки 173: callSignal answer, затем TwoWayAudio/open.
    expect(isapi.talkCalls.slice(talksBefore)).toEqual(['open']);
    expect(isapi.talkSession).not.toBeNull();
    const mine = (await anna.get<IncomingCallView[]>('/intercom/calls/mine')).body;
    expect(mine.find((item) => item.callId === view.callId)?.state).toBe('talking');

    const second = await boris.post<ErrorResponse>(`/intercom/calls/${view.callId}/answer`);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('intercom.callAlreadyAnswered');
    expect(second.body.params).toMatchObject({ name: 'Анна', userId: ids.anna });

    const ended = (await summaries('intercom.callEnded')).length;
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
    await until(() => isapi.callSignals.includes('hangUp'));
    expect(isapi.callSignals).toEqual(['answer', 'hangUp']);
    await until(() => isapi.talkSession === null);
    await until(async () => (await summaries('intercom.callEnded')).length === ended + 1);
    expect((await summaries('intercom.callEnded')).at(-1)).toContain('Анна');
    expect(engine().state.calls).toBe(0);
  });

  it('терминал не принял answer — вызов снова звонит, разговор не открывается', async () => {
    await listen(anna, ids.anna);
    isapi.ring();
    const view = await ringing(anna);
    const talksBefore = isapi.talkCalls.length;
    isapi.route('PUT', '/ISAPI/VideoIntercom/callSignal', () => new Response('busy', { status: 500 }));
    try {
      const refused = await anna.post<ErrorResponse>(`/intercom/calls/${view.callId}/answer`);
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('intercom.deviceUnavailable');
    } finally {
      isapi.route('PUT', '/ISAPI/VideoIntercom/callSignal', (request) => {
        isapi.callSignals.push(request.json<{ CallSignal: { cmdType: string } }>().CallSignal.cmdType);
        return new Response(JSON.stringify({ statusCode: 1, statusString: 'OK', subStatusCode: 'ok' }));
      });
    }
    expect(isapi.talkCalls.slice(talksBefore)).toEqual([]);
    expect((await anna.get<IncomingCallView[]>('/intercom/calls/mine')).body.find((item) => item.callId === view.callId)?.state).toBe('ringing');
  });

  it('cancel без ответа → пропущенный «посетитель положил трубку»', async () => {
    await listen(anna, ids.anna);
    isapi.ring();
    const view = await ringing(anna);
    const before = (await summaries('intercom.callMissed')).length;
    isapi.cancelCall();
    expect(await missedAfter(before)).toContain('посетитель положил трубку');
    await until(() => engine().state.calls === 0);
    expect((await anna.get<IncomingCallView[]>('/intercom/calls/mine')).body.map((item) => item.callId)).not.toContain(view.callId);
    expect(isapi.callSignals).toEqual([]);
  });

  it('все отклонили и таймаут — пропущенный, callSignal reject не шлётся', async () => {
    await listen(anna, ids.anna);
    await listen(boris, ids.boris);
    isapi.ring();
    const view = await ringing(anna);
    const before = (await summaries('intercom.callMissed')).length;
    expect((await anna.post(`/intercom/calls/${view.callId}/decline`)).status).toBe(204);
    expect((await boris.post(`/intercom/calls/${view.callId}/decline`)).status).toBe(204);
    expect(await missedAfter(before)).toContain('все отклонили');
    expect(isapi.callSignals).toEqual([]);
    isapi.cancelCall();
    await until(() => engine().state.calls === 0);

    // Никто не ответил за окно движка: пропущенный, терминалу — ничего.
    isapi.ring();
    await ringing(anna);
    expect(await missedAfter(before + 1)).toContain('никто не ответил');
    await until(() => engine().state.calls === 0);
    expect(isapi.callSignals).toEqual([]);
  });

  it('повторный request при звонке — тот же вызов', async () => {
    await listen(anna, ids.anna);
    isapi.ring();
    const view = await ringing(anna);
    isapi.ring();
    await until(async () => (await e2e.prisma.event.count({ where: { deviceId, type: null, major: 5, minor: 0x33 } })) >= 2);
    const mine = (await anna.get<IncomingCallView[]>('/intercom/calls/mine')).body;
    expect(mine.map((item) => item.callId)).toEqual([view.callId]);
    expect(engine().state.calls).toBe(1);
  });

  it('часть voiceTalkEvent не пишется в events и не сдвигает курсор журнала', async () => {
    await e2e.get(DeviceEvents).whenIdle();
    const cursor = async () => (await e2e.prisma.deviceEventCursor.findUnique({ where: { deviceId } }))?.lastSerialNo;
    const rows = () => e2e.prisma.event.count({ where: { deviceId, type: null } });
    const before = { cursor: await cursor(), rows: await rows() };
    const heartbeats = isapi.subscriptions;

    // Только часть потока, без строки журнала: досланный request и cancel.
    isapi.ring({ current: false });
    isapi.cancelCall({ current: false });
    await Bun.sleep(500);
    await e2e.get(DeviceEvents).whenIdle();
    expect(await cursor()).toBe(before.cursor);
    expect(await rows()).toBe(before.rows);
    // Разбор не упал: подписка та же, поток живой.
    expect(isapi.subscriptions).toBe(heartbeats);
    expect(e2e.get(DeviceEventStreams).statusOf(deviceId).state).toBe('live');
  });

  it('досланный request не звонит; досланный cancel закрывает вызов', async () => {
    const annaEar = await listen(anna, ids.anna);
    isapi.ring({ current: false });
    await Bun.sleep(300);
    expect(engine().state.calls).toBe(0);
    expect(annaEar.events).not.toContain('intercom.callForMe');

    isapi.ring();
    await ringing(anna);
    const before = (await summaries('intercom.callMissed')).length;
    isapi.cancelCall({ current: false });
    expect(await missedAfter(before)).toContain('посетитель положил трубку');
    await until(() => engine().state.calls === 0);
  });

  it('строка 5/0x33 — в журнале с категорией «Домофон»', async () => {
    const serial = isapi.events.length;
    isapi.ring();
    await until(async () => (await e2e.prisma.event.count({ where: { deviceId, type: null, major: 5, minor: 0x33 } })) > 0);
    isapi.cancelCall();
    const page = await admin.get<JournalPage>('/events', { types: 'acs.intercom', devices: deviceId, from: new Date(Date.now() - MINUTE).toISOString() });
    expect(page.status).toBe(200);
    expect(page.body.items.length).toBeGreaterThan(0);
    for (const item of page.body.items) {
      expect(item).toMatchObject({ kind: 'access', code: '0x5/0x33', category: 'intercom', title: 'Вызов центра' });
    }
    expect(isapi.events.length).toBeGreaterThan(serial);
  });
});
