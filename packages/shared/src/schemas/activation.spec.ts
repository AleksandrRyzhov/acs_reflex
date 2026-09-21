import { describe, expect, it } from 'bun:test';
import { activateSchema, licenseKeySchema } from './activation';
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

describe('activateSchema', () => {
  const valid = {
    licenseKey: 'eyJ2IjoxfQ.c2lnbmF0dXJl',
    login: 'admin',
    password: 'НадёжныйПароль',
    passwordConfirm: 'НадёжныйПароль',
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
    expect(activateSchema.safeParse({ ...valid, password: 'коротк', passwordConfirm: 'коротк' }).success).toBe(false);
  });

  it('отвергает логин с недопустимыми символами', () => {
    expect(activateSchema.safeParse({ ...valid, login: 'админ' }).success).toBe(false);
    expect(activateSchema.safeParse({ ...valid, login: 'ad min' }).success).toBe(false);
  });
});
