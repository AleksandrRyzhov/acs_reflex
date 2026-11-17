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

  it('HOST по умолчанию — только loopback: снаружи сервер доступен лишь через nginx', () => {
    expect(parseEnv(valid).HOST).toBe('127.0.0.1');
    expect(parseEnv({ ...valid, HOST: '0.0.0.0' }).HOST).toBe('0.0.0.0');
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

  describe('PUBLIC_BASE_URL', () => {
    it('не задан или пуст — undefined', () => {
      expect(parseEnv(valid).PUBLIC_BASE_URL).toBeUndefined();
      expect(parseEnv({ ...valid, PUBLIC_BASE_URL: '  ' }).PUBLIC_BASE_URL).toBeUndefined();
    });

    it('https и http с портом — origin без завершающей косой черты', () => {
      expect(parseEnv({ ...valid, PUBLIC_BASE_URL: 'https://skud.example.ru/' }).PUBLIC_BASE_URL).toBe(
        'https://skud.example.ru',
      );
      expect(parseEnv({ ...valid, PUBLIC_BASE_URL: 'http://192.168.0.10:8080' }).PUBLIC_BASE_URL).toBe(
        'http://192.168.0.10:8080',
      );
    });

    it('путь, запрос, другая схема или не адрес — падает', () => {
      for (const value of ['https://skud.example.ru/app', 'https://skud.example.ru/?a=1', 'ftp://skud', 'skud.example.ru']) {
        expect(() => parseEnv({ ...valid, PUBLIC_BASE_URL: value })).toThrow('PUBLIC_BASE_URL');
      }
    });
  });

  it('фото: по умолчанию data/photos и без X-Accel', () => {
    const env = parseEnv(valid);

    expect(env.PHOTO_STORAGE_DIR).toBe('data/photos');
    expect(env.PHOTO_X_ACCEL_PREFIX).toBe('');
  });

  describe('устройства', () => {
    it('значения по умолчанию: фон включён, частные сети, срок кадров не задан', () => {
      const env = parseEnv(valid);

      expect(env.DEVICE_WORKERS_ENABLED).toBe(true);
      expect(env.DEVICE_DEBUG).toBe(false);
      expect(env.DEVICE_CLOCK_TRUST).toBe('auto');
      expect(env.DEVICE_ALLOWED_NETWORKS).toEqual(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7']);
      expect(env.PASSAGE_PHOTOS_DIR).toBe('data/passage-photos');
      // Срок — в storage_settings (ADR-0047, п. 2): без переменной — не задан.
      expect(env.PASSAGE_PHOTOS_RETENTION_DAYS).toBeUndefined();
    });

    it('DEVICE_WORKERS_ENABLED=false выключает фон — строка "false" не превращается в true', () => {
      expect(parseEnv({ ...valid, DEVICE_WORKERS_ENABLED: 'false' }).DEVICE_WORKERS_ENABLED).toBe(false);
      expect(parseEnv({ ...valid, DEVICE_DEBUG: 'true' }).DEVICE_DEBUG).toBe(true);
      expect(() => parseEnv({ ...valid, DEVICE_WORKERS_ENABLED: 'maybe' })).toThrow(/DEVICE_WORKERS_ENABLED/);
    });

    it('DEVICE_CLOCK_TRUST — только auto, trusted, never', () => {
      expect(parseEnv({ ...valid, DEVICE_CLOCK_TRUST: 'never' }).DEVICE_CLOCK_TRUST).toBe('never');
      expect(() => parseEnv({ ...valid, DEVICE_CLOCK_TRUST: 'always' })).toThrow(/DEVICE_CLOCK_TRUST/);
    });

    it('DEVICE_ALLOWED_NETWORKS: список CIDR, пробелы и пустые элементы отбрасываются', () => {
      const env = parseEnv({ ...valid, DEVICE_ALLOWED_NETWORKS: ' 192.168.10.0/24, ,10.1.0.0/16 ' });

      expect(env.DEVICE_ALLOWED_NETWORKS).toEqual(['192.168.10.0/24', '10.1.0.0/16']);
    });

    it('DEVICE_ALLOWED_NETWORKS: адрес без префикса, имя узла и пустой список — падает', () => {
      expect(() => parseEnv({ ...valid, DEVICE_ALLOWED_NETWORKS: '192.168.10.1' })).toThrow(/DEVICE_ALLOWED_NETWORKS/);
      expect(() => parseEnv({ ...valid, DEVICE_ALLOWED_NETWORKS: 'lan/24' })).toThrow(/DEVICE_ALLOWED_NETWORKS/);
      expect(() => parseEnv({ ...valid, DEVICE_ALLOWED_NETWORKS: ' , ' })).toThrow(/DEVICE_ALLOWED_NETWORKS/);
    });

    it('INTERCOM_ENABLED не задана — выключено', () => {
      expect(parseEnv(valid).INTERCOM_ENABLED).toBe(false);
      expect(parseEnv({ ...valid, INTERCOM_ENABLED: 'true' }).INTERCOM_ENABLED).toBe(true);
      expect(parseEnv({ ...valid, INTERCOM_ENABLED: 'false' }).INTERCOM_ENABLED).toBe(false);
      expect(() => parseEnv({ ...valid, INTERCOM_ENABLED: 'maybe' })).toThrow(/INTERCOM_ENABLED/);
    });

    it('SIP-станция: порт 5060 и все интерфейсы, порт 0 допустим', () => {
      expect(parseEnv(valid).INTERCOM_SIP_PORT).toBe(5060);
      expect(parseEnv(valid).INTERCOM_SIP_BIND).toBe('0.0.0.0');
      expect(parseEnv(valid).INTERCOM_SIP_ADVERTISED_HOST).toBeUndefined();
      expect(parseEnv({ ...valid, INTERCOM_SIP_ADVERTISED_HOST: '203.0.113.10' }).INTERCOM_SIP_ADVERTISED_HOST).toBe('203.0.113.10');
      expect(parseEnv({ ...valid, INTERCOM_SIP_ADVERTISED_HOST: ' ' }).INTERCOM_SIP_ADVERTISED_HOST).toBeUndefined();
      expect(parseEnv({ ...valid, INTERCOM_SIP_PORT: '0' }).INTERCOM_SIP_PORT).toBe(0);
      expect(() => parseEnv({ ...valid, INTERCOM_SIP_PORT: '70000' })).toThrow(/INTERCOM_SIP_PORT/);
      expect(() => parseEnv({ ...valid, INTERCOM_SIP_BIND: ' ' })).toThrow(/INTERCOM_SIP_BIND/);
      expect(parseEnv(valid).INTERCOM_RTP_PORTS).toEqual({ ephemeral: false, first: 40000, last: 40099 });
      expect(parseEnv({ ...valid, INTERCOM_RTP_PORTS: '0' }).INTERCOM_RTP_PORTS).toEqual({ ephemeral: true });
      expect(() => parseEnv({ ...valid, INTERCOM_RTP_PORTS: '40000' })).toThrow(/INTERCOM_RTP_PORTS/);
      expect(() => parseEnv({ ...valid, INTERCOM_RTP_PORTS: '40000-40000' })).toThrow(/INTERCOM_RTP_PORTS/);
    });

    it('сроки хранения — только первый запуск: заданное число передаётся, вне диапазона запуск не роняет (ADR-0047)', () => {
      expect(parseEnv({ ...valid, PASSAGE_PHOTOS_RETENTION_DAYS: '180' }).PASSAGE_PHOTOS_RETENTION_DAYS).toBe(180);
      expect(parseEnv({ ...valid, PASSAGE_PHOTOS_RETENTION_DAYS: '0' }).PASSAGE_PHOTOS_RETENTION_DAYS).toBe(0);
      expect(parseEnv({ ...valid, INTERCOM_SNAPSHOT_RETENTION_DAYS: '30' }).INTERCOM_SNAPSHOT_RETENTION_DAYS).toBe(30);
      expect(parseEnv(valid).INTERCOM_SNAPSHOT_RETENTION_DAYS).toBeUndefined();
      expect(() => parseEnv({ ...valid, PASSAGE_PHOTOS_RETENTION_DAYS: 'abc' })).toThrow(/PASSAGE_PHOTOS_RETENTION_DAYS/);
    });

    it('оригиналы документов: срок не задан, 0 — не хранить, отрицательный срок — падает (ADR-0041, ADR-0047)', () => {
      const env = parseEnv(valid);
      expect(env.REPORT_ORIGINALS_DIR).toBe('data/report-originals');
      expect(env.REPORT_ORIGINALS_RETENTION_DAYS).toBeUndefined();
      expect(parseEnv({ ...valid, REPORT_ORIGINALS_RETENTION_DAYS: '0' }).REPORT_ORIGINALS_RETENTION_DAYS).toBe(0);
      expect(() => parseEnv({ ...valid, REPORT_ORIGINALS_RETENTION_DAYS: '-1' })).toThrow(/REPORT_ORIGINALS_RETENTION_DAYS/);
    });

    it('прежние сроки хранения журнала из старого .env не мешают запуску (ADR-0023, п. 7)', () => {
      const env = parseEnv({ ...valid, EVENTS_RETENTION_DAYS: '365', ACCESS_EVENTS_RETENTION_DAYS: '0' });

      expect(env).not.toHaveProperty('EVENTS_RETENTION_DAYS');
      expect(env).not.toHaveProperty('ACCESS_EVENTS_RETENTION_DAYS');
    });
  });

  it('MEMORY_PROFILE: без переменной — large (прежние пул и лимиты), чужое имя — падает (ADR-0039)', () => {
    expect(parseEnv(valid).MEMORY_PROFILE).toBe('large');
    expect(parseEnv({ ...valid, MEMORY_PROFILE: 'small' }).MEMORY_PROFILE).toBe('small');
    expect(() => parseEnv({ ...valid, MEMORY_PROFILE: 'tiny' })).toThrow(/MEMORY_PROFILE/);
  });

  it('подсказывает про .env.example', () => {
    expect(() => parseEnv({})).toThrow(/\.env\.example/);
  });
});
