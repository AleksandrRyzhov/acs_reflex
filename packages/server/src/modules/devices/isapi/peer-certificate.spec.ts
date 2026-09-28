import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createServer, type Server, type Socket } from 'node:net';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { createSelfSignedCertificate } from '../../../testing/self-signed-certificate';
import { IsapiClient } from './isapi-client';
import { IsapiError } from './isapi-errors';
import { certificateFingerprint, fetchPeerCertificate } from './peer-certificate';

async function rejection(promise: Promise<unknown>): Promise<IsapiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof IsapiError) return error;
    throw error;
  }
  throw new Error('expected a rejection');
}

describe('fetchPeerCertificate', () => {
  const certificate = createSelfSignedCertificate();
  let https: FakeIsapiDevice;
  // Not a device: a plain HTTP port (one fake device per file, plan «Тестирование»).
  let http: ReturnType<typeof Bun.serve>;
  let silent: Server;
  let silentPort: number;
  const silentSockets = new Set<Socket>();

  beforeAll(async () => {
    https = startFakeIsapiDevice({ tls: certificate });
    http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') });
    // Accepts TCP and never answers the TLS hello — a hung terminal.
    silent = createServer((socket) => {
      silentSockets.add(socket);
    });
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    silentPort = (silent.address() as { port: number }).port;
  });

  afterAll(async () => {
    await https.stop();
    await http.stop(true);
    // close() waits for open connections — the hung ones are cut first.
    for (const socket of silentSockets) socket.destroy();
    await new Promise((resolve) => silent.close(resolve));
  });

  it('снимает сертификат устройства без единого HTTP-запроса', async () => {
    const peer = await fetchPeerCertificate('127.0.0.1', https.port, 2_000);

    expect(peer.fingerprint).toBe(certificateFingerprint(certificate.cert));
    expect(peer.fingerprint).toMatch(/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    // Пароль не ушёл: устройство не получило ни одного запроса.
    expect(https.journal).toHaveLength(0);
  });

  it('снятый PEM годится для закрепления: клиент с ним проходит, с чужим — отказ tls', async () => {
    const peer = await fetchPeerCertificate('127.0.0.1', https.port, 2_000);
    const endpoint = { scheme: 'https', host: '127.0.0.1', port: https.port } as const;

    const pinned = new IsapiClient({ ...endpoint, pinnedCertificatePem: peer.pem }, https.credentials, { label: 't' });
    const response = await pinned.request({ method: 'GET', path: '/ISAPI/System/deviceInfo' });
    expect(response.httpStatus).toBe(200);

    const foreign = createSelfSignedCertificate().cert;
    const stranger = new IsapiClient({ ...endpoint, pinnedCertificatePem: foreign }, https.credentials, { label: 't' });
    const error = await rejection(stranger.request({ method: 'GET', path: '/ISAPI/System/deviceInfo' }));
    expect(error.kind).toBe('tls');
  });

  it('на порту без TLS — badResponse («проверьте адрес и порт»), а не «сертификат сменился»', async () => {
    const error = await rejection(fetchPeerCertificate('127.0.0.1', http.port!, 2_000));
    expect(error.kind).toBe('badResponse');
  });

  it('никто не слушает — network', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as { port: number }).port;
    await new Promise((resolve) => closed.close(resolve));

    const error = await rejection(fetchPeerCertificate('127.0.0.1', port, 2_000));
    expect(error.kind).toBe('network');
  });

  it('молчит — timeout', async () => {
    const error = await rejection(fetchPeerCertificate('127.0.0.1', silentPort, 200));
    expect(error.kind).toBe('timeout');
  });
});
