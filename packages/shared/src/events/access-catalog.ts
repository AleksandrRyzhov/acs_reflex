/**
 * Каталог событий доступа — что значат коды `major`/`minor` терминала
 * (шаг 99; stage2-devices.md, «События устройств»; таблица кодов —
 * docs/iflow/event-codes.md).
 *
 * В журнале (`events`, ADR-0023) хранятся только числа `major`/`minor`: категория,
 * важность и название вычисляются отсюда при чтении (ADR-0015, п. 9), поэтому
 * каталог правится без миграций — и без переписывания миллионов строк.
 *
 * Вложен по `major`, а не плоский `'major:minor'`: minor уникален только
 * внутри своего major (0x400 — «Питание включено» у 0x2 и «Дверь открыта
 * удалённо» у 0x3), а шестнадцатеричные ключи читаются рядом с таблицей
 * event-codes.md один в один.
 *
 * Состав — не вся таблица (в ней ~700 кодов шлагбаумов, умных замков,
 * лифтов), а коды, которые терминал объявляет в `AcsEvent/capabilities`
 * (`minorAlarm`, `minorException`, `minorOperation`, `minorEvent` —
 * recon events/acsEvent-capabilities.json), плюс пары к ним
 * («не прошёл» к «прошёл») и «самые нужные» из event-codes.md. Код, которого
 * здесь нет, не теряется: `describeAccessEvent` отдаёт для него запасное
 * описание — категорию по `major`, хранить, название с номером кода.
 */

import { formatTemplate } from '../text/template';
import type { EventSeverity } from './severity';

export const ACCESS_EVENT_CATEGORIES = {
  passage: 'Доступ разрешён',
  denied: 'Отказ',
  button: 'Кнопка выхода',
  door: 'Дверь',
  remote: 'Удалённое управление',
  alarm: 'Тревога',
  // «Терминал», а не «Устройство»: в общем фильтре журнала рядом стоит группа
  // «Устройства» — управление ими и связь (ADR-0023, п. 9).
  device: 'Терминал',
  // Кнопка «Центр» на терминале (шаг 178): сам вызов — в записях `intercom.call*`.
  intercom: 'Домофон',
} as const;

export type AccessEventCategory = keyof typeof ACCESS_EVENT_CATEGORIES;

/**
 * `alarm` — требует внимания оператора сейчас (взлом двери, принуждение, потеря
 * событий на устройстве); `warning` — отказ или неисправность; `info` — остальное.
 * Шкала общая с записями аудита (ADR-0023, п. 10).
 */
export type AccessEventSeverity = EventSeverity;

export interface AccessEventDefinition {
  readonly category: AccessEventCategory;
  readonly severity: AccessEventSeverity;
  /**
   * Писать ли в журнал по умолчанию. `false` — шум: событие
   * дублирует другое или порождено самим сервером. Курсор приёма проходит
   * и через такие события — решает приём (шаг 100), а не каталог.
   */
  readonly storedByDefault: boolean;
  readonly title: string;
  /**
   * Предъявлена карта — номер карты в событии значит «чем прошли». У остальных
   * кодов терминал всё равно присылает номер карты сотрудника, и у «доступа по
   * лицу» он только путает (у сотрудника карт может быть несколько).
   */
  readonly byCard?: true;
}

type Catalog = Readonly<Record<number, Readonly<Record<number, AccessEventDefinition>>>>;

const passage = (title: string): AccessEventDefinition => ({
  category: 'passage',
  severity: 'info',
  storedByDefault: true,
  title,
});
const denied = (title: string): AccessEventDefinition => ({
  category: 'denied',
  severity: 'warning',
  storedByDefault: true,
  title,
});
const door = (title: string, severity: AccessEventSeverity = 'info'): AccessEventDefinition => ({
  category: 'door',
  severity,
  storedByDefault: true,
  title,
});
const remote = (title: string): AccessEventDefinition => ({
  category: 'remote',
  severity: 'info',
  storedByDefault: true,
  title,
});
const alarm = (title: string, severity: AccessEventSeverity = 'alarm'): AccessEventDefinition => ({
  category: 'alarm',
  severity,
  storedByDefault: true,
  title,
});
const device = (title: string, severity: AccessEventSeverity = 'info'): AccessEventDefinition => ({
  category: 'device',
  severity,
  storedByDefault: true,
  title,
});
const byCard = (definition: AccessEventDefinition): AccessEventDefinition => ({ ...definition, byCard: true });
const noise = (definition: AccessEventDefinition): AccessEventDefinition => ({
  ...definition,
  storedByDefault: false,
});

/**
 * Пароль сотрудника на терминале — это наш пин-код (ADR-0011, п. 13),
 * поэтому «Password» в названиях — «пин-код». Суперпароль и пароль двери —
 * настройки терминала, не сотрудника. «Employee ID» — номер сотрудника в
 * терминале (`terminal_no`), а не табельный номер.
 */
export const ACCESS_EVENT_CATALOG: Catalog = {
  // --- 0x1 — тревоги ---
  0x1: {
    // На терминале, лежащем на столе, приходит при каждом включении
    // (recon: stream-alert.log.md) — датчик вскрытия корпуса не прижат.
    0x404: alarm('Вскрытие: сработал датчик'),
    0x405: alarm('Вскрытие: датчик в норме', 'info'),
    0x406: alarm('Вскрытие считывателя'),
    0x407: alarm('Считыватель: вскрытие устранено', 'info'),
    0x40a: alarm('Тревога под принуждением'),
    // Терминал затёр часть журнала — эти события уже не получить.
    0x40b: alarm('Нет памяти для событий: часть событий потеряна'),
    0x40c: byCard(alarm('Превышено число неудачных попыток по карте', 'warning')),
    0x40f: alarm('Вскрытие модуля управления дверью'),
    0x410: alarm('Модуль управления дверью: вскрытие устранено', 'info'),
    0x441: alarm('Превышено число попыток ввода пароля двери', 'warning'),
    0x442: alarm('Нет памяти для проходов: часть событий потеряна'),
  },

  // --- 0x2 — неисправности ---
  0x2: {
    0x26: device('Конфликт IP-адресов', 'warning'),
    0x27: device('Сеть отключена', 'warning'),
    0x400: device('Питание включено'),
    0x401: device('Питание выключено', 'warning'),
    0x407: device('Сеть восстановлена'),
    0x408: device('Ошибка флеш-памяти', 'warning'),
    0x409: device('Считыватель не в сети', 'warning'),
    0x40a: device('Считыватель в сети'),
    0x40f: device('Модуль управления дверью не в сети', 'warning'),
    0x410: device('Модуль управления дверью в сети'),
    0x428: device('Вход в меню терминала заблокирован', 'warning'),
    0x429: device('Вход в меню терминала разблокирован'),
    0x42a: device('Нет связи с сервером антипассбэка', 'warning'),
    0x42b: device('Связь с сервером антипассбэка восстановлена'),
    0x44f: device('Нет связи с сервером шлюзования дверей', 'warning'),
    0x450: device('Связь с сервером шлюзования дверей восстановлена'),
  },

  // --- 0x3 — операции ---
  0x3: {
    0x50: device('Вход в меню терминала'),
    0x5a: device('Обновление прошивки с терминала'),
    0x5d: device('Экспорт настроек с терминала'),
    0x5e: device('Импорт настроек на терминале'),
    // Вход в веб-интерфейс терминала; наши запросы его не пишут (recon В3),
    // но план держит его в шуме — ADR-0015, п. 9.
    0x70: noise(device('Удалённый вход')),
    0x71: noise(device('Удалённый выход')),
    0x76: device('Удалённое чтение настроек'),
    0x77: device('Удалённое изменение настроек'),
    // Так терминал пишет каждое открытие и закрытие потока событий
    // (recon В3, ADR-0011 п. 10) — это наша подписка, а не охрана.
    0x79: noise(device('Подключение к потоку событий')),
    0x7a: noise(device('Отключение от потока событий')),
    0x7b: device('Удалённая перезагрузка'),
    0x7e: device('Удалённое обновление прошивки'),
    0x86: device('Удалённый экспорт настроек'),
    0x87: device('Удалённый импорт настроек'),
    0xf0: device('Активация терминала на месте'),
    0xf1: device('Удалённая активация терминала'),
    0x137: device('Удалённый вход заблокирован', 'warning'),
    0x138: device('Удалённый вход разблокирован'),
    0x400: remote('Дверь открыта удалённо'),
    0x401: remote('Дверь закрыта удалённо'),
    0x402: remote('Дверь удалённо оставлена открытой'),
    0x403: remote('Дверь удалённо оставлена закрытой'),
    0x404: device('Время установлено удалённо'),
    0x405: device('Время синхронизировано по NTP'),
    0x406: device('Удалённо удалены все карты', 'warning'),
    0x407: device('Удалённый сброс к заводским настройкам', 'warning'),
    0x40a: device('Сброс к заводским настройкам на терминале', 'warning'),
    0x40b: device('Удалённый снимок камерой'),
    0x40c: device('Изменены сетевые настройки'),
    0x40e: device('Изменены настройки центра управления'),
    0x419: device('Удалённая постановка на охрану'),
    0x41a: device('Удалённое снятие с охраны'),
    // Настройки карт выставляет сервер при принятии и переподключении (шаг 139) — в журнал не идут.
    0x41f: noise(device('Проверка шифрования карт M1 включена')),
    0x420: noise(device('Проверка шифрования карт M1 выключена')),
    0x421: noise(device('Открытие двери NFC-картой включено')),
    0x422: noise(device('Открытие двери NFC-картой выключено')),
    0x42f: device('Импорт сотрудников на терминале'),
    0x430: device('Экспорт сотрудников с терминала'),
    0x431: device('Создан сертификат'),
    0x432: device('Загружен сертификат'),
    0x433: device('Удалён сертификат'),
    0x436: device('Изменён ключ QR-кодов'),
    0x2601: device('Удалённый сброс пароля администратора', 'warning'),
  },

  // --- 0x5 — события доступа ---
  0x5: {
    // Проходы
    0x01: byCard(passage('Доступ по карте')),
    0x02: byCard(passage('Доступ по карте и пин-коду')),
    0x0f: passage('Доступ по многократной проверке'),
    0x22: passage('Доступ по суперпаролю'),
    0x26: passage('Доступ по отпечатку'),
    0x28: byCard(passage('Доступ по карте и отпечатку')),
    0x2b: byCard(passage('Доступ по карте, отпечатку и пин-коду')),
    0x2e: passage('Доступ по отпечатку и пин-коду'),
    0x36: passage('Доступ по лицу и отпечатку'),
    0x39: passage('Доступ по лицу и пин-коду'),
    0x3c: byCard(passage('Доступ по лицу и карте')),
    0x3f: passage('Доступ по лицу, пин-коду и отпечатку'),
    0x42: byCard(passage('Доступ по лицу, карте и отпечатку')),
    0x45: passage('Доступ по номеру сотрудника и отпечатку'),
    0x48: passage('Доступ по номеру сотрудника, отпечатку и пин-коду'),
    0x4b: passage('Доступ по лицу'),
    0x4d: passage('Доступ по номеру сотрудника и лицу'),
    0x65: passage('Доступ по номеру сотрудника и пин-коду'),
    0x99: passage('Доступ по комбинированной проверке'),
    0x9c: passage('Доступ по QR-коду'),
    0x9f: passage('Доступ по Bluetooth'),
    0xb5: passage('Доступ по пин-коду'),
    0xe2: passage('Доступ по номеру сотрудника'),
    0xe3: passage('Доступ по NFC'),
    0xe5: passage('Открытие по общему паролю'),

    // Отказы
    0x03: byCard(denied('Отказ: неверный пин-код к карте')),
    0x04: byCard(denied('Отказ: истекло время ввода пин-кода к карте')),
    0x05: byCard(denied('Отказ: истекло время ввода пин-кода к карте')),
    0x06: denied('Отказ: нет прав доступа'),
    0x07: denied('Отказ: вне расписания'),
    0x08: denied('Отказ: истёк срок действия'),
    0x09: byCard(denied('Отказ: карта не зарегистрирована')),
    0x0a: denied('Отказ: нарушение антипассбэка'),
    0x0b: denied('Отказ: не закрыта шлюзовая дверь'),
    0x0c: byCard(denied('Отказ: карта не в группе многократной проверки')),
    0x0d: denied('Отказ: вне времени многократной проверки'),
    0x0e: denied('Отказ: неверный суперпароль'),
    0x23: denied('Отказ: повторная многократная проверка'),
    0x24: denied('Отказ: истекло время многократной проверки'),
    0x27: denied('Отказ: отпечаток не совпал'),
    0x29: byCard(denied('Отказ по карте и отпечатку')),
    0x2a: byCard(denied('Отказ: истекло время проверки карты и отпечатка')),
    0x2c: byCard(denied('Отказ по карте, отпечатку и пин-коду')),
    0x2d: byCard(denied('Отказ: истекло время проверки карты, отпечатка и пин-кода')),
    0x2f: denied('Отказ по отпечатку и пин-коду'),
    0x30: denied('Отказ: истекло время проверки отпечатка и пин-кода'),
    0x31: denied('Отказ: отпечаток не зарегистрирован'),
    0x37: denied('Отказ по лицу и отпечатку'),
    0x38: denied('Отказ: истекло время проверки лица и отпечатка'),
    0x3a: denied('Отказ по лицу и пин-коду'),
    0x3b: denied('Отказ: истекло время проверки лица и пин-кода'),
    0x3d: byCard(denied('Отказ по лицу и карте')),
    0x3e: byCard(denied('Отказ: истекло время проверки лица и карты')),
    0x40: denied('Отказ по лицу, пин-коду и отпечатку'),
    0x41: denied('Отказ: истекло время проверки лица, пин-кода и отпечатка'),
    0x43: byCard(denied('Отказ по лицу, карте и отпечатку')),
    0x44: byCard(denied('Отказ: истекло время проверки лица, карты и отпечатка')),
    0x46: denied('Отказ по номеру сотрудника и отпечатку'),
    0x47: denied('Отказ: истекло время проверки номера сотрудника и отпечатка'),
    0x49: denied('Отказ по номеру сотрудника, отпечатку и пин-коду'),
    0x4a: denied('Отказ: истекло время проверки номера сотрудника, отпечатка и пин-кода'),
    0x4c: denied('Отказ: лицо не прошло проверку'),
    0x4e: denied('Отказ по номеру сотрудника и лицу'),
    0x4f: denied('Отказ: истекло время проверки номера сотрудника и лица'),
    0x50: denied('Отказ: лицо не распознано'),
    0x5e: byCard(denied('Отказ: открытие первой картой не разрешено')),
    0x66: denied('Отказ по номеру сотрудника и пин-коду'),
    0x67: denied('Отказ: истекло время проверки номера сотрудника и пин-кода'),
    0x68: denied('Отказ: не подтверждено, что перед терминалом человек'),
    0x75: denied('Отказ: дверь закрыта для прохода или в режиме сна'),
    0x77: byCard(denied('Отказ: не пройдена проверка шифрования карты')),
    0x96: denied('Отказ: неверный пин-код'),
    0x97: denied('Отказ: пин-коды не совпадают'),
    0x98: denied('Отказ: номер сотрудника не зарегистрирован'),
    0x9a: denied('Отказ: истекло время комбинированной проверки'),
    0x9b: denied('Отказ: способ проверки не разрешён'),
    0x9d: denied('Отказ по QR-коду'),
    0xa0: denied('Отказ по Bluetooth'),
    0xa2: byCard(denied('Отказ: недопустимая карта M1')),
    0xa3: byCard(denied('Отказ: не пройдена проверка шифрования CPU-карты')),
    0xa4: denied('Отказ: проверка NFC выключена'),
    0xa8: byCard(denied('Отказ: распознавание карт EM выключено')),
    0xa9: byCard(denied('Отказ: распознавание карт M1 выключено')),
    0xaa: byCard(denied('Отказ: распознавание CPU-карт выключено')),
    0xd0: denied('Отказ: нарушены требования (маска, каска, температура)'),
    0xd4: denied('Отказ: превышено число проверок сотрудника'),
    0xd9: denied('Отказ: неверный ключ QR-кода'),
    0xe4: denied('Отказ по NFC'),

    // Кнопка выхода
    0x17: { category: 'button', severity: 'info', storedByDefault: true, title: 'Нажата кнопка выхода' },
    0x18: { category: 'button', severity: 'info', storedByDefault: true, title: 'Кнопка выхода отпущена' },
    0x82: {
      category: 'button',
      severity: 'warning',
      storedByDefault: true,
      title: 'Кнопка выхода не открыла дверь: дверь закрыта для прохода',
    },

    // Дверь
    0x11: door('Режим «первая карта» включён'),
    0x12: door('Режим «первая карта» выключен'),
    0x13: door('Дверь оставлена открытой'),
    0x14: door('Режим «всегда открыта» снят'),
    // Замок открывается на каждый проход и кнопку выхода — пара «открыт/закрыт»
    // удвоила бы журнал, ничего к проходу не добавив.
    0x15: noise(door('Замок открыт')),
    0x16: noise(door('Замок закрыт')),
    0x19: door('Дверь открыта'),
    0x1a: door('Дверь закрыта'),
    0x1b: door('Взлом двери', 'alarm'),
    0x1c: door('Дверь не закрыта вовремя', 'alarm'),
    0x1f: door('Дверь оставлена закрытой'),
    0x20: door('Режим «всегда закрыта» снят'),
    0x51: door('Авторизация первой картой начата'),
    0x52: door('Авторизация первой картой завершена'),
    0x84: door('Связанное открытие не выполнено: дверь закрыта для прохода', 'warning'),
    0x813: door('Задержка шлюзования двери'),

    // Домофон: нажата кнопка «Центр» (разведка 173, Д2)
    0x33: { category: 'intercom', severity: 'info', storedByDefault: true, title: 'Вызов центра' },

    // Удалённое управление
    0x21: remote('Дверь открыта удалённо при многократной проверке'),

    // Прочее
    // Промежуточный шаг многократной проверки — дверь ещё не открыта,
    // поэтому не «проход»: отчёты по проходам посчитали бы его дважды.
    0x10: device('Проверка засчитана, ожидаются остальные'),
    0x8e: device('Не удалось обновить модель лица', 'warning'),
    0xaf: device('Модуль расширения обновлён'),
    0xb0: device('Не удалось обновить модуль расширения', 'warning'),
    0xc1: device('Людей больше 90% вместимости', 'warning'),
    0xc9: device('Не удалось удалить шлюзование дверей', 'warning'),
  },
};

/**
 * Тревоги двери, о которых оператору сообщается нотификацией (шаг 105;
 * stage2-devices.md, «Журнал проходов»): взлом и «не закрыта вовремя».
 * Не все события важности `alarm`: вскрытие корпуса приходит при каждом
 * включении терминала, лежащего без прижатого датчика, а потеря событий —
 * забота health (шаг 125), а не оператора у монитора.
 */
export const DOOR_ALARM_CODES: readonly { readonly major: number; readonly minor: number }[] = [
  { major: 0x5, minor: 0x1b },
  { major: 0x5, minor: 0x1c },
];

export function isDoorAlarm(major: number, minor: number): boolean {
  return DOOR_ALARM_CODES.some((code) => code.major === major && code.minor === minor);
}

type AccessEventCode = { readonly major: number; readonly minor: number };

/**
 * Фиксация прохода по датчику двери (ADR-0024). Проход подтверждает только
 * «дверь открыта» (датчик, 0x5/0x19) — не «замок открыт» (0x15: замок
 * открывается и тогда, когда никто не вошёл) и не «взлом» (0x1b: дверь
 * открыли без разрешения). Кнопка выхода и удалённое открытие — тоже причины
 * открыть дверь: открытие после них принадлежит им, а не проходу перед ними.
 */
export const DOOR_OPENED_CODE: AccessEventCode = { major: 0x5, minor: 0x19 };
/**
 * «Нажата кнопка выхода» — единственный код кнопки, дающий направление (ADR-0025, п. 5):
 * «отпущена» (0x18) дала бы второй выход, «не открыла дверь» (0x82) — прохода нет.
 */
export const EXIT_BUTTON_PRESSED_CODE: AccessEventCode = { major: 0x5, minor: 0x17 };
export const DOOR_UNLOCK_CAUSE_CODES: readonly AccessEventCode[] = [
  EXIT_BUTTON_PRESSED_CODE,
  { major: 0x3, minor: 0x400 },
];

/** Коды проходов — по каталогу, категория `passage` (все они у major 0x5). */
export const PASSAGE_CODES: readonly AccessEventCode[] = Object.entries(ACCESS_EVENT_CATALOG).flatMap(([major, minors]) =>
  Object.entries(minors)
    .filter(([, definition]) => definition.category === 'passage')
    .map(([minor]) => ({ major: Number(major), minor: Number(minor) })),
);

/** Номер кода как в event-codes.md: `0x5/0x4b`. */
export function formatAccessEventCode(major: number, minor: number): string {
  return `0x${major.toString(16)}/0x${minor.toString(16)}`;
}

const UNKNOWN_TITLE = 'Событие устройства {code}';

/**
 * Неизвестный код — не повод терять событие: другой прошивке достаточно
 * добавить один код. Хранится (шум мы знаем поимённо, а неизвестное может
 * оказаться проходом), категория — по `major`: тревога остаётся тревогой.
 */
function unknownAccessEvent(major: number, minor: number): AccessEventDefinition {
  return {
    category: major === 0x1 ? 'alarm' : 'device',
    severity: 'info',
    storedByDefault: true,
    title: formatTemplate(UNKNOWN_TITLE, { code: formatAccessEventCode(major, minor) }),
  };
}

/** Есть ли код в каталоге (для тестов и диагностики). */
export function isKnownAccessEvent(major: number, minor: number): boolean {
  return Object.hasOwn(ACCESS_EVENT_CATALOG, major) && Object.hasOwn(ACCESS_EVENT_CATALOG[major]!, minor);
}

/** Описание кода — из каталога или запасное (`unknownAccessEvent`). */
export function describeAccessEvent(major: number, minor: number): AccessEventDefinition {
  return isKnownAccessEvent(major, minor) ? ACCESS_EVENT_CATALOG[major]![minor]! : unknownAccessEvent(major, minor);
}
