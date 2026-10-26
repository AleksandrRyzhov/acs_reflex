import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SQL } from 'bun';
import { normalizePersonaName, type BulkApplyResult, type BulkCondition, type BulkPreview, type DeviceItem } from '@reflex/shared';
import { AppConfigService } from '../../../config/app-config.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { FakeIsapiFleet, type FleetCounts } from '../../../testing/fake-isapi-fleet';
import { buildJpeg, concat } from '../../../testing/test-images';
import { photoRelativePath } from '../../personas/photo/photo-storage';
import { PIN_CIPHER, type PinCipher } from '../../personas/pin/pin-cipher';
import { DEVICE_CONNECTION_SETTINGS } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository, type RuntimeDevice } from '../devices.repository';
import { DeviceEvents } from '../events/device-events';
import { TERMINAL_FACE_DERIVER, type TerminalFaceDeriver } from '../faces/terminal-face-deriver';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DeviceSyncRepository } from './device-sync.repository';
import { deviceProfileOf, SyncRoundPreparer } from './sync-round-preparer';
import type { SyncRequest } from './sync-runner';
import { SyncTrigger } from './sync-trigger';
import { grantDeviceAccess } from '../../../testing/access-grants';

const MINUTE = 60_000;

/**
 * Step 119 [GATE]: the sync under load (stage2 plan, «Нагрузка»; figures —
 * ADR-0019, «Нагрузка»).
 *
 * The plan said «5000 сотрудников × 5 устройств», but F-KD-3323PMC holds 1500
 * people, 1500 faces and 3000 cards (ADR-0011, п. 18). So: 5000 employees in
 * the system — every reconcile goes over all of them — and each of the five
 * terminals holds 1473 (three groups of 490 and the three «victims»), groups
 * shared between neighbours. Each person has a card and a photo, every other
 * one a pin.
 *
 * The terminals are fakes in a process of their own (FakeIsapiFleet), slow by
 * the plan's estimate (`SLOW_TERMINAL_MS`), or quick — for the server's own
 * ceiling. What is measured:
 * 1. the reconcile and the round preparation: fresh, converged, one device and five at once;
 * 2. the first upload on slow terminals: people per second; a revocation during it — ≤ 5 s on all five;
 * 3. the same upload to the end on quick terminals: what the server alone can push;
 * 4. a bulk group change of 980 people: the batch deletion elsewhere, the rate of changes,
 *    a revocation behind them — ≤ 5 s;
 * and all along: the process memory and the database connections in use.
 * The figures are printed; the thresholds are the plan's.
 */
describe('Синхронизация под нагрузкой (e2e, load)', () => {
  const DEVICES = 5;
  const GROUPS = 10;
  const GROUP_SIZE = 490;
  /** People with no device: the office. In the reconcile, not on terminals. */
  const OFFICE = 100;
  const TOTAL = GROUPS * GROUP_SIZE + OFFICE;
  /** The terminal's capacity (ADR-0011, п. 18). */
  const CAPACITY = 1500;
  /** A derived face as the terminal takes it: its own snapshot is ~11 KB (ADR-0011, п. 16). */
  const FACE_BYTES = 11 * 1024;
  const REVOKE_LIMIT_MS = 5_000;
  /** How long the slow upload is watched. The whole one would take ~25 min per terminal. */
  const WINDOW_MS = 20_000;

  let e2e: E2eApp;
  let operator: E2eClient;
  let fleet: FakeIsapiFleet;
  let photoDir: string;
  let sampler: Sampler;
  let rounds: RoundLog;
  const deviceIds: string[] = [];
  /** Groups G0…G9; device i carries G(2i), G(2i+1), G(2i+2 mod 10) and the victims' group. */
  const groupIds: string[] = [];
  let victimsGroupId: string;
  let movedDepartmentId: string;
  const victims: Array<{ id: string; terminalNo: number }> = [];

  // The derived face: the photo padded to the size a terminal gets — no decoding needed.
  const paddingDeriver: TerminalFaceDeriver = {
    available: true,
    derive: async (input, output) => {
      const original = new Uint8Array(await readFile(input));
      const face = new Uint8Array(Math.max(FACE_BYTES, original.byteLength));
      face.set(original);
      await writeFile(output, face);
      return 'ok';
    },
  };

  beforeAll(async () => {
    fleet = await FakeIsapiFleet.start(DEVICES);
    photoDir = await mkdtemp(join(tmpdir(), 'reflex-sync-load-'));
    e2e = await createE2eApp('device-sync-load', {
      durable: true,
      config: { photoStorageDir: photoDir },
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue({ backoffInitialMs: 0, backoffMaxMs: 0, lostAuditDelayMs: 60 * MINUTE, livenessIntervalMs: 60 * MINUTE, offlineGraceMs: 0 })
          .overrideProvider(TERMINAL_FACE_DERIVER)
          .useValue(paddingDeriver),
    });
    operator = await e2e.operator(['devices.manage', 'devices.view', 'personas.view', 'personas.delete', 'personas.bulk']);
    rounds = RoundLog.install(e2e.get(SyncRoundPreparer));
    sampler = new Sampler(e2e.get(AppConfigService).databaseUrl);

    for (let i = 0; i < DEVICES; i += 1) {
      const created = await operator.post<DeviceItem>('/devices', { name: `Проходная ${i + 1}` });
      expect(created.status).toBe(201);
      const device = fleet.devices[i]!;
      const connection = { host: '127.0.0.1', port: device.port, scheme: 'http', login: device.login, password: device.password };
      expect((await operator.put(`/devices/${created.body.id}/connection`, connection)).status).toBe(200);
      deviceIds.push(created.body.id);
    }
    await tick();
    await e2e.prisma.device.updateMany({ data: { adoptionState: 'adopted' } });
    await tick();
    await settled();

    const scheduleId = (
      await e2e.prisma.schedule.create({
        data: { name: 'Смена', intervals: { create: [{ weekday: 1, startMinute: 480, endMinute: 1200, slot: 1 }] } },
      })
    ).id;
    for (let g = 0; g < GROUPS; g += 1) {
      const onDevices = deviceIds.filter((_, i) => [2 * i, 2 * i + 1, (2 * i + 2) % GROUPS].includes(g));
      groupIds.push(await createGroup(`Группа ${g}`, 100 + g, onDevices, scheduleId));
    }
    victimsGroupId = await createGroup('Отзываемые', 100 + GROUPS, deviceIds, scheduleId);
    const officeGroupId = await createGroup('Офис', 101 + GROUPS, [], scheduleId);

    // Victims first, through the whole path, to be on every terminal before the load.
    const departmentId = (await e2e.prisma.department.create({ data: { name: 'Цех', parentId: null, depth: 0 } })).id;
    movedDepartmentId = (await e2e.prisma.department.create({ data: { name: 'Переводимые', parentId: null, depth: 0 } })).id;
    const victimIds = await seedPersonas(3, { departmentId, groupOf: () => victimsGroupId, first: 0 });
    await e2e.get(SyncTrigger).whenIdle();
    await fullRoundEverywhere();
    await settled();
    for (const id of victimIds) {
      const row = await e2e.prisma.persona.findUniqueOrThrow({ where: { id } });
      victims.push({ id, terminalNo: row.terminalNo });
      expect(await fleet.presence(String(row.terminalNo))).toEqual(Array(DEVICES).fill(true));
    }

    // The load itself — no signal (as an import): the rounds start when the test says.
    // G0 and G1 are the department the bulk operation moves (step 4).
    await seedPersonas(GROUPS * GROUP_SIZE, {
      departmentId,
      movedDepartment: (index) => Math.floor(index / GROUP_SIZE) < 2,
      groupOf: (index) => groupIds[Math.floor(index / GROUP_SIZE)]!,
      first: 3,
    });
    await seedPersonas(OFFICE, { departmentId, groupOf: () => officeGroupId, first: 3 + GROUPS * GROUP_SIZE });
    expect(await e2e.prisma.persona.count()).toBe(TOTAL + 3);
  }, 300_000);

  afterAll(async () => {
    await sampler?.close();
    await e2e?.close();
    await fleet?.stop();
    if (photoDir) await rm(photoDir, { recursive: true, force: true });
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  const settled = () => e2e.get(SyncTrigger).whenIdle();

  const runtimeDevices = (): Promise<RuntimeDevice[]> => e2e.get(DevicesRepository).findRuntimeDevices(e2e.prisma);

  /** The safety round, as every 5 minutes: a full reconcile on every device. */
  async function fullRoundEverywhere(): Promise<void> {
    e2e.get(SyncTrigger).maintain(await runtimeDevices(), Date.now() + 10 * MINUTE);
  }

  async function createGroup(name: string, slot: number, devices: readonly string[], scheduleId: string): Promise<string> {
    const group = await e2e.prisma.accessGroup.create({ data: { name, slot } });
    for (const deviceId of devices) await grantDeviceAccess(e2e.prisma, { accessGroupId: group.id, deviceId, scheduleId });
    return group.id;
  }

  /**
   * `count` people with a card and a photo each, a pin every other one, in
   * batches straight to the database. `first` numbers them across calls:
   * cards, pins and pictures are unique on a terminal.
   */
  async function seedPersonas(
    count: number,
    options: { departmentId: string; groupOf: (index: number) => string; movedDepartment?: (index: number) => boolean; first: number },
  ): Promise<string[]> {
    const cipher = e2e.get<PinCipher>(PIN_CIPHER);
    const ids: string[] = [];
    for (let start = 0; start < count; start += 500) {
      const batch = Array.from({ length: Math.min(500, count - start) }, (_, i) => start + i);
      const rows = batch.map((index) => {
        const n = options.first + index;
        const name = { lastName: `Фамилиянагрузки${n}`, firstName: 'Иван', middleName: 'Иванович' };
        return {
          id: randomUUID(),
          ...name,
          searchName: normalizePersonaName(name),
          departmentId: options.movedDepartment?.(index) ? movedDepartmentId : options.departmentId,
          accessGroupId: options.groupOf(index),
          n,
        };
      });
      await e2e.prisma.persona.createMany({ data: rows.map(({ n: _, ...row }) => row) });
      await e2e.prisma.personaCard.createMany({ data: rows.map((row) => ({ personaId: row.id, slot: 1, number: String(7_000_000_000 + row.n) })) });

      const photos = await Promise.all(
        rows.map(async (row) => {
          // `seed` gives 256 distinct pictures; the tail makes each person's face their own (one face — one person).
          const jpeg = concat(buildJpeg(480, 640, { seed: row.n }), new TextEncoder().encode(`face-${row.n}`));
          const sha256 = createHash('sha256').update(jpeg).digest('hex');
          const path = join(photoDir, photoRelativePath(sha256, { mime: 'image/jpeg' }));
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, jpeg);
          return { personaId: row.id, sha256, mimeType: 'image/jpeg', sizeBytes: jpeg.byteLength, width: 480, height: 640, hasPreview: false };
        }),
      );
      await e2e.prisma.personaPhoto.createMany({ data: photos });

      const pins = rows.filter((row) => row.n % 2 === 0).map((row) => {
        const pin = String(10_000_000 + row.n);
        const sealed = cipher.encrypt(row.id, pin);
        return {
          personaId: row.id,
          cipherNonce: new Uint8Array(sealed.nonce),
          cipherText: new Uint8Array(sealed.ciphertext),
          cipherTag: new Uint8Array(sealed.tag),
          keyId: sealed.keyId,
          lookupHmac: cipher.lookup(pin),
        };
      });
      await e2e.prisma.personaPin.createMany({ data: pins });
      ids.push(...rows.map((row) => row.id));
    }
    return ids;
  }

  /** Deletes the person through the API; how long until no terminal has them. */
  async function revoke(victim: { id: string; terminalNo: number }): Promise<number> {
    expect(await fleet.presence(String(victim.terminalNo))).toEqual(Array(DEVICES).fill(true));
    const started = performance.now();
    expect((await operator.delete(`/personas/${victim.id}`)).status).toBe(204);
    for (;;) {
      const elapsed = performance.now() - started;
      if ((await fleet.presence(String(victim.terminalNo))).every((present) => !present)) return elapsed;
      if (elapsed > 3 * REVOKE_LIMIT_MS) return elapsed;
      await Bun.sleep(20);
    }
  }

  /** Waits until every device has nothing left to do and the terminals hold what is desired. */
  async function converge(expectedUsers: readonly number[], limitMs: number): Promise<number> {
    const started = performance.now();
    let polls = 0;
    const done = (counts: readonly FleetCounts[]) =>
      counts.every((count, i) => count.users === expectedUsers[i] && count.faces === expectedUsers[i]);
    for (;;) {
      const counts = await fleet.counts();
      if (done(counts)) break;
      if (performance.now() - started > limitMs) throw new Error(`Not converged: ${JSON.stringify(counts)}`);
      if (process.env.SYNC_LOAD_DEBUG) console.log(`${((performance.now() - started) / 1000).toFixed(0)} s`, JSON.stringify(counts), rounds.count());
      // A round cut short by a transient refusal waits for its pause; the safety round, as in production.
      if (++polls % 10 === 0) await fullRoundEverywhere();
      await Bun.sleep(1_000);
    }
    const elapsed = performance.now() - started;
    await settled();
    return elapsed;
  }

  const perDevice = [0, 1, 2, 3, 4].map(() => 3 * GROUP_SIZE + 3);

  it('1. сверка и подготовка раунда на 5000 сотрудников', async () => {
    const sync = e2e.get(DeviceSyncRepository);
    const preparer = e2e.get(SyncRoundPreparer);
    const devices = await runtimeDevices();
    const device = devices.find((item) => item.id === deviceIds[0])!;
    const profile = deviceProfileOf(device).profile!;
    const all: SyncRequest = { reason: 'safety', scope: { kind: 'all' }, hot: [] };

    // Templates of the new groups are numbered by the first preparation.
    for (const id of deviceIds) await preparer.prepare(id, all);
    const fresh = await sync.reconcilePersonas(e2e.prisma, device.id, profile);
    expect(fresh).toHaveLength(3 * GROUP_SIZE);

    const reconcileFresh = await timed(20, () => sync.reconcilePersonas(e2e.prisma, device.id, profile));
    const someIds = fresh.slice(0, 500).map((item) => item.personaId);
    const targetedOne = await timed(20, () => sync.reconcilePersonas(e2e.prisma, device.id, profile, someIds.slice(0, 1)));
    const targeted500 = await timed(20, () => sync.reconcilePersonas(e2e.prisma, device.id, profile, someIds));
    const prepareFresh = await timed(20, () => preparer.prepare(device.id, all));
    const prepareFive = await timed(10, () => Promise.all(deviceIds.map((id) => preparer.prepare(id, all))));

    report('1. Сверка, 5000 сотрудников в системе, 1473 на устройстве, ничего не записано', {
      'сверка людей, полная (1470 расхождений)': reconcileFresh,
      'сверка людей, точечная, 1 сотрудник': targetedOne,
      'сверка людей, точечная, 500 сотрудников': targeted500,
      'подготовка раунда целиком (номера, шаблоны, люди, план)': prepareFresh,
      'подготовка раунда на 5 устройствах одновременно': prepareFive,
    });
    // Plan, «Сверка в SQL»: «на 5000 сотрудников — десятки мс на устройство».
    expect(reconcileFresh.median).toBeLessThan(100);
    expect(targetedOne.median).toBeLessThan(20);
  }, 120_000);

  it('2. первичная заливка на медленных терминалах; отзыв во время неё — ≤ 5 с на всех пяти', async () => {
    await fleet.setSlow(true);
    sampler.start('заливка, медленные терминалы');
    rounds.phase('заливка, медленные терминалы');
    const before = await fleet.counts();
    await fullRoundEverywhere();
    const started = performance.now();

    await Bun.sleep(WINDOW_MS / 2);
    const firstRevoke = await revoke(victims[0]!);
    await Bun.sleep(WINDOW_MS / 2);
    const secondRevoke = await revoke(victims[1]!);
    const elapsed = performance.now() - started;
    const after = await fleet.counts();
    sampler.stop();

    const people = after.map((count, i) => count.users - before[i]!.users);
    const faces = after.map((count, i) => count.faces - before[i]!.faces);
    const rate = people.reduce((sum, value) => sum + value, 0) / DEVICES / (elapsed / 1000);
    console.log(
      [
        '2. Первичная заливка, медленные терминалы',
        `   за ${(elapsed / 1000).toFixed(1)} с записано людей по устройствам: ${people.join(', ')}; лиц: ${faces.join(', ')}`,
        `   ${rate.toFixed(2)} чел./с на устройство → 1473 человека ≈ ${(1473 / rate / 60).toFixed(0)} мин (устройства параллельно)`,
        `   отзыв во время заливки: ${firstRevoke.toFixed(0)} мс, ${secondRevoke.toFixed(0)} мс`,
        rounds.summary('заливка, медленные терминалы'),
        sampler.summary('заливка, медленные терминалы'),
      ].join('\n'),
    );
    expect(firstRevoke).toBeLessThanOrEqual(REVOKE_LIMIT_MS);
    expect(secondRevoke).toBeLessThanOrEqual(REVOKE_LIMIT_MS);
    // The upload was still going: the revocations did not wait for it.
    expect(after.every((count) => count.users < 3 * GROUP_SIZE)).toBe(true);
  }, 120_000);

  it('3. та же заливка до конца на быстрых терминалах — потолок сервера', async () => {
    await fleet.setSlow(false);
    sampler.start('заливка, быстрые терминалы');
    rounds.phase('заливка, быстрые терминалы');
    const before = await fleet.counts();
    const expected = perDevice.map((count) => count - 2);
    const elapsed = await converge(expected, 20 * MINUTE);
    sampler.stop();

    const written = expected.reduce((sum, value, i) => sum + value - before[i]!.users, 0);
    console.log(
      [
        '3. Заливка до конца, быстрые терминалы (время — только сервер и БД)',
        `   ${written} человек с картой и лицом на 5 устройств за ${(elapsed / 1000).toFixed(1)} с — ${(written / (elapsed / 1000)).toFixed(0)} чел./с на все`,
        rounds.summary('заливка, быстрые терминалы'),
        sampler.summary('заливка, быстрые терминалы'),
      ].join('\n'),
    );
    expect(await e2e.prisma.devicePersona.count({ where: { errorClass: { not: null } } })).toBe(0);
    for (const count of await fleet.counts()) expect(count.users).toBeLessThanOrEqual(CAPACITY);

    // The converged reconcile: what every safety round and every signal costs.
    const sync = e2e.get(DeviceSyncRepository);
    const device = (await runtimeDevices()).find((item) => item.id === deviceIds[0])!;
    const profile = deviceProfileOf(device).profile!;
    expect(await sync.reconcilePersonas(e2e.prisma, device.id, profile)).toEqual([]);
    const converged = await timed(20, () => sync.reconcilePersonas(e2e.prisma, device.id, profile));
    const prepare = await timed(20, () => e2e.get(SyncRoundPreparer).prepare(device.id, { reason: 'safety', scope: { kind: 'all' }, hot: [] }));
    report('   Сверка на сошедшемся устройстве (1471 записан)', {
      'сверка людей, полная (0 расхождений)': converged,
      'подготовка раунда целиком': prepare,
    });
    expect(converged.median).toBeLessThan(100);
  }, 25 * MINUTE);

  it('4. массовая смена группы у 980; отзыв за очередью изменений — ≤ 5 с', async () => {
    const sync = e2e.get(DeviceSyncRepository);
    const [first, last] = [deviceIds[0]!, deviceIds[DEVICES - 1]!];
    // G0 and G1 → a new group on device 0 only: 980 changes there (the number
    // of people stays), and G0's 490 leave device 4 — one deletion batch.
    const target = await e2e.prisma.accessGroup.create({ data: { name: 'Новая смена', slot: 102 + GROUPS } });
    const schedule = await e2e.prisma.schedule.create({
      data: { name: 'Новая смена', intervals: { create: [{ weekday: 2, startMinute: 480, endMinute: 1200, slot: 1 }] } },
    });
    await grantDeviceAccess(e2e.prisma, { accessGroupId: target.id, deviceId: first, scheduleId: schedule.id });
    const moved = await e2e.prisma.persona.findMany({ where: { departmentId: movedDepartmentId }, select: { terminalNo: true } });
    expect(moved).toHaveLength(2 * GROUP_SIZE);
    const g0OnLast = Object.keys(await fleet.templates(DEVICES - 1)).filter((no) => moved.some((item) => String(item.terminalNo) === no));
    expect(g0OnLast).toHaveLength(GROUP_SIZE);

    await fleet.setSlow(true);
    sampler.start('массовая смена группы');
    rounds.phase('массовая смена группы');
    const conditions: BulkCondition[] = [{ join: 'and', negate: false, field: 'department', ids: [movedDepartmentId], withDescendants: false }];
    const operation = { kind: 'accessGroup' as const, accessGroupId: target.id };
    const preview = await operator.post<BulkPreview>('/personas/bulk/preview', { conditions, operation });
    expect(preview.body.affectedCount).toBe(2 * GROUP_SIZE);
    const started = performance.now();
    const applied = await operator.post<BulkApplyResult>('/personas/bulk/update', {
      conditions,
      operation,
      today: preview.body.today,
      fingerprint: preview.body.fingerprint,
    });
    const applyMs = performance.now() - started;
    expect(applied.status).toBe(200);

    // Device 4: G0 left it — the deletion batch.
    let deletedMs = 0;
    for (;;) {
      const left = Object.keys(await fleet.templates(DEVICES - 1)).filter((no) => g0OnLast.includes(no));
      deletedMs = performance.now() - started;
      if (left.length === 0 || deletedMs > 60_000) break;
      await Bun.sleep(50);
    }

    // Device 0: the changes go one by one; a revocation comes behind them.
    const targetNo = String((await e2e.prisma.deviceTemplate.findFirstOrThrow({ where: { deviceId: first, accessGroupId: target.id } })).templateNo);
    const movedNos = new Set(moved.map((item) => String(item.terminalNo)));
    const onTarget = async () => Object.entries(await fleet.templates(0)).filter(([no, template]) => movedNos.has(no) && template === targetNo).length;
    await Bun.sleep(3_000);
    const revokeMs = await revoke(victims[2]!);
    await Bun.sleep(WINDOW_MS - 3_000);
    const changedMs = performance.now() - started;
    const changed = await onTarget();
    const divergentPrepare = await timed(5, async () => {
      const device = (await runtimeDevices()).find((item) => item.id === first)!;
      return sync.reconcilePersonas(e2e.prisma, first, deviceProfileOf(device).profile!);
    });
    sampler.stop();

    const rate = changed / (changedMs / 1000);
    console.log(
      [
        `4. Массовая смена группы у ${2 * GROUP_SIZE} сотрудников`,
        `   POST /personas/bulk/update: ${applyMs.toFixed(0)} мс`,
        `   устройство 5: ${GROUP_SIZE} человек стёрты пакетом через ${deletedMs.toFixed(0)} мс после запроса`,
        `   устройство 1: за ${(changedMs / 1000).toFixed(1)} с переписано ${changed} из ${2 * GROUP_SIZE} — ${rate.toFixed(2)} чел./с → все ≈ ${(((2 * GROUP_SIZE) / rate) / 60).toFixed(1)} мин`,
        `   отзыв за очередью изменений: ${revokeMs.toFixed(0)} мс`,
        `   сверка устройства 1 с ~${2 * GROUP_SIZE - changed} расхождениями: медиана ${divergentPrepare.median.toFixed(1)} мс, p95 ${divergentPrepare.p95.toFixed(1)} мс`,
        rounds.summary('массовая смена группы'),
        sampler.summary('массовая смена группы'),
      ].join('\n'),
    );
    expect(deletedMs).toBeLessThanOrEqual(REVOKE_LIMIT_MS);
    expect(revokeMs).toBeLessThanOrEqual(REVOKE_LIMIT_MS);
    expect(changed).toBeGreaterThan(0);

    // The rest on quick terminals: everybody on the new template, nobody of G0 on device 4.
    await fleet.setSlow(false);
    const expected = perDevice.map((count, i) => count - 3 - (i === DEVICES - 1 ? GROUP_SIZE : 0));
    await converge(expected, 5 * MINUTE);
    expect(await onTarget()).toBe(2 * GROUP_SIZE);
    expect(await e2e.prisma.devicePersona.count({ where: { deviceId: last } })).toBe(expected[DEVICES - 1]!);
    expect(await e2e.prisma.devicePersona.count({ where: { errorClass: { not: null } } })).toBe(0);
  }, 10 * MINUTE);

  it('итог: память процесса и соединения с БД', () => {
    console.log(sampler.totals());
  });
});

type Stats = { median: number; p95: number; max: number; count: number };

async function timed(times: number, run: () => Promise<unknown>): Promise<Stats> {
  await run(); // warm
  const durations: number[] = [];
  for (let i = 0; i < times; i += 1) {
    const started = performance.now();
    await run();
    durations.push(performance.now() - started);
  }
  return stats(durations);
}

function stats(values: readonly number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return { median: at(0.5), p95: at(0.95), max: sorted.at(-1) ?? 0, count: sorted.length };
}

function formatStats(value: Stats): string {
  return `медиана ${value.median.toFixed(1)} мс, p95 ${value.p95.toFixed(1)} мс, макс ${value.max.toFixed(1)} мс (${value.count})`;
}

function report(title: string, rows: Record<string, Stats>): void {
  console.log([title, ...Object.entries(rows).map(([name, value]) => `   ${name}: ${formatStats(value)}`)].join('\n'));
}

/** Every round preparation of the executor, by phase of the test and scope. */
class RoundLog {
  private current = '';
  private readonly entries: Array<{ phase: string; full: boolean; ms: number }> = [];

  static install(preparer: SyncRoundPreparer): RoundLog {
    const log = new RoundLog();
    const prepare = preparer.prepare.bind(preparer);
    preparer.prepare = async (deviceId, request, options) => {
      const started = performance.now();
      try {
        return await prepare(deviceId, request, options);
      } finally {
        if (log.current) log.entries.push({ phase: log.current, full: request.scope.kind === 'all', ms: performance.now() - started });
      }
    };
    return log;
  }

  count(): number {
    return this.entries.length;
  }

  phase(name: string): void {
    this.current = name;
  }

  summary(phase: string): string {
    const of = (full: boolean) => this.entries.filter((entry) => entry.phase === phase && entry.full === full).map((entry) => entry.ms);
    const full = of(true);
    const targeted = of(false);
    return [
      `   раундов: ${full.length + targeted.length}; подготовка полного — ${full.length ? formatStats(stats(full)) : '—'}`,
      `   подготовка точечного — ${targeted.length ? formatStats(stats(targeted)) : '—'}`,
    ].join('\n');
  }
}

/**
 * The process memory and the database connections, every 250 ms. The
 * connections are counted by Postgres (`pg_stat_activity`) through a client of
 * its own, not through the pool it measures: `busy` — running a query or
 * inside a transaction.
 */
class Sampler {
  private readonly sql: SQL;
  private timer: ReturnType<typeof setInterval> | null = null;
  private current = '';
  private readonly samples: Array<{ phase: string; rss: number; heap: number; busy: number; open: number }> = [];

  constructor(databaseUrl: string) {
    const url = new URL(databaseUrl);
    url.search = '';
    this.sql = new SQL({ url: url.toString(), max: 1 });
  }

  start(phase: string): void {
    this.current = phase;
    this.timer = setInterval(() => void this.sample(), 250);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async sample(): Promise<void> {
    const phase = this.current;
    const memory = process.memoryUsage();
    const [row] = (await this.sql`
      SELECT count(*)::int AS open, count(*) FILTER (WHERE state <> 'idle')::int AS busy
      FROM pg_stat_activity
      WHERE datname = current_database() AND backend_type = 'client backend' AND pid <> pg_backend_pid()`) as Array<{ open: number; busy: number }>;
    this.samples.push({ phase, rss: memory.rss, heap: memory.heapUsed, busy: row!.busy, open: row!.open });
  }

  summary(phase: string): string {
    const of = this.samples.filter((sample) => sample.phase === phase);
    return `   память: RSS до ${mb(Math.max(...of.map((s) => s.rss)))}, heap до ${mb(Math.max(...of.map((s) => s.heap)))}; соединения БД: занято до ${Math.max(...of.map((s) => s.busy))}, открыто до ${Math.max(...of.map((s) => s.open))} (${of.length} замеров)`;
  }

  totals(): string {
    const all = this.samples;
    return `Итог: RSS до ${mb(Math.max(...all.map((s) => s.rss)))}, heap до ${mb(Math.max(...all.map((s) => s.heap)))}; соединения БД: занято до ${Math.max(...all.map((s) => s.busy))}, открыто до ${Math.max(...all.map((s) => s.open))}`;
  }

  async close(): Promise<void> {
    this.stop();
    await this.sql.close();
  }
}

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(0)} МБ`;
}
