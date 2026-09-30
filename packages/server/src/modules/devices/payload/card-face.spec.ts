import { describe, expect, it } from 'bun:test';
import { buildCardInfo, buildFaceDataRecord, faceSetUpBody } from './card-face';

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

describe('faceSetUpBody', () => {
  const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

  it('multipart как у разведки (В10): FaceDataRecord JSON, затем img — байты картинки без изменений', () => {
    const { body, contentType } = faceSetUpBody(buildFaceDataRecord('77', '1'), JPEG, () => 'BOUNDARY');
    expect(contentType).toBe('multipart/form-data; boundary=BOUNDARY');
    expect(Buffer.from(body).toString('latin1')).toBe(
      '--BOUNDARY\r\nContent-Disposition: form-data; name="FaceDataRecord"\r\nContent-Type: application/json\r\n\r\n' +
        '{"faceLibType":"blackFD","FDID":"1","FPID":"77"}\r\n' +
        '--BOUNDARY\r\nContent-Disposition: form-data; name="img"; filename="face.jpg"\r\nContent-Type: image/jpeg\r\n\r\n' +
        Buffer.from(JPEG).toString('latin1') +
        '\r\n--BOUNDARY--\r\n',
    );
  });

  it('граница, встретившаяся в картинке, заменяется другой — иначе картинка оборвалась бы', () => {
    const inside = Uint8Array.from([...JPEG.subarray(0, 4), ...new TextEncoder().encode('first'), ...JPEG.subarray(4)]);
    const boundaries = ['first', 'second'];
    const { contentType } = faceSetUpBody(buildFaceDataRecord('77', '1'), inside, () => boundaries.shift()!);
    expect(contentType).toBe('multipart/form-data; boundary=second');
  });

  it('случайная граница у каждого тела', () => {
    const a = faceSetUpBody(buildFaceDataRecord('77', '1'), JPEG).contentType;
    const b = faceSetUpBody(buildFaceDataRecord('77', '1'), JPEG).contentType;
    expect(a).not.toBe(b);
  });

  it('не JPEG — ошибка программы, а не запрос', () => {
    expect(() => faceSetUpBody(buildFaceDataRecord('77', '1'), Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toThrow(RangeError);
  });
});
