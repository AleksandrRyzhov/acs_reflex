import { describe, expect, it } from 'bun:test';
import { parseEnv } from './env.schema';

const valid = {
  DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/reflex?schema=public',
  PIN_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
};

describe('parseEnv', () => {
  it('принимает минимальную корректную конфигурацию', () => {
    const env = parseEnv(valid);

    expect(env.DATABASE_URL).toBe(valid.DATABASE_URL);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
  });

  it('приводит PORT из строки к числу', () => {
    // Переменные окружения всегда строки, а в коде нужен number.
    const env = parseEnv({ ...valid, PORT: '8080' });

    expect(env.PORT).toBe(8080);
    expect(typeof env.PORT).toBe('number');
  });

  it('падает без DATABASE_URL', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it('падает при неверной схеме подключения', () => {
    expect(() => parseEnv({ DATABASE_URL: 'mysql://localhost/db' })).toThrow(/postgresql/);
  });

  it('падает при недопустимом NODE_ENV', () => {
    expect(() => parseEnv({ ...valid, NODE_ENV: 'staging' })).toThrow();
  });

  it('падает при PORT вне диапазона', () => {
    expect(() => parseEnv({ ...valid, PORT: '70000' })).toThrow();
    expect(() => parseEnv({ ...valid, PORT: '0' })).toThrow();
  });

  it('сообщает обо всех проблемах сразу', () => {
    // Чинить конфигурацию по одной переменной за запуск неудобно.
    try {
      parseEnv({ NODE_ENV: 'staging', PORT: 'abc' });
      throw new Error('должно было выбросить исключение');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('NODE_ENV');
      expect(message).toContain('PORT');
      expect(message).toContain('DATABASE_URL');
    }
  });

  describe('PIN_MASTER_KEY', () => {
    it('без ключа падает и объясняет, что нужно', () => {
      const { PIN_MASTER_KEY: _omitted, ...withoutKey } = valid;
      expect(() => parseEnv(withoutKey)).toThrow(/PIN_MASTER_KEY обязателен: base64 от 32 случайных байт/);
    });

    it('16 байт вместо 32 — падает', () => {
      const short = Buffer.alloc(16, 7).toString('base64');
      expect(() => parseEnv({ ...valid, PIN_MASTER_KEY: short })).toThrow(/PIN_MASTER_KEY: base64 от 32/);
    });

    it('мусор вместо base64 — падает, даже если декодируется в 32 байта', () => {
      // Посторонние символы Buffer.from(..., 'base64') молча пропускает —
      // длина совпала бы, а ключ был бы другим.
      const noisy = `${valid.PIN_MASTER_KEY.slice(0, 20)}!!${valid.PIN_MASTER_KEY.slice(20)}`;
      expect(Buffer.from(noisy, 'base64').length).toBe(32);
      expect(() => parseEnv({ ...valid, PIN_MASTER_KEY: noisy })).toThrow(/PIN_MASTER_KEY/);
      expect(() => parseEnv({ ...valid, PIN_MASTER_KEY: 'не ключ' })).toThrow(/PIN_MASTER_KEY/);
    });
  });

  it('фото: по умолчанию data/photos и без X-Accel', () => {
    const env = parseEnv(valid);

    expect(env.PHOTO_STORAGE_DIR).toBe('data/photos');
    expect(env.PHOTO_X_ACCEL_PREFIX).toBe('');
  });

  it('подсказывает про .env.example', () => {
    expect(() => parseEnv({})).toThrow(/\.env\.example/);
  });
});
