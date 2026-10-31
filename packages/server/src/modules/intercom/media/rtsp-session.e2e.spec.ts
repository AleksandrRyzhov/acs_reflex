import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { Logger, type LoggerService } from '@nestjs/common';
import { expectRejects } from '../../../testing/expect-rejects';
import {
  FAKE_RTSP_CODEC,
  FAKE_RTSP_PPS,
  FAKE_RTSP_SPS,
  annexBAccessUnits,
  loadTestPattern,
  startFakeRtspServer,
  type FakeRtspServer,
  type FakeRtspServerOptions,
} from '../../../testing/fake-rtsp-server';
import { DeviceSecretCipher } from '../../devices/credentials/device-secret-cipher';
import { avcCodecStringOfFrame } from './avc-codec-string';
import type { AccessUnit } from './h264-depacketizer';
import { RtspError, type RtspCloseReason } from './rtsp-connection';
import {
  DEFAULT_RTSP_PORT,
  RTSP_TIMEOUTS,
  RtspAuthError,
  RtspSession,
  rtspEndpointOf,
  rtspUrl,
  type AudioChunk,
  type RtspEndpoint,
  type RtspTimeouts,
} from './rtsp-session';

const LOGIN = 'admin';
// Пароль только для тестов, не настоящего терминала.
const PASSWORD = 'Test-Pa55word';
/** Сроки ужаты: сценарии те же, что с боевыми 5 с, но тест идёт доли секунды. */
const FAST: RtspTimeouts = { connectMs: 2_000, requestMs: 300, silenceMs: 300, teardownMs: 300 };

async function until(condition: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('condition not met in time');
    await Bun.sleep(10);
  }
}

const servers: FakeRtspServer[] = [];
const sessions: RtspSession[] = [];

async function fake(options: Partial<FakeRtspServerOptions> = {}): Promise<FakeRtspServer> {
  const server = await startFakeRtspServer({ username: LOGIN, password: PASSWORD, ...options });
  servers.push(server);
  return server;
}

function endpointOf(server: FakeRtspServer, password = PASSWORD): RtspEndpoint {
  return { deviceId: 'device-1', host: '127.0.0.1', port: server.port, channel: '101', credentials: { login: LOGIN, password } };
}

function recorder() {
  const video: AccessUnit[] = [];
  const audio: AudioChunk[] = [];
  const closed: RtspCloseReason[] = [];
  /** `described` — с числом кадров видео на тот момент: должен прийти до первого. */
  const described: Array<{ audioClockRate: number | null; videoBefore: number }> = [];
  return {
    video,
    audio,
    closed,
    described,
    handlers: {
      described: ({ audioClockRate }: { audioClockRate: number | null }) => described.push({ audioClockRate, videoBefore: video.length }),
      video: (unit: AccessUnit) => video.push(unit),
      audio: (chunk: AudioChunk) => audio.push(chunk),
      closed: (reason: RtspCloseReason) => closed.push(reason),
    },
  };
}

async function open(server: FakeRtspServer, handlers: ReturnType<typeof recorder>['handlers'], timeouts = FAST): Promise<RtspSession> {
  const session = await RtspSession.open(endpointOf(server), handlers, timeouts);
  sessions.push(session);
  return session;
}

/** Все строки лога Nest за файл: и шума в выводе теста нет, и видно, что в лог ушло. */
const logLines: string[] = [];
const record = (...args: unknown[]) => void logLines.push(args.map(String).join(' '));
let previousLogger: LoggerService | undefined;

beforeAll(() => {
  // Статический логгер — общий на процесс: в afterAll вернуть прежний.
  previousLogger = (Logger as unknown as { staticInstanceRef?: LoggerService }).staticInstanceRef;
  Logger.overrideLogger({ log: record, error: record, warn: record, debug: record, verbose: record, fatal: record });
});

afterAll(() => {
  Logger.overrideLogger(previousLogger ?? false);
});

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()));
  await Promise.all(servers.splice(0).map((server) => server.stop()));
});

describe('RtspSession (фейковый RTSP-сервер)', () => {
  it('digest и PLAY, приходят кадры и звук', async () => {
    const server = await fake();
    const media = recorder();
    const session = await open(server, media.handlers);
    await until(() => media.video.length >= 3 && media.audio.length >= 5);

    expect(server.requests.map((r) => `${r.method}${r.authorized ? '+' : ''}`)).toEqual([
      'OPTIONS',
      'DESCRIBE',
      'DESCRIBE+',
      'SETUP+',
      'SETUP+',
      'PLAY+',
    ]);
    expect(server.requests.filter((r) => r.method === 'SETUP').map((r) => r.uri)).toEqual([
      `${rtspUrl(endpointOf(server))}/trackID=1`,
      `${rtspUrl(endpointOf(server))}/trackID=2`,
    ]);
    expect(server.connections).toBe(1);

    // Первый кадр — IDR с SPS и PPS из потока (в SDP их нет), дальше P-кадры по 3600 тактов.
    const [first, second] = media.video;
    expect(first!.keyframe).toBe(true);
    expect([...first!.data.subarray(0, 4 + FAKE_RTSP_SPS.length)]).toEqual([0, 0, 0, 1, ...FAKE_RTSP_SPS]);
    expect([...first!.data.subarray(4 + FAKE_RTSP_SPS.length, 8 + FAKE_RTSP_SPS.length + FAKE_RTSP_PPS.length)]).toEqual([
      0,
      0,
      0,
      1,
      ...FAKE_RTSP_PPS,
    ]);
    expect(second!.keyframe).toBe(false);
    expect(second!.timestamp90k - first!.timestamp90k).toBe(3600);
    expect(session.videoCodec).toBe(FAKE_RTSP_CODEC);
    // Частота звука — до PLAY и до первого кадра (шаг 175: хаб строит по ней init).
    expect(media.described).toEqual([{ audioClockRate: 8000, videoBefore: 0 }]);

    expect(media.audio[0]!.data).toHaveLength(160);
    expect(media.audio[1]!.timestamp8k - media.audio[0]!.timestamp8k).toBe(160);
    expect(media.closed).toEqual([]);
  });

  it('неверный пароль — RtspAuthError после одного повтора', async () => {
    const server = await fake();
    const media = recorder();
    const error = await expectRejects(() => RtspSession.open(endpointOf(server, 'Wrong-Pa55word'), media.handlers, FAST));
    expect(error).toBeInstanceOf(RtspAuthError);
    expect((error as RtspError).kind).toBe('auth');
    expect((error as Error).message).not.toContain('Wrong-Pa55word');
    // Один DESCRIBE без пароля (вызов digest) и один с ним — больше попыток терминалу не тратим.
    expect(server.requests.map((r) => r.method)).toEqual(['OPTIONS', 'DESCRIBE', 'DESCRIBE']);
    await until(() => server.openConnections === 0);
    expect(media.closed).toEqual([]);
  });

  it('keep-alive идёт; 405 на GET_PARAMETER, как у терминала, — не отказ', async () => {
    // timeout=1 в Session → GET_PARAMETER раз в 0,5 с (min(timeout/2, 30)). Фейк отвечает 405, как F-KD-3323PMC.
    const server = await fake({ sessionTimeoutSeconds: 1 });
    const media = recorder();
    await open(server, media.handlers, { ...FAST, silenceMs: 5_000 });
    await until(() => server.count('GET_PARAMETER') >= 2);
    expect(server.requests.filter((r) => r.method === 'GET_PARAMETER').every((r) => r.authorized)).toBe(true);
    expect(media.closed).toEqual([]);
  });

  it('keep-alive отвергнут (454 — сессии нет) — protocol', async () => {
    const server = await fake({ sessionTimeoutSeconds: 1, getParameterStatus: '454 Session Not Found' });
    const media = recorder();
    await open(server, media.handlers, { ...FAST, silenceMs: 5_000 });
    await until(() => media.closed.length > 0);
    expect(media.closed).toEqual(['protocol']);
  });

  it('тишина 5 с — stalled', async () => {
    expect(RTSP_TIMEOUTS.silenceMs).toBe(5_000);
    const server = await fake();
    const media = recorder();
    await open(server, media.handlers);
    await until(() => media.video.length > 0);
    server.stall();
    await until(() => media.closed.length > 0);
    expect(media.closed).toEqual(['stalled']);
    await until(() => server.openConnections === 0);
  });

  it('нет ответа на keep-alive — stalled', async () => {
    const server = await fake({ sessionTimeoutSeconds: 1 });
    const media = recorder();
    await open(server, media.handlers, { ...FAST, silenceMs: 60_000 });
    server.stall();
    await until(() => media.closed.length > 0);
    expect(media.closed).toEqual(['stalled']);
  });

  it('close шлёт TEARDOWN', async () => {
    const server = await fake();
    const media = recorder();
    const session = await open(server, media.handlers);
    await session.close();
    await session.close();
    expect(server.count('TEARDOWN')).toBe(1);
    expect(server.requests.at(-1)).toMatchObject({ method: 'TEARDOWN', uri: rtspUrl(endpointOf(server)), authorized: true });
    expect(media.closed).toEqual(['local']);
    await until(() => server.openConnections === 0);
  });

  it('терминал не ответил на TEARDOWN — сокет закрыт по сроку TEARDOWN, а не обычного запроса', async () => {
    expect(RTSP_TIMEOUTS.teardownMs).toBe(1_000);
    const server = await fake();
    const media = recorder();
    const session = await open(server, media.handlers, { ...FAST, requestMs: 5_000, teardownMs: 150 });
    server.stall();
    const started = performance.now();
    await session.close();
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(server.count('TEARDOWN')).toBe(1);
    expect(media.closed).toEqual(['local']);
    await until(() => server.openConnections === 0);
  });

  it('терминал закрыл соединение — remote', async () => {
    const server = await fake();
    const media = recorder();
    await open(server, media.handlers);
    server.closeAfter(50);
    await until(() => media.closed.length > 0);
    expect(media.closed).toEqual(['remote']);
  });

  it('мусор в потоке — protocol, соединение разорвано', async () => {
    const server = await fake();
    const media = recorder();
    await open(server, media.handlers);
    server.sendGarbage();
    await until(() => media.closed.length > 0);
    expect(media.closed).toEqual(['protocol']);
    await until(() => server.openConnections === 0);
  });

  it('потерянный пакет в потоке — до следующего IDR кадров нет', async () => {
    // GOP 10: IDR — кадры 0 и 10. Пакеты кадра 0: SPS, PPS, 3 × FU-A (seq 1000–1004), кадр 1 — 1005, кадр 2 — 1006.
    const server = await fake({ gopLength: 10 });
    server.dropPacket(1006);
    const media = recorder();
    await open(server, media.handlers);
    await until(() => media.video.length >= 3);
    expect(media.video.slice(0, 3).map((unit) => ({ frame: unit.timestamp90k / 3600, key: unit.keyframe }))).toEqual([
      { frame: 0, key: true },
      { frame: 1, key: false },
      { frame: 10, key: true },
    ]);
  });

  it('тестовая таблица (шаг 177): кадры файла доходят целиком и по порядку, кодек — из SPS файла', async () => {
    const file = await loadTestPattern();
    const units = annexBAccessUnits(file);
    // 4 с по 25 к/с, IDR — кадры 0 и 50 (команда генерации — testing/assets/README.md).
    expect(units).toHaveLength(100);
    const server = await fake({ video: file });
    const media = recorder();
    await open(server, media.handlers);
    await until(() => media.video.length >= 55);
    const sizes = (unit: Uint8Array[]) => unit.reduce((total, nal) => total + 4 + nal.length, 0);
    expect(media.video.slice(0, 55).map((unit) => unit.data.length)).toEqual(units.slice(0, 55).map(sizes));
    expect(media.video.filter((unit) => unit.keyframe).map((unit) => unit.timestamp90k / 3600)).toEqual([0, 50]);
    expect(avcCodecStringOfFrame(media.video[0]!.data)).toBe('avc1.4d401e');
  });

  it('нет ответа на запрос — RtspError timeout, соединение закрыто', async () => {
    const server = await fake();
    server.stall();
    const error = await expectRejects(() => RtspSession.open(endpointOf(server), recorder().handlers, FAST));
    expect(error).toBeInstanceOf(RtspError);
    expect((error as RtspError).kind).toBe('timeout');
    await until(() => server.openConnections === 0);
  });

  it('пароль, подпись digest и адрес не попадают в лог — только метод, статус и id устройства', async () => {
    const server = await fake();
    logLines.length = 0;
    const session = await open(server, recorder().handlers);
    await session.close();
    await expectRejects(() => RtspSession.open(endpointOf(server, 'Wrong-Pa55word'), recorder().handlers, FAST));
    server.stall();
    await expectRejects(() => RtspSession.open(endpointOf(server), recorder().handlers, FAST));

    expect(logLines.some((line) => line.includes('RTSP device device-1: DESCRIBE 200'))).toBe(true);
    expect(logLines.some((line) => line.includes('RTSP device device-1: closed (local)'))).toBe(true);
    for (const line of logLines) {
      for (const secret of [PASSWORD, 'Wrong-Pa55word', 'Authorization', 'response=', 'nonce', '127.0.0.1', `${server.port}`]) {
        expect(line).not.toContain(secret);
      }
    }
  });

  it('соединение не установилось — RtspError connect', async () => {
    const server = await fake();
    const endpoint = endpointOf(server);
    await server.stop();
    const error = await expectRejects(() => RtspSession.open(endpoint, recorder().handlers, FAST));
    expect((error as RtspError).kind).toBe('connect');
  });
});

describe('rtspEndpointOf', () => {
  it('логин и пароль — те же, что у ISAPI, расшифрованы ключом устройства; порт и канал по умолчанию — 554 и 101', () => {
    const cipher = new DeviceSecretCipher(Buffer.alloc(32, 3).toString('base64'));
    const id = randomUUID();
    const encrypted = cipher.encrypt(id, PASSWORD);
    const device = {
      id,
      catalogModel: 'iflow.f-kd-3323pmc',
      host: '10.0.0.5',
      port: 80,
      scheme: 'http',
      login: LOGIN,
      passwordNonce: new Uint8Array(encrypted.nonce),
      passwordCipher: new Uint8Array(encrypted.ciphertext),
      passwordTag: new Uint8Array(encrypted.tag),
      passwordKeyId: encrypted.keyId,
      tlsCertificatePem: null,
    } as const;
    const endpoint = rtspEndpointOf(device, cipher);
    expect(endpoint).toEqual({ deviceId: id, host: '10.0.0.5', port: DEFAULT_RTSP_PORT, channel: '101', credentials: { login: LOGIN, password: PASSWORD } });
    expect(rtspUrl(endpoint)).toBe('rtsp://10.0.0.5:554/Streaming/Channels/101');
    expect(rtspUrl({ host: 'fe80::1', port: 8554, channel: '102' })).toBe('rtsp://[fe80::1]:8554/Streaming/Channels/102');
  });
});
