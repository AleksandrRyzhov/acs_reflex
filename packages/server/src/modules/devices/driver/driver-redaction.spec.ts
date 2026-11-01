import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { Logger } from '@nestjs/common';
import { AppException } from '@reflex/shared';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { toDeviceException } from '../connection/device-errors';
import { DeviceExchangeLog } from '../diagnostics/device-exchange-log';
import { DEFAULT_ISAPI_TRANSPORT_SETTINGS, IsapiClient, type IsapiEndpoint, type IsapiTransportSettings } from '../isapi/isapi-client';
import { IsapiError } from '../isapi/isapi-errors';
import { buildCardInfo } from '../payload/card-face';
import type { TerminalPayloadProfile } from '../payload/payload-profile';
import { buildTerminalUser } from '../payload/user-info';
import { buildPlanTemplate, buildWeekPlan } from '../payload/week-plan';
import type { AccessDeviceDriver } from './access-device-driver';
import type { DriverLimits } from './driver-limits';
import { IsapiDriver } from './isapi-driver';

/**
 * Redaction across every error of the driver (step 125; plan, «Безопасность»:
 * «Ошибки драйвера никогда не содержат тел запросов и Authorization — отдельный
 * тест по всем ошибкам драйвера»).
 *
 * Every method of AccessDeviceDriver is run against a terminal that answers
 * every way it can fail and puts the whole request — method, URL with its
 * query, body — into every field of its answer: a ResponseStatus refusal in
 * JSON and XML, an HTTP error, broken and foreign bodies, an oversized body, a
 * body cut midway, no answer in time; and against a terminal refusing the
 * password. What may carry the request on is checked whole: the error (message,
 * stack, fields), the `device.*` exception the operator would see, the device's
 * diagnostics ring and the transport's debug lines.
 */

// Never real — and never printed: assertions only say they are absent.
const PIN = '73519246';
const LAST_NAME = 'Секретов';
const CARD_NO = '0090817263';
const EMPLOYEE_NO = '417';
const SEARCH_ID = 'search-Zq81';
const FACE_MARK = 'FACEMARKq7';
const DEVICE_PASSWORD = 'device-pass-Ww31';
const WRONG_PASSWORD = 'wrong-pass-Kk72';
const ECHO_MARK = 'ECHO-Rr5';

const FORBIDDEN = [
  PIN,
  LAST_NAME,
  CARD_NO,
  SEARCH_ID,
  FACE_MARK,
  DEVICE_PASSWORD,
  WRONG_PASSWORD,
  'Digest',
  'nonce=',
  'response=',
  'format=json',
  // The echoing terminal frames every piece of the request with it.
  ECHO_MARK,
  'Content-Disposition',
];

const LIMITS: DriverLimits = {
  templateNoFirst: 3,
  templateNoLast: 128,
  employeeNoMaxLength: 32,
  userSearchPageSize: 30,
  userDeleteBatchSize: 30,
};

const PROFILE: TerminalPayloadProfile = { employeeNoMaxLength: 32, nameMaxBytes: 128, validMin: '2000-01-01', validMax: '2037-12-31' };

const FACE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode(FACE_MARK), 0xff, 0xd9]);

/** Every method, so that a new one cannot be left out: the record must name them all. */
const CALLS = {
  writeWeekPlan: (driver) => driver.writeWeekPlan(3, buildWeekPlan([{ weekday: 1, startMinute: 0, endMinute: 60 }])),
  writePlanTemplate: (driver) => driver.writePlanTemplate(3, buildPlanTemplate(3)),
  disableTemplate: (driver) => driver.disableTemplate(3),
  setUpUser: (driver) =>
    driver.setUpUser(
      buildTerminalUser(
        {
          terminalNo: Number(EMPLOYEE_NO),
          lastName: LAST_NAME,
          firstName: 'Иван',
          middleName: null,
          validFrom: '2026-01-01',
          validUntil: null,
          templateNo: 3,
          hasPin: true,
        },
        PROFILE,
      ),
      PIN,
    ),
  deleteUsers: (driver) => driver.deleteUsers([EMPLOYEE_NO]),
  deleteCards: (driver) => driver.deleteCards(EMPLOYEE_NO),
  setUpCard: (driver) => driver.setUpCard(buildCardInfo(EMPLOYEE_NO, CARD_NO)),
  setUpFace: (driver) => driver.setUpFace(EMPLOYEE_NO, FACE),
  deleteFace: (driver) => driver.deleteFace(EMPLOYEE_NO),
  listUsers: (driver) => driver.listUsers(SEARCH_ID, 0),
  deleteAllUsers: (driver) => driver.deleteAllUsers(),
  clearAll: (driver) => driver.clearAll(),
  clearPlans: (driver) => driver.clearPlans(),
  // Шаг 176: sessionId — в запросе адреса, в ошибку он не попадает (путь без запроса).
  openTalk: (driver) => driver.openTalk(),
  closeTalk: (driver) => driver.closeTalk(SEARCH_ID.replace(/W/g, '')),
} satisfies Record<keyof AccessDeviceDriver, (driver: AccessDeviceDriver) => Promise<unknown>>;

type Mode = 'jsonStatus' | 'xmlStatus' | 'httpError' | 'foreignBody' | 'brokenJson' | 'tooLarge' | 'cutBody' | 'noAnswer';
const MODES: Mode[] = ['jsonStatus', 'xmlStatus', 'httpError', 'foreignBody', 'brokenJson', 'tooLarge', 'cutBody', 'noAnswer'];

const xmlEscape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The whole request, as a terminal that echoes would put it back. */
async function echoOf(request: Request): Promise<string> {
  const body = new TextDecoder().decode(new Uint8Array(await request.arrayBuffer()));
  const pieces = [request.method, request.url, request.headers.get('authorization') ?? '', body];
  return pieces.map((piece) => `${ECHO_MARK} ${piece} ${ECHO_MARK}`).join(' ');
}

/**
 * A terminal that asks no password (the client then sends its requests
 * unsigned — nothing to echo but the request itself) and fails the way the
 * current mode says.
 */
function answer(mode: Mode, echo: string): Response | Promise<Response> {
  switch (mode) {
    case 'jsonStatus':
      return Response.json(
        { statusCode: 6, statusString: echo, subStatusCode: echo, errorCode: 1610612759, errorMsg: echo, requestURL: echo },
        { status: 400 },
      );
    case 'xmlStatus': {
      const text = xmlEscape(echo);
      return new Response(
        `<?xml version="1.0" encoding="UTF-8"?><ResponseStatus version="1.0"><requestURL>${text}</requestURL><statusCode>4</statusCode><statusString>${text}</statusString><subStatusCode>${text}</subStatusCode><errorMsg>${text}</errorMsg></ResponseStatus>`,
        { status: 200, headers: { 'content-type': 'application/xml' } },
      );
    }
    case 'httpError':
      return new Response(echo, { status: 500, headers: { 'content-type': 'text/plain' } });
    case 'foreignBody':
      return new Response(`not a terminal answer: ${echo}`, { status: 200 });
    case 'brokenJson':
      return new Response(`{"echo": ${JSON.stringify(echo)}`, { status: 200, headers: { 'content-type': 'application/json' } });
    case 'tooLarge':
      return new Response(`{"echo": ${JSON.stringify(echo.repeat(200))}}`, { status: 200, headers: { 'content-type': 'application/json' } });
    case 'cutBody': {
      const bytes = new TextEncoder().encode(`{"echo": ${JSON.stringify(echo)}`);
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.error(new Error('cut midway'));
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    case 'noAnswer':
      return new Promise((resolve) => setTimeout(() => resolve(new Response(echo)), 1_000));
  }
}

const SETTINGS: IsapiTransportSettings = {
  ...DEFAULT_ISAPI_TRANSPORT_SETTINGS,
  timeoutsMs: { probe: 200, request: 200, upload: 200, captureFace: 200, captureCard: 200 },
  maxResponseBytes: 16 * 1024,
  // The debug line is checked too: it must stay method, path and status.
  debug: true,
};

const LABEL = { id: 'device-1', name: 'Проходная', address: '127.0.0.1' };

let mode: Mode = 'jsonStatus';
let echoServer: ReturnType<typeof Bun.serve>;
let fake: FakeIsapiDevice;
const logLines: string[] = [];

beforeAll(() => {
  echoServer = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    fetch: async (request) => answer(mode, await echoOf(request)),
  });
  fake = startFakeIsapiDevice({ credentials: { login: 'admin', password: DEVICE_PASSWORD } });
  spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
    logLines.push(String(message));
  });
});

afterEach(() => {
  mode = 'jsonStatus';
});

afterAll(async () => {
  await echoServer.stop(true);
  await fake.stop();
});

function driverAt(endpoint: IsapiEndpoint, password: string, exchanges: DeviceExchangeLog): IsapiDriver {
  const client = new IsapiClient(endpoint, { login: 'admin', password }, {
    label: LABEL.id,
    settings: SETTINGS,
    onExchange: exchanges.observerOf(LABEL.id),
  });
  return new IsapiDriver(client, LIMITS, { deletePollMs: 5 });
}

/** Everything a failure leaves behind that a person or a log could read. */
function dump(error: unknown): string {
  const parts: string[] = [];
  if (error instanceof Error) parts.push(error.message, error.stack ?? '', String(error));
  parts.push(JSON.stringify(error), JSON.stringify(Object.entries(error as object)));
  if (error instanceof IsapiError) {
    const shown = toDeviceException(error, LABEL);
    parts.push(shown.message, JSON.stringify(shown.toResponse('/api/devices/x')), JSON.stringify(shown.params));
  }
  if (error instanceof AppException) parts.push(JSON.stringify(error.toResponse()));
  return parts.join('\n');
}

function expectClean(text: string, where: string): void {
  // Where and which (its index in FORBIDDEN) — the secret itself is never printed.
  const leaked = FORBIDDEN.flatMap((secret, index) => (text.includes(secret) ? [index] : []));
  expect({ where, leaked }).toEqual({ where, leaked: [] });
}

describe('редакция всех ошибок драйвера (шаг 125)', () => {
  for (const [method, call] of Object.entries(CALLS)) {
    test(`${method}: ни тела, ни запроса, ни секретов — при любом отказе терминала`, async () => {
      const exchanges = new DeviceExchangeLog();
      const driver = driverAt({ scheme: 'http', host: '127.0.0.1', port: echoServer.port }, DEVICE_PASSWORD, exchanges);
      let failures = 0;
      for (const current of MODES) {
        mode = current;
        try {
          await call(driver);
        } catch (error) {
          failures += 1;
          expectClean(dump(error), `${method}/${current}`);
        }
      }
      // A refusal in ResponseStatus at least: the method did meet the echo.
      expect(failures).toBeGreaterThan(0);
      expectClean(JSON.stringify([exchanges.statsOf(LABEL.id), exchanges.errorsOf(LABEL.id)]), `${method}/diagnostics`);
      expect(exchanges.errorsOf(LABEL.id).length).toBeGreaterThan(0);
    });
  }

  test('неверный пароль: ни пароля, ни заголовка Authorization, ни nonce — во всех методах', async () => {
    const exchanges = new DeviceExchangeLog();
    for (const [method, call] of Object.entries(CALLS)) {
      // A client per method: after a refusal the client stops (authStopped) — that error is checked too.
      const driver = driverAt(fake.endpoint, WRONG_PASSWORD, exchanges);
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await call(driver);
          throw new Error(`${method} passed with a wrong password`);
        } catch (error) {
          expect(error).toBeInstanceOf(IsapiError);
          expectClean(dump(error), `${method}/wrongPassword/${attempt}`);
        }
      }
      fake.unlock();
    }
    expectClean(JSON.stringify(exchanges.errorsOf(LABEL.id)), 'wrongPassword/diagnostics');
  });

  test('строки отладки транспорта — только метод, путь и статус', () => {
    expect(logLines.length).toBeGreaterThan(0);
    expectClean(logLines.join('\n'), 'debug lines');
  });
});
