import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../query-keys';
import {
  invalidationKeysFor,
  invalidationNeedsData,
  TRANSIENT_INVALIDATION_KEYS,
  URGENT_INVALIDATION_KEYS,
} from './invalidation-map';

const JOURNAL = [queryKeys.journal.newerAll, queryKeys.journal.recentAll];

describe('SSE_INVALIDATION_MAP', () => {
  test('зона создана, изменена, удалена или восстановлена — форма группы доступа перечитывает список зон', () => {
    for (const type of ['territory.created', 'territory.updated', 'territory.deleted', 'territory.restored'] as const) {
      expect(invalidationKeysFor(type)).toContainEqual(queryKeys.accessGroups.all);
    }
  });

  test('запись аудита дописывает журнал: к ключам типа добавляются ключи ленты', () => {
    const keys = invalidationKeysFor('user.created');
    expect(keys).toContainEqual(queryKeys.users.all);
    for (const key of JOURNAL) expect(keys).toContainEqual(key);
  });

  test('транзитный сигнал без строки журнала ленту не трогает', () => {
    const keys = invalidationKeysFor('device.syncProgress');
    for (const key of JOURNAL) expect(keys).not.toContainEqual(key);
  });

  test('journal.appended — транзитный, но строку в журнал пишет', () => {
    const keys = invalidationKeysFor('journal.appended');
    for (const key of JOURNAL) expect(keys).toContainEqual(key);
  });
});

describe('кто на объекте', () => {
  test('новый проход и решённый по датчику проход перечитывают табло и плашку главной', () => {
    for (const type of ['journal.appended', 'journal.passageDecided'] as const) {
      expect(invalidationKeysFor(type)).toContainEqual(queryKeys.presence.all);
    }
    expect(TRANSIENT_INVALIDATION_KEYS).toContainEqual(queryKeys.presence.all);
  });
});

describe('раздел «Рассылки» (шаг 161)', () => {
  test('чат прислал код — список получателей перечитывается, окно подключения видит «ждёт подтверждения»', () => {
    expect(invalidationKeysFor('notificationRecipient.linked')).toContainEqual(queryKeys.notifications.recipients);
  });

  test('смена бота — перечитываются и бот, и получатели', () => {
    const keys = invalidationKeysFor('telegram.botSaved');
    expect(keys).toContainEqual(queryKeys.notifications.bot);
    expect(keys).toContainEqual(queryKeys.notifications.recipients);
  });
});

describe('отчёты по расписанию (шаг 167)', () => {
  test('изменения рассылки и плановый запуск перечитывают список рассылок', () => {
    for (const type of [
      'reportDelivery.created',
      'reportDelivery.updated',
      'reportDelivery.deleted',
      'reportDelivery.toggled',
      'reportDelivery.runRequested',
      'reportDelivery.ran',
    ] as const) {
      expect(invalidationKeysFor(type)).toContainEqual(queryKeys.notifications.deliveries);
    }
    expect(TRANSIENT_INVALIDATION_KEYS).toContainEqual(queryKeys.notifications.deliveries);
  });

  test('удаление сохранённого отчёта перечитывает рассылки — его рассылки удалены вместе с ним', () => {
    expect(invalidationKeysFor('reportPreset.deleted')).toContainEqual(queryKeys.notifications.deliveries);
  });
});

describe('ключи по данным кадра', () => {
  test('проход фотоконтроля будит только окно своего устройства', () => {
    expect(invalidationNeedsData('photoControl.passage')).toBe(true);
    expect(invalidationKeysFor('photoControl.passage', { ids: { deviceId: 'd1' } })).toEqual([queryKeys.photoControl.latest('d1')]);
  });

  test('без данных кадра (переподключение) — все окна фотоконтроля', () => {
    expect(invalidationKeysFor('photoControl.passage')).toEqual([queryKeys.photoControl.all]);
    expect(TRANSIENT_INVALIDATION_KEYS).toContainEqual(queryKeys.photoControl.all);
  });

  test('сменился разговор через терминал — статус окна своего устройства; после переподключения — все', () => {
    expect(invalidationNeedsData('intercom.talkChanged')).toBe(true);
    expect(invalidationKeysFor('intercom.talkChanged', { ids: { deviceId: 'd1' } })).toEqual([queryKeys.intercom.status('d1')]);
    expect(TRANSIENT_INVALIDATION_KEYS).toContainEqual(queryKeys.intercom.all);
  });

  test('остальным типам данные кадра не нужны', () => {
    expect(invalidationNeedsData('user.created')).toBe(false);
    expect(invalidationNeedsData('journal.appended')).toBe(false);
  });
});

describe('домофония выключена (ADR-0052)', () => {
  test('ключи домофонии без смонтированных запросов: инвалидация не падает и ничего не запрашивает', async () => {
    // Экран без домофонии: в кэше только чужие запросы, запросов домофонии не заводил никто.
    const client = new QueryClient();
    let fetches = 0;
    client.setQueryData(queryKeys.users.all, []);
    const keys = [
      ...(['intercom.callForMe', 'intercom.callMissed', 'intercom.numberDeleted', 'user.updated'] as const).flatMap((type) =>
        invalidationKeysFor(type),
      ),
      ...invalidationKeysFor('intercom.talkChanged', { ids: { deviceId: 'd1' } }),
      ...TRANSIENT_INVALIDATION_KEYS,
      ...URGENT_INVALIDATION_KEYS,
    ];
    expect(keys).toContainEqual(queryKeys.intercom.calls);

    client.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'fetch') fetches += 1;
    });
    for (const queryKey of keys) await client.invalidateQueries({ queryKey });

    expect(fetches).toBe(0);
    expect(client.getQueryCache().findAll({ queryKey: queryKeys.intercom.all })).toHaveLength(0);
  });
});
