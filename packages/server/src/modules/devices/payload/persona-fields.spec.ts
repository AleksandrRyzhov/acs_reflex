import { describe, expect, it } from 'bun:test';
import { formatEmployeeNo, formatTerminalName, formatTerminalValidity } from './persona-fields';

// F-KD-3323PMC limits (recon В8), passed in as the capabilities would be.
const NAME_MAX_BYTES = 128;
const EMPLOYEE_NO_MAX_LENGTH = 32;
const VALID_BOUNDS = { min: '2000-01-01', max: '2037-12-31' };

const bytes = (value: string) => new TextEncoder().encode(value).length;

describe('formatEmployeeNo', () => {
  it('employeeNo = String(terminal_no)', () => {
    expect(formatEmployeeNo(1, EMPLOYEE_NO_MAX_LENGTH)).toBe('1');
    expect(formatEmployeeNo(2_147_483_647, EMPLOYEE_NO_MAX_LENGTH)).toBe('2147483647');
  });

  it('только символы, которые принимает терминал ([A-Za-z0-9]{1,32})', () => {
    expect(formatEmployeeNo(4_000_123, EMPLOYEE_NO_MAX_LENGTH)).toMatch(/^[A-Za-z0-9]{1,32}$/);
  });

  it('не влезает в лимит устройства — отказ, а не обрезка (обрезанный номер — чужой)', () => {
    expect(formatEmployeeNo(99_999, 5)).toBe('99999');
    expect(() => formatEmployeeNo(100_000, 5)).toThrow(RangeError);
  });

  it('ноль, отрицательный и дробный номер — ошибка программы', () => {
    expect(() => formatEmployeeNo(0, EMPLOYEE_NO_MAX_LENGTH)).toThrow(RangeError);
    expect(() => formatEmployeeNo(-1, EMPLOYEE_NO_MAX_LENGTH)).toThrow(RangeError);
    expect(() => formatEmployeeNo(1.5, EMPLOYEE_NO_MAX_LENGTH)).toThrow(RangeError);
  });
});

describe('formatTerminalName', () => {
  const ivanov = { lastName: 'Иванов', firstName: 'Иван', middleName: 'Иванович' };

  it('влезает — полное ФИО', () => {
    expect(formatTerminalName(ivanov, NAME_MAX_BYTES)).toBe('Иванов Иван Иванович');
    expect(formatTerminalName({ ...ivanov, middleName: null }, NAME_MAX_BYTES)).toBe('Иванов Иван');
  });

  it('лимит — в байтах, не в символах: 64 кириллические буквы влезают в 128, 65 — нет (В8)', () => {
    const exactly = { lastName: 'Ж'.repeat(52), firstName: 'Ж'.repeat(5), middleName: 'Ж'.repeat(5) };
    // 62 буквы + 2 пробела = 126 байт — полностью.
    expect(formatTerminalName(exactly, NAME_MAX_BYTES)).toBe(`${'Ж'.repeat(52)} ЖЖЖЖЖ ЖЖЖЖЖ`);

    // 64 буквы + 2 пробела = 130 байт: 64 символа по счёту строки влезли бы, по байтам — нет.
    const over = { lastName: 'Ж'.repeat(54), firstName: 'Ж'.repeat(5), middleName: 'Ж'.repeat(5) };
    expect(formatTerminalName(over, NAME_MAX_BYTES)).toBe(`${'Ж'.repeat(54)} Ж.Ж.`);
  });

  it('не влезает — «Фамилия И.О.»', () => {
    expect(formatTerminalName(ivanov, 20)).toBe('Иванов И.И.');
    expect(formatTerminalName({ ...ivanov, middleName: null }, 20)).toBe('Иванов И.');
  });

  it('инициал — первая буква части: дефис и апостроф в начале пропускаются, строчная становится заглавной', () => {
    const name = { lastName: 'Д’Артаньян', firstName: '-анна-мария', middleName: '’ольга' };
    // «Д’Артаньян А.О.» — 28 байт (’ — 3 байта), полное ФИО — 54.
    expect(formatTerminalName(name, 30)).toBe('Д’Артаньян А.О.');
  });

  it('и сокращение не влезает — обрезка по границе символа, без половины буквы', () => {
    const long = { lastName: 'Щ'.repeat(70), firstName: 'Иван', middleName: 'Иванович' };
    const result = formatTerminalName(long, NAME_MAX_BYTES);
    expect(result).toBe('Щ'.repeat(64));
    expect(bytes(result)).toBe(128);

    // Нечётный лимит: 2-байтовая буква не режется пополам — остаётся 126 байт.
    expect(formatTerminalName(long, 127)).toBe('Щ'.repeat(63));
  });

  it('символ вне BMP (суррогатная пара, 4 байта) не режется пополам', () => {
    const name = { lastName: `ABC${'𝔸'.repeat(3)}`, firstName: 'B', middleName: null };
    // «ABC𝔸𝔸𝔸 B.» = 3 + 12 + 3 = 18 байт; в 10 байт — «ABC𝔸» (7), следующий 𝔸 уже не влезает.
    expect(formatTerminalName(name, 10)).toBe('ABC𝔸');
  });

  it('обрезка не оставляет пробел в конце', () => {
    const name = { lastName: 'Иванов', firstName: 'Иван', middleName: 'Иванович' };
    // «Иванов И.И.»: 12 байт фамилии, затем пробел — при лимите 13 он был бы последним.
    expect(formatTerminalName(name, 13)).toBe('Иванов');
  });

  it('санитизация: переводы строк и табуляции внутри частей — один пробел', () => {
    const name = { lastName: 'Иванов\nПетров', firstName: ' Иван\t\tИван ', middleName: '' };
    expect(formatTerminalName(name, NAME_MAX_BYTES)).toBe('Иванов Петров Иван Иван');
  });

  it('спецсимволы и «ё» не трогаются — терминал принимает их без изменений (В8)', () => {
    const name = { lastName: 'Ёлкин-Ёжиков', firstName: 'О’Нил', middleName: null };
    expect(formatTerminalName(name, NAME_MAX_BYTES)).toBe('Ёлкин-Ёжиков О’Нил');
  });

  it('одиночный суррогат не превращается в лишние байты U+FFFD мимо подсчёта', () => {
    const name = { lastName: 'Ab\uD800', firstName: 'C', middleName: null };
    const result = formatTerminalName(name, NAME_MAX_BYTES);
    expect(result.isWellFormed()).toBe(true);
    expect(result).toBe('Ab� C');
  });

  it('лимит меньше одного символа — ошибка программы, пустое имя не отправляется', () => {
    expect(() => formatTerminalName(ivanov, 3)).toThrow(RangeError);
    expect(formatTerminalName({ lastName: '𝔸𝔸', firstName: 'Б', middleName: null }, 4)).toBe('𝔸');
  });
});

describe('formatTerminalValidity', () => {
  it('обе даты включительно: с 00:00:00 первого дня по 23:59:59 последнего, без смещения', () => {
    expect(formatTerminalValidity({ validFrom: '2026-01-15', validUntil: '2026-12-31' }, VALID_BOUNDS)).toEqual({
      enable: true,
      beginTime: '2026-01-15T00:00:00',
      endTime: '2026-12-31T23:59:59',
      timeType: 'local',
    });
  });

  it('открытый конец — граница устройства', () => {
    const open = formatTerminalValidity({ validFrom: null, validUntil: null }, VALID_BOUNDS);
    expect(open.beginTime).toBe('2000-01-01T00:00:00');
    expect(open.endTime).toBe('2037-12-31T23:59:59');

    const onlyUntil = formatTerminalValidity({ validFrom: null, validUntil: '2026-06-30' }, VALID_BOUNDS);
    expect(onlyUntil.beginTime).toBe('2000-01-01T00:00:00');
    expect(onlyUntil.endTime).toBe('2026-06-30T23:59:59');
  });

  it('дата вне диапазона устройства прижимается к границе', () => {
    const narrow = { min: '2010-01-01', max: '2030-12-31' };
    const result = formatTerminalValidity({ validFrom: '2005-03-01', validUntil: '2035-01-01' }, narrow);
    expect(result.beginTime).toBe('2010-01-01T00:00:00');
    expect(result.endTime).toBe('2030-12-31T23:59:59');
  });

  it('срок, целиком ушедший за границу, остаётся непустым и не переворачивается', () => {
    const narrow = { min: '2010-01-01', max: '2030-12-31' };
    const past = formatTerminalValidity({ validFrom: '2001-01-01', validUntil: '2005-01-01' }, narrow);
    expect(past.beginTime <= past.endTime).toBe(true);
  });

  it('результат не зависит от часового пояса процесса', () => {
    const before = process.env.TZ;
    try {
      process.env.TZ = 'Pacific/Kiritimati';
      const far = formatTerminalValidity({ validFrom: '2026-01-01', validUntil: '2026-01-01' }, VALID_BOUNDS);
      process.env.TZ = 'Europe/Minsk';
      const near = formatTerminalValidity({ validFrom: '2026-01-01', validUntil: '2026-01-01' }, VALID_BOUNDS);
      expect(far).toEqual(near);
      expect(near.beginTime).toBe('2026-01-01T00:00:00');
    } finally {
      process.env.TZ = before;
    }
  });

  it('не дата — ошибка программы', () => {
    expect(() => formatTerminalValidity({ validFrom: '01.02.2026', validUntil: null }, VALID_BOUNDS)).toThrow(RangeError);
    expect(() => formatTerminalValidity({ validFrom: null, validUntil: null }, { min: '2037-12-31', max: '2000-01-01' })).toThrow(
      RangeError,
    );
  });
});
