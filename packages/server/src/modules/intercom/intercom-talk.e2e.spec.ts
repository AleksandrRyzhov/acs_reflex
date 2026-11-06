import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import {
  INTERCOM_TALK_CHUNK_MAX_BYTES,
  INTERCOM_TALK_SEQ_HEADER,
  MEDIA_FRAME_TYPES,
  MediaFrameReader,
  type CurrentUser,
  type DeviceItem,
  type ErrorResponse,
  type IntercomStatus,
  type IntercomTalkStarted,
} from '@reflex/shared';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../testing/fake-isapi-device';
import { startFakeRtspServer, type FakeRtspServer } from '../../testing/fake-rtsp-server';
import { createSelfSignedCertificate } from '../../testing/self-signed-certificate';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../devices/connection/device-connection.constants';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DeviceSupervisor } from '../devices/runtime/device-supervisor';
import { DEFAULT_INTERCOM_MEDIA_SETTINGS, INTERCOM_MEDIA_SETTINGS } from './media/intercom-media.settings';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS, type IntercomTalkSettings } from './talk/intercom-talk.settings';
import { IntercomTalks } from './talk/intercom-talks';

const MINUTE = 60_000;
const CREDENTIALS = { login: 'admin', password: 'Fake-Passw0rd-89' };

/** Тишина и шаг проверки ужаты; боевые (10 с, 300 с, 300 мс) проверяются по константам ниже. */
const FAST: IntercomTalkSettings = {
  ...DEFAULT_INTERCOM_TALK_SETTINGS,
  silenceMs: 600,
  tickMs: 25,
  connectTimeoutMs: 1_000,
};

/** Кусок с узнаваемым содержимым: номер куска в каждом байте. */
const chunk = (mark: number, bytes = 800) => new Uint8Array(bytes).fill(mark);

/**
 * Шаг 176: голос оператора на терминал — канал `TwoWayAudio` через очередь
 * устройства, звук — долгим `PUT audioData` мимо неё, один разговор на
 * устройство, автозавершение, журнал. Фейковый терминал считает принятые байты.
 */
describe('Разговор через терминал: /intercom/…/talk (e2e)', () => {
  let e2e: E2eApp;
  let manager: E2eClient;
  let talker: E2eClient;
  let talkerName: string;
  let talkerId: string;
  let other: E2eClient;
  let rtsp: FakeRtspServer;
  let main: FakeIsapiDevice;
  let short: FakeIsapiDevice;
  let secure: FakeIsapiDevice;
  const ids = { main: '', short: '', secure: '' };

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  function terminal(serial: string, options: Parameters<typeof startFakeIsapiDevice>[0] = {}): FakeIsapiDevice {
    const isapi = startFakeIsapiDevice({ credentials: CREDENTIALS, identity: { serialNumber: serial }, ...options });
    // Только опрос: поток событий — не дело этого шага.
    isapi.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    return isapi;
  }

  async function addDevice(name: string, target: FakeIsapiDevice, scheme: 'http' | 'https' = 'http'): Promise<string> {
    const created = await manager.post<DeviceItem>('/devices', { name });
    expect(created.status).toBe(201);
    const id = created.body.id;
    const connection = { host: '127.0.0.1', port: target.port, scheme, ...CREDENTIALS };
    expect((await manager.put(`/devices/${id}/connection`, connection)).status).toBe(200);
    const pinned = target.endpoint.scheme === 'https' ? target.endpoint.pinnedCertificatePem : null;
    await e2e.prisma.device.update({ where: { id }, data: { adoptionState: 'adopted', ...(pinned ? { tlsCertificatePem: pinned } : {}) } });
    return id;
  }

  beforeAll(async () => {
    rtsp = await startFakeRtspServer({ username: CREDENTIALS.login, password: CREDENTIALS.password });
    main = terminal('DS-TALK-0176', { rtsp });
    short = terminal('DS-TALK-SHORT', { talkTimeSeconds: 1 });
    secure = terminal('DS-TALK-TLS', { tls: createSelfSignedCertificate('tmp_comm.cert') });
    e2e = await createE2eApp('intercom-talk', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(INTERCOM_TALK_SETTINGS)
          .useValue(FAST)
          .overrideProvider(INTERCOM_MEDIA_SETTINGS)
          .useValue({ ...DEFAULT_INTERCOM_MEDIA_SETTINGS, lingerMs: 200 }),
    });
    manager = await e2e.operator(['devices.manage', 'devices.control']);
    talker = await e2e.operator(['intercom.use']);
    const talkerMe = (await talker.get<CurrentUser>('/auth/me')).body;
    talkerName = talkerMe.displayName;
    talkerId = talkerMe.id;
    other = await e2e.operator(['intercom.use']);
    ids.main = await addDevice('Проходная', main);
    ids.short = await addDevice('Цех', short);
    ids.secure = await addDevice('Склад', secure, 'https');
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    for (const id of Object.values(ids)) expect(e2e.get(DeviceConnections).onlineSince(id)).not.toBeNull();
  });

  afterAll(async () => {
    await e2e?.close();
    for (const target of [main, short, secure]) await target?.stop();
    await rtsp?.stop();
  });

  const talks = () => e2e.get(IntercomTalks);

  async function start(client: E2eClient, deviceId: string): Promise<string> {
    const res = await client.post<IntercomTalkStarted>(`/intercom/${deviceId}/talk`);
    expect(res.status).toBe(201);
    return res.body.talkId;
  }

  function push(client: E2eClient, talkId: string, seq: number | string, body: Uint8Array): Promise<Response> {
    return client.raw(`/intercom/talk/${talkId}/audio`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', [INTERCOM_TALK_SEQ_HEADER]: String(seq) },
      body,
    });
  }

  /** Последняя запись `intercom.talkEnded` устройства — её текст. */
  async function lastEnded(deviceId: string): Promise<string | null> {
    const row = await e2e.prisma.event.findFirst({
      where: { type: 'intercom.talkEnded', deviceId },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    });
    return row?.summary ?? null;
  }

  async function endedWith(deviceId: string, reason: string): Promise<void> {
    await until(() => talks().state.talks === 0);
    expect(await lastEnded(deviceId)).toContain(reason);
  }

  it('без intercom.use — 403, канал терминала не открывается', async () => {
    expect((await manager.post(`/intercom/${ids.main}/talk`)).status).toBe(403);
    expect(main.talkCalls).toEqual([]);
  });

  it('старт → куски доходят до терминала в порядке seq → стоп; open/close на терминале', async () => {
    const talkId = await start(talker, ids.main);
    expect(main.talkCalls).toEqual(['open']);
    const sessionId = main.talkSession;
    expect(sessionId).toMatch(/^[a-z0-9]{32}$/);
    expect((await talker.get<IntercomStatus>(`/intercom/${ids.main}/status`)).body.talking?.userName).toBe(talkerName);
    expect((await talker.get<IntercomStatus>(`/intercom/${ids.main}/status`)).body.talking?.userId).toBe(talkerId);

    for (const [seq, mark] of [[0, 1], [1, 2], [1, 9], [2, 3], [0, 9], [4, 5]] as const) {
      expect((await push(talker, talkId, seq, chunk(mark))).status).toBe(204);
    }
    // Дубль (1) и опоздавший (0) выброшены, пропуск (3) тишиной не заполнен.
    await until(() => main.talkAudio.length === 4 * 800);
    expect([...new Set(main.talkAudio)]).toEqual([1, 2, 3, 5]);
    expect(main.talkAudio.subarray(0, 800).every((byte) => byte === 1)).toBe(true);
    expect(main.talkAudio.subarray(3 * 800).every((byte) => byte === 5)).toBe(true);
    // Звук — не тело журнала запросов терминала и подписан digest.
    const audioRequest = main.journal.find((record) => record.path.startsWith('/ISAPI/System/TwoWayAudio/channels/1/audioData'));
    expect(audioRequest?.path).toBe(`/ISAPI/System/TwoWayAudio/channels/1/audioData?sessionId=${sessionId}`);
    expect(audioRequest?.auth).toBe('ok');
    expect(audioRequest?.body.length).toBe(0);

    expect((await talker.delete(`/intercom/talk/${talkId}`)).status).toBe(204);
    expect(main.talkCalls).toEqual(['open', `close ${sessionId}`]);
    expect(main.talkSession).toBeNull();
    await until(() => main.talkAudioConnections === 0);
    expect((await talker.get<IntercomStatus>(`/intercom/${ids.main}/status`)).body.talking).toBeNull();
    expect(await lastEnded(ids.main)).toMatch(/^Окончен разговор через устройство Проходная: завершил оператор, длительность \d+ с$/);
    const started = await e2e.prisma.event.count({ where: { type: 'intercom.talkStarted', deviceId: ids.main } });
    expect(started).toBe(1);
  });

  it('первые 300 мс звука копятся и уходят разом (запас разведки Д5)', async () => {
    const talkId = await start(talker, ids.main);
    await push(talker, talkId, 0, chunk(7));
    await Bun.sleep(100);
    const before = main.talkAudio.length;
    // 800 байт = 100 мс < 300 мс запаса: на терминал ещё ничего.
    await push(talker, talkId, 1, chunk(7));
    await push(talker, talkId, 2, chunk(7));
    await until(() => main.talkAudio.length === before + 2400);
    await talker.delete(`/intercom/talk/${talkId}`);
    expect(before).toBe(4 * 800);
  });

  it('второй оператор — 409 talkBusy с именем говорящего', async () => {
    const talkId = await start(talker, ids.main);
    const res = await other.post<ErrorResponse>(`/intercom/${ids.main}/talk`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('intercom.talkBusy');
    expect(res.body.message).toBe(`Через устройство «Проходная» уже говорит другой оператор: ${talkerName}`);
    expect(res.body.params).toMatchObject({ deviceId: ids.main, userName: talkerName });
    await talker.delete(`/intercom/talk/${talkId}`);
  });

  it('чужой и неизвестный talkId — 404; кусок больше 1600 — 413; кривой X-Seq — 400', async () => {
    const talkId = await start(talker, ids.main);
    const foreign = await push(other, talkId, 0, chunk(1));
    expect(foreign.status).toBe(404);
    expect(((await foreign.json()) as ErrorResponse).code).toBe('intercom.talkNotFound');
    expect((await other.delete(`/intercom/talk/${talkId}`)).status).toBe(404);
    expect((await push(talker, 'f'.repeat(32), 0, chunk(1))).status).toBe(404);
    expect((await push(talker, 'not-a-talk', 0, chunk(1))).status).toBe(400);

    const big = await push(talker, talkId, 0, chunk(1, INTERCOM_TALK_CHUNK_MAX_BYTES + 1));
    expect(big.status).toBe(413);
    expect(((await big.json()) as ErrorResponse).code).toBe('intercom.talkChunkTooLarge');
    expect((await push(talker, talkId, 0, chunk(1, INTERCOM_TALK_CHUNK_MAX_BYTES))).status).toBe(204);
    for (const seq of ['', '-1', '1.5', 'x', '99999999999']) expect((await push(talker, talkId, seq, chunk(1))).status).toBe(400);
    await talker.delete(`/intercom/talk/${talkId}`);
  });

  it(`без звука ${FAST.silenceMs} мс (в бою — 10 с) — разговор закрыт, канал терминала закрыт, причина в журнале`, async () => {
    expect(DEFAULT_INTERCOM_TALK_SETTINGS.silenceMs).toBe(10_000);
    const closes = main.talkCalls.length;
    const talkId = await start(talker, ids.main);
    await push(talker, talkId, 0, chunk(1));
    await endedWith(ids.main, 'нет звука от оператора');
    expect(main.talkCalls.slice(closes)).toEqual(['open', expect.stringMatching(/^close [a-z0-9]{32}$/)]);
    expect(main.talkSession).toBeNull();
    expect((await push(talker, talkId, 1, chunk(1))).status).toBe(404);
  });

  it('предел talkTime терминала (у этого — 1 с; не больше 300 с) — разговор закрыт', async () => {
    expect(DEFAULT_INTERCOM_TALK_SETTINGS.maxTalkMs).toBe(300_000);
    const capabilities = await e2e.prisma.deviceCapabilities.findUniqueOrThrow({ where: { deviceId: ids.short } });
    expect(capabilities.talkTimeSeconds).toBe(1);
    const talkId = await start(talker, ids.short);
    const startedAt = performance.now();
    for (let seq = 0; talks().state.talks > 0 && seq < 30; seq++) {
      await push(talker, talkId, seq, chunk(1));
      await Bun.sleep(100);
    }
    await endedWith(ids.short, 'истёк предел времени разговора');
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(1_000);
    expect(short.talkSession).toBeNull();
  });

  it('устройство ушло со связи — разговор закрыт', async () => {
    await start(talker, ids.main);
    e2e.get(DomainEventsService).emit('device.connectionChanged', { deviceId: ids.main, online: false, at: new Date() });
    await endedWith(ids.main, 'устройство недоступно');
    expect(main.talkSession).toBeNull();
  });

  it('терминал оборвал приём звука — разговор закрыт', async () => {
    await start(talker, ids.main);
    await until(() => main.talkAudioConnections === 1);
    main.cutTalkAudio();
    await endedWith(ids.main, 'устройство прервало звук');
  });

  it('дверь открывается во время разговора (POST /devices/:id/door) без ожидания: разговор не держит DeviceLane', async () => {
    const talkId = await start(talker, ids.main);
    await push(talker, talkId, 0, chunk(1, 1600));
    await push(talker, talkId, 1, chunk(1, 1600));
    await until(() => main.talkAudioConnections === 1);
    const startedAt = performance.now();
    expect((await manager.post(`/devices/${ids.main}/door`, { command: 'open' })).status).toBe(204);
    expect(performance.now() - startedAt).toBeLessThan(1_000);
    expect(main.doorMode).toBe('normal');
    expect(main.talkAudioConnections).toBe(1);
    expect(talks().state.talks).toBe(1);
    await talker.delete(`/intercom/talk/${talkId}`);
  });

  it('отзыв права — разговор закрыт', async () => {
    const victim = await e2e.operator(['intercom.use']);
    await start(victim, ids.main);
    const me = await victim.get<CurrentUser>('/auth/me');
    e2e.get(DomainEventsService).emit('user.permissionsChanged', { userId: me.body.id });
    await endedWith(ids.main, 'изменились права оператора');
  });

  it('выход оператора — разговор закрыт', async () => {
    const leaver = await e2e.operator(['intercom.use']);
    await start(leaver, ids.main);
    expect((await leaver.post('/auth/logout')).status).toBe(204);
    await endedWith(ids.main, 'сессия оператора закрыта');
  });

  it('оператор закрыл видео устройства — разговор закрыт; закрыл одно из двух — нет', async () => {
    const open = async () => {
      const controller = new AbortController();
      const response = await talker.raw(`/intercom/${ids.main}/media`, { signal: controller.signal });
      expect(response.status).toBe(200);
      const parser = new MediaFrameReader();
      const reader = response.body!.getReader();
      let keyframes = 0;
      void (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            keyframes += parser.push(value).filter((frame) => frame.type === MEDIA_FRAME_TYPES.keyframe).length;
          }
        } catch {
          // Прервано.
        }
      })();
      await until(() => keyframes > 0);
      return controller;
    };
    const first = await open();
    const second = await open();
    const talkId = await start(talker, ids.main);
    expect((await talker.get<IntercomStatus>(`/intercom/${ids.main}/status`)).body.viewers).toBe(2);

    first.abort();
    await until(async () => (await talker.get<IntercomStatus>(`/intercom/${ids.main}/status`)).body.viewers === 1);
    expect((await push(talker, talkId, 0, chunk(1))).status).toBe(204);
    second.abort();
    await endedWith(ids.main, 'оператор закрыл видео');
  });

  it('застрявший канал терминала снимается close без sessionId, затем open', async () => {
    main.holdTalkChannel();
    const calls = main.talkCalls.length;
    const talkId = await start(talker, ids.main);
    expect(main.talkCalls.slice(calls)).toEqual(['open busy', 'close -', 'open']);
    await talker.delete(`/intercom/talk/${talkId}`);
  });

  it('тот же оператор нажал «Говорить» снова — прежний разговор уступает новому', async () => {
    const first = await start(talker, ids.main);
    const second = await start(talker, ids.main);
    expect(second).not.toBe(first);
    expect((await push(talker, first, 0, chunk(1))).status).toBe(404);
    expect((await push(talker, second, 0, chunk(1))).status).toBe(204);
    expect(talks().state.talks).toBe(1);
    await talker.delete(`/intercom/talk/${second}`);
  });

  it('HTTPS: звук идёт к закреплённому сертификату терминала', async () => {
    const talkId = await start(talker, ids.secure);
    for (let seq = 0; seq < 4; seq++) await push(talker, talkId, seq, chunk(4));
    await until(() => secure.talkAudio.length === 4 * 800);
    await talker.delete(`/intercom/talk/${talkId}`);
    expect(secure.talkSession).toBeNull();
  });

  it('статус: нет устройства — 404; на связи, зрителей нет, никто не говорит', async () => {
    expect((await talker.get('/intercom/00000000-0000-4000-8000-000000000000/status')).status).toBe(404);
    expect((await talker.get<IntercomStatus>(`/intercom/${ids.short}/status`)).body).toEqual({ talking: null, viewers: 0, online: true });
  });

  it('выключенное устройство — 409 deviceUnavailable; выключение во время разговора закрывает его', async () => {
    await start(talker, ids.short);
    expect((await manager.put(`/devices/${ids.short}/enabled`, { enabled: false })).status).toBe(200);
    await endedWith(ids.short, 'устройство недоступно');
    const res = await talker.post<ErrorResponse>(`/intercom/${ids.short}/talk`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('intercom.deviceUnavailable');
  });

  it('остановка сервера — разговоры закрыты, канал терминала закрыт', async () => {
    await start(talker, ids.main);
    await talks().onModuleDestroy();
    expect(talks().state.talks).toBe(0);
    expect(main.talkSession).toBeNull();
    expect(await lastEnded(ids.main)).toContain('остановка сервера');
  });
});

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 4_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error('until: condition not met');
    await Bun.sleep(10);
  }
}
