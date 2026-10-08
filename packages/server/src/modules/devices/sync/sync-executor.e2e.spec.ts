import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { Logger } from '@nestjs/common';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeviceItem, PersonaDetail, PersonaListPage, PhotoRejectionNotice, SaveDeviceConnectionDto } from '@reflex/shared';
import { zonesPayload } from '../../../testing/access-grants';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { buildJpeg } from '../../../testing/test-images';
import { TERMINAL_FACE_DERIVER, type TerminalFaceDeriver } from '../faces/terminal-face-deriver';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository } from '../devices.repository';
import { DeviceEvents } from '../events/device-events';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { SyncTrigger } from './sync-trigger';

const MINUTE = 60_000;
const USER_SET_UP = '/ISAPI/AccessControl/UserInfo/SetUp';

/**
 * Step 112: the whole path against the fake terminal — an operator's change →
 * `audit.committed` → the trigger → the executor → ISAPI → the terminal's
 * state (stage2 plan, «Синхронизация на терминал»). One device for the file;
 * each test has its own groups and people on it.
 */
describe('Синхронизация на терминал (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let operator: E2eClient;
  let deviceId: string;
  let departmentId: string;
  let scheduleId: string;
  let counter = 0;
  let photoDir: string;
  const copyingDeriver: TerminalFaceDeriver = {
    available: true,
    derive: async (input, output) => {
      await copyFile(input, output);
      return 'ok';
    },
  };

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-SYNC-0112' } });
    // Poll only: the stream is not what this file is about.
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    photoDir = await mkdtemp(join(tmpdir(), 'reflex-sync-photos-'));
    e2e = await createE2eApp('sync-executor', {
      config: { photoStorageDir: photoDir },
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          // No vips on the machine needed: the «derived» face is the uploaded JPEG itself.
          .overrideProvider(TERMINAL_FACE_DERIVER)
          .useValue(copyingDeriver),
    });
    operator = await e2e.operator([
      'devices.manage',
      'devices.view',
      'accessGroups.manage',
      'accessGroups.view',
      'personas.view',
      'personas.create',
      'personas.update',
      'personas.delete',
    ]);
    departmentId = (await e2e.prisma.department.create({ data: { name: 'Цех', parentId: null, depth: 0 } })).id;
    scheduleId = (
      await e2e.prisma.schedule.create({
        data: { name: 'Смена', intervals: { create: [{ weekday: 1, startMinute: 480, endMinute: 1200, slot: 1 }] } },
      })
    ).id;

    const created = await operator.post<DeviceItem>('/devices', { name: 'Проходная синхронизации' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    };
    expect((await operator.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);
    await tick();
    // Adoption itself is step 116.
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });
    await tick();
    await settled();
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
    if (photoDir) await rm(photoDir, { recursive: true, force: true });
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  /** Every round asked for has run — the continuations too. */
  const settled = () => e2e.get(SyncTrigger).whenIdle();

  async function createGroup(): Promise<string> {
    counter += 1;
    const res = await operator.post<{ id: string }>('/access-groups', {
      name: `Группа ${counter}`,
      zones: await zonesPayload(e2e.prisma, [{ deviceId, scheduleId }]),
    });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  function personaBody(accessGroupId: string, lastName: string) {
    return { lastName, firstName: 'Иван', middleName: '', personnelNumber: '', departmentId, accessGroupId, phone: '', note: '', validFrom: null, validUntil: null };
  }

  async function createPersona(accessGroupId: string, lastName: string): Promise<{ id: string; terminalNo: number }> {
    const res = await operator.post<{ id: string }>('/personas', personaBody(accessGroupId, lastName));
    expect(res.status).toBe(201);
    const row = await e2e.prisma.persona.findUniqueOrThrow({ where: { id: res.body.id } });
    return { id: row.id, terminalNo: row.terminalNo };
  }

  const onTerminal = (terminalNo: number) => fake.accessRights.user(String(terminalNo));
  const templateNoOf = async (accessGroupId: string) =>
    (await e2e.prisma.deviceTemplate.findFirstOrThrow({ where: { deviceId, accessGroupId } })).templateNo;

  it('создали сотрудника — он на терминале на шаблоне своей группы; сменили группу — переписан на новый', async () => {
    const office = await createGroup();
    const store = await createGroup();
    await settled();
    const persona = await createPersona(office, 'Создан');
    await settled();

    const officeNo = await templateNoOf(office);
    expect(onTerminal(persona.terminalNo)).toMatchObject({ name: 'Создан Иван', RightPlan: [{ doorNo: 1, planTemplateNo: String(officeNo) }] });
    expect(fake.accessRights.template(officeNo)).toMatchObject({ enable: true, weekPlanNo: officeNo });
    expect(fake.accessRights.weekPlan(officeNo)).toEqual([{ week: 'Monday', id: 1, beginTime: '08:00:00', endTime: '20:00:00' }]);

    const res = await operator.put(`/personas/${persona.id}`, personaBody(store, 'Создан'));
    expect(res.status).toBe(200);
    await settled();

    const storeNo = await templateNoOf(store);
    expect(storeNo).not.toBe(officeNo);
    expect(onTerminal(persona.terminalNo)!.RightPlan).toEqual([{ doorNo: 1, planTemplateNo: String(storeNo) }]);
    expect(await e2e.prisma.devicePersona.findUniqueOrThrow({ where: { deviceId_personaId: { deviceId, personaId: persona.id } } })).toMatchObject({
      appliedTemplateNo: storeNo,
      errorClass: null,
    });
  });

  it('удалили — стёрт с терминала; восстановили — залит заново', async () => {
    const group = await createGroup();
    const persona = await createPersona(group, 'Уволен');
    await settled();
    expect(onTerminal(persona.terminalNo)).toBeDefined();

    expect((await operator.delete(`/personas/${persona.id}`)).status).toBe(204);
    await settled();
    expect(onTerminal(persona.terminalNo)).toBeUndefined();
    expect(await e2e.prisma.devicePersona.count({ where: { deviceId, personaId: persona.id } })).toBe(0);

    expect((await operator.post(`/personas/${persona.id}/restore`, {})).status).toBe(200);
    await settled();
    expect(onTerminal(persona.terminalNo)).toMatchObject({ name: 'Уволен Иван' });
  });

  it('устройство убрали из группы — её люди стёрты, шаблон выключен, номер освобождён', async () => {
    const group = await createGroup();
    const persona = await createPersona(group, 'Групповой');
    await settled();
    const templateNo = await templateNoOf(group);

    const res = await operator.put(`/access-groups/${group}`, { name: `Группа без терминала ${counter}`, items: [] });
    expect(res.status).toBe(200);
    await settled();

    expect(onTerminal(persona.terminalNo)).toBeUndefined();
    expect(fake.accessRights.template(templateNo)).toMatchObject({ enable: false });
    expect(fake.accessRights.weekPlan(templateNo)).toEqual([]);
    expect(await e2e.prisma.deviceTemplate.count({ where: { deviceId, templateNo } })).toBe(0);
  });

  it('карта: выдали — на терминале как введена; перенесли от A к B — у B, без ошибок; отозвали — снята', async () => {
    const group = await createGroup();
    const a = await createPersona(group, 'Первый');
    const b = await createPersona(group, 'Второй');
    await settled();

    const issued = await operator.post<{ id: string }>(`/personas/${a.id}/cards`, { number: '0012 345 678' });
    expect(issued.status).toBe(201);
    await settled();
    // Spaces are the operator's grouping; leading zeros are the card (recon В9).
    expect(fake.accessRights.cardsOf(String(a.terminalNo))).toEqual(['0012345678']);

    // The operator moves the card: taken from A, given to B — two signals, one after the other.
    expect((await operator.delete(`/personas/${a.id}/cards/${issued.body.id}`)).status).toBe(204);
    expect((await operator.post(`/personas/${b.id}/cards`, { number: '0012345678' })).status).toBe(201);
    await settled();

    expect(fake.accessRights.cardHolder('0012345678')).toBe(String(b.terminalNo));
    const rows = await e2e.prisma.devicePersona.findMany({ where: { deviceId, personaId: { in: [a.id, b.id] } } });
    expect(rows.map((row) => row.errorClass)).toEqual([null, null]);

    const [card] = await e2e.prisma.personaCard.findMany({ where: { personaId: b.id } });
    expect((await operator.delete(`/personas/${b.id}/cards/${card!.id}`)).status).toBe(204);
    await settled();
    expect(fake.accessRights.cardHolder('0012345678')).toBeUndefined();
  });

  it('фото: загрузили — лицо на терминале; заменили — новое; «не лицо» — фото удалено, он на терминале без лица; новое фото — снова на терминале', async () => {
    const group = await createGroup();
    const persona = await createPersona(group, 'Лицов');
    await settled();
    const employeeNo = String(persona.terminalNo);
    const upload = (jpeg: Uint8Array) =>
      operator.raw(`/personas/${persona.id}/photo`, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: jpeg });
    const row = () => e2e.prisma.devicePersona.findUniqueOrThrow({ where: { deviceId_personaId: { deviceId, personaId: persona.id } } });

    const first = buildJpeg(480, 640, { seed: 1 });
    expect((await upload(first)).status).toBe(200);
    await settled();
    expect(fake.accessRights.faceOf(employeeNo)).toEqual(first);
    expect(await row()).toMatchObject({ appliedFaceKey: expect.stringMatching(/^[0-9a-f]{64}:\d+$/), errorClass: null });
    // The card shows the terminal took the photo.
    const accepted = await operator.get<PersonaDetail>(`/personas/${persona.id}`);
    expect(accepted.body.photo?.terminalCheck).toEqual({ verdict: 'accepted', checkedAt: expect.any(String) });

    const second = buildJpeg(480, 640, { seed: 2 });
    expect((await upload(second)).status).toBe(200);
    await settled();
    expect(fake.accessRights.faceOf(employeeNo)).toEqual(second);

    // Recon В10: a picture without a face is SubpicAnalysisModelingError — class a at the person.
    const noFace = buildJpeg(480, 640, { seed: 3 });
    fake.accessRights.markNotAFace(noFace);
    expect((await upload(noFace)).status).toBe(200);
    await settled();
    expect(onTerminal(persona.terminalNo)).toBeDefined();
    expect(fake.accessRights.faceOf(employeeNo)).toBeUndefined();
    // A plain refusal deletes the photo (ADR-0019, п. 71): the card says why, the list filter and a
    // fresh notice find the person; one journal entry. Nothing left to write — the error is gone.
    const discarded = await operator.get<PersonaDetail>(`/personas/${persona.id}`);
    expect(discarded.body.photo).toBeNull();
    expect(discarded.body.photoDiscard).toEqual({
      discardedAt: expect.any(String),
      reason: 'noFace',
      code: 'SubpicAnalysisModelingError',
      deviceId,
      deviceName: expect.any(String),
    });
    const unfit = await operator.get<PersonaListPage>('/personas', { photo: 'rejected' });
    expect(unfit.body.items.map((item) => item.id)).toEqual([persona.id]);
    expect(unfit.body.items[0]).toMatchObject({ photoVerdict: 'rejected', photoThumbUrl: null });
    const notices = await operator.get<PhotoRejectionNotice[]>('/personas/photo-rejections');
    expect(notices.body).toEqual([
      expect.objectContaining({ personaId: persona.id, fio: expect.stringMatching(/^Лицов/), reason: 'noFace', deviceId, photoRemoved: true }),
    ]);
    const entries = await e2e.prisma.event.findMany({ where: { personaId: persona.id, type: 'persona.photoDiscarded' } });
    expect(entries).toHaveLength(1);
    expect(await row()).toMatchObject({ appliedFaceKey: null, errorClass: null });

    // A new photo clears the reason and goes to the terminal.
    expect((await upload(first)).status).toBe(200);
    await settled();
    expect(fake.accessRights.faceOf(employeeNo)).toEqual(first);
    expect((await operator.get<PersonaDetail>(`/personas/${persona.id}`)).body.photoDiscard).toBeNull();
  });

  it('пин: назначили — на терминале; терминал был занят — пин ни в логах, ни в консоли; сбросили — снят', async () => {
    const group = await createGroup();
    const persona = await createPersona(group, 'Пинов');
    await settled();
    const employeeNo = String(persona.terminalNo);
    // A test value, not a real pin. Eight digits: four could turn up by chance in a uuid or a hash.
    const pin = '73920416';

    // Every log line of the server and anything printed while the pin travels.
    const lines: string[] = [];
    const record = (...args: unknown[]) => void lines.push(args.map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack}` : String(arg))).join(' '));
    Logger.overrideLogger({ log: record, error: record, warn: record, debug: record, verbose: record, fatal: record });
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) => spyOn(console, method).mockImplementation(record));
    // Busy once, then the connection dropped after the write — the transient
    // and the unknown-outcome paths both go through the logs, if anything does.
    fake.inject({ kind: 'busy' }, { method: 'PUT', path: USER_SET_UP, times: 1 });
    fake.inject({ kind: 'drop' }, { method: 'PUT', path: USER_SET_UP, times: 1 });
    try {
      expect((await operator.put(`/personas/${persona.id}/pin`, { pin })).status).toBe(204);
      await settled();
      // The executor's backoff after the refusals: the next round is the trigger's.
      const until = Date.now() + 10_000;
      while (onTerminal(persona.terminalNo)?.password !== pin && Date.now() < until) {
        await Bun.sleep(50);
        await settled();
      }
    } finally {
      fake.clearFaults();
      for (const spy of consoleSpies) spy.mockRestore();
      Logger.overrideLogger(false);
    }

    expect(onTerminal(persona.terminalNo)?.password === pin).toBe(true);
    expect(fake.journal.some((entry) => entry.fault === 'busy')).toBe(true);
    expect(lines.some((line) => line.includes(pin))).toBe(false);
    expect(
      await e2e.prisma.devicePersona.findUniqueOrThrow({ where: { deviceId_personaId: { deviceId, personaId: persona.id } } }),
    ).toMatchObject({ errorClass: null });

    expect((await operator.delete(`/personas/${persona.id}/pin`)).status).toBe(204);
    await settled();
    expect(fake.accessRights.user(employeeNo)?.password).toBe('');
  }, 30_000);

  it('отзыв доступа доходит до терминала за ≤ 5 с даже во время заливки', async () => {
    const group = await createGroup();
    const victim = await createPersona(group, 'Отзываемый');
    await settled();
    expect(onTerminal(victim.terminalNo)).toBeDefined();

    // 40 people at once without a signal (as an import would), and a slow terminal:
    // ~6 s of uploading, one person per request.
    const before = fake.accessRights.users.length;
    await e2e.prisma.persona.createMany({
      data: Array.from({ length: 40 }, (_, i) => ({
        lastName: `Заливка${i}`,
        firstName: 'Иван',
        searchName: `заливка${i} иван`,
        departmentId,
        accessGroupId: group,
      })),
    });
    fake.inject({ kind: 'delay', ms: 150 }, { method: 'PUT', path: USER_SET_UP });
    try {
      const devices = await e2e.get(DevicesRepository).findRuntimeDevices(e2e.prisma);
      // The safety round: a full reconcile, as every 5 minutes.
      e2e.get(SyncTrigger).maintain(devices, Date.now() + 10 * MINUTE);
      while (fake.accessRights.users.length < before + 3) await Bun.sleep(20);

      expect((await operator.delete(`/personas/${victim.id}`)).status).toBe(204);
      const revokedAt = Date.now();
      while (onTerminal(victim.terminalNo) !== undefined && Date.now() - revokedAt < 10_000) await Bun.sleep(20);
      const elapsed = Date.now() - revokedAt;

      expect(onTerminal(victim.terminalNo)).toBeUndefined();
      expect(elapsed).toBeLessThanOrEqual(5_000);
      // The upload was still going: the revocation did not wait for it.
      expect(fake.accessRights.users.length).toBeLessThan(before - 1 + 40);
    } finally {
      await settled();
      fake.clearFaults();
    }
    expect(fake.accessRights.users.length).toBe(before - 1 + 40);
  }, 30_000);
});
