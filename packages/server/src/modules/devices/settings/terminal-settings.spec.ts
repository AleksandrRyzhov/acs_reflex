import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseXml } from '../isapi/xml';
import { planJsonResource, planXmlResource, settingsResources, type WantedTerminalSettings } from './terminal-settings';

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

const NOTHING: WantedTerminalSettings = { showName: null, verifyMode: null, language: null, doors: [] };
const NO_DOOR = { doorNo: 1, openDuration: null, alarmTimeout: null, doorSensor: null, exitButton: null };

describe('settingsResources', () => {
  it('ничем не управляем — терминал даже не читается', () => {
    expect(settingsResources(NOTHING)).toEqual([]);
    expect(settingsResources({ ...NOTHING, doors: [NO_DOOR] })).toEqual([]);
  });

  it('каждый объект — со своими полями, тип контакта — в именах ISAPI', () => {
    const resources = settingsResources({
      showName: false,
      verifyMode: 'cardOrFace',
      language: 'Russian',
      doors: [{ doorNo: 1, openDuration: 5, alarmTimeout: 0, doorSensor: 'normallyOpen', exitButton: 'normallyClosed' }],
    });
    expect(resources).toEqual([
      { key: 'acsCfg', path: '/ISAPI/AccessControl/AcsCfg?format=json', format: 'json', root: 'AcsCfg', fields: { showName: false } },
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
        fields: { openDuration: '5', magneticAlarmTimeout: '0', magneticType: 'alwaysOpen', openButtonType: 'alwaysClose' },
      },
      { key: 'language', path: '/ISAPI/System/DeviceLanguage', format: 'xml', fields: { language: 'Russian' } },
    ]);
  });

  it('у двери — только управляемые поля', () => {
    const [door] = settingsResources({ ...NOTHING, doors: [{ ...NO_DOOR, openDuration: 7 }] });
    expect(door?.fields).toEqual({ openDuration: '7' });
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
