import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseXml } from '../isapi/xml';
import {
  cardSettingsResources,
  FIXED_TERMINAL_SETTINGS,
  planJsonListResource,
  planJsonResource,
  planXmlResource,
  readAcsCfg,
  readCardReader,
  readDoorParam,
  readFaceCompare,
  readLockType,
  readLanguage,
  savedSettingsResources,
  settingsResources,
  type SettingsResource,
  type WantedTerminalSettings,
} from './terminal-settings';
import { emptyRecognition, readRecognition, type RecognitionValues } from './recognition-settings';

/** Step 85 samples of F-KD-3323PMC V4.48.40. */
const SAMPLES = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');
const sample = (name: string): string => readFileSync(join(SAMPLES, name), 'utf8');

/**
 * `Door/param/1` as the terminal gives it, with passwords in place of the
 * `<redacted>` of the sample: the secrets must go back exactly as they came.
 */
function doorParam(): string {
  return sample('door/param-1.xml')
    .replace('<superPassword><redacted></superPassword>', '<superPassword>81726354</superPassword>')
    .replace('<stressPassword></stressPassword>', '<stressPassword>1357</stressPassword>');
}

const NOTHING: WantedTerminalSettings = {
  showName: null,
  verifyMode: null,
  language: null,
  faceDistance: null,
  doors: [],
  recognition: emptyRecognition(),
};
const NO_DOOR = { doorNo: 1, openDuration: null, alarmTimeout: null, doorSensor: null, exitButton: null, lock: null };

/** Постоянные настройки карт (разведка В20) — в конце любого набора ресурсов. */
const CARD_RESOURCES: SettingsResource[] = [
  {
    key: 'rfCard',
    path: '/ISAPI/AccessControl/Configuration/RFCardCfg?format=json',
    format: 'jsonList',
    root: 'RFCardCfg',
    match: 'cardType',
    value: 'enabled',
    fields: {},
    optionalFields: { EMCard: true, M1Card: true, CPUCard: true, DesfireCard: false, FelicaCard: false },
    optional: true,
  },
  {
    key: 'nfc',
    path: '/ISAPI/AccessControl/Configuration/NFCCfg?format=json',
    format: 'json',
    root: 'NFCCfg',
    fields: {},
    optionalFields: { enable: true },
    optional: true,
  },
  {
    key: 'nfcEncryption',
    path: '/ISAPI/AccessControl/NFCMgr/NFCEncryptionParams?format=json',
    format: 'json',
    root: null,
    fields: {},
    optionalFields: { enabled: false },
    optional: true,
  },
  {
    key: 'm1CardEncrypt',
    path: '/ISAPI/AccessControl/M1CardEncryptCfg',
    format: 'xml',
    fields: {},
    optionalFields: { enable: 'false', sectionID: '13' },
    optional: true,
  },
];

const CARD_KEYS = CARD_RESOURCES.map((resource) => resource.key);

describe('settingsResources', () => {
  it('ничем не управляем — всё равно держатся постоянные: проверка дублей лиц и экран «домофон»', () => {
    const expected: SettingsResource[] = [
      { key: 'acsCfg', path: '/ISAPI/AccessControl/AcsCfg?format=json', format: 'json', root: 'AcsCfg', fields: {}, optionalFields: { faceDuplicateCheckEnabled: true } },
      {
        key: 'identityTerminal',
        path: '/ISAPI/AccessControl/IdentityTerminal',
        format: 'xml',
        fields: {},
        optionalFields: { showMode: 'intercom' },
      },
    ];
    expect(settingsResources(NOTHING)).toEqual(expected);
    expect(settingsResources({ ...NOTHING, doors: [NO_DOOR] })).toEqual(expected);
  });

  it('каждый объект — со своими полями, тип контакта — в именах ISAPI', () => {
    const resources = settingsResources({
      showName: false,
      verifyMode: 'cardOrFace',
      language: 'Russian',
      faceDistance: '1.5',
      doors: [{ doorNo: 1, openDuration: 5, alarmTimeout: 0, doorSensor: 'normallyOpen', exitButton: 'normallyClosed', lock: 'normallyClosed' }],
      recognition: emptyRecognition(),
    });
    expect(resources).toEqual([
      {
        key: 'acsCfg',
        path: '/ISAPI/AccessControl/AcsCfg?format=json',
        format: 'json',
        root: 'AcsCfg',
        fields: { showName: false },
        optionalFields: { faceDuplicateCheckEnabled: true },
      },
      {
        key: 'cardReader',
        path: '/ISAPI/AccessControl/CardReaderCfg/1?format=json',
        format: 'json',
        root: 'CardReaderCfg',
        fields: { defaultVerifyMode: 'cardOrFace' },
      },
      {
        key: 'door1',
        path: '/ISAPI/AccessControl/Door/param/1',
        format: 'xml',
        // Датчик НО — alwaysClose: у датчика названия терминала обратные (разведка В21).
        fields: { openDuration: '5', magneticAlarmTimeout: '0', magneticType: 'alwaysClose', openButtonType: 'alwaysClose' },
      },
      // Контакт замка — отдельный объект, дверь в параметре запроса, как шлёт веб-интерфейс терминала.
      {
        key: 'lock1',
        path: '/ISAPI/AccessControl/Configuration/lockType?format=json&doorID=1',
        format: 'json',
        root: 'LockType',
        fields: { status: 'alwaysClose' },
      },
      { key: 'language', path: '/ISAPI/System/DeviceLanguage', format: 'xml', fields: { language: 'Russian' } },
      { key: 'faceCompare', path: '/ISAPI/AccessControl/FaceCompareCond', format: 'xml', fields: { maxDistance: '1.5' } },
      {
        key: 'identityTerminal',
        path: '/ISAPI/AccessControl/IdentityTerminal',
        format: 'xml',
        fields: {},
        optionalFields: { showMode: 'intercom' },
      },
    ]);
  });

  it('только контакт замка — без объекта Door/param', () => {
    const resources = settingsResources({ ...NOTHING, doors: [{ ...NO_DOOR, lock: 'normallyOpen' }] });
    expect(resources.map((resource) => resource.key)).toEqual(['acsCfg', 'lock1', 'identityTerminal']);
    expect(resources[1]?.fields).toEqual({ status: 'alwaysOpen' });
  });

  it('чтение контакта замка и расстояния: чужие значения — null', () => {
    expect(readLockType({ LockType: { status: 'alwaysClose' } })).toBe('normallyClosed');
    expect(readLockType({ LockType: { status: 'other' } })).toBeNull();
    expect(readLockType(null)).toBeNull();
    expect(readFaceCompare(parseXml('<FaceCompareCond><maxDistance>1.5</maxDistance></FaceCompareCond>'))).toBe('1.5');
    expect(readFaceCompare(parseXml('<FaceCompareCond><maxDistance>auto</maxDistance></FaceCompareCond>'))).toBe('auto');
    // 2 терминал объявляет, но это не наше значение: оператор выберет своё.
    expect(readFaceCompare(parseXml('<FaceCompareCond><maxDistance>2</maxDistance></FaceCompareCond>'))).toBeNull();
  });

  it('у двери — только управляемые поля', () => {
    const door = settingsResources({ ...NOTHING, doors: [{ ...NO_DOOR, openDuration: 7 }] }).find((resource) => resource.key === 'door1');
    expect(door?.fields).toEqual({ openDuration: '7' });
  });
});

describe('распознавание, эко-режим, маска (разведка В19)', () => {
  const recognition = (change: (values: RecognitionValues) => void): RecognitionValues => {
    const values = emptyRecognition();
    change(values);
    return values;
  };

  it('поля входят в общие с другими настройками объекты; эко-режим и маска — свои объекты', () => {
    const resources = settingsResources({
      ...NOTHING,
      showName: true,
      verifyMode: 'face',
      faceDistance: '1',
      recognition: recognition((values) => {
        values.face.antiSpoofing = true;
        values.face.antiSpoofingLevel = 'professional';
        values.face.pitch = 30;
        values.face.matchThresholdN = 90;
        values.face.recognitionTimeout = 5;
        values.eco.enabled = false;
        values.eco.changeThreshold = 6;
        values.mask.enabled = true;
        values.mask.noMaskStrategy = 'tipsAndNotOpenDoor';
        values.mask.matchThreshold1 = 80;
      }),
    });
    const fields = Object.fromEntries(resources.map((resource) => [resource.key, resource.fields]));
    expect(fields).toEqual({
      acsCfg: { showName: true },
      cardReader: {
        defaultVerifyMode: 'face',
        livingBodyDetect: true,
        liveDetLevelSet: 'professional',
        faceMatchThresholdN: 90,
        faceRecogizeTimeOut: 5,
        maskFaceMatchThreshold1: 80,
      },
      faceCompare: { maxDistance: '1', pitch: '30' },
      // Switches in this XML are enable/disable; the fields are nested in ecoMode.
      identityTerminal: { 'ecoMode/eco': 'disable', 'ecoMode/changeThreshold': '6' },
      maskDetection: { enable: true, noMaskStrategy: 'tipsAndNotOpenDoor' },
    });
    expect(resources.find((resource) => resource.key === 'identityTerminal')?.path).toBe('/ISAPI/AccessControl/IdentityTerminal');
    expect(resources.find((resource) => resource.key === 'maskDetection')).toMatchObject({
      path: '/ISAPI/AccessControl/maskDetection?format=json',
      root: 'MaskDetection',
    });
  });

  it('только маска — показа ФИО и режима в объектах нет', () => {
    const resources = settingsResources({ ...NOTHING, recognition: recognition((values) => (values.mask.enabled = true)) });
    expect(resources.map((resource) => [resource.key, resource.fields])).toEqual([
      ['acsCfg', {}],
      ['identityTerminal', {}],
      ['maskDetection', { enable: true }],
    ]);
  });

  it('сохранение оператора: проверка дублей лиц и кадры — в одном AcsCfg', () => {
    const [acs] = savedSettingsResources(NOTHING, true);
    expect(acs?.fields).toEqual({ uploadVerificationPic: true });
    expect(acs?.optionalFields).toEqual({ faceDuplicateCheckEnabled: true, saveVerificationPic: true });
  });

  it('постоянные поля: пишутся, если разошлись; поля нет у терминала — не ошибка', () => {
    const intercom = parseXml(sample('door/identityTerminal.xml'));
    expect(planXmlResource(intercom, {}, { showMode: 'intercom' })).toEqual({ update: null, unsupported: [] });
    const normal = parseXml(sample('door/identityTerminal.xml').replace('<showMode>intercom</showMode>', '<showMode>normal</showMode>'));
    const plan = planXmlResource(normal, {}, { showMode: 'intercom' });
    expect(parseXml(plan.update!).childText('showMode')).toBe('intercom');
    expect(planXmlResource(parseXml('<IdentityTerminal><camera>C270</camera></IdentityTerminal>'), {}, { showMode: 'intercom' })).toEqual({
      update: null,
      unsupported: [],
    });
    const acs = planJsonResource({ AcsCfg: { showName: true, faceDuplicateCheckEnabled: false } }, 'AcsCfg', {}, { faceDuplicateCheckEnabled: true });
    expect(JSON.parse(acs.update!).AcsCfg).toEqual({ showName: true, faceDuplicateCheckEnabled: true });
  });

  it('IdentityTerminal: меняются вложенные поля эко-режима, камера и экран — как пришли', () => {
    const current = parseXml(sample('door/identityTerminal.xml'));
    const plan = planXmlResource(current, { 'ecoMode/eco': 'disable', 'ecoMode/faceMatchThresholdN': '80' });
    expect(plan.unsupported).toEqual([]);
    const written = parseXml(plan.update!);
    const before = parseXml(sample('door/identityTerminal.xml'));
    expect(written.child('ecoMode')?.childText('eco')).toBe('disable');
    expect(written.child('ecoMode')?.childText('faceMatchThresholdN')).toBe('80');
    expect(written.child('ecoMode')?.childText('changeThreshold')).toBe('4');
    for (const name of ['camera', 'workMode', 'enableScreenOff', 'screenOffTimeout', 'showMode', 'standbyTimeout']) {
      expect(written.childText(name)).toBe(before.childText(name)!);
    }
    expect(planXmlResource(parseXml(sample('door/identityTerminal.xml')), { 'ecoMode/eco': 'enable' })).toEqual({ update: null, unsupported: [] });
    expect(planXmlResource(parseXml(sample('door/identityTerminal.xml')), { 'ecoMode/missing': '1' }).unsupported).toEqual(['ecoMode/missing']);
  });

  it('чтение: образцы F-KD-3323PMC в наших именах', () => {
    expect(
      readRecognition({
        cardReader: JSON.parse(sample('door/cardReaderCfg-1.json')),
        acsCfg: JSON.parse(sample('acs/acsCfg.json')),
        maskDetection: JSON.parse(sample('door/maskDetection.json')),
        faceCompare: parseXml(sample('door/faceCompareCond.xml')),
        identityTerminal: parseXml(sample('door/identityTerminal.xml')),
      }),
    ).toEqual({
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
    });
  });

  it('чтение: объекта нет, чужое значение или другой тип — null', () => {
    const values = readRecognition({
      cardReader: { CardReaderCfg: { livingBodyDetect: 'yes', liveDetLevelSet: 'ultra', faceMatchThreshold1: 92.5 } },
      acsCfg: null,
      maskDetection: null,
      faceCompare: null,
      identityTerminal: parseXml('<IdentityTerminal><ecoMode><eco>maybe</eco><changeThreshold>-1</changeThreshold></ecoMode></IdentityTerminal>'),
    });
    expect(values).toEqual(emptyRecognition());
  });
});

describe('planXmlResource — Door/param', () => {
  it('совпадает — записи нет', () => {
    const plan = planXmlResource(parseXml(doorParam()), { openDuration: '3', magneticType: 'alwaysClose' });
    expect(plan).toEqual({ update: null, unsupported: [] });
  });

  it('расходится — пишется весь объект: остальные поля и пароли — как пришли', () => {
    const plan = planXmlResource(parseXml(doorParam()), { openDuration: '5', openButtonType: 'alwaysOpen' });
    expect(plan.unsupported).toEqual([]);
    const written = parseXml(plan.update!);
    const before = parseXml(doorParam());
    expect(written.childText('openDuration')).toBe('5');
    expect(written.childText('openButtonType')).toBe('alwaysOpen');
    expect(written.childText('superPassword')).toBe('81726354');
    expect(written.childText('stressPassword')).toBe('1357');
    // Every other element, nested ones included, unchanged and in place.
    const names = (root: typeof written) => root.elements.map((element) => element.localName);
    expect(names(written)).toEqual(names(before));
    for (const element of before.elements) {
      if (element.localName === 'openDuration' || element.localName === 'openButtonType') continue;
      expect(written.child(element.localName)!.text).toBe(element.text);
    }
    expect(written.child('Leader')?.childText('effectiveTimeEnabled')).toBe('false');
  });

  it('поля нет у терминала — не пишется, остальное пишется', () => {
    const plan = planXmlResource(parseXml(doorParam()), { openDuration: '9', lockTimeout: '4' });
    expect(plan.unsupported).toEqual(['lockTimeout']);
    expect(parseXml(plan.update!).childText('openDuration')).toBe('9');
  });

  it('язык — XML DeviceLanguage', () => {
    const current = sample('system/deviceLanguage.xml');
    expect(planXmlResource(parseXml(current), { language: 'Russian' }).update).toBeNull();
    expect(parseXml(planXmlResource(parseXml(current), { language: 'English' }).update!).childText('language')).toBe('English');
  });
});

describe('planJsonResource', () => {
  it('AcsCfg: показ ФИО совпадает — записи нет', () => {
    expect(planJsonResource(JSON.parse(sample('acs/acsCfg.json')), 'AcsCfg', { showName: true })).toEqual({ update: null, unsupported: [] });
  });

  it('AcsCfg: расходится — весь объект с изменённым полем', () => {
    const current = JSON.parse(sample('acs/acsCfg.json')) as { AcsCfg: Record<string, unknown> };
    const plan = planJsonResource(current, 'AcsCfg', { showName: false });
    expect(JSON.parse(plan.update!)).toEqual({ AcsCfg: { ...current.AcsCfg, showName: false } });
  });

  it('CardReaderCfg: режим идентификации', () => {
    const current = JSON.parse(sample('door/cardReaderCfg-1.json')) as { CardReaderCfg: Record<string, unknown> };
    expect(planJsonResource(current, 'CardReaderCfg', { defaultVerifyMode: 'cardOrfaceOrPw' }).update).toBeNull();
    const plan = planJsonResource(current, 'CardReaderCfg', { defaultVerifyMode: 'face' });
    expect(JSON.parse(plan.update!)).toEqual({ CardReaderCfg: { ...current.CardReaderCfg, defaultVerifyMode: 'face' } });
  });

  it('поля нет или другой тип — не поддерживается', () => {
    expect(planJsonResource({ AcsCfg: { voicePrompt: true } }, 'AcsCfg', { showName: true })).toEqual({ update: null, unsupported: ['showName'] });
    expect(planJsonResource({ AcsCfg: { showName: 'yes' } }, 'AcsCfg', { showName: true }).unsupported).toEqual(['showName']);
    expect(planJsonResource({ statusCode: 1 }, 'AcsCfg', { showName: true }).unsupported).toEqual(['showName']);
  });
});

describe('savedSettingsResources — сохранение оператора, кадры в том же AcsCfg', () => {
  const acsCfg = () => JSON.parse(sample('acs/acsCfg.json')) as { AcsCfg: Record<string, unknown> };
  const acsOf = (passagePhotos: boolean) => {
    const resource = savedSettingsResources({ ...NOTHING, showName: true }, passagePhotos)[0]!;
    if (resource.format !== 'json') throw new Error('AcsCfg is JSON');
    return resource;
  };

  it('«снимать» — оба поля кадров вместе с показом ФИО, одной записью', () => {
    const resource = acsOf(true);
    const plan = planJsonResource(acsCfg(), resource.root, resource.fields, resource.optionalFields);
    expect(JSON.parse(plan.update!).AcsCfg).toMatchObject({ showName: true, uploadVerificationPic: true, saveVerificationPic: true });
  });

  it('«не снимать» у терминала без поля кадров — не ошибка и не запись', () => {
    const resource = acsOf(false);
    expect(planJsonResource({ AcsCfg: { showName: true } }, resource.root, resource.fields, resource.optionalFields)).toEqual({
      update: null,
      unsupported: [],
    });
  });

  it('«снимать» у терминала без поля кадров — не поддерживается', () => {
    const resource = acsOf(true);
    expect(planJsonResource({ AcsCfg: { showName: true } }, resource.root, resource.fields, resource.optionalFields).unsupported).toEqual([
      'uploadVerificationPic',
    ]);
  });
});

describe('чтение параметров с терминала', () => {
  it('образцы F-KD-3323PMC: значения в наших именах', () => {
    expect(readAcsCfg(JSON.parse(sample('acs/acsCfg.json')))).toEqual({ showName: true, passagePhotos: false });
    expect(readCardReader(JSON.parse(sample('door/cardReaderCfg-1.json')))).toBe('cardOrfaceOrPw');
    expect(readDoorParam(parseXml(doorParam()))).toEqual({
      openDuration: 3,
      alarmTimeout: 30,
      // В образце magneticType — alwaysClose: у датчика это НО (разведка В21).
      doorSensor: 'normallyOpen',
      exitButton: 'normallyClosed',
    });
    expect(readLanguage(parseXml(sample('system/deviceLanguage.xml')))).toBe('Russian');
  });

  it('поля нет или значение не из наших списков — null', () => {
    expect(readAcsCfg({ AcsCfg: { voicePrompt: true } })).toEqual({ showName: null, passagePhotos: null });
    expect(readCardReader({ CardReaderCfg: { defaultVerifyMode: 'fpOrFace' } })).toBeNull();
    expect(readDoorParam(parseXml('<DoorParam><openDuration>x</openDuration><magneticType>other</magneticType></DoorParam>'))).toEqual({
      openDuration: null,
      alarmTimeout: null,
      doorSensor: null,
      exitButton: null,
    });
    expect(readLanguage(parseXml('<DeviceLanguage><language>Klingon</language></DeviceLanguage>'))).toBeNull();
  });
});

describe('настройки карт (разведка В20)', () => {
  const cards = CARD_RESOURCES[0] as Extract<SettingsResource, { format: 'jsonList' }>;

  it('отдельно от параметров: ни в постоянных, ни в сохранении оператора их нет', () => {
    expect(cardSettingsResources()).toEqual(CARD_RESOURCES);
    const keys = (resources: SettingsResource[]) => resources.map((resource) => resource.key).filter((key) => CARD_KEYS.includes(key));
    expect(keys(settingsResources(NOTHING))).toEqual([]);
    expect(keys(savedSettingsResources(NOTHING, true))).toEqual([]);
  });

  it('типы карт: включаются EM, M1 и CPU, остальные выключаются — весь массив одной записью', () => {
    const plan = planJsonListResource(JSON.parse(sample('cards/rfCardCfg.json')), cards);
    expect(plan.unsupported).toEqual([]);
    expect(JSON.parse(plan.update!)).toEqual({
      RFCardCfg: [
        { cardType: 'EMCard', enabled: true },
        { cardType: 'M1Card', enabled: true },
        { cardType: 'CPUCard', enabled: true },
        { cardType: 'DesfireCard', enabled: false },
        { cardType: 'FelicaCard', enabled: false },
      ],
    });
  });

  it('типы карт уже как надо — записи нет', () => {
    const wanted = { RFCardCfg: Object.entries(FIXED_TERMINAL_SETTINGS.cardTypes).map(([cardType, enabled]) => ({ cardType, enabled })) };
    expect(planJsonListResource(wanted, cards)).toEqual({ update: null, unsupported: [] });
  });

  it('типа карты нет у терминала — постоянный пропускается молча, обязательный — не поддерживается; чужие элементы — как пришли', () => {
    const body = { RFCardCfg: [{ cardType: 'M1Card', enabled: false }, { cardType: 'IDCard', enabled: true, extra: 1 }] };
    const plan = planJsonListResource(body, cards);
    expect(plan.unsupported).toEqual([]);
    expect(JSON.parse(plan.update!).RFCardCfg).toEqual([
      { cardType: 'M1Card', enabled: true },
      { cardType: 'IDCard', enabled: true, extra: 1 },
    ]);
    expect(planJsonListResource(body, { ...cards, fields: { FelicaCard: false } }).unsupported).toEqual(['FelicaCard']);
    expect(planJsonListResource({ RFCardCfg: 'нет' }, { ...cards, fields: { M1Card: true } })).toEqual({ update: null, unsupported: ['M1Card'] });
  });

  it('NFC под корнем, шифрование NFC — без корневого ключа', () => {
    const nfc = planJsonResource(JSON.parse(sample('cards/nfcCfg.json')), 'NFCCfg', {}, FIXED_TERMINAL_SETTINGS.nfc);
    expect(JSON.parse(nfc.update!)).toEqual({ NFCCfg: { enable: true } });
    const encryption = planJsonResource({ enabled: true, other: 'x' }, null, {}, FIXED_TERMINAL_SETTINGS.nfcEncryption);
    expect(JSON.parse(encryption.update!)).toEqual({ enabled: false, other: 'x' });
    expect(planJsonResource(JSON.parse(sample('cards/nfcEncryptionParams.json')), null, {}, FIXED_TERMINAL_SETTINGS.nfcEncryption)).toEqual({
      update: null,
      unsupported: [],
    });
  });

  it('шифрование M1 (XML): выключено, сектор 13', () => {
    const fixed = FIXED_TERMINAL_SETTINGS.m1CardEncrypt;
    expect(planXmlResource(parseXml(sample('cards/m1CardEncryptCfg.xml')), {}, fixed)).toEqual({ update: null, unsupported: [] });
    const on = parseXml(sample('cards/m1CardEncryptCfg.xml').replace('<enable>false</enable>', '<enable>true</enable>').replace('13', '5'));
    const written = parseXml(planXmlResource(on, {}, fixed).update!);
    expect(written.childText('enable')).toBe('false');
    expect(written.childText('sectionID')).toBe('13');
  });
});
