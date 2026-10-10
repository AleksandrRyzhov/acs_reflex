import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { isAppException } from '@reflex/shared';
import type { AppConfigService } from '../../config/app-config.service';
import { RateLimitService } from './rate-limit.service';
import { expectRejects } from '../../testing/expect-rejects';

/**
 * Unit-тесты — без реальной БД: сервис создаётся без Prisma, вся логика
 * лимита живёт в памяти (Map), поэтому мокать нечего.
 */
describe('RateLimitService', () => {
  let service: RateLimitService;

  beforeEach(() => {
    service = new RateLimitService();
  });

  afterEach(() => {
    // На случай если тест подменял Date.now.
    (Date.now as unknown as { mockRestore?: () => void }).mockRestore?.();
  });

  it('первые 4 попытки — разрешены', async () => {
    for (let i = 0; i < 4; i++) {
      await service.checkLogin('192.168.1.100');
      await service.recordAttempt('192.168.1.100');
    }
  });

  it('5-я попытка — блокировка на 300 сек', async () => {
    for (let i = 0; i < 5; i++) {
      await service.checkLogin('192.168.1.100');
      await service.recordAttempt('192.168.1.100');
    }

    try {
      await service.checkLogin('192.168.1.100');
      throw new Error('ожидалась блокировка');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) {
        expect(error.code).toBe('auth.tooManyAttempts');
        expect(error.params?.seconds).toBe(300);
      }
    }
  });

  it('ipAddress === undefined → всегда разрешено', async () => {
    for (let i = 0; i < 100; i++) {
      await service.checkLogin(undefined);
      await service.recordAttempt(undefined);
    }
    // не должна бросить — если дошли досюда, тест пройден.
    expect(true).toBe(true);
  });

  it('разные IP — разные лимиты', async () => {
    for (let i = 0; i < 5; i++) {
      await service.checkLogin('192.168.1.100');
      await service.recordAttempt('192.168.1.100');
    }

    // Второй IP может войти.
    await service.checkLogin('192.168.1.101');
  });

  it('спустя 15 минут лимит сбрасывается', async () => {
    const realNow = Date.now();
    const nowSpy = spyOn(Date, 'now').mockReturnValue(realNow);

    for (let i = 0; i < 5; i++) {
      await service.checkLogin('192.168.1.100');
      await service.recordAttempt('192.168.1.100');
    }

    // Сразу после 5-й попытки лимит исчерпан.
    await expectRejects(async () => {
      await service.checkLogin('192.168.1.100');
    });

    // Передвигаем время на 15 минут и 1 секунду вперёд.
    nowSpy.mockReturnValue(realNow + 15 * 60 * 1000 + 1000);

    // Лимит сброшен, попытка снова разрешена.
    await service.checkLogin('192.168.1.100');

    nowSpy.mockRestore();
  });

  describe('лимит зависит от окружения', () => {
    const configFor = (nodeEnv: string) => ({ nodeEnv }) as AppConfigService;

    async function attempt(target: RateLimitService, times: number): Promise<void> {
      for (let i = 0; i < times; i++) {
        await target.checkLogin('192.168.1.100');
        await target.recordAttempt('192.168.1.100');
      }
    }

    it('production — 5 попыток за 15 минут', async () => {
      const strict = new RateLimitService(undefined, configFor('production'));
      await attempt(strict, 5);
      await expectRejects(async () => {
        await strict.checkLogin('192.168.1.100');
      });
    });

    it('test — боевой лимит, как в production', async () => {
      const strict = new RateLimitService(undefined, configFor('test'));
      await attempt(strict, 5);
      await expectRejects(async () => {
        await strict.checkLogin('192.168.1.100');
      });
    });

    it('development — 5 попыток не блокируют, блокировка только после 50', async () => {
      const relaxed = new RateLimitService(undefined, configFor('development'));
      await attempt(relaxed, 49);
      await relaxed.checkLogin('192.168.1.100');

      await relaxed.recordAttempt('192.168.1.100');
      await expectRejects(async () => {
        await relaxed.checkLogin('192.168.1.100');
      });
    });

    it('development — лимит сбрасывается через минуту, блокировка не дольше окна', async () => {
      const realNow = Date.now();
      const nowSpy = spyOn(Date, 'now').mockReturnValue(realNow);
      const relaxed = new RateLimitService(undefined, configFor('development'));
      await attempt(relaxed, 50);

      try {
        await relaxed.checkLogin('192.168.1.100');
        throw new Error('ожидалась блокировка');
      } catch (error) {
        expect(isAppException(error) && error.params?.seconds).toBe(60);
      }

      nowSpy.mockReturnValue(realNow + 60 * 1000 + 1000);
      await relaxed.checkLogin('192.168.1.100');
      nowSpy.mockRestore();
    });
  });

  describe('лимит по учётке', () => {
    it('10 неудач одного логина — блокировка с любого адреса до выхода старой неудачи из окна', () => {
      const realNow = Date.now();
      const nowSpy = spyOn(Date, 'now').mockReturnValue(realNow);

      for (let i = 0; i < 9; i++) {
        service.checkAccount('chief');
        expect(service.recordAccountFailure('chief')).toBe(false);
      }
      service.checkAccount('chief');
      // Десятая неудача — ровно момент блокировки (аудит пишется один раз).
      expect(service.recordAccountFailure('Chief')).toBe(true);

      try {
        service.checkAccount('CHIEF');
        throw new Error('ожидалась блокировка');
      } catch (error) {
        expect(isAppException(error)).toBe(true);
        if (isAppException(error)) {
          expect(error.code).toBe('auth.tooManyAttempts');
          expect(error.params?.seconds).toBe(900);
        }
      }

      // Другой логин не задет.
      service.checkAccount('helpdesk');

      nowSpy.mockReturnValue(realNow + 15 * 60 * 1000 + 1000);
      service.checkAccount('chief');
      nowSpy.mockRestore();
    });
  });
});
