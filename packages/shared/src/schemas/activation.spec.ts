import { describe, expect, it } from 'bun:test';
import { activateSchema, licenseKeySchema, passwordSchema } from './activation';
import { setupZodLocale } from './setup';

setupZodLocale();

describe('licenseKeySchema', () => {
  it('принимает настоящий ключ', () => {
    expect(licenseKeySchema.safeParse('eyJ2IjoxfQ.c2lnbmF0dXJl').success).toBe(true);
  });

  it('распознаёт код оборудования, вставленный вместо ключа', () => {
    // Реальная ошибка пользователя: обе строки показаны на одной странице.
    const hwid = '10000000abcd1234|dc:a6:32:11:22:33|035344534c33324780a1b2c3d400e1f2';
    const result = licenseKeySchema.safeParse(hwid);

    expect(result.success).toBe(false);
    if (!result.success) {
      // Подсказка должна объяснять, что делать, а не просто «неверный ключ».
      expect(result.error.issues[0]?.message).toContain('код оборудования');
      expect(result.error.issues[0]?.message).toContain('поставщику');
    }
  });

  it('сообщает о повреждённом ключе без разделителя', () => {
    const result = licenseKeySchema.safeParse('простотекстбезточки');

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain('точка');
    }
  });

  it('требует непустое значение', () => {
    expect(licenseKeySchema.safeParse('').success).toBe(false);
    expect(licenseKeySchema.safeParse('   ').success).toBe(false);
  });

  it('допускает переносы строк из письма', () => {
    expect(licenseKeySchema.safeParse('  eyJ2IjoxfQ.c2ln  ').success).toBe(true);
  });
});

describe('passwordSchema', () => {
  it('принимает пароль со всеми требованиями', () => {
    expect(passwordSchema.safeParse('Passw0rd!').success).toBe(true);
    expect(passwordSchema.safeParse('Ab1!cd').success).toBe(true);
  });

  it('требует не короче 6 символов', () => {
    const result = passwordSchema.safeParse('Ab1!c');
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toContain('6 символов');
  });

  it('требует не длиннее 15 символов', () => {
    const result = passwordSchema.safeParse('Abcdefgh1234567!');
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toContain('15 символов');
  });

  it('требует заглавную букву', () => {
    const result = passwordSchema.safeParse('passw0rd!');
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toContain('заглавную');
  });

  it('требует цифру', () => {
    const result = passwordSchema.safeParse('Password!');
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toContain('цифру');
  });

  it('требует спецсимвол', () => {
    const result = passwordSchema.safeParse('Passw0rd');
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toContain('спецсимвол');
  });

  it('принимает кириллические заглавные буквы', () => {
    // Пароль вводит русскоязычный администратор — раскладку он может
    // не переключать.
    expect(passwordSchema.safeParse('Пароль1!').success).toBe(true);
  });

  it('называет конкретную нехватку, а не общий отказ', () => {
    // Сообщение «пароль не подходит» заставляет гадать, чего не хватает.
    const result = passwordSchema.safeParse('password');
    expect(result.success).toBe(false);
    if (!result.success) {
      const messages = result.error.issues.map((i) => i.message).join(' ');
      expect(messages).toContain('заглавную');
      expect(messages).toContain('цифру');
      expect(messages).toContain('спецсимвол');
    }
  });
});

describe('activateSchema', () => {
  const valid = {
    licenseKey: 'eyJ2IjoxfQ.c2lnbmF0dXJl',
    login: 'admin',
    password: 'Passw0rd!',
    passwordConfirm: 'Passw0rd!',
  };

  it('принимает корректные данные', () => {
    expect(activateSchema.safeParse(valid).success).toBe(true);
  });

  it('требует совпадения паролей', () => {
    const result = activateSchema.safeParse({ ...valid, passwordConfirm: 'другой' });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['passwordConfirm']);
    }
  });

  it('отвергает короткий пароль', () => {
    expect(activateSchema.safeParse({ ...valid, password: 'abc', passwordConfirm: 'abc' }).success).toBe(false);
  });

  it('отвергает логин с недопустимыми символами', () => {
    expect(activateSchema.safeParse({ ...valid, login: 'админ' }).success).toBe(false);
    expect(activateSchema.safeParse({ ...valid, login: 'ad min' }).success).toBe(false);
  });
});
