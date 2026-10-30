import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { createServer, type Server, type Socket } from 'node:net';
import { expectRejects } from '../../../testing/expect-rejects';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { createSelfSignedCertificate } from '../../../testing/self-signed-certificate';
import { IsapiAuthGuard, type IsapiEndpoint } from '../../devices/isapi/isapi-client';
import { IsapiError } from '../../devices/isapi/isapi-errors';
import { TalkAudioSink, type TalkAudioSinkOptions, type TalkSinkCloseReason } from './talk-audio-sink';

const CREDENTIALS = { login: 'admin', password: 'Fake-Passw0rd-89' };
const PATH = '/ISAPI/System/TwoWayAudio/channels/1/audioData?sessionId=abc';
const OPTIONS: TalkAudioSinkOptions = { declaredBytes: 100_000, prebufferBytes: 0, maxQueuedBytes: 8_000, connectTimeoutMs: 500 };
const CHALLENGE = 'Digest qop="auth", realm="DS-RAW", nonce="0123456789abcdef", opaque=""';

/**
 * Сырой HTTP-сервер: на `GET` за вызовом digest — `challenge`, на `PUT` —
 * `onPut` с сокетом (тело дальше читает тест). Терминал в разведке 173 так и
 * отвечал: `200` сразу, тело читает потом.
 */
interface RawServer {
  readonly server: Server;
  readonly port: number;
  /** Байты тела `PUT` после заголовков. */
  body: number;
  heads: string[];
  stop(): Promise<void>;
}

async function rawServer(options: { challenge?: string | null; onPut?: (socket: Socket) => void; silent?: boolean }): Promise<RawServer> {
  const sockets = new Set<Socket>();
  const state = { body: 0, heads: [] as string[] };
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    if (options.silent) return;
    let head = '';
    let inBody = false;
    socket.on('data', (chunk: Buffer) => {
      if (inBody) {
        state.body += chunk.length;
        return;
      }
      head += chunk.toString('latin1');
      const end = head.indexOf('\r\n\r\n');
      if (end < 0) return;
      state.heads.push(head.slice(0, end));
      if (head.startsWith('GET ')) {
        const challenge = options.challenge === undefined ? CHALLENGE : options.challenge;
        socket.end(`HTTP/1.1 401 Unauthorized\r\n${challenge === null ? '' : `WWW-Authenticate: ${challenge}\r\n`}Content-Length: 0\r\n\r\n`);
        return;
      }
      inBody = true;
      state.body += Buffer.byteLength(head.slice(end + 4), 'latin1');
      options.onPut?.(socket);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return Object.assign(state, {
    server,
    port,
    async stop() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  });
}

const http = (port: number): IsapiEndpoint => ({ scheme: 'http', host: '127.0.0.1', port });

function opener(endpoint: IsapiEndpoint, options: Partial<TalkAudioSinkOptions> = {}, guard = new IsapiAuthGuard()) {
  const closed: TalkSinkCloseReason[] = [];
  const sink = TalkAudioSink.open({ endpoint, credentials: CREDENTIALS, authGuard: guard }, PATH, { ...OPTIONS, ...options }, (reason) =>
    closed.push(reason),
  );
  return { sink, closed, guard };
}

async function until(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('until: condition not met');
    await Bun.sleep(5);
  }
}

describe('TalkAudioSink — долгий PUT audioData (шаг 176)', () => {
  const servers: RawServer[] = [];
  let secure: FakeIsapiDevice;
  let plain: FakeIsapiDevice;

  beforeAll(() => {
    secure = startFakeIsapiDevice({ credentials: CREDENTIALS, tls: createSelfSignedCertificate('tmp_comm.cert') });
    plain = startFakeIsapiDevice({ credentials: CREDENTIALS });
  });

  afterEach(async () => {
    for (const server of servers.splice(0)) await server.stop();
  });

  afterAll(async () => {
    await secure?.stop();
    await plain?.stop();
  });

  async function server(options: Parameters<typeof rawServer>[0] = {}): Promise<RawServer> {
    const created = await rawServer(options);
    servers.push(created);
    return created;
  }

  it('заголовки: подпись digest на путь с sessionId, Content-Length с запасом, не chunked', async () => {
    const raw = await server();
    const { sink } = opener(http(raw.port));
    (await sink).close();
    await until(() => raw.heads.length === 2);
    const put = raw.heads[1]!;
    expect(put).toStartWith(`PUT ${PATH} HTTP/1.1\r\n`);
    expect(put).toContain(`\r\nContent-Length: ${OPTIONS.declaredBytes}`);
    expect(put).toContain('\r\nContent-Type: application/octet-stream');
    expect(put).toMatch(/\r\nAuthorization: Digest username="admin", realm="DS-RAW", nonce="0123456789abcdef", uri="[^"]+sessionId=abc"/);
    expect(put).not.toContain('chunked');
    expect(put).not.toContain(CREDENTIALS.password);
  });

  it('объявленная длина — предел: сверх неё звук не уходит', async () => {
    const raw = await server();
    const sink = await opener(http(raw.port), { declaredBytes: 1_000 }).sink;
    for (let i = 0; i < 3; i++) sink.write(new Uint8Array(800));
    await until(() => raw.body === 1_000);
    expect(sink.state.sentBytes).toBe(1_000);
    await Bun.sleep(30);
    expect(raw.body).toBe(1_000);
    sink.close();
  });

  it('затор (терминал не читает) — очередь не больше maxQueuedBytes, старое выброшено', async () => {
    const raw = await server({ onPut: (socket) => socket.pause() });
    const sink = await opener(http(raw.port), { maxQueuedBytes: 1_600, declaredBytes: 64 * 1024 * 1024 }).sink;
    // Буферы сокетов на обеих сторонах — сотни КБ: пишем, пока сокет не скажет «затор».
    for (let i = 0; i < 4_000 && sink.state.queuedBytes === 0; i++) sink.write(new Uint8Array(1_600));
    expect(sink.state.queuedBytes).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) sink.write(new Uint8Array(800));
    expect(sink.state.queuedBytes).toBeLessThanOrEqual(1_600);
    sink.close();
  });

  it('200 с ResponseStatus ошибки (застрявший сеанс) — refused', async () => {
    const raw = await server({
      onPut: (socket) => socket.write('HTTP/1.1 200 OK\r\n\r\n<ResponseStatus><statusCode>4</statusCode><subStatusCode>invalidOperation</subStatusCode></ResponseStatus>'),
    });
    const { sink, closed } = opener(http(raw.port));
    await sink;
    await until(() => closed.length === 1);
    expect(closed).toEqual(['refused']);
  });

  it('200 без тела — разговор идёт; потом терминал закрыл соединение — remote', async () => {
    let put: Socket | null = null;
    const raw = await server({
      onPut: (socket) => {
        put = socket;
        socket.write('HTTP/1.1 200 OK\r\n\r\n');
      },
    });
    const { sink, closed } = opener(http(raw.port));
    (await sink).write(new Uint8Array(160));
    await until(() => raw.body === 160);
    expect(closed).toEqual([]);
    put!.destroy();
    await until(() => closed.length === 1);
    expect(closed).toEqual(['remote']);
  });

  it('не 200 и не HTTP — refused', async () => {
    const statuses = ['HTTP/1.1 400 Bad Request\r\n\r\n', 'garbage\r\n'];
    for (const answer of statuses) {
      const raw = await server({ onPut: (socket) => socket.write(answer) });
      const { sink, closed } = opener(http(raw.port));
      await sink;
      await until(() => closed.length === 1);
      expect(closed).toEqual(['refused']);
    }
  });

  it('401 с вызовом на свежую подпись — authFailed, страж устройства остановлен, следующий open — authStopped', async () => {
    const guard = new IsapiAuthGuard();
    const closed: TalkSinkCloseReason[] = [];
    await TalkAudioSink.open(
      { endpoint: plain.endpoint, credentials: { ...CREDENTIALS, password: 'Wrong-Passw0rd-1' }, authGuard: guard },
      PATH,
      OPTIONS,
      (reason) => closed.push(reason),
    );
    await until(() => closed.length === 1);
    expect(closed).toEqual(['authFailed']);
    expect(guard.stopped).toBe(true);
    const error = await expectRejects(() => TalkAudioSink.open({ endpoint: plain.endpoint, credentials: CREDENTIALS, authGuard: guard }, PATH, OPTIONS, () => undefined));
    expect(error).toBeInstanceOf(IsapiError);
    expect((error as IsapiError).kind).toBe('authStopped');
  });

  it('вызов только Basic — authProtocol, PUT не уходит', async () => {
    const raw = await server({ challenge: 'Basic realm="x"' });
    const error = await expectRejects(() => opener(http(raw.port)).sink);
    expect((error as IsapiError).kind).toBe('authProtocol');
    expect(raw.heads).toHaveLength(1);
  });

  it('терминал молчит — timeout; не слушает — network', async () => {
    const silent = await server({ silent: true });
    expect(((await expectRejects(() => opener(http(silent.port)).sink)) as IsapiError).kind).toBe('timeout');
    const gone = await server();
    const port = gone.port;
    await gone.stop();
    servers.splice(servers.indexOf(gone), 1);
    expect(((await expectRejects(() => opener(http(port)).sink)) as IsapiError).kind).toBe('network');
  });

  it('HTTPS: закреплённый сертификат — звук идёт; чужой или не закреплён — tls, до первого байта запроса', async () => {
    secure.holdTalkChannel();
    const session = secure.talkSession!;
    const path = `/ISAPI/System/TwoWayAudio/channels/1/audioData?sessionId=${session}`;
    const sink = await TalkAudioSink.open({ endpoint: secure.endpoint, credentials: CREDENTIALS, authGuard: new IsapiAuthGuard() }, path, OPTIONS, () => undefined);
    sink.write(new Uint8Array(320).fill(9));
    await until(() => secure.talkAudio.length === 320);
    sink.close();

    secure.clearJournal();
    const other = createSelfSignedCertificate('tmp_comm.cert').cert;
    for (const pinnedCertificatePem of [other, null]) {
      const endpoint: IsapiEndpoint = { scheme: 'https', host: '127.0.0.1', port: secure.port, pinnedCertificatePem };
      const error = await expectRejects(() => TalkAudioSink.open({ endpoint, credentials: CREDENTIALS, authGuard: new IsapiAuthGuard() }, path, OPTIONS, () => undefined));
      expect((error as IsapiError).kind).toBe('tls');
      expect((error as IsapiError).message).not.toContain(session);
    }
    expect(secure.journal).toEqual([]);
  });
});
