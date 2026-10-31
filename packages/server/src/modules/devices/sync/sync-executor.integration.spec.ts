import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaClient } from '../../../../generated/prisma/client';
import type { AppConfigService } from '../../../config/app-config.service';
import type { PrismaService } from '../../../database/prisma.service';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { AuditWriter } from '../../audit/audit.writer';
import { PersonaHistoryWriter } from '../../personas/history/persona-history.writer';
import { PersonaPhotosRepository } from '../../personas/photo/persona-photos.repository';
import { PhotoFiles } from '../../personas/photo/photo-files';
import { PersonasRepository } from '../../personas/personas.repository';
import { PersonaPinsRepository } from '../../personas/pin/persona-pins.repository';
import { PinCipher } from '../../personas/pin/pin-cipher';
import { TEST_PIN_MASTER_KEY } from '../../../testing/test-app-config';
import type { TransientEventsPublisher } from '../../sse/transient-events.publisher';
import type { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository, type RuntimeDevice } from '../devices.repository';
import type { DriverCallOptions } from '../driver/access-device-driver';
import type { DriverLimits } from '../driver/driver-limits';
import { faceDigest, InMemoryDriver } from '../driver/in-memory-driver';
import { PhotoVerdicts } from '../faces/photo-verdicts';
import { TerminalFaceUnavailable, type TerminalFaces } from '../faces/terminal-faces';
import { IsapiError, type IsapiErrorClass } from '../isapi/isapi-errors';
import type { TerminalCardInfo } from '../payload/card-face';
import type { TerminalUser } from '../payload/user-info';
import type { TerminalWeekPlan } from '../payload/week-plan';
import { DeviceLanes } from '../runtime/device-lanes';
import { DeviceSemaphores } from '../runtime/semaphore';
import type { TerminalPhoto } from '../../personas/personas.repository';
import { FACE_PROFILE_VERSION } from '../payload/payload-versions';
import { DeviceSyncRepository, type AppliedChange } from './device-sync.repository';
import { DeviceTemplateAllocator } from './device-template-allocator';
import { DeviceSyncExecutor } from './sync-executor';
import { DEFAULT_SYNC_EXECUTOR_SETTINGS, type SyncExecutorSettings } from './sync-failures';
import { SyncRoundPreparer } from './sync-round-preparer';
import type { SyncOutcome, SyncRequest } from './sync-runner';
import { TerminalPins } from './terminal-pins';
import { grantDeviceAccess } from '../../../testing/access-grants';

/**
 * Step 112: the sync executor on a real database and a terminal in memory —
 * phases, the applied state, error classes and their pauses. The same over
 * HTTP, with the trigger and the fake terminal, is sync-executor.e2e.spec.ts.
 */

const LIMITS: DriverLimits = { templateNoFirst: 3, templateNoLast: 128, employeeNoMaxLength: 32, userSearchPageSize: 30, userDeleteBatchSize: 30 };
const ALL: SyncRequest = { reason: 'signal', scope: { kind: 'all' }, hot: [] };
/** Photos here are rows only, with no files: releasing one finds nothing to remove. */
const NO_PHOTO_FILES = join(tmpdir(), 'reflex-sync-executor-no-photos');

function isapiError(errorClass: IsapiErrorClass, subStatusCode = 'badJsonContent'): IsapiError {
  return new IsapiError({ kind: 'status', errorClass, method: 'PUT', path: '/ISAPI/AccessControl/UserInfo/SetUp', httpStatus: 400, subStatusCode });
}

/** The in-memory terminal with refusals on demand. */
class FaultyDriver extends InMemoryDriver {
  /** employeeNo → the refusal of its SetUp. */
  readonly refuseUser = new Map<string, IsapiError>();
  /** A refusal of every addition — a full terminal. */
  refuseAdditions: IsapiError | null = null;
  refuseWeekPlan = new Map<number, IsapiError>();
  refuseDelete: IsapiError | null = null;
  setUpCalls = 0;
  /**
   * employeeNo → the pin of its last SetUp (step 115). Test values only: the
   * in-memory terminal itself keeps whether there is a pin, not the pin.
   */
  readonly sentPins = new Map<string, string | null>();

  override async setUpUser(user: TerminalUser, pin: string | null, options?: DriverCallOptions): Promise<void> {
    this.setUpCalls += 1;
    this.sentPins.set(user.userInfo.employeeNo, pin);
    const refusal = this.refuseUser.get(user.userInfo.employeeNo);
    if (refusal) throw refusal;
    if (this.refuseAdditions && !this.users.has(user.userInfo.employeeNo)) throw this.refuseAdditions;
    return super.setUpUser(user, pin, options);
  }

  override async writeWeekPlan(planNo: number, plan: TerminalWeekPlan, options?: DriverCallOptions): Promise<void> {
    const refusal = this.refuseWeekPlan.get(planNo);
    if (refusal) throw refusal;
    return super.writeWeekPlan(planNo, plan, options);
  }

  /** Card number → the refusal of its SetUp. */
  readonly refuseCard = new Map<string, IsapiError>();

  override async setUpCard(card: TerminalCardInfo, options?: DriverCallOptions): Promise<void> {
    const refusal = this.refuseCard.get(card.CardInfo.cardNo);
    if (refusal) throw refusal;
    return super.setUpCard(card, options);
  }

  override async deleteUsers(employeeNos: readonly string[]): Promise<void> {
    if (this.refuseDelete) throw this.refuseDelete;
    return super.deleteUsers(employeeNos);
  }

  override async deleteAllUsers(options?: DriverCallOptions): Promise<void> {
    if (this.refuseDelete) throw this.refuseDelete;
    return super.deleteAllUsers(options);
  }

  /** employeeNo → the refusal of its face. */
  readonly refuseFace = new Map<string, IsapiError>();
  /** employeeNo of every `setUpFace`, refused ones included: `calls` records only what the terminal took. */
  readonly faceAttempts: string[] = [];

  override async setUpFace(employeeNo: string, jpeg: Uint8Array, options?: DriverCallOptions): Promise<void> {
    this.faceAttempts.push(employeeNo);
    const refusal = this.refuseFace.get(employeeNo);
    if (refusal) throw refusal;
    return super.setUpFace(employeeNo, jpeg, options);
  }
}

/** A «JPEG» per photo: the signature, then the photo's sha — one photo, one face. */
function jpegOfPhoto(sha256: string): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, 0xff, ...Buffer.from(sha256, 'hex')]);
}

/** TerminalFaces without files and vips: the face of a photo is `jpegOfPhoto`, or the refusal set for it. */
class StubFaces {
  readonly refuse = new Map<string, TerminalFaceUnavailable>();
  calls = 0;

  async jpegOf(photo: TerminalPhoto): Promise<Uint8Array> {
    this.calls += 1;
    const refusal = this.refuse.get(photo.sha256);
    if (refusal) throw refusal;
    return jpegOfPhoto(photo.sha256);
  }
}

describe('Исполнитель синхронизации', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let driver: FaultyDriver;
  let faces: StubFaces;
  let executor: DeviceSyncExecutor;
  /** (Re)builds the executor as a server started with this pin key would have it. */
  let startExecutor: (cipher: PinCipher) => void;
  /** The key of the server under test — `PIN_MASTER_KEY` of the test config. */
  const serverCipher = new PinCipher(TEST_PIN_MASTER_KEY);
  let lanes: DeviceLanes;
  let batches: number[];
  const settings: SyncExecutorSettings = { ...DEFAULT_SYNC_EXECUTOR_SETTINGS };
  const budget = { maxOperations: 1000, faceUploadCost: 3 };

  let departmentId: string;
  let scheduleId: string;
  let slot = 0;

  beforeAll(async () => {
    database = await createIsolatedPrisma('sync-executor');
    prisma = database.prisma;
    departmentId = (await prisma.department.create({ data: { name: 'Производство', parentId: null, depth: 0 } })).id;
    scheduleId = (
      await prisma.schedule.create({
        data: { name: 'Рабочие часы', intervals: { create: [{ weekday: 1, startMinute: 480, endMinute: 1080, slot: 1 }] } },
      })
    ).id;
  });

  afterAll(async () => {
    await lanes?.shutdown(1_000);
    await database.close();
  });

  beforeEach(async () => {
    await prisma.devicePersona.deleteMany();
    await prisma.deviceTemplate.deleteMany();
    await prisma.persona.deleteMany();
    await prisma.accessGroupZone.deleteMany();
    await prisma.accessGroup.deleteMany();
    await prisma.deviceCapabilities.deleteMany();
    await prisma.device.deleteMany();

    Object.assign(settings, DEFAULT_SYNC_EXECUTOR_SETTINGS);
    budget.maxOperations = 1000;
    await lanes?.shutdown(1_000);
    lanes = new DeviceLanes(15_000);
    driver = new FaultyDriver(LIMITS);
    faces = new StubFaces();
    batches = [];

    const devices = new DevicesRepository();
    const personas = new PersonasRepository();
    const sync = new DeviceSyncRepository(personas);
    const applyChanges = sync.applyChanges.bind(sync);
    sync.applyChanges = async (db, deviceId, changes: readonly AppliedChange[]) => {
      batches.push(changes.length);
      return applyChanges(db, deviceId, changes);
    };
    const allocator = new DeviceTemplateAllocator(devices, personas, sync);
    const db = prisma as unknown as PrismaService;
    startExecutor = (cipher) => {
      const pins = new TerminalPins(new PersonaPinsRepository(), cipher);
      const preparer = new SyncRoundPreparer(db, devices, allocator, sync, budget, pins);
      executor = new DeviceSyncExecutor(
        db,
        preparer,
        sync,
        personas,
        lanes,
        new DeviceSemaphores(),
        { onlineSince: () => 1 } as unknown as DeviceConnections,
        { publish: () => undefined } as unknown as TransientEventsPublisher,
        faces as unknown as TerminalFaces,
        pins,
        new PhotoVerdicts(
          db,
          new PersonaPhotosRepository(),
          new PhotoFiles(db, new PersonaPhotosRepository(), { photoStorageDir: NO_PHOTO_FILES } as AppConfigService),
          personas,
          new AuditWriter(),
          new PersonaHistoryWriter(),
          new DomainEventsService(),
          { poke: () => undefined },
        ),
        () => driver,
        settings,
      );
    };
    startExecutor(serverCipher);
  });

  /**
   * @param faceLibrary `false` — the terminal reported no face library (`max_faces` NULL).
   * @param name unique (`devices_name_key`): a test with two devices names the second.
   */
  async function createDevice(faceLibrary = true, name = 'Проходная'): Promise<RuntimeDevice> {
    const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name } });
    await prisma.deviceCapabilities.create({
      data: {
        deviceId: device.id,
        firmwareVersion: 'V4.48.40',
        maxFaces: faceLibrary ? 1500 : null,
        templateNoFirst: 3,
        templateNoLast: 128,
        employeeNoMaxLength: 32,
        nameMaxBytes: 128,
        userSearchPageSize: 30,
        userDeleteBatchSize: 30,
        validMinDate: new Date('2000-01-01T00:00:00Z'),
        validMaxDate: new Date('2037-12-31T00:00:00Z'),
      },
    });
    return (await new DevicesRepository().findRuntimeDevice(prisma, device.id))!;
  }

  async function createGroup(name: string, deviceId: string) {
    const group = await prisma.accessGroup.create({ data: { name, slot: ++slot } });
    await grantDeviceAccess(prisma, { accessGroupId: group.id, deviceId, scheduleId });
    return group;
  }

  async function createPersona(accessGroupId: string, lastName = 'Иванов') {
    return prisma.persona.create({
      data: { lastName, firstName: 'Иван', searchName: `${lastName.toLowerCase()} иван`, departmentId, accessGroupId },
    });
  }

  /** Rounds until the executor says there is nothing more to do now. */
  async function converge(device: RuntimeDevice, request: SyncRequest = ALL): Promise<SyncOutcome[]> {
    const outcomes: SyncOutcome[] = [];
    for (let round = 0; round < 50; round++) {
      const outcome = await executor.run(device, request);
      outcomes.push(outcome);
      if (outcome.kind !== 'more') return outcomes;
    }
    throw new Error('did not converge');
  }

  const onTerminal = () => [...driver.users.keys()].sort();
  const applied = (deviceId: string) => prisma.devicePersona.findMany({ where: { deviceId }, orderBy: { personaId: 'asc' } });

  it('первичная заливка ограниченными раундами: все на терминале, применённое совпадает с желаемым', async () => {
    // A person is two operations: UserInfo and the cards (none here, but their hash is written — step 113).
    budget.maxOperations = 8;
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const people = await Promise.all(Array.from({ length: 10 }, () => createPersona(group.id)));

    const outcomes = await converge(device);

    // 10 people at 4 a round (8 operations), each round asks for the next; the last one finds nothing.
    expect(outcomes.map((outcome) => outcome.kind)).toEqual(['more', 'more', 'more', 'done']);
    expect(onTerminal()).toEqual(people.map((person) => String(person.terminalNo)).sort());
    expect(driver.hasUsableTemplate(3)).toBe(true);
    const rows = await applied(device.id);
    expect(rows).toHaveLength(10);
    expect(rows.every((row) => row.appliedTemplateNo === 3 && row.errorClass === null)).toBe(true);
    expect(await prisma.deviceTemplate.findFirst({ where: { deviceId: device.id } })).toMatchObject({ appliedHash: expect.any(String) });
    // Nothing left: the next round sends nothing.
    const calls = driver.calls.length;
    expect(await executor.run(device, ALL)).toEqual({ kind: 'done' });
    expect(driver.calls.length).toBe(calls);
  });

  it('применённое пишется пачками не больше 20 строк на транзакцию', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    for (let i = 0; i < 45; i++) await createPersona(group.id);

    await converge(device);

    // 45 people × (UserInfo + cards) and the template.
    expect(batches.reduce((sum, size) => sum + size, 0)).toBe(91);
    expect(Math.max(...batches)).toBeLessThanOrEqual(20);
  });

  it('данные читаются при отправке: ФИО на терминале — по записи в БД, пин до шага 115 не уходит', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const persona = await createPersona(group.id, 'Петров');

    await converge(device);

    const user = driver.users.get(String(persona.terminalNo))!;
    expect(user.userInfo.name).toBe('Петров Иван');
    expect(user.userInfo.RightPlan).toEqual([{ doorNo: 1, planTemplateNo: '3' }]);
    expect(user.hasPin).toBe(false);
  });

  it('удалённый — стирается с терминала, строка применённого уходит; восстановленный — заливается снова', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const stays = await createPersona(group.id);
    const fired = await createPersona(group.id);
    await converge(device);

    await prisma.persona.update({ where: { id: fired.id }, data: { deletedAt: new Date() } });
    await converge(device);
    expect(onTerminal()).toEqual([String(stays.terminalNo)]);
    expect((await applied(device.id)).map((row) => row.personaId)).toEqual([stays.id]);
    expect(driver.calls.filter((call) => call.startsWith('deleteUsers'))).toEqual([`deleteUsers ${fired.terminalNo}`]);

    await prisma.persona.update({ where: { id: fired.id }, data: { deletedAt: null } });
    await converge(device);
    expect(onTerminal()).toEqual([String(stays.terminalNo), String(fired.terminalNo)].sort());
  });

  it('группа убрана с устройства: люди стёрты, шаблон выключен и номер освобождён', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    await createPersona(group.id);
    await converge(device);

    await prisma.accessGroupZone.deleteMany({ where: { accessGroupId: group.id } });
    await converge(device);

    expect(onTerminal()).toEqual([]);
    expect(driver.hasUsableTemplate(3)).toBe(false);
    expect(driver.calls).toContain('disableTemplate 3');
    expect(await prisma.deviceTemplate.count({ where: { deviceId: device.id } })).toBe(0);
  });

  it('шаблон не записался — людей на него в этом раунде не пишем, остальных пишем', async () => {
    const device = await createDevice();
    const office = await createGroup('А-офис', device.id);
    const store = await createGroup('Б-склад', device.id);
    const inOffice = await createPersona(office.id);
    const inStore = await createPersona(store.id);
    // Group numbers go by name: the office gets 3, the store 4.
    driver.refuseWeekPlan.set(4, isapiError('data'));

    const outcomes = await converge(device);

    expect(outcomes.at(-1)).toEqual({ kind: 'done' });
    expect(onTerminal()).toEqual([String(inOffice.terminalNo)]);
    expect(driver.users.has(String(inStore.terminalNo))).toBe(false);
    expect(executor.statusOf(device.id)!.errors.map((error) => error.code)).toEqual(['device.rejected']);
  });

  it('класс a (ошибка данных): ошибка у сотрудника, тот же вход не повторяется, новый — повторяется', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const bad = await createPersona(group.id, 'Плохой');
    const good = await createPersona(group.id, 'Хороший');
    driver.refuseUser.set(String(bad.terminalNo), isapiError('data'));

    await converge(device);

    expect(onTerminal()).toEqual([String(good.terminalNo)]);
    const row = await prisma.devicePersona.findUniqueOrThrow({ where: { deviceId_personaId: { deviceId: device.id, personaId: bad.id } } });
    expect(row).toMatchObject({
      appliedUserHash: null,
      errorClass: 'data',
      errorCode: 'device.rejected',
      retryAt: null,
      errorInputHash: expect.any(String),
    });
    expect(row.errorText).toContain('badJsonContent');

    const calls = driver.setUpCalls;
    expect(await executor.run(device, ALL)).toEqual({ kind: 'done' });
    expect(driver.setUpCalls).toBe(calls);

    // The data changed — a new input, a new attempt; it goes through and the error is over.
    driver.refuseUser.clear();
    await prisma.persona.update({ where: { id: bad.id }, data: { lastName: 'Исправленный' } });
    await converge(device);
    expect(onTerminal()).toEqual([String(bad.terminalNo), String(good.terminalNo)].sort());
    expect(await prisma.devicePersona.findUniqueOrThrow({ where: { deviceId_personaId: { deviceId: device.id, personaId: bad.id } } })).toMatchObject({
      errorClass: null,
      errorCode: null,
      errorInputHash: null,
      appliedTemplateNo: 3,
    });
  });

  it('класс b (конфликт): повтор после паузы, до неё сотрудник раунд не занимает', async () => {
    settings.conflictRetryMs = 150;
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const held = await createPersona(group.id);
    driver.refuseUser.set(String(held.terminalNo), isapiError('conflict', 'cardNoAlreadyExist'));

    await converge(device);
    const row = await prisma.devicePersona.findFirstOrThrow({ where: { personaId: held.id } });
    expect(row.errorClass).toBe('conflict');
    expect(row.retryAt!.getTime()).toBeGreaterThan(Date.now());

    const calls = driver.setUpCalls;
    await converge(device);
    expect(driver.setUpCalls).toBe(calls);

    driver.refuseUser.clear();
    await Bun.sleep(200);
    await converge(device);
    expect(onTerminal()).toEqual([String(held.terminalNo)]);
  });

  it('класс c (терминал переполнен): добавления на паузе, изменения и удаления идут, ошибка — в статусе устройства', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const renamed = await createPersona(group.id, 'Старое');
    const fired = await createPersona(group.id);
    await converge(device);

    driver.refuseAdditions = isapiError('device', 'deviceUserAlreadyFull');
    const newcomer = await createPersona(group.id);
    await converge(device);
    expect(driver.users.has(String(newcomer.terminalNo))).toBe(false);
    expect(executor.statusOf(device.id)!.errors.map((error) => error.code)).toEqual(['device.rejected']);

    // Paused: the next rounds do not knock again — but a change and a deletion go.
    const calls = driver.setUpCalls;
    await prisma.persona.update({ where: { id: renamed.id }, data: { lastName: 'Новое' } });
    await prisma.persona.update({ where: { id: fired.id }, data: { deletedAt: new Date() } });
    await converge(device);
    expect(driver.setUpCalls).toBe(calls + 1);
    expect(driver.users.get(String(renamed.terminalNo))!.userInfo.name).toBe('Новое Иван');
    expect(driver.users.has(String(fired.terminalNo))).toBe(false);
  });

  it('временный отказ: раунд прерван, записанное до него сохранено, пауза растёт и сбрасывается успехом', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const first = await createPersona(group.id, 'Аа');
    const second = await createPersona(group.id, 'Бб');
    const [before, after] = [first, second].sort((a, b) => a.id.localeCompare(b.id));
    driver.refuseUser.set(String(after!.terminalNo), isapiError('transient', 'deviceBusy'));

    expect(await executor.run(device, ALL)).toEqual({ kind: 'retry', afterMs: 1_000 });
    expect(await executor.run(device, ALL)).toEqual({ kind: 'retry', afterMs: 2_000 });
    // What got through before the refusal is recorded — not written again.
    expect((await applied(device.id)).filter((row) => row.appliedUserHash !== null).map((row) => row.personaId)).toEqual([before!.id]);

    driver.refuseUser.clear();
    await converge(device);
    expect(onTerminal()).toEqual([String(first.terminalNo), String(second.terminalNo)].sort());
    driver.refuseUser.set(String(after!.terminalNo), isapiError('transient', 'deviceBusy'));
    await prisma.persona.update({ where: { id: after!.id }, data: { lastName: 'Вв' } });
    expect(await executor.run(device, ALL)).toEqual({ kind: 'retry', afterMs: 1_000 });
  });

  it('уходят все записанные — один mode: all, а не список (разведка В22)', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const first = await createPersona(group.id);
    const second = await createPersona(group.id);
    await converge(device);
    driver.calls.length = 0;

    await prisma.persona.updateMany({ where: { id: { in: [first.id, second.id] } }, data: { deletedAt: new Date() } });
    await converge(device);

    expect(driver.users.size).toBe(0);
    expect(driver.calls.filter((call) => call.startsWith('delete'))).toEqual(['deleteAllUsers']);
    expect(await applied(device.id)).toEqual([]);
  });

  it('уходят не все — пачками; кто остаётся, остаётся на терминале', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const fired = await createPersona(group.id);
    const stays = await createPersona(group.id);
    await converge(device);
    driver.calls.length = 0;

    await prisma.persona.update({ where: { id: fired.id }, data: { deletedAt: new Date() } });
    await converge(device);

    expect(driver.calls.filter((call) => call.startsWith('delete'))).toEqual([`deleteUsers ${fired.terminalNo}`]);
    expect(driver.users.has(String(stays.terminalNo))).toBe(true);
    expect(driver.users.has(String(fired.terminalNo))).toBe(false);
  });

  it('отказ удаления уровня устройства — остальная работа раунда идёт', async () => {
    const device = await createDevice();
    const group = await createGroup('Офис', device.id);
    const fired = await createPersona(group.id);
    await converge(device);

    driver.refuseDelete = isapiError('device', 'notSupport');
    await prisma.persona.update({ where: { id: fired.id }, data: { deletedAt: new Date() } });
    const newcomer = await createPersona(group.id);
    await converge(device);

    expect(driver.users.has(String(newcomer.terminalNo))).toBe(true);
    expect(driver.users.has(String(fired.terminalNo))).toBe(true);
    expect(executor.statusOf(device.id)!.errors.map((error) => error.code)).toEqual(['device.notSupported']);
  });

  it('нет лимитов драйвера в capabilities — ничего не отправляется, ошибка в статусе', async () => {
    const device = await createDevice();
    await prisma.deviceCapabilities.update({ where: { deviceId: device.id }, data: { userDeleteBatchSize: null } });
    await createPersona((await createGroup('Офис', device.id)).id);

    const outcome = await executor.run((await new DevicesRepository().findRuntimeDevice(prisma, device.id))!, ALL);

    expect(outcome).toEqual({ kind: 'done' });
    expect(driver.calls).toEqual([]);
    expect(executor.statusOf(device.id)!.errors[0]!.params).toMatchObject({ features: 'UserInfo.UserInfoDelCond.EmployeeNoList' });
  });

  describe('карты (шаг 113)', () => {
    let cardSlot = 0;
    const giveCard = (personaId: string, number: string) =>
      prisma.personaCard.create({ data: { personaId, number, slot: (cardSlot++ % 5) + 1 } });
    const takeCard = (number: string) => prisma.personaCard.delete({ where: { number } });
    const rowOf = (deviceId: string, personaId: string) =>
      prisma.devicePersona.findUniqueOrThrow({ where: { deviceId_personaId: { deviceId, personaId } } });

    beforeEach(() => {
      cardSlot = 0;
    });

    it('карты уходят как хранятся — с ведущими нулями; отозвали одну — сняты все, записаны оставшиеся', async () => {
      const device = await createDevice();
      const persona = await createPersona((await createGroup('Офис', device.id)).id);
      const employeeNo = String(persona.terminalNo);
      await giveCard(persona.id, '0012345678');
      await giveCard(persona.id, '98765432109876543210');

      await converge(device);

      // Recon В9: the reader, the passage event and CardInfo give the same string — no normalization.
      expect(driver.cardsOf(employeeNo)).toEqual(['0012345678', '98765432109876543210']);
      expect(await rowOf(device.id, persona.id)).toMatchObject({ appliedCardsHash: expect.any(String), errorClass: null });

      await takeCard('98765432109876543210');
      driver.calls.length = 0;
      await converge(device);

      expect(driver.cardsOf(employeeNo)).toEqual(['0012345678']);
      // Phase 2 before phase 5; UserInfo is not rewritten — only the cards changed.
      expect(driver.calls).toEqual([`deleteCards ${employeeNo}`, `setUpCard ${employeeNo} 0012345678`]);
    });

    it('перенос карты A→B и обратно: за один раунд и без конфликта, в каком бы порядке ни стояли сотрудники', async () => {
      const device = await createDevice();
      const group = await createGroup('Офис', device.id);
      const a = await createPersona(group.id, 'Первый');
      const b = await createPersona(group.id, 'Второй');
      await giveCard(a.id, '0000000777');
      await converge(device);
      expect(driver.cards.get('0000000777')).toBe(String(a.terminalNo));

      // Both directions: one of them has the new holder before the old one in the reconcile order.
      for (const [from, to] of [
        [a, b],
        [b, a],
      ] as const) {
        await takeCard('0000000777');
        await giveCard(to.id, '0000000777');
        driver.calls.length = 0;

        const outcome = await executor.run(device, { ...ALL, hot: [to.id, from.id] });

        expect(outcome.kind).not.toBe('retry');
        expect(driver.cards.get('0000000777')).toBe(String(to.terminalNo));
        expect(driver.calls.indexOf(`deleteCards ${from.terminalNo}`)).toBeLessThan(driver.calls.indexOf(`setUpCard ${to.terminalNo} 0000000777`));
        expect((await applied(device.id)).every((row) => row.errorClass === null)).toBe(true);
        await converge(device);
      }
    });

    it('карта занята чужим на терминале — конфликт (класс b) у сотрудника, UserInfo записан; освободили — карта дошла', async () => {
      settings.conflictRetryMs = 150;
      const device = await createDevice();
      const persona = await createPersona((await createGroup('Офис', device.id)).id);
      await giveCard(persona.id, '0000000555');
      driver.cards.set('0000000555', '999999');

      await converge(device);

      expect(driver.users.has(String(persona.terminalNo))).toBe(true);
      expect(await rowOf(device.id, persona.id)).toMatchObject({
        appliedUserHash: expect.any(String),
        appliedCardsHash: null,
        errorClass: 'conflict',
        retryAt: expect.any(Date),
      });

      driver.cards.delete('0000000555');
      await Bun.sleep(200);
      await converge(device);
      expect(driver.cards.get('0000000555')).toBe(String(persona.terminalNo));
      expect(await rowOf(device.id, persona.id)).toMatchObject({ appliedCardsHash: expect.any(String), errorClass: null });
    });

    it('снятие карт записывается в применённое: прежний набор, вернувшийся после сбоя, всё равно дойдёт', async () => {
      const device = await createDevice();
      const persona = await createPersona((await createGroup('Офис', device.id)).id);
      const employeeNo = String(persona.terminalNo);
      await giveCard(persona.id, '0000000002');
      await converge(device);
      const before = (await rowOf(device.id, persona.id)).appliedCardsHash;

      // A new card first in order fails transiently: the old one is taken off (phase 2) and not written back.
      await giveCard(persona.id, '0000000001');
      driver.refuseCard.set('0000000001', isapiError('transient', 'deviceBusy'));
      expect((await executor.run(device, ALL)).kind).toBe('retry');
      expect(driver.cardsOf(employeeNo)).toEqual([]);
      expect((await rowOf(device.id, persona.id)).appliedCardsHash).toBeNull();

      // The cards are back to the recorded set — the reconcile must still see the terminal has none.
      await takeCard('0000000001');
      driver.refuseCard.clear();
      await converge(device);
      expect(driver.cardsOf(employeeNo)).toEqual(['0000000002']);
      expect((await rowOf(device.id, persona.id)).appliedCardsHash).toBe(before);
    });

    it('новый сотрудник, чей UserInfo не записан, карт не получает; изменённый — получает, его ошибка остаётся', async () => {
      const device = await createDevice();
      const group = await createGroup('Офис', device.id);
      const newcomer = await createPersona(group.id);
      const renamed = await createPersona(group.id, 'Старое');
      await converge(device);
      await prisma.devicePersona.deleteMany({ where: { personaId: newcomer.id } });
      await driver.deleteUsers([String(newcomer.terminalNo)]);

      driver.refuseUser.set(String(newcomer.terminalNo), isapiError('data'));
      driver.refuseUser.set(String(renamed.terminalNo), isapiError('data'));
      await giveCard(newcomer.id, '0000000011');
      await giveCard(renamed.id, '0000000022');
      await prisma.persona.update({ where: { id: renamed.id }, data: { lastName: 'Новое' } });
      driver.calls.length = 0;

      await converge(device);

      expect(driver.calls.some((call) => call.startsWith(`setUpCard ${newcomer.terminalNo}`))).toBe(false);
      expect(driver.cardsOf(String(renamed.terminalNo))).toEqual(['0000000022']);
      expect(await rowOf(device.id, renamed.id)).toMatchObject({ appliedCardsHash: expect.any(String), errorClass: 'data' });
    });
  });

  describe('лица (шаг 114)', () => {
    let photo = 0;
    /** A new photo for the person: a sha nobody has had yet, unless `sha` is given. */
    async function setPhoto(personaId: string, sha = (++photo).toString(16).padStart(64, '0')): Promise<string> {
      const data = { sha256: sha, mimeType: 'image/jpeg', sizeBytes: 20_000, width: 480, height: 640, hasPreview: false };
      // A new file starts unchecked — as the upload makes it (PersonaPhotosRepository.upsert).
      const unchecked = {
        terminalVerdict: 'unchecked',
        terminalCheckedAt: null,
        rejectReason: null,
        rejectCode: null,
        rejectedByDeviceId: null,
        rejectedByDeviceName: null,
      };
      await prisma.personaPhoto.upsert({ where: { personaId }, create: { personaId, ...data }, update: { ...data, ...unchecked } });
      return sha;
    }
    const removePhoto = (personaId: string) => prisma.personaPhoto.delete({ where: { personaId } });
    const faceOf = (terminalNo: number) => driver.faces.get(String(terminalNo));
    const rowOf = (deviceId: string, personaId: string) =>
      prisma.devicePersona.findUniqueOrThrow({ where: { deviceId_personaId: { deviceId, personaId } } });

    it('фото → лицо на терминале после UserInfo; в применённом — ключ фото и профиля; следующий раунд ничего не шлёт', async () => {
      const device = await createDevice();
      const persona = await createPersona((await createGroup('Офис', device.id)).id);
      const sha = await setPhoto(persona.id);

      await converge(device);

      expect(faceOf(persona.terminalNo)).toBe(faceDigest(jpegOfPhoto(sha)));
      expect(driver.calls.indexOf(`setUpUser ${persona.terminalNo}`)).toBeLessThan(driver.calls.indexOf(`setUpFace ${persona.terminalNo}`));
      expect(await rowOf(device.id, persona.id)).toMatchObject({ appliedFaceKey: `${sha}:${FACE_PROFILE_VERSION}`, errorClass: null });

      const calls = driver.calls.length;
      expect(await executor.run(device, ALL)).toEqual({ kind: 'done' });
      expect(driver.calls.length).toBe(calls);
    });

    it('сменили фото — старое лицо снято (фаза 2) до записи нового; сняли фото — лицо снято, ключ NULL', async () => {
      const device = await createDevice();
      const persona = await createPersona((await createGroup('Офис', device.id)).id);
      const employeeNo = String(persona.terminalNo);
      await setPhoto(persona.id);
      await converge(device);

      const replaced = await setPhoto(persona.id);
      driver.calls.length = 0;
      await converge(device);
      // UserInfo and the cards are not rewritten — only the face changed.
      expect(driver.calls).toEqual([`deleteFace ${employeeNo}`, `setUpFace ${employeeNo}`]);
      expect(faceOf(persona.terminalNo)).toBe(faceDigest(jpegOfPhoto(replaced)));

      await removePhoto(persona.id);
      driver.calls.length = 0;
      await converge(device);
      expect(driver.calls).toEqual([`deleteFace ${employeeNo}`]);
      expect(faceOf(persona.terminalNo)).toBeUndefined();
      expect(await rowOf(device.id, persona.id)).toMatchObject({ appliedFaceKey: null, errorClass: null });
    });

    it('одно фото переходит от A к B за один раунд без alreadyExistThisFace, в каком бы порядке ни стояли сотрудники', async () => {
      const device = await createDevice();
      const group = await createGroup('Офис', device.id);
      const a = await createPersona(group.id, 'Первый');
      const b = await createPersona(group.id, 'Второй');
      const sha = await setPhoto(a.id);
      await converge(device);

      for (const [from, to] of [
        [a, b],
        [b, a],
      ] as const) {
        await removePhoto(from.id);
        await setPhoto(to.id, sha);
        driver.calls.length = 0;

        const outcome = await executor.run(device, { ...ALL, hot: [to.id, from.id] });

        expect(outcome.kind).not.toBe('retry');
        expect(faceOf(to.terminalNo)).toBe(faceDigest(jpegOfPhoto(sha)));
        expect(faceOf(from.terminalNo)).toBeUndefined();
        expect(driver.calls.indexOf(`deleteFace ${from.terminalNo}`)).toBeLessThan(driver.calls.indexOf(`setUpFace ${to.terminalNo}`));
        expect((await applied(device.id)).every((row) => row.errorClass === null)).toBe(true);
        await converge(device);
      }
    });

    it('терминал отказал фото неясно (класс a): ФИО и карты на терминале, ошибка у сотрудника; тот же вход не повторяется, новое фото — повторяется', async () => {
      const device = await createDevice();
      const persona = await createPersona((await createGroup('Офис', device.id)).id);
      const employeeNo = String(persona.terminalNo);
      await prisma.personaCard.create({ data: { personaId: persona.id, number: '0000000123', slot: 1 } });
      await setPhoto(persona.id);
      driver.refuseFace.set(employeeNo, isapiError('data', 'someNewFaceError'));

      await converge(device);

      expect(driver.users.has(employeeNo)).toBe(true);
      expect(driver.cardsOf(employeeNo)).toEqual(['0000000123']);
      expect(faceOf(persona.terminalNo)).toBeUndefined();
      const row = await rowOf(device.id, persona.id);
      expect(row).toMatchObject({
        appliedUserHash: expect.any(String),
        appliedCardsHash: expect.any(String),
        appliedFaceKey: null,
        errorClass: 'data',
        errorCode: 'device.faceRejected',
        retryAt: null,
      });
      // The reason in words, the terminal's code for support.
      expect(row.errorText).toBe('Устройство «Проходная» не приняло фото: причина не расшифрована (код someNewFaceError)');

      // The same photo would be refused the same way: the person does not take a round.
      driver.calls.length = 0;
      expect(await executor.run(device, ALL)).toEqual({ kind: 'done' });
      expect(driver.calls).toEqual([]);

      driver.refuseFace.clear();
      const better = await setPhoto(persona.id);
      await converge(device);
      expect(faceOf(persona.terminalNo)).toBe(faceDigest(jpegOfPhoto(better)));
      expect(await rowOf(device.id, persona.id)).toMatchObject({ errorClass: null, errorCode: null });
    });

    it('терминал не нашёл лица, оператор удалил фото — писать нечего, и ошибка у сотрудника снята', async () => {
      const device = await createDevice();
      const persona = await createPersona((await createGroup('Офис', device.id)).id);
      await setPhoto(persona.id);
      driver.refuseFace.set(String(persona.terminalNo), isapiError('data', 'someNewFaceError'));
      await converge(device);
      expect((await rowOf(device.id, persona.id)).errorClass).toBe('data');

      await removePhoto(persona.id);
      driver.calls.length = 0;
      // A pointed round of the signal clears it as well as a full one.
      expect(await executor.run(device, { reason: 'signal', scope: { kind: 'personas', personaIds: [persona.id] }, hot: [persona.id] })).toEqual({
        kind: 'done',
      });

      expect(driver.calls).toEqual([]);
      expect(await rowOf(device.id, persona.id)).toMatchObject({ appliedFaceKey: null, errorClass: null, errorCode: null, errorInputHash: null });
    });

    it('ошибка другого сотрудника точечным раундом не снимается — сверка о нём ничего не знает', async () => {
      const device = await createDevice();
      const group = await createGroup('Офис', device.id);
      const failing = await createPersona(group.id, 'Отказной');
      const other = await createPersona(group.id, 'Другой');
      await setPhoto(failing.id);
      driver.refuseFace.set(String(failing.terminalNo), isapiError('data', 'someNewFaceError'));
      await converge(device);

      await executor.run(device, { reason: 'signal', scope: { kind: 'personas', personaIds: [other.id] }, hot: [other.id] });

      expect((await rowOf(device.id, failing.id)).errorClass).toBe('data');
    });

    it('фото не подготовить без vips — у сотрудника device.faceNeedsVips с лимитом, остальное записано, терминалу ничего не ушло', async () => {
      const device = await createDevice();
      const persona = await createPersona((await createGroup('Офис', device.id)).id);
      const sha = await setPhoto(persona.id);
      faces.refuse.set(sha, new TerminalFaceUnavailable('needsVips', 100 * 1024));

      await converge(device);

      expect(driver.users.has(String(persona.terminalNo))).toBe(true);
      expect(driver.calls.some((call) => call.startsWith('setUpFace'))).toBe(false);
      const row = await rowOf(device.id, persona.id);
      expect(row).toMatchObject({ appliedUserHash: expect.any(String), appliedFaceKey: null, errorClass: 'data', errorCode: 'device.faceNeedsVips' });
      expect(row.errorText).toContain('100 КБ');
    });

    describe('приговор терминала фото', () => {
      const photoOf = (personaId: string) => prisma.personaPhoto.findUniqueOrThrow({ where: { personaId } });
      const rejectedEntries = (personaId: string) =>
        prisma.event.findMany({ where: { personaId, type: 'persona.photoRejected' }, orderBy: { occurredAt: 'asc' } });
      const discardedEntries = (personaId: string) =>
        prisma.event.findMany({ where: { personaId, type: 'persona.photoDiscarded' }, orderBy: { occurredAt: 'asc' } });
      /** A code the terminal may answer that says nothing certain about the photo — it is only marked. */
      const UNCLEAR = 'someNewFaceError';

      it('терминал записал лицо — фото «подходит», с моментом проверки; событий о нём нет', async () => {
        const device = await createDevice();
        const persona = await createPersona((await createGroup('Офис', device.id)).id);
        await setPhoto(persona.id);
        expect((await photoOf(persona.id)).terminalVerdict).toBe('unchecked');

        await converge(device);

        expect(await photoOf(persona.id)).toMatchObject({ terminalVerdict: 'accepted', terminalCheckedAt: expect.any(Date), rejectReason: null });
        expect(await rejectedEntries(persona.id)).toEqual([]);
      });

      it('терминал явно отказал (нет лица) — фото удалено, причина и терминал сохранены; событие в журнале и запись в истории', async () => {
        const device = await createDevice();
        const persona = await createPersona((await createGroup('Офис', device.id)).id, 'Корзинкин');
        await setPhoto(persona.id);
        driver.refuseFace.set(String(persona.terminalNo), isapiError('data', 'SubpicAnalysisModelingError'));

        await converge(device);

        expect(await prisma.personaPhoto.count({ where: { personaId: persona.id } })).toBe(0);
        expect(await prisma.personaPhotoDiscard.findUniqueOrThrow({ where: { personaId: persona.id } })).toMatchObject({
          reason: 'noFace',
          code: 'SubpicAnalysisModelingError',
          deviceId: device.id,
          deviceName: 'Проходная',
          discardedAt: expect.any(Date),
        });
        expect(await rejectedEntries(persona.id)).toEqual([]);
        const entries = await discardedEntries(persona.id);
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          actorUserId: null,
          deviceId: device.id,
          deviceNameSnapshot: 'Проходная',
          personaNameSnapshot: 'Корзинкин Иван',
          summary: 'Корзинкин Иван: устройство «Проходная» не приняло фото — на фото не найдено лицо. Фото удалено',
        });
        // The journal entry reaches the clients over SSE as any other.
        expect(await prisma.eventOutbox.count({ where: { eventId: entries[0]!.id } })).toBe(1);
        expect(
          await prisma.personaChange.findMany({ where: { personaId: persona.id }, select: { type: true, actorUserId: true } }),
        ).toEqual([{ type: 'persona.photoDiscarded', actorUserId: null }]);

        // Nothing is left to send: the next round converges the person without a face.
        driver.refuseFace.clear();
        driver.faceAttempts.length = 0;
        await converge(device);
        expect(driver.faceAttempts).toEqual([]);
        expect(driver.users.has(String(persona.terminalNo))).toBe(true);
      });

      it('нераспознанный отказ — фото остаётся, помечено «не подходит» с причиной и терминалом; событие photoRejected', async () => {
        const device = await createDevice();
        const persona = await createPersona((await createGroup('Офис', device.id)).id, 'Неясноотказов');
        const sha = await setPhoto(persona.id);
        driver.refuseFace.set(String(persona.terminalNo), isapiError('data', UNCLEAR));

        await converge(device);

        expect(await photoOf(persona.id)).toMatchObject({
          sha256: sha,
          terminalVerdict: 'rejected',
          terminalCheckedAt: expect.any(Date),
          rejectReason: 'other',
          rejectCode: UNCLEAR,
          rejectedByDeviceId: device.id,
          rejectedByDeviceName: 'Проходная',
        });
        expect(await prisma.personaPhotoDiscard.count({ where: { personaId: persona.id } })).toBe(0);
        const entries = await rejectedEntries(persona.id);
        expect(entries).toHaveLength(1);
        expect(entries[0]!.summary).toBe('Неясноотказов Иван: устройство «Проходная» не приняло фото — причина не расшифрована');
        expect(
          await prisma.personaChange.findMany({ where: { personaId: persona.id }, select: { type: true, actorUserId: true } }),
        ).toEqual([{ type: 'persona.photoRejected', actorUserId: null }]);
      });

      it('тот же файл отказан повторно (изменили ФИО — вход новый) — событие не дублируется', async () => {
        const device = await createDevice();
        const persona = await createPersona((await createGroup('Офис', device.id)).id);
        await setPhoto(persona.id);
        driver.refuseFace.set(String(persona.terminalNo), isapiError('data', UNCLEAR));
        await converge(device);

        await prisma.persona.update({ where: { id: persona.id }, data: { lastName: 'Петров', searchName: 'петров иван' } });
        driver.faceAttempts.length = 0;
        await converge(device);

        // Sent again (the input changed) and refused again — `calls` keeps only accepted calls.
        expect(driver.faceAttempts).toContain(String(persona.terminalNo));
        expect(await rejectedEntries(persona.id)).toHaveLength(1);
      });

      it('один терминал отказал неясно, другой принял — фото остаётся «не подходит»: для прохода по лицу оно не годится', async () => {
        const refusing = await createDevice();
        const accepting = await createDevice(true, 'Проходная 2');
        const group = await createGroup('Офис', refusing.id);
        await grantDeviceAccess(prisma, { accessGroupId: group.id, deviceId: accepting.id, scheduleId });
        const persona = await createPersona(group.id);
        await setPhoto(persona.id);

        driver.refuseFace.set(String(persona.terminalNo), isapiError('data', UNCLEAR));
        await converge(refusing);
        driver = new FaultyDriver(LIMITS);
        await converge(accepting);

        expect(driver.faces.has(String(persona.terminalNo))).toBe(true);
        expect(await photoOf(persona.id)).toMatchObject({
          terminalVerdict: 'rejected',
          rejectReason: 'other',
          rejectedByDeviceId: refusing.id,
        });
      });

      it('терминал принял, другой явно отказал — сбой, а не приговор: фото остаётся, у отказавшего — повтор, с принявшего лицо не уходит', async () => {
        const accepting = await createDevice(true, 'Проходная 2');
        const refusing = await createDevice();
        const group = await createGroup('Офис', accepting.id);
        await grantDeviceAccess(prisma, { accessGroupId: group.id, deviceId: refusing.id, scheduleId });
        const persona = await createPersona(group.id);
        const sha = await setPhoto(persona.id);

        const acceptingDriver = driver;
        await converge(accepting);
        expect(acceptingDriver.faces.has(String(persona.terminalNo))).toBe(true);

        driver = new FaultyDriver(LIMITS);
        driver.refuseFace.set(String(persona.terminalNo), isapiError('data', 'poorFaceQuality'));
        await converge(refusing);
        expect(await photoOf(persona.id)).toMatchObject({ sha256: sha, terminalVerdict: 'accepted' });
        expect(await rowOf(refusing.id, persona.id)).toMatchObject({ errorClass: 'conflict', errorCode: 'device.faceRetrying' });

        driver = acceptingDriver;
        await converge(accepting);
        expect(acceptingDriver.faces.has(String(persona.terminalNo))).toBe(true);
      });

      describe('отказ в уже принятом фото — сбой терминала', () => {
        const markAccepted = (personaId: string) =>
          prisma.personaPhoto.update({ where: { personaId }, data: { terminalVerdict: 'accepted', terminalCheckedAt: new Date() } });

        it('удалили и вернули сотрудника, терминал не построил модель — фото не удалено и не помечено, событий нет; повтор после паузы записывает лицо', async () => {
          settings.faceRetryInitialMs = 1_000;
          const device = await createDevice();
          const persona = await createPersona((await createGroup('Офис', device.id)).id);
          const sha = await setPhoto(persona.id);
          await converge(device);
          expect(driver.faces.has(String(persona.terminalNo))).toBe(true);

          await prisma.persona.update({ where: { id: persona.id }, data: { deletedAt: new Date() } });
          await converge(device);
          expect(driver.users.has(String(persona.terminalNo))).toBe(false);

          await prisma.persona.update({ where: { id: persona.id }, data: { deletedAt: null } });
          driver.refuseFace.set(String(persona.terminalNo), isapiError('data', 'SubpicAnalysisModelingError'));
          await converge(device);

          expect(await photoOf(persona.id)).toMatchObject({ sha256: sha, terminalVerdict: 'accepted', rejectReason: null });
          expect(await prisma.personaPhotoDiscard.count({ where: { personaId: persona.id } })).toBe(0);
          expect(await rejectedEntries(persona.id)).toEqual([]);
          expect(await discardedEntries(persona.id)).toEqual([]);
          const row = await rowOf(device.id, persona.id);
          expect(row).toMatchObject({ appliedUserHash: expect.any(String), appliedFaceKey: null, errorClass: 'conflict', errorCode: 'device.faceRetrying' });
          expect(row.errorText).toContain('SubpicAnalysisModelingError');
          expect(row.retryAt!.getTime()).toBeGreaterThan(Date.now());

          // До паузы лицо не отправляется.
          driver.faceAttempts.length = 0;
          await converge(device);
          expect(driver.faceAttempts).toEqual([]);

          driver.refuseFace.clear();
          await Bun.sleep(1_100);
          await converge(device);
          expect(driver.faces.has(String(persona.terminalNo))).toBe(true);
          expect(await rowOf(device.id, persona.id)).toMatchObject({ appliedFaceKey: expect.any(String), errorClass: null, retryAt: null });
        });

        it('отказ за отказом — пауза растёт вдвое, не выше предела', async () => {
          settings.faceRetryInitialMs = 200;
          settings.faceRetryMaxMs = 800;
          const device = await createDevice();
          const persona = await createPersona((await createGroup('Офис', device.id)).id);
          await setPhoto(persona.id);
          await markAccepted(persona.id);
          driver.refuseFace.set(String(persona.terminalNo), isapiError('data', 'SubpicAnalysisModelingError'));

          const pauses: number[] = [];
          for (let attempt = 0; attempt < 4; attempt++) {
            driver.faceAttempts.length = 0;
            await converge(device);
            expect(driver.faceAttempts).toEqual([String(persona.terminalNo)]);
            const row = await rowOf(device.id, persona.id);
            const pause = row.retryAt!.getTime() - row.updatedAt.getTime();
            pauses.push(pause);
            await Bun.sleep(pause + 50);
          }

          // Записанная пауза короче настоящей на время до записи пачки — но не вдвое: тогда ступень ряда угадывается.
          const expected = [200, 400, 800, 800];
          pauses.forEach((pause, index) => {
            expect(pause).toBeLessThanOrEqual(expected[index]!);
            expect(pause).toBeGreaterThan(expected[index]! / 2);
          });
          expect(await photoOf(persona.id)).toMatchObject({ terminalVerdict: 'accepted' });
        });

        it('фото ещё не принималось — отказ по-прежнему приговор: фото удалено', async () => {
          const device = await createDevice();
          const persona = await createPersona((await createGroup('Офис', device.id)).id);
          await setPhoto(persona.id);
          driver.refuseFace.set(String(persona.terminalNo), isapiError('data', 'SubpicAnalysisModelingError'));

          await converge(device);

          expect(await prisma.personaPhoto.count({ where: { personaId: persona.id } })).toBe(0);
          expect(await discardedEntries(persona.id)).toHaveLength(1);
        });
      });

      it('новое фото после отказа — снова «не проверено», а принятое терминалом — «подходит»', async () => {
        const device = await createDevice();
        const persona = await createPersona((await createGroup('Офис', device.id)).id);
        await setPhoto(persona.id);
        driver.refuseFace.set(String(persona.terminalNo), isapiError('data', UNCLEAR));
        await converge(device);
        expect((await photoOf(persona.id)).terminalVerdict).toBe('rejected');

        driver.refuseFace.clear();
        await setPhoto(persona.id);
        expect((await photoOf(persona.id)).terminalVerdict).toBe('unchecked');
        await converge(device);

        expect(await photoOf(persona.id)).toMatchObject({ terminalVerdict: 'accepted', rejectReason: null, rejectedByDeviceId: null });
      });

      it('не отказ фото — то же лицо у другого (класс b), нет vips — приговора нет, событий нет', async () => {
        const device = await createDevice();
        const group = await createGroup('Офис', device.id);
        const conflicted = await createPersona(group.id, 'Двойник');
        const unprepared = await createPersona(group.id, 'Безвипсов');
        await setPhoto(conflicted.id);
        const sha = await setPhoto(unprepared.id);
        driver.refuseFace.set(String(conflicted.terminalNo), isapiError('conflict', 'alreadyExistThisFace'));
        faces.refuse.set(sha, new TerminalFaceUnavailable('needsVips', 100 * 1024));

        await converge(device);

        expect((await photoOf(conflicted.id)).terminalVerdict).toBe('unchecked');
        expect((await photoOf(unprepared.id)).terminalVerdict).toBe('unchecked');
        expect(await rejectedEntries(conflicted.id)).toEqual([]);
        expect(await rejectedEntries(unprepared.id)).toEqual([]);
      });
    });

    it('устройство без библиотеки лиц — лица не отправляются и не становятся ошибкой, остальное сходится', async () => {
      const device = await createDevice(false);
      const persona = await createPersona((await createGroup('Офис', device.id)).id);
      await setPhoto(persona.id);

      const outcomes = await converge(device);

      expect(outcomes.at(-1)).toEqual({ kind: 'done' });
      expect(driver.users.has(String(persona.terminalNo))).toBe(true);
      expect(faces.calls).toBe(0);
      expect(await rowOf(device.id, persona.id)).toMatchObject({ appliedFaceKey: null, errorClass: null });
      expect(executor.statusOf(device.id)).toMatchObject({ deferred: 0, errors: [] });
    });
  });

  describe('пин-коды (шаг 115)', () => {
    // Test values, not real pins.
    const PIN = '4821';
    const OTHER_PIN = '90817263';
    /** A key the server under test does not have — a database restored without its `.env`. */
    const foreignCipher = new PinCipher(Buffer.alloc(32, 9).toString('base64'));
    let setAt = Date.parse('2026-09-01T00:00:00Z');

    /** A `persona_pins` row as PersonaPinsService writes it; every call a new `set_at`. */
    async function setPin(personaId: string, pin: string, cipher: PinCipher = serverCipher) {
      const encrypted = cipher.encrypt(personaId, pin);
      const data = {
        cipherNonce: new Uint8Array(encrypted.nonce),
        cipherText: new Uint8Array(encrypted.ciphertext),
        cipherTag: new Uint8Array(encrypted.tag),
        keyId: encrypted.keyId,
        lookupHmac: cipher.lookup(pin),
        setAt: new Date((setAt += 60_000)),
      };
      await prisma.personaPin.upsert({
        where: { personaId_slot: { personaId, slot: 1 } },
        create: { personaId, slot: 1, ...data },
        update: data,
      });
      return encrypted;
    }

    const rowOf = (deviceId: string, personaId: string) =>
      prisma.devicePersona.findUniqueOrThrow({ where: { deviceId_personaId: { deviceId, personaId } } });

    beforeEach(async () => {
      await prisma.personaPin.deleteMany();
    });

    it('пин уходит на терминал; смена пина переписывает его, снятие — отправляет пустой', async () => {
      const device = await createDevice();
      const persona = await createPersona((await createGroup('Офис', device.id)).id);
      const employeeNo = String(persona.terminalNo);
      await setPin(persona.id, PIN);

      await converge(device);
      expect(driver.sentPins.get(employeeNo)).toBe(PIN);
      expect(driver.users.get(employeeNo)?.hasPin).toBe(true);
      expect(await rowOf(device.id, persona.id)).toMatchObject({ errorClass: null, errorCode: null });

      await setPin(persona.id, OTHER_PIN);
      driver.calls.length = 0;
      await converge(device);
      // Only UserInfo: the cards and the face did not change.
      expect(driver.calls).toEqual([`setUpUser ${employeeNo}`]);
      expect(driver.sentPins.get(employeeNo)).toBe(OTHER_PIN);

      await prisma.personaPin.deleteMany({ where: { personaId: persona.id } });
      await converge(device);
      expect(driver.sentPins.get(employeeNo)).toBeNull();
      expect(driver.users.get(employeeNo)?.hasPin).toBe(false);
    });

    it('ключ не открывает пин: сотрудник и карты записаны без пина, ошибка у сотрудника; тот же ключ не повторяет, верный ключ после перезапуска — пин уходит', async () => {
      const device = await createDevice();
      const group = await createGroup('Офис', device.id);
      const persona = await createPersona(group.id);
      const other = await createPersona(group.id, 'Петров');
      const employeeNo = String(persona.terminalNo);
      await prisma.personaCard.create({ data: { personaId: persona.id, number: '0000000777', slot: 1 } });
      await setPin(persona.id, PIN, foreignCipher);
      await setPin(other.id, OTHER_PIN);

      const outcomes = await converge(device);

      expect(outcomes.at(-1)).toEqual({ kind: 'done' });
      // Written, without a pin: no stale pin stays on the terminal.
      expect(driver.users.get(employeeNo)?.hasPin).toBe(false);
      expect(driver.sentPins.get(employeeNo)).toBeNull();
      expect(driver.cardsOf(employeeNo)).toEqual(['0000000777']);
      // Somebody else's pin is not held up by it.
      expect(driver.sentPins.get(String(other.terminalNo))).toBe(OTHER_PIN);
      const row = await rowOf(device.id, persona.id);
      expect(row).toMatchObject({ errorClass: 'data', errorCode: 'device.pinNotSent', retryAt: null, appliedCardsHash: expect.any(String) });
      expect(row.appliedUserHash).toEndWith(':without-pin');
      expect(row.errorText).toContain('Проходная');
      expect(executor.statusOf(device.id)).toMatchObject({ deferred: 1 });

      // The same key would not open it the next round either: nobody is written.
      driver.calls.length = 0;
      expect(await executor.run(device, ALL)).toEqual({ kind: 'done' });
      expect(driver.calls).toEqual([]);

      // Restarted with the key the pin was sealed with.
      startExecutor(foreignCipher);
      driver.calls.length = 0;
      await converge(device);
      expect(driver.calls).toContain(`setUpUser ${employeeNo}`);
      expect(driver.sentPins.get(employeeNo)).toBe(PIN);
      expect(driver.users.get(employeeNo)?.hasPin).toBe(true);
      const after = await rowOf(device.id, persona.id);
      expect(after).toMatchObject({ errorClass: null, errorCode: null, errorInputHash: null });
      expect(after.appliedUserHash).not.toEndWith(':without-pin');
    });

    it('пина нет ни в таблицах синхронизации, ни в ошибках — ни открытым, ни шифртекстом', async () => {
      const device = await createDevice();
      const group = await createGroup('Офис', device.id);
      const refused = await createPersona(group.id, 'Отказной');
      const foreign = await createPersona(group.id, 'Чужойключ');
      const written = await createPersona(group.id, 'Записанный');
      // Eight digits: four could turn up by chance in the hex of a uuid or a hash.
      const pins = ['48210937', OTHER_PIN, '55667788'];
      const sealed = [
        await setPin(refused.id, pins[0]!),
        await setPin(foreign.id, pins[1]!, foreignCipher),
        await setPin(written.id, pins[2]!),
      ];
      driver.refuseUser.set(String(refused.terminalNo), isapiError('data'));

      await converge(device);

      const tables = JSON.stringify(
        {
          personas: await prisma.devicePersona.findMany({ where: { deviceId: device.id } }),
          templates: await prisma.deviceTemplate.findMany({ where: { deviceId: device.id } }),
          status: executor.statusOf(device.id),
        },
        (_key, value: unknown) => (value instanceof Uint8Array ? Buffer.from(value).toString('hex') : value),
      );
      expect(tables).toContain('device.pinNotSent');
      expect(tables).toContain('device.rejected');
      for (const pin of pins) expect(tables).not.toContain(pin);
      for (const encrypted of sealed) {
        for (const bytes of [encrypted.ciphertext, encrypted.nonce, encrypted.tag]) {
          expect(tables).not.toContain(Buffer.from(bytes).toString('hex'));
          expect(tables).not.toContain(Buffer.from(bytes).toString('base64'));
        }
      }
    });
  });
});
