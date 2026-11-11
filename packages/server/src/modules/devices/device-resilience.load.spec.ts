import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { normalizePersonaName, type DeviceAdoptionInspection, type DeviceItem, type DeviceStatus } from '@reflex/shared';
import { PrismaClient } from '../../../generated/prisma/client';
import { TEST_CATALOG_MODEL } from '../../testing/catalog-model';
import { createE2eDatabase, type E2eDatabase } from '../../testing/e2e-database';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../testing/fake-isapi-device';
import { ServerProcess } from '../../testing/server-process';
import { TEST_HWID_FILE, TEST_PIN_MASTER_KEY } from '../../testing/test-app-config';
import { testImage } from '../../testing/decodable-images';
import { signLicense } from '../license/license.format';
import { photoRelativePath } from '../personas/photo/photo-storage';
import { PinCipher } from '../personas/pin/pin-cipher';
import { DEFAULT_DEVICE_SHUTDOWN_DEADLINE_MS } from './runtime/device-runtime.constants';
import { grantDeviceAccess } from '../../testing/access-grants';

/** Отпечаток из testing/test-hwid.json — его читает HwidService сервера в режиме test. */
const DEV_HWID = { cpuSerial: '10000000abcd1234', mac: 'dc:a6:32:11:22:33', sdCid: '035344534c33324780a1b2c3d400e1f2' };
const HWID_FILE = TEST_HWID_FILE;

/** systemd `TimeoutStopSec=30` (stage2 plan, «Эксплуатация») — бюджет остановки целиком. */
const STOP_BUDGET_MS = 30_000;
const PERSONS = 240;
/**
 * Медленный терминал: заливка идёт десятки секунд, и сервер успевают убить
 * посреди неё. Порядок — у SLOW_TERMINAL_MS шага 119, но короче: там считается
 * скорость, здесь важно только «посреди».
 */
const SLOW_WRITES: ReadonlyArray<readonly [string, number]> = [
  ['/ISAPI/AccessControl/UserInfo/SetUp', 60],
  ['/ISAPI/AccessControl/CardInfo/SetUp', 30],
  ['/ISAPI/Intelligent/FDLib/FDSetUp', 60],
];
/** Проходы на терминале приёма: 40 в секунду, пока идёт сценарий. */
const EVENTS_PER_TICK = 2;
const EVENT_TICK_MS = 50;

type Expected = { terminalNo: string; card: string; pin: string | null; face: boolean };

/**
 * Шаг 126: устойчивость к остановке и падению (stage2 plan, «Принципы», п. 2:
 * «корректность не зависит от аккуратной остановки»; «Эксплуатация»,
 * «Остановка»). Настоящий сервер подпроцессом (`main.ts`, фоновая работа с
 * устройствами включена) и два фейковых терминала в процессе теста: на одном
 * непрерывно идут проходы, на другой заливаются сотрудники.
 *
 * 1. SIGKILL посреди приёма и заливки.
 * 2. Перезапуск, работа продолжается; SIGTERM посреди неё — процесс выходит в
 *    пределах бюджета.
 * 3. Перезапуск: каждое событие терминала в журнале `events` ровно один раз,
 *    на терминале ровно те сотрудники, карты, пины и лица, что в БД.
 *
 * `.load.spec.ts`: идёт отдельным этапом и в одиночку — сервер подпроцессом с
 * медленными терминалами в параллельном прогоне делил бы машину с тремя
 * потоками тестов, а время остановки здесь проверяется.
 */
describe('Устойчивость к остановке и падению (сервер подпроцессом)', () => {
  let database: E2eDatabase;
  let prisma: PrismaClient;
  let workDir: string;
  let events: FakeIsapiDevice;
  let terminal: FakeIsapiDevice;
  let env: Record<string, string>;
  let server: ServerProcess | null = null;
  let session: { cookie: string; csrfToken: string };
  let eventsDeviceId: string;
  let syncDeviceId: string;
  let generator: ReturnType<typeof setInterval> | null = null;
  const expected: Expected[] = [];

  beforeAll(async () => {
    database = await createE2eDatabase('resilience', { durable: true });
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.databaseUrl }) });
    workDir = await mkdtemp(join(tmpdir(), 'reflex-resilience-'));

    events = startFakeIsapiDevice({ identity: { serialNumber: 'DS-RESILIENCE-EVENTS' } });
    terminal = startFakeIsapiDevice({ identity: { serialNumber: 'DS-RESILIENCE-SYNC' } });
    for (const [path, ms] of SLOW_WRITES) terminal.inject({ kind: 'delay', ms }, { method: 'PUT', path });

    const vendor = generateKeyPairSync('ed25519');
    env = {
      NODE_ENV: 'test',
      DATABASE_URL: database.databaseUrl,
      LICENSE_PUBLIC_KEY: (vendor.publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64'),
      DEV_HWID_FILE: HWID_FILE,
      PIN_MASTER_KEY: TEST_PIN_MASTER_KEY,
      PHOTO_STORAGE_DIR: join(workDir, 'photos'),
      PASSAGE_PHOTOS_DIR: join(workDir, 'passage-photos'),
      DEVICE_WORKERS_ENABLED: 'true',
      // Не зависеть от systemd машины, где идут тесты (как test-app-config).
      DEVICE_CLOCK_TRUST: 'trusted',
      ALLOWED_ORIGINS: 'http://localhost:5173',
    };

    server = await ServerProcess.start(env);
    const licenseKey = signLicense(
      { v: 1, id: 'LIC-TEST-RESILIENCE-0001', hwid: DEV_HWID, issued: new Date().toISOString() },
      vendor.privateKey,
    );
    const activation = await fetch(`${server.baseUrl}/activation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ licenseKey, login: 'admin-resilience', password: 'Passw0rd!', passwordConfirm: 'Passw0rd!' }),
    });
    expect(activation.status).toBeLessThan(300);
    await signIn();

    eventsDeviceId = await addDevice('Проходная событий', events);
    syncDeviceId = await addDevice('Проходная заливки', terminal);
    await seedPersonas(syncDeviceId);

    await waitFor('устройства на связи', 60_000, async () => (await online(eventsDeviceId)) && (await online(syncDeviceId)));
    // Принятие — тем же путём, что оператор (шаг 116): журнал читается с этого
    // места, а audit.committed принятия запускает полную заливку.
    for (const id of [eventsDeviceId, syncDeviceId]) {
      const inspection = await call<DeviceAdoptionInspection>('POST', `/devices/${id}/adoption/inspect`, {});
      // «Очистить терминал» — то же, что делало принятие шага 116; числа — что показала проверка (шаг 225).
      const { persons, own, ownElsewhere, strangers, serialNumber } = inspection;
      await call('POST', `/devices/${id}/adoption`, { mode: 'clear', expected: { persons, own, ownElsewhere, strangers }, serialNumber });
    }
    await waitFor('курсор событий', 30_000, async () => (await prisma.deviceEventCursor.count({ where: { deviceId: eventsDeviceId } })) === 1);

    generator = setInterval(() => {
      const passages = Array.from({ length: EVENTS_PER_TICK }, (_, i) => ({ major: 5, minor: 0x4b, employeeNoString: String(900_000 + i) }));
      events.addEvents(...passages);
    }, EVENT_TICK_MS);
  }, 180_000);

  afterAll(async () => {
    if (generator) clearInterval(generator);
    await server?.kill();
    await events?.stop();
    await terminal?.stop();
    await prisma?.$disconnect();
    await database?.drop();
    if (workDir) await rm(workDir, { recursive: true, force: true });
  });

  it('SIGKILL посреди приёма событий и заливки', async () => {
    await waitFor('заливка и приём в разгаре', 120_000, async () => terminal.accessRights.users.length >= PERSONS / 4 && (await ingested()) >= 100);

    const exitCode = await server!.kill();
    server = null;
    const onTerminal = terminal.accessRights.users.length;
    console.log(`SIGKILL: на терминале ${onTerminal} из ${PERSONS}, принято событий ${await ingested()} из ${events.events.length}`);
    expect(exitCode).not.toBe(0);
    // Убит действительно посреди: заливка не закончена.
    expect(onTerminal).toBeLessThan(PERSONS);
  }, 180_000);

  it('после перезапуска работа продолжается; SIGTERM посреди неё — остановка в бюджете', async () => {
    server = await ServerProcess.start(env);
    await signIn();
    const before = terminal.accessRights.users.length;
    const ingestedBefore = await ingested();
    await waitFor('заливка и приём продолжились', 120_000, async () =>
      terminal.accessRights.users.length >= before + PERSONS / 8 && (await ingested()) > ingestedBefore + 50,
    );
    const onTerminal = terminal.accessRights.users.length;

    const stopMs = await server.terminate();
    const said = server.outputSinceStop;
    server = null;
    console.log(`SIGTERM: остановка за ${Math.round(stopMs)} мс; на терминале ${onTerminal} из ${PERSONS}`);
    expect(onTerminal).toBeLessThan(PERSONS);
    expect(stopMs).toBeLessThan(STOP_BUDGET_MS);
    // Работа с устройствами уложилась в свой дедлайн, а не была брошена.
    expect(said).not.toContain('did not stop within');
    expect(stopMs).toBeLessThan(DEFAULT_DEVICE_SHUTDOWN_DEADLINE_MS + 5_000);
    // Остановка была аккуратной, а не смертью процесса: раунд, прерванный ею,
    // записал применённое («сбросить пачки применённого», plan «Эксплуатация»).
    // Всё, что терминал принял, БД знает — кроме, может быть, одного запроса,
    // оборванного в полёте (его исход неизвестен, следующий раунд повторит).
    const recorded = await prisma.devicePersona.count({ where: { deviceId: syncDeviceId, appliedUserHash: { not: null } } });
    console.log(`SIGTERM: записано применённых ${recorded}, на терминале ${terminal.accessRights.users.length}`);
    expect(recorded).toBeGreaterThanOrEqual(terminal.accessRights.users.length - 1);
  }, 240_000);

  it('после старта — ни потерь, ни дублей: события ровно один раз, терминал совпадает с БД', async () => {
    if (generator) clearInterval(generator);
    generator = null;
    const produced = events.events.map((event) => event.serialNo);

    server = await ServerProcess.start(env);
    await waitFor('все события приняты', 120_000, async () => (await ingested()) >= produced.length);
    await waitFor('терминал сошёлся с БД', 240_000, async () => converged());

    // События: каждое — ровно один раз (уникальный ключ держит дубли, здесь ловятся потери и лишние).
    const rows = await prisma.event.findMany({ where: { deviceId: eventsDeviceId, type: null }, select: { serialNo: true } });
    expect(rows.map((row) => Number(row.serialNo)).sort((a, b) => a - b)).toEqual([...produced].sort((a, b) => a - b));

    // Терминал: ровно наши сотрудники, с их картой, пином и лицом.
    expect(terminal.accessRights.users.map((user) => user.employeeNo).sort()).toEqual(expected.map((e) => e.terminalNo).sort());
    for (const person of expected) {
      expect(terminal.accessRights.cardsOf(person.terminalNo)).toEqual([person.card]);
      expect(terminal.accessRights.user(person.terminalNo)?.password).toBe(person.pin ?? '');
      expect(terminal.accessRights.faceOf(person.terminalNo) !== undefined).toBe(person.face);
    }
    // Применённое в БД — ровно по одной строке на сотрудника.
    expect(await prisma.devicePersona.count({ where: { deviceId: syncDeviceId } })).toBe(PERSONS);
  }, 420_000);

  // ---------------------------------------------------------------- helpers

  async function signIn(): Promise<void> {
    const res = await fetch(`${server!.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: 'admin-resilience', password: 'Passw0rd!' }),
    });
    expect(res.status).toBe(200);
    const cookie = res.headers.getSetCookie().find((value) => value.startsWith('Authorization='))!.split(';')[0]!;
    session = { cookie, csrfToken: ((await res.json()) as { csrfToken: string }).csrfToken };
  }

  async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${server!.baseUrl}${path}`, {
      method,
      headers: {
        cookie: session.cookie,
        'content-type': 'application/json',
        origin: 'http://localhost:5173',
        'x-csrf-token': session.csrfToken,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async function addDevice(name: string, fake: FakeIsapiDevice): Promise<string> {
    // Модель обязательна с шага 230 (ADR-0046): сервер-подпроцесс — не e2e-клиент, который подставляет её сам.
    const device = await call<DeviceItem>('POST', '/devices', { name, catalogModel: TEST_CATALOG_MODEL });
    await call('PUT', `/devices/${device.id}/connection`, {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    });
    return device.id;
  }

  async function online(deviceId: string): Promise<boolean> {
    return (await call<DeviceStatus>('GET', `/devices/${deviceId}/status`)).state === 'online';
  }

  function ingested(): Promise<number> {
    return prisma.event.count({ where: { deviceId: eventsDeviceId, type: null } });
  }

  /** The terminal holds exactly the people of the database, each with their card, pin and face. */
  function converged(): boolean {
    const rights = terminal.accessRights;
    if (rights.users.length !== expected.length) return false;
    return expected.every(
      (person) =>
        rights.cardsOf(person.terminalNo).length === 1 &&
        (rights.user(person.terminalNo)?.password ?? null) === (person.pin ?? '') &&
        (rights.faceOf(person.terminalNo) !== undefined) === person.face,
    );
  }

  /**
   * Сотрудники прямо в БД, как у шага 119: карта у каждого, пин у каждого
   * второго, лицо у каждого третьего — маленький настоящий JPEG: сервер
   * делает из него лицо для терминала (шаг 114).
   */
  async function seedPersonas(deviceId: string): Promise<void> {
    const schedule = await prisma.schedule.create({
      data: { name: 'Смена', intervals: { create: [{ weekday: 1, startMinute: 480, endMinute: 1200, slot: 1 }] } },
    });
    const group = await prisma.accessGroup.create({ data: { name: 'Заливка', slot: 100 } });
    await grantDeviceAccess(prisma, { accessGroupId: group.id, deviceId, scheduleId: schedule.id });
    const department = await prisma.department.create({ data: { name: 'Цех', parentId: null, depth: 0 } });
    const cipher = new PinCipher(TEST_PIN_MASTER_KEY);

    const rows = Array.from({ length: PERSONS }, (_, n) => {
      const name = { lastName: `Фамилияустойчивости${n}`, firstName: 'Иван', middleName: 'Иванович' };
      return { id: randomUUID(), ...name, searchName: normalizePersonaName(name), departmentId: department.id, accessGroupId: group.id, n };
    });
    await prisma.persona.createMany({ data: rows.map(({ n: _, ...row }) => row) });
    await prisma.personaCard.createMany({ data: rows.map((row) => ({ personaId: row.id, slot: 1, number: String(8_000_000_000 + row.n) })) });

    const pins = rows.filter((row) => row.n % 2 === 0).map((row) => {
      const sealed = cipher.encrypt(row.id, String(20_000_000 + row.n));
      return {
        personaId: row.id,
        cipherNonce: new Uint8Array(sealed.nonce),
        cipherText: new Uint8Array(sealed.ciphertext),
        cipherTag: new Uint8Array(sealed.tag),
        keyId: sealed.keyId,
        lookupHmac: cipher.lookup(String(20_000_000 + row.n)),
      };
    });
    await prisma.personaPin.createMany({ data: pins });

    const photos = await Promise.all(
      rows
        .filter((row) => row.n % 3 === 0)
        .map(async (row) => {
          // Настоящий JPEG: сервер обрабатывает лицо Bun.Image. `seed` — свои пиксели у каждого:
          // одно лицо — один человек, и после обработки лица тоже должны различаться.
          const jpeg = await testImage(160, 200, 'jpeg', { seed: row.n });
          const sha256 = createHash('sha256').update(jpeg).digest('hex');
          const path = join(env.PHOTO_STORAGE_DIR!, photoRelativePath(sha256, { mime: 'image/jpeg' }));
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, jpeg);
          return { personaId: row.id, sha256, mimeType: 'image/jpeg', sizeBytes: jpeg.byteLength, width: 160, height: 200, hasPreview: false };
        }),
    );
    await prisma.personaPhoto.createMany({ data: photos });

    const terminalNos = new Map(
      (await prisma.persona.findMany({ where: { id: { in: rows.map((row) => row.id) } }, select: { id: true, terminalNo: true } })).map(
        (row) => [row.id, String(row.terminalNo)],
      ),
    );
    for (const row of rows) {
      expected.push({
        terminalNo: terminalNos.get(row.id)!,
        card: String(8_000_000_000 + row.n),
        pin: row.n % 2 === 0 ? String(20_000_000 + row.n) : null,
        face: row.n % 3 === 0,
      });
    }
  }
});

async function waitFor(what: string, timeoutMs: number, condition: () => Promise<boolean> | boolean): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Не дождались: ${what}`);
    await Bun.sleep(100);
  }
}
