import { describe, expect, it } from 'bun:test';
import { PasswordService } from './password.service';

const service = new PasswordService();

describe('PasswordService', () => {
  it('верный пароль проходит проверку', async () => {
    const hash = await service.hash('пароль123');

    expect(await service.verify('пароль123', hash)).toBe(true);
  });

  it('неверный пароль не проходит проверку', async () => {
    const hash = await service.hash('пароль123');

    expect(await service.verify('другой пароль', hash)).toBe(false);
  });

  it('хэш не совпадает с исходным паролем', async () => {
    const hash = await service.hash('пароль123');

    expect(hash).not.toBe('пароль123');
  });

  it('хэш использует argon2id', async () => {
    const hash = await service.hash('пароль123');

    expect(hash.startsWith('$argon2id$')).toBe(true);
  });

  it('одинаковые пароли дают разные хэши (случайная соль)', async () => {
    const first = await service.hash('пароль123');
    const second = await service.hash('пароль123');

    expect(first).not.toBe(second);
  });
});
