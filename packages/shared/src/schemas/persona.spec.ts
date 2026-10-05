import { describe, expect, it } from 'bun:test';
import { savePersonaSchema } from './persona';
import { setupZodLocale } from './setup';

setupZodLocale();

const DEPARTMENT_ID = '11111111-1111-1111-8111-111111111111';
const ACCESS_GROUP_ID = '22222222-2222-2222-8222-222222222222';

function baseInput(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    lastName: 'Иванов',
    firstName: 'Иван',
    middleName: 'Иванович',
    personnelNumber: null,
    departmentId: DEPARTMENT_ID,
    accessGroupId: ACCESS_GROUP_ID,
    positionId: null,
    phone: null,
    note: null,
    validFrom: null,
    validUntil: null,
    ...overrides,
  };
}

describe('savePersonaSchema', () => {
  it('принимает минимально заполненную форму', () => {
    const result = savePersonaSchema.safeParse(baseInput());
    expect(result.success).toBe(true);
  });

  it('отчество из одних пробелов превращается в null, а не в ошибку', () => {
    const result = savePersonaSchema.safeParse(baseInput({ middleName: '   ' }));
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.middleName).toBeNull();
    }
  });

  it('отсутствие отчества — null', () => {
    const result = savePersonaSchema.safeParse(baseInput({ middleName: null }));
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.middleName).toBeNull();
    }
  });

  it('пустая фамилия — ошибка', () => {
    const result = savePersonaSchema.safeParse(baseInput({ lastName: '   ' }));
    expect(result.success).toBe(false);
  });

  it('цифры в имени — ошибка', () => {
    const result = savePersonaSchema.safeParse(baseInput({ firstName: 'Иван2' }));
    expect(result.success).toBe(false);
  });

  it('пустая строка в дате срока — null', () => {
    const result = savePersonaSchema.safeParse(baseInput({ validFrom: '', validUntil: '' }));
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.validFrom).toBeNull();
      expect(result.data.validUntil).toBeNull();
    }
  });

  it('несуществующая календарная дата — ошибка', () => {
    const result = savePersonaSchema.safeParse(baseInput({ validFrom: '2026-02-30' }));
    expect(result.success).toBe(false);
  });

  it('дата в неверном формате — ошибка', () => {
    const result = savePersonaSchema.safeParse(baseInput({ validFrom: '31.12.2026' }));
    expect(result.success).toBe(false);
  });

  it('дата раньше 2000-01-01 — ошибка', () => {
    const result = savePersonaSchema.safeParse(baseInput({ validFrom: '1999-12-31' }));
    expect(result.success).toBe(false);
  });

  it('дата позже 2037-12-31 — ошибка', () => {
    const result = savePersonaSchema.safeParse(baseInput({ validUntil: '2038-01-01' }));
    expect(result.success).toBe(false);
  });

  it('начало срока позже конца — ошибка на validUntil', () => {
    const result = savePersonaSchema.safeParse(
      baseInput({ validFrom: '2026-12-31', validUntil: '2026-01-01' }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path.join('.') === 'validUntil');
      expect(issue).toBeDefined();
    }
  });

  it('одинаковые даты начала и конца — допустимо', () => {
    const result = savePersonaSchema.safeParse(
      baseInput({ validFrom: '2026-06-15', validUntil: '2026-06-15' }),
    );
    expect(result.success).toBe(true);
  });

  it('пустая строка в табельном номере — null', () => {
    const result = savePersonaSchema.safeParse(baseInput({ personnelNumber: '' }));
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.personnelNumber).toBeNull();
    }
  });

  it('телефон с недопустимым символом — ошибка', () => {
    const result = savePersonaSchema.safeParse(baseInput({ phone: 'abc' }));
    expect(result.success).toBe(false);
  });

  it('телефон с цифрами и допустимыми символами — принимается', () => {
    const result = savePersonaSchema.safeParse(baseInput({ phone: '+375 (29) 123-45-67' }));
    expect(result.success).toBe(true);
  });

  it('e-mail и Telegram не обязательны: пустая строка — null', () => {
    const result = savePersonaSchema.safeParse(baseInput({ email: '  ', telegram: '' }));
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.email).toBeNull();
      expect(result.data.telegram).toBeNull();
    }
  });

  it('e-mail без «@» или домена — ошибка', () => {
    expect(savePersonaSchema.safeParse(baseInput({ email: 'ivanov' })).success).toBe(false);
    expect(savePersonaSchema.safeParse(baseInput({ email: 'ivanov@mail' })).success).toBe(false);
  });

  it('e-mail обрезается по краям', () => {
    const result = savePersonaSchema.safeParse(baseInput({ email: ' ivanov@mail.ru ' }));
    expect(result.success && result.data.email).toBe('ivanov@mail.ru');
  });

  it('Telegram: «@ник», ник и ссылка t.me хранятся одинаково — без «@»', () => {
    for (const input of ['@ivan_petrov', 'ivan_petrov', 'https://t.me/ivan_petrov', 't.me/ivan_petrov']) {
      const result = savePersonaSchema.safeParse(baseInput({ telegram: input }));
      expect(result.success && result.data.telegram).toBe('ivan_petrov');
    }
  });

  it('Telegram: короче 5 символов, кириллица или цифра в начале — ошибка', () => {
    for (const input of ['@ivan', 'иванов', '1ivanov', 'ivan-petrov']) {
      expect(savePersonaSchema.safeParse(baseInput({ telegram: input })).success).toBe(false);
    }
  });
});
