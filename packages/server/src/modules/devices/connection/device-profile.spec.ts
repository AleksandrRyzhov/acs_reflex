import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseXml } from '../isapi/xml';
import { parseDeviceIdentity, summarizeCapabilities } from './device-profile';

const SAMPLES = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');
const sample = (name: string) => readFileSync(join(SAMPLES, name), 'utf8');

describe('parseDeviceIdentity', () => {
  it('модель, серийный номер, MAC и прошивка — из deviceInfo терминала (образец шага 85)', () => {
    expect(parseDeviceIdentity(parseXml(sample('system/deviceInfo.xml')))).toEqual({
      model: 'F-KD-3323PMC',
      serialNumber: 'F-KD-3323PMC20260629V044840ENGF0910643',
      macAddress: '88:DE:39:00:00:00',
      firmwareVersion: 'V4.48.40',
    });
  });

  it('пустое или отсутствующее поле — null, а не пустая строка', () => {
    const identity = parseDeviceIdentity(parseXml('<DeviceInfo><model> </model><serialNumber/></DeviceInfo>'));
    expect(identity).toEqual({ model: null, serialNumber: null, macAddress: null, firmwareVersion: null });
  });
});

describe('summarizeCapabilities', () => {
  it('сводка F-KD-3323PMC: ёмкость 1500/3000/1500 и всё нужное поддерживается (ADR-0011, п. 18)', () => {
    const summary = summarizeCapabilities({
      accessControl: parseXml(sample('acs/capabilities.xml')),
      userInfo: JSON.parse(sample('users/capabilities.json')),
      cardInfo: JSON.parse(sample('cards/capabilities.json')),
      faceLibrary: JSON.parse(sample('faces/fdlib-capabilities.json')),
    });

    expect(summary).toEqual({
      maxPersons: 1500,
      maxCards: 3000,
      maxFaces: 1500,
      cards: true,
      faces: true,
      events: true,
      captureFace: true,
      captureCard: true,
      doorControl: true,
    });
  });

  it('ресурса нет (notSupport) — ёмкость null, возможность «нет»', () => {
    const summary = summarizeCapabilities({ accessControl: null, userInfo: null, cardInfo: null, faceLibrary: null });

    expect(summary).toEqual({
      maxPersons: null,
      maxCards: null,
      maxFaces: null,
      cards: false,
      faces: false,
      events: false,
      captureFace: false,
      captureCard: false,
      doorControl: false,
    });
  });

  it('странные значения не превращаются в числа', () => {
    const summary = summarizeCapabilities({
      accessControl: parseXml('<AccessControl><isSupportFDLib>false</isSupportFDLib></AccessControl>'),
      userInfo: { UserInfo: { maxRecordNum: '1500' } },
      cardInfo: { CardInfo: { maxRecordNum: -1 } },
      faceLibrary: { FDRecordDataMaxNum: 1.5 },
    });

    expect(summary.maxPersons).toBeNull();
    expect(summary.maxCards).toBeNull();
    expect(summary.maxFaces).toBeNull();
    expect(summary.faces).toBe(false);
  });
});
