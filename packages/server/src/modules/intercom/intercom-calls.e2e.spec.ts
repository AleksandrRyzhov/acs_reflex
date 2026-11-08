import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import {
  MEDIA_CONTENT_TYPE,
  MEDIA_FRAME_TYPES,
  MediaFrameReader,
  type CurrentUser,
  type DeviceItem,
  type ErrorResponse,
  type IncomingCallView,
  type MediaFrame,
  type UserIntercomNumber,
} from '@reflex/shared';
import { MEMORY_PROFILES } from '../../common/memory-profile/memory-profile';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../testing/fake-isapi-device';
import { startFakeRtspServer, type FakeRtspServer } from '../../testing/fake-rtsp-server';
import { startFakeSipTerminal, type FakeSipCall, type FakeSipTerminal } from '../../testing/fake-sip-terminal';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../devices/connection/device-connection.constants';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DeviceSupervisor } from '../devices/runtime/device-supervisor';
import { SseHub } from '../sse/sse.hub';
import { DEFAULT_INTERCOM_CALL_SETTINGS, INTERCOM_CALL_SETTINGS, type IntercomCallSettings } from './calls/intercom-call.settings';
import { IntercomCalls } from './calls/intercom-calls';
import { IntercomMediaHub } from './media/intercom-media-hub';
import { SipAccountsRepository } from './sip/sip-accounts.repository';
import { SipDiagnostics } from './sip/sip-diagnostics';
import { headerValue } from './sip/sip-message';
import { SipStation } from './sip/sip-station';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS, type IntercomTalkSettings } from './talk/intercom-talk.settings';
import { IntercomTalks } from './talk/intercom-talks';

const MINUTE = 60_000;
const CREDENTIALS = { login: 'admin', password: 'Fake-Passw0rd-89' };
const SIP_PASSWORD = 'Fake-Sip-Passw0rd';

/** Боевые 130 с и 0 мс проверяются константой; здесь окно короткое и отмена до 180 успевает. */
const CALLS: IntercomCallSettings = { ringTimeoutMs: 4_000, admitDelayMs: 200 };

const FAST: IntercomTalkSettings = { ...DEFAULT_INTERCOM_TALK_SETTINGS, silenceMs: 600, tickMs: 25, connectTimeoutMs: 1_000 };

interface Ear {
  events: string[];
  closed: boolean;
  close: () => Promise<void>;
}

interface Preview {
  readonly status: number;
  readonly headers: Headers;
  readonly frames: MediaFrame[];
  readonly done: Promise<void>;
  isDone: () => boolean;
  close: () => void;
}

/**
 * Шаг 215: набор номера на фейковом SIP-терминале, адресаты с SSE, ответ,
 * дверь через очередь устройства. До ответа видео — с фейкового RTSP;
 * после ответа звук и картинка идут RTP (шаг 216) и закрываются вместе с вызовом.
 * Последний тест останавливает движок: после него в этом файле тестов нет.
 */
describe('Вызов по номеру (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let anna: E2eClient;
  let boris: E2eClient;
  let stranger: E2eClient;
  let victim: E2eClient;
  let watcher: E2eClient;
  let isapi: FakeIsapiDevice;
  let rtsp: FakeRtspServer;
  let terminal: FakeSipTerminal;
  let deviceId: string;
  let annaId: string;
  let borisId: string;
  let victimId: string;
  let watcherId: string;
  const tracked: FakeSipCall[] = [];
  const ears: Ear[] = [];
  const previews: Preview[] = [];
  const extras: FakeSipTerminal[] = [];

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
    isapi = startFakeIsapiDevice({ credentials: CREDENTIALS, identity: { serialNumber: 'DS-CALL-0215' }, rtsp });
    isapi.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('intercom-calls', {
      config: { memoryProfile: { ...MEMORY_PROFILES.large, intercomCalls: 2 } },
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(INTERCOM_TALK_SETTINGS)
          .useValue(FAST)
          .overrideProvider(INTERCOM_CALL_SETTINGS)
          .useValue(CALLS),
    });
    admin = await e2e.operator(['devices.manage', 'devices.control', 'intercom.manage', 'users.update']);
    anna = await e2e.operator();
    boris = await e2e.operator();
    stranger = await e2e.operator();
    victim = await e2e.operator();
    watcher = await e2e.operator();
    annaId = (await anna.get<CurrentUser>('/auth/me')).body.id;
    borisId = (await boris.get<CurrentUser>('/auth/me')).body.id;
    victimId = (await victim.get<CurrentUser>('/auth/me')).body.id;
    watcherId = (await watcher.get<CurrentUser>('/auth/me')).body.id;
    const strangerId = (await stranger.get<CurrentUser>('/auth/me')).body.id;
    const adminId = (await admin.get<CurrentUser>('/auth/me')).body.id;
    await e2e.prisma.user.update({ where: { id: annaId }, data: { displayName: 'Анна' } });
    await e2e.prisma.user.update({ where: { id: borisId }, data: { displayName: 'Борис' } });
    await e2e.prisma.user.update({ where: { id: strangerId }, data: { displayName: 'Посторонний' } });
    await e2e.prisma.user.update({ where: { id: adminId }, data: { displayName: 'Петров' } });

    const created = await admin.post<DeviceItem>('/devices', { name: 'Проходная' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection = { host: '127.0.0.1', port: isapi.port, scheme: 'http' as const, ...CREDENTIALS };
    expect((await admin.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });
    await e2e.get(SipAccountsRepository).create(e2e.prisma, deviceId, 'rx215001', SIP_PASSWORD);
    await e2e.get(SipDiagnostics).accountReady(deviceId);
    await e2e.get(SipStation).settled();
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();

    const other = await admin.post<DeviceItem>('/devices', { name: 'Другая дверь' });
    expect(other.status).toBe(201);
    expect(
      (await admin.post('/intercom/numbers', {
        number: '5',
        name: 'Начальник',
        canOpenDoor: true,
        allTerminals: true,
        recipientIds: [annaId, borisId, victimId, watcherId],
      })).status,
    ).toBe(201);
    expect(
      (await admin.post('/intercom/numbers', {
        number: '6',
        name: 'Кладовая',
        canOpenDoor: false,
        allTerminals: true,
        recipientIds: [annaId],
      })).status,
    ).toBe(201);
    expect(
      (await admin.post('/intercom/numbers', {
        number: '7',
        name: 'Чужой',
        canOpenDoor: false,
        allTerminals: false,
        recipientIds: [annaId],
        deviceIds: [other.body.id],
      })).status,
    ).toBe(201);

    terminal = await startFakeSipTerminal({
      station: { address: '127.0.0.1', port: e2e.get(SipStation).boundPort },
      username: 'rx215001',
      password: SIP_PASSWORD,
    });
  });

  afterEach(async () => {
    for (const stream of previews.splice(0)) stream.close();
    await Promise.all(ears.splice(0).map((ear) => ear.close()));
    await Promise.all(
      tracked.splice(0).map(async (sip) => {
        await sip.cancel().catch(() => undefined);
        await sip.bye().catch(() => undefined);
      }),
    );
    if (e2e) await until(() => engine().state.calls === 0, 3_000).catch(() => undefined);
  });

  afterAll(async () => {
    await terminal?.close();
    for (const extra of extras) await extra.close();
    await e2e?.close();
    await isapi?.stop();
    await rtsp?.stop();
  });

  async function listen(client: E2eClient, userId: string): Promise<Ear> {
    const response = await client.raw('/sse');
    if (!response.ok || !response.body) throw new Error(`sse ${response.status}`);
    const ear: Ear = { events: [], closed: false, close: async () => undefined };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let split = buffer.indexOf('\n\n');
          while (split >= 0) {
            const frame = buffer.slice(0, split);
            buffer = buffer.slice(split + 2);
            const line = frame.split('\n').find((item) => item.startsWith('event: '));
            if (line) ear.events.push(line.slice(7));
            split = buffer.indexOf('\n\n');
          }
        }
      } catch {
        // отмена чтения
      } finally {
        ear.closed = true;
      }
    })();
    ear.close = async () => {
      if (ear.closed) return;
      await reader.cancel().catch(() => undefined);
      await pump;
    };
    ears.push(ear);
    await until(() => e2e.get(SseHub).connectionsOf(userId).length > 0);
    return ear;
  }

  async function ring(number: string): Promise<{ sip: FakeSipCall; view: IncomingCallView }> {
    const sip = await terminal.dial(number);
    tracked.push(sip);
    await sip.waitFor(180, 3_000);
    let view: IncomingCallView | undefined;
    await until(async () => {
      const mine = await anna.get<IncomingCallView[]>('/intercom/calls/mine');
      view = mine.body.find((item) => item.number.number === number && (item.state === 'ringing' || item.state === 'answering'));
      return view !== undefined;
    });
    return { sip, view: view! };
  }

  async function summaries(type: string): Promise<string[]> {
    const rows = await e2e.prisma.event.findMany({
      where: { type },
      orderBy: { id: 'asc' },
      select: { summary: true },
    });
    return rows.map((row) => row.summary ?? '');
  }

  async function preview(client: E2eClient, callId: string): Promise<Preview> {
    const controller = new AbortController();
    const response = await client.raw(`/intercom/calls/${callId}/media`, { signal: controller.signal });
    const frames: MediaFrame[] = [];
    let finished = false;
    const done = (async () => {
      if (!response.ok || !response.body) return;
      const parser = new MediaFrameReader();
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          if (value) frames.push(...parser.push(value));
        }
      } catch {
        // закрыл клиент или сервер
      }
    })().finally(() => {
      finished = true;
    });
    const stream: Preview = {
      status: response.status,
      headers: response.headers,
      frames,
      done,
      isDone: () => finished,
      close: () => controller.abort(),
    };
    previews.push(stream);
    return stream;
  }

  const picture = (stream: Preview) =>
    stream.frames.filter((frame) => frame.type === MEDIA_FRAME_TYPES.keyframe || frame.type === MEDIA_FRAME_TYPES.video).length;

  it('набор 5 → звонит только адресатам номера 5, остальным SSE-кадров нет', async () => {
    const annaEar = await listen(anna, annaId);
    const borisEar = await listen(boris, borisId);
    const strangerId = (await stranger.get<CurrentUser>('/auth/me')).body.id;
    const strangerEar = await listen(stranger, strangerId);
    const { view } = await ring('5');

    await until(() => annaEar.events.includes('intercom.callForMe') && borisEar.events.includes('intercom.callForMe'));
    expect(strangerEar.events).not.toContain('intercom.callForMe');
    expect(view.device.name).toBe('Проходная');
    expect(view.number).toMatchObject({ number: '5', name: 'Начальник', canOpenDoor: true });
    expect(view.state).toBe('ringing');
    expect(view.answeredBy).toBeNull();
    expect((await stranger.get<IncomingCallView[]>('/intercom/calls/mine')).body).toEqual([]);
    expect((await admin.get<IncomingCallView[]>('/intercom/calls/mine')).body).toEqual([]);
    expect((await boris.get<IncomingCallView[]>('/intercom/calls/mine')).body.map((item) => item.callId)).toContain(view.callId);
  });

  it('свои номера — без users.view: адресат видит свои, не адресат — пусто (шаг 179)', async () => {
    const numbers = (await anna.get<UserIntercomNumber[]>('/intercom/calls/my-numbers')).body;
    expect(numbers.map((item) => [item.number, item.name, item.canOpenDoor])).toEqual([
      ['5', 'Начальник', true],
      ['6', 'Кладовая', false],
      ['7', 'Чужой', false],
    ]);
    expect((await boris.get<UserIntercomNumber[]>('/intercom/calls/my-numbers')).body.map((item) => item.number)).toEqual(['5']);
    expect((await stranger.get<UserIntercomNumber[]>('/intercom/calls/my-numbers')).body).toEqual([]);
    expect((await anna.get(`/users/${borisId}/intercom-numbers`)).status).toBe(403);
  });

  it('номер не разрешён на этом терминале — 404', async () => {
    const sip = await terminal.dial('7');
    tracked.push(sip);
    await sip.waitFor(404, 3_000);
    expect(sip.responses.some((message) => message.status === 180)).toBe(false);
    expect(engine().state.calls).toBe(0);
  });

  it('нет номера — 404', async () => {
    const sip = await terminal.dial('99');
    tracked.push(sip);
    await sip.waitFor(404, 3_000);
    expect(sip.responses.some((message) => message.status === 180)).toBe(false);
  });

  it('адресатов нет в сети — пропущенный `unavailable` сразу, терминалу только 180, отказа нет; CANCEL терминала закрывает вызов', async () => {
    const before = (await summaries('intercom.callMissed')).length;
    const sip = await terminal.dial('5');
    tracked.push(sip);
    await sip.waitFor(180, 3_000);
    await until(async () => (await summaries('intercom.callMissed')).length === before + 1);
    expect((await summaries('intercom.callMissed')).at(-1)).toContain('никого нет в сети');
    expect(sip.responses.every((message) => (message.status ?? 0) < 300)).toBe(true);
    expect(engine().state.calls).toBe(1);
    await sip.cancel();
    await until(() => engine().state.calls === 0);
    expect(await summaries('intercom.callMissed')).toHaveLength(before + 1);
  });

  it('первый answer — 200 OK на терминал и talkId; второй — 409 с именем', async () => {
    await listen(anna, annaId);
    await listen(boris, borisId);
    const { sip, view } = await ring('5');
    const first = await anna.post<{ talkId: string }>(`/intercom/calls/${view.callId}/answer`);
    expect(first.status).toBe(201);
    expect(first.body.talkId).toMatch(/^[0-9a-f]{32}$/);
    await sip.waitFor(200, 3_000);
    const second = await boris.post<ErrorResponse>(`/intercom/calls/${view.callId}/answer`);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('intercom.callAlreadyAnswered');
    expect(second.body.message).toBe('На вызов уже ответил Анна');
    expect(second.body.params).toMatchObject({ name: 'Анна', userId: annaId });
    const mine = await boris.get<IncomingCallView[]>('/intercom/calls/mine');
    expect(mine.body.find((item) => item.callId === view.callId)?.answeredBy).toEqual({ id: annaId, name: 'Анна' });
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
  });

  it('decline одного — у второго звонит; decline всех — пропущенный `allDeclined`, терминалу отказа нет', async () => {
    await listen(anna, annaId);
    await listen(boris, borisId);
    const before = (await summaries('intercom.callMissed')).length;
    const { sip, view } = await ring('5');
    expect((await anna.post(`/intercom/calls/${view.callId}/decline`)).status).toBe(204);
    expect((await anna.get<IncomingCallView[]>('/intercom/calls/mine')).body).toEqual([]);
    const left = (await boris.get<IncomingCallView[]>('/intercom/calls/mine')).body.find((item) => item.callId === view.callId);
    // Отказ одного — у остальных на адресата меньше (шаг 179: подсказка «только у меня»).
    expect(left?.recipientCount).toBe(view.recipientCount - 1);
    expect(sip.responses.every((message) => (message.status ?? 0) < 300)).toBe(true);
    expect((await boris.post(`/intercom/calls/${view.callId}/decline`)).status).toBe(204);
    await until(async () => (await summaries('intercom.callMissed')).length === before + 1);
    expect((await summaries('intercom.callMissed')).at(-1)).toContain('все отклонили');
    expect(sip.responses.every((message) => (message.status ?? 0) < 300)).toBe(true);
    expect(engine().state.calls).toBe(1);
  });

  it('CANCEL терминала до ответа — пропущенный', async () => {
    await listen(anna, annaId);
    const before = (await summaries('intercom.callMissed')).length;
    const { sip } = await ring('5');
    await sip.cancel();
    await until(async () => (await summaries('intercom.callMissed')).length === before + 1);
    expect((await summaries('intercom.callMissed')).at(-1)).toContain('посетитель положил трубку');
    await until(() => engine().state.calls === 0);
  });

  it('BYE терминала в разговоре — ended(visitor)', async () => {
    await listen(anna, annaId);
    const before = (await summaries('intercom.callEnded')).length;
    const byes = terminal.byes();
    const { sip, view } = await ring('5');
    expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);
    await sip.waitFor(200, 3_000);
    await sip.bye();
    await until(async () => (await summaries('intercom.callEnded')).length === before + 1);
    expect((await summaries('intercom.callEnded')).at(-1)).toContain('трубку положил посетитель');
    expect(terminal.byes()).toBe(byes);
    await until(() => engine().state.calls === 0);
  });

  it('hangup ответившего — BYE на терминал', async () => {
    await listen(anna, annaId);
    const before = (await summaries('intercom.callEnded')).length;
    const byes = terminal.byes();
    const { view } = await ring('5');
    const answered = await anna.post<{ talkId: string }>(`/intercom/calls/${view.callId}/answer`);
    expect(answered.status).toBe(201);
    e2e.get(IntercomTalks).push(answered.body.talkId, annaId, 0, Uint8Array.of(1));
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
    await until(() => terminal.byes() === byes + 1);
    await until(async () => (await summaries('intercom.callEnded')).length === before + 1);
    expect((await summaries('intercom.callEnded')).at(-1)).toContain('трубку положил Анна');
  });

  it('разговор без звука 10 с — BYE и ended', async () => {
    expect(DEFAULT_INTERCOM_TALK_SETTINGS.silenceMs).toBe(10_000);
    await listen(anna, annaId);
    const before = (await summaries('intercom.callEnded')).length;
    const byes = terminal.byes();
    const { view } = await ring('5');
    expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);
    await until(() => terminal.byes() === byes + 1, 4_000);
    await until(async () => (await summaries('intercom.callEnded')).length === before + 1);
    expect((await summaries('intercom.callEnded')).at(-1)).toContain('нет звука от оператора');
  });

  it('дверь: ответивший с canOpenDoor — открыта; без флага и без devices.control — 403; посторонний — 404', async () => {
    await listen(anna, annaId);
    const { view } = await ring('5');
    expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);
    expect((await stranger.post(`/intercom/calls/${view.callId}/door`)).status).toBe(404);
    expect(((await stranger.post<ErrorResponse>(`/intercom/calls/${view.callId}/door`)).body).code).toBe('intercom.callNotFound');
    const doorPuts = () =>
      isapi.journal.filter(
        (record) => record.method === 'PUT' && record.path.includes('/ISAPI/AccessControl/RemoteControl/door/1') && record.auth === 'ok',
      );
    const opened = doorPuts().length;
    expect((await anna.post(`/intercom/calls/${view.callId}/door`)).status).toBe(204);
    const door = doorPuts();
    expect(door.length).toBe(opened + 1);
    expect(Buffer.from(door.at(-1)!.body).toString('utf8')).toContain('open');
    expect((await summaries('intercom.callDoorOpened')).at(-1)).toBe('Дверь открыта из разговора: номер 5, Анна');
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
    await until(() => engine().state.calls === 0);

    const next = await ring('6');
    expect((await anna.post(`/intercom/calls/${next.view.callId}/answer`)).status).toBe(201);
    const denied = await anna.post<ErrorResponse>(`/intercom/calls/${next.view.callId}/door`);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('intercom.doorNotAllowed');
    const foreign = await stranger.post<ErrorResponse>(`/intercom/calls/${next.view.callId}/door`);
    expect(foreign.status).toBe(404);
    expect(foreign.body.code).toBe('intercom.callNotFound');
    expect((await admin.post(`/intercom/calls/${next.view.callId}/door`)).status).toBe(204);
    expect((await summaries('intercom.callDoorOpened')).at(-1)).toBe('Дверь открыта из разговора: номер 6, Петров');
  });

  it('адресат без intercom.use получает поток', async () => {
    await listen(anna, annaId);
    const { view } = await ring('5');
    const opened = () => e2e.prisma.event.count({ where: { type: 'intercom.videoOpened', deviceId } });
    const before = await opened();
    const stream = await preview(anna, view.callId);
    expect(stream.status).toBe(200);
    expect(stream.headers.get('content-type')).toBe(MEDIA_CONTENT_TYPE);
    await until(() => picture(stream) > 0, 8_000);
    stream.close();
    await stream.done;
    await until(() => e2e.get(IntercomMediaHub).state.viewers === 0);
    // Превью вызова «Открыто видео» в журнал не пишет: у вызова свои строки (решение 2026-11-08).
    expect(await opened()).toBe(before);
    expect(engine().state.calls).toBe(1);
  });

  it('не адресат — 404', async () => {
    await listen(anna, annaId);
    const { view } = await ring('5');
    const res = await stranger.raw(`/intercom/calls/${view.callId}/media`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrorResponse).code).toBe('intercom.callNotFound');
  });

  it('до ответа звука нет, у ответившего после ответа есть', async () => {
    await listen(anna, annaId);
    const { view } = await ring('5');
    const stream = await preview(anna, view.callId);
    await until(() => picture(stream) > 0, 8_000);
    await Bun.sleep(200);
    expect(stream.frames.some((frame) => frame.type === MEDIA_FRAME_TYPES.audio)).toBe(false);
    expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);
    await until(() => stream.frames.some((frame) => frame.type === MEDIA_FRAME_TYPES.audio), 8_000);
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
    await stream.done;
  });

  it('поток закрыт: вызов завершён', async () => {
    await listen(anna, annaId);
    const { view } = await ring('5');
    const stream = await preview(anna, view.callId);
    await until(() => picture(stream) > 0, 8_000);
    expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
    await stream.done;
    expect(stream.isDone()).toBe(true);
  });

  it('поток закрыт: отклонил', async () => {
    await listen(anna, annaId);
    await listen(boris, borisId);
    const { view } = await ring('5');
    const borisStream = await preview(boris, view.callId);
    const annaStream = await preview(anna, view.callId);
    await until(() => picture(borisStream) > 0 && picture(annaStream) > 0, 8_000);
    expect((await boris.post(`/intercom/calls/${view.callId}/decline`)).status).toBe(204);
    await borisStream.done;
    expect(annaStream.isDone()).toBe(false);
  });

  it('поток закрыт: ответил другой', async () => {
    await listen(anna, annaId);
    await listen(boris, borisId);
    const { view } = await ring('5');
    const borisStream = await preview(boris, view.callId);
    const annaStream = await preview(anna, view.callId);
    await until(() => picture(borisStream) > 0 && picture(annaStream) > 0, 8_000);
    expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);
    await borisStream.done;
    expect(annaStream.isDone()).toBe(false);
    const again = await boris.raw(`/intercom/calls/${view.callId}/media`);
    expect(again.status).toBe(404);
    expect(((await again.json()) as ErrorResponse).code).toBe('intercom.callNotFound');
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
    await annaStream.done;
  });

  it('поток закрыт: деактивирован', async () => {
    await listen(anna, annaId);
    const { view } = await ring('5');
    const stream = await preview(watcher, view.callId);
    await until(() => picture(stream) > 0, 8_000);
    expect((await admin.patch(`/users/${watcherId}`, { isActive: false })).status).toBe(200);
    await stream.done;
    expect(stream.isDone()).toBe(true);
  });

  it('деактивация адресата во время звонка — вызов у него гаснет', async () => {
    const ear = await listen(victim, victimId);
    await listen(anna, annaId);
    await listen(boris, borisId);
    const { view } = await ring('5');
    expect((await victim.get<IncomingCallView[]>('/intercom/calls/mine')).body.map((item) => item.callId)).toContain(view.callId);
    expect((await admin.patch(`/users/${victimId}`, { isActive: false })).status).toBe(200);
    await until(() => ear.closed);
    const row = await e2e.prisma.user.findUniqueOrThrow({ where: { id: victimId } });
    expect(engine().mine(row)).toEqual([]);
    expect((await victim.get('/intercom/calls/mine')).status).toBe(401);
    expect((await anna.get<IncomingCallView[]>('/intercom/calls/mine')).body.map((item) => item.callId)).toContain(view.callId);
    expect((await boris.get<IncomingCallView[]>('/intercom/calls/mine')).body.map((item) => item.callId)).toContain(view.callId);
  });

  it('лимит одновременных вызовов — 503', async () => {
    const station = e2e.get(SipStation);
    const make = async (name: string, host: string, username: string): Promise<FakeSipTerminal> => {
      const created = await admin.post<DeviceItem>('/devices', { name });
      expect(created.status).toBe(201);
      const id = created.body.id;
      expect((await admin.put(`/devices/${id}/connection`, { host, port: 9, scheme: 'http', ...CREDENTIALS })).status).toBe(200);
      await e2e.prisma.device.update({ where: { id }, data: { adoptionState: 'adopted' } });
      await e2e.get(SipAccountsRepository).create(e2e.prisma, id, username, SIP_PASSWORD);
      await e2e.get(SipDiagnostics).accountReady(id);
      await station.settled();
      const fake = await startFakeSipTerminal({
        station: { address: '127.0.0.1', port: station.boundPort },
        username,
        password: SIP_PASSWORD,
        localAddress: host,
      });
      extras.push(fake);
      return fake;
    };
    const first = await make('Калитка', '127.0.0.2', 'rx215002');
    const second = await make('Цех', '127.0.0.3', 'rx215003');
    const third = await make('Склад', '127.0.0.4', 'rx215004');
    const a = await first.dial('5');
    const b = await second.dial('5');
    tracked.push(a, b);
    await a.waitFor(180, 3_000);
    await b.waitFor(180, 3_000);
    const c = await third.dial('5');
    tracked.push(c);
    await c.waitFor(503, 3_000);
    expect(c.responses.some((message) => message.status === 180)).toBe(false);
    expect(engine().state.calls).toBe(2);
  });

  it('два ответа одновременно — один 200, второй 409', async () => {
    await listen(anna, annaId);
    await listen(boris, borisId);
    const { sip, view } = await ring('5');
    const [fromAnna, fromBoris] = await Promise.all([
      anna.post<{ talkId: string } | ErrorResponse>(`/intercom/calls/${view.callId}/answer`),
      boris.post<{ talkId: string } | ErrorResponse>(`/intercom/calls/${view.callId}/answer`),
    ]);
    const ok = fromAnna.status === 201 ? fromAnna : fromBoris;
    const fail = fromAnna.status === 409 ? fromAnna : fromBoris;
    expect(ok.status).toBe(201);
    expect(fail.status).toBe(409);
    const winnerId = ok === fromAnna ? annaId : borisId;
    const winnerName = ok === fromAnna ? 'Анна' : 'Борис';
    expect((fail.body as ErrorResponse).code).toBe('intercom.callAlreadyAnswered');
    expect((fail.body as ErrorResponse).params).toMatchObject({ name: winnerName, userId: winnerId });
    await sip.waitFor(200, 3_000);
    const winner = ok === fromAnna ? anna : boris;
    expect((await winner.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
  });

  it('ответ в момент отмены — 200 нет', async () => {
    await listen(anna, annaId);
    const before = (await summaries('intercom.callMissed')).length;
    const { sip, view } = await ring('5');
    const pending = anna.post<ErrorResponse>(`/intercom/calls/${view.callId}/answer`);
    await until(async () => {
      const mine = await anna.get<IncomingCallView[]>('/intercom/calls/mine');
      return mine.body.some((item) => item.callId === view.callId && item.state === 'answering');
    });
    await sip.cancel();
    const res = await pending;
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('intercom.deviceUnavailable');
    await sip.waitFor(487, 3_000);
    // 200 на CANCEL — ответ транзакции, не приём вызова. 200 на INVITE быть не должно.
    const invite = (status: number) =>
      sip.responses.some((message) => message.status === status && (headerValue(message, 'cseq') ?? '').endsWith('INVITE'));
    expect(invite(200)).toBe(false);
    expect(invite(487)).toBe(true);
    await until(async () => (await summaries('intercom.callMissed')).length === before + 1);
    expect((await summaries('intercom.callMissed')).at(-1)).toContain('посетитель положил трубку');
  });

  it('отмена до 180 — пропущенный, 180 нет', async () => {
    await listen(anna, annaId);
    const before = (await summaries('intercom.callMissed')).length;
    const sip = await terminal.dial('5');
    tracked.push(sip);
    await sip.cancel();
    await sip.waitFor(487, 3_000);
    expect(sip.responses.some((message) => message.status === 180)).toBe(false);
    await until(async () => (await summaries('intercom.callMissed')).length === before + 1);
    expect((await summaries('intercom.callMissed')).at(-1)).toContain('посетитель положил трубку');
    await until(() => engine().state.calls === 0);
  });

  it('адресат отключился — вызов у второго звенит', async () => {
    const annaEar = await listen(anna, annaId);
    await listen(boris, borisId);
    const { view } = await ring('5');
    await annaEar.close();
    expect(engine().state).toEqual({ calls: 1, timers: 1 });
    expect((await boris.get<IncomingCallView[]>('/intercom/calls/mine')).body.map((item) => item.callId)).toContain(view.callId);
    expect((await anna.get<IncomingCallView[]>('/intercom/calls/mine')).body.map((item) => item.callId)).toContain(view.callId);
  });

  it('таймер ожидания после завершения вызова не срабатывает', async () => {
    await listen(anna, annaId);
    const { sip } = await ring('5');
    const before = (await summaries('intercom.callMissed')).length;
    await sip.cancel();
    await until(() => engine().state.calls === 0);
    expect(engine().state.timers).toBe(0);
    await Bun.sleep(CALLS.ringTimeoutMs + 400);
    expect(await summaries('intercom.callMissed')).toHaveLength(before + 1);
    expect(engine().state).toEqual({ calls: 0, timers: 0 });
  });

  it('повторный INVITE во время вызова — 486, после — снова 180', async () => {
    await listen(anna, annaId);
    const { sip } = await ring('5');
    const again = await terminal.dial('5');
    tracked.push(again);
    await again.waitFor(486, 3_000);
    await sip.cancel();
    await until(() => engine().state.calls === 0);
    const fresh = await terminal.dial('5');
    tracked.push(fresh);
    await fresh.waitFor(180, 3_000);
  });

  it('карты и таймеры вызовов не растут', async () => {
    for (let index = 0; index < 3; index++) {
      const sip = await terminal.dial('5');
      tracked.push(sip);
      await sip.waitFor(180, 3_000);
      await sip.cancel();
      await until(() => engine().state.calls === 0);
    }
    expect(engine().state).toEqual({ calls: 0, timers: 0 });
  });

  it('страховочные 130 с — пропущенный noAnswer и 408', async () => {
    expect(DEFAULT_INTERCOM_CALL_SETTINGS.ringTimeoutMs).toBe(130_000);
    await listen(anna, annaId);
    // Считаем только свою причину: пропущенный прошлого теста (`unavailable`) мог записаться уже здесь — он ждёт снимок.
    const noAnswer = async () => (await summaries('intercom.callMissed')).filter((text) => text.includes('никто не ответил')).length;
    const before = await noAnswer();
    const { sip } = await ring('5');
    await sip.waitFor(408, CALLS.ringTimeoutMs + 3_000);
    await until(async () => (await noAnswer()) === before + 1);
    expect(engine().state).toEqual({ calls: 0, timers: 0 });
  });

  it('перезапуск сервера при живом вызове — 480, следующий не 486', async () => {
    await listen(anna, annaId);
    const { sip } = await ring('5');
    engine().onModuleDestroy();
    await sip.waitFor(480, 3_000);
    expect(engine().state).toEqual({ calls: 0, timers: 0 });
    const again = await terminal.dial('5');
    tracked.push(again);
    await again.waitFor(480, 3_000);
    expect(again.responses.some((message) => message.status === 486)).toBe(false);
  });
});

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 4_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error('until: condition not met');
    await Bun.sleep(15);
  }
}
