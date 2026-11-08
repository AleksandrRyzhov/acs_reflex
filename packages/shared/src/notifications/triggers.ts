import type { Permission } from '../permissions/catalog';

/**
 * Область триггера — о чём фильтры правила (шаг 163):
 * - `person` — о сотруднике и месте: сотрудники, подразделения, двери, зоны;
 * - `place` — только о месте: двери, зоны;
 * - `none` — без фильтров.
 */
export type NotificationTriggerScope = 'person' | 'place' | 'none';

interface NotificationTriggerDefinition {
  readonly scope: NotificationTriggerScope;
  /** Право, без которого редактор не может выбрать триггер (ADR-0032, п. 4). */
  readonly requiredPermission: Permission;
  /** Можно ли приложить кадр с камеры терминала. */
  readonly photo: boolean;
}

/**
 * Закрытый каталог триггеров правил рассылки (ADR-0032, п. 5). Ключи повторены
 * в CHECK `notification_rule_triggers.trigger`: новый триггер — новая миграция.
 * Названия, описания и группы экрана — `NOTIFICATION_MESSAGES.triggers`.
 * Срабатывание: люди и безопасность — шаг 164; `deviceOffline`, `emergency`,
 * `loginFailures`, `serverHealth` — шаг 168; `intercomCall`, `intercomMissed` — шаг 180.
 */
export const NOTIFICATION_TRIGGERS = {
  arrival: { scope: 'person', requiredPermission: 'journal.view', photo: true }, // вошёл на объект снаружи
  departure: { scope: 'person', requiredPermission: 'journal.view', photo: true }, // вышел наружу
  passage: { scope: 'person', requiredPermission: 'journal.view', photo: true }, // любой состоявшийся проход
  denied: { scope: 'person', requiredPermission: 'journal.view', photo: true }, // отказ сотруднику
  unknownPerson: { scope: 'place', requiredPermission: 'journal.view', photo: true }, // отказ без сотрудника: чужая карта, неизвестное лицо
  doorAlarm: { scope: 'place', requiredPermission: 'journal.view', photo: false }, // взлом, дверь долго открыта
  deviceTamper: { scope: 'place', requiredPermission: 'journal.view', photo: false }, // вскрытие терминала и прочие тревоги, кроме двери
  deviceOffline: { scope: 'place', requiredPermission: 'devices.view', photo: false }, // не на связи дольше N минут и снова на связи
  emergency: { scope: 'none', requiredPermission: 'journal.view', photo: false }, // «все двери» — пожар, блокировка, отбой
  loginFailures: { scope: 'none', requiredPermission: 'users.view', photo: false }, // вход в систему заблокирован после неудач
  serverHealth: { scope: 'none', requiredPermission: 'system.view', photo: false }, // проблемы сервера: диск, часы, лицензия, Telegram
  intercomCall: { scope: 'place', requiredPermission: 'intercom.use', photo: true }, // вызов с терминала, пока звонит (шаг 180)
  intercomMissed: { scope: 'place', requiredPermission: 'intercom.use', photo: true }, // вызов остался без ответа (шаг 180)
} as const satisfies Record<string, NotificationTriggerDefinition>;

export type NotificationTrigger = keyof typeof NOTIFICATION_TRIGGERS;

export const NOTIFICATION_TRIGGER_KEYS = Object.keys(NOTIFICATION_TRIGGERS) as [
  NotificationTrigger,
  ...NotificationTrigger[],
];

/** Триггеры вызовов домофона: только к ним относится фильтр правила по номерам (шаг 180). */
export const INTERCOM_NOTIFICATION_TRIGGERS: ReadonlySet<NotificationTrigger> = new Set<NotificationTrigger>([
  'intercomCall',
  'intercomMissed',
]);
