import { describe, expect, it, mock } from 'bun:test';
import { isAppException } from '@reflex/shared';
import type { Response } from 'express';
import { SseHub, type SseConnection } from './sse.hub';

function fakeConnection(overrides: Partial<SseConnection> = {}): SseConnection {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    userId: overrides.userId ?? 'user-1',
    permissions: overrides.permissions ?? new Set(),
    response: overrides.response ?? ({ end: mock(() => undefined) } as unknown as Response),
    connectedAt: overrides.connectedAt ?? new Date(),
  };
}

describe('SseHub', () => {
  it('register добавляет соединение, count его учитывает', () => {
    const hub = new SseHub();
    hub.register(fakeConnection());

    expect(hub.count()).toBe(1);
  });

  it('unregister удаляет соединение из реестра', () => {
    const hub = new SseHub();
    const connection = fakeConnection();
    hub.register(connection);

    hub.unregister(connection.id);

    expect(hub.count()).toBe(0);
  });

  it('unregister неизвестного id не бросает исключение', () => {
    const hub = new SseHub();
    expect(() => hub.unregister('unknown')).not.toThrow();
  });

  it('превышение лимита соединений на одного пользователя даёт sse.tooManyConnections', () => {
    const hub = new SseHub();
    for (let i = 0; i < 10; i += 1) {
      hub.register(fakeConnection({ userId: 'user-1' }));
    }

    try {
      hub.register(fakeConnection({ userId: 'user-1' }));
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('sse.tooManyConnections');
    }

    // Лимит per-user не мешает другим пользователям.
    expect(() => hub.register(fakeConnection({ userId: 'user-2' }))).not.toThrow();
  });

  it('превышение общего лимита соединений даёт sse.tooManyConnections', () => {
    const hub = new SseHub();
    for (let i = 0; i < 100; i += 1) {
      hub.register(fakeConnection({ userId: `user-${i}` }));
    }

    try {
      hub.register(fakeConnection({ userId: 'user-overflow' }));
      throw new Error('ожидалось исключение');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (isAppException(error)) expect(error.code).toBe('sse.tooManyConnections');
    }
  });

  it('onModuleDestroy закрывает все соединения и очищает реестр', () => {
    const hub = new SseHub();
    const end = mock(() => undefined);
    hub.register(fakeConnection({ response: { end } as unknown as Response }));
    hub.register(fakeConnection({ response: { end } as unknown as Response }));

    hub.onModuleDestroy();

    expect(end).toHaveBeenCalledTimes(2);
    expect(hub.count()).toBe(0);
  });
});
