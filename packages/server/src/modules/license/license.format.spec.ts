import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'bun:test';
import {
  LicenseFormatError,
  type LicensePayload,
  loadPublicKey,
  normalizeKey,
  signLicense,
  verifyLicense,
} from './license.format';

const vendor = generateKeyPairSync('ed25519');
const attacker = generateKeyPairSync('ed25519');

const payload: LicensePayload = {
  v: 1,
  id: 'LIC-2026-000042',
  hwid: {
    cpuSerial: '10000000abcd1234',
    mac: 'dc:a6:32:11:22:33',
    sdCid: '035344534c33324780a1b2c3d400e1f2',
  },
  issued: '2026-09-21T00:00:00.000Z',
};

describe('формат лицензионного ключа', () => {
  it('подписывает и проверяет ключ', () => {
    const key = signLicense(payload, vendor.privateKey);
    const verified = verifyLicense(key, vendor.publicKey);

    expect(verified).toEqual(payload);
  });

  it('ключ состоит из двух частей через точку', () => {
    const key = signLicense(payload, vendor.privateKey);
    expect(key.split('.')).toHaveLength(2);
  });

  it('не содержит символов, ломающихся в URL и письмах', () => {
    const key = signLicense(payload, vendor.privateKey);
    // base64url: только буквы, цифры, дефис, подчёркивание и точка.
    expect(key).toMatch(/^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/);
  });

  it('не содержит названия организации', () => {
    // Название меняется при перепродаже и ребрендинге, поэтому живёт
    // в БД и редактируется в интерфейсе, а не в подписанном ключе.
    const decoded = JSON.parse(
      Buffer.from(signLicense(payload, vendor.privateKey).split('.')[0]!, 'base64url').toString(),
    ) as Record<string, unknown>;

    expect(Object.keys(decoded).sort()).toEqual(['hwid', 'id', 'issued', 'v']);
  });

  it('работает через экспорт и восстановление публичного ключа', () => {
    // Так ключ попадает в сборку: base64-строкой в переменной окружения.
    const exported = (vendor.publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString(
      'base64',
    );
    const key = signLicense(payload, vendor.privateKey);

    expect(verifyLicense(key, loadPublicKey(exported))).toEqual(payload);
  });
});

describe('защита от подделки', () => {
  it('отвергает ключ, подписанный чужим приватным ключом', () => {
    const forged = signLicense(payload, attacker.privateKey);

    expect(() => verifyLicense(forged, vendor.publicKey)).toThrow(LicenseFormatError);
  });

  it('отвергает подмену отпечатка оборудования', () => {
    // Главный сценарий атаки: взять настоящий ключ и вписать в него
    // отпечаток другой Pi, не трогая подпись.
    const key = signLicense(payload, vendor.privateKey);
    const [, signature] = key.split('.');

    const tamperedBody = Buffer.from(
      JSON.stringify({ ...payload, hwid: { cpuSerial: 'чужой', mac: 'чужой', sdCid: 'чужой' } }),
      'utf8',
    ).toString('base64url');

    expect(() => verifyLicense(`${tamperedBody}.${signature}`, vendor.publicKey)).toThrow(
      LicenseFormatError,
    );
  });

  it('отвергает повреждённую подпись', () => {
    const key = signLicense(payload, vendor.privateKey);
    const [body] = key.split('.');

    expect(() => verifyLicense(`${body}.нечто`, vendor.publicKey)).toThrow(LicenseFormatError);
  });

  it('отвергает ключ без разделителя', () => {
    expect(() => verifyLicense('простотекстбезточки', vendor.publicKey)).toThrow(LicenseFormatError);
  });

  it('отвергает пустой ключ', () => {
    expect(() => verifyLicense('', vendor.publicKey)).toThrow(LicenseFormatError);
    expect(() => verifyLicense('.', vendor.publicKey)).toThrow(LicenseFormatError);
  });

  it('отвергает неизвестную версию формата', () => {
    const future = signLicense({ ...payload, v: 2 as unknown as 1 }, vendor.privateKey);

    expect(() => verifyLicense(future, vendor.publicKey)).toThrow(/версия/i);
  });

  it('отвергает ключ без отпечатка оборудования', () => {
    const incomplete = signLicense(
      { ...payload, hwid: undefined as unknown as LicensePayload['hwid'] },
      vendor.privateKey,
    );

    expect(() => verifyLicense(incomplete, vendor.publicKey)).toThrow(/отпечаток/i);
  });
});

describe('normalizeKey', () => {
  it('убирает пробелы и переносы строк', () => {
    // Почтовые клиенты переносят длинные строки, а ключ диктуют
    // по телефону — оба случая дают лишние пробелы.
    expect(normalizeKey(' abc\n def \r\n ghi ')).toBe('abcdefghi');
  });

  it('позволяет проверить ключ, скопированный с переносами', () => {
    const key = signLicense(payload, vendor.privateKey);
    const wrapped = `${key.slice(0, 20)}\n  ${key.slice(20)}  `;

    expect(verifyLicense(wrapped, vendor.publicKey)).toEqual(payload);
  });
});
