import { describe, expect, it } from 'bun:test';
import { DomainEventsService } from './domain-events.service';

describe('DomainEventsService', () => {
  it('подписчик получает событие с типизированным payload', () => {
    const events = new DomainEventsService();
    const received: string[] = [];

    events.on('user.permissionsChanged', ({ userId }) => {
      received.push(userId);
    });
    events.emit('user.permissionsChanged', { userId: 'user-1' });

    expect(received).toEqual(['user-1']);
  });

  it('два подписчика на одно событие получают его оба', () => {
    const events = new DomainEventsService();
    const first: string[] = [];
    const second: string[] = [];

    events.on('user.permissionsChanged', ({ userId }) => first.push(userId));
    events.on('user.permissionsChanged', ({ userId }) => second.push(userId));
    events.emit('user.permissionsChanged', { userId: 'user-1' });

    expect(first).toEqual(['user-1']);
    expect(second).toEqual(['user-1']);
  });

  it('исключение в первом подписчике не мешает второму и не всплывает к эмитенту', () => {
    const events = new DomainEventsService();
    const second: string[] = [];

    events.on('user.permissionsChanged', () => {
      throw new Error('первый подписчик упал');
    });
    events.on('user.permissionsChanged', ({ userId }) => second.push(userId));

    expect(() => events.emit('user.permissionsChanged', { userId: 'user-1' })).not.toThrow();
    expect(second).toEqual(['user-1']);
  });

  it('отписка работает — после неё подписчик событие не получает', () => {
    const events = new DomainEventsService();
    const received: string[] = [];

    const unsubscribe = events.on('user.permissionsChanged', ({ userId }) => received.push(userId));
    unsubscribe();
    events.emit('user.permissionsChanged', { userId: 'user-1' });

    expect(received).toEqual([]);
  });

  it('emit без подписчиков не падает', () => {
    const events = new DomainEventsService();
    expect(() => events.emit('user.deleted', { userId: 'x', sessionTokenHashes: [] })).not.toThrow();
  });

  it('emitAll эмитит несколько разных событий по очереди', () => {
    const events = new DomainEventsService();
    const log: string[] = [];

    events.on('user.deactivated', ({ userId }) => log.push(`deactivated:${userId}`));
    events.on('user.deleted', ({ userId }) => log.push(`deleted:${userId}`));

    events.emitAll([
      { event: 'user.deactivated', payload: { userId: 'a', sessionTokenHashes: [] } },
      { event: 'user.deleted', payload: { userId: 'b', sessionTokenHashes: [] } },
    ]);

    expect(log).toEqual(['deactivated:a', 'deleted:b']);
  });
});
