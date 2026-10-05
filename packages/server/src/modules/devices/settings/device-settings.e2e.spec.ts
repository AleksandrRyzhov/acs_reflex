import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { DeviceItem, DeviceSettingsView, SaveDeviceConnectionDto, SaveDeviceSettingsDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository } from '../devices.repository';
import { DeviceEvents } from '../events/device-events';
import { DevicePassagePhotos } from '../events/device-passage-photos';
import { parseXml } from '../isapi/xml';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DeviceTerminalSettings } from './device-terminal-settings';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DOOR = '/ISAPI/AccessControl/Door/param/1';
const CARD_READER = '/ISAPI/AccessControl/CardReaderCfg/1?format=json';
const LANGUAGE = '/ISAPI/System/DeviceLanguage';
const ACS_CFG = '/ISAPI/AccessControl/AcsCfg?format=json';
const SETTINGS_PATHS = [DOOR, CARD_READER, LANGUAGE, ACS_CFG];

const NOTHING: SaveDeviceSettingsDto = {
  showName: null,
  verifyMode: null,
  language: null,
  door: { openDuration: null, alarmTimeout: null, doorSensor: null, exitButton: null },
};

const ALL: SaveDeviceSettingsDto = {
  showName: false,
  verifyMode: 'face',
  language: 'English',
  door: { openDuration: 5, alarmTimeout: 40, doorSensor: 'normallyOpen', exitButton: 'normallyOpen' },
};

/**
 * Step 121: door and terminal parameters against the fake terminal (stage2
 * plan, «Настройки»): read → compare → the whole object written only when it
 * differs, on saving, on connecting and hourly; the terminal's passwords go
 * back untouched; values the terminal does not offer are refused on saving.
 * One fake terminal for the file, no event stream.
 */
describe('Параметры двери и терминала (e2e)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;
  let viewer: E2eClient;

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-SETTINGS-0121' } });
    // Poll only: the stream is not this step's.
    fake.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    e2e = await createE2eApp('device-settings', {
      override: (builder) => builder.overrideProvider(DEVICE_CONNECTION_SETTINGS).useValue(connectionSettings),
    });
    manager = await e2e.operator(['devices.view', 'devices.manage']);
    viewer = await e2e.operator(['devices.view']);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  beforeEach(async () => {
    // Earlier tests' devices leave the runtime.
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
    await tick();
    // The terminal as it came (the samples), with passwords that must survive every write.
    fake.resetDoorParam();
    fake.setDoorParam({ superPassword: '81726354', stressPassword: '1357' });
    fake.setCardReaderConfig({ defaultVerifyMode: 'cardOrfaceOrPw' });
    fake.setLanguage('Russian');
    fake.setAcsConfig({ showName: true, uploadVerificationPic: false, saveVerificationPic: false });
    fake.clearJournal();
  });

  const terminalSettings = () => e2e.get(DeviceTerminalSettings);
  const runtimeDevices = () => e2e.get(DevicesRepository).findRuntimeDevices(e2e.prisma);

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
    await e2e.get(DevicePassagePhotos).whenIdle();
    await terminalSettings().whenIdle();
  }

  /** The settings' own tick at a later moment — the hourly check. */
  async function settingsTickAt(now: number): Promise<void> {
    terminalSettings().maintain(await runtimeDevices(), now);
    await terminalSettings().whenIdle();
  }

  const requests = (method: 'GET' | 'PUT', path: string) =>
    fake.journal.filter((record) => record.method === method && record.path === path && record.auth === 'ok');
  const settingsRequests = () => fake.journal.filter((record) => record.auth === 'ok' && SETTINGS_PATHS.includes(record.path));
  const journal = (deviceId: string) => e2e.prisma.event.findMany({ where: { type: 'device.settingsChanged', deviceId } });

  let counter = 0;
  /** Connected and (unless said otherwise) adopted. */
  async function device(options: { adopted?: boolean; connected?: boolean } = {}): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Параметры ${counter}` });
    expect(created.status).toBe(201);
    if (options.connected === false) return created.body;
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
      direction: 'in',
    };
    expect((await manager.put(`/devices/${created.body.id}/connection`, connection)).status).toBe(200);
    await tick();
    expect(e2e.get(DeviceConnections).onlineSince(created.body.id)).not.toBeNull();
    if (options.adopted ?? true) {
      await e2e.prisma.device.update({ where: { id: created.body.id }, data: { adoptionState: 'adopted' } });
      await tick();
    }
    fake.clearJournal();
    return created.body;
  }

  const save = (id: string, dto: SaveDeviceSettingsDto) => manager.put<DeviceSettingsView>(`/devices/${id}/settings`, dto);

  it('новое устройство: ничем не управляем, что умеет терминал — неизвестно', async () => {
    const created = await device({ connected: false });
    const res = await viewer.get<DeviceSettingsView>(`/devices/${created.id}/settings`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ settings: NOTHING, support: null, terminal: { checkedAt: null, writtenAt: null, error: null } });
  });

  it('не подключавшееся устройство не принимает управляемых значений; «не управляем» — без записи', async () => {
    const created = await device({ connected: false });
    const refused = await save(created.id, { ...NOTHING, door: { ...NOTHING.door, openDuration: 5 } });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: 'device.settingNotSupported', fieldErrors: { 'door.openDuration': expect.any(String) } });

    expect((await save(created.id, NOTHING)).status).toBe(200);
    expect(await journal(created.id)).toHaveLength(0);
    expect(await e2e.prisma.deviceSettings.count({ where: { deviceId: created.id } })).toBe(0);
  });

  it('что умеет терминал — из capabilities подключения', async () => {
    const created = await device();
    const res = await viewer.get<DeviceSettingsView>(`/devices/${created.id}/settings`);
    expect(res.body.support).toEqual({
      showName: true,
      verifyModes: ['face', 'card', 'Pw', 'cardOrFace', 'cardOrPw', 'faceOrPw', 'cardOrfaceOrPw', 'faceAndCard', 'faceAndPw', 'cardAndPw', 'faceAndCardAndPw'],
      languages: ['Russian', 'English', 'Kazak', 'Uzbek'],
      door: {
        openDuration: { min: 1, max: 255 },
        alarmTimeout: { min: 0, max: 255 },
        doorSensor: ['normallyClosed', 'normallyOpen'],
        exitButton: ['normallyClosed', 'normallyOpen'],
      },
    });
  });

  it('ничем не управляем — терминал не читается и не пишется', async () => {
    await device();
    await tick();
    await settingsTickAt(Date.now() + HOUR + MINUTE);
    expect(settingsRequests()).toHaveLength(0);
  });

  it('сохранение — журнал, терминал на следующем тике: весь объект, пароли двери не тронуты', async () => {
    const created = await device();
    const res = await save(created.id, ALL);
    expect(res.status).toBe(200);
    expect(res.body.settings).toEqual(ALL);
    const [entry] = await journal(created.id);
    expect(entry?.summary).toBe(`Изменены настройки устройства ${created.name}`);

    await tick();
    expect(fake.doorParam('openDuration')).toBe('5');
    expect(fake.doorParam('magneticAlarmTimeout')).toBe('40');
    expect(fake.doorParam('magneticType')).toBe('alwaysOpen');
    expect(fake.doorParam('openButtonType')).toBe('alwaysOpen');
    expect(fake.cardReaderConfig.defaultVerifyMode).toBe('face');
    expect(fake.language).toBe('English');
    expect(fake.acsConfig.showName).toBe(false);

    // The whole object went back: the passwords as they were, the fields we do not manage too.
    const [doorPut] = requests('PUT', DOOR);
    const written = parseXml(doorPut!.body);
    expect(written.childText('superPassword')).toBe('81726354');
    expect(written.childText('stressPassword')).toBe('1357');
    expect(written.childText('leaderCardOpenDuration')).toBe('10');
    expect(fake.doorParam('superPassword')).toBe('81726354');
    const [cardReaderPut] = requests('PUT', CARD_READER);
    expect(JSON.parse(new TextDecoder().decode(cardReaderPut!.body)).CardReaderCfg.faceMatchThreshold1).toBe(92);

    const status = (await viewer.get<DeviceSettingsView>(`/devices/${created.id}/settings`)).body.terminal;
    expect(status.error).toBeNull();
    expect(status.checkedAt).not.toBeNull();
    expect(status.writtenAt).not.toBeNull();
  });

  it('повтор того же — ни записи в БД, ни в журнале, ни на терминал', async () => {
    const created = await device();
    expect((await save(created.id, ALL)).status).toBe(200);
    await tick();
    fake.clearJournal();
    expect((await save(created.id, ALL)).status).toBe(200);
    await tick();
    expect(await journal(created.id)).toHaveLength(1);
    expect(settingsRequests()).toHaveLength(0);
  });

  it('совпадает на терминале — только чтение, записи нет', async () => {
    const created = await device();
    expect((await save(created.id, { ...NOTHING, showName: true, door: { ...NOTHING.door, openDuration: 3 } })).status).toBe(200);
    await tick();
    expect(requests('GET', DOOR)).toHaveLength(1);
    expect(requests('GET', ACS_CFG)).toHaveLength(1);
    expect(requests('PUT', DOOR)).toHaveLength(0);
    expect(requests('PUT', ACS_CFG)).toHaveLength(0);
    // Not managed — not even read.
    expect(requests('GET', CARD_READER)).toHaveLength(0);
    expect(requests('GET', LANGUAGE)).toHaveLength(0);
  });

  it('изменили на терминале — сервер возвращает через час, не раньше', async () => {
    const created = await device();
    expect((await save(created.id, { ...NOTHING, door: { ...NOTHING.door, openDuration: 7 } })).status).toBe(200);
    await tick();
    fake.setDoorParam({ openDuration: '20' });
    fake.clearJournal();

    await tick();
    expect(settingsRequests()).toHaveLength(0);
    expect(fake.doorParam('openDuration')).toBe('20');

    await settingsTickAt(Date.now() + HOUR + MINUTE);
    expect(fake.doorParam('openDuration')).toBe('7');
    expect(fake.doorParam('superPassword')).toBe('81726354');
  });

  it('при подключении — сверка заново', async () => {
    const created = await device();
    expect((await save(created.id, { ...NOTHING, verifyMode: 'card' })).status).toBe(200);
    await tick();
    fake.setCardReaderConfig({ defaultVerifyMode: 'cardOrfaceOrPw' });

    // Out of the runtime and back: a new connection.
    await e2e.prisma.device.update({ where: { id: created.id }, data: { enabled: false } });
    await tick();
    await e2e.prisma.device.update({ where: { id: created.id }, data: { enabled: true } });
    await tick();
    await tick();
    expect(fake.cardReaderConfig.defaultVerifyMode).toBe('card');
  });

  it('«не управляем» после выбора — терминал остаётся как есть', async () => {
    const created = await device();
    expect((await save(created.id, { ...NOTHING, language: 'English' })).status).toBe(200);
    await tick();
    expect(fake.language).toBe('English');
    expect((await save(created.id, NOTHING)).status).toBe(200);
    expect(await journal(created.id)).toHaveLength(2);
    fake.setLanguage('Kazak');
    fake.clearJournal();
    await tick();
    await settingsTickAt(Date.now() + HOUR + MINUTE);
    expect(fake.language).toBe('Kazak');
    expect(settingsRequests()).toHaveLength(0);
  });

  it('непринятое устройство не трогается', async () => {
    const created = await device({ adopted: false });
    expect((await save(created.id, { ...NOTHING, door: { ...NOTHING.door, openDuration: 9 } })).status).toBe(200);
    await tick();
    expect(settingsRequests()).toHaveLength(0);
    expect(fake.doorParam('openDuration')).toBe('3');
  });

  it('значение, которого терминал не объявил, и число вне пределов — 422 с полями', async () => {
    const created = await device();
    await e2e.prisma.deviceCapabilityOption.deleteMany({ where: { deviceId: created.id, setting: 'language', value: 'Uzbek' } });
    const res = await save(created.id, { ...NOTHING, language: 'Uzbek', door: { ...NOTHING.door, openDuration: 256 } });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({
      code: 'device.settingNotSupported',
      fieldErrors: {
        language: `Устройство «${created.name}» не поддерживает это значение настройки`,
        'door.openDuration': 'Допустимо от 1 до 255',
      },
    });
    expect(await journal(created.id)).toHaveLength(0);
  });

  it('недопустимое значение — ошибка валидации', async () => {
    const created = await device({ connected: false });
    expect((await save(created.id, { ...NOTHING, verifyMode: 'iris' } as unknown as SaveDeviceSettingsDto)).status).toBe(400);
  });

  it('без devices.manage — 403; смотреть можно с devices.view', async () => {
    const created = await device({ connected: false });
    expect((await viewer.put(`/devices/${created.id}/settings`, NOTHING)).status).toBe(403);
    expect((await viewer.get(`/devices/${created.id}/settings`)).status).toBe(200);
    expect((await manager.get(`/devices/00000000-0000-4000-8000-000000000000/settings`)).status).toBe(404);
  });

  it('поля нет у терминала — «не поддерживается» в статусе, остальное записано', async () => {
    const created = await device();
    // A firmware whose Door/param has no alarm timeout.
    fake.dropDoorParam('magneticAlarmTimeout');
    expect((await save(created.id, { ...NOTHING, door: { ...NOTHING.door, openDuration: 6, alarmTimeout: 10 } })).status).toBe(200);
    await tick();
    expect(fake.doorParam('openDuration')).toBe('6');
    const status = (await viewer.get<DeviceSettingsView>(`/devices/${created.id}/settings`)).body.terminal;
    expect(status.error?.code).toBe('device.notSupported');
  });

  it('показ ФИО и кадры проходов в одном AcsCfg — ни одно изменение не теряется', async () => {
    const created = await device();
    expect((await save(created.id, { ...NOTHING, showName: false })).status).toBe(200);
    expect((await manager.put(`/devices/${created.id}/passage-photos`, { enabled: true })).status).toBe(200);
    await tick();
    expect(fake.acsConfig).toMatchObject({ showName: false, uploadVerificationPic: true, saveVerificationPic: true });
  });

  it('capabilities, прочитанные до шага 121, перечитываются при подключении', async () => {
    const created = await device();
    await e2e.prisma.deviceCapabilityOption.deleteMany({ where: { deviceId: created.id } });
    await e2e.prisma.deviceCapabilities.update({ where: { deviceId: created.id }, data: { readVersion: 0, supportsShowName: null } });

    await e2e.prisma.device.update({ where: { id: created.id }, data: { enabled: false } });
    await tick();
    await e2e.prisma.device.update({ where: { id: created.id }, data: { enabled: true } });
    await tick();

    const support = (await viewer.get<DeviceSettingsView>(`/devices/${created.id}/settings`)).body.support;
    expect(support?.showName).toBe(true);
    expect(support?.languages).toEqual(['Russian', 'English', 'Kazak', 'Uzbek']);
  });
});
