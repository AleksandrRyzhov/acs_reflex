import { createSocket, type Socket } from 'node:dgram';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import {
  decodeMediaJson,
  INTERCOM_TALK_SEQ_HEADER,
  MEDIA_CONTENT_TYPE,
  MEDIA_FRAME_TYPES,
  MediaFrameReader,
  type CurrentUser,
  type DeviceItem,
  type IncomingCallView,
  type MediaFrame,
  type MediaInit,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../testing/fake-isapi-device';
import { FAKE_RTSP_CODEC } from '../../testing/fake-rtsp-server';
import { fakeSipOffer, startFakeSipTerminal, type FakeSipCall, type FakeSipTerminal } from '../../testing/fake-sip-terminal';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../devices/connection/device-connection.constants';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DeviceSupervisor } from '../devices/runtime/device-supervisor';
import { encodeRtp } from './media/rtp';
import { SseHub } from '../sse/sse.hub';
import { INTERCOM_CALL_SETTINGS, type IntercomCallSettings } from './calls/intercom-call.settings';
import { IntercomCalls } from './calls/intercom-calls';
import { SipAccountsRepository } from './sip/sip-accounts.repository';
import { SipCallMediaService, SIP_RTP_IDLE_MS } from './sip/sip-call-media';
import { SipDiagnostics } from './sip/sip-diagnostics';
import { SipStation } from './sip/sip-station';
import { DEFAULT_INTERCOM_TALK_SETTINGS, INTERCOM_TALK_SETTINGS, type IntercomTalkSettings } from './talk/intercom-talk.settings';
import type { IntercomRtpPorts } from './sip/rtp-ports';

const CREDENTIALS = { login: 'admin', password: 'Fake-Passw0rd-89' };
const SIP_PASSWORD = 'Fake-Sip-Passw0rd';
const TALK: IntercomTalkSettings = { ...DEFAULT_INTERCOM_TALK_SETTINGS, silenceMs: 60_000, tickMs: 100 };
const CALLS: IntercomCallSettings = { ringTimeoutMs: 30_000, admitDelayMs: 0 };

interface Preview {
  readonly frames: MediaFrame[];
  readonly done: Promise<void>;
  close: () => void;
}

/**
 * Шаг 216: после ответа браузер получает RTP терминала, голос оператора уходит
 * пакетами, чужой адрес отбрасывается, порты возвращаются.
 */
describe('Медиа SIP-вызова (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let anna: E2eClient;
  let isapi: FakeIsapiDevice;
  let terminal: FakeSipTerminal;
  let annaId: string;
  const tracked: FakeSipCall[] = [];
  const previews: Preview[] = [];
  const ears: Array<{ close: () => Promise<void> }> = [];

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * 60_000,
    livenessIntervalMs: 60 * 60_000,
    offlineGraceMs: 0,
  };

  const engine = () => e2e.get(IntercomCalls);
  const ports = () => e2e.get(SipCallMediaService);

  beforeAll(async () => {
    isapi = startFakeIsapiDevice({ credentials: CREDENTIALS, identity: { serialNumber: 'DS-MEDIA-0216' } });
    isapi.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('intercom-sip-media', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(INTERCOM_TALK_SETTINGS)
          .useValue(TALK)
          .overrideProvider(INTERCOM_CALL_SETTINGS)
          .useValue(CALLS),
    });
    admin = await e2e.operator(['devices.manage', 'intercom.manage', 'users.update']);
    anna = await e2e.operator();
    annaId = (await anna.get<CurrentUser>('/auth/me')).body.id;
    await e2e.prisma.user.update({ where: { id: annaId }, data: { displayName: 'Анна' } });

    const created = await admin.post<DeviceItem>('/devices', { name: 'Проходная' });
    expect(created.status).toBe(201);
    const deviceId = created.body.id;
    expect(
      (await admin.put(`/devices/${deviceId}/connection`, { host: '127.0.0.1', port: isapi.port, scheme: 'http', ...CREDENTIALS })).status,
    ).toBe(200);
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });
    await e2e.get(SipAccountsRepository).create(e2e.prisma, deviceId, 'rx216001', SIP_PASSWORD);
    await e2e.get(SipDiagnostics).accountReady(deviceId);
    await e2e.get(SipStation).settled();
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();
    expect(
      (await admin.post('/intercom/numbers', {
        number: '5',
        name: 'Начальник',
        canOpenDoor: false,
        allTerminals: true,
        recipientIds: [annaId],
      })).status,
    ).toBe(201);
    terminal = await startFakeSipTerminal({
      station: { address: '127.0.0.1', port: e2e.get(SipStation).boundPort },
      username: 'rx216001',
      password: SIP_PASSWORD,
    });
    expect(await terminal.register()).toBe(200);
  });

  afterEach(async () => {
    for (const stream of previews.splice(0)) stream.close();
    await Promise.all(ears.splice(0).map((ear) => ear.close()));
    await Promise.all(tracked.splice(0).map((sip) => sip.bye().catch(() => undefined)));
    await until(() => engine().state.calls === 0 && ports().inUse === 0, 5_000).catch(() => undefined);
  });

  afterAll(async () => {
    await terminal?.close();
    await e2e?.close();
    await isapi?.stop();
  });

  it('после ответа браузер получает init, ключевой кадр и звук', async () => {
    await listen();
    const { sip, view } = await ring();
    expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);
    const stream = await preview(view.callId);
    await until(() => {
      const init = stream.frames.find((frame) => frame.type === MEDIA_FRAME_TYPES.init);
      const key = stream.frames.some((frame) => frame.type === MEDIA_FRAME_TYPES.keyframe);
      const audio = stream.frames.some((frame) => frame.type === MEDIA_FRAME_TYPES.audio);
      if (!init || !key || !audio) return false;
      const body = decodeMediaJson<MediaInit>(init);
      expect(body.codec).toBe(FAKE_RTSP_CODEC);
      expect(body.audio).toBe('pcmu');
      return true;
    }, 8_000);
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
    await stream.done;
    void sip;
  });

  it('голос оператора доходит RTP-пакетами по 160 байт', async () => {
    await listen();
    const { sip, view } = await ring();
    const answered = await anna.post<{ talkId: string }>(`/intercom/calls/${view.callId}/answer`);
    expect(answered.status).toBe(201);
    const voice = new Uint8Array(1600).fill(0x5a);
    expect((await push(answered.body.talkId, 1, voice)).status).toBe(204);
    expect((await push(answered.body.talkId, 2, voice)).status).toBe(204);
    await until(() => sip.rtpPayloads.some((payload) => payload.includes(0x5a)), 3_000);
    expect(sip.rtpPayloads.length).toBeGreaterThan(0);
    for (const payload of sip.rtpPayloads) expect(payload).toHaveLength(160);
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
  });

  it('RTP с чужого адреса отброшен', async () => {
    await listen();
    const { sip, view } = await ring();
    expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);
    const stream = await preview(view.callId);
    await until(() => stream.frames.some((frame) => frame.type === MEDIA_FRAME_TYPES.audio), 8_000);
    const answer = sip.responses.find((message) => message.status === 200);
    const port = Number(/^m=audio (\d+)/m.exec(answer?.body ?? '')?.[1]);
    const ip = /^c=IN IP4 (\S+)/m.exec(answer?.body ?? '')?.[1] ?? '127.0.0.1';
    const rogue = createSocket('udp4');
    await bind(rogue, 0, '127.0.0.2');
    const payload = new Uint8Array(160).fill(0x11);
    for (let index = 0; index < 5; index++) {
      rogue.send(encodeRtp({ marker: false, payloadType: 0, sequence: index, timestamp: index * 160, ssrc: 1, payload }), port, ip);
    }
    await Bun.sleep(200);
    rogue.close();
    const foreign = stream.frames.filter(
      (frame) => frame.type === MEDIA_FRAME_TYPES.audio && frame.data.length > 0 && frame.data.every((byte) => byte === 0x11),
    );
    expect(foreign).toHaveLength(0);
    expect(engine().state.calls).toBe(1);
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
  });

  it('нет RTP 10 с — вызов завершён', async () => {
    await listen();
    const { sip, view } = await ring();
    expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);
    sip.stopRtp();
    const started = Date.now();
    await until(() => engine().state.calls === 0, SIP_RTP_IDLE_MS + 5_000);
    expect(Date.now() - started).toBeGreaterThan(SIP_RTP_IDLE_MS - 2_500);
    const rows = await e2e.prisma.event.findMany({
      where: { type: 'intercom.callEnded' },
      orderBy: { id: 'desc' },
      take: 1,
      select: { summary: true },
    });
    expect(rows[0]?.summary).toContain('связь с терминалом потеряна');
  }, 20_000);

  it('конец вызова освобождает порты', async () => {
    await listen();
    const { view } = await ring();
    expect(ports().inUse).toBe(2);
    expect((await anna.post(`/intercom/calls/${view.callId}/answer`)).status).toBe(201);
    expect(ports().inUse).toBe(2);
    expect((await anna.post(`/intercom/calls/${view.callId}/hangup`)).status).toBe(204);
    await until(() => engine().state.calls === 0 && ports().inUse === 0);
    const again = await ring();
    await until(() => ports().inUse === 2);
    await again.sip.cancel();
    await until(() => ports().inUse === 0);
  });

  it('нет PCMU и PCMA — 488', async () => {
    await listen();
    const offered = fakeSipOffer('rx216001', '127.0.0.1').replace(
      'm=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101',
      'm=audio 9654 RTP/AVP 98',
    );
    const sip = await terminal.dial('5', { sdp: offered });
    tracked.push(sip);
    await sip.waitFor(488, 3_000);
    expect(sip.responses.some((message) => message.status === 180)).toBe(false);
    expect(ports().inUse).toBe(0);
  });

  async function listen(): Promise<void> {
    const response = await anna.raw('/sse');
    if (!response.ok || !response.body) throw new Error(`sse ${response.status}`);
    const reader = response.body.getReader();
    let closed = false;
    const pump = (async () => {
      try {
        for (;;) {
          const { done } = await reader.read();
          if (done) break;
        }
      } catch {
        // закрыл клиент
      } finally {
        closed = true;
      }
    })();
    const ear = {
      close: async () => {
        if (closed) return;
        await reader.cancel().catch(() => undefined);
        await pump;
      },
    };
    ears.push(ear);
    await until(() => e2e.get(SseHub).connectionsOf(annaId).length > 0);
  }

  async function ring(): Promise<{ sip: FakeSipCall; view: IncomingCallView }> {
    const sip = await terminal.dial('5');
    tracked.push(sip);
    await sip.waitFor(180, 3_000);
    let view: IncomingCallView | undefined;
    await until(async () => {
      const mine = await anna.get<IncomingCallView[]>('/intercom/calls/mine');
      view = mine.body.find((item) => item.state === 'ringing' || item.state === 'answering');
      return view !== undefined;
    });
    return { sip, view: view! };
  }

  async function preview(callId: string): Promise<Preview> {
    const controller = new AbortController();
    const response = await anna.raw(`/intercom/calls/${callId}/media`, { signal: controller.signal });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(MEDIA_CONTENT_TYPE);
    const frames: MediaFrame[] = [];
    const done = (async () => {
      if (!response.body) return;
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
    })();
    const stream: Preview = { frames, done, close: () => controller.abort() };
    previews.push(stream);
    return stream;
  }

  function push(talkId: string, seq: number, body: Uint8Array): Promise<Response> {
    return anna.raw(`/intercom/talk/${talkId}/audio`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', [INTERCOM_TALK_SEQ_HEADER]: String(seq) },
      body,
    });
  }
});

describe('диапазон RTP исчерпан (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let anna: E2eClient;
  let annaId: string;
  let first: FakeSipTerminal;
  let second: FakeSipTerminal;
  const tracked: FakeSipCall[] = [];
  const ears: Array<{ close: () => Promise<void> }> = [];

  beforeAll(async () => {
    const range = await freeRange();
    const rtp: IntercomRtpPorts = { ephemeral: false, first: range.first, last: range.last };
    e2e = await createE2eApp('intercom-sip-ports', {
      config: { intercomRtpPorts: rtp },
      override: (builder) => builder.overrideProvider(INTERCOM_CALL_SETTINGS).useValue(CALLS),
    });
    admin = await e2e.operator(['devices.manage', 'intercom.manage']);
    anna = await e2e.operator();
    annaId = (await anna.get<CurrentUser>('/auth/me')).body.id;
    expect(
      (await admin.post('/intercom/numbers', {
        number: '5',
        name: 'Начальник',
        canOpenDoor: false,
        allTerminals: true,
        recipientIds: [annaId],
      })).status,
    ).toBe(201);
    first = await device('Калитка', '127.0.0.2', 'rx216002');
    second = await device('Цех', '127.0.0.3', 'rx216003');
  });

  afterEach(async () => {
    await Promise.all(ears.splice(0).map((ear) => ear.close()));
    await Promise.all(tracked.splice(0).map((sip) => sip.cancel().catch(() => undefined)));
    await until(() => e2e.get(IntercomCalls).state.calls === 0 && e2e.get(SipCallMediaService).inUse === 0, 5_000).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await first?.close();
    await second?.close();
    await e2e?.close();
  });

  it('диапазон исчерпан — 503', async () => {
    await listen();
    const held = await first.dial('5');
    tracked.push(held);
    await held.waitFor(180, 3_000);
    expect(e2e.get(SipCallMediaService).inUse).toBe(2);
    const denied = await second.dial('5');
    tracked.push(denied);
    await denied.waitFor(503, 3_000);
    expect(denied.responses.some((message) => message.status === 180)).toBe(false);
    expect(e2e.get(IntercomCalls).state.calls).toBe(1);
  });

  async function device(name: string, host: string, username: string): Promise<FakeSipTerminal> {
    const created = await admin.post<DeviceItem>('/devices', { name });
    expect(created.status).toBe(201);
    const id = created.body.id;
    expect((await admin.put(`/devices/${id}/connection`, { host, port: 9, scheme: 'http', ...CREDENTIALS })).status).toBe(200);
    await e2e.prisma.device.update({ where: { id }, data: { adoptionState: 'adopted' } });
    await e2e.get(SipAccountsRepository).create(e2e.prisma, id, username, SIP_PASSWORD);
    await e2e.get(SipDiagnostics).accountReady(id);
    await e2e.get(SipStation).settled();
    return startFakeSipTerminal({
      station: { address: '127.0.0.1', port: e2e.get(SipStation).boundPort },
      username,
      password: SIP_PASSWORD,
      localAddress: host,
    });
  }

  async function listen(): Promise<void> {
    const response = await anna.raw('/sse');
    if (!response.ok || !response.body) throw new Error(`sse ${response.status}`);
    const reader = response.body.getReader();
    const pump = (async () => {
      try {
        for (;;) {
          const { done } = await reader.read();
          if (done) break;
        }
      } catch {
        // закрыл клиент
      }
    })();
    ears.push({
      close: async () => {
        await reader.cancel().catch(() => undefined);
        await pump;
      },
    });
    await until(() => e2e.get(SseHub).connectionsOf(annaId).length > 0);
  }
});

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 4_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error('until: condition not met');
    await Bun.sleep(15);
  }
}

function bind(socket: Socket, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(port, host, () => {
      socket.off('error', reject);
      resolve();
    });
  });
}

async function freeRange(): Promise<{ first: number; last: number }> {
  for (let start = 53000; start <= 60000; start += 2) {
    const sockets = [createSocket('udp4'), createSocket('udp4')];
    try {
      await Promise.all(sockets.map((socket, index) => bind(socket, start + index, '127.0.0.1')));
      await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.close(() => resolve()))));
      return { first: start, last: start + 1 };
    } catch {
      await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.close(() => resolve()))));
    }
  }
  throw new Error('no free UDP range');
}
