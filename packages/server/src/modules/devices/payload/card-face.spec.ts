import { describe, expect, it } from 'bun:test';
import { buildCardInfo, buildFaceDataRecord } from './card-face';

describe('buildCardInfo', () => {
  it('номер уходит как хранится — ведущие нули значимы (В9)', () => {
    expect(buildCardInfo('42', '0012345678')).toEqual({
      CardInfo: { employeeNo: '42', cardNo: '0012345678', cardType: 'normalCard' },
    });
    expect(buildCardInfo('42', '98765432109876543210').CardInfo.cardNo).toBe('98765432109876543210');
  });

  it('номер не в хранимом виде — ошибка программы, а не исправление', () => {
    expect(() => buildCardInfo('42', '0012 345 678')).toThrow(RangeError);
    expect(() => buildCardInfo('42', '123456789012345678901')).toThrow(RangeError);
    expect(() => buildCardInfo('42', '')).toThrow(RangeError);
  });
});

describe('buildFaceDataRecord', () => {
  it('библиотека видимого света, FPID — номер сотрудника в терминале (В10)', () => {
    expect(buildFaceDataRecord('42', '1')).toEqual({ faceLibType: 'blackFD', FDID: '1', FPID: '42' });
  });

  it('FDID — число', () => {
    expect(() => buildFaceDataRecord('42', '')).toThrow(RangeError);
    expect(() => buildFaceDataRecord('42', 'blackFD')).toThrow(RangeError);
  });
});
