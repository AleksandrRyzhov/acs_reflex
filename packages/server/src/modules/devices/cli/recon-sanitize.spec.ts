import { describe, expect, it } from 'bun:test';

import { ReconSanitizer, SECRET_MARKER } from './recon-sanitize';

describe('ReconSanitizer', () => {
  const sanitizer = () => new ReconSanitizer('seed');

  it('hides secrets but keeps empty ones empty', () => {
    const masked = sanitizer().maskJson({ UserInfo: { password: '1234', PIN: '' } }) as {
      UserInfo: { password: string; PIN: string };
    };
    expect(masked.UserInfo.password).toBe(SECRET_MARKER);
    expect(masked.UserInfo.PIN).toBe('');
  });

  it('keeps the shape of personal values: length, digits, script, case', () => {
    const masked = sanitizer().maskJson({
      name: 'Петров Сергей',
      employeeNo: 'abc1defgh234ijklmnopq5rst',
      cardNo: '12345678901234567',
    }) as { name: string; employeeNo: string; cardNo: string };
    expect(masked.name).not.toBe('Петров Сергей');
    expect(masked.name).toMatch(/^[А-Я][а-я]{5} [А-Я][а-я]{5}$/);
    expect(masked.employeeNo).toHaveLength(25);
    expect(masked.employeeNo).toMatch(/^[a-z]{3}\d[a-z]{5}\d{3}/);
    expect(masked.cardNo).toMatch(/^\d{17}$/);
    expect(masked.cardNo).not.toBe('12345678901234567');
  });

  it('gives the same pseudonym to employeeNo and employeeNoString', () => {
    const s = sanitizer();
    const person = s.maskJson({ employeeNo: 'abc123' }) as { employeeNo: string };
    const event = s.maskJson({ employeeNoString: 'abc123' }) as { employeeNoString: string };
    expect(event.employeeNoString).toBe(person.employeeNo);
  });

  it('keeps model prefix of the serial number and the vendor part of MAC in XML', () => {
    const xml = sanitizer().maskXml(
      '<serialNumber>F-KD-3323PMC20260101V044840ENGF1234567</serialNumber><macAddress>88:DE:39:12:34:56</macAddress><superPassword>x</superPassword><stressPassword></stressPassword>',
    );
    expect(xml).toContain('<serialNumber>F-KD-3323PMC20260101V044840ENGF');
    expect(xml).not.toContain('1234567');
    expect(xml).toContain('<macAddress>88:DE:39:00:00:00</macAddress>');
    expect(xml).toContain(`<superPassword>${SECRET_MARKER}</superPassword>`);
    expect(xml).toContain('<stressPassword></stressPassword>');
    const event = sanitizer().maskJson({ shortSerialNumber: 'GF1234567' }) as { shortSerialNumber: string };
    expect(event.shortSerialNumber).toMatch(/^GF\d{7}$/);
    expect(event.shortSerialNumber).not.toBe('GF1234567');
  });
});
