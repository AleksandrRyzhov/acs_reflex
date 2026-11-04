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
    minBroadcastId: overrides.minBroadcastId ?? 0n,
    sessionTokenHash: overrides.sessionTokenHash ?? 'session-1',
    sessionExpiresAt: overrides.sessionExpiresAt ?? new Date(Date.now() + 3_600_000),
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

  it('broadcast отправляет сообщение только соединениям с нужным правом', () => {
    const hub = new SseHub();
    const write = mock(() => true);
    const withPermission = fakeConnection({
      permissions: new Set(['users.view']),
      response: { write } as unknown as Response,
    });
    const withoutPermission = fakeConnection({
      permissions: new Set(),
      response: { write } as unknown as Response,
    });
    hub.register(withPermission);
    hub.register(withoutPermission);

    hub.broadcast({ id: '1', type: 'user.created', data: { ids: { userId: 'u1' } } });

    expect(write).toHaveBeenCalledTimes(1);
  });

  it('broadcast формирует SSE-кадр с id, event и data', () => {
    const hub = new SseHub();
    const write = mock((_chunk: Buffer) => true);
    hub.register(
      fakeConnection({ permissions: new Set(['users.view']), response: { write } as unknown as Response }),
    );

    hub.broadcast({ id: '42', type: 'user.created', data: { ids: { userId: 'u1' } } });

    const payload = write.mock.calls[0]?.[0]?.toString();
    expect(payload).toContain('id: 42');
    expect(payload).toContain('event: user.created');
    expect(payload).toContain('"userId":"u1"');
  });

  it('broadcast без подключений не бросает исключение', () => {
    const hub = new SseHub();
    expect(() => hub.broadcast({ id: '1', type: 'user.created', data: { ids: {} } })).not.toThrow();
  });

  it('broadcast не отправляет соединению сообщение с id не больше minBroadcastId', () => {
    const hub = new SseHub();
    const write = mock(() => true);
    hub.register(
      fakeConnection({
        permissions: new Set(['users.view']),
        response: { write } as unknown as Response,
        minBroadcastId: 5n,
      }),
    );

    hub.broadcast({ id: '5', type: 'user.created', data: { ids: {} } });
    hub.broadcast({ id: '3', type: 'user.created', data: { ids: {} } });
    expect(write).not.toHaveBeenCalled();

    hub.broadcast({ id: '6', type: 'user.created', data: { ids: {} } });
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('падение записи в одно соединение не прерывает рассылку остальным', () => {
    const hub = new SseHub();
    const failing = fakeConnection({
      permissions: new Set(['users.view']),
      response: {
        write: () => {
          throw new Error('сокет разорван');
        },
      } as unknown as Response,
    });
    const ok = mock(() => true);
    const healthy = fakeConnection({
      permissions: new Set(['users.view']),
      response: { write: ok } as unknown as Response,
    });
    hub.register(failing);
    hub.register(healthy);

    expect(() =>
      hub.broadcast({ id: '1', type: 'user.created', data: { ids: {} } }),
    ).not.toThrow();
    expect(ok).toHaveBeenCalledTimes(1);
  });

  describe('broadcastTransient (шаг 95)', () => {
    it('кадр без строки id: — не сдвигает Last-Event-ID и не участвует в догоне', () => {
      const hub = new SseHub();
      const write = mock((_chunk: Buffer) => true);
      hub.register(
        fakeConnection({ permissions: new Set(['devices.view']), response: { write } as unknown as Response }),
      );

      hub.broadcastTransient('device.statusChanged', { deviceId: 'd1' });

      expect(write.mock.calls[0]?.[0]?.toString()).toBe('event: device.statusChanged\ndata: {"ids":{"deviceId":"d1"}}\n\n');
    });

    it('sendTransientToUsers — только этим пользователям и без проверки права', () => {
      const hub = new SseHub();
      const anna = mock((_chunk: Buffer) => true);
      const stranger = mock((_chunk: Buffer) => true);
      const annaAgain = mock((_chunk: Buffer) => true);
      hub.register(
        fakeConnection({
          userId: 'anna',
          permissions: new Set(),
          response: { write: anna } as unknown as Response,
        }),
      );
      hub.register(
        fakeConnection({
          userId: 'stranger',
          permissions: new Set(['intercom.manage']),
          response: { write: stranger } as unknown as Response,
        }),
      );
      hub.register(
        fakeConnection({
          userId: 'anna',
          permissions: new Set(),
          response: { write: annaAgain } as unknown as Response,
        }),
      );

      hub.sendTransientToUsers('intercom.callForMe', { callId: 'abc' }, ['anna']);

      const frame = 'event: intercom.callForMe\ndata: {"ids":{"callId":"abc"}}\n\n';
      expect(anna.mock.calls[0]?.[0]?.toString()).toBe(frame);
      expect(annaAgain.mock.calls[0]?.[0]?.toString()).toBe(frame);
      expect(stranger).not.toHaveBeenCalled();
    });

    it('уходит только соединениям с правом из каталога', () => {
      const hub = new SseHub();
      const allowed = mock(() => true);
      const denied = mock(() => true);
      hub.register(
        fakeConnection({ permissions: new Set(['journal.view']), response: { write: allowed } as unknown as Response }),
      );
      hub.register(
        fakeConnection({ permissions: new Set(['devices.view']), response: { write: denied } as unknown as Response }),
      );

      hub.broadcastTransient('journal.appended', {});

      expect(allowed).toHaveBeenCalledTimes(1);
      expect(denied).not.toHaveBeenCalled();
    });

    it('порог minBroadcastId транзитные кадры не отсекает — он про записи outbox', () => {
      const hub = new SseHub();
      const write = mock(() => true);
      hub.register(
        fakeConnection({
          permissions: new Set(['devices.view']),
          response: { write } as unknown as Response,
          minBroadcastId: 1_000n,
        }),
      );

      hub.broadcastTransient('device.syncProgress', { deviceId: 'd1' });

      expect(write).toHaveBeenCalledTimes(1);
    });

    it('падение записи в одно соединение не прерывает рассылку остальным', () => {
      const hub = new SseHub();
      const ok = mock(() => true);
      hub.register(
        fakeConnection({
          permissions: new Set(['devices.view']),
          response: {
            write: () => {
              throw new Error('сокет разорван');
            },
          } as unknown as Response,
        }),
      );
      hub.register(fakeConnection({ permissions: new Set(['devices.view']), response: { write: ok } as unknown as Response }));

      hub.broadcastTransient('device.statusChanged', { deviceId: 'd1' });

      expect(ok).toHaveBeenCalledTimes(1);
    });
  });

  it('connectionsOf возвращает соединения только указанного пользователя', () => {
    const hub = new SseHub();
    const connection = fakeConnection({ userId: 'user-1' });
    hub.register(connection);
    hub.register(fakeConnection({ userId: 'user-2' }));

    expect(hub.connectionsOf('user-1')).toEqual([connection]);
    expect(hub.connectionsOf('unknown')).toEqual([]);
  });

  it('disconnect завершает ответ и убирает соединение из реестра', () => {
    const hub = new SseHub();
    const end = mock(() => undefined);
    const connection = fakeConnection({ response: { end } as unknown as Response });
    hub.register(connection);

    hub.disconnect(connection.id);

    expect(end).toHaveBeenCalledTimes(1);
    expect(hub.count()).toBe(0);
  });

  describe('кадр один на всех (шаг 193)', () => {
    it('broadcast пишет во все соединения один и тот же буфер', () => {
      const hub = new SseHub();
      const writes: Buffer[] = [];
      const write = mock((chunk: Buffer) => {
        writes.push(chunk);
        return true;
      });
      for (let i = 0; i < 3; i += 1) {
        hub.register(fakeConnection({ permissions: new Set(['users.view']), response: { write } as unknown as Response }));
      }

      hub.broadcast({ id: '1', type: 'user.created', data: { ids: { userId: 'u1' } } });

      expect(writes).toHaveLength(3);
      expect(writes[0]).toBeInstanceOf(Buffer);
      expect(writes[1]).toBe(writes[0]!);
      expect(writes[2]).toBe(writes[0]!);
    });

    it('соединение с переполненным буфером закрывается, остальные получают кадр', () => {
      const hub = new SseHub();
      const stuckWrite = mock(() => true);
      const stuckEnd = mock(() => undefined);
      const stuck = fakeConnection({
        permissions: new Set(['users.view']),
        response: { write: stuckWrite, end: stuckEnd, writableLength: 2 * 1024 * 1024 } as unknown as Response,
      });
      const healthyWrite = mock(() => true);
      hub.register(stuck);
      hub.register(
        fakeConnection({ permissions: new Set(['users.view']), response: { write: healthyWrite, writableLength: 0 } as unknown as Response }),
      );

      hub.broadcast({ id: '1', type: 'user.created', data: { ids: {} } });

      expect(stuckWrite).not.toHaveBeenCalled();
      expect(stuckEnd).toHaveBeenCalledTimes(1);
      expect(hub.count()).toBe(1);
      expect(healthyWrite).toHaveBeenCalledTimes(1);
    });

    it('heartbeat пишет всем соединениям, без строки id:, независимо от прав', () => {
      const hub = new SseHub();
      const writes: Buffer[] = [];
      const write = mock((chunk: Buffer) => {
        writes.push(chunk);
        return true;
      });
      hub.register(fakeConnection({ permissions: new Set(), response: { write } as unknown as Response }));
      hub.register(fakeConnection({ permissions: new Set(['users.view']), response: { write } as unknown as Response }));

      hub.heartbeat();

      expect(writes).toHaveLength(2);
      expect(writes[0]!.toString()).toBe('event: sse.heartbeat\ndata: {}\n\n');
      expect(writes[1]).toBe(writes[0]!);
    });
  });

  describe('смена прав без разрыва (ADR-0036)', () => {
    it('suspendUser — потокам оператора не уходит ничего; applyPermissions — новые права и личный кадр', () => {
      const hub = new SseHub();
      const writes: string[] = [];
      const end = mock(() => undefined);
      const response = { write: (chunk: Buffer) => writes.push(chunk.toString()), end } as unknown as Response;
      hub.register(fakeConnection({ userId: 'op', permissions: new Set(['users.view']), response }));
      const otherWrite = mock(() => true);
      hub.register(
        fakeConnection({ userId: 'other', permissions: new Set(['users.view']), response: { write: otherWrite } as unknown as Response }),
      );
      const epoch = hub.revocationEpoch();

      hub.suspendUser('op');
      hub.broadcast({ id: '1', type: 'user.created', data: { ids: {} } });

      expect(writes).toEqual([]);
      expect(otherWrite).toHaveBeenCalledTimes(1);
      expect(hub.revocationEpoch()).toBeGreaterThan(epoch);

      hub.applyPermissions('op', new Set(['devices.view']));
      hub.broadcast({ id: '2', type: 'user.created', data: { ids: {} } });
      hub.broadcastTransient('device.statusChanged', { deviceId: 'd1' });

      expect(writes[0]).toBe('event: sse.permissionsChanged\ndata: {}\n\n');
      expect(writes.slice(1).map((frame) => frame.split('\n')[0])).toEqual(['event: device.statusChanged']);
      expect(end).not.toHaveBeenCalled();
      expect(hub.count()).toBe(2);
    });
  });

  describe('потоки закрываются вместе с сессией (шаг 192)', () => {
    it('disconnectSession закрывает только потоки своей сессии', () => {
      const hub = new SseHub();
      const revokedEnd = mock(() => undefined);
      const otherEnd = mock(() => undefined);
      hub.register(fakeConnection({ sessionTokenHash: 's-1', response: { end: revokedEnd } as unknown as Response }));
      hub.register(fakeConnection({ sessionTokenHash: 's-1', response: { end: revokedEnd } as unknown as Response }));
      const other = fakeConnection({ sessionTokenHash: 's-2', response: { end: otherEnd } as unknown as Response });
      hub.register(other);

      hub.disconnectSession('s-1');

      expect(revokedEnd).toHaveBeenCalledTimes(2);
      expect(otherEnd).not.toHaveBeenCalled();
      expect(hub.connectionsOf(other.userId)).toEqual([other]);
    });

    it('disconnectExpired закрывает только потоки истёкших сессий', () => {
      const hub = new SseHub();
      const now = Date.now();
      const expiredEnd = mock(() => undefined);
      const aliveEnd = mock(() => undefined);
      hub.register(
        fakeConnection({ sessionExpiresAt: new Date(now), response: { end: expiredEnd } as unknown as Response }),
      );
      hub.register(
        fakeConnection({ sessionExpiresAt: new Date(now + 1), response: { end: aliveEnd } as unknown as Response }),
      );

      hub.disconnectExpired(now);

      expect(expiredEnd).toHaveBeenCalledTimes(1);
      expect(aliveEnd).not.toHaveBeenCalled();
      expect(hub.count()).toBe(1);
    });
  });

  it('disconnect неизвестного id не бросает исключение', () => {
    const hub = new SseHub();
    expect(() => hub.disconnect('unknown')).not.toThrow();
  });
});
