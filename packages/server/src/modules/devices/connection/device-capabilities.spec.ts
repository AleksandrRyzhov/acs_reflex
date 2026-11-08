import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseXml } from '../isapi/xml';
import {
  missingMandatoryFeatures,
  parseDeviceCapabilities,
  parseRecordCounts,
  type CapabilityResources,
} from './device-capabilities';

/** Step 85 samples of F-KD-3323PMC V4.48.40 — what the row is built from on the real terminal. */
const SAMPLES = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');
const json = (name: string): unknown => JSON.parse(readFileSync(join(SAMPLES, name), 'utf8'));
const xml = (name: string) => parseXml(readFileSync(join(SAMPLES, name), 'utf8'));

function recon(): CapabilityResources {
  return {
    accessControl: xml('acs/capabilities.xml'),
    userInfo: json('users/capabilities.json'),
    cardInfo: json('cards/capabilities.json'),
    faceLibrary: json('faces/fdlib-capabilities.json'),
    weekPlan: json('plans/weekPlan-capabilities.json'),
    planTemplate: json('plans/template-capabilities.json'),
    acsEvent: json('events/acsEvent-capabilities.json'),
    subscribeEvent: xml('events/subscribeEventCap.xml'),
    deployInfo: xml('acs/deployInfo-capabilities.xml'),
    time: xml('system/time-capabilities.xml'),
    door: xml('door/param-1-capabilities.xml'),
    acsCfg: json('acs/acsCfg-capabilities.json'),
    cardReader: json('door/cardReaderCfg-capabilities.json'),
    language: xml('system/deviceLanguage-capabilities.xml'),
    adminAccesses: xml('intercom/read/adminAccesses.xml'),
    operationTime: xml('intercom/read/operationTime.xml'),
    streamingChannels: xml('intercom/read/streaming-channels.xml'),
  };
}

const NOTHING: CapabilityResources = {
  accessControl: null,
  userInfo: null,
  cardInfo: null,
  faceLibrary: null,
  weekPlan: null,
  planTemplate: null,
  acsEvent: null,
  subscribeEvent: null,
  deployInfo: null,
  time: null,
  door: null,
  acsCfg: null,
  cardReader: null,
  language: null,
};

describe('parseDeviceCapabilities', () => {
  it('строка device_capabilities на ответах живого F-KD-3323PMC', () => {
    // Recognition — its own test below.
    const { ranges: _ranges, options, ...row } = parseDeviceCapabilities('V4.48.40 build 250101', recon());
    expect({ ...row, options: options.filter((option) => !option.setting.includes('.')) }).toEqual({
      firmwareVersion: 'V4.48.40 build 250101',
      maxPersons: 1500,
      maxCards: 3000,
      maxFaces: 1500,
      maxCardsPerPerson: 50,
      // Plans 1…128, templates 1…1024, 1 and 2 are factory (ADR-0011, п. 14).
      templateNoFirst: 3,
      templateNoLast: 128,
      employeeNoMaxLength: 32,
      nameMaxBytes: 128,
      validMinDate: '2000-01-01',
      validMaxDate: '2037-12-31',
      userSearchPageSize: 30,
      // Пачка UserInfo/Delete (UserInfoDelCond) — 30, не 1500 списка UserInfoDetail/Delete (разведка В22).
      userDeleteBatchSize: 30,
      faceMaxBytes: null,
      eventPageSize: 30,
      supportsSerialNoSearch: true,
      supportsSubscribeEvent: true,
      subscribeSlots: 5,
      supportsCaptureFace: true,
      supportsCaptureCard: true,
      supportsManualTime: true,
      supportsNtpTime: true,
      doorOpenDurationMin: 1,
      doorOpenDurationMax: 255,
      doorAlarmTimeoutMin: 0,
      doorAlarmTimeoutMax: 255,
      supportsShowName: true,
      // RTSP без `enabled` в списке протоколов (разведка 173).
      rtspPort: 554,
      // talkTime 90 из образца разведки 173.
      talkTimeSeconds: 90,
      // Основной канал 101 из образца разведки 173.
      videoChannel: 101,
      // Of the ~80 verify modes the terminal lists, only the shared ones (step 121).
      options: [
        ...(['face', 'card', 'Pw', 'cardOrFace', 'cardOrPw', 'faceOrPw', 'cardOrfaceOrPw', 'faceAndCard', 'faceAndPw', 'cardAndPw', 'faceAndCardAndPw'] as const).map(
          (value) => ({ setting: 'verifyMode' as const, value }),
        ),
        ...(['Russian', 'English', 'Kazak', 'Uzbek'] as const).map((value) => ({ setting: 'language' as const, value })),
        { setting: 'doorSensor', value: 'normallyClosed' },
        { setting: 'doorSensor', value: 'normallyOpen' },
        { setting: 'exitButton', value: 'normallyClosed' },
        { setting: 'exitButton', value: 'normallyOpen' },
      ],
    });
  });

  it('терминал без ресурсов — NULL, а не выдуманные значения', () => {
    const row = parseDeviceCapabilities('', NOTHING);
    const { firmwareVersion, supportsSubscribeEvent, options, ranges, ...rest } = row;
    expect(firmwareVersion).toBe('');
    expect(ranges).toEqual([]);
    // No subscribeEventCap answer is itself an answer: the stream falls back to polling.
    expect(supportsSubscribeEvent).toBe(false);
    expect(options).toEqual([]);
    expect(Object.values(rest).every((value) => value === null)).toBe(true);
  });

  it('варианты настроек: только из списков shared, тип контакта — в наших именах', () => {
    const cardReader = { CardReaderCfg: { defaultVerifyMode: { '@opt': 'fpAndPw,cardOrFace,iris' } } };
    const door = parseXml('<DoorParam><magneticType opt="alwaysOpen"/><openButtonType opt="alwaysClose,other"/></DoorParam>');
    const language = parseXml('<DeviceLanguage><language opt="Russian,Klingon"/></DeviceLanguage>');
    expect(parseDeviceCapabilities('', { ...NOTHING, cardReader, door, language }).options).toEqual([
      { setting: 'verifyMode', value: 'cardOrFace' },
      { setting: 'language', value: 'Russian' },
      // У датчика названия терминала обратные (разведка В21): alwaysOpen — нормально замкнутый.
      { setting: 'doorSensor', value: 'normallyClosed' },
      { setting: 'exitButton', value: 'normallyClosed' },
    ]);
  });

  it('распознавание, эко-режим, маска на образцах живого F-KD-3323PMC (разведка В19)', () => {
    const row = parseDeviceCapabilities('', {
      ...recon(),
      faceCompare: xml('door/faceCompareCond-capabilities.xml'),
      identityTerminal: xml('door/identityTerminal-capabilities.xml'),
      maskDetection: json('door/maskDetection-capabilities.json'),
    });
    const flags = ['face.antiSpoofing', 'eco.enabled', 'mask.enabled'] as const;
    expect(row.options.filter((option) => option.setting.includes('.'))).toEqual([
      ...flags.flatMap((setting) => [
        { setting, value: 'true' as const },
        { setting, value: 'false' as const },
      ]),
      { setting: 'face.antiSpoofingLevel', value: 'general' },
      { setting: 'face.antiSpoofingLevel', value: 'enhancive' },
      { setting: 'face.antiSpoofingLevel', value: 'professional' },
      { setting: 'mask.noMaskStrategy', value: 'noTipsAndOpenDoor' },
      { setting: 'mask.noMaskStrategy', value: 'tipsAndOpenDoor' },
      { setting: 'mask.noMaskStrategy', value: 'tipsAndNotOpenDoor' },
    ]);
    const percent = { minValue: 0, maxValue: 100 };
    expect(row.ranges).toEqual([
      { setting: 'face.pitch', minValue: 0, maxValue: 90 },
      { setting: 'face.yaw', minValue: 0, maxValue: 90 },
      { setting: 'face.qualityScore', minValue: 0, maxValue: 50 },
      { setting: 'face.qualityThreshold1', ...percent },
      { setting: 'face.matchThreshold1', ...percent },
      { setting: 'face.matchThresholdN', ...percent },
      { setting: 'face.recognitionTimeout', minValue: 1, maxValue: 20 },
      { setting: 'eco.changeThreshold', minValue: 0, maxValue: 8 },
      { setting: 'eco.matchThreshold1', ...percent },
      { setting: 'eco.matchThresholdN', ...percent },
      { setting: 'eco.maskMatchThreshold1', ...percent },
      { setting: 'eco.maskMatchThresholdN', ...percent },
      { setting: 'mask.matchThreshold1', ...percent },
      { setting: 'mask.matchThresholdN', ...percent },
    ]);
  });

  it('распознавание: чужие варианты отбрасываются, пределы без min/max — нет', () => {
    const row = parseDeviceCapabilities('', {
      ...NOTHING,
      cardReader: { CardReaderCfg: { liveDetLevelSet: { '@opt': 'general,ultra' }, faceMatchThreshold1: { '@max': 100 } } },
      maskDetection: { MaskDetectionCap: { noMaskStrategy: { '@opt': ['tipsAndNotOpenDoor', 'other'] } } },
    });
    expect(row.options).toEqual([
      { setting: 'face.antiSpoofingLevel', value: 'general' },
      { setting: 'mask.noMaskStrategy', value: 'tipsAndNotOpenDoor' },
    ]);
    expect(row.ranges).toEqual([]);
  });

  it('показ ФИО: есть showName в AcsCfg — управляем, нет — нет', () => {
    expect(parseDeviceCapabilities('', { ...NOTHING, acsCfg: { AcsCfg: { showName: 'true,false' } } }).supportsShowName).toBe(true);
    expect(parseDeviceCapabilities('', { ...NOTHING, acsCfg: { AcsCfg: { voicePrompt: 'true,false' } } }).supportsShowName).toBe(false);
  });

  it('порт RTSP: строка протокола RTSP, регистр не важен; нет строки или чужое число — NULL (шаг 175)', () => {
    const list = (entries: string) => parseXml(`<AdminAccessProtocolList>${entries}</AdminAccessProtocolList>`);
    const entry = (protocol: string, port: string) => `<AdminAccessProtocol><protocol>${protocol}</protocol><portNo>${port}</portNo></AdminAccessProtocol>`;
    const port = (adminAccesses: ReturnType<typeof parseXml>) => parseDeviceCapabilities('', { ...NOTHING, adminAccesses }).rtspPort;
    expect(port(list(entry('HTTP', '80') + entry('rtsp', '8554')))).toBe(8554);
    expect(port(list(entry('HTTP', '80')))).toBeNull();
    expect(port(list(entry('RTSP', '0')))).toBeNull();
    expect(port(list(entry('RTSP', '70000')))).toBeNull();
    expect(port(list(entry('RTSP', 'x')))).toBeNull();
  });

  it('предел разговора: значение talkTime, не границы; нет его или вне 1…3600 — NULL (шаг 176)', () => {
    const talkTime = (inner: string) =>
      parseDeviceCapabilities('', { ...NOTHING, operationTime: parseXml(`<OperationTime>${inner}</OperationTime>`) }).talkTimeSeconds;
    expect(talkTime('<talkTime min="30" max="300">120</talkTime>')).toBe(120);
    expect(talkTime('<messageTime>30</messageTime>')).toBeNull();
    expect(talkTime('<talkTime>0</talkTime>')).toBeNull();
    expect(talkTime('<talkTime>4000</talkTime>')).toBeNull();
    expect(talkTime('<talkTime>x</talkTime>')).toBeNull();
    expect(parseDeviceCapabilities('', NOTHING).talkTimeSeconds).toBeNull();
  });

  it('канал видео: первый включённый H.264; выключенный, без видео, другой кодек, не число — пропуск (шаг 217)', () => {
    const channel = (body: string) =>
      parseDeviceCapabilities('', { ...NOTHING, streamingChannels: parseXml(`<StreamingChannelList>${body}</StreamingChannelList>`) })
        .videoChannel;
    const item = (id: string, extra = '', video = '<enabled>true</enabled><videoCodecType>H.264</videoCodecType>') =>
      `<StreamingChannel><id>${id}</id>${extra}<Video>${video}</Video></StreamingChannel>`;
    expect(channel(item('201') + item('202'))).toBe(201);
    expect(channel(item('101', '<enabled>false</enabled>') + item('102'))).toBe(102);
    expect(channel(item('101', '', '<enabled>false</enabled><videoCodecType>H.264</videoCodecType>') + item('102'))).toBe(102);
    expect(channel(item('101', '', '<enabled>true</enabled><videoCodecType>H.265</videoCodecType>'))).toBeNull();
    expect(channel(item('x') + item('0') + item('70000'))).toBeNull();
    expect(channel('<StreamingChannel><id>101</id></StreamingChannel>')).toBeNull();
    expect(parseDeviceCapabilities('', NOTHING).videoChannel).toBeNull();
  });

  it('поиск по номеру — только когда есть и beginSerialNo, и endSerialNo (ADR-0011, п. 7)', () => {
    const acsEvent = { AcsEvent: { AcsEventCond: { beginSerialNo: { '@min': 1, '@max': 10 } } } };
    expect(parseDeviceCapabilities('', { ...NOTHING, acsEvent }).supportsSerialNoSearch).toBe(false);
  });

  it('диапазон шаблонов меньше заводских номеров — диапазона нет', () => {
    const planTemplate = { UserRightPlanTemplate: { templateNo: { '@min': 1, '@max': 2 } } };
    const weekPlan = { UserRightWeekPlanCfg: { planNo: { '@min': 1, '@max': 2 } } };
    const row = parseDeviceCapabilities('', { ...NOTHING, planTemplate, weekPlan });
    expect([row.templateNoFirst, row.templateNoLast]).toEqual([null, null]);
  });
});

describe('missingMandatoryFeatures', () => {
  it('у F-KD-3323PMC есть всё обязательное', () => {
    expect(missingMandatoryFeatures(parseDeviceCapabilities('', recon()))).toEqual([]);
  });

  it('без людей, шаблонов и поиска событий по номеру работать нельзя', () => {
    expect(missingMandatoryFeatures(parseDeviceCapabilities('', NOTHING))).toEqual([
      'UserInfo',
      'UserRightPlanTemplate',
      'AcsEvent',
    ]);
  });
});

describe('parseRecordCounts', () => {
  it('счётчики из образцов; лица — только видимой библиотеки (blackFD), не инфракрасной', () => {
    expect(
      parseRecordCounts({
        userInfo: json('users/count.json'),
        cardInfo: json('cards/count.json'),
        faceLibrary: json('faces/fdlib-count.json'),
      }),
    ).toEqual({ persons: 3, cards: 3, faces: 3 });
  });

  it('нет ответа — null', () => {
    expect(parseRecordCounts({ userInfo: null, cardInfo: null, faceLibrary: null })).toEqual({
      persons: null,
      cards: null,
      faces: null,
    });
  });
});
