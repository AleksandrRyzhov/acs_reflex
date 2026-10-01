import { ALL_EVENT_TYPES, isTransientEventType, TRANSIENT_EVENT_TYPES, type EventType } from '@reflex/shared';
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
  // Форма подключения и закрепление сертификата (шаг 92) — значок «настроено» и адрес в списке.
  'device.connectionChanged': [queryKeys.devices.all],
  // Транзитный (шаг 95): состояние связи живёт в памяти сервера (шаг 94).
  // devices.all накрывает и список, и ключи статуса и страницы под ['devices', …] (шаг 96).
  'device.statusChanged': [queryKeys.devices.all],
  // Транзитный (шаги 95, 103): будит хвост живой ленты проходов — догрузку
  // строк новее верхней показанной (useAccessEventsFeed), а не страницы
  // списка: их перечитывание при каждом проходе гоняло бы по 50 строк на
  // каждую подгруженную страницу. После переподключения тот же ключ
  // перечитывается через TRANSIENT_INVALIDATION_KEYS — пропущенные проходы
  // догружаются тем же запросом.
  // Шаг 105: и последние проходы в карточках — у них кнопки нет, они живые.
  'accessEvents.appended': [queryKeys.accessEvents.newerAll, queryKeys.accessEvents.recentAll],
  // Шаг 105: перечитать свежие тревоги — нотификацию показывает DoorAlarmNotifier.
  'accessEvents.doorAlarm': [queryKeys.accessEvents.doorAlarms],
  // Шаг 96: включение, выключение и подтверждение замены другим оператором.
  'device.enabled': [queryKeys.devices.all],
  'device.disabled': [queryKeys.devices.all],
  'device.replacementConfirmed': [queryKeys.devices.all],
  // Шаг 122: параметры и кадры проходов, изменённые другим оператором.
  'device.settingsChanged': [queryKeys.devices.all],
  // Шаг 118: ход раунда и глубокой сверки — блок «Синхронизация» и раздел
  // «На устройствах» в карточке сотрудника. Транзитный: после переподключения
  // перечитывается через TRANSIENT_INVALIDATION_KEYS.
  // И открытая карточка сотрудника: терминал принял фото — пометка «подходит» у фото.
  'device.syncProgress': [queryKeys.devices.syncAll, queryKeys.personas.devicesAll, queryKeys.personas.detailAll],
  // Шаг 118: «перезалить всё» другим оператором — очередь и отказы сброшены.
  'device.fullResyncRequested': [queryKeys.devices.syncAll, queryKeys.personas.devicesAll],
  // Шаг 117: глубокая сверка удалила чужих — сменились счётчики и очередь.
  'device.foreignPersonsRemoved': [queryKeys.devices.all, queryKeys.personas.devicesAll],
  // Шаг 97: большая поправка часов терминала и подтверждение времени сервера —
  // блок «Время» на странице устройства и баннер под ключами ['devices', …].
  'device.clockCorrected': [queryKeys.devices.all],
  'system.clockConfirmed': [queryKeys.devices.all],

  // Дополнены queryKeys.personas.all (шаг 60): в списке сотрудников
  // показываются имена подразделения/должности/группы доступа.
  'position.created': [queryKeys.positions.all, queryKeys.personas.all],
  'position.updated': [queryKeys.positions.all, queryKeys.personas.all],
  'position.deleted': [queryKeys.positions.all, queryKeys.personas.all],

  'department.created': [queryKeys.departments.all, queryKeys.personas.all],
  'department.updated': [queryKeys.departments.all, queryKeys.personas.all],
  'department.deleted': [queryKeys.departments.all, queryKeys.personas.all],
  'department.moved': [queryKeys.departments.all, queryKeys.personas.all],
  'department.movedToRoot': [queryKeys.departments.all, queryKeys.personas.all],

  'schedule.created': [queryKeys.schedules.all, queryKeys.accessGroups.all],
  'schedule.updated': [queryKeys.schedules.all, queryKeys.accessGroups.all],
  'schedule.deleted': [queryKeys.schedules.all, queryKeys.accessGroups.all],

  'accessGroup.created': [queryKeys.accessGroups.all, queryKeys.personas.all],
  'accessGroup.updated': [queryKeys.accessGroups.all, queryKeys.personas.all],
  'accessGroup.deleted': [queryKeys.accessGroups.all, queryKeys.personas.all],

  'persona.created': [queryKeys.personas.all],
  'persona.updated': [queryKeys.personas.all],
  'persona.deleted': [queryKeys.personas.all],
  'persona.restored': [queryKeys.personas.all],
  'persona.bulkUpdated': [queryKeys.personas.all],
  'persona.bulkDeleted': [queryKeys.personas.all],
  'persona.cardAssigned': [queryKeys.personas.all],
  'persona.cardRevoked': [queryKeys.personas.all],
  'persona.plateAssigned': [queryKeys.personas.all],
  'persona.plateRevoked': [queryKeys.personas.all],
  'persona.pinSet': [queryKeys.personas.all],
  'persona.pinCleared': [queryKeys.personas.all],
  'persona.photoChanged': [queryKeys.personas.all],
  // Терминал отказал фото: пометка в карточке и списке, уведомление на любом экране.
  'persona.photoRejected': [queryKeys.personas.all, queryKeys.personas.photoRejections],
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
 * Транзитные исключены по признаку каталога, а не по именам (шаг 95): они
 * не пишутся в events, и иначе каждый проход увеличивал бы счётчик
 * «Новых событий» в журнале операторов.
 */
export const JOURNAL_TRIGGER_TYPES: readonly EventType[] = ALL_EVENT_TYPES.filter(
  (type) => !isTransientEventType(type),
);

/**
 * Ключи, живущие на транзитных сигналах (шаг 95). Такие кадры не догоняются
 * по Last-Event-ID: всё, что пришло бы, пока соединения не было, потеряно,
 * поэтому после переподключения эти ключи перечитываются целиком.
 */
export const TRANSIENT_INVALIDATION_KEYS: readonly QueryKey[] = TRANSIENT_EVENT_TYPES.flatMap((type) =>
  invalidationKeysFor(type),
);
