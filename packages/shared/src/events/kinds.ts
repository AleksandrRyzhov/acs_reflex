/**
 * Виды событий устройств — свой словарь системы (ADR-0049).
 *
 * Журнал, отчёты, рассылки, фотоконтроль, «кто где» и фильтры говорят на языке
 * видов, а не кодов производителя: код (`major`/`minor` ISAPI) знает только
 * драйвер и переводит его в вид при приёме
 * (`devices/driver/isapi-event-kinds.ts`). Второй производитель — своя таблица
 * перевода в драйвере, а не правка отчётов.
 *
 * Ключ — `<группа>.<имя>`; группа при создании совпадает с категорией, но
 * категория читается только из каталога. Ключ хранится в БД (шаг 250) и **не
 * переименовывается никогда**: название, категория и важность правятся здесь
 * без миграции.
 *
 * Один вид — одно название для оператора: коды с одинаковым смыслом — один вид.
 * Пароль сотрудника на терминале — это наш пин-код (ADR-0011, п. 13), поэтому
 * «Password» в названиях — «пин-код». Суперпароль и пароль двери — настройки
 * терминала, не сотрудника. «Номер сотрудника» — номер в терминале
 * (`terminal_no`), а не табельный номер.
 */

import { formatTemplate } from '../text/template';
import type { EventSeverity } from './severity';

export const EVENT_KIND_CATEGORIES = {
  passage: 'Доступ разрешён',
  denied: 'Отказ',
  button: 'Кнопка выхода',
  door: 'Дверь',
  remote: 'Удалённое управление',
  alarm: 'Тревога',
  // «Терминал», а не «Устройство»: в общем фильтре журнала рядом стоит группа
  // «Устройства» — управление ими и связь (ADR-0023, п. 9).
  device: 'Терминал',
  // Кнопка «Центр» на терминале: сам вызов — в записях `intercom.call*`.
  intercom: 'Домофон',
} as const;

export type EventKindCategory = keyof typeof EVENT_KIND_CATEGORIES;

export interface EventKindDefinition {
  readonly category: EventKindCategory;
  /**
   * `alarm` — требует внимания оператора сейчас (взлом двери, принуждение,
   * потеря событий на устройстве); `warning` — отказ или неисправность;
   * `info` — остальное. Шкала общая с записями аудита (ADR-0023, п. 10).
   */
  readonly severity: EventSeverity;
  /**
   * Писать ли в журнал по умолчанию. `false` — шум: событие дублирует другое
   * или порождено самим сервером. Курсор приёма проходит и через такие
   * события — решает приём, а не каталог.
   */
  readonly storedByDefault: boolean;
  /** Название для оператора; у неизвестных видов — шаблон с `{code}`. */
  readonly title: string;
  /**
   * Предъявлена карта — номер карты в событии значит «чем прошли». У остальных
   * видов терминал всё равно присылает номер карты сотрудника, и у «доступа по
   * лицу» он только путает (у сотрудника карт может быть несколько).
   */
  readonly byCard?: true;
}

type Definition = EventKindDefinition;

const define = (category: EventKindCategory, severity: EventSeverity, title: string): Definition => ({
  category,
  severity,
  storedByDefault: true,
  title,
});
const passage = (title: string): Definition => define('passage', 'info', title);
const denied = (title: string): Definition => define('denied', 'warning', title);
const door = (title: string, severity: EventSeverity = 'info'): Definition => define('door', severity, title);
const remote = (title: string): Definition => define('remote', 'info', title);
const alarm = (title: string, severity: EventSeverity = 'alarm'): Definition => define('alarm', severity, title);
const device = (title: string, severity: EventSeverity = 'info'): Definition => define('device', severity, title);
const button = (title: string, severity: EventSeverity = 'info'): Definition => define('button', severity, title);
const byCard = (definition: Definition): Definition => ({ ...definition, byCard: true });
const noise = (definition: Definition): Definition => ({ ...definition, storedByDefault: false });

const UNKNOWN_TITLE = 'Событие устройства {code}';

export const EVENT_KINDS = {
  // --- Тревоги ---
  // На терминале, лежащем на столе, приходит при каждом включении — датчик
  // вскрытия корпуса не прижат.
  'alarm.caseTampered': alarm('Вскрытие: сработал датчик'),
  'alarm.caseTamperRestored': alarm('Вскрытие: датчик в норме', 'info'),
  'alarm.readerTampered': alarm('Вскрытие считывателя'),
  'alarm.readerTamperRestored': alarm('Считыватель: вскрытие устранено', 'info'),
  'alarm.duress': alarm('Тревога под принуждением'),
  // Терминал затёр часть журнала — эти события уже не получить.
  'alarm.eventStorageFull': alarm('Нет памяти для событий: часть событий потеряна'),
  'alarm.passageStorageFull': alarm('Нет памяти для проходов: часть событий потеряна'),
  'alarm.cardAttemptsExceeded': byCard(alarm('Превышено число неудачных попыток по карте', 'warning')),
  'alarm.doorModuleTampered': alarm('Вскрытие модуля управления дверью'),
  'alarm.doorModuleTamperRestored': alarm('Модуль управления дверью: вскрытие устранено', 'info'),
  'alarm.doorPasswordAttemptsExceeded': alarm('Превышено число попыток ввода пароля двери', 'warning'),

  // --- Неисправности и связь терминала ---
  'device.ipConflict': device('Конфликт IP-адресов', 'warning'),
  'device.networkLost': device('Сеть отключена', 'warning'),
  'device.networkRestored': device('Сеть восстановлена'),
  'device.powerOn': device('Питание включено'),
  'device.powerOff': device('Питание выключено', 'warning'),
  'device.flashError': device('Ошибка флеш-памяти', 'warning'),
  'device.readerOffline': device('Считыватель не в сети', 'warning'),
  'device.readerOnline': device('Считыватель в сети'),
  'device.doorModuleOffline': device('Модуль управления дверью не в сети', 'warning'),
  'device.doorModuleOnline': device('Модуль управления дверью в сети'),
  'device.menuLocked': device('Вход в меню терминала заблокирован', 'warning'),
  'device.menuUnlocked': device('Вход в меню терминала разблокирован'),
  'device.antipassbackServerLost': device('Нет связи с сервером антипассбэка', 'warning'),
  'device.antipassbackServerRestored': device('Связь с сервером антипассбэка восстановлена'),
  'device.interlockServerLost': device('Нет связи с сервером шлюзования дверей', 'warning'),
  'device.interlockServerRestored': device('Связь с сервером шлюзования дверей восстановлена'),

  // --- Операции с терминалом ---
  'device.menuLogin': device('Вход в меню терминала'),
  'device.localFirmwareUpgrade': device('Обновление прошивки с терминала'),
  'device.localConfigExport': device('Экспорт настроек с терминала'),
  'device.localConfigImport': device('Импорт настроек на терминале'),
  // Вход в веб-интерфейс терминала; наши запросы его не пишут, но держим в шуме
  // (ADR-0015, п. 9).
  'device.remoteLogin': noise(device('Удалённый вход')),
  'device.remoteLogout': noise(device('Удалённый выход')),
  'device.remoteConfigRead': device('Удалённое чтение настроек'),
  'device.remoteConfigChange': device('Удалённое изменение настроек'),
  // Так терминал пишет каждое открытие и закрытие потока событий (ADR-0011,
  // п. 10) — это наша подписка, а не охрана.
  'device.eventStreamConnected': noise(device('Подключение к потоку событий')),
  'device.eventStreamDisconnected': noise(device('Отключение от потока событий')),
  'device.remoteReboot': device('Удалённая перезагрузка'),
  'device.remoteFirmwareUpgrade': device('Удалённое обновление прошивки'),
  'device.remoteConfigExport': device('Удалённый экспорт настроек'),
  'device.remoteConfigImport': device('Удалённый импорт настроек'),
  'device.localActivation': device('Активация терминала на месте'),
  'device.remoteActivation': device('Удалённая активация терминала'),
  'device.remoteLoginLocked': device('Удалённый вход заблокирован', 'warning'),
  'device.remoteLoginUnlocked': device('Удалённый вход разблокирован'),
  'device.timeSetRemotely': device('Время установлено удалённо'),
  'device.timeSyncedNtp': device('Время синхронизировано по NTP'),
  'device.allCardsDeletedRemotely': device('Удалённо удалены все карты', 'warning'),
  'device.remoteFactoryReset': device('Удалённый сброс к заводским настройкам', 'warning'),
  'device.localFactoryReset': device('Сброс к заводским настройкам на терминале', 'warning'),
  'device.remoteSnapshot': device('Удалённый снимок камерой'),
  'device.networkSettingsChanged': device('Изменены сетевые настройки'),
  'device.centerSettingsChanged': device('Изменены настройки центра управления'),
  'device.remoteArmed': device('Удалённая постановка на охрану'),
  'device.remoteDisarmed': device('Удалённое снятие с охраны'),
  // Настройки карт выставляет сервер при принятии и переподключении — в журнал не идут.
  'device.m1EncryptionCheckOn': noise(device('Проверка шифрования карт M1 включена')),
  'device.m1EncryptionCheckOff': noise(device('Проверка шифрования карт M1 выключена')),
  'device.nfcDoorOpenOn': noise(device('Открытие двери NFC-картой включено')),
  'device.nfcDoorOpenOff': noise(device('Открытие двери NFC-картой выключено')),
  'device.localUsersImport': device('Импорт сотрудников на терминале'),
  'device.localUsersExport': device('Экспорт сотрудников с терминала'),
  'device.certificateCreated': device('Создан сертификат'),
  'device.certificateUploaded': device('Загружен сертификат'),
  'device.certificateDeleted': device('Удалён сертификат'),
  'device.qrKeyChanged': device('Изменён ключ QR-кодов'),
  'device.remoteAdminPasswordReset': device('Удалённый сброс пароля администратора', 'warning'),

  // --- Прочее на терминале ---
  // Промежуточный шаг многократной проверки — дверь ещё не открыта, поэтому не
  // «проход»: отчёты по проходам посчитали бы его дважды.
  'device.multiFactorStepAccepted': device('Проверка засчитана, ожидаются остальные'),
  'device.faceModelUpdateFailed': device('Не удалось обновить модель лица', 'warning'),
  'device.extensionModuleUpdated': device('Модуль расширения обновлён'),
  'device.extensionModuleUpdateFailed': device('Не удалось обновить модуль расширения', 'warning'),
  'device.occupancyNearlyFull': device('Людей больше 90% вместимости', 'warning'),
  'device.interlockDeleteFailed': device('Не удалось удалить шлюзование дверей', 'warning'),

  // --- Проходы ---
  'passage.card': byCard(passage('Доступ по карте')),
  'passage.cardPin': byCard(passage('Доступ по карте и пин-коду')),
  'passage.multiFactor': passage('Доступ по многократной проверке'),
  'passage.superPassword': passage('Доступ по суперпаролю'),
  'passage.fingerprint': passage('Доступ по отпечатку'),
  'passage.cardFingerprint': byCard(passage('Доступ по карте и отпечатку')),
  'passage.cardFingerprintPin': byCard(passage('Доступ по карте, отпечатку и пин-коду')),
  'passage.fingerprintPin': passage('Доступ по отпечатку и пин-коду'),
  'passage.faceFingerprint': passage('Доступ по лицу и отпечатку'),
  'passage.facePin': passage('Доступ по лицу и пин-коду'),
  'passage.faceCard': byCard(passage('Доступ по лицу и карте')),
  'passage.facePinFingerprint': passage('Доступ по лицу, пин-коду и отпечатку'),
  'passage.faceCardFingerprint': byCard(passage('Доступ по лицу, карте и отпечатку')),
  'passage.employeeNoFingerprint': passage('Доступ по номеру сотрудника и отпечатку'),
  'passage.employeeNoFingerprintPin': passage('Доступ по номеру сотрудника, отпечатку и пин-коду'),
  'passage.face': passage('Доступ по лицу'),
  'passage.employeeNoFace': passage('Доступ по номеру сотрудника и лицу'),
  'passage.employeeNoPin': passage('Доступ по номеру сотрудника и пин-коду'),
  'passage.combined': passage('Доступ по комбинированной проверке'),
  'passage.qrCode': passage('Доступ по QR-коду'),
  'passage.bluetooth': passage('Доступ по Bluetooth'),
  'passage.pin': passage('Доступ по пин-коду'),
  'passage.employeeNo': passage('Доступ по номеру сотрудника'),
  'passage.nfc': passage('Доступ по NFC'),
  'passage.sharedPassword': passage('Открытие по общему паролю'),

  // --- Отказы ---
  'denied.cardPinWrong': byCard(denied('Отказ: неверный пин-код к карте')),
  'denied.cardPinTimeout': byCard(denied('Отказ: истекло время ввода пин-кода к карте')),
  'denied.noPermission': denied('Отказ: нет прав доступа'),
  'denied.outsideSchedule': denied('Отказ: вне расписания'),
  'denied.expired': denied('Отказ: истёк срок действия'),
  'denied.cardUnknown': byCard(denied('Отказ: карта не зарегистрирована')),
  'denied.antipassback': denied('Отказ: нарушение антипассбэка'),
  'denied.interlock': denied('Отказ: не закрыта шлюзовая дверь'),
  'denied.cardNotInMultiFactorGroup': byCard(denied('Отказ: карта не в группе многократной проверки')),
  'denied.multiFactorOutsideTime': denied('Отказ: вне времени многократной проверки'),
  'denied.superPasswordWrong': denied('Отказ: неверный суперпароль'),
  'denied.multiFactorRepeated': denied('Отказ: повторная многократная проверка'),
  'denied.multiFactorTimeout': denied('Отказ: истекло время многократной проверки'),
  'denied.fingerprintMismatch': denied('Отказ: отпечаток не совпал'),
  'denied.cardFingerprint': byCard(denied('Отказ по карте и отпечатку')),
  'denied.cardFingerprintTimeout': byCard(denied('Отказ: истекло время проверки карты и отпечатка')),
  'denied.cardFingerprintPin': byCard(denied('Отказ по карте, отпечатку и пин-коду')),
  'denied.cardFingerprintPinTimeout': byCard(denied('Отказ: истекло время проверки карты, отпечатка и пин-кода')),
  'denied.fingerprintPin': denied('Отказ по отпечатку и пин-коду'),
  'denied.fingerprintPinTimeout': denied('Отказ: истекло время проверки отпечатка и пин-кода'),
  'denied.fingerprintUnknown': denied('Отказ: отпечаток не зарегистрирован'),
  'denied.faceFingerprint': denied('Отказ по лицу и отпечатку'),
  'denied.faceFingerprintTimeout': denied('Отказ: истекло время проверки лица и отпечатка'),
  'denied.facePin': denied('Отказ по лицу и пин-коду'),
  'denied.facePinTimeout': denied('Отказ: истекло время проверки лица и пин-кода'),
  'denied.faceCard': byCard(denied('Отказ по лицу и карте')),
  'denied.faceCardTimeout': byCard(denied('Отказ: истекло время проверки лица и карты')),
  'denied.facePinFingerprint': denied('Отказ по лицу, пин-коду и отпечатку'),
  'denied.facePinFingerprintTimeout': denied('Отказ: истекло время проверки лица, пин-кода и отпечатка'),
  'denied.faceCardFingerprint': byCard(denied('Отказ по лицу, карте и отпечатку')),
  'denied.faceCardFingerprintTimeout': byCard(denied('Отказ: истекло время проверки лица, карты и отпечатка')),
  'denied.employeeNoFingerprint': denied('Отказ по номеру сотрудника и отпечатку'),
  'denied.employeeNoFingerprintTimeout': denied('Отказ: истекло время проверки номера сотрудника и отпечатка'),
  'denied.employeeNoFingerprintPin': denied('Отказ по номеру сотрудника, отпечатку и пин-коду'),
  'denied.employeeNoFingerprintPinTimeout': denied(
    'Отказ: истекло время проверки номера сотрудника, отпечатка и пин-кода',
  ),
  'denied.faceMismatch': denied('Отказ: лицо не прошло проверку'),
  'denied.employeeNoFace': denied('Отказ по номеру сотрудника и лицу'),
  'denied.employeeNoFaceTimeout': denied('Отказ: истекло время проверки номера сотрудника и лица'),
  'denied.faceUnknown': denied('Отказ: лицо не распознано'),
  'denied.firstCardNotAllowed': byCard(denied('Отказ: открытие первой картой не разрешено')),
  'denied.employeeNoPin': denied('Отказ по номеру сотрудника и пин-коду'),
  'denied.employeeNoPinTimeout': denied('Отказ: истекло время проверки номера сотрудника и пин-кода'),
  'denied.livenessFailed': denied('Отказ: не подтверждено, что перед терминалом человек'),
  'denied.doorClosedOrSleeping': denied('Отказ: дверь закрыта для прохода или в режиме сна'),
  'denied.cardEncryptionFailed': byCard(denied('Отказ: не пройдена проверка шифрования карты')),
  'denied.pinWrong': denied('Отказ: неверный пин-код'),
  'denied.pinMismatch': denied('Отказ: пин-коды не совпадают'),
  'denied.employeeNoUnknown': denied('Отказ: номер сотрудника не зарегистрирован'),
  'denied.combinedTimeout': denied('Отказ: истекло время комбинированной проверки'),
  'denied.methodNotAllowed': denied('Отказ: способ проверки не разрешён'),
  'denied.qrCode': denied('Отказ по QR-коду'),
  'denied.bluetooth': denied('Отказ по Bluetooth'),
  'denied.m1CardInvalid': byCard(denied('Отказ: недопустимая карта M1')),
  'denied.cpuCardEncryptionFailed': byCard(denied('Отказ: не пройдена проверка шифрования CPU-карты')),
  'denied.nfcDisabled': denied('Отказ: проверка NFC выключена'),
  'denied.emCardsDisabled': byCard(denied('Отказ: распознавание карт EM выключено')),
  'denied.m1CardsDisabled': byCard(denied('Отказ: распознавание карт M1 выключено')),
  'denied.cpuCardsDisabled': byCard(denied('Отказ: распознавание CPU-карт выключено')),
  'denied.requirementsNotMet': denied('Отказ: нарушены требования (маска, каска, температура)'),
  'denied.verifyCountExceeded': denied('Отказ: превышено число проверок сотрудника'),
  'denied.qrKeyWrong': denied('Отказ: неверный ключ QR-кода'),
  'denied.nfc': denied('Отказ по NFC'),

  // --- Кнопка выхода ---
  'button.exitPressed': button('Нажата кнопка выхода'),
  'button.exitReleased': button('Кнопка выхода отпущена'),
  'button.exitBlocked': button('Кнопка выхода не открыла дверь: дверь закрыта для прохода', 'warning'),

  // --- Дверь ---
  'door.firstCardModeOn': door('Режим «первая карта» включён'),
  'door.firstCardModeOff': door('Режим «первая карта» выключен'),
  'door.alwaysOpenOn': door('Дверь оставлена открытой'),
  'door.alwaysOpenOff': door('Режим «всегда открыта» снят'),
  // Замок открывается на каждый проход и кнопку выхода — пара «открыт/закрыт»
  // удвоила бы журнал, ничего к проходу не добавив.
  'door.lockOpened': noise(door('Замок открыт')),
  'door.lockClosed': noise(door('Замок закрыт')),
  'door.opened': door('Дверь открыта'),
  'door.closed': door('Дверь закрыта'),
  'door.forcedOpen': door('Взлом двери', 'alarm'),
  'door.notClosedInTime': door('Дверь не закрыта вовремя', 'alarm'),
  'door.alwaysClosedOn': door('Дверь оставлена закрытой'),
  'door.alwaysClosedOff': door('Режим «всегда закрыта» снят'),
  'door.firstCardAuthStarted': door('Авторизация первой картой начата'),
  'door.firstCardAuthFinished': door('Авторизация первой картой завершена'),
  'door.linkedOpenBlocked': door('Связанное открытие не выполнено: дверь закрыта для прохода', 'warning'),
  'door.interlockDelay': door('Задержка шлюзования двери'),

  // --- Удалённое управление ---
  'remote.doorOpened': remote('Дверь открыта удалённо'),
  'remote.doorClosed': remote('Дверь закрыта удалённо'),
  'remote.doorAlwaysOpen': remote('Дверь удалённо оставлена открытой'),
  'remote.doorAlwaysClosed': remote('Дверь удалённо оставлена закрытой'),
  'remote.doorOpenedMultiFactor': remote('Дверь открыта удалённо при многократной проверке'),

  // --- Домофон: нажата кнопка «Центр» ---
  'intercom.centerCall': define('intercom', 'info', 'Вызов центра'),

  // --- Неизвестный код ---
  // Не повод терять событие: другой прошивке достаточно добавить один код.
  // Хранится (шум мы знаем поимённо, а неизвестное может оказаться проходом);
  // тревогой драйвер его называет по классу кода производителя.
  'alarm.unknown': define('alarm', 'info', UNKNOWN_TITLE),
  'device.unknown': define('device', 'info', UNKNOWN_TITLE),
} as const satisfies Record<string, Definition>;

export type EventKind = keyof typeof EVENT_KINDS;

/** Виды, которыми драйвер называет код, которого нет в его таблице перевода. */
export const UNKNOWN_EVENT_KINDS = ['alarm.unknown', 'device.unknown'] as const satisfies readonly EventKind[];

export function isEventKind(value: string): value is EventKind {
  return Object.hasOwn(EVENT_KINDS, value);
}

/**
 * Вид из строки журнала (`events.kind`, TEXT). Ключа нет в каталоге (база новее
 * выпуска) или вида нет вовсе — `device.unknown`: строку показывают, а не роняют.
 */
export function storedEventKind(value: string | null): EventKind {
  return value !== null && isEventKind(value) ? value : 'device.unknown';
}

export function isUnknownEventKind(kind: EventKind): boolean {
  return (UNKNOWN_EVENT_KINDS as readonly EventKind[]).includes(kind);
}

/**
 * Название для оператора. `code` — код производителя из сырых колонок
 * (`0x5/0x99`); нужен только неизвестным видам, остальным не подставляется.
 */
export function eventKindTitle(kind: EventKind, code: string | null): string {
  const { title } = EVENT_KINDS[kind];
  return isUnknownEventKind(kind) ? formatTemplate(title, { code: code ?? '' }).trimEnd() : title;
}

/**
 * Тревоги двери, о которых оператору сообщается нотификацией: взлом и «не
 * закрыта вовремя». Не все виды важности `alarm`: вскрытие корпуса приходит при
 * каждом включении терминала, лежащего без прижатого датчика, а потеря событий —
 * забота health, а не оператора у монитора.
 */
export const DOOR_ALARM_KINDS = ['door.forcedOpen', 'door.notClosedInTime'] as const satisfies readonly EventKind[];

/**
 * Фиксация прохода по датчику двери (ADR-0024): проход подтверждает только
 * «дверь открыта» (датчик) — не «замок открыт» (замок открывается и тогда,
 * когда никто не вошёл) и не «взлом» (дверь открыли без разрешения).
 */
export const DOOR_OPENED_KIND = 'door.opened' satisfies EventKind;

/**
 * Единственный вид кнопки, дающий направление (ADR-0025, п. 5): «отпущена» дала
 * бы второй выход, «не открыла дверь» — прохода нет.
 */
export const EXIT_BUTTON_PRESSED_KIND = 'button.exitPressed' satisfies EventKind;

/**
 * Причины открыть дверь, кроме прохода: открытие двери после них принадлежит им,
 * а не проходу перед ними (ADR-0024).
 */
export const DOOR_UNLOCK_CAUSE_KINDS = [
  EXIT_BUTTON_PRESSED_KIND,
  'remote.doorOpened',
] as const satisfies readonly EventKind[];

/** Проходы — все виды категории `passage`. */
export const PASSAGE_EVENT_KINDS: readonly EventKind[] = (Object.keys(EVENT_KINDS) as EventKind[]).filter(
  (kind) => EVENT_KINDS[kind].category === 'passage',
);

/** Терминалу не хватило памяти, и часть событий потеряна на нём самом. */
export const EVENTS_LOST_KINDS = [
  'alarm.eventStorageFull',
  'alarm.passageStorageFull',
] as const satisfies readonly EventKind[];
