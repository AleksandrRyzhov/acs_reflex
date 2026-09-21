import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { isAppException } from '@reflex/shared';
import { RateLimitService } from './rate-limit.service';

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
      await expect(async () => {
        await service.checkLogin('192.168.1.100');
      }).not.toThrow();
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
    await expect(async () => {
      await service.checkLogin('192.168.1.101');
    }).not.toThrow();
  });

  it('спустя 15 минут лимит сбрасывается', async () => {
    const realNow = Date.now();
    const nowSpy = spyOn(Date, 'now').mockReturnValue(realNow);

    for (let i = 0; i < 5; i++) {
      await service.checkLogin('192.168.1.100');
      await service.recordAttempt('192.168.1.100');
    }

    // Сразу после 5-й попытки лимит исчерпан.
    await expect(async () => {
      await service.checkLogin('192.168.1.100');
    }).toThrow();

    // Передвигаем время на 15 минут и 1 секунду вперёд.
    nowSpy.mockReturnValue(realNow + 15 * 60 * 1000 + 1000);

    // Лимит сброшен, попытка снова разрешена.
    await expect(async () => {
      await service.checkLogin('192.168.1.100');
    }).not.toThrow();

    nowSpy.mockRestore();
  });
});
