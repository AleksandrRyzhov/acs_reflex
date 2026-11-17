import { describe, expect, it } from 'bun:test';
import { DEVICE_CONNECTION_STATES, type BackupStatus, type DevicesHealth, type EventLoopLag } from '@reflex/shared';
import type { BackupStatusReading } from '../system/backup-status.service';
import { ServerHealthFeed } from '../notifications/router/server-health-feed';
import { DISK_CRITICAL_BYTES, DISK_LOW_BYTES, HealthService } from './health.service';

/**
 * Unit: сборка ответа health (шаг 81) из зависимостей-заглушек. База,
 * диск, ключ пин-кодов, vips, часы, лицензия и устройства подменяются по
 * одному — каждая проблема видна своим кодом, а 503 дают только фатальные.
 */

const HEALTHY_DEVICES: DevicesHealth = {
  total: 0,
  byState: Object.fromEntries(DEVICE_CONNECTION_STATES.map((state) => [state, 0])) as DevicesHealth['byState'],
  events: { maxLagSeconds: null, failing: 0, pollOnly: 0, storageAlarms: 0 },
  sync: { running: 0, pending: 0, failing: 0 },
  eventsPartitionsAhead: 2,
  passagePhotosLowSpace: false,
  credentialsKeyMismatch: false,
  sipNotRegistered: false,
};

interface Stubs {
  database: 'ok' | 'fails' | 'hangs';
  freeBytes: number | 'fails';
  pinKeyMismatch: boolean;
  vips: boolean;
  clock: { trusted: boolean; suspect: boolean };
  license: { restricted: boolean; degraded: boolean };
  devices: DevicesHealth;
  backup: BackupStatusReading;
  telegram: { keyMismatch: boolean; unreachable: boolean };
  archiveFailing: boolean;
  /** Прогноз заполнения карты (шаг 242); `null` — нет прогноза. */
  daysLeft: number | null;
  /** Задержка цикла событий (шаг 252); `null` — первое окно не прошло. */
  eventLoop: EventLoopLag | null;
  /** INTERCOM_ENABLED (ADR-0052). */
  intercomEnabled: boolean;
}

const HEALTHY: Stubs = {
  database: 'ok',
  freeBytes: 10 * DISK_LOW_BYTES,
  pinKeyMismatch: false,
  vips: true,
  clock: { trusted: true, suspect: false },
  license: { restricted: false, degraded: false },
  devices: HEALTHY_DEVICES,
  backup: { configured: false },
  telegram: { keyMismatch: false, unreachable: false },
  archiveFailing: false,
  daysLeft: null,
  eventLoop: null,
  intercomEnabled: true,
};

function createService(overrides: Partial<Stubs> = {}): { service: HealthService; asked: string[] } {
  const stubs = { ...HEALTHY, ...overrides };
  const asked: string[] = [];
  const prisma = {
    $queryRaw: () => {
      if (stubs.database === 'fails') return Promise.reject(new Error('connection refused'));
      if (stubs.database === 'hangs') return new Promise(() => {});
      return Promise.resolve([{ '?column?': 1 }]);
    },
  };
  const service = new HealthService(
    prisma as never,
    { photoStorageDir: '/data/photos', nodeEnv: 'production', intercomEnabled: stubs.intercomEnabled } as never,
    { getState: () => ({ licensed: true, activated: !stubs.license.restricted, ...stubs.license }) } as never,
    { serverStatus: () => stubs.clock } as never,
    { health: async () => stubs.devices } as never,
    { mismatch: stubs.pinKeyMismatch } as never,
    { available: stubs.vips, generate: async () => false },
    async (dir: string) => {
      asked.push(dir);
      if (stubs.freeBytes === 'fails') throw new Error('ENOENT');
      return stubs.freeBytes;
    },
    { read: async () => stubs.backup } as never,
    { keyMismatch: stubs.telegram.keyMismatch, unreachable: () => stubs.telegram.unreachable } as never,
    { keyMismatch: false, authFailed: () => false, unreachable: () => false } as never,
    new ServerHealthFeed(),
    { isFailing: stubs.archiveFailing } as never,
    { daysLeft: () => stubs.daysLeft } as never,
    { current: () => stubs.eventLoop } as never,
  );
  return { service, asked };
}

describe('HealthService', () => {
  it('прогноз меньше 30 дней — disk.fillingSoon', async () => {
    const result = await createService({ daysLeft: 29 }).service.check();

    expect(result.status).toBe('degraded');
    expect(result.problems).toEqual(['disk.fillingSoon']);
    expect(result.disk.daysLeft).toBe(29);
    expect((await createService({ daysLeft: 30 }).service.check()).problems).toEqual([]);
  });

  it('прогноз меньше 7 дней — только disk.fillingFast, и сервер работает', async () => {
    const result = await createService({ daysLeft: 6 }).service.check();

    expect(result.status).toBe('degraded');
    expect(result.problems).toEqual(['disk.fillingFast']);
  });

  it('уже disk.low — прогнозных кодов нет', async () => {
    const result = await createService({ daysLeft: 0, freeBytes: DISK_LOW_BYTES - 1 }).service.check();

    expect(result.problems).toEqual(['disk.low']);
    expect(result.disk.daysLeft).toBe(0);
  });

  it('прогноза нет — ни кода, ни дней', async () => {
    const result = await createService().service.check();

    expect(result.disk.daysLeft).toBeNull();
    expect(result.problems).toEqual([]);
  });

  it('автоархив журнала не удался — degraded, events.archiveFailing (шаг 235)', async () => {
    const result = await createService({ archiveFailing: true }).service.check();

    expect(result.status).toBe('degraded');
    expect(result.problems).toEqual(['events.archiveFailing']);
  });

  it('задержка цикла в ответе и не проблема (шаг 252)', async () => {
    const eventLoop: EventLoopLag = { p99Ms: 4_800, maxMs: 5_000, windowSeconds: 60 };
    const result = await createService({ eventLoop }).service.check();

    expect(result.eventLoop).toEqual(eventLoop);
    expect(result.status).toBe('ok');
    expect(result.problems).toEqual([]);
    expect((await createService().service.check()).eventLoop).toBeNull();
  });

  it('всё в порядке — ok, без проблем; версия и время ответа базы на месте', async () => {
    const result = await createService().service.check();

    expect(result.status).toBe('ok');
    expect(result.problems).toEqual([]);
    expect(result.version).toBeString();
    expect(result.database.ok).toBe(true);
    expect(result.database.latencyMs).toBeNumber();
    expect(result.devices).toEqual(HEALTHY_DEVICES);
  });

  it('база недоступна — down, устройства не читаются', async () => {
    const result = await createService({ database: 'fails' }).service.check();

    expect(result.status).toBe('down');
    expect(result.problems).toContain('database.unavailable');
    expect(result.database).toEqual({ ok: false, latencyMs: null });
    expect(result.devices).toBeNull();
  });

  it('база молчит дольше таймаута — down, а не зависший health', async () => {
    const startedAt = Date.now();
    const result = await createService({ database: 'hangs' }).service.check();

    expect(result.status).toBe('down');
    expect(result.problems).toContain('database.unavailable');
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it('места меньше порога — degraded (disk.low); меньше критического — down (disk.critical)', async () => {
    const low = await createService({ freeBytes: DISK_LOW_BYTES - 1 }).service.check();
    expect(low.status).toBe('degraded');
    expect(low.problems).toEqual(['disk.low']);
    expect(low.disk).toMatchObject({ low: true, critical: false });

    const critical = await createService({ freeBytes: DISK_CRITICAL_BYTES - 1 }).service.check();
    expect(critical.status).toBe('down');
    expect(critical.problems).toEqual(['disk.critical']);
  });

  it('каталога фото ещё нет — место считается по ближайшему существующему родителю', async () => {
    const { service, asked } = createService({ freeBytes: 'fails' });
    const result = await service.check();

    expect(asked).toEqual(['/data/photos', '/data', '/']);
    expect(result.disk.freeBytes).toBeNull();
    expect(result.problems).not.toContain('disk.low');
  });

  it('ключ пин-кодов не тот, нет vips, часы не доверены и подозрительны — каждая проблема своим кодом, сервер работает', async () => {
    const result = await createService({
      pinKeyMismatch: true,
      vips: false,
      clock: { trusted: false, suspect: true },
    }).service.check();

    expect(result.status).toBe('degraded');
    expect(result.problems).toEqual(['pinKey.mismatch', 'photoPreview.unavailable', 'clock.untrusted', 'clock.suspect']);
  });

  it('лицензия: ограниченный режим и grace-период — разные коды', async () => {
    const restricted = await createService({ license: { restricted: true, degraded: true } }).service.check();
    expect(restricted.problems).toEqual(['license.restricted']);

    const grace = await createService({ license: { restricted: false, degraded: true } }).service.check();
    expect(grace.problems).toEqual(['license.grace']);
  });

  it('устройства: чужой ключ паролей и кончающиеся партиции журнала — проблемы health', async () => {
    const result = await createService({
      devices: { ...HEALTHY_DEVICES, credentialsKeyMismatch: true, eventsPartitionsAhead: 0 },
    }).service.check();

    expect(result.status).toBe('degraded');
    expect(result.problems).toEqual(['deviceKey.mismatch', 'events.partitionsLow']);
  });

  it('терминал на связи без SIP-регистрации дольше срока — свой код, сервер работает (шаг 214)', async () => {
    const result = await createService({ devices: { ...HEALTHY_DEVICES, sipNotRegistered: true } }).service.check();
    expect(result.status).toBe('degraded');
    expect(result.problems).toContain('intercom.sipNotRegistered');
  });

  it('выключена — в состоянии нет проверок домофонии', async () => {
    const result = await createService({ intercomEnabled: false, devices: { ...HEALTHY_DEVICES, sipNotRegistered: true } }).service.check();

    expect(result.status).toBe('ok');
    expect(result.problems.some((problem) => problem.startsWith('intercom.'))).toBe(false);
  });

  it('Telegram-бот: чужой ключ токена и нет связи дольше 15 минут — свои коды, сервер работает (шаг 159)', async () => {
    const result = await createService({ telegram: { keyMismatch: true, unreachable: true } }).service.check();
    expect(result.status).toBe('degraded');
    expect(result.problems).toEqual(['telegram.keyMismatch', 'telegram.unreachable']);
  });

  describe('резервное копирование (шаг 83)', () => {
    const now = new Date('2026-10-11T12:00:00Z');
    const success = (at: string, ok = true): BackupStatus => ({
      lastAttemptAt: at,
      lastSuccessAt: ok ? at : '2026-10-10T03:30:00Z',
      ok,
      file: 'reflex-dev-20261011-033000',
      sizeBytes: 1024,
      error: ok ? null : 'носитель не подключён',
    });

    it('бэкап здесь не ведётся — ни проблем, ни поля', async () => {
      const result = await createService().service.check(now);
      expect(result.backup).toBeNull();
      expect(result.problems).toEqual([]);
    });

    it('копий ещё не было — backup.missing', async () => {
      const result = await createService({ backup: { configured: true, status: null } }).service.check(now);
      expect(result.problems).toEqual(['backup.missing']);
      expect(result.backup).toEqual({ lastSuccessAt: null, ok: false });
    });

    it('свежая удачная копия — без проблем', async () => {
      const result = await createService({ backup: { configured: true, status: success('2026-10-11T03:30:00Z') } }).service.check(now);
      expect(result.problems).toEqual([]);
      expect(result.backup).toEqual({ lastSuccessAt: '2026-10-11T03:30:00Z', ok: true });
    });

    it('последняя попытка не удалась — backup.failed; удачной копии больше 48 ч — ещё и backup.stale', async () => {
      const failed = await createService({ backup: { configured: true, status: success('2026-10-11T03:30:00Z', false) } }).service.check(now);
      expect(failed.problems).toEqual(['backup.failed']);

      const stale = await createService({ backup: { configured: true, status: success('2026-10-08T03:30:00Z') } }).service.check(now);
      expect(stale.problems).toEqual(['backup.stale']);
      expect(stale.status).toBe('degraded');
    });
  });
});
