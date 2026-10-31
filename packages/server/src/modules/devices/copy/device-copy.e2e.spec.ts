import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type {
  CopyDeviceDto,
  DeviceItem,
  ErrorResponse,
  SaveDeviceConnectionDto,
  SaveDeviceSettingsDto,
} from '@reflex/shared';
import { zonesPayload } from '../../../testing/access-grants';
import { addCatalogModel, SECOND_TEST_MODEL } from '../../../testing/catalog-model';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { effectiveGrantsSql } from '../../access-groups/effective-grants.sql';
import { DeviceConnections } from '../connection/device-connections';
import { DEVICE_SECRET_CIPHER, type DeviceSecretCipher } from '../credentials/device-secret-cipher';
import { DeviceEvents } from '../events/device-events';
import { DevicePassagePhotos } from '../events/device-passage-photos';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DeviceTerminalSettings } from '../settings/device-terminal-settings';

const MINUTE = 60_000;

/** The source's settings — each differs from the fake terminal as it comes (beforeEach). */
const SOURCE_SETTINGS: SaveDeviceSettingsDto = {
  showName: false,
  verifyMode: 'face',
  language: 'English',
  faceDistance: '1.5',
  door: { openDuration: 5, alarmTimeout: 40, doorSensor: 'normallyOpen', exitButton: 'normallyOpen', lock: 'normallyOpen' },
  face: {
    antiSpoofing: false,
    antiSpoofingLevel: 'professional',
    pitch: 30,
    yaw: 60,
    qualityScore: 10,
    qualityThreshold1: 20,
    matchThreshold1: 90,
    matchThresholdN: 95,
    recognitionTimeout: 5,
  },
  eco: { enabled: false, changeThreshold: 6, matchThreshold1: 80, matchThresholdN: 81, maskMatchThreshold1: 82, maskMatchThresholdN: 83 },
  mask: { enabled: false, noMaskStrategy: 'tipsAndNotOpenDoor', matchThreshold1: 84, matchThresholdN: 85 },
  passagePhotos: true,
};

/**
 * Copy of a device: a second terminal set up like the first. The copy has
 * its own name, address and (if given) password; the rest is the source's.
 * Nothing reaches the new terminal before adoption — after it, the runtime
 * brings the terminal to the copied settings. One fake terminal for the file:
 * the source is configured on it, then moved off so the copy can take it.
 */
describe('Копия устройства (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  let scheduleId: string;

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-COPY-0001' } });
    // Poll only: the stream is not what this file checks.
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('device-copy', {
      override: (builder) => builder.overrideProvider(DEVICE_CONNECTION_SETTINGS).useValue(connectionSettings),
    });
    manager = await e2e.operator(['devices.view', 'devices.manage', 'accessGroups.manage']);
    scheduleId = (
      await e2e.prisma.schedule.create({
        data: { name: 'Смена копии', intervals: { create: [{ weekday: 1, startMinute: 480, endMinute: 1200, slot: 1 }] } },
      })
    ).id;
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  beforeEach(async () => {
    // Earlier tests' devices leave the runtime, the fake terminal and their addresses.
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null, host: null } });
    await tick();
    fake.resetDoorParam();
    fake.setCardReaderConfig({ defaultVerifyMode: 'cardOrfaceOrPw' });
    fake.setLanguage('Russian');
    fake.setAcsConfig({ showName: true, uploadVerificationPic: false, saveVerificationPic: false });
    fake.clearJournal();
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
    await e2e.get(DevicePassagePhotos).whenIdle();
    await e2e.get(DeviceTerminalSettings).whenIdle();
  }

  let counter = 0;
  /**
   * A configured device: on the fake, adopted, its settings saved through the
   * API, in an access group, sensor passage confirmation. Then moved off the
   * fake (another address, disabled) — the copy takes the terminal.
   */
  async function configuredSource(): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', {
      name: `Образец ${counter}`,
      passageConfirmation: 'doorSensor',
      passageKind: 'turnstile',
    });
    expect(created.status).toBe(201);
    const id = created.body.id;
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    };
    expect((await manager.put(`/devices/${id}/connection`, connection)).status).toBe(200);
    await tick();
    await e2e.prisma.device.update({ where: { id }, data: { adoptionState: 'adopted' } });
    await tick();
    expect((await manager.put(`/devices/${id}/settings`, SOURCE_SETTINGS)).status).toBe(200);
    const zones = await zonesPayload(e2e.prisma, [{ deviceId: id, scheduleId }]);
    const group = await manager.post('/access-groups', { name: `Группа образца ${counter}`, zones });
    expect(group.status).toBe(201);

    await e2e.prisma.device.update({ where: { id }, data: { host: '127.0.0.9', enabled: false, serialNumber: null } });
    await tick();
    // The fake back as it came: the copy must be the one to change it.
    fake.resetDoorParam();
    fake.setCardReaderConfig({ defaultVerifyMode: 'cardOrfaceOrPw' });
    fake.setLanguage('Russian');
    fake.setAcsConfig({ showName: true, uploadVerificationPic: false, saveVerificationPic: false });
    fake.clearJournal();
    return (await manager.get<DeviceItem>(`/devices/${id}`)).body;
  }

  function copyDto(overrides: Partial<CopyDeviceDto> = {}): CopyDeviceDto {
    counter += 1;
    return { name: `Копия ${counter}`, host: '127.0.0.1', password: '', accessGroups: true, ...overrides };
  }

  const copy = (sourceId: string, dto: CopyDeviceDto, client: E2eClient = manager) =>
    client.post<DeviceItem>(`/devices/${sourceId}/copy`, dto);

  it('копия — новое устройство: своё название и адрес; логин, режим прохода, протокол, порт и кадры — образца', async () => {
    const source = await configuredSource();

    const res = await copy(source.id, copyDto({ name: 'Проходная 2' }));

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: 'Проходная 2',
      host: '127.0.0.1',
      login: fake.credentials.login,
      port: fake.port,
      scheme: 'http',
      passageConfirmation: 'doorSensor',
      passageKind: 'turnstile',
      passagePhotos: true,
      configured: true,
      hasPassword: true,
      enabled: true,
      adoptionState: 'new',
      certificateFingerprint: null,
      serialNumber: null,
      accessGroupCount: 1,
    });
    expect(res.body.id).not.toBe(source.id);
    // The source stays as it was.
    expect((await manager.get<DeviceItem>(`/devices/${source.id}`)).body).toEqual(source);
  });

  it('параметры двери и терминала — копией строк образца', async () => {
    const source = await configuredSource();

    const { body: copied } = await copy(source.id, copyDto());

    const [sourceSettings, copySettings] = await Promise.all(
      [source.id, copied.id].map((deviceId) => e2e.prisma.deviceSettings.findUniqueOrThrow({ where: { deviceId } })),
    );
    const { deviceId: _s, updatedAt: _su, ...expected } = sourceSettings!;
    const { deviceId: _c, updatedAt: _cu, ...actual } = copySettings!;
    expect(actual).toEqual(expected);
    expect(actual.verifyMode).toBe('face');
    const door = await e2e.prisma.deviceDoorSettings.findFirstOrThrow({ where: { deviceId: copied.id } });
    expect(door).toMatchObject({ openDuration: 5, alarmTimeout: 40, doorSensor: 'normallyOpen', exitButton: 'normallyOpen', lockContact: 'normallyOpen' });
  });

  it('группы доступа — те же, с теми же расписаниями; без флага — ни в одной', async () => {
    const source = await configuredSource();

    const { body: withGroups } = await copy(source.id, copyDto());
    const { body: withoutGroups } = await copy(source.id, copyDto({ host: '127.0.0.3', accessGroups: false }));

    const items = (deviceId: string) =>
      e2e.prisma.$queryRaw<Array<{ accessGroupId: string; scheduleId: string }>>`
        SELECT g.access_group_id AS "accessGroupId", g.schedule_id AS "scheduleId"
        FROM (${effectiveGrantsSql({ deviceId })}) g ORDER BY 1`;
    expect(await items(withGroups.id)).toEqual(await items(source.id));
    expect(await items(withGroups.id)).toEqual([expect.objectContaining({ scheduleId })]);
    expect(await items(withoutGroups.id)).toEqual([]);
  });

  it('копия устройства встаёт в ту же зону и в те же выбранные двери', async () => {
    const source = await configuredSource();
    const outer = await e2e.prisma.territory.create({ data: { name: `Улица копии ${counter}` } });
    const placed = await e2e.prisma.device.update({
      where: { id: source.id },
      data: { outerTerritoryId: outer.id, terminalDirection: 'in', buttonDirection: 'out' },
    });
    // Вторая группа — «все двери зоны»: копию она пускает и без строки дверей.
    const allDoors = await manager.post<{ id: string }>('/access-groups', {
      name: `Вся зона образца ${counter}`,
      zones: [{ territoryId: placed.territoryId, scheduleId, allDoors: true }],
    });
    expect(allDoors.status).toBe(201);

    const { body: copied } = await copy(source.id, copyDto());

    const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: copied.id } });
    expect(row).toMatchObject({
      territoryId: placed.territoryId,
      outerTerritoryId: outer.id,
      terminalDirection: 'in',
      buttonDirection: 'out',
    });
    const doors = (deviceId: string) =>
      e2e.prisma.accessGroupZoneDoor.findMany({ where: { deviceId }, select: { accessGroupId: true, territoryId: true } });
    expect(await doors(copied.id)).toEqual(await doors(source.id));
    expect(await doors(copied.id)).toHaveLength(1);
    const groups = await e2e.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT g.access_group_id AS id FROM (${effectiveGrantsSql({ deviceId: copied.id })}) g`;
    expect(groups.map((group) => group.id)).toContain(allDoors.body.id);
    expect(groups).toHaveLength(2);
  });

  it('пустой пароль — тот же, что у образца; заданный — свой', async () => {
    const source = await configuredSource();
    const cipher = e2e.get<DeviceSecretCipher>(DEVICE_SECRET_CIPHER);
    const passwordOf = async (id: string) => {
      const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id } });
      return cipher.decrypt(id, {
        nonce: row.passwordNonce!,
        ciphertext: row.passwordCipher!,
        tag: row.passwordTag!,
        keyId: row.passwordKeyId!,
      });
    };

    const { body: same } = await copy(source.id, copyDto());
    const { body: own } = await copy(source.id, copyDto({ host: '127.0.0.3', password: 'другой-пароль' }));

    expect(await passwordOf(same.id)).toBe(fake.credentials.password);
    expect(await passwordOf(own.id)).toBe('другой-пароль');
  });

  it('журнал — как при создании руками: создание, подключение, настройки, каждая группа', async () => {
    const source = await configuredSource();

    const { body: copied } = await copy(source.id, copyDto({ name: 'Проходная журнала' }));

    const types = (await e2e.prisma.event.findMany({ where: { deviceId: copied.id, type: { not: null } } })).map((event) => event.type);
    expect(types.sort()).toEqual(['device.connectionChanged', 'device.created', 'device.placementChanged', 'device.settingsChanged']);
    const [groupId] = (await e2e.prisma.accessGroupZoneDoor.findMany({ where: { deviceId: copied.id } })).map((item) => item.accessGroupId);
    const groupEvents = await e2e.prisma.event.findMany({ where: { type: 'accessGroup.updated', accessGroupId: groupId } });
    expect(groupEvents.length).toBeGreaterThanOrEqual(1);
  });

  it('под капотом: до принятия терминал не трогается, после — получает параметры образца', async () => {
    const source = await configuredSource();
    const { body: copied } = await copy(source.id, copyDto());

    await tick();
    expect(e2e.get(DeviceConnections).onlineSince(copied.id)).not.toBeNull();
    // A new device: nothing written to the terminal.
    expect(fake.journal.filter((record) => record.method === 'PUT' && record.auth === 'ok')).toHaveLength(0);
    expect(fake.language).toBe('Russian');

    await e2e.prisma.device.update({ where: { id: copied.id }, data: { adoptionState: 'adopted' } });
    await tick();

    expect(fake.doorParam('openDuration')).toBe('5');
    // Датчик НО — alwaysClose: у датчика названия терминала обратные (разведка В21).
    expect(fake.doorParam('magneticType')).toBe('alwaysClose');
    expect(fake.cardReaderConfig.defaultVerifyMode).toBe('face');
    expect(fake.language).toBe('English');
    expect(fake.lockType).toBe('alwaysOpen');
    expect(fake.faceCompare('maxDistance')).toBe('1.5');
    expect(fake.acsConfig).toMatchObject({ showName: false, uploadVerificationPic: true });
    expect(fake.maskDetectionConfig).toEqual({ enable: false, noMaskStrategy: 'tipsAndNotOpenDoor' });
  });

  it('адрес образца или другого устройства — 409 по полю, ничего не создано', async () => {
    const source = await configuredSource();
    const before = await e2e.prisma.device.count();

    const sameAsSource = await copy(source.id, copyDto({ host: '127.0.0.9' }));
    const { body: other } = await copy(source.id, copyDto({ host: '127.0.0.4' }));
    const sameAsOther = await copy(source.id, copyDto({ host: '127.0.0.4' }));

    expect(sameAsSource.status).toBe(409);
    expect((sameAsSource.body as unknown as ErrorResponse).fieldErrors?.host).toBe(`Адрес 127.0.0.9 уже у устройства «${source.name}»`);
    expect(sameAsOther.status).toBe(409);
    expect((sameAsOther.body as unknown as ErrorResponse).fieldErrors?.host).toContain(other.name);
    expect(await e2e.prisma.device.count()).toBe(before + 1);
  });

  it('занятое название — 409 device.nameTaken по полю, ничего не создано', async () => {
    const source = await configuredSource();
    const before = await e2e.prisma.device.count();

    const res = await copy(source.id, copyDto({ name: source.name }));

    expect(res.status).toBe(409);
    expect((res.body as unknown as ErrorResponse).code).toBe('device.nameTaken');
    expect((res.body as unknown as ErrorResponse).fieldErrors?.name).toBeDefined();
    expect(await e2e.prisma.device.count()).toBe(before);
  });

  it('у образца нет пароля — пустой пароль копии отвергается по полю', async () => {
    const bare = await manager.post<DeviceItem>('/devices', { name: `Без пароля ${Date.now()}` });

    const res = await copy(bare.body.id, copyDto());

    expect(res.status).toBe(422);
    expect((res.body as unknown as ErrorResponse).code).toBe('device.passwordRequired');
    expect((res.body as unknown as ErrorResponse).fieldErrors?.password).toBeDefined();
  });

  it('без devices.manage — 403, даже с devices.view', async () => {
    const source = await configuredSource();
    const viewer = await e2e.operator(['devices.view']);

    const res = await copy(source.id, copyDto(), viewer);

    expect(res.status).toBe(403);
  });

  describe('модель копии (шаг 230, ADR-0046, п. 6)', () => {
    const retired = { ...SECOND_TEST_MODEL, key: 'test.retired-model', reportedModels: ['TEST-RETIRED'], addable: false };
    let removeModels: Array<() => void> = [];

    beforeAll(() => {
      removeModels = [addCatalogModel(), addCatalogModel(retired)];
    });

    afterAll(() => {
      for (const remove of removeModels) remove();
    });

    async function sourceOf(catalogModel: string): Promise<string> {
      counter += 1;
      const created = await manager.post<DeviceItem>('/devices', { name: `Образец модели ${counter}`, catalogModel });
      expect(created.status).toBe(201);
      return created.body.id;
    }

    it('копия берёт модель источника', async () => {
      const sourceId = await sourceOf(SECOND_TEST_MODEL.key);

      const res = await copy(sourceId, copyDto({ password: fake.credentials.password }));

      expect(res.status).toBe(201);
      expect(res.body.catalogModel).toBe(SECOND_TEST_MODEL.key);
    });

    it('источник снятой с поддержки модели — device.modelNotSupported, копии нет', async () => {
      const sourceId = await sourceOf(SECOND_TEST_MODEL.key);
      await e2e.prisma.device.update({ where: { id: sourceId }, data: { catalogModel: retired.key } });
      const dto = copyDto({ password: fake.credentials.password });

      const res = await copy(sourceId, dto);

      expect(res.body).toMatchObject({ code: 'device.modelNotSupported', params: { deviceId: sourceId, model: 'iFlow TEST-2' } });
      expect(await e2e.prisma.device.count({ where: { name: dto.name } })).toBe(0);
    });
  });
});
