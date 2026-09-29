import { afterAll, describe, expect, test } from 'bun:test';
import { buildDigestAuthorization, parseDigestChallenge, type DigestCredentials } from '../modules/devices/isapi/digest';
import {
  DEFAULT_ISAPI_TRANSPORT_SETTINGS,
  IsapiClient,
  type IsapiTransportSettings,
} from '../modules/devices/isapi/isapi-client';
import { IsapiError } from '../modules/devices/isapi/isapi-errors';
import { readMultipart } from '../modules/devices/isapi/multipart';
import { expectRejects } from './expect-rejects';
import {
  FAKE_SAMPLE_ROUTES,
  startFakeIsapiDevice,
  type FakeIsapiDevice,
  type FakeIsapiDeviceOptions,
} from './fake-isapi-device';

// Self-tests of the fake device (step 89): its digest and lockout must be
// right, or every later test built on it proves nothing. The fake is driven
// through the real IsapiClient where possible — that is how later steps use it.

const devices: FakeIsapiDevice[] = [];

afterAll(async () => {
  await Promise.all(devices.map((device) => device.stop()));
});

function start(options: FakeIsapiDeviceOptions = {}): FakeIsapiDevice {
  const device = startFakeIsapiDevice(options);
  devices.push(device);
  return device;
}

function client(
  device: FakeIsapiDevice,
  credentials: DigestCredentials = device.credentials,
  overrides: Partial<IsapiTransportSettings> = {},
): IsapiClient {
  return new IsapiClient(device.endpoint, credentials, {
    label: 'fake-device',
    settings: { ...DEFAULT_ISAPI_TRANSPORT_SETTINGS, ...overrides },
  });
}

function wrongPassword(device: FakeIsapiDevice): DigestCredentials {
  return { login: device.credentials.login, password: 'not-the-password' };
}

async function expectIsapiError(action: () => Promise<unknown>): Promise<IsapiError> {
  const error = await expectRejects(action);
  expect(error).toBeInstanceOf(IsapiError);
  return error as IsapiError;
}

const DEVICE_INFO = '/ISAPI/System/deviceInfo';

describe('digest', () => {
  test('the challenge has the F-KD-3323PMC form: qop="auth", opaque="", no algorithm (MD5)', async () => {
    const device = start();
    const res = await fetch(`http://127.0.0.1:${device.port}${DEVICE_INFO}`);
    expect(res.status).toBe(401);
    const header = res.headers.get('www-authenticate')!;
    expect(header).toMatch(/^Digest qop="auth", realm="[^"]+", nonce="[0-9a-f]+", stale="false", opaque="", domain="::"$/);
    const challenge = parseDigestChallenge(header)!;
    expect(challenge.algorithm).toBe('MD5');
    expect(challenge.qopAuth).toBe(true);
  });

  test('handshake, then the young nonce is reused', async () => {
    const device = start();
    const isapi = client(device);
    await isapi.request({ method: 'GET', path: DEVICE_INFO });
    await isapi.request({ method: 'GET', path: DEVICE_INFO });
    expect(device.journal.map((r) => [r.auth, r.status])).toEqual([
      ['none', 401],
      ['ok', 200],
      ['ok', 200],
    ]);
  });

  test('expired nonce → 401 WITHOUT WWW-Authenticate; the client just handshakes again', async () => {
    const device = start();
    const isapi = client(device);
    await isapi.request({ method: 'GET', path: DEVICE_INFO });
    device.expireNonces();
    await isapi.request({ method: 'GET', path: DEVICE_INFO });
    expect(device.journal.map((r) => r.auth)).toEqual(['none', 'ok', 'expiredNonce', 'none', 'ok']);
    expect(isapi.authStopped).toBe(false);
    expect(device.failures).toBe(0);
  });

  test('the expired-nonce refusal carries no challenge at all', async () => {
    const device = start();
    const first = await fetch(`http://127.0.0.1:${device.port}${DEVICE_INFO}`);
    const challenge = parseDigestChallenge(first.headers.get('www-authenticate'))!;
    device.expireNonces();
    const authorization = buildDigestAuthorization(challenge, device.credentials, {
      method: 'GET',
      uri: DEVICE_INFO,
      nc: 1,
      cnonce: 'abc',
    });
    const res = await fetch(`http://127.0.0.1:${device.port}${DEVICE_INFO}`, { headers: { Authorization: authorization } });
    expect(res.status).toBe(401);
    expect(res.headers.has('www-authenticate')).toBe(false);
  });

  test('a nonce dies by itself after nonceTtlMs', async () => {
    const device = start({ nonceTtlMs: 50 });
    // The client would send a nonce up to 10 s old — the device must refuse it.
    const isapi = client(device, device.credentials, { nonceMaxAgeMs: 10_000 });
    await isapi.request({ method: 'GET', path: DEVICE_INFO });
    await Bun.sleep(80);
    await isapi.request({ method: 'GET', path: DEVICE_INFO });
    expect(device.journal.map((r) => r.auth)).toEqual(['none', 'ok', 'expiredNonce', 'none', 'ok']);
  });

  test('the signature covers the exact request target: another uri is refused', async () => {
    const device = start();
    const first = await fetch(`http://127.0.0.1:${device.port}${DEVICE_INFO}`);
    const challenge = parseDigestChallenge(first.headers.get('www-authenticate'))!;
    const signedForOther = buildDigestAuthorization(challenge, device.credentials, {
      method: 'GET',
      uri: `${DEVICE_INFO}?format=json`,
      nc: 1,
      cnonce: 'abc',
    });
    const res = await fetch(`http://127.0.0.1:${device.port}${DEVICE_INFO}`, { headers: { Authorization: signedForOther } });
    expect(res.status).toBe(401);
    expect(device.journal.at(-1)!.auth).toBe('wrong');
  });

  test('query is part of the signature and of the journal', async () => {
    const device = start();
    await client(device).request({ method: 'GET', path: '/ISAPI/AccessControl/AcsCfg?format=json' });
    expect(device.journal.at(-1)).toMatchObject({ auth: 'ok', path: '/ISAPI/AccessControl/AcsCfg?format=json', status: 200 });
  });

  test('wrong password → one signed attempt, the client stops with authFailed', async () => {
    const device = start();
    const isapi = client(device, wrongPassword(device));
    const error = await expectIsapiError(() => isapi.request({ method: 'GET', path: DEVICE_INFO }));
    expect(error.kind).toBe('authFailed');
    expect(device.journal.map((r) => r.auth)).toEqual(['none', 'wrong']);
    expect(device.failures).toBe(1);
  });
});

describe('lockout', () => {
  async function failOnce(device: FakeIsapiDevice): Promise<void> {
    const error = await expectIsapiError(() => client(device, wrongPassword(device)).request({ method: 'GET', path: DEVICE_INFO }));
    expect(error.kind).toBe('authFailed');
  }

  test('after N wrong passwords even the right one is refused', async () => {
    const device = start({ lockAfterFailures: 3 });
    for (let i = 0; i < 3; i++) await failOnce(device);
    expect(device.locked).toBe(true);

    const error = await expectIsapiError(() => client(device).request({ method: 'GET', path: DEVICE_INFO }));
    expect(error.kind).toBe('authFailed');
    expect(device.journal.at(-1)!.auth).toBe('locked');

    device.unlock();
    const response = await client(device).request({ method: 'GET', path: DEVICE_INFO });
    expect(response.httpStatus).toBe(200);
  });

  test('the lock ends by itself after lockoutMs', async () => {
    const device = start({ lockAfterFailures: 1, lockoutMs: 50 });
    await failOnce(device);
    expect(device.locked).toBe(true);
    await Bun.sleep(80);
    expect(device.locked).toBe(false);
    expect((await client(device).request({ method: 'GET', path: DEVICE_INFO })).httpStatus).toBe(200);
  });

  test('expired-nonce refusals never count toward the lock (recon В2)', async () => {
    const device = start({ lockAfterFailures: 2 });
    const isapi = client(device);
    for (let i = 0; i < 5; i++) {
      await isapi.request({ method: 'GET', path: DEVICE_INFO });
      device.expireNonces();
    }
    await isapi.request({ method: 'GET', path: DEVICE_INFO });
    expect(device.journal.filter((r) => r.auth === 'expiredNonce')).toHaveLength(5);
    expect(device.failures).toBe(0);
    expect(device.locked).toBe(false);
  });

  test('a success resets the count: failures must be consecutive', async () => {
    const device = start({ lockAfterFailures: 3 });
    await failOnce(device);
    await failOnce(device);
    await client(device).request({ method: 'GET', path: DEVICE_INFO });
    await failOnce(device);
    await failOnce(device);
    expect(device.locked).toBe(false);
    expect(device.failures).toBe(2);
  });
});

describe('samples', () => {
  const device = start();
  const isapi = client(device);

  test('every sample route answers 200 with a body the client can parse', async () => {
    for (const path of Object.keys(FAKE_SAMPLE_ROUTES)) {
      const response = await isapi.request({ method: 'GET', path: `${path}?format=json` });
      expect(response.httpStatus).toBe(200);
      if (response.format === 'xml') expect(response.xml().localName).not.toBe('');
      else expect(response.json()).toBeObject();
    }
  });

  test('deviceInfo is the recon sample; XML asked with ?format=json comes as application/json', async () => {
    const plain = await isapi.request({ method: 'GET', path: DEVICE_INFO });
    expect(plain.headers.get('content-type')).toBe('application/xml');
    expect(plain.xml().childText('model')).toBe('F-KD-3323PMC');
    expect(plain.xml().childText('firmwareVersion')).toBe('V4.48.40');

    const lying = await isapi.request({ method: 'GET', path: `${DEVICE_INFO}?format=json` });
    expect(lying.headers.get('content-type')).toBe('application/json');
    expect(lying.format).toBe('xml');
  });

  test('JSON resources answer JSON with or without ?format=json', async () => {
    for (const path of ['/ISAPI/AccessControl/AcsCfg', '/ISAPI/AccessControl/AcsCfg?format=json']) {
      const response = await isapi.request({ method: 'GET', path });
      expect(response.json<{ AcsCfg: { saveCapPic: boolean } }>().AcsCfg.saveCapPic).toBe(false);
    }
  });

  test('FDLib without ?format=json is 404 notSupport, as on the terminal', async () => {
    const error = await expectIsapiError(() => isapi.request({ method: 'GET', path: '/ISAPI/Intelligent/FDLib' }));
    expect(error.httpStatus).toBe(404);
    expect(error.subStatusCode).toBe('notSupport');
    expect((await isapi.request({ method: 'GET', path: '/ISAPI/Intelligent/FDLib?format=json' })).httpStatus).toBe(200);
  });

  test('unknown resource or method → 404 notSupport (class device)', async () => {
    for (const request of [
      { method: 'GET' as const, path: '/ISAPI/System/mutexFunction/capabilities?format=json' },
      { method: 'PUT' as const, path: DEVICE_INFO, body: '<DeviceInfo/>' },
    ]) {
      const error = await expectIsapiError(() => isapi.request(request));
      expect(error.subStatusCode).toBe('notSupport');
      expect(error.errorClass).toBe('device');
    }
  });
});

describe('identity', () => {
  test('setIdentity changes only the given deviceInfo fields', async () => {
    const device = start({ identity: { serialNumber: 'FAKE0000000000000001' } });
    const isapi = client(device);
    expect((await isapi.request({ method: 'GET', path: DEVICE_INFO })).xml().childText('serialNumber')).toBe('FAKE0000000000000001');

    device.setIdentity({ serialNumber: 'FAKE0000000000000002' });
    const info = (await isapi.request({ method: 'GET', path: DEVICE_INFO })).xml();
    expect(info.childText('serialNumber')).toBe('FAKE0000000000000002');
    expect(info.childText('model')).toBe('F-KD-3323PMC');
    expect(info.childText('macAddress')).toBe('88:DE:39:00:00:00');
  });
});

describe('routes and faults', () => {
  const PATH = '/ISAPI/AccessControl/Test/SetUp';

  function withWriteRoute(device: FakeIsapiDevice): { applied: string[] } {
    const state = { applied: [] as string[] };
    device.route('PUT', PATH, (request) => {
      state.applied.push(request.json<{ value: string }>().value);
      return Response.json({ statusCode: 1, statusString: 'OK', subStatusCode: 'ok' });
    });
    return state;
  }

  test('a registered route gets the authenticated request; the journal keeps the body', async () => {
    const device = start();
    const state = withWriteRoute(device);
    const body = JSON.stringify({ value: 'a' });
    await client(device).request({ method: 'PUT', path: `${PATH}?format=json`, body, contentType: 'application/json' });
    expect(state.applied).toEqual(['a']);
    // The handshake leg is journaled too, and the handler ran only once.
    expect(device.journal.map((r) => [r.auth, new TextDecoder().decode(r.body)])).toEqual([
      ['none', body],
      ['ok', body],
    ]);
  });

  test('busy: 503 for `times` requests, then normal answers (class transient)', async () => {
    const device = start();
    device.inject({ kind: 'busy' }, { path: DEVICE_INFO, times: 2 });
    const isapi = client(device);
    for (let i = 0; i < 2; i++) {
      const error = await expectIsapiError(() => isapi.request({ method: 'GET', path: DEVICE_INFO }));
      expect(error.httpStatus).toBe(503);
      expect(error.errorClass).toBe('transient');
    }
    expect((await isapi.request({ method: 'GET', path: DEVICE_INFO })).httpStatus).toBe(200);
    expect(device.journal.filter((r) => r.auth === 'ok').map((r) => [r.fault, r.status])).toEqual([
      ['busy', 503],
      ['busy', 503],
      [undefined, 200],
    ]);
  });

  test('delay: the client times out (class transient for a read)', async () => {
    const device = start();
    device.inject({ kind: 'delay', ms: 500 }, { path: DEVICE_INFO, times: 1 });
    const isapi = client(device, device.credentials, {
      timeoutsMs: { ...DEFAULT_ISAPI_TRANSPORT_SETTINGS.timeoutsMs, request: 150 },
    });
    const error = await expectIsapiError(() => isapi.request({ method: 'GET', path: DEVICE_INFO }));
    expect(error.kind).toBe('timeout');
    expect(error.errorClass).toBe('transient');
  });

  test('drop after PUT: the write IS applied, the client gets no answer (unknownOutcome)', async () => {
    const device = start();
    const state = withWriteRoute(device);
    device.inject({ kind: 'drop' }, { method: 'PUT', path: PATH, times: 1 });
    const isapi = client(device);
    const body = JSON.stringify({ value: 'b' });
    const error = await expectIsapiError(() =>
      isapi.request({ method: 'PUT', path: `${PATH}?format=json`, body, contentType: 'application/json' }),
    );
    expect(error.kind).toBe('network');
    expect(error.errorClass).toBe('unknownOutcome');
    // Bun's fetch replayed the PUT on the reset keep-alive connection: the
    // device got the write twice before the client saw the error.
    expect(state.applied).toEqual(['b', 'b']);
    expect(device.journal.slice(-2).map((r) => [r.auth, r.fault, r.status])).toEqual([
      ['ok', 'drop', 'dropped'],
      ['ok', 'drop', 'dropped'],
    ]);

    // The repeat the caller makes for class e goes through.
    await isapi.request({ method: 'PUT', path: `${PATH}?format=json`, body, contentType: 'application/json' });
    expect(state.applied).toEqual(['b', 'b', 'b']);
  });

  test('faults match by method and path; clearFaults removes them', async () => {
    const device = start();
    withWriteRoute(device);
    device.inject({ kind: 'busy' }, { method: 'PUT', path: /\/Test\// });
    const isapi = client(device);
    // A GET to the same area is not hit.
    expect((await isapi.request({ method: 'GET', path: DEVICE_INFO })).httpStatus).toBe(200);
    const put = () => isapi.request({ method: 'PUT', path: PATH, body: '{"value":"c"}', contentType: 'application/json' });
    expect((await expectIsapiError(put)).httpStatus).toBe(503);
    device.clearFaults();
    expect((await put()).httpStatus).toBe(200);
  });
});

describe('event log (step 100)', () => {
  const ACS_EVENT = '/ISAPI/AccessControl/AcsEvent?format=json';

  async function acsSearch(device: FakeIsapiDevice, cond: Record<string, unknown>) {
    const res = await client(device).request({
      method: 'POST',
      path: ACS_EVENT,
      body: JSON.stringify({ AcsEventCond: { searchID: 't', searchResultPosition: 0, maxResults: 30, ...cond } }),
      contentType: 'application/json',
    });
    type Result = { totalMatches: number; responseStatusStrg: string; InfoList?: Array<{ serialNo: number; time: string }> };
    return res.json<{ AcsEvent: Result }>().AcsEvent;
  }

  test('pages of at most 30, sorted by time: a number may come a page after a greater one', async () => {
    const device = start({ clock: { timeZone: 'CST-3:00:00' } });
    const base = Date.UTC(2026, 8, 29, 9, 0, 0);
    // Serial 9 was written with a later time than 10…40 (as after a clock step).
    for (let n = 1; n <= 40; n++) device.addEvents({ major: 5, minor: 75, time: new Date(base + (n === 9 ? 100_000 : n * 1_000)) });

    const first = await acsSearch(device, { major: 0, minor: 0, beginSerialNo: 1, endSerialNo: 3_000_000_000, maxResults: 100 });
    expect(first.responseStatusStrg).toBe('MORE');
    expect(first.totalMatches).toBe(40);
    expect(first.InfoList!.map((e) => e.serialNo)).toEqual([...Array.from({ length: 8 }, (_, i) => i + 1), ...Array.from({ length: 22 }, (_, i) => i + 10)]);
    // The terminal's own form: local time with its offset.
    expect(first.InfoList![0]!.time).toBe('2026-09-29T12:00:01+03:00');

    const second = await acsSearch(device, { major: 0, minor: 0, beginSerialNo: 1, endSerialNo: 3_000_000_000, searchResultPosition: 30 });
    expect(second.responseStatusStrg).toBe('OK');
    expect(second.InfoList!.map((e) => e.serialNo)).toEqual([32, 33, 34, 35, 36, 37, 38, 39, 40, 9]);
  });

  test('beginSerialNo alone and a missing major are refused as on the terminal', async () => {
    const device = start();
    device.addEvents({ major: 5, minor: 75 });
    const lone = await expectIsapiError(() => acsSearch(device, { major: 0, minor: 0, beginSerialNo: 1 }));
    expect(lone.subStatusCode).toBe('badJsonContent');
    const noMajor = await expectIsapiError(() => acsSearch(device, {}));
    expect(noMajor.subStatusCode).toBe('MessageParametersLack');
  });

  test('NO MATCH past the end; removed numbers stay used; a reset numbers from 1 again', async () => {
    const device = start();
    expect(device.addEvents({ major: 5, minor: 75 }, { major: 5, minor: 75 }, { major: 5, minor: 75 })).toEqual([1, 2, 3]);
    const past = await acsSearch(device, { major: 0, minor: 0, beginSerialNo: 4, endSerialNo: 3_000_000_000 });
    expect(past).toMatchObject({ totalMatches: 0, responseStatusStrg: 'NO MATCH' });
    expect(past.InfoList).toBeUndefined();

    device.removeEvents([1]);
    expect(device.addEvents({ major: 5, minor: 75 })).toEqual([4]);
    expect(device.events.map((e) => e.serialNo)).toEqual([2, 3, 4]);

    device.clearEventLog();
    expect(device.addEvents({ major: 5, minor: 75 })).toEqual([1]);
  });

  test('timeReverseOrder — newest first; startTime filters by time', async () => {
    const device = start();
    const base = Date.UTC(2026, 8, 29, 9, 0, 0);
    device.addEvents(
      { major: 5, minor: 75, time: new Date(base) },
      { major: 5, minor: 75, time: new Date(base + 60_000) },
      { major: 5, minor: 75, time: new Date(base + 120_000) },
    );
    const newest = await acsSearch(device, { major: 0, minor: 0, timeReverseOrder: true });
    expect(newest.InfoList!.map((e) => e.serialNo)).toEqual([3, 2, 1]);
    const since = await acsSearch(device, { major: 0, minor: 0, startTime: '2026-09-29T09:01:00Z', endTime: '2037-12-31T23:59:59Z' });
    expect(since.InfoList!.map((e) => e.serialNo)).toEqual([2, 3]);
  });
});

describe('event stream (step 101)', () => {
  const SUBSCRIBE = '/ISAPI/Event/notification/subscribeEvent';
  const body = (heartbeat: number) =>
    `<SubscribeEvent version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><heartbeat>${heartbeat}</heartbeat><channelMode>all</channelMode><eventMode>all</eventMode></SubscribeEvent>`;

  /** The parts of a stream as they arrive, decoded; `next()` waits for the next one. */
  async function openStream(device: FakeIsapiDevice, abort: AbortController) {
    const stream = await client(device).openStream({
      method: 'POST',
      path: SUBSCRIBE,
      body: body(10),
      contentType: 'application/xml',
      signal: abort.signal,
    });
    const parts = readMultipart(stream.chunks(), { boundary: stream.boundary });
    return {
      boundary: stream.boundary,
      next: async () => {
        const { value, done } = await parts.next();
        if (done) return null;
        return { name: value.name, text: new TextDecoder().decode(value.body!) };
      },
    };
  }

  test('subscribeEvent: a multipart stream — the subscription answer, then an event per addEvents, then heartbeats', async () => {
    const device = start({ streamHeartbeatMs: 50 });
    const abort = new AbortController();
    const stream = await openStream(device, abort);
    expect(stream.boundary).toBe('MIME_boundary');
    expect(device.subscriptions).toBe(1);

    expect((await stream.next())!.text).toContain('<SubscribeEventResponse>');
    device.addEvents({ major: 5, minor: 0x4b });
    const event = await stream.next();
    expect(event!.name).toBe('AccessControllerEvent');
    expect(JSON.parse(event!.text)).toMatchObject({
      eventType: 'AccessControllerEvent',
      AccessControllerEvent: { majorEventType: 5, subEventType: 0x4b, serialNo: 1, currentEvent: true },
    });
    expect(JSON.parse((await stream.next())!.text)).toMatchObject({ eventType: 'heartBeat' });

    abort.abort();
    await Bun.sleep(20);
    expect(device.subscriptions).toBe(0);
  });

  test('the terminal closes the stream: the client sees its end', async () => {
    const device = start({ streamHeartbeatMs: 60_000 });
    const stream = await openStream(device, new AbortController());
    await stream.next();
    device.closeStreams();
    expect(await stream.next()).toBeNull();
    expect(device.subscriptions).toBe(0);
  });

  test('a subscription without channelMode — 400 MessageParametersLack, as on the terminal', async () => {
    const device = start();
    const error = await expectIsapiError(() =>
      client(device).openStream({
        method: 'POST',
        path: SUBSCRIBE,
        body: '<SubscribeEvent><heartbeat>10</heartbeat><eventMode>all</eventMode></SubscribeEvent>',
        contentType: 'application/xml',
      }),
    );
    expect(error).toMatchObject({ kind: 'status', httpStatus: 400, subStatusCode: 'MessageParametersLack' });
    expect(device.subscriptions).toBe(0);
  });
});

describe('IsapiClient.openStream', () => {
  test('the timeout bounds only the opening: the stream outlives it', async () => {
    const device = start({ streamHeartbeatMs: 40 });
    const abort = new AbortController();
    const short = client(device, device.credentials, { timeoutsMs: { ...DEFAULT_ISAPI_TRANSPORT_SETTINGS.timeoutsMs, request: 100 } });
    const stream = await short.openStream({
      method: 'POST',
      path: '/ISAPI/Event/notification/subscribeEvent',
      body: '<SubscribeEvent><heartbeat>10</heartbeat><channelMode>all</channelMode><eventMode>all</eventMode></SubscribeEvent>',
      contentType: 'application/xml',
      signal: abort.signal,
    });
    const started = performance.now();
    let parts = 0;
    for await (const _ of readMultipart(stream.chunks(), { boundary: stream.boundary })) {
      parts += 1;
      if (performance.now() - started > 300) break;
    }
    expect(parts).toBeGreaterThan(3);
    abort.abort();
  });

  test('cut by the signal: aborted, not a network failure', async () => {
    const device = start({ streamHeartbeatMs: 60_000 });
    const abort = new AbortController();
    const stream = await client(device).openStream({
      method: 'POST',
      path: '/ISAPI/Event/notification/subscribeEvent',
      body: '<SubscribeEvent><heartbeat>10</heartbeat><channelMode>all</channelMode><eventMode>all</eventMode></SubscribeEvent>',
      contentType: 'application/xml',
      signal: abort.signal,
    });
    const chunks = stream.chunks();
    await chunks.next();
    setTimeout(() => abort.abort(), 20);
    const error = await expectIsapiError(() => chunks.next());
    expect(error.kind).toBe('aborted');
  });

  test('an answer that is not a stream — badResponse', async () => {
    const device = start();
    const error = await expectIsapiError(() => client(device).openStream({ method: 'GET', path: DEVICE_INFO }));
    expect(error.kind).toBe('badResponse');
  });
});
