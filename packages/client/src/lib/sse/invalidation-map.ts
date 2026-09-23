import { ALL_EVENT_TYPES, type EventType } from '@reflex/shared';
import type { QueryKey } from '@tanstack/react-query';
import { queryKeys } from '../query-keys';

/**
 * Тип SSE-события → ключи запросов, которые нужно инвалидировать.
 *
 * Держим карту в одном месте, а не рассыпаем подписки по компонентам —
 * иначе при добавлении экрана легко забыть подписать его на нужное
 * событие, и заметить это можно будет только вручную (см. шаг 41).
 *
 * Событие не обязано перечислять все свои типы здесь: тип, которому
 * сейчас нечего инвалидировать на клиенте (например, персоны — экран
 * появится в фазе G), просто отсутствует в карте — это не ошибка.
 */
export const SSE_INVALIDATION_MAP: Partial<Record<EventType, readonly QueryKey[]>> = {
  'auth.loginSucceeded': [queryKeys.users.all],
  'auth.loginFailed': [queryKeys.users.all],
  'auth.logout': [queryKeys.users.all],
  'auth.sessionRevoked': [queryKeys.users.all, queryKeys.sessions.all, queryKeys.currentUser],
  'auth.tooManyAttempts': [queryKeys.users.all],

  'user.created': [queryKeys.users.all],
  'user.updated': [queryKeys.users.all, queryKeys.currentUser],
  'user.deleted': [queryKeys.users.all],
  'user.permissionsChanged': [queryKeys.users.all, queryKeys.currentUser],
  'user.passwordChanged': [queryKeys.users.all],
  'user.deactivated': [queryKeys.users.all, queryKeys.currentUser],

  'device.created': [queryKeys.devices.all, queryKeys.accessGroups.all],
  'device.updated': [queryKeys.devices.all, queryKeys.accessGroups.all],
  'device.deleted': [queryKeys.devices.all, queryKeys.accessGroups.all],

  'position.created': [queryKeys.positions.all],
  'position.updated': [queryKeys.positions.all],
  'position.deleted': [queryKeys.positions.all],

  'department.created': [queryKeys.departments.all],
  'department.updated': [queryKeys.departments.all],
  'department.deleted': [queryKeys.departments.all],
  'department.moved': [queryKeys.departments.all],
  'department.movedToRoot': [queryKeys.departments.all],

  'schedule.created': [queryKeys.schedules.all, queryKeys.accessGroups.all],
  'schedule.updated': [queryKeys.schedules.all, queryKeys.accessGroups.all],
  'schedule.deleted': [queryKeys.schedules.all, queryKeys.accessGroups.all],

  'accessGroup.created': [queryKeys.accessGroups.all],
  'accessGroup.updated': [queryKeys.accessGroups.all],
  'accessGroup.deleted': [queryKeys.accessGroups.all],
};

/** Ключи запросов для данного типа события, либо пусто, если инвалидировать нечего. */
export function invalidationKeysFor(type: EventType): readonly QueryKey[] {
  return SSE_INVALIDATION_MAP[type] ?? [];
}

/**
 * Любое видимое в журнале событие помечает его первую страницу
 * устаревшей (шаг 43) — журнал не ведёт отдельный список типов-триггеров,
 * это был бы третий источник правды рядом с EVENT_CATALOG.
 *
 * Только `sse.resyncRequired`/`sse.heartbeat` исключены: они не пишутся
 * в events (см. комментарий к ним в events/catalog.ts) и в журнале
 * появиться не могут.
 */
export const JOURNAL_TRIGGER_TYPES: readonly EventType[] = ALL_EVENT_TYPES.filter(
  (type) => type !== 'sse.resyncRequired' && type !== 'sse.heartbeat',
);
