import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { createHash, randomBytes } from 'node:crypto';
import { expectRejects } from '../../../testing/expect-rejects';
import {
  DEFAULT_ISAPI_TRANSPORT_SETTINGS,
  IsapiAuthGuard,
  IsapiClient,
  detectFormat,
  type IsapiRequest,
  type IsapiTransportSettings,
} from './isapi-client';
import { DigestContext } from './digest';
import { IsapiError } from './isapi-errors';

// A small digest server on Bun.serve — not the fake device of step 89: it only
// knows the handshake rules of F-KD-3323PMC (ADR-0011, п. 1) and hands every
// authenticated request to a per-test route. Its digest check is written with
// node:crypto directly, independently of digest.ts.

const PASSWORD = 'Test-Passw0rd-86';
const LOGIN = 'admin';

type SeenRequest = { method: string; path: string; withAuth: boolean; body: Uint8Array };

type DigestServerOptions = {
  algorithm?: 'MD5' | 'SHA-256';
  /** Expired nonce: the terminal answers 401 without a challenge; `stale` — RFC-style stale=true. */
  expiredNonce?: 'silent' | 'stale';
  basicOnly?: boolean;
  /** The next N correctly signed requests get 401 without a challenge: the nonce "died on the way". */
  silentRefusals?: number;
  route: (request: Request, body: Uint8Array) => Response | Promise<Response>;
};

const servers: ReturnType<typeof Bun.serve>[] = [];

afterAll(() => {
  for (const server of servers) server.stop(true);
});

function hash(algorithm: 'MD5' | 'SHA-256', value: string): string {
  return createHash(algorithm === 'MD5' ? 'md5' : 'sha256').update(value).digest('hex');
}

function startDigestServer(options: DigestServerOptions) {
  const algorithm = options.algorithm ?? 'MD5';
  const realm = 'DS-00000000';
  // Issued and not yet expired. `expireNonces()` plays "3 s have passed"
  // without real sleeps, which are flaky under the 4-thread test run.
  const nonces = new Set<string>();
  const seen: SeenRequest[] = [];
  let silentRefusals = options.silentRefusals ?? 0;

  const challenge = (stale: boolean) => {
    const nonce = randomBytes(12).toString('hex');
    nonces.add(nonce);
    const alg = algorithm === 'MD5' ? '' : ', algorithm=SHA-256';
    return `Digest qop="auth", realm="${realm}", nonce="${nonce}", stale="${stale}", opaque=""${alg}, domain="::"`;
  };

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const target = url.pathname + url.search;
      const body = new Uint8Array(await request.arrayBuffer());
      const auth = request.headers.get('authorization');
      seen.push({ method: request.method, path: target, withAuth: auth !== null, body });

      if (options.basicOnly) return new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="x"' } });
      if (!auth) return new Response(null, { status: 401, headers: { 'WWW-Authenticate': challenge(false) } });

      const p = Object.fromEntries(
        [...auth.matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)].map((m) => [m[1]!, m[2] ?? m[3] ?? '']),
      );
      if (!nonces.has(p.nonce ?? '')) {
        return options.expiredNonce === 'stale'
          ? new Response(null, { status: 401, headers: { 'WWW-Authenticate': challenge(true) } })
          : new Response(null, { status: 401 });
      }
      const ha1 = hash(algorithm, `${p.username}:${realm}:${PASSWORD}`);
      const ha2 = hash(algorithm, `${request.method}:${p.uri}`);
      const expected = hash(algorithm, `${ha1}:${p.nonce}:${p.nc}:${p.cnonce}:${p.qop}:${ha2}`);
      if (p.username !== LOGIN || p.uri !== target || p.response !== expected) {
        return new Response(null, { status: 401, headers: { 'WWW-Authenticate': challenge(false) } });
      }
      if (silentRefusals > 0) {
        silentRefusals -= 1;
        nonces.delete(p.nonce!);
        return new Response(null, { status: 401 });
      }
      return options.route(request, body);
    },
  });
  servers.push(server);
  return { port: server.port!, seen, stop: () => server.stop(true), expireNonces: () => nonces.clear() };
}

function settings(overrides: Partial<IsapiTransportSettings> = {}): IsapiTransportSettings {
  return { ...DEFAULT_ISAPI_TRANSPORT_SETTINGS, ...overrides };
}

function client(port: number, overrides: Partial<IsapiTransportSettings> = {}, password = PASSWORD) {
  return new IsapiClient({ scheme: 'http', host: '127.0.0.1', port }, { login: LOGIN, password }, {
    label: 'test-device',
    settings: settings(overrides),
  });
}

const okJson = () => Response.json({ statusCode: 1, statusString: 'OK', subStatusCode: 'ok' });

/** Every IsapiError the file provoked — checked for secrets at the end. */
const collected: IsapiError[] = [];

async function expectIsapiError(action: () => Promise<unknown>): Promise<IsapiError> {
  const error = await expectRejects(action);
  expect(error).toBeInstanceOf(IsapiError);
  collected.push(error as IsapiError);
  return error as IsapiError;
}

describe('digest handshake', () => {
  test('first request does the handshake, the next one reuses the young nonce', async () => {
    const server = startDigestServer({ route: okJson });
    const isapi = client(server.port);
    await isapi.request({ method: 'GET', path: '/ISAPI/AccessControl/AcsCfg?format=json' });
    await isapi.request({ method: 'GET', path: '/ISAPI/AccessControl/AcsCfg?format=json' });
    expect(server.seen.map((r) => r.withAuth)).toEqual([false, true, true]);
  });

  test('expired nonce refused WITHOUT a challenge → handshake again, not authFailed', async () => {
    const server = startDigestServer({ route: okJson, expiredNonce: 'silent' });
    const isapi = client(server.port);
    await isapi.request({ method: 'GET', path: '/ISAPI/System/time' });
    server.expireNonces();
    await isapi.request({ method: 'GET', path: '/ISAPI/System/time' });
    // cached nonce refused silently → unauthenticated handshake → fresh nonce
    expect(server.seen.map((r) => r.withAuth)).toEqual([false, true, true, false, true]);
    expect(isapi.authStopped).toBe(false);
  });

  test('a FRESH nonce refused without a challenge (expired on the way) → handshake again, not authFailed', async () => {
    const server = startDigestServer({ route: okJson, silentRefusals: 1 });
    const isapi = client(server.port);
    const response = await isapi.request({ method: 'GET', path: '/ISAPI/System/time' });
    expect(response.httpStatus).toBe(200);
    expect(server.seen.map((r) => r.withAuth)).toEqual([false, true, false, true]);
    expect(isapi.authStopped).toBe(false);
  });

  test('every nonce refused without a challenge → authExpired (transient) after a bounded loop, never stopped', async () => {
    const server = startDigestServer({ route: okJson, silentRefusals: 1_000 });
    const isapi = client(server.port);
    const error = await expectIsapiError(() => isapi.request({ method: 'GET', path: '/ISAPI/System/time' }));
    expect(error.kind).toBe('authExpired');
    expect(error.errorClass).toBe('transient');
    expect(server.seen.map((r) => r.withAuth)).toEqual([false, true, false, true, false, true]);
    expect(isapi.authStopped).toBe(false);
  });

  test('stale=true on a cached nonce → one retry with that challenge', async () => {
    const server = startDigestServer({ route: okJson, expiredNonce: 'stale' });
    const isapi = client(server.port);
    await isapi.request({ method: 'GET', path: '/ISAPI/System/time' });
    server.expireNonces();
    await isapi.request({ method: 'GET', path: '/ISAPI/System/time' });
    expect(server.seen.map((r) => r.withAuth)).toEqual([false, true, true, true]);
  });

  test('a nonce older than nonceMaxAgeMs is not sent at all', async () => {
    const server = startDigestServer({ route: okJson });
    let now = 0;
    const isapi = new IsapiClient({ scheme: 'http', host: '127.0.0.1', port: server.port }, { login: LOGIN, password: PASSWORD }, {
      label: 'test-device',
      settings: settings({ nonceMaxAgeMs: 2500 }),
      context: new DigestContext(() => now),
    });
    await isapi.request({ method: 'GET', path: '/ISAPI/System/time' });
    now += 2600;
    await isapi.request({ method: 'GET', path: '/ISAPI/System/time' });
    expect(server.seen.map((r) => r.withAuth)).toEqual([false, true, false, true]);
  });

  test('SHA-256 challenge', async () => {
    const server = startDigestServer({ route: okJson, algorithm: 'SHA-256' });
    const response = await client(server.port).request({ method: 'GET', path: '/ISAPI/System/time' });
    expect(response.httpStatus).toBe(200);
  });

  test('the body is re-sent byte for byte after a 401', async () => {
    const server = startDigestServer({ route: okJson });
    const body = JSON.stringify({ UserInfo: { employeeNo: '42', name: 'Иванов Иван' } });
    await client(server.port).request({
      method: 'PUT',
      path: '/ISAPI/AccessControl/UserInfo/SetUp?format=json',
      body,
      contentType: 'application/json',
    });
    const puts = server.seen.filter((r) => r.method === 'PUT');
    expect(puts).toHaveLength(2);
    for (const put of puts) expect(new TextDecoder().decode(put.body)).toBe(body);
  });

  test('a big body gets a fresh nonce by a cheap GET first and is sent once', async () => {
    const server = startDigestServer({ route: okJson });
    const photo = new Uint8Array(40 * 1024).fill(7);
    await client(server.port).request({
      method: 'PUT',
      path: '/ISAPI/Intelligent/FDLib/FDSetUp?format=json',
      body: photo,
      contentType: 'multipart/form-data; boundary=x',
      timeout: 'upload',
    });
    expect(server.seen.map((r) => [r.method, r.withAuth, r.body.byteLength])).toEqual([
      ['GET', false, 0],
      ['PUT', true, photo.byteLength],
    ]);
  });
});

describe('wrong password', () => {
  test('refusal on a fresh challenge → authFailed, then no requests until credentials change', async () => {
    const server = startDigestServer({ route: okJson });
    const isapi = client(server.port, {}, 'wrong-password');

    const error = await expectIsapiError(() => isapi.request({ method: 'GET', path: '/ISAPI/System/deviceInfo' }));
    expect(error.kind).toBe('authFailed');
    expect(error.errorClass).toBe('device');
    expect(isapi.authStopped).toBe(true);
    // Exactly one attempt with credentials: every one may count toward an IP lock.
    expect(server.seen.filter((r) => r.withAuth)).toHaveLength(1);

    const stopped = await expectIsapiError(() => isapi.request({ method: 'GET', path: '/ISAPI/System/deviceInfo' }));
    expect(stopped.kind).toBe('authStopped');
    expect(server.seen).toHaveLength(2);

    isapi.setCredentials({ login: LOGIN, password: PASSWORD });
    const response = await isapi.request({ method: 'GET', path: '/ISAPI/System/deviceInfo' });
    expect(response.httpStatus).toBe(200);
  });

  test('resumeAfterAuthFailure allows exactly one more try', async () => {
    const server = startDigestServer({ route: okJson });
    const isapi = client(server.port, {}, 'wrong-password');
    await expectIsapiError(() => isapi.request({ method: 'GET', path: '/ISAPI/System/deviceInfo' }));
    isapi.resumeAfterAuthFailure();
    const again = await expectIsapiError(() => isapi.request({ method: 'GET', path: '/ISAPI/System/deviceInfo' }));
    expect(again.kind).toBe('authFailed');
    expect(server.seen.filter((r) => r.withAuth)).toHaveLength(2);
  });

  test('big body with a wrong password: one signed attempt, the photo is sent once', async () => {
    const server = startDigestServer({ route: okJson });
    const photo = new Uint8Array(40 * 1024).fill(7);
    const isapi = client(server.port, {}, 'wrong-password');
    const error = await expectIsapiError(() =>
      isapi.request({
        method: 'PUT',
        path: '/ISAPI/Intelligent/FDLib/FDSetUp?format=json',
        body: photo,
        contentType: 'multipart/form-data; boundary=x',
        timeout: 'upload',
      }),
    );
    expect(error.kind).toBe('authFailed');
    expect(server.seen.map((r) => [r.method, r.withAuth, r.body.byteLength])).toEqual([
      ['GET', false, 0],
      ['PUT', true, photo.byteLength],
    ]);
  });

  test('a refusal on one channel stops every client sharing the guard — no attempt of their own', async () => {
    const server = startDigestServer({ route: okJson });
    const endpoint = { scheme: 'http' as const, host: '127.0.0.1', port: server.port };
    const authGuard = new IsapiAuthGuard();
    const wrong = { login: LOGIN, password: 'wrong-password' };
    const queue = new IsapiClient(endpoint, wrong, { label: 'queue', authGuard });
    const stream = new IsapiClient(endpoint, wrong, { label: 'stream', authGuard });

    expect((await expectIsapiError(() => queue.request({ method: 'GET', path: '/ISAPI/System/deviceInfo' }))).kind).toBe('authFailed');
    expect(stream.authStopped).toBe(true);
    const seenBefore = server.seen.length;
    expect((await expectIsapiError(() => stream.request({ method: 'GET', path: '/ISAPI/System/deviceInfo' }))).kind).toBe('authStopped');
    expect(server.seen).toHaveLength(seenBefore);
  });

  test('Basic-only device → authProtocol, credentials never sent', async () => {
    const server = startDigestServer({ route: okJson, basicOnly: true });
    const error = await expectIsapiError(() => client(server.port).request({ method: 'GET', path: '/ISAPI/System/deviceInfo' }));
    expect(error.kind).toBe('authProtocol');
    expect(server.seen.every((r) => !r.withAuth)).toBe(true);
    expect(server.seen).toHaveLength(1);
  });
});

describe('response body', () => {
  const routes: Record<string, () => Response> = {
    '/json-as-xml': () =>
      new Response('{"AcsCfg":{"saveCapPic":true}}', { headers: { 'Content-Type': 'application/xml' } }),
    '/xml-as-json': () =>
      new Response('<?xml version="1.0" encoding="UTF-8"?>\n<DeviceInfo><model>X</model></DeviceInfo>', {
        headers: { 'Content-Type': 'application/json' },
      }),
    '/xml-doctype': () =>
      new Response('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>'),
    '/xml-broken': () => new Response('<DeviceInfo><model>X</DeviceInfo>'),
    // The narrow parser of step 86 only looked at the first 4 KB.
    '/status-late': () =>
      new Response(
        `<ResponseStatus><!-- ${'x'.repeat(5000)} --><statusCode>4</statusCode><subStatusCode>notSupport</subStatusCode></ResponseStatus>`,
      ),
    '/bad-json-content': () =>
      new Response(
        JSON.stringify({
          statusCode: 6,
          statusString: 'Invalid Content',
          subStatusCode: 'badJsonContent',
          errorCode: 1610612759,
          errorMsg: 'The message has only URL and no message body',
        }),
        { status: 400, headers: { 'Content-Type': 'application/xml' } },
      ),
    '/range-limit': () =>
      Response.json(
        { statusCode: 6, subStatusCode: 'beyondARGSRangeLimit', errorCode: 1610612773, errorMsg: 'name' },
        { status: 400 },
      ),
    '/echoes-digits': () =>
      Response.json({ statusCode: 6, subStatusCode: 'badParameters', errorMsg: '1234' }, { status: 400 }),
    '/error-in-200': () => Response.json({ statusCode: 4, statusString: 'Invalid Operation', subStatusCode: 'notSupport' }),
    '/face-conflict': () =>
      new Response(
        '<?xml version="1.0" encoding="UTF-8"?>\n<ResponseStatus version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema">\n<requestURL>/ISAPI/Intelligent/FDLib/FDSetUp</requestURL>\n<statusCode>4</statusCode>\n<statusString>Invalid Operation</statusString>\n<subStatusCode>alreadyExistThisFace</subStatusCode>\n</ResponseStatus>',
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    '/reboot': () =>
      new Response('<ResponseStatus><statusCode>7</statusCode><subStatusCode>rebootRequired</subStatusCode></ResponseStatus>'),
    '/busy': () => new Response(null, { status: 503 }),
    '/not-found': () => new Response(null, { status: 404 }),
    '/big': () => new Response('x'.repeat(5000)),
    '/big-stream': () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (let i = 0; i < 10; i++) controller.enqueue(new Uint8Array(500).fill(0x78));
            controller.close();
          },
        }),
      ),
  };
  const server = startDigestServer({
    route: (request) => (routes[new URL(request.url).pathname] ?? (() => new Response(null, { status: 500 })))(),
  });
  const get = (path: string, extra: Partial<IsapiRequest> = {}) =>
    client(server.port).request({ method: 'GET', path, ...extra });

  test('format by the first byte, not by the lying Content-Type', async () => {
    const json = await get('/json-as-xml');
    expect(json.format).toBe('json');
    expect(json.json<{ AcsCfg: { saveCapPic: boolean } }>().AcsCfg.saveCapPic).toBe(true);
    const xml = await get('/xml-as-json');
    expect(xml.format).toBe('xml');
    expect(xml.xml().childText('model')).toBe('X');
    const error = await expectIsapiError(async () => xml.json());
    expect(error.kind).toBe('badResponse');
    expect((await expectIsapiError(async () => json.xml())).kind).toBe('badResponse');
  });

  test('XML with a DOCTYPE or broken XML: no status, xml() is badResponse', async () => {
    for (const path of ['/xml-doctype', '/xml-broken']) {
      const response = await get(path);
      expect(response.format).toBe('xml');
      expect((await expectIsapiError(async () => response.xml())).kind).toBe('badResponse');
    }
  });

  test('XML ResponseStatus is read past a big leading document part', async () => {
    const error = await expectIsapiError(() => get('/status-late'));
    expect(error.subStatusCode).toBe('notSupport');
  });

  test('badJsonContent → data; free-text errorMsg is dropped', async () => {
    const error = await expectIsapiError(() => get('/bad-json-content'));
    expect(error.kind).toBe('status');
    expect(error.errorClass).toBe('data');
    expect(error.statusCode).toBe(6);
    expect(error.subStatusCode).toBe('badJsonContent');
    expect(error.errorCode).toBe(1610612759);
    expect(error.errorMsg).toBeUndefined();
  });

  test('errorMsg is kept when it is a field name, dropped when it is digits', async () => {
    expect((await expectIsapiError(() => get('/range-limit'))).errorMsg).toBe('name');
    expect((await expectIsapiError(() => get('/echoes-digits'))).errorMsg).toBeUndefined();
  });

  test('error status in the body of an HTTP 200 is still an error', async () => {
    const error = await expectIsapiError(() => get('/error-in-200'));
    expect(error.httpStatus).toBe(200);
    expect(error.subStatusCode).toBe('notSupport');
    expect(error.errorClass).toBe('device');
  });

  test('XML ResponseStatus: alreadyExistThisFace → conflict', async () => {
    const error = await expectIsapiError(() => get('/face-conflict'));
    expect(error.errorClass).toBe('conflict');
    expect(error.statusCode).toBe(4);
  });

  test('ResponseStatus 7 «Reboot Required» is a success', async () => {
    const response = await get('/reboot');
    expect(response.rebootRequired).toBe(true);
  });

  test('HTTP errors without ResponseStatus: 503 → transient, 404 → device', async () => {
    expect((await expectIsapiError(() => get('/busy'))).errorClass).toBe('transient');
    expect((await expectIsapiError(() => get('/not-found'))).errorClass).toBe('device');
  });

  test('response size limit — by Content-Length and by counting a stream', async () => {
    expect((await expectIsapiError(() => get('/big', { maxResponseBytes: 1000 }))).kind).toBe('tooLarge');
    expect((await expectIsapiError(() => get('/big-stream', { maxResponseBytes: 1000 }))).kind).toBe('tooLarge');
    expect((await get('/big-stream', { maxResponseBytes: 5000 })).body.byteLength).toBe(5000);
  });
});

describe('timeouts and network', () => {
  const server = startDigestServer({
    route: async () => {
      await Bun.sleep(1000);
      return okJson();
    },
  });
  const slow = () => client(server.port, { timeoutsMs: { ...DEFAULT_ISAPI_TRANSPORT_SETTINGS.timeoutsMs, request: 150 } });

  test('read timeout → transient', async () => {
    const error = await expectIsapiError(() => slow().request({ method: 'GET', path: '/ISAPI/System/time' }));
    expect(error.kind).toBe('timeout');
    expect(error.errorClass).toBe('transient');
  });

  test('write timeout → unknownOutcome (it may have been applied)', async () => {
    const error = await expectIsapiError(() =>
      slow().request({ method: 'PUT', path: '/ISAPI/AccessControl/UserInfo/SetUp?format=json', body: '{}' }),
    );
    expect(error.kind).toBe('timeout');
    expect(error.errorClass).toBe('unknownOutcome');
  });

  test('caller abort → aborted', async () => {
    const controller = new AbortController();
    const pending = slow().request({ method: 'GET', path: '/ISAPI/System/time', signal: controller.signal });
    controller.abort();
    expect((await expectIsapiError(() => pending)).kind).toBe('aborted');
  });

  test('connection refused → transient even for a write (it never reached the device)', async () => {
    const closed = startDigestServer({ route: okJson });
    closed.stop();
    const error = await expectIsapiError(() =>
      client(closed.port).request({ method: 'PUT', path: '/ISAPI/AccessControl/UserInfo/SetUp?format=json', body: '{}' }),
    );
    expect(error.kind).toBe('network');
    expect(error.errorClass).toBe('transient');
  });
});

test('debug line has method, path without query and status — nothing else', async () => {
  const server = startDigestServer({ route: okJson });
  // Шпион — на логгере клиента, а не на Logger.prototype: в общем процессе (`test:load` с путями)
  // прототип ловит строки всех остальных тестов, и вместо одной строки их тысячи.
  const log = spyOn(IsapiClient['logger'], 'log').mockImplementation(() => undefined);
  try {
    await client(server.port, { debug: true }).request({
      method: 'PUT',
      path: '/ISAPI/AccessControl/UserInfo/SetUp?format=json&employeeNo=777',
      body: '{"UserInfo":{"password":"4321"}}',
    });
    const lines = log.mock.calls.map((call) => String(call[0]));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('PUT /ISAPI/AccessControl/UserInfo/SetUp → 200');
    expect(lines[0]).not.toContain('?');
    expect(lines[0]).not.toContain('4321');
  } finally {
    log.mockRestore();
  }
});

test('detectFormat skips BOM and whitespace; binary is "other"', () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  expect(detectFormat(enc('﻿  {"a":1}'))).toBe('json');
  expect(detectFormat(enc('\r\n<ResponseStatus/>'))).toBe('xml');
  expect(detectFormat(enc('--MIME_boundary\r\n'))).toBe('other');
  expect(detectFormat(new Uint8Array(0))).toBe('empty');
});

// Last in the file: every error provoked above, checked for anything secret.
test('no IsapiError carries the password, Authorization, query or body', () => {
  expect(collected.length).toBeGreaterThan(15);
  const forbidden = [PASSWORD, 'wrong-password', 'Digest', 'response=', 'nonce', '?format', 'employeeNo=', '4321', 'message body'];
  for (const error of collected) {
    const dump = [error.message, error.stack ?? '', JSON.stringify(error), JSON.stringify({ ...error })].join('\n');
    for (const secret of forbidden) expect(dump).not.toContain(secret);
    expect(error.cause).toBeUndefined();
  }
});
