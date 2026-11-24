import { isTransientEventType, TRANSIENT_EVENT_TYPES, type EventType, type SseFrameData } from '@reflex/shared';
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
  'auth.accountLocked': [queryKeys.users.all],

  'user.created': [queryKeys.users.all],
  // Имена и «отключена» в справочнике номеров (шаг 212).
  'user.updated': [queryKeys.users.all, queryKeys.currentUser, queryKeys.intercom.numbers],
  'user.deleted': [queryKeys.users.all, queryKeys.intercom.numbers],
  'user.permissionsChanged': [queryKeys.users.all, queryKeys.currentUser],
  // Смена своего пароля закрывает остальные сессии оператора.
  'user.passwordChanged': [queryKeys.users.all, queryKeys.sessions.all],
  'user.deactivated': [queryKeys.users.all, queryKeys.currentUser, queryKeys.intercom.numbers],

  'device.created': [queryKeys.devices.all, queryKeys.accessGroups.all, queryKeys.photoControl.devices],
  // Имя терминала в колонке «Откуда»; удаление снимает его с номера.
  'device.updated': [queryKeys.devices.all, queryKeys.accessGroups.all, queryKeys.photoControl.devices, queryKeys.intercom.numbers],
  'device.deleted': [queryKeys.devices.all, queryKeys.accessGroups.all, queryKeys.photoControl.devices, queryKeys.intercom.numbers],
  // Форма подключения и закрепление сертификата (шаг 92) — значок «настроено» и адрес в списке.
  'device.connectionChanged': [queryKeys.devices.all],
  // Транзитный (шаг 95): состояние связи живёт в памяти сервера (шаг 94).
  // devices.all накрывает и список, и ключи статуса и страницы под ['devices', …] (шаг 96).
  'device.statusChanged': [queryKeys.devices.all, queryKeys.photoControl.devices],
  // Транзитный (шаги 95, 103): события терминала записаны в журнал — ключи
  // журнала добавляет invalidationKeysFor, как у любой записи аудита.
  // После переподключения они перечитываются через TRANSIENT_INVALIDATION_KEYS —
  // пропущенные события догружаются тем же запросом хвоста.
  // Табло «Кто на объекте» и плашка главной (шаг 146): новый проход меняет, кто где.
  'journal.appended': [queryKeys.presence.all],
  // ADR-0024: решён проход по датчику — итоги у показанных строк ленты и последние события в карточках;
  // «не прошёл» (abandoned) возвращает человека туда, где он был (шаг 145).
  'journal.passageDecided': [queryKeys.journal.outcomes, queryKeys.journal.recentAll, queryKeys.presence.all],
  // Шаг 105: перечитать свежие тревоги — нотификацию показывает DoorAlarmNotifier.
  'journal.doorAlarm': [queryKeys.journal.doorAlarms],
  // Шаг 198: рамка окна двери на «Фотоконтроле».
  'photoControl.doorAlarm': [queryKeys.photoControl.doorAlarms],
  // Шаг 96: включение, выключение и подтверждение замены другим оператором.
  'device.enabled': [queryKeys.devices.all, queryKeys.photoControl.devices],
  'device.disabled': [queryKeys.devices.all, queryKeys.photoControl.devices],
  'device.replacementConfirmed': [queryKeys.devices.all],
  // Шаг 122: параметры и кадры проходов, изменённые другим оператором.
  'device.settingsChanged': [queryKeys.devices.all, queryKeys.photoControl.devices],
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
  // ADR-0027: новый ключ — баннеры лицензии и раздел «Система».
  'system.licenseReplaced': [queryKeys.activationStatus, queryKeys.system, queryKeys.health],
  // Шаг 238: вкладка «Хранение» — сроки другого оператора и перенесённые месяцы (обзор и задача).
  'storage.settingsChanged': [queryKeys.storage.all],
  // Шаг 239: и граница архива — галочка «+ архивные события» в отчётах и журнале.
  'journal.monthArchived': [queryKeys.storage.all, queryKeys.eventsArchive.state],
  'journal.monthRestored': [queryKeys.storage.all, queryKeys.eventsArchive.state],
  // Транзитный: ход задачи; после переподключения перечитывается через TRANSIENT_INVALIDATION_KEYS.
  'storage.archiveProgress': [queryKeys.storage.job],

  // Дополнены queryKeys.personas.all (шаг 60): в списке сотрудников
  // показываются имена подразделения/должности/группы доступа.
  'position.created': [queryKeys.positions.all, queryKeys.personas.all],
  'position.updated': [queryKeys.positions.all, queryKeys.personas.all],
  'position.deleted': [queryKeys.positions.all, queryKeys.personas.all],

  'department.created': [queryKeys.departments.all, queryKeys.personas.all],
  'department.updated': [queryKeys.departments.all, queryKeys.personas.all, queryKeys.workScheduleAssignments.all],
  'department.deleted': [queryKeys.departments.all, queryKeys.personas.all],
  'department.moved': [queryKeys.departments.all, queryKeys.personas.all, queryKeys.workScheduleAssignments.all],
  'department.movedToRoot': [queryKeys.departments.all, queryKeys.personas.all, queryKeys.workScheduleAssignments.all],

  // Шаг 132: экран «Территории», размещение в карточке устройства, имена зон в строках журнала (шаг 135)
  // и в форме группы доступа (шаг 137).
  'territory.created': [queryKeys.territories.all, queryKeys.devices.all, queryKeys.accessGroups.all, queryKeys.journal.all],
  'territory.updated': [queryKeys.territories.all, queryKeys.devices.all, queryKeys.accessGroups.all, queryKeys.journal.all, queryKeys.intercom.numbers],
  'territory.deleted': [queryKeys.territories.all, queryKeys.devices.all, queryKeys.accessGroups.all, queryKeys.journal.all],
  'territory.restored': [queryKeys.territories.all, queryKeys.devices.all, queryKeys.accessGroups.all, queryKeys.journal.all],
  // Двери строк «все двери» изменились — состав и счётчики групп (шаг 137).
  'device.placementChanged': [queryKeys.devices.all, queryKeys.territories.all, queryKeys.accessGroups.all],

  'schedule.created':[queryKeys.schedules.all, queryKeys.accessGroups.all],
  'schedule.updated': [queryKeys.schedules.all, queryKeys.accessGroups.all, queryKeys.notifications.rules],
  'schedule.deleted': [queryKeys.schedules.all, queryKeys.accessGroups.all],

  // Устройства — счётчик групп у двери; территории — «зона в группах» (шаг 137).
  'accessGroup.created': [queryKeys.accessGroups.all, queryKeys.personas.all, queryKeys.devices.all, queryKeys.territories.all],
  'accessGroup.updated': [queryKeys.accessGroups.all, queryKeys.personas.all, queryKeys.devices.all, queryKeys.territories.all],
  'accessGroup.deleted': [queryKeys.accessGroups.all, queryKeys.personas.all, queryKeys.devices.all, queryKeys.territories.all],

  // Шаг 161: раздел «Рассылки». Смена бота отвязывает получателей (botReplaced).
  'telegram.botSaved': [queryKeys.notifications.bot, queryKeys.notifications.recipients],
  // Шаг 169: почта; проверочное письмо обновляет «последняя удачная отправка».
  'mail.settingsSaved': [queryKeys.notifications.mail],
  'mail.testSent': [queryKeys.notifications.mail],
  'notificationRecipient.created': [queryKeys.notifications.recipients],
  // Имя получателя видно в правилах; удалённый уходит из них (шаг 163).
  'notificationRecipient.updated': [queryKeys.notifications.recipients, queryKeys.notifications.rules],
  'notificationRecipient.deleted': [queryKeys.notifications.recipients, queryKeys.notifications.rules],
  'notificationRecipient.linkIssued': [queryKeys.notifications.recipients],
  'notificationRecipient.unlinked': [queryKeys.notifications.recipients],
  // Чат прислал код — окно подключения само показывает «Подключился: …».
  'notificationRecipient.linked': [queryKeys.notifications.recipients],
  'notificationRecipient.confirmed': [queryKeys.notifications.recipients],
  'notificationRecipient.rejected': [queryKeys.notifications.recipients],
  'notificationRecipient.lost': [queryKeys.notifications.recipients],
  'notificationRecipient.botReplaced': [queryKeys.notifications.recipients],
  // Шаг 170: получатель-адрес почты.
  'notificationRecipient.codeSent': [queryKeys.notifications.recipients],
  'notificationRecipient.emailChanged': [queryKeys.notifications.recipients],
  // Шаг 163: правила событий; у получателей — счётчик «в правилах».
  'notificationRule.created': [queryKeys.notifications.rules, queryKeys.notifications.recipients],
  'notificationRule.updated': [queryKeys.notifications.rules, queryKeys.notifications.recipients],
  'notificationRule.deleted': [queryKeys.notifications.rules, queryKeys.notifications.recipients],
  'notificationRule.toggled': [queryKeys.notifications.rules],
  // Шаг 167: отчёты по расписанию; у получателей — счётчик «в рассылках». ran — транзитный: плановый
  // запуск записал итог («Прошлая», «Следующая»).
  'reportDelivery.created': [queryKeys.notifications.deliveries, queryKeys.notifications.recipients],
  'reportDelivery.updated': [queryKeys.notifications.deliveries, queryKeys.notifications.recipients],
  'reportDelivery.deleted': [queryKeys.notifications.deliveries, queryKeys.notifications.recipients],
  'reportDelivery.toggled': [queryKeys.notifications.deliveries],
  'reportDelivery.runRequested': [queryKeys.notifications.deliveries],
  'reportDelivery.ran': [queryKeys.notifications.deliveries],

  'persona.created': [queryKeys.personas.all],
  'persona.updated': [queryKeys.personas.all, queryKeys.workScheduleAssignments.all],
  'persona.deleted': [queryKeys.personas.all],
  'persona.restored': [queryKeys.personas.all],
  'persona.bulkUpdated': [queryKeys.personas.all, queryKeys.workScheduleAssignments.all],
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
  'persona.photoDiscarded': [queryKeys.personas.all, queryKeys.personas.photoRejections],

  // «Мои отчёты» (шаг 147): список в каталоге и набор открытого отчёта.
  // Имя набора видно в рассылках отчётов; удалённый набор удаляет свои рассылки (шаг 167).
  'reportPreset.created': [queryKeys.reportPresets.all],
  'reportPreset.updated': [queryKeys.reportPresets.all, queryKeys.notifications.deliveries],
  'reportPreset.deleted': [
    queryKeys.reportPresets.all,
    queryKeys.notifications.deliveries,
    queryKeys.notifications.recipients,
  ],

  // Графики работы (шаг 148): список и карточка справочника.
  'workSchedule.created': [queryKeys.workSchedules.all],
  'workSchedule.updated': [queryKeys.workSchedules.all, queryKeys.workScheduleAssignments.all],
  'workSchedule.deleted': [queryKeys.workSchedules.all],

  // Производственный календарь и отсутствия (шаг 149). absences.all — и список, и отсутствия сотрудника.
  'holiday.saved': [queryKeys.holidays.all],
  'holiday.deleted': [queryKeys.holidays.all],
  'holiday.fixedAdded': [queryKeys.holidays.all],
  'absence.created': [queryKeys.absences.all],
  'absence.updated': [queryKeys.absences.all],
  'absence.deleted': [queryKeys.absences.all],

  // Назначения графиков (шаг 150): назначение подразделению меняет «действует сегодня» у
  // вложенных и у сотрудников — все назначения. Их же будят перенос подразделения или
  // сотрудника и переименование графика (выше).
  'workScheduleAssignment.saved': [queryKeys.workScheduleAssignments.all],
  'workScheduleAssignment.deleted': [queryKeys.workScheduleAssignments.all],

  // Справочник номеров (шаг 212). Удаление обнуляет кнопку «Центр».
  'intercom.numberCreated': [queryKeys.intercom.numbers, queryKeys.users.intercomNumbersAll],
  'intercom.numberUpdated': [queryKeys.intercom.numbers, queryKeys.users.intercomNumbersAll],
  'intercom.numberDeleted': [queryKeys.intercom.numbers, queryKeys.users.intercomNumbersAll, queryKeys.intercom.settings],
  'intercom.centerChanged': [queryKeys.intercom.settings],
  // Вызов по номеру (шаг 215). Живой список — у адресата; журнал перечитывается сам (appendsToJournal).
  'intercom.callAnswered': [queryKeys.intercom.calls],
  'intercom.callEnded': [queryKeys.intercom.calls],
  'intercom.callMissed': [queryKeys.intercom.calls],
  'intercom.callDoorOpened': [queryKeys.intercom.calls],
  'intercom.callForMe': [queryKeys.intercom.calls],
};

/**
 * Новая строка журнала (ADR-0023): хвост живой ленты — догрузка строк новее
 * верхней показанной (useJournalFeed), а не страницы списка: их перечитывание
 * на каждый проход гоняло бы по 50 строк на каждую подгруженную страницу.
 * И последние события в карточках — у них кнопки нет, они живые.
 */
const JOURNAL_KEYS: readonly QueryKey[] = [queryKeys.journal.newerAll, queryKeys.journal.recentAll];

/**
 * Пишет ли кадр строку в журнал: записи аудита (нетранзитные типы — их
 * пишет AuditWriter) и сигнал journal.appended о событиях терминала. Список
 * не ведётся отдельно — это был бы третий источник правды рядом с каталогом.
 */
function appendsToJournal(type: EventType): boolean {
  return type === 'journal.appended' || !isTransientEventType(type);
}

/**
 * Ключи, зависящие от данных кадра, — когда перечитывать всё на каждый
 * кадр дорого. Без данных (переподключение, `TRANSIENT_INVALIDATION_KEYS`)
 * отдаётся общий ключ: что именно пропущено, неизвестно.
 */
const SSE_DATA_INVALIDATION: Partial<Record<EventType, (data: SseFrameData | null) => readonly QueryKey[]>> = {
  // Окно устройства, а не все окна: проходы идут на всех дверях сразу.
  'photoControl.passage': (data) =>
    data?.ids.deviceId ? [queryKeys.photoControl.latest(data.ids.deviceId)] : [queryKeys.photoControl.all],
  // Шаг 177: окно разговора своего устройства — «Сейчас говорит …».
  'intercom.talkChanged': (data) =>
    data?.ids.deviceId ? [queryKeys.intercom.status(data.ids.deviceId)] : [queryKeys.intercom.all],
};

/** Нужны ли листенеру данные кадра — чтобы не разбирать JSON каждого кадра впустую. */
export function invalidationNeedsData(type: EventType): boolean {
  return type in SSE_DATA_INVALIDATION;
}

/** Ключи запросов для данного типа события, либо пусто, если инвалидировать нечего. */
export function invalidationKeysFor(type: EventType, data: SseFrameData | null = null): readonly QueryKey[] {
  const keys = SSE_DATA_INVALIDATION[type]?.(data) ?? SSE_INVALIDATION_MAP[type] ?? [];
  return appendsToJournal(type) ? [...keys, ...JOURNAL_KEYS] : keys;
}

/**
 * Ключи, живущие на транзитных сигналах (шаг 95). Такие кадры не догоняются
 * по Last-Event-ID: всё, что пришло бы, пока соединения не было, потеряно,
 * поэтому после переподключения эти ключи перечитываются целиком.
 */
export const TRANSIENT_INVALIDATION_KEYS: readonly QueryKey[] = TRANSIENT_EVENT_TYPES.flatMap((type) =>
  invalidationKeysFor(type),
);

/**
 * Срочные ключи (шаг 195, ADR-0036): перечитываются и в свёрнутой вкладке.
 * Свежие тревоги — звук и рамка должны сработать на посту, где окно браузера
 * не в фокусе; остальное ждёт, пока оператор вернётся на вкладку.
 */
export const URGENT_INVALIDATION_KEYS: readonly QueryKey[] = [
  queryKeys.journal.doorAlarms,
  queryKeys.photoControl.doorAlarms,
  // Шаг 179: звонок в свёрнутой вкладке — звук и уведомление браузера.
  queryKeys.intercom.calls,
];
