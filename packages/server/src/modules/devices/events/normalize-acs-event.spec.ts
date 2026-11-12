import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ACS_EVENT_FUTURE_TOLERANCE_MS,
  ACS_EVENT_TEXT_LIMITS,
  normalizeAcsEvent,
  type AcsEventContext,
  type NormalizedAcsEvent,
} from './normalize-acs-event';

// Samples captured from the live terminal on step 85 (docs/iflow/recon/…).
const RECON = new URL('../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/', import.meta.url);
const journal = (path: string): unknown[] =>
  JSON.parse(readFileSync(fileURLToPath(new URL(path, RECON)), 'utf8')).AcsEvent.InfoList;

// After every device time used below: otherwise they would be «in the future».
const RECEIVED_AT = new Date('2026-12-01T00:00:00.000Z');

function context(overrides: Partial<AcsEventContext> = {}): AcsEventContext {
  return {
    receivedAt: RECEIVED_AT,
    deviceOffsetMinutes: 180,
    oldestPartitionStart: new Date('2026-08-01T00:00:00.000Z'),
    serverClockTrusted: true,
    ...overrides,
  };
}

function normalized(item: unknown, overrides: Partial<AcsEventContext> = {}): NormalizedAcsEvent {
  const result = normalizeAcsEvent(item, context(overrides));
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
  return result.event;
}

const event = (fields: Record<string, unknown>) => ({ major: 5, minor: 75, serialNo: 10, ...fields });

describe('recon samples', () => {
  const page = journal('stream/journal-same-period.json');

  test('проход по лицу: все поля терминала — в колонки', () => {
    const face = page.find((item) => (item as { serialNo: number }).serialNo === 1155);
    expect(normalized(face)).toEqual({
      serialNo: 1155n,
      major: 5,
      minor: 75,
      kind: 'passage.face',
      // 00:23:57+03:00
      occurredAt: new Date('2026-09-27T21:23:57.000Z'),
      receivedAt: RECEIVED_AT,
      deviceReportedAt: null,
      employeeNo: 'boh4rucuj193lvyxbmycec1j0',
      deviceUserName: 'Kibpjgwhqi Vgnt',
      cardNo: '37269047246527681',
      verifyMode: 'cardOrfaceOrPw',
      attendanceStatus: null,
      doorNo: 1,
      readerNo: 1,
    });
  });

  test('вид события — перевод кода драйвером', () => {
    expect(normalized(event({ major: 0x5, minor: 0x4b })).kind).toBe('passage.face');
    expect(normalized(event({ major: 0x5, minor: 0x15 })).kind).toBe('door.lockOpened');
    // minor уникален только внутри major
    expect(normalized(event({ major: 0x2, minor: 0x400 })).kind).toBe('device.powerOn');
    expect(normalized(event({ major: 0x3, minor: 0x400 })).kind).toBe('remote.doorOpened');
    // Неизвестный код не теряется: класс тревог — тревогой, остальное — событием устройства
    expect(normalized(event({ major: 0x5, minor: 0x999 })).kind).toBe('device.unknown');
    expect(normalized(event({ major: 0x1, minor: 0x999 })).kind).toBe('alarm.unknown');
  });

  test('событие двери — без сотрудника и карты', () => {
    const lock = page.find((item) => (item as { serialNo: number }).serialNo === 1156);
    expect(normalized(lock)).toMatchObject({
      major: 5,
      minor: 21,
      doorNo: 1,
      employeeNo: null,
      deviceUserName: null,
      cardNo: null,
      readerNo: null,
    });
  });

  test('каждое событие разведки нормализуется, время — с терминала', () => {
    const files = ['stream/journal-same-period.json', 'behavior/acsEvent-page1.json', 'behavior/acsEvent-major3-after.json'];
    let count = 0;
    for (const file of files) {
      for (const item of journal(file)) {
        const result = normalizeAcsEvent(item, context({ oldestPartitionStart: new Date('2026-01-01T00:00:00Z') }));
        expect(result.ok, file).toBe(true);
        if (result.ok) expect(result.event.deviceReportedAt, file).toBeNull();
        count += 1;
      }
    }
    expect(count).toBeGreaterThan(50);
  });
});

describe('непригодное событие', () => {
  test.each([undefined, null, 0, -1, 1.5, 3_000_000_001, 'abc', {}])('serialNo %p → отказ без номера', (serialNo) => {
    expect(normalizeAcsEvent(event({ serialNo }), context())).toEqual({ ok: false, reason: 'serialNo' });
  });

  test('не объект — отказ без номера', () => {
    expect(normalizeAcsEvent('garbage', context())).toEqual({ ok: false, reason: 'serialNo' });
    expect(normalizeAcsEvent([1, 2], context())).toEqual({ ok: false, reason: 'serialNo' });
  });

  test.each([
    { major: undefined },
    { minor: undefined },
    { major: -1 },
    { minor: 40000 }, // не smallint
    { minor: 'x' },
  ])('код %p → отказ с номером: курсор должен пройти дальше', (fields) => {
    expect(normalizeAcsEvent(event(fields), context())).toEqual({ ok: false, reason: 'code', serialNo: 10n });
  });

  test('номер до 3 000 000 000 — за пределами integer, но в bigint', () => {
    expect(normalized(event({ serialNo: 3_000_000_000 })).serialNo).toBe(3_000_000_000n);
  });

  test('числа строкой принимаются', () => {
    expect(normalized(event({ serialNo: '12', major: '5', minor: '1', doorNo: '1' }))).toMatchObject({
      serialNo: 12n,
      major: 5,
      minor: 1,
      doorNo: 1,
    });
  });
});

describe('время и правдоподобие', () => {
  test('со смещением — как есть', () => {
    const result = normalized(event({ time: '2026-09-27T23:59:00+03:00' }));
    expect(result.occurredAt).toEqual(new Date('2026-09-27T20:59:00Z'));
    expect(result.deviceReportedAt).toBeNull();
  });

  test('без смещения — в поясе устройства, не сервера', () => {
    expect(normalized(event({ time: '2026-09-27T23:59:00' })).occurredAt).toEqual(new Date('2026-09-27T20:59:00Z'));
    expect(normalized(event({ time: '2026-09-27T23:59:00' }), { deviceOffsetMinutes: -300 }).occurredAt).toEqual(
      new Date('2026-09-28T04:59:00Z'),
    );
  });

  test('Z с timeDiff — абсолютное время', () => {
    expect(normalized(event({ time: '2026-09-27T20:59:00Z', timeDiff: '+08:00' })).occurredAt).toEqual(
      new Date('2026-09-27T20:59:00Z'),
    );
  });

  test('без смещения и без известного пояса — время приёма, догадки нет', () => {
    const result = normalized(event({ time: '2026-09-27T23:59:00' }), { deviceOffsetMinutes: null });
    expect(result.occurredAt).toEqual(RECEIVED_AT);
    expect(result.deviceReportedAt).toBeNull();
  });

  test.each([undefined, null, '', 'вчера', '2026-02-30T10:00:00+03:00', 1790544332])(
    'нечитаемое время %p — время приёма',
    (time) => {
      const result = normalized(event({ time }));
      expect(result.occurredAt).toEqual(RECEIVED_AT);
      expect(result.deviceReportedAt).toBeNull();
    },
  );

  test('раньше самой старой партиции — время приёма, время устройства — отдельно', () => {
    const result = normalized(event({ time: '2000-01-01T00:00:05+03:00' }));
    expect(result.occurredAt).toEqual(RECEIVED_AT);
    expect(result.deviceReportedAt).toEqual(new Date('1999-12-31T21:00:05Z'));
  });

  test('ровно начало самой старой партиции — правдоподобно', () => {
    const result = normalized(event({ time: '2026-08-01T00:00:00Z' }));
    expect(result.occurredAt).toEqual(new Date('2026-08-01T00:00:00Z'));
  });

  describe('будущее', () => {
    const ahead = (ms: number) => new Date(RECEIVED_AT.getTime() + ms).toISOString();

    test('больше 5 минут вперёд при доверенных часах сервера — время приёма', () => {
      const time = ahead(ACS_EVENT_FUTURE_TOLERANCE_MS + 1000);
      const result = normalized(event({ time }));
      expect(result.occurredAt).toEqual(RECEIVED_AT);
      expect(result.deviceReportedAt).toEqual(new Date(time));
    });

    test('в пределах 5 минут — время устройства', () => {
      const time = ahead(ACS_EVENT_FUTURE_TOLERANCE_MS);
      expect(normalized(event({ time })).occurredAt).toEqual(new Date(time));
    });

    test('часам сервера нет доверия — «будущее» может быть ошибкой сервера, время устройства сохраняется', () => {
      const time = ahead(24 * 3600_000);
      const result = normalized(event({ time }), { serverClockTrusted: false });
      expect(result.occurredAt).toEqual(new Date(time));
      expect(result.deviceReportedAt).toBeNull();
    });

    test('прошлое проверяется и без доверия к часам сервера', () => {
      const result = normalized(event({ time: '2000-01-01T00:00:00Z' }), { serverClockTrusted: false });
      expect(result.occurredAt).toEqual(RECEIVED_AT);
    });
  });

  describe('TZ=Europe/Minsk', () => {
    const original = process.env.TZ;
    afterEach(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });

    test('результат не зависит от пояса процесса', () => {
      const run = () => [
        normalized(event({ time: '2026-11-01T01:30:00' })).occurredAt.toISOString(),
        normalized(event({ time: '2026-11-01T01:30:00+03:00' })).occurredAt.toISOString(),
      ];
      process.env.TZ = 'UTC';
      const utc = run();
      process.env.TZ = 'Europe/Minsk';
      // Смена пояса подействовала — иначе тест ничего не доказывает.
      expect(new Date(2026, 10, 1, 1, 30).toISOString()).toBe('2026-10-31T22:30:00.000Z');
      expect(run()).toEqual(utc);
      expect(utc).toEqual(['2026-10-31T22:30:00.000Z', '2026-10-31T22:30:00.000Z']);
    });
  });
});

describe('строки и номера', () => {
  test('обрезка по символам, не по байтам и не посреди символа', () => {
    const cyrillic = 'Щ'.repeat(200);
    expect(normalized(event({ name: cyrillic })).deviceUserName).toBe('Щ'.repeat(ACS_EVENT_TEXT_LIMITS.deviceUserName));
    const emoji = '😀'.repeat(200);
    const cut = normalized(event({ name: emoji })).deviceUserName!;
    expect(Array.from(cut)).toHaveLength(ACS_EVENT_TEXT_LIMITS.deviceUserName);
    expect(cut.isWellFormed()).toBe(true);
  });

  test('каждая строка ограничена', () => {
    const long = '7'.repeat(1000);
    const result = normalized(
      event({ employeeNoString: long, cardNo: long, currentVerifyMode: long, attendanceStatus: long }),
    );
    expect(result.employeeNo).toHaveLength(ACS_EVENT_TEXT_LIMITS.employeeNo);
    expect(result.cardNo).toHaveLength(ACS_EVENT_TEXT_LIMITS.cardNo);
    expect(result.verifyMode).toHaveLength(ACS_EVENT_TEXT_LIMITS.verifyMode);
    expect(result.attendanceStatus).toHaveLength(ACS_EVENT_TEXT_LIMITS.attendanceStatus);
  });

  test('пробелы по краям срезаются, пустое — NULL', () => {
    expect(normalized(event({ name: '  Иванов И.И.  ', cardNo: '   ', attendanceStatus: '' }))).toMatchObject({
      deviceUserName: 'Иванов И.И.',
      cardNo: null,
      attendanceStatus: null,
    });
  });

  test('ведущие нули карты значимы (ADR-0011, п. 15)', () => {
    expect(normalized(event({ cardNo: '0012345678' })).cardNo).toBe('0012345678');
  });

  test('NUL и одиночные суррогаты — Postgres не примет такую строку и уронит всю страницу', () => {
    const result = normalized(event({ name: 'Ив\u0000ан\uD800ов' }));
    expect(result.deviceUserName).toBe('Иван�ов');
  });

  test('числовой employeeNo старых прошивок — строкой; employeeNoString важнее', () => {
    expect(normalized(event({ employeeNo: 42 })).employeeNo).toBe('42');
    expect(normalized(event({ employeeNo: 42, employeeNoString: '43' })).employeeNo).toBe('43');
  });

  test('не строка — NULL', () => {
    expect(normalized(event({ name: { a: 1 }, cardNo: ['1'], currentVerifyMode: true })).deviceUserName).toBeNull();
  });

  test.each([0, -1, 40000, 1.5, 'one'])('doorNo %p вне smallint 1… — NULL', (doorNo) => {
    expect(normalized(event({ doorNo, cardReaderNo: doorNo }))).toMatchObject({ doorNo: null, readerNo: null });
  });
});
