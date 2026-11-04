import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type {
  DeviceItem,
  DeviceSettingsReading,
  DeviceSettingsView,
  SaveDeviceConnectionDto,
  SaveDeviceSettingsDto,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { DevicesRepository } from '../devices.repository';
import { DeviceEvents } from '../events/device-events';
import { DevicePassagePhotos } from '../events/device-passage-photos';
import { parseXml } from '../isapi/xml';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { IntercomPhonebookSync } from '../intercom/intercom-phonebook-sync';
import { DeviceTerminalSettings } from './device-terminal-settings';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DOOR = '/ISAPI/AccessControl/Door/param/1';
const CARD_READER = '/ISAPI/AccessControl/CardReaderCfg/1?format=json';
const LANGUAGE = '/ISAPI/System/DeviceLanguage';
const ACS_CFG = '/ISAPI/AccessControl/AcsCfg?format=json';
const SETTINGS_PATHS = [DOOR, CARD_READER, LANGUAGE, ACS_CFG];

/** The fake terminal as each test starts (beforeEach): the step 85 samples. */
const FROM_TERMINAL: SaveDeviceSettingsDto = {
  showName: true,
  verifyMode: 'cardOrfaceOrPw',
  language: 'Russian',
  // The sample's `maxDistance` is 2: the terminal offers it, our list does not.
  faceDistance: null,
  // В образце датчик — alwaysClose: у датчика это НО (разведка В21).
  door: { openDuration: 3, alarmTimeout: 30, doorSensor: 'normallyOpen', exitButton: 'normallyClosed', lock: 'normallyClosed' },
  // Recon В19 samples.
  face: {
    antiSpoofing: true,
    antiSpoofingLevel: 'general',
    pitch: 45,
    yaw: 45,
    qualityScore: 0,
    qualityThreshold1: 0,
    matchThreshold1: 92,
    matchThresholdN: 92,
    recognitionTimeout: 3,
  },
  eco: { enabled: true, changeThreshold: 4, matchThreshold1: 86, matchThresholdN: 86, maskMatchThreshold1: 86, maskMatchThresholdN: 86 },
  mask: { enabled: true, noMaskStrategy: 'noTipsAndOpenDoor', matchThreshold1: 88, matchThresholdN: 88 },
  passagePhotos: false,
};

const ALL: SaveDeviceSettingsDto = {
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
 * Step 121: door and terminal parameters against the fake terminal (stage2
 * plan, «Настройки»): the page reads them from the terminal; every parameter
 * the terminal has is the system's (no «as on the terminal»); saving writes
 * the terminal at once, then the database — read → compare → the whole
 * object written only when it differs, as on connecting and hourly; the
 * terminal's passwords go back untouched; values the terminal does not offer
 * are refused. One fake terminal for the file, no event stream.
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
    fake.setCardReaderConfig({
      defaultVerifyMode: 'cardOrfaceOrPw',
      livingBodyDetect: true,
      liveDetLevelSet: 'general',
      faceMatchThreshold1: 92,
      faceMatchThresholdN: 92,
      faceRecogizeTimeOut: 3,
      maskFaceMatchThreshold1: 88,
      maskFaceMatchThresholdN: 88,
    });
    fake.setLanguage('Russian');
    fake.setAcsConfig({ showName: true, uploadVerificationPic: false, saveVerificationPic: false, faceDuplicateCheckEnabled: true });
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
    await e2e.get(IntercomPhonebookSync).whenIdle();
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

  /** Устройство выходит из среды выполнения и возвращается: новое подключение. */
  async function reconnect(id: string): Promise<void> {
    await e2e.prisma.device.update({ where: { id }, data: { enabled: false } });
    await tick();
    await e2e.prisma.device.update({ where: { id }, data: { enabled: true } });
    await tick();
    await tick();
  }

  const save = (id: string, dto: SaveDeviceSettingsDto) => manager.put<DeviceSettingsView>(`/devices/${id}/settings`, dto);
  const read = (id: string, client: E2eClient = viewer) => client.post<DeviceSettingsReading>(`/devices/${id}/settings/read`);

  it('новое устройство: что умеет терминал — неизвестно, прочитать нечего', async () => {
    const created = await device({ connected: false });
    const res = await viewer.get<DeviceSettingsView>(`/devices/${created.id}/settings`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ support: null, terminal: { checkedAt: null, writtenAt: null, error: null } });
    const unread = await read(created.id);
    expect(unread.status).toBe(409);
    expect(unread.body).toMatchObject({ code: 'device.notConfigured' });
  });

  it('что умеет терминал — из capabilities подключения', async () => {
    const created = await device();
    const res = await viewer.get<DeviceSettingsView>(`/devices/${created.id}/settings`);
    expect(res.body.support).toEqual({
      showName: true,
      verifyModes: ['face', 'card', 'Pw', 'cardOrFace', 'cardOrPw', 'faceOrPw', 'cardOrfaceOrPw', 'faceAndCard', 'faceAndPw', 'cardAndPw', 'faceAndCardAndPw'],
      languages: ['Russian', 'English', 'Kazak', 'Uzbek'],
      faceDistances: ['auto', '0.5', '1', '1.5'],
      door: {
        openDuration: { min: 1, max: 255 },
        alarmTimeout: { min: 0, max: 255 },
        doorSensor: ['normallyClosed', 'normallyOpen'],
        exitButton: ['normallyClosed', 'normallyOpen'],
        lock: ['normallyClosed', 'normallyOpen'],
      },
      recognition: {
        flags: { 'face.antiSpoofing': true, 'eco.enabled': true, 'mask.enabled': true },
        ranges: {
          'face.pitch': { min: 0, max: 90 },
          'face.yaw': { min: 0, max: 90 },
          'face.qualityScore': { min: 0, max: 50 },
          'face.qualityThreshold1': { min: 0, max: 100 },
          'face.matchThreshold1': { min: 0, max: 100 },
          'face.matchThresholdN': { min: 0, max: 100 },
          'face.recognitionTimeout': { min: 1, max: 20 },
          'eco.changeThreshold': { min: 0, max: 8 },
          'eco.matchThreshold1': { min: 0, max: 100 },
          'eco.matchThresholdN': { min: 0, max: 100 },
          'eco.maskMatchThreshold1': { min: 0, max: 100 },
          'eco.maskMatchThresholdN': { min: 0, max: 100 },
          'mask.matchThreshold1': { min: 0, max: 100 },
          'mask.matchThresholdN': { min: 0, max: 100 },
        },
        options: {
          'face.antiSpoofingLevel': ['general', 'enhancive', 'professional'],
          'mask.noMaskStrategy': ['noTipsAndOpenDoor', 'tipsAndOpenDoor', 'tipsAndNotOpenDoor'],
        },
      },
    });
  });

  it('чтение — значения с терминала, а не из базы; только GET', async () => {
    const created = await device();
    fake.setDoorParam({ openDuration: '12' });
    const res = await read(created.id);
    expect(res.status).toBe(200);
    expect(res.body.values).toEqual({ ...FROM_TERMINAL, door: { ...FROM_TERMINAL.door, openDuration: 12 } });
    expect(res.body.support?.showName).toBe(true);
    expect(settingsRequests().every((record) => record.method === 'GET')).toBe(true);
    expect(settingsRequests()).toHaveLength(4);
  });

  it('первое чтение принятого устройства — значения терминала в базу, без журнала; дальше их держит сервер', async () => {
    const created = await device();
    expect((await read(created.id)).status).toBe(200);
    expect(await journal(created.id)).toHaveLength(0);
    const stored = await e2e.prisma.deviceDoorSettings.findFirst({ where: { deviceId: created.id } });
    expect(stored).toMatchObject({ openDuration: 3, alarmTimeout: 30, doorSensor: 'normallyOpen', exitButton: 'normallyClosed' });
    expect((await e2e.prisma.deviceSettings.findUnique({ where: { deviceId: created.id } }))?.language).toBe('Russian');
    expect((await e2e.prisma.device.findUnique({ where: { id: created.id } }))?.passagePhotos).toBe(false);

    // Changed at the terminal — the server brings it back.
    fake.setDoorParam({ openDuration: '20' });
    await settingsTickAt(Date.now() + HOUR + MINUTE);
    expect(fake.doorParam('openDuration')).toBe('3');
  });

  it('непринятое устройство читается, но в базу ничего не пишется', async () => {
    const created = await device({ adopted: false });
    expect((await read(created.id)).body.values).toEqual(FROM_TERMINAL);
    expect(await e2e.prisma.deviceSettings.count({ where: { deviceId: created.id } })).toBe(0);
  });

  it('сохранение — терминал сразу, без тика: весь объект, пароли двери не тронуты; журнал', async () => {
    const created = await device();
    const res = await save(created.id, ALL);
    expect(res.status).toBe(200);

    expect(fake.doorParam('openDuration')).toBe('5');
    expect(fake.doorParam('magneticAlarmTimeout')).toBe('40');
    // Датчик НО — alwaysClose (у датчика названия терминала обратные), кнопка НО — alwaysOpen.
    expect(fake.doorParam('magneticType')).toBe('alwaysClose');
    expect(fake.doorParam('openButtonType')).toBe('alwaysOpen');
    expect(fake.cardReaderConfig.defaultVerifyMode).toBe('face');
    expect(fake.language).toBe('English');
    expect(fake.acsConfig).toMatchObject({ showName: false, uploadVerificationPic: true, saveVerificationPic: true });
    // Контакт замка НО — alwaysOpen; расстояние и углы записаны, рамки области распознавания не тронуты.
    expect(fake.lockType).toBe('alwaysOpen');
    expect(fake.faceCompare('maxDistance')).toBe('1.5');
    expect(fake.faceCompare('pitch')).toBe('30');
    expect(fake.faceCompare('faceScore')).toBe('10');
    expect(fake.faceCompare('leftBorder')).toBe('3');
    // Распознавание (разведка В19): в своих объектах, эко-режим — enable/disable.
    expect(fake.cardReaderConfig).toMatchObject({
      livingBodyDetect: false,
      liveDetLevelSet: 'professional',
      faceMatchThreshold1: 90,
      faceMatchThresholdN: 95,
      faceRecogizeTimeOut: 5,
      maskFaceMatchThreshold1: 84,
      maskFaceMatchThresholdN: 85,
    });
    // Не выбор оператора: держится включённой всегда.
    expect(fake.acsConfig.faceDuplicateCheckEnabled).toBe(true);
    expect(fake.ecoMode('eco')).toBe('disable');
    expect(fake.ecoMode('changeThreshold')).toBe('6');
    expect(fake.ecoMode('maskFaceMatchThresholdN')).toBe('83');
    expect(fake.maskDetectionConfig).toEqual({ enable: false, noMaskStrategy: 'tipsAndNotOpenDoor' });
    // Камера и экран в IdentityTerminal — как были.
    expect(parseXml(fake.identityTerminal).childText('showMode')).toBe('intercom');
    expect(parseXml(fake.identityTerminal).childText('screenOffTimeout')).toBe('60');
    const [entry] = await journal(created.id);
    expect(entry?.summary).toBe(`Изменены настройки устройства ${created.name}`);

    // The whole object went back: the passwords as they were, the fields we do not manage too.
    const [doorPut] = requests('PUT', DOOR);
    const written = parseXml(doorPut!.body);
    expect(written.childText('superPassword')).toBe('81726354');
    expect(written.childText('stressPassword')).toBe('1357');
    expect(written.childText('leaderCardOpenDuration')).toBe('10');
    const [cardReaderPut] = requests('PUT', CARD_READER);
    expect(JSON.parse(new TextDecoder().decode(cardReaderPut!.body)).CardReaderCfg.liveDetAntiAttackCntLimit).toBe(100);

    expect((await read(created.id)).body.values).toEqual(ALL);
    expect(res.body.terminal.writtenAt).not.toBeNull();
  });

  it('повтор того же — терминал только читается, ни записи в БД, ни в журнале', async () => {
    const created = await device();
    expect((await save(created.id, ALL)).status).toBe(200);
    fake.clearJournal();
    expect((await save(created.id, ALL)).status).toBe(200);
    expect(await journal(created.id)).toHaveLength(1);
    expect(settingsRequests().filter((record) => record.method === 'PUT')).toHaveLength(0);
  });

  it('поле, которое терминал поддерживает, нельзя оставить пустым — 422, терминал не тронут', async () => {
    const created = await device();
    const res = await save(created.id, { ...ALL, language: null, door: { ...ALL.door, openDuration: null } });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({
      code: 'device.settingRequired',
      fieldErrors: { language: 'Укажите значение', 'door.openDuration': 'Укажите значение' },
    });
    expect(settingsRequests()).toHaveLength(0);
  });

  it('принятый терминал сам получает проверку дублей лиц и экран «домофон»; непринятый — нет', async () => {
    fake.setAcsConfig({ faceDuplicateCheckEnabled: false });
    fake.setIdentityTerminalField('showMode', 'normal');
    const created = await device({ adopted: false });
    expect(fake.acsConfig.faceDuplicateCheckEnabled).toBe(false);
    expect(parseXml(fake.identityTerminal).childText('showMode')).toBe('normal');

    await e2e.prisma.device.update({ where: { id: created.id }, data: { adoptionState: 'adopted' } });
    await tick();
    expect(fake.acsConfig.faceDuplicateCheckEnabled).toBe(true);
    expect(parseXml(fake.identityTerminal).childText('showMode')).toBe('intercom');
    // Остальное в объектах — как было.
    expect(parseXml(fake.identityTerminal).childText('screenOffTimeout')).toBe('60');
    expect(fake.acsConfig.showName).toBe(true);

    // Поменяли на терминале — сервер возвращает через час.
    fake.setIdentityTerminalField('showMode', 'concise');
    await settingsTickAt(Date.now() + HOUR + MINUTE);
    expect(parseXml(fake.identityTerminal).childText('showMode')).toBe('intercom');
  });

  it('настройки карт — при принятии и переподключении, не каждый час; пишется только разошедшийся объект; без объектов — не ошибка', async () => {
    const created = await device({ adopted: false });
    expect(fake.cardSettings.cardTypes.M1Card).toBe(false);

    await e2e.prisma.device.update({ where: { id: created.id }, data: { adoptionState: 'adopted' } });
    await tick();
    expect(fake.cardSettings).toEqual({
      cardTypes: { EMCard: true, M1Card: true, CPUCard: true, DesfireCard: false, FelicaCard: false },
      nfc: true,
      nfcEncryption: false,
      m1Encrypt: { enable: 'false', sectionID: '13' },
    });

    // Включили DESFire на терминале: часовая проверка карты даже не читает.
    fake.setCardType('DesfireCard', true);
    fake.clearJournal();
    const cardRequests = () =>
      fake.journal.filter((record) => record.auth === 'ok' && /RFCardCfg|NFCCfg|NFCEncryptionParams|M1CardEncryptCfg/.test(record.path));
    await settingsTickAt(Date.now() + HOUR + MINUTE);
    expect(fake.cardSettings.cardTypes.DesfireCard).toBe(true);
    expect(cardRequests()).toHaveLength(0);

    // Переподключение — выставляются снова; записан только разошедшийся объект.
    await reconnect(created.id);
    expect(fake.cardSettings.cardTypes.DesfireCard).toBe(false);
    expect(cardRequests().filter((record) => record.method === 'PUT').map((record) => record.path)).toEqual([
      '/ISAPI/AccessControl/Configuration/RFCardCfg?format=json',
    ]);

    // Прошивка без этих объектов (404 notSupport) — настройки карт просто не держатся.
    fake.dropCardSettings();
    await reconnect(created.id);
    expect(terminalSettings().statusOf(created.id).error).toBeNull();
  });

  it('порог распознавания вне пределов терминала — 422 по полю, терминал не тронут', async () => {
    const created = await device();
    const res = await save(created.id, { ...ALL, eco: { ...ALL.eco, changeThreshold: 9 }, face: { ...ALL.face, recognitionTimeout: 0 } });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({
      code: 'device.settingOutOfRange',
      fieldErrors: { 'eco.changeThreshold': 'Допустимо от 0 до 8', 'face.recognitionTimeout': 'Допустимо от 1 до 20' },
    });
    expect(settingsRequests()).toHaveLength(0);
  });

  it('эко-режим и маску изменили на терминале — сервер возвращает через час', async () => {
    const created = await device();
    expect((await save(created.id, ALL)).status).toBe(200);
    fake.resetDoorParam();
    expect(fake.ecoMode('eco')).toBe('enable');
    await settingsTickAt(Date.now() + HOUR + MINUTE);
    expect(fake.ecoMode('eco')).toBe('disable');
    expect(fake.maskDetectionConfig.noMaskStrategy).toBe('tipsAndNotOpenDoor');
    expect(fake.faceCompare('yaw')).toBe('60');
  });

  it('изменили на терминале — сервер возвращает через час, не раньше', async () => {
    const created = await device();
    expect((await save(created.id, { ...ALL, door: { ...ALL.door, openDuration: 7 } })).status).toBe(200);
    await tick();
    fake.setDoorParam({ openDuration: '20' });
    fake.clearJournal();

    await tick();
    expect(fake.doorParam('openDuration')).toBe('20');

    await settingsTickAt(Date.now() + HOUR + MINUTE);
    expect(fake.doorParam('openDuration')).toBe('7');
    expect(fake.doorParam('superPassword')).toBe('81726354');
  });

  it('при подключении — сверка заново', async () => {
    const created = await device();
    expect((await save(created.id, { ...ALL, verifyMode: 'card' })).status).toBe(200);
    fake.setCardReaderConfig({ defaultVerifyMode: 'cardOrfaceOrPw' });

    // Out of the runtime and back: a new connection.
    await e2e.prisma.device.update({ where: { id: created.id }, data: { enabled: false } });
    await tick();
    await e2e.prisma.device.update({ where: { id: created.id }, data: { enabled: true } });
    await tick();
    await tick();
    expect(fake.cardReaderConfig.defaultVerifyMode).toBe('card');
  });

  it('непринятое устройство не меняется — 409, терминал не тронут', async () => {
    const created = await device({ adopted: false });
    const res = await save(created.id, ALL);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'device.notAdopted' });
    expect(settingsRequests()).toHaveLength(0);
    expect(fake.doorParam('openDuration')).toBe('3');
  });

  it('устройство не на связи — сохранить нельзя', async () => {
    const created = await device({ connected: false });
    const res = await save(created.id, ALL);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'device.notConfigured' });
  });

  it('значение, которого терминал не объявил, и число вне пределов — 422 с полями', async () => {
    const created = await device();
    await e2e.prisma.deviceCapabilityOption.deleteMany({ where: { deviceId: created.id, setting: 'language', value: 'Uzbek' } });
    const res = await save(created.id, { ...ALL, language: 'Uzbek', door: { ...ALL.door, openDuration: 256 } });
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
    expect((await save(created.id, { ...ALL, verifyMode: 'iris' } as unknown as SaveDeviceSettingsDto)).status).toBe(400);
    expect((await save(created.id, { ...ALL, passagePhotos: null } as unknown as SaveDeviceSettingsDto)).status).toBe(400);
  });

  it('без devices.manage — 403; смотреть и читать можно с devices.view', async () => {
    const created = await device();
    expect((await viewer.put(`/devices/${created.id}/settings`, ALL)).status).toBe(403);
    expect((await viewer.get(`/devices/${created.id}/settings`)).status).toBe(200);
    expect((await read(created.id, viewer)).status).toBe(200);
    expect((await manager.get(`/devices/00000000-0000-4000-8000-000000000000/settings`)).status).toBe(404);
  });

  it('поля нет у терминала — при чтении null; сохранение с ним — «не поддерживается», база не тронута', async () => {
    const created = await device();
    // A firmware whose Door/param has no alarm timeout.
    fake.dropDoorParam('magneticAlarmTimeout');
    expect((await read(created.id)).body.values.door.alarmTimeout).toBeNull();
    await e2e.prisma.deviceDoorSettings.deleteMany({ where: { deviceId: created.id } });
    const res = await save(created.id, { ...ALL, door: { ...ALL.door, alarmTimeout: 10 } });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'device.notSupported' });
    expect(await journal(created.id)).toHaveLength(0);
    expect(await e2e.prisma.deviceDoorSettings.count({ where: { deviceId: created.id } })).toBe(0);
  });

  it('«не снимать» у терминала без поля кадров — сохраняется', async () => {
    const created = await device();
    fake.setAcsConfig({ uploadVerificationPic: undefined, saveVerificationPic: undefined });
    const res = await save(created.id, { ...ALL, passagePhotos: false });
    expect(res.status).toBe(200);
    expect(fake.acsConfig.showName).toBe(false);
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
