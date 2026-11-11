/**
 * Тексты интерфейса на русском — единственный источник правды.
 *
 * В компонентах русских строк быть не должно: иначе текст, который видит
 * пользователь, размазан по разметке, его невозможно вычитать целиком
 * и нельзя согласовать формулировки между экранами.
 *
 * Правила:
 *  - ключ на английском, структура по экранам: `common`, `<экран>`;
 *  - подстановки — функцией, а не конкатенацией на месте использования;
 *  - сообщения об ошибках сюда НЕ попадают: они приходят с сервера готовыми
 *    в поле `message` контрактного формата (см. errors/codes.ts), и
 *    дублировать их на клиенте означало бы расхождение UI и внешнего API.
 */

import type { FilterMode, PhotoFilterStatus } from '../personas/filter';
import type { BulkCondition, BulkOperation, BulkOperationSummary } from '../schemas/persona-bulk';
import type { PersonaHistoryField } from '../schemas/persona-history';
import type { PersonaColumnId, PersonaGender, PersonaSearchField } from '../schemas/persona';
import type { FaceRejectReason } from '../schemas/persona-photo';
import type { DeviceCatalogModel, DeviceVendor } from '../devices/catalog';
import type { ValidityStatus } from '../personas/validity';
import type { ReportPeriodKind } from '../reports/params';
import type { DoorCommand } from '../schemas/device';
import type { PlacementDirection, PlacementImpactGroup } from '../schemas/territory';
import type { HealthProblem, HealthStatus } from '../schemas/health';
import type { IntercomCallMissReason } from '../intercom/calls';
import type { IntercomTalkEndReason } from '../intercom/talk';
import type { MediaEndReason } from '../intercom/media-frame';
import { formatTimeOfDay } from '../schedules/intervals';
import type { WorkCalculation, WorkDayDefinition, WorkScheduleDefinition, WorkScheduleKind } from '../work-time/schedule';
import type { HolidayKind } from '../work-time/holidays';
import type { StorageSettingsChange, StorageSettingsField } from '../storage/settings';
import { STORAGE_FILE_STORE_FIELDS, type StorageFileStore, type StorageRemoved } from '../storage/overview';
import type {
  DeviceAntiSpoofingLevel,
  DeviceFaceDistance,
  DeviceLanguage,
  DeviceNoMaskStrategy,
  DeviceVerifyMode,
  DoorContactType,
} from '../schemas/device-settings';

/** Что сделано с дверью — для журнала (шаг 120, событие device.doorControlled). */
const DOOR_COMMAND_SUMMARIES: Record<DoorCommand, string> = {
  open: 'дверь открыта',
  holdOpen: 'дверь оставлена открытой',
  holdClosed: 'дверь заблокирована закрытой',
  normal: 'дверь возвращена в обычный режим',
};

/** Направление источника прохода в описании размещения (шаг 131). */
const PLACEMENT_DIRECTION_LABELS: Record<PlacementDirection, string> = {
  in: 'вход',
  out: 'выход',
};

/** Имена производителей из справочника устройств (ADR-0046, п. 4). */
const DEVICE_VENDOR_NAMES: Record<DeviceVendor, string> = {
  iflow: 'iFlow',
};

/** Названия сроков хранения в журнале (шаг 232, ADR-0047). Экран (шаг 238) возьмёт свои подписи. */
const STORAGE_FIELD_LABELS: Record<StorageSettingsField, string> = {
  passagePhotosRetentionDays: 'кадры проходов',
  intercomSnapshotsRetentionDays: 'снимки звонящих',
  reportOriginalsRetentionDays: 'оригиналы PDF',
  eventsArchiveAfterMonths: 'автоархив событий',
};

/** «90 дней», «36 месяцев»; значение «выключено» — словами. */
function storageValueLabel(field: StorageSettingsField, value: number | null): string {
  if (field === 'eventsArchiveAfterMonths') return value === null ? 'выключен' : `${value} ${pluralizeMonths(value)}`;
  if (field === 'reportOriginalsRetentionDays' && value === 0) return 'не хранить';
  return `${value} ${pluralizeDays(value ?? 0)}`;
}

/** Месяцы в именительном падеже — «март 2023» у архива журнала (шаг 235). */
const MONTH_NAMES = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
] as const;

/** Месяцы в родительном падеже — «с марта 2023», «до ноября 2023» (экран «Хранение», шаг 238). */
const MONTH_NAMES_GENITIVE = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
] as const;

/** Месяц `ГГГГ-ММ` словами в нужном падеже. */
function monthWords(month: string, names: readonly string[]): string {
  const [year, monthNumber] = month.split('-').map(Number) as [number, number];
  return `${names[monthNumber - 1] ?? month} ${year}`;
}

/** «январь 2021 – февраль 2023»; один месяц — без тире. */
function monthRangeWords(from: string, to: string): string {
  return from === to ? monthWords(from, MONTH_NAMES) : `${monthWords(from, MONTH_NAMES)} – ${monthWords(to, MONTH_NAMES)}`;
}

/**
 * Оценка числа событий: до 10 тысяч — точно («9 870»), дальше — «120 тыс.»
 * (перед «тыс.» и «млн» и после «≈» — неразрывный пробел, чтобы не рвать строку),
 * «4,1 млн». Это `reltuples`, а не подсчёт: лишние цифры были бы обманом.
 */
function formatEstimate(rows: number): string {
  if (rows < 10_000) return rows.toLocaleString('ru-RU');
  if (rows < 1_000_000) return `${Math.round(rows / 1000).toLocaleString('ru-RU')} тыс.`;
  return `${(rows / 1_000_000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн`;
}

/** «≈ 4,1 млн событий», «≈ 21 событие». После «тыс.» и «млн» — всегда «событий». */
function estimatedEventsWords(rows: number): string {
  const word = rows < 10_000 ? pluralizeEvents(rows) : 'событий';
  return `≈ ${formatEstimate(rows)} ${word}`;
}

/** «событие» по числу: 1 событие, 2 события, 5 событий. */
function pluralizeEvents(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'событий';
  if (last === 1) return 'событие';
  if (last >= 2 && last <= 4) return 'события';
  return 'событий';
}

/** Названия частей данных с заглавной — в строках прогноза (шаг 243). */
const STORAGE_PART_NAMES: Record<StorageFileStore, string> = {
  passagePhotos: 'Кадры проходов',
  intercomSnapshots: 'Снимки звонящих',
  reportOriginals: 'Оригиналы PDF',
};

/**
 * Частота появления: «≈ 1 200 в день», реже раза в день — «≈ 3 в неделю», ещё реже —
 * «реже раза в неделю». Дробные «0,4 в день» читаются хуже недели.
 */
function rateWords(perDay: number): string {
  if (perDay >= 1) return `≈ ${Math.round(perDay).toLocaleString('ru-RU')} в день`;
  const perWeek = Math.round(perDay * 7);
  return perWeek >= 1 ? `≈ ${perWeek} в неделю` : 'реже раза в неделю';
}

/** Срок словами: «12 дней», «2 месяца», «1 год 4 месяца» (месяц — 30 дней, год — 365). */
function forecastDurationWords(days: number): string {
  if (days < 31) return `${days} ${pluralizeDays(days)}`;
  const years = Math.floor(days / 365);
  const months = Math.floor((days - years * 365) / 30);
  const parts: string[] = [];
  if (years > 0) parts.push(`${years} ${pluralizeYears(years)}`);
  if (months > 0) parts.push(`${months} ${pluralizeMonths(months)}`);
  return parts.join(' ');
}

/** «год» по числу: 1 год, 2 года, 5 лет. */
function pluralizeYears(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'лет';
  if (last === 1) return 'год';
  if (last >= 2 && last <= 4) return 'года';
  return 'лет';
}

/** Файлы хранилища по числу — «1 кадр прохода», «3 снимка звонящих», «12 340 оригиналов PDF». */
const STORAGE_FILE_FORMS: Record<StorageFileStore, readonly [string, string, string]> = {
  passagePhotos: ['кадр прохода', 'кадра проходов', 'кадров проходов'],
  intercomSnapshots: ['снимок звонящего', 'снимка звонящих', 'снимков звонящих'],
  reportOriginals: ['оригинал PDF', 'оригинала PDF', 'оригиналов PDF'],
};

function storageFilesWords(store: StorageFileStore, count: number): string {
  const [one, few, many] = STORAGE_FILE_FORMS[store];
  const lastTwo = count % 100;
  const last = count % 10;
  const word = lastTwo >= 11 && lastTwo <= 14 ? many : last === 1 ? one : last >= 2 && last <= 4 ? few : many;
  return `${count.toLocaleString('ru-RU')} ${word}`;
}

/** Дни `ГГГГ-ММ-ДД` диапазоном: «01.05–31.07.2026», в разные годы — обе даты целиком. */
function dayRangeWords(fromDay: string, toDay: string): string {
  const [fromYear, fromMonth, fromDate] = fromDay.split('-');
  const [toYear, toMonth, toDate] = toDay.split('-');
  const to = `${toDate}.${toMonth}.${toYear}`;
  if (fromDay === toDay) return to;
  return fromYear === toYear ? `${fromDate}.${fromMonth}–${to}` : `${fromDate}.${fromMonth}.${fromYear}–${to}`;
}

/** «Снаружи» — не зона, а `NULL` (ADR-0025, п. 1). */
const OUTSIDE = 'Снаружи';

/**
 * Заголовки колонок списка сотрудников — они же пункты меню «Колонки» и
 * выбора поля поиска: одно название колонки во всех трёх местах.
 */
const PERSONA_COLUMN_LABELS = {
  fio: 'ФИО',
  personnelNumber: 'Таб. номер',
  department: 'Подразделение',
  position: 'Должность',
  accessGroup: 'Группа доступа',
  validity: 'Срок доступа',
  phone: 'Телефон',
  createdAt: 'Добавлен',
  cards: 'Карты',
  plates: 'Автономера',
  photo: 'Фото',
} satisfies Record<PersonaColumnId, string>;

/** Пункты выбора поля поиска: части ФИО вместо колонки ФИО, остальное — названия колонок. */
const PERSONA_SEARCH_FIELD_LABELS: Record<PersonaSearchField, string> = {
  lastName: 'Фамилия',
  firstName: 'Имя',
  middleName: 'Отчество',
  personnelNumber: PERSONA_COLUMN_LABELS.personnelNumber,
  department: PERSONA_COLUMN_LABELS.department,
  position: PERSONA_COLUMN_LABELS.position,
  accessGroup: PERSONA_COLUMN_LABELS.accessGroup,
  validity: PERSONA_COLUMN_LABELS.validity,
  phone: PERSONA_COLUMN_LABELS.phone,
  createdAt: PERSONA_COLUMN_LABELS.createdAt,
  cards: PERSONA_COLUMN_LABELS.cards,
  plates: PERSONA_COLUMN_LABELS.plates,
  photo: PERSONA_COLUMN_LABELS.photo,
  any: 'Везде',
};

export const UI_MESSAGES = {
  /** Общее для нескольких экранов. */
  common: {
    appName: 'Рефлекс',
    /** Подпись под названием продукта: в меню и на экранах входа. */
    productTagline: 'Контроль доступа',
    login: 'Логин',
    password: 'Пароль',
    passwordConfirm: 'Повторите пароль',
    passwordHint: '8–128 символов; можно фразу из нескольких слов',
    noConnection: 'Нет связи с сервером',
    /** Подпись главного администратора на экранах активации и настройки. */
    superadminNotice:
      'Эту учётную запись нельзя удалить или отключить, и она всегда имеет полные права. ' +
      'Пароль восстановить невозможно — сохраните его.',
    /** Общие подписи экранов справочников (шаг 45) — эталон для остальных четырёх. */
    save: 'Сохранить',
    cancel: 'Отмена',
    edit: 'Изменить',
    delete: 'Удалить',
    retry: 'Повторить',
    noPermission: 'Недостаточно прав',
    noAccess: 'Недостаточно прав для просмотра раздела',
    /** Кнопка меню действий строки (⋯) — шаг 62. */
    actions: '⋯',
    /** Прочерк на месте пустого значения (шаг 70). */
    emptyValue: '—',
  },

  /** Несуществующий адрес и сбой отрисовки экрана (аудит 2026-10: раньше — английские заглушки). */
  routing: {
    notFoundTitle: 'Страница не найдена',
    notFoundDescription: 'Адрес набран с ошибкой или раздел больше не существует.',
    toHome: 'На главную',
    errorTitle: 'Экран не удалось показать',
    errorDescription:
      'Произошла ошибка в интерфейсе. Обновите страницу; если ошибка повторяется — сообщите администратору, что делали перед ней.',
    reload: 'Обновить страницу',
    /** Новая версия интерфейса на сервере — старая вкладка не может загрузить часть экрана. */
    chunkErrorDescription: 'Интерфейс обновился на сервере. Обновите страницу, чтобы загрузить новую версию.',
  },

  /** Шапка приложения и меню пользователя. */
  header: {
    mySessions: 'Мои сессии',
    changeOwnPassword: 'Сменить пароль',
    logout: 'Выйти',
    loggedOut: 'Вы вышли из системы',
    hardwareChanged: 'Обнаружена замена оборудования',
    /** Кнопка-бургер меню на узком экране (aria-label). */
    toggleNavigation: 'Меню разделов',
    /** Кнопка меню пользователя (aria-label). */
    userMenu: 'Меню пользователя',
    colorScheme: 'Оформление',
    /** Выключатель звука тревог (аудит 2026-10): aria-label и подсказки. */
    alarmSound: 'Звук тревог',
    alarmSoundOn: 'Звук тревог на вкладках «Журнал», «Устройства», «Фотоконтроль» включён — нажмите, чтобы выключить',
    alarmSoundOff: 'Звук тревог на вкладках «Журнал», «Устройства», «Фотоконтроль» выключен — нажмите, чтобы включить',
    colorSchemes: {
      light: 'Светлое',
      dark: 'Тёмное',
      auto: 'Как в системе',
    },
  },

  /** Индикатор состояния потока событий (SSE) в шапке — шаг 41. */
  sse: {
    reconnecting: 'Нет связи с сервером обновлений — переподключение…',
    resynced: 'Соединение восстановлено, данные обновлены',
    /** Администратор изменил права этого оператора (ADR-0036): вкладка обновилась без перезагрузки. */
    permissionsChanged: 'Ваши права изменены — экран обновлён',
  },

  /** Стартовая страница. */
  home: {
    title: 'Обзор',
    serverStatus: 'Состояние системы',
    checking: 'Проверка…',
    serverUnavailable: 'Сервер недоступен',
    subtitle: 'Что происходит на объекте сейчас',
    /** Состояние из `/api/health` (шаг 81). */
    statuses: {
      ok: 'Работает',
      degraded: 'Работает с замечаниями',
      down: 'Не работает',
    } satisfies Record<HealthStatus, string>,
    problems: {
      'database.unavailable': 'База данных не отвечает',
      'disk.critical': 'На диске почти не осталось места — запись вот-вот остановится',
      'disk.low': 'На диске мало места: кадры проходов уже не сохраняются',
      'disk.fillingSoon': 'По прогнозу место на карте памяти кончится меньше чем через месяц — уменьшите сроки хранения или замените карту',
      'disk.fillingFast': 'По прогнозу место на карте памяти кончится меньше чем через неделю — уменьшите сроки хранения или замените карту',
      'pinKey.mismatch': 'Ключ пин-кодов не совпадает с сохранёнными: установка пин-кодов отключена',
      'deviceKey.mismatch': 'Пароли части устройств зашифрованы другим ключом — они не подключатся',
      'photoPreview.unavailable': 'Не установлена утилита превью фото (vips) — фото отдаются оригиналами',
      'clock.untrusted': 'Время сервера не подтверждено — терминалам оно не выставляется',
      'clock.suspect': 'Похоже, часы сервера идут неверно',
      'events.partitionsLow': 'Журнал событий не подготовлен на следующий месяц',
      'license.restricted': 'Лицензия недействительна — ограниченный режим',
      'license.grace': 'Оборудование заменено — нужен новый лицензионный ключ',
      'backup.missing': 'Резервных копий ещё нет — подключите носитель (раздел «Система»)',
      'backup.failed': 'Последнее резервное копирование не удалось',
      'backup.stale': 'Резервной копии больше двух суток',
      'telegram.unreachable': 'Telegram недоступен больше 15 минут — рассылка не уходит',
      'telegram.keyMismatch': 'Токен Telegram-бота зашифрован другим ключом — введите токен заново',
      'mail.unreachable': 'Почтовый сервер недоступен больше 30 минут — письма не уходят',
      'mail.authFailed': 'Почтовый сервер не принимает логин или пароль — письма не уходят',
      'mail.keyMismatch': 'Пароль почты зашифрован другим ключом — введите пароль заново',
      'intercom.sipNotRegistered': 'Терминал на связи, но не зарегистрирован на SIP-станции',
      'events.archiveFailing': 'Автоархив журнала событий не удался — повтор следующей ночью',
    } satisfies Record<HealthProblem, string>,
    lastBackup: 'Последняя резервная копия',
    version: 'Версия',
    uptime: 'Работает без перезапуска',
    freeSpace: 'Свободно на диске',
    /** Место на дашборде — до десятых гигабайта. */
    gigabytes: (bytes: number) => `${(bytes / 1024 ** 3).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} ГБ`,
    database: 'База данных',
    databaseLatency: (ms: number) => `отвечает за ${ms} мс`,
    devicesTitle: 'Устройства',
    devicesOnline: (online: number, total: number) => `На связи ${online} из ${total}`,
    devicesAllOnline: 'Все устройства на связи',
    devicesNone: 'Устройства ещё не добавлены',
    devicesNoneConnected: 'Ни одно устройство не подключено: задайте адрес и пароль на странице устройства',
    devicesAll: 'Все устройства',
    eventsTitle: 'Последние проходы',
    eventsEmpty: 'За последние сутки проходов не было',
    eventsAll: 'Открыть журнал',
    actionsTitle: 'Быстрые действия',
  },

  /** Вход в систему. */
  login: {
    title: 'Вход',
    subtitle: 'Войдите под своей учётной записью, чтобы продолжить',
    submit: 'Войти',
  },

  /** Список сессий пользователя. */
  sessions: {
    title: 'Мои сессии',
    device: 'Устройство / браузер',
    ipAddress: 'IP-адрес',
    loggedInAt: 'Вход',
    lastSeenAt: 'Последняя активность',
    current: 'Эта сессия',
    revoke: 'Завершить',
    /** Заглушка для пустого значения в таблице. */
    empty: '—',
  },

  /** Активация: ввод лицензионного ключа. */
  activation: {
    title: 'Активация системы',
    subtitle:
      'Для начала работы введите лицензионный ключ и создайте учётную запись главного администратора.',
    stepOne: 'Шаг 1',
    hwidTitle: 'Код вашего оборудования',
    hwidHint:
      'Скопируйте этот код и отправьте поставщику. В ответ вы получите лицензионный ключ — ' +
      'он длиннее и начинается с «eyJ».',
    copy: 'Копировать',
    copied: 'Скопировано',
    stepTwo: 'Шаг 2',
    licenseKeyTitle: 'Лицензионный ключ от поставщика',
    licenseKeyHint: 'Длинная строка из письма поставщика. Это не код оборудования выше.',
    superadminDivider: 'Главный администратор',
    submit: 'Активировать',
    success: 'Система активирована',
  },

  /** Первоначальная настройка устройства, активированного на производстве. */
  setup: {
    title: 'Настройка системы',
    subtitle: 'Создайте учётную запись главного администратора — с неё начинается работа с системой.',
    setupCode: 'Код настройки',
    setupCodeHint: 'Указан на наклейке устройства или в паспорте изделия. Он нужен один раз.',
    submit: 'Начать работу',
    success: 'Система настроена',
  },

  /** Замена лицензионного ключа и ограниченный режим (ADR-0027). */
  license: {
    replaceTitle: 'Новый лицензионный ключ',
    replaceHint:
      'Отправьте поставщику код оборудования и вставьте ключ из ответа. Данные и учётные записи сохранятся.',
    replaceSubmit: 'Установить ключ',
    replaced: 'Лицензионный ключ установлен',
    enterKey: 'Ввести новый ключ',
    restrictedTitle: 'Лицензия недействительна — ограниченный режим',
    restrictedMessage:
      'Оборудование не совпадает с лицензией или истёк срок после его замены. Работают вход, журнал, ' +
      'управление дверями и отзыв доступа; остальное станет доступно после ввода нового ключа.',
    relicenseTitle: 'Лицензия не подходит к оборудованию',
    relicenseSubtitle: 'Получите у поставщика новый ключ для этого оборудования — данные сохранятся.',
  },

  /** Управление пользователями системы. */
  users: {
    title: 'Пользователи',
    navLink: 'Пользователи',
    create: 'Создать',
    edit: 'Изменить',
    delete: 'Удалить',
    changePassword: 'Сменить пароль',
    columnLogin: 'Логин',
    columnDisplayName: 'Отображаемое имя',
    columnStatus: 'Статус',
    statusActive: 'Активен',
    statusDisabled: 'Отключён',
    superadminBadge: 'Главный администратор',
    empty: 'Пользователей пока нет',
    /** Заголовок модального окна создания. */
    createTitle: 'Новый пользователь',
    /** Заголовок модального окна изменения. */
    editTitle: 'Изменение пользователя',
    displayName: 'Отображаемое имя',
    isActive: 'Учётная запись активна',
    permissionsTitle: 'Права',
    permissionDisabledHint: 'Нет у вас самого',
    superadminPermissionsHint: 'У главного администратора всегда все права',
    save: 'Сохранить',
    cancel: 'Отмена',
    created: 'Пользователь создан',
    updated: 'Пользователь изменён',
    deleted: 'Пользователь удалён',
    /** Заголовок модального окна смены пароля. */
    changePasswordTitle: 'Смена пароля',
    passwordChanged: 'Пароль изменён',
    passwordMismatch: 'Пароли не совпадают',
    /** Смена своего пароля (меню пользователя): с текущим паролем. */
    changeOwnPasswordTitle: 'Смена своего пароля',
    currentPassword: 'Текущий пароль',
    newPassword: 'Новый пароль',
    ownPasswordChanged: 'Пароль изменён. Остальные ваши сессии закрыты',
    /** Диалог подтверждения удаления пользователя. */
    confirmDeleteTitle: 'Удалить пользователя?',
    confirmDeleteMessage: (login: string) => `Пользователь «${login}» будет удалён без возможности восстановления.`,
    confirmDeleteConfirm: 'Удалить',
  },

  /**
   * Единый журнал событий (ADR-0023): проходы и события терминалов, действия
   * операторов и системы — одна лента.
   */
  journal: {
    title: 'Журнал событий',
    columnTime: 'Время',
    columnEvent: 'Событие',
    columnPersona: 'Сотрудник',
    columnSource: 'Устройство, оператор',
    columnPhoto: 'Кадр',
    empty: 'Событий за выбранный период нет',
    emptyFiltered: 'Под выбранные фильтры событий нет',
    loadError: 'Не удалось загрузить журнал',
    /** Конец бесконечной прокрутки: страниц за период больше нет. */
    endOfList: 'Это все события за выбранный период',
    /** Запись аудита без оператора: связь устройств, запуск сервера (шаг 43). */
    systemActor: 'Система',

    /** Откуда событие (ADR-0023, п. 11) — короткие подписи: переключатель помещается на телефоне. */
    sourceAll: 'Всё',
    sourceAccess: 'Проходы',
    sourceOperator: 'Операторы',
    sourceSystem: 'Система',
    /** Кнопка страницы фильтра над лентой; число — сколько условий задано. */
    filterButton: (count: number) => (count > 0 ? `Фильтр · ${count}` : 'Фильтр'),
    resetFilters: 'Сбросить фильтр',
    /** Плашка условия над лентой: «Сотрудники: Иванов Иван Иванович и ещё 2». */
    filterChip: (label: string, value: string) => `${label}: ${value}`,
    filterChipMore: (value: string, more: number) => (more > 0 ? `${value} и ещё ${more}` : value),
    filterChipQuoted: (text: string) => `«${text}»`,
    filterChipRemove: 'Убрать условие',

    /** Страница фильтра журнала. */
    filterTitle: 'Фильтр журнала',
    filterDescription: 'Журнал покажет только события, подходящие под все заданные условия',
    filterBack: 'К журналу',
    filterApply: 'Применить',
    filterClear: 'Очистить',
    sectionPeriod: 'Период',
    sectionWho: 'Кто',
    sectionWhere: 'Где',
    sectionWhat: 'Что произошло',

    periodLabel: 'Период',
    periodDay: 'Последние сутки',
    periodToday: 'Сегодня',
    periodYesterday: 'Вчера',
    periodWeek: 'Последние 7 дней',
    periodMonth: 'Последние 30 дней',
    periodCustom: 'Свой период',
    /** Подписи своего периода на плашке над лентой. */
    periodRange: (from: string, to: string) => `${from} — ${to}`,
    periodSince: (from: string) => `с ${from}`,
    periodUntil: (to: string) => `по ${to}`,

    /**
     * «+ архивные события» (ADR-0047, п. 18; шаг 239) — галочка общая для журнала и отчётов.
     * `boundary` — «01.03.2023» или «01.03.2023 03:00»: время — только если граница не полночь.
     */
    archiveToggle: '+ архивные события',
    archiveToggleHint: 'Архивные события читаются с карты памяти — это может занять заметно больше времени',
    archiveSkipped: (boundary: string) => `Часть периода — до ${boundary} — в архиве. Эти события не показаны`,
    archiveShow: 'Показать с архивом',
    /** Конец ленты, когда период доходит до архива, а архив не включён. */
    archiveEndOfList: 'Более ранние события — в архиве',
    /** Разделитель в ленте с архивом — там, где начинается архив. */
    archiveDivider: (boundary: string) => `Архив — события до ${boundary}`,
    /** Плашка над лентой: архив включён. */
    archiveChip: 'С архивом',
    filterDates: 'Даты',
    filterDatesPlaceholder: 'Первый и последний день',
    filterDatesHint: 'Один день — нажмите на него дважды',
    filterTimeFrom: 'Время начала',
    filterTimeTo: 'Время окончания',
    search: 'Текст или номер карты',
    searchPlaceholder: 'Описание, номер карты, имя с терминала',
    filterTypes: 'Тип события',
    filterTypesPlaceholder: 'Все типы',
    /** Группа категорий событий терминала в выборе типа. */
    typeGroupAccess: 'Проходы и двери',
    filterPersonas: 'Сотрудники',
    filterPersonasPlaceholder: 'Начните вводить ФИО или табельный номер',
    filterDepartments: 'Подразделения',
    filterDepartmentsHint: 'Вместе с вложенными',
    filterDevices: 'Двери и терминалы',
    filterActors: 'Операторы',
    filterActorsHint: 'Пользователи системы, совершившие действие',
    /** Фильтр по зоне (шаг 135): откуда или куда; у записей аудита зоны нет. */
    filterTerritories: 'Зоны',
    filterTerritoriesHint: 'Только проходы, отказы и кнопка — записи о действиях операторов скрываются',
    filterAny: 'Все',

    /** Важность — не только цветом (DESIGN.md, «Тексты и доступность»). */
    severityWarning: 'Внимание',
    severityAlarm: 'Тревога',
    /** Сотрудник удалён — ФИО остаётся, ссылка ведёт в карточку «удалён». */
    personaDeleted: 'удалён',
    /** Устройство удалено — имя на момент события, ссылки нет. */
    deviceDeleted: 'удалено',
    /** Человек есть на терминале, но не в системе. */
    unknownPerson: 'нет в системе',
    employeeNo: (employeeNo: string) => `№ ${employeeNo} на терминале`,
    card: (cardNo: string) => `Карта ${cardNo}`,
    /** Часы терминала были неправдоподобны — строка записана по времени приёма (шаг 99). */
    deviceReportedAt: (time: string) => `Часы терминала: ${time}`,
    photoTitle: 'Кадр прохода',
    /**
     * Кадра нет, и событие старше срока хранения кадров. Был ли кадр вообще,
     * сервер не знает (у прохода картой его не бывает) — поэтому не «кадр
     * удалён», а «срок истёк».
     */
    photoExpired: 'Срок хранения истёк',
    /**
     * Итог доступа по датчику двери (ADR-0024): строка терминала — «доступ
     * разрешён», прошёл ли человек на самом деле — отметкой рядом.
     */
    passageConfirmed: 'Прошёл — дверь открыли',
    passageAbandoned: 'Не прошёл — дверь не открыли',

    /** Блок последних событий в карточках сотрудника и устройства (шаг 105, ADR-0023). */
    recentPersonaTitle: 'События сотрудника',
    recentDeviceTitle: 'События устройства',
    recentEmpty: 'За последние 30 дней событий нет',
    recentAll: 'Открыть в журнале',
  },

  /** Нотификация о тревоге двери (шаг 105): заголовок — название события из каталога. */
  doorAlarm: {
    details: (deviceName: string, time: string) => `${deviceName} · ${time}`,
    openDevice: 'Открыть устройство',
  },

  /** Фотоконтроль: живые кадры проходов, окно на устройство. */
  photoControl: {
    title: 'Фотоконтроль',
    description: 'Кадры проходов в реальном времени — сверка лица с фото в базе',
    /** Полоса тревоги двери на окне (шаг 198): «Взлом двери · 23:20:53». */
    alarmLabel: (title: string, time: string) => `${title} · ${time}`,
    dismissAlarm: 'Снять тревогу с окна',
    devicesButton: (shown: number) => (shown > 0 ? `Устройства · ${shown}` : 'Устройства'),
    devicesTitle: 'Окна устройств',
    showAll: 'Все',
    hideAll: 'Ни одного',
    dbPhotos: 'Фото из базы',
    dbPhotosHint: 'Рядом с кадром — фото сотрудника для сверки лица',
    windowSettings: 'Настройки окна',
    arrange: 'Разложить по сетке',
    arrangeHint: 'Вернуть все окна в ровную сетку по размеру экрана',
    holdLabel: 'Сколько показывать проход',
    holdHint: 'Потом окно возвращается в ожидание',
    holdOption: (seconds: number) => `${seconds} с`,
    holdCustom: 'Своё',
    holdCustomAmount: 'Сколько показывать',
    holdCustomUnit: 'Единица времени',
    holdUnitSeconds: 'сек',
    holdUnitMinutes: 'мин',
    holdUnitHours: 'ч',
    holdUntilNext: 'До следующего прохода',
    holdUntilNextHint: 'Проход остаётся на экране, пока кто-нибудь не пройдёт снова',
    fullscreen: 'На весь экран',
    exitFullscreen: 'Выйти из полноэкранного режима',
    noDevices: 'Устройств пока нет',
    noDevicesHint: 'Добавьте терминал в разделе «Устройства», и его проходы появятся здесь',
    noWindows: 'Окна не выбраны',
    noWindowsHint: 'Выберите устройства, проходы которых нужно видеть',
    chooseDevices: 'Выбрать устройства',
    devicesLoadError: 'Не удалось загрузить список устройств',

    // Окно устройства.
    move: 'Тяните за заголовок, чтобы переместить окно; с клавиатуры — стрелки, Shift + ←/→ — ширина',
    resize: 'Изменить размер окна',
    maximize: 'Развернуть окно',
    restore: 'Вернуть окно на место',
    close: 'Скрыть окно',
    frame: 'Кадр',
    dbPhoto: 'В базе',
    granted: 'Доступ разрешён',
    denied: 'Отказ',
    noFrame: 'Кадра нет',
    /** Почему у прохода нет кадра — когда это известно по настройке устройства. */
    noFrameOff: 'Кадры на устройстве выключены',
    noFrameUnmanaged: 'Кадры на устройстве не настроены',
    noDbPhoto: 'Нет фото в базе',
    unknownPerson: 'Нет в системе',
    personaDeleted: 'удалён',
    employeeNo: (employeeNo: string) => `№ ${employeeNo} на терминале`,
    card: (cardNo: string) => `Карта ${cardNo}`,
    waiting: 'Ожидание прохода',
    lastPassage: (time: string) => `Последний проход: ${time}`,
    loadError: 'Не удалось загрузить проходы',
  },

  /** Табло «Кто на объекте» и плашка на главной (шаг 146). */
  presence: {
    title: 'Кто на объекте',
    description: 'Обновляется само при каждом проходе',
    evacuation: 'Эвакуационный список',
    /** Подсказка у кнопки эвакуации: фильтры экрана к списку не применяются. */
    evacuationHint: 'Все зоны, все подразделения',
    downloadPdf: 'Выгрузить PDF',
    allZones: 'Все зоны',
    hiddenZone: 'скрыта',
    search: 'Сотрудник',
    searchPlaceholder: 'Поиск по ФИО',
    departments: 'Подразделения',
    departmentsPlaceholder: 'Все подразделения',
    /** Предупреждение о дверях, где выход только по кнопке (ADR-0025). */
    exitButtonOnly: (doors: readonly string[]) =>
      `Выход только по кнопке: ${doors.join(', ')}. Вышедшие через эти двери числятся внутри`,
    columnPersona: 'Сотрудник',
    columnDepartment: 'Подразделение',
    columnZone: 'Зона',
    columnSince: 'Внутри с',
    columnDoor: 'Дверь',
    overDay: 'дольше суток',
    overDayHint: 'На объекте дольше суток — возможно, вышел по кнопке',
    /** «08:57 · 5 ч 12 мин» — время прохода и сколько человек внутри. */
    sinceValue: (time: string, minutes: number) => `${time} · ${insideFor(minutes)}`,
    insideFor,
    updatedAt: (time: string) => `Обновлено ${time}`,
    loadError: 'Не удалось загрузить, кто на объекте',
    empty: 'Сейчас на объекте никого нет',
    emptySearch: 'Никого не найдено',
    emptySearchHint: 'Измените поиск или выберите другую зону',
    noZones: 'Двери не размещены по зонам',
    noZonesHint: 'Положение людей считается по проходам через двери, размещённые в зонах',
    openTerritories: 'Открыть «Территории»',
    // Плашка на главной.
    cardTitle: 'Кто на объекте',
    onSite: (count: number) => `На объекте: ${count.toLocaleString('ru-RU')}`,
    openBoard: 'Открыть табло',
    evacuationShort: 'Эвакуация',
  },

  /**
   * Раздел «Отчёты» (шаг 144): каталог и общий экран отчёта. Названия отчётов,
   * разделов каталога и колонок — в `REPORT_MESSAGES`: их же видят PDF и Telegram.
   */
  reports: {
    title: 'Отчёты',
    description: 'Отчёты строятся по журналу проходов. Выгрузка — PDF с проверкой подлинности',
    /** Карточка отчёта без права — на месте, но неактивна. */
    needPermission: (permission: string) => `Нужно право «${permission}»`,
    back: 'К отчётам',
    downloadPdf: 'Скачать PDF',
    run: 'Сформировать',
    /** Кнопка параметров на узком экране; число — сколько условий задано. */
    paramsButton: (count: number) => (count > 0 ? `Параметры (${count})` : 'Параметры'),
    paramsTitle: 'Параметры отчёта',
    period: 'Период',
    periods: {
      today: 'Сегодня',
      yesterday: 'Вчера',
      thisWeek: 'Эта неделя',
      lastWeek: 'Прошлая неделя',
      thisMonth: 'Этот месяц',
      lastMonth: 'Прошлый месяц',
      custom: 'Период',
    } satisfies Record<ReportPeriodKind, string>,
    dates: 'Даты',
    datesPlaceholder: 'Первый и последний день',
    /** Подсказка под календарём: предел длины периода отчёта. */
    datesHint: (maxDays: number) => `Не больше ${maxDays} ${pluralizeDaysGenitive(maxDays)}. Один день — нажмите на него дважды`,
    datesRequired: 'Выберите первый и последний день',
    datesTooLong: (maxDays: number) => `Период длиннее ${maxDays} ${pluralizeDaysGenitive(maxDays)} — сократите его`,
    departments: 'Подразделения',
    includeNested: 'Включая вложенные',
    personas: 'Сотрудники',
    personasPlaceholder: 'Начните вводить ФИО или табельный номер',
    territories: 'Зоны',
    territoriesHint: 'Проход в зону или из неё',
    devices: 'Двери',
    /** Порог отчёта опозданий (шаг 155). */
    threshold: 'Не показывать меньше, мин',
    any: 'Все',
    /** Время формирования справа от подзаголовка. */
    generatedAt: (time: string) => `Сформирован ${time}`,
    empty: 'Нет данных за выбранный период',
    emptyHint: 'Расширьте период или уберите часть условий',
    /** Длинная таблица показывается по частям. */
    shownRows: (shown: number, total: number) =>
      `Показано ${shown.toLocaleString('ru-RU')} из ${total.toLocaleString('ru-RU')}`,
    showMore: (count: number) => `Показать ещё ${count.toLocaleString('ru-RU')}`,
    /** График отчёта (шаг 156). */
    chart: {
      showTable: 'Показать таблицей',
      hideTable: 'Скрыть таблицу',
      /** Для экранного диктора: «Явка по дням, %: от 71 % до 100 %». */
      ariaLabel: (title: string, min: string, max: string) => `${title}: от ${min} до ${max}`,
      /** Подсказка столбца без своей: «01.10: 92 %». */
      defaultHint: (label: string, value: string) => `${label}: ${value}`,
      columns: { label: 'Подпись', value: 'Значение', hint: 'Подробно' },
    },
    /** Нотификация после выгрузки PDF. */
    documentSaved: (number: string) => `Документ № ${number} сохранён`,
    copyNumber: 'Скопировать номер',
    numberCopied: 'Номер скопирован',
    /** Архив в отчёте (ADR-0047, п. 17; шаг 239): галочка и её подсказка — общие с журналом (`journal.archive*`). */
    archiveShow: 'Показать с архивом',
    /** Строка индикатора, пока строится отчёт с архивом: долгое ожидание не кажется зависанием. */
    archiveLoading: 'Читаем архив…',
    /** «Мои отчёты» (шаг 147): сохранённые наборы параметров. */
    presets: {
      title: 'Мои отчёты',
      save: 'Сохранить',
      saveChanges: 'Сохранить изменения',
      saveAsNew: 'Сохранить как новый',
      /** Подсказка у точки на кнопке: параметры в адресе отличаются от набора. */
      unsaved: 'Есть несохранённые изменения',
      saveTitle: 'Сохранить отчёт',
      saveAsNewTitle: 'Сохранить как новый отчёт',
      saveHint: 'Отчёт с этими параметрами появится в разделе «Мои отчёты» — открыть его можно одним нажатием',
      renameTitle: 'Переименовать отчёт',
      name: 'Название',
      namePlaceholder: 'Например: Склад — вчера',
      rename: 'Переименовать',
      delete: 'Удалить',
      menu: (name: string) => `Действия с отчётом «${name}»`,
      deleteTitle: 'Удалить сохранённый отчёт?',
      deleteMessage: (name: string) => `Отчёт «${name}» исчезнет из раздела «Мои отчёты». Журнал и документы не изменятся`,
      saved: (name: string) => `Отчёт «${name}» сохранён`,
      updated: 'Изменения сохранены',
      renamed: 'Отчёт переименован',
      deleted: 'Сохранённый отчёт удалён',
      /** Строка-карточка: область целиком, без отбора. */
      scopeAll: 'Без отбора',
      /** Первые имена области и «+ N» остальных: «Склад, Охрана + 2». */
      scopeSummary: (names: readonly string[], shown = 2) =>
        names.length > shown ? `${names.slice(0, shown).join(', ')} + ${names.length - shown}` : names.join(', '),
      periodRange: (from: string, to: string) => (from === to ? from : `${from} – ${to}`),
      /** Отчёт набора недоступен оператору — строка на месте, но неактивна. */
      noAccess: 'Нет права на этот отчёт',
      /** Метка на карточке набора с «+ архивные события». */
      withArchive: 'с архивом',
    },
  },

  /** Страница проверки документа (шаг 144, ADR-0030) — открывается без входа. */
  verify: {
    title: 'Проверка документа',
    subtitle: 'Сверка выгруженного отчёта с записью в системе',
    number: 'Номер документа',
    numberPlaceholder: 'XXXX-XXXX-XXXX',
    numberHint: '12 знаков с бланка (под таблицей на каждой странице) или ссылка из QR-кода',
    numberInvalid: 'Номер — 12 букв и цифр, например ABCD-EFGH-JKMN',
    find: 'Найти',
    notFound: 'Документ с таким номером не выдавался',
    // Плашка над сведениями (ADR-0041, п. 7): по номеру подлинность текста не доказать.
    compareTitle: 'Сверьте документ с оригиналом',
    compareText:
      'Номер настоящий, но текст на бумаге или в файле могли изменить. Скачайте оригинал из системы и сравните его с документом.',
    originalDownload: 'Скачать оригинал (PDF)',
    originalKeptUntil: (date: string) => `Оригинал хранится до ${date}`,
    originalExpired: 'Оригинал удалён по сроку хранения',
    originalMissing: 'Оригинал этого документа не сохранился',
    fileOnlyText: 'Сверить текст можно только по файлу: загрузите PDF ниже.',
    numberOnlyTitle: 'Номер зарегистрирован в системе',
    numberOnlyText: (hasOriginal: boolean) =>
      hasOriginal
        ? 'Это не доказывает, что текст документа не меняли. Отсканируйте QR-код с первой страницы — откроется оригинал для сверки — или загрузите файл ниже.'
        : 'Это не доказывает, что текст документа не меняли. Сверить текст можно только по файлу: загрузите PDF ниже.',
    report: 'Отчёт',
    period: 'Период',
    generated: 'Сформирован',
    generatedValue: (time: string, name: string) => `${time}, ${name}`,
    pages: 'Страниц',
    rows: 'Строк в отчёте',
    sha256: 'Хэш файла (SHA-256)',
    record: 'Запись в системе',
    recordValid: 'не изменялась',
    recordInvalid: 'подпись не сходится',
    otherNumber: 'Проверить другой номер',
    fileTitle: 'Проверить файл',
    fileHint: 'Перетащите PDF сюда или выберите его — файл сверится с выданными документами',
    fileChoose: 'Выбрать файл',
    fileTooLarge: (maxMegabytes: number) => `Файл больше ${maxMegabytes} МБ — это не документ системы`,
    fileChecking: (name: string) => `Проверка: ${name}`,
    fileMatch: (number: string) => `Файл совпадает с документом № ${number}`,
    openDocument: 'Открыть сведения о документе',
    fileMismatch: 'Файл изменён или выдан не этой системой',
    login: 'Войти в систему',
  },

  /** Меню разделов (шаг 45) — заголовки групп и подписи пунктов. */
  nav: {
    /** Первый пункт меню — на телефоне иначе на главную ведёт только логотип. */
    home: 'Главная',
    directories: 'Справочники',
    access: 'Доступ',
    administration: 'Администрирование',
    system: 'Система',
    devices: 'Устройства',
    territories: 'Территории',
    positions: 'Должности',
    departments: 'Подразделения',
    schedules: 'Расписания',
    accessGroups: 'Группы доступа',
    journal: 'Журнал',
    reports: 'Отчёты',
    photoControl: 'Фотоконтроль',
    presence: 'Кто на объекте',
    /** Пункт «Справочников» (шаг 151; своя группа меню убрана в ревизии 2026-10). */
    workTimeItem: 'Рабочее время',
    remote: 'Виртуальный пульт',
    users: 'Пользователи',
    personas: 'Сотрудники',
    notifications: 'Рассылки',
    intercomNumbers: 'Номера домофона',
  },

  /** Раздел «Система» (аудит 2026-10): состояние, лицензия, часы сервера. */
  system: {
    title: 'Система',
    subtitle: 'Состояние сервера, лицензия и время',
    /** {changes} аудита `storage.settingsChanged` (шаг 232): «кадры проходов: 90 дней → 30 дней, …». */
    storageChangesSummary: (changes: readonly StorageSettingsChange[]): string =>
      changes
        .map(
          (change) =>
            `${STORAGE_FIELD_LABELS[change.field]}: ${storageValueLabel(change.field, change.from)} → ${storageValueLabel(change.field, change.to)}`,
        )
        .join(', '),
    /**
     * {removed} аудита `storage.settingsChanged` (шаг 233): итог предпросмотра на момент
     * сохранения — «. По новому сроку удаляются: кадры проходов — 12 340 файлов (380 МБ)».
     * Удалять нечего — пустая строка.
     */
    storageRemovedSummary: (removed: readonly StorageRemoved[]): string =>
      removed.length === 0
        ? ''
        : `. По новому сроку удаляются: ${removed
            .map(
              (item) =>
                `${STORAGE_FIELD_LABELS[STORAGE_FILE_STORE_FIELDS[item.store]]} — ${item.files.toLocaleString('ru-RU')} ${pluralizeFiles(item.files)} (${formatBytes(item.bytes)})`,
            )
            .join(', ')}`,
    /** Месяц журнала `ГГГГ-ММ` словами — «март 2023» (архив журнала, шаг 235). Не склоняется. */
    archiveMonthName: (month: string): string => {
      const [year, monthNumber] = month.split('-').map(Number) as [number, number];
      return `${MONTH_NAMES[monthNumber - 1] ?? month} ${year}`;
    },
    licenseTitle: 'Лицензия',
    licenseId: 'Ключ',
    activatedAt: 'Установлен',
    licenseActive: 'Действует',
    licenseGrace: (days: number) => `Оборудование заменено: ещё ${days} ${pluralizeDays(days)}`,
    licenseRestricted: 'Ограниченный режим',
    notActivated: 'Система не активирована',
    clockTitle: 'Время сервера',
    serverTime: 'Сейчас на сервере',
    timeZone: 'Часовой пояс',
    timeZoneValue: (zone: string, offsetMinutes: number) => {
      const sign = offsetMinutes < 0 ? '−' : '+';
      const hours = Math.floor(Math.abs(offsetMinutes) / 60);
      const minutes = Math.abs(offsetMinutes) % 60;
      return `${zone} (UTC${sign}${hours}${minutes > 0 ? `:${String(minutes).padStart(2, '0')}` : ''})`;
    },
    timeZoneHint: 'От пояса сервера зависит «сегодня» в сроках доступа. Меняется при установке (provision.sh).',
    backupTitle: 'Резервные копии',
    backupNotConfigured:
      'Резервное копирование на этой машине не ведётся. На устройстве оно включается при установке: копия каждую ночь на внешний носитель (docs/production.md).',
    backupNever: 'Копий ещё не было: подключите USB-носитель или сетевой диск и укажите его в /etc/reflex/backup.conf.',
    backupLastSuccess: 'Последняя копия',
    backupLastAttempt: 'Последняя попытка',
    backupFile: 'Копия',
    backupSize: 'Размер',
    backupOk: 'В порядке',
    backupFailed: 'Ошибка',
    backupStale: 'Устарела',
    backupError: 'Причина',
    backupMegabytes: (bytes: number) => `${(bytes / 1024 ** 2).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} МБ`,
    tabOverview: 'Обзор',
    tabMonitoring: 'Мониторинг',
    tabStorage: 'Хранение',
    /** Вкладка «Хранение» (шаг 238, ADR-0047, п. 20): карта памяти, журнал и архив, сроки файлов. */
    storage: {
      diskTitle: 'Карта памяти',
      diskUnavailable: 'ОС не сообщила объём карты памяти — показаны только данные системы',
      diskUsed: (used: number, total: number) => `Занято ${formatBytes(used)} из ${formatBytes(total)}`,
      /** Части полосы «Карта памяти» и легенды. */
      parts: {
        events: 'Оперативный журнал',
        archive: 'Архив журнала',
        passagePhotos: 'Кадры проходов',
        intercomSnapshots: 'Снимки звонящих',
        reportOriginals: 'Оригиналы PDF',
        other: 'Остальное',
        free: 'Свободно',
      },
      bytes: (bytes: number) => formatBytes(bytes),
      /** Подсказка части полосы: «Кадры проходов: 2,3 ГБ». */
      partSize: (label: string, bytes: number) => `${label}: ${formatBytes(bytes)}`,
      /** Значение в легенде: «2,3 ГБ · 18 %»; доля неизвестна (`null`) — только размер. */
      legendValue: (bytes: number, fraction: number | null) =>
        fraction === null
          ? formatBytes(bytes)
          : `${formatBytes(bytes)} · ${(fraction * 100).toLocaleString('ru-RU', { maximumFractionDigits: fraction < 0.1 ? 1 : 0 })} %`,
      /** Так работает `lowSpace` хранилища кадров (ADR-0017, п. 7). */
      lowSpace: 'Места мало: новые кадры проходов не сохраняются',
      journalTitle: 'Журнал событий',
      journalLive: 'Оперативный журнал',
      journalArchive: 'Архив',
      journalEmpty: 'Событий пока нет',
      archiveEmpty: 'Архив пуст',
      /** «с марта 2023». */
      sinceMonth: (month: string) => `с ${monthWords(month, MONTH_NAMES_GENITIVE)}`,
      /** «январь 2021 – февраль 2023». */
      monthRange: (from: string, to: string) => monthRangeWords(from, to),
      /** «≈ 4,1 млн событий». */
      estimatedEvents: (rows: number) => estimatedEventsWords(rows),
      /** «≈ 3,6 млн» — второй раз слово «событий» не повторяется. */
      estimatedShort: (rows: number) => `≈ ${formatEstimate(rows)}`,
      estimateHint: 'Число — оценка базы данных, точный подсчёт занял бы минуты',
      autoArchive: 'Автоматически переносить в архив',
      autoArchiveAfter: 'Старше, месяцев',
      /** Граница автоархива `ГГГГ-ММ` — первый месяц, который остаётся: «события до ноября 2023». */
      autoArchiveNow: (before: string) => `Сейчас это события до ${monthWords(before, MONTH_NAMES_GENITIVE)}`,
      autoArchiveOff: 'Выключено: события остаются в оперативном журнале, пока их не перенесут вручную',
      archiveAction: 'Перенести в архив…',
      restoreAction: 'Вернуть из архива…',
      archiveTitle: 'Перенос в архив',
      restoreTitle: 'Возврат из архива',
      archiveUpTo: 'Перенести всё до:',
      restoreFrom: 'Вернуть с:',
      monthPlaceholder: 'Выберите месяц',
      archiveNothing: 'Переносить нечего: текущий и прошлый месяц не переносятся, а старше них в журнале ничего нет',
      restoreNothing: 'В архиве нет месяцев, которые можно вернуть',
      /** «Будут перенесены 26 месяцев: январь 2021 – февраль 2023, ≈ 3,6 млн событий.» */
      archiveMonthsSummary: (count: number, from: string, to: string, rows: number) =>
        `${count === 1 ? 'Будет перенесён' : 'Будут перенесены'} ${count} ${pluralizeMonths(count)}: ${monthRangeWords(from, to)}, ${estimatedEventsWords(rows)}.`,
      archiveConsequence:
        'Без галочки «+ архивные события» они не будут видны в отчётах и журнале. Вернуть можно в любой момент.',
      restoreMonthsSummary: (count: number, from: string, to: string, rows: number) =>
        `${count === 1 ? 'Будет возвращён' : 'Будут возвращены'} ${count} ${pluralizeMonths(count)}: ${monthRangeWords(from, to)}, ${estimatedEventsWords(rows)}.`,
      restoreConsequence: 'Они снова будут видны в отчётах и журнале без галочки «+ архивные события».',
      restoreAutoLimit: 'Чтобы вернуть более старые, увеличьте срок автоархива или выключите его',
      archiveSubmit: 'Перенести',
      restoreSubmit: 'Вернуть',
      /** «Перенос в архив: март 2023 (3 из 26)». */
      jobProgress: (kind: 'archive' | 'restore', month: string, index: number, total: number) =>
        `${kind === 'archive' ? 'Перенос в архив' : 'Возврат из архива'}: ${monthWords(month, MONTH_NAMES)} (${index} из ${total})`,
      jobStarting: (kind: 'archive' | 'restore') => (kind === 'archive' ? 'Перенос в архив…' : 'Возврат из архива…'),
      jobFailedTitle: (kind: 'archive' | 'restore') =>
        kind === 'archive' ? 'Перенос в архив остановлен' : 'Возврат из архива остановлен',
      jobFailedDone: (done: number, total: number) =>
        `Готово ${done} из ${total} ${pluralizeMonths(total)} — они остались на новом месте.`,
      jobDone: (kind: 'archive' | 'restore', count: number) =>
        `${kind === 'archive' ? 'Перенос в архив' : 'Возврат из архива'} завершён: ${count} ${pluralizeMonths(count)}`,
      filesTitle: 'Снимки и документы',
      columnStore: 'Что хранится',
      columnRetention: 'Срок, дней',
      columnUsed: 'Занято',
      columnFiles: 'Файлов',
      columnOldest: 'Самый старый',
      filesHints: {
        passagePhotos: 'Удаляются целыми днями раз в час',
        intercomSnapshots: null,
        reportOriginals: 'Нужны, чтобы по QR-коду скачать исходный PDF; проверка подлинности работает и без них',
      } satisfies Record<StorageFileStore, string | null>,
      keepOriginals: 'Хранить',
      fileCount: (count: number) => count.toLocaleString('ru-RU'),
      /** Самый старый день `ГГГГ-ММ-ДД` — «с 12.08.2026». */
      oldestSince: (day: string) => `с ${dayRangeWords(day, day)}`,
      dismissJobError: 'Скрыть',
      reset: 'Отменить изменения',
      saved: 'Сроки хранения сохранены',
      confirmTitle: 'Сохранить новые сроки?',
      /** «Будет удалено 12 340 кадров проходов (380 МБ) за 01.05–31.07.2026». */
      removeFilesSummary: (store: StorageFileStore, files: number, bytes: number, fromDay: string, toDay: string) =>
        `Будет удалено ${storageFilesWords(store, files)} (${formatBytes(bytes)}) за ${dayRangeWords(fromDay, toDay)}`,
      /** Что унесёт автоархив с новым сроком: «Будут перенесены в архив 3 месяца: …, ≈ 12 тыс. событий». */
      autoArchiveSummary: (count: number, from: string, to: string, rows: number) =>
        `${count === 1 ? 'Будет перенесён' : 'Будут перенесены'} в архив ${count} ${pluralizeMonths(count)}: ${monthRangeWords(from, to)}, ${estimatedEventsWords(rows)}`,
      removeWarning: 'Удалённые файлы не восстановить',
      removeAndSave: 'Удалить и сохранить',
      /** Блок «Прогноз» карточки «Карта памяти» (шаг 243, ADR-0048, п. 12). */
      /** «Прогноз по последним 14 дням» — дательный падеж: «дню» только у 1, 21, 31… */
      forecastTitle: (windowDays: number) =>
        `Прогноз по последним ${windowDays} ${windowDays % 10 === 1 && windowDays % 100 !== 11 ? 'дню' : 'дням'}`,
      forecastTitleDraft: 'Прогноз с новыми сроками',
      /** «Места хватит примерно на 1 год 4 месяца». */
      forecastEnough: (days: number) => `Места хватит примерно на ${forecastDurationWords(days)}`,
      forecastLong: 'Места хватит больше чем на 10 лет',
      forecastFull: 'Место уже кончилось: кадры проходов не сохраняются',
      forecastWait: (days: number) => `Прогноз появится через ${days} ${pluralizeDays(days)}: пока мало данных`,
      /** «Кадры проходов: ≈ 1 200 в день по ≈ 180 КБ — при сроке 90 дней займут до 19 ГБ». */
      forecastFilesLine: (store: StorageFileStore, filesPerDay: number, bytesPerDay: number, retentionDays: number, ceiling: number) =>
        `${STORAGE_PART_NAMES[store]}: ${rateWords(filesPerDay)} по ≈ ${formatBytes(filesPerDay > 0 ? bytesPerDay / filesPerDay : 0)} — ${
          retentionDays === 0
            ? 'не хранятся'
            : `при сроке ${retentionDays} ${pluralizeDays(retentionDays)} займут до ${formatBytes(ceiling)}`
        }`,
      /** «Журнал событий: ≈ 2 400 в день, ≈ 1,2 ГБ в год — хранится бессрочно». */
      forecastEventsLine: (rowsPerDay: number, bytesPerDay: number) =>
        `Журнал событий: ${rateWords(rowsPerDay)}, ≈ ${formatBytes(bytesPerDay * 365)} в год — хранится бессрочно`,
      columnPerDay: 'В день',
      /** Обход папок с файлами не удался (шаг 244): сроки и журнал при этом работают. */
      filesFailed: 'Не удалось посчитать место, занятое файлами',
      forecastUnavailable: 'Прогноз недоступен: не удалось посчитать файлы',
      /** Ячейка «В день»: «≈ 1 200 · 340 МБ». */
      perDayCell: (filesPerDay: number, bytesPerDay: number) =>
        `≈ ${filesPerDay < 10 ? filesPerDay.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) : Math.round(filesPerDay).toLocaleString('ru-RU')} · ${formatBytes(bytesPerDay)}`,
      /** Под полем срока: сколько займёт хранилище при введённом сроке. */
      ceilingHint: (bytes: number) => `до ≈ ${formatBytes(bytes)}`,
    },
    /** Ключ подписи отчётов (шаг 143–144): им проверяют подпись документа и без сервера. */
    signingTitle: 'Документы отчётов',
    signingKey: 'Ключ подписи отчётов',
    signingKeyHint: 'Публичный ключ Ed25519: по нему подпись выгруженного документа проверяется и без доступа к системе',
    copy: 'Скопировать',
    copied: 'Скопировано',
    /** Вкладка «Мониторинг» (ADR-0028): показания сервера в реальном времени. */
    monitoring: {
      hint: 'Обновляется каждые 2 секунды, пока вкладка открыта',
      connecting: 'Подключение…',
      streamLost: 'Поток показаний прервался',
      cpu: 'Процессор',
      cores: (count: number) => `${count} ${pluralizeCores(count)}`,
      loadAverage: 'Средняя нагрузка, 1 / 5 / 15 мин',
      temperature: 'Температура',
      celsius: (value: number) => `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} °C`,
      memory: 'Оперативная память',
      swap: 'Подкачка',
      disk: 'Диск с данными',
      diskFree: (bytes: number) => `Свободно ${formatBytes(bytes)}`,
      network: 'Сеть',
      networkUnavailable: 'Сведения о сети на этой ОС недоступны',
      networkNone: 'Нет подключённых сетевых интерфейсов',
      receive: 'Приём',
      transmit: 'Передача',
      linkSpeed: (bitsPerSecond: number) => `Канал ${formatBitsPerSecond(bitsPerSecond)}`,
      linkUnknown: 'Скорость канала неизвестна',
      server: 'Сервер приложения',
      processMemory: 'Память процесса',
      processUptime: 'Работает без перезапуска',
      systemUptime: 'ОС работает',
      percent: (value: number) => `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} %`,
      usedOf: (used: number, total: number) => `${formatBytes(used)} из ${formatBytes(total)}`,
      bytes: (bytes: number) => formatBytes(bytes),
      bitsPerSecond: (bitsPerSecond: number) => formatBitsPerSecond(bitsPerSecond),
      unknown: '—',
    },
  },

  /** Справочник устройств (шаг 45) — эталон для остальных справочников. */
  devices: {
    title: 'Устройства',
    vendors: DEVICE_VENDOR_NAMES,
    /** «iFlow F-KD-3323PMC» — производитель и модель из справочника. */
    catalogModelLabel: (entry: Pick<DeviceCatalogModel, 'vendor' | 'name'>) =>
      `${DEVICE_VENDOR_NAMES[entry.vendor]} ${entry.name}`,
    /** Модель из справочника на экранах (шаг 231, ADR-0046). */
    catalog: {
      modelLabel: 'Модель устройства',
      modelPlaceholder: 'Выберите модель',
      modelRequired: 'Выберите модель устройства',
      modelHint: 'Добавляются только модели, проверенные с системой',
      columnModel: 'Модель',
      identityModel: 'Производитель и модель',
      /** Ключа нет в справочнике этого выпуска (система откатилась). */
      unknownModel: 'Неизвестная модель',
      modelCheckNote: (expected: string, actual: string) =>
        `Устройство заведено как ${expected}, а сообщает о себе ${actual}. Синхронизация идёт, но модель ${actual} ` +
        'с системой не проверена — замените устройство в системе',
    },
    /** Мастер добавления (шаги 225–226, ADR-0044, п. 10): найти → подключить → дверь → принять. */
    add: {
      title: 'Добавить устройство',
      steps: { find: 'Найти', connect: 'Подключить', door: 'Дверь', adopt: 'Принять' },
      back: 'Назад',
      next: 'Далее',
      connect: 'Подключить',
      // Шаг «Найти»: поиск в подсети сервера (шаг 222).
      searching: 'Ищем терминалы в сети…',
      searchAgain: 'Искать снова',
      enterManually: 'Ввести адрес вручную',
      enterManuallyShort: 'Ввести вручную',
      listHint:
        'Показаны терминалы в подсети сервера. Терминал не в списке — проверьте, что на его экране задан адрес из этой подсети, или введите адрес вручную',
      columnModel: 'Модель',
      columnAddress: 'Адрес',
      columnState: 'Состояние',
      modelUndetected: 'Модель не определена',
      selectRow: (label: string) => `Выбрать: ${label}`,
      states: {
        available: 'Новый',
        notActivated: 'Не активирован',
        notSupported: 'Не поддерживается',
        manualOnly: 'Только вручную',
        inSystem: (name: string) => `Уже в системе: ${name}`,
        retired: (name: string) => `Был в системе: ${name}`,
        notAllowed: 'Вне разрешённых сетей',
        otherSubnet: 'Другая подсеть',
      },
      hints: {
        notActivated: 'Задайте пароль и адрес на экране терминала, затем «Искать снова»',
        notSupported: (model: string) =>
          `${model}: эта модель не проверена с системой. Добавляются только модели из справочника`,
        modelUndetected: 'Терминал не сообщил модель — введите его адрес вручную и выберите модель',
        inSystem: (name: string) => `«${name}» — открыть страницу устройства`,
        retired: (date: string) => `удалён ${date}; проходы можно будет загрузить`,
        notAllowed:
          'Адрес не входит в разрешённые сети устройств (DEVICE_ALLOWED_NETWORKS) — это настройка сервера, обратитесь к администратору',
        otherSubnet: 'Сервер может не достучаться — проверка связи покажет',
      },
      emptyTitle: 'Терминалы в сети не найдены',
      emptyDescription:
        'Проверьте, что терминал включён и подключён к сети, а на его экране задан пароль и адрес из подсети сервера. Знаете адрес — введите его вручную.',
      // Шаг «Подключить».
      target: (model: string, host: string) => `${model} · ${host}`,
      passwordLockHint: 'После 3–5 неверных попыток терминал заблокирует сервер примерно на 30 минут',
      /** Название-заготовка: на шаге «Дверь» (226) оператор задаёт своё. */
      draftName: (catalogName: string, host: string, attempt = 1) =>
        attempt > 1 ? `${catalogName} ${host} (${attempt})` : `${catalogName} ${host}`,
      personsCounting: 'Считаем людей на терминале…',
      personsNow: (count: number) => `На терминале сейчас: ${count} ${pluralForm(count, 'человек', 'человека', 'человек')}`,
      leftUnadopted: (name: string) => `Устройство «${name}» добавлено, но не принято — закончите на его странице`,
      // Шаг «Дверь» (226).
      noZones: 'Зон пока нет — дверь можно разместить позже',
      noZoneHint: 'Без зоны дверь никого не пускает: доступ выдаётся по зонам',
      confirmNoZoneTitle: 'Дверь без зоны',
      confirmNoZoneMessage: 'Дверь без зоны никого не пустит. Продолжить?',
      confirmNoZoneContinue: 'Продолжить',
    },
    create: 'Добавить устройство',
    editTitle: 'Изменение устройства',
    confirmDeleteTitle: 'Удаление устройства',
    columnName: 'Название',
    columnAccessGroupCount: 'В группах доступа',
    columnUpdatedAt: 'Изменено',
    empty: 'Устройств пока нет',
    name: 'Название',
    updated: 'Устройство изменено',
    deleted: 'Устройство удалено',
    confirmDeleteMessage: (name: string) => `Устройство «${name}» будет удалено`,
    // Устройство в группах доступа: удаление уберёт его и из них.
    confirmDeleteInGroupsMessage: (name: string, groups: number) =>
      `Устройство «${name}» входит в группы доступа (${groups}). Оно будет убрано из них и удалено.`,
    inUseQuestion: 'Убрать устройство из этих групп и удалить?',
    deleteFromAccessGroups: 'Убрать из групп и удалить',

    // Копия устройства: второй терминал, настроенный как первый.
    copy: 'Копировать',
    copyDevice: 'Копировать устройство',
    copyTitle: (name: string) => `Копия устройства «${name}»`,
    copyIntro:
      'Новое устройство получит настройки образца: фиксацию и тип прохода, кадры проходов, параметры двери и терминала. На терминал они и сотрудники попадут после того, как вы примете его на странице устройства.',
    copyPasswordHint: (name: string) => `Оставьте пустым — будет тот же пароль, что у «${name}»`,
    /** «Та же зона» (шаг 137): размещение образца и его места среди выбранных дверей групп. */
    copyAccessGroups: 'В ту же зону и группы доступа',
    copied: 'Копия устройства создана',

    // Размещение в карточке и списке (шаг 133); подписи полей — из `territories`.
    columnZone: 'Зона',
    zoneHiddenHint: 'Зона скрыта',
    placementTitle: 'Размещение',
    zoneHiddenBadge: 'скрыта',
    notPlaced: 'Дверь не размещена: никого не пускает и направление не записывается',

    // Подключение и проверка связи (шаг 92): проверка — сразу после сохранения формы.
    columnConnection: 'Подключение',
    host: 'IP-адрес',
    hostPlaceholder: '192.168.1.64',
    hostByTerminalHint: 'Адрес меняется на самом терминале — кнопкой «Сменить IP-адрес».',
    hostManualHint: 'Адрес, по которому система подключается к терминалу. Если терминал сменил его сам — укажите новый.',
    httpTitle: 'Подключено по HTTP',
    schemeHttpHint: 'Пароль, пин-коды и фото идут по сети открыто. Переведите устройство на HTTPS — после сохранения подтвердите сертификат терминала.',
    switchToHttps: 'Перейти на HTTPS',
    login: 'Логин',
    password: 'Пароль',
    changePassword: 'Сменить пароль',
    passwordAccepted: 'Пароль задан, терминал его принимает.',
    keepPassword: 'Не менять пароль',
    passwordRefusedHint: 'Терминал не принимает сохранённый пароль — введите верный.',
    probeRunning: 'Связываемся с устройством…',
    probeConnected: 'Связь есть',
    probeRetry: 'Проверить ещё раз',
    certificateTitle: 'Подтвердите сертификат терминала',
    confirmCertificate: 'Подтвердить сертификат',
    certificateNew:
      'Терминал отвечает по HTTPS с сертификатом, который система ещё не видела. Пароль ему пока не отправлялся. Подтвердите, если это ваш терминал: сертификат будет закреплён, и подмена терминала станет заметна.',
    certificateChanged:
      'Сертификат терминала отличается от закреплённого. Пароль ему не отправлялся. Так бывает после сброса терминала к заводским настройкам — или если по этому адресу отвечает другое устройство.',
    certificateFingerprint: 'Отпечаток SHA-256',
    certificatePinnedFingerprint: 'Закреплённый отпечаток',
    certificateTrust: 'Доверять и проверить',
    certificatePinned: 'Сертификат закреплён',
    certificateNone: 'HTTP, без сертификата',
    identityTitle: 'Терминал',
    model: 'Модель',
    serialNumber: 'Серийный номер',
    macAddress: 'MAC-адрес',
    firmwareVersion: 'Прошивка',
    capabilitiesTitle: 'Возможности',
    maxPersons: 'Сотрудников',
    maxCards: 'Карт',
    maxFaces: 'Лиц',
    capacityUnknown: 'не сообщает',
    capabilityCards: 'Карты',
    capabilityFaces: 'Лица',
    capabilityEvents: 'Журнал событий',
    capabilityCaptureFace: 'Снятие фото',
    capabilityCaptureCard: 'Считывание карты',
    capabilityDoorControl: 'Управление дверью',
    capabilityState: (capability: string, supported: boolean) => `${capability}: ${supported ? 'есть' : 'нет'}`,

    // Статус и страница устройства (шаг 96).
    columnStatus: 'Связь',
    states: {
      unconfigured: 'Не настроено',
      connecting: 'Подключается',
      online: 'На связи',
      offline: 'Нет связи',
      authFailed: 'Пароль отвергнут',
      identityMismatch: 'Другой терминал',
      unsupported: 'Не подходит',
      disabled: 'Выключено',
    },
    backToList: 'К устройствам',
    notFound: 'Устройство не найдено — возможно, его удалили',
    statusTitle: 'Связь',
    diagnosticsTitle: 'Диагностика',
    statusSince: 'В этом состоянии с',
    nextAttempt: 'Следующая попытка',
    lastSeen: 'Последний ответ терминала',
    notTracked: 'нет данных с запуска сервера',
    countsTitle: 'Записано на терминале',
    countPersons: 'Людей',
    countCards: 'Карт',
    countFaces: 'Лиц',
    countsChanged:
      'Пока связи не было, на терминале изменилось число записей — возможно, его меняли не через систему',
    address: 'Адрес',
    certificate: 'Сертификат',
    enable: 'Включить',
    disable: 'Выключить',
    enabledNotice: 'Устройство включено',
    disabledNotice: 'Устройство выключено',
    disabledHint:
      'Устройство выключено: система не держит с ним связь. Терминал продолжает пускать всех, кто на нём записан.',
    confirmDisableTitle: 'Выключение устройства',
    // persons — по счётчику терминала при последнем подключении; null — неизвестно.
    confirmDisableMessage: (name: string, persons: number | null) =>
      `Система перестанет держать связь с устройством «${name}». На самом терминале ничего не отменяется: он продолжит пускать всех, кто на нём записан${
        persons === null ? '' : ` (записано людей: ${persons})`
      }.`,
    replacementTitle: 'По адресу устройства отвечает другой терминал',
    replacementText:
      'Устройство в карантине: система не отправляет на него ни сотрудников, ни пин-коды, ни фото. Если терминал заменили вы — подтвердите замену. Если нет — выясните, что за устройство стоит по этому адресу.',
    confirmReplacement: 'Подтвердить замену',
    confirmReplacementTitle: 'Подтверждение замены терминала',
    confirmReplacementMessage: (name: string) =>
      `Терминал устройства «${name}» будет подключён как новый: сертификат прежнего терминала перестанет считаться доверенным, связь нужно будет проверить заново. Затем устройство нужно принять — терминал будет очищен, и система запишет на него сотрудников заново.`,
    replacementConfirmed: 'Замена подтверждена',

    // Принятие устройства (шаг 116).
    adoptionTitle: 'Устройство не принято',
    adoptionText:
      'Система держит связь с терминалом, но не записывает на него сотрудников и не читает проходы, пока устройство не принято. После проверки выберите, оставить сотрудников системы или очистить терминал.',
    adoptionNeedsOnline: 'Проверить и принять терминал можно, когда устройство на связи.',
    inspectTerminal: 'Проверить терминал',
    adopt: 'Принять устройство',
    /**
     * Сводка и выбор при принятии (шаг 226): мастер и панель на странице устройства.
     * Числа людей — со склонением; оценка лиц — 1 с на человека (`formatDurationApprox`).
     */
    adoption: {
      own: 'Сотрудники системы, которых пускает эта дверь — останутся',
      ownElsewhere: 'Сотрудники системы, которых эта дверь не пускает — удалятся',
      strangers: 'Чужие — удалятся',
      empty: 'Терминал пуст',
      keepOwn: 'Оставить сотрудников системы',
      clear: 'Очистить терминал',
      choiceLabel: 'Что сделать с людьми на терминале',
      keepOwnHint: (own: number) => {
        const people = `${own} ${pluralForm(own, 'человек', 'человека', 'человек')}`;
        const stay = pluralForm(own, 'остаётся', 'остаются', 'остаются');
        const pass = own === 1 ? 'он не сможет пройти' : 'они не смогут пройти';
        return `${people} ${stay} на терминале со своими лицами и картами. Несколько минут, пока система записывает расписания, ${pass}`;
      },
      clearHint: (persons: number) => {
        // Пустой терминал: ни удаления, ни «0 с». Оценка лиц — только когда она больше нуля.
        if (persons <= 0) return 'Система запишет сотрудников этой двери.';
        const people = `${persons} ${pluralForm(persons, 'человек', 'человека', 'человек')}`;
        const removed = persons === 1 ? `С терминала удалится ${people}` : `С терминала удалятся все ${people}`;
        return (
          `${removed}. Система запишет сотрудников заново: лица — около ${formatDurationApprox(persons * 1000)} ` +
          '(по 1 с на человека). Пока лицо не записано, человек не пройдёт по лицу'
        );
      },
      retiredKeep: (name: string, date: string) =>
        `Терминал был в системе как «${name}», удалён ${date}. Проходы с этого дня будут загружены`,
      retiredClear: 'Проходы за время, пока терминала не было в системе, загружены не будут',
      accept: 'Принять',
      acceptLater: 'Принять позже',
      recheck: 'Проверить заново',
    },
    confirmAdoptTitle: 'Принятие устройства',
    confirmAdoptMessage: (name: string, persons: number) =>
      persons === 0
        ? `Терминал устройства «${name}» пуст. Система очистит на нём расписания доступа и запишет своих сотрудников.`
        : `С терминала устройства «${name}» будут удалены все люди (${persons}) с их картами и лицами, очищены расписания доступа. Затем система запишет на него своих сотрудников.`,
    adoptConfirmLabel: (persons: number) => (persons === 0 ? 'Принять' : 'Удалить людей и принять'),
    adopted: 'Устройство принято',

    // Удаление устройства, терминал которого не очищен (шаг 116). Текст причины
    // приходит с сервера (device.notCleared), здесь — только вопрос.
    notClearedTitle: 'Терминал не очищен',
    notClearedQuestion:
      'Чтобы очистить терминал, уберите устройство из групп доступа и дождитесь синхронизации. Удалить устройство, не очищая терминал?',
    deleteNotCleared: 'Удалить, не очищая',

    // Блок «Время» на странице устройства (шаг 97).
    clockTitle: 'Время',
    clockOutcome: 'Часы',
    clockOutcomes: {
      inSync: 'Идут верно',
      corrected: 'Поправлены сервером',
      untrusted: 'Не выставлены: время сервера не подтверждено',
      failed: 'Не удалось проверить',
    },
    clockDeviceTime: 'Время терминала при проверке',
    // Измерено до поправки: после неё терминал идёт по серверу.
    clockSkew: 'Расхождение при проверке',
    clockMode: 'Режим',
    clockModeManual: 'вручную (выставляет сервер)',
    clockModeNtp: 'NTP',
    clockZone: 'Пояс',
    clockCheckedAt: 'Проверено',
    clockCorrectedAt: 'Последняя поправка',
    clockNotChecked: 'Часы терминала ещё не проверялись: проверка идёт при подключении и раз в час.',

    // Блок «Синхронизация» на странице устройства (шаг 118).
    syncTitle: 'Синхронизация',
    syncNow: 'Синхронизировать',
    syncNowHint: 'Сверить сейчас, не дожидаясь очередной проверки раз в 5 минут. Повторяет и работу, приостановленную после отказа терминала.',
    syncRequested: 'Синхронизация запущена',
    deepReconcile: 'Глубокая сверка',
    deepReconcileHint:
      'Прочитать список людей с терминала: удалить тех, кого записала не система, и записать заново пропавших. Около минуты на 5000 человек.',
    deepReconcileRequested: 'Глубокая сверка поставлена в очередь',
    fullResync: 'Перезалить всё',
    fullResyncRequested: 'Полная пересинхронизация запущена',
    confirmFullResyncTitle: 'Полная пересинхронизация',
    confirmFullResyncMessage: (name: string) =>
      `Система заново запишет на терминал устройства «${name}» всех сотрудников — данные, карты, лица — и расписания доступа. На 5000 человек это от получаса до полутора часов; отзыв доступа всё это время проходит первым. Отказы терминала будут сброшены и проверены заново.`,
    syncNeedsOnline: 'Синхронизировать и сверять можно, когда устройство на связи.',
    syncRound: 'Раунд',
    syncRoundRunning: (done: number, total: number) => `идёт: ${done} из ${total}`,
    syncRoundPreparing: 'идёт: подготовка',
    syncRoundIdle: 'не идёт',
    syncLastRound: 'Последний раунд',
    syncDeep: 'Глубокая сверка',
    syncDeepStates: {
      queued: 'ждёт очереди',
      running: 'идёт',
    },
    syncDeepIdle: 'не запрошена',
    syncConverged: 'Всё записано: на терминале то, что должно быть.',
    syncQueueTitle: 'Ожидает записи',
    syncQueueUnavailable: 'Очередь не считается: терминал не сообщил лимиты, без которых сотрудника не записать.',
    syncPhases: {
      deletes: 'Удалить людей',
      templates: 'Записать расписания доступа',
      changes: 'Изменить людей',
      additions: 'Добавить людей',
      cards: 'Записать карты',
      faces: 'Записать лица',
      retire: 'Выключить расписания',
      waiting: 'Ждут после отказа терминала',
    },
    syncFacesUnsupported: 'Лица не записываются: терминал их не держит.',
    syncFailuresTitle: 'Отказы терминала',
    syncFailuresShown: (shown: number, total: number) => `Показаны последние ${shown} из ${total}`,
    syncFailureEmployee: 'Сотрудник',
    syncFailureReason: 'Причина',
    syncFailureRetry: 'Повтор',
    syncRetryOnChange: 'после изменения данных',
    syncRetryAt: (time: string) => `после ${time}`,
    syncPersonaDeleted: (fio: string) => `${fio} (удалён)`,

    // Блок «Управление» на странице устройства (шаг 120): дверь и перезагрузка.
    // «Виртуальный пульт»: двери и перезагрузка всех терминалов на одном экране.
    remoteDescription: 'Двери и перезагрузка терминалов. Команда уходит на терминал сразу.',
    remoteEmpty: 'Нет включённых устройств',
    remoteOpenDevice: 'Открыть устройство',
    doorCommands: {
      open: 'Открыть дверь',
      holdOpen: 'Держать открытой',
      holdClosed: 'Держать закрытой',
      normal: 'Обычный режим',
    } satisfies Record<DoorCommand, string>,
    doorCommandHints: {
      open: 'Открыть замок на время, заданное в терминале, — как по карте или лицу.',
      holdOpen: 'Замок открыт, пока дверь не вернут в обычный режим: пройти может любой.',
      holdClosed:
        'Замок закрыт, пока дверь не вернут в обычный режим: терминал не пропускает сотрудников ни по карте, ни по лицу, ни по пин-коду.',
      normal: 'Снять «держать открытой» или «держать закрытой»: дверь снова пропускает по правам доступа.',
    } satisfies Record<DoorCommand, string>,
    doorCommandDone: {
      open: 'Дверь открыта',
      holdOpen: 'Дверь держится открытой',
      holdClosed: 'Дверь держится закрытой',
      normal: 'Дверь в обычном режиме',
    } satisfies Record<DoorCommand, string>,
    /** {command} события device.doorControlled: «Устройство Вход: дверь открыта»; оператор — в своей колонке журнала. */
    doorCommandSummary: (command: DoorCommand): string => DOOR_COMMAND_SUMMARIES[command],
    confirmDoorHoldTitle: (command: 'holdOpen' | 'holdClosed') =>
      command === 'holdOpen' ? 'Держать дверь открытой?' : 'Держать дверь закрытой?',
    confirmDoorHoldMessage: (command: 'holdOpen' | 'holdClosed', name: string) =>
      command === 'holdOpen'
        ? `Замок двери устройства «${name}» останется открытым, пока дверь не вернут в обычный режим. Пройти сможет любой.`
        : `Замок двери устройства «${name}» останется закрытым, пока дверь не вернут в обычный режим. Терминал не пропустит сотрудников ни по карте, ни по лицу, ни по пин-коду.`,
    controlNeedsOnline: 'Управлять дверью и перезагружать терминал можно, когда устройство на связи.',
    /** Все двери разом (аудит 2026-10): пожар, блокировка, отбой. */
    allDoorsTitle: 'Все двери',
    allDoorsDescription: 'Одна команда всем включённым устройствам: эвакуация, блокировка объекта и возврат в обычный режим.',
    allDoorsCommands: {
      holdOpen: 'Открыть все (пожар)',
      holdClosed: 'Закрыть все (блокировка)',
      normal: 'Все в обычный режим',
    } satisfies Record<'holdOpen' | 'holdClosed' | 'normal', string>,
    confirmAllDoorsTitle: (command: 'holdOpen' | 'holdClosed' | 'normal') =>
      command === 'holdOpen' ? 'Открыть все двери?' : command === 'holdClosed' ? 'Закрыть все двери?' : 'Вернуть все двери в обычный режим?',
    confirmAllDoorsMessage: (command: 'holdOpen' | 'holdClosed' | 'normal') =>
      command === 'holdOpen'
        ? 'Замки всех дверей останутся открытыми, пока их не вернут в обычный режим. Пройти сможет любой — так делают при пожаре и эвакуации.'
        : command === 'holdClosed'
          ? 'Замки всех дверей останутся закрытыми, пока их не вернут в обычный режим. Терминалы не пропустят никого — так блокируют объект.'
          : 'Все двери снова будут пропускать по правам доступа.',
    allDoorsDone: (accepted: number, total: number) => `Команду приняли ${accepted} из ${total} устройств`,
    allDoorsFailedTitle: 'Не все двери выполнили команду',
    reboot: 'Перезагрузить',
    rebootRequested: 'Терминал перезагружается',
    confirmRebootTitle: 'Перезагрузка терминала',
    confirmRebootMessage: (name: string) =>
      `Терминал устройства «${name}» перезагрузится и какое-то время не будет на связи. Если он не вернётся за 3 минуты, в журнал запишется потеря связи.`,

    // Блок «Настройки» на странице устройства: подключение, дверь, терминал, кадры проходов, направление.
    // Параметры терминала показываются прочитанными с него; «как на устройстве» нет.
    settingsTitle: 'Настройки',
    settingsReading: 'Читаем настройки с терминала…',
    settingsMainSection: 'Основное',
    // Фиксация прохода (ADR-0024) — настройка сервера, сохраняется и без связи с терминалом.
    passageConfirmation: 'Фиксация прохода',
    passageConfirmationValues: { presentation: 'По предъявлению', doorSensor: 'По датчику двери' },
    passageConfirmationHints: {
      presentation:
        'Проход засчитывается сразу, как терминал узнал лицо, карту или пин-код. Просто, но если человек передумал и не вошёл, система всё равно считает, что он прошёл.',
      doorSensor:
        'Предъявление только разрешает проход. Засчитывается он, когда за время открытия замка датчик сообщил «дверь открыта». Не открыли — «не прошёл». Точнее для учёта времени и «кто внутри».',
    },
    passageConfirmationSensorWarning:
      'Нужен подключённый датчик двери. Без него каждый доступ на этом устройстве станет «не прошёл».',
    // Тип прохода (ADR-0024) — важен только при фиксации по датчику.
    passageKind: 'Тип прохода',
    passageKindValues: { door: 'Дверь', turnstile: 'Турникет' },
    passageKindHints: {
      door: 'Если до открытия двери узнаны двое, проход засчитывается последнему: первый мог приложить карту и передумать.',
      turnstile:
        'Если до поворота узнаны двое, проход засчитывается первому: у турникета проходят по очереди, в том порядке, в каком подошли.',
    },
    unsavedChanges: 'Есть несохранённые изменения',
    noChanges: 'Изменений нет',
    settingsOffline: 'Параметры терминала читаются с него самого — они появятся, когда устройство будет на связи.',
    backToSettings: 'Вернуться к настройкам',
    settingsDoorSection: 'Дверь',
    settingsTerminalSection: 'Терминал',
    settingsNotSupported: 'Терминал не поддерживает',
    settingsChooseValue: 'Выберите значение',
    settingsRange: (min: number, max: number) => `От ${min} до ${max} с`,
    settingsSeconds: (value: number) => `${value} с`,
    settingsSecondsSuffix: ' с',
    settingsOpenDuration: 'Время открытия замка',
    settingsAlarmTimeout: 'Тревога «дверь не закрыта» через',
    settingsDoorSensor: 'Датчик двери',
    settingsExitButton: 'Кнопка выхода',
    settingsLock: 'Контакт замка',
    settingsFaceDistance: 'Расстояние распознавания',
    settingsFaceDistanceHint: 'Дальше этого лицо не распознаётся: меньше — меньше случайных срабатываний от проходящих мимо.',
    faceDistances: { auto: 'Авто', '0.5': '0,5 м', '1': '1 м', '1.5': '1,5 м' } satisfies Record<DeviceFaceDistance, string>,
    settingsVerifyMode: 'Режим идентификации',
    settingsLanguage: 'Язык терминала',
    settingsShowName: 'ФИО на экране при проходе',
    settingsShowNameValues: { on: 'Показывать', off: 'Не показывать' },
    settingsPassagePhotos: 'Кадры проходов',
    settingsPassagePhotosHint: 'Кадр камеры в момент прохода — в журнале проходов. Хранятся на диске сервера ограниченный срок.',
    settingsPassagePhotosValues: { on: 'Снимать', off: 'Не снимать' },
    contactTypes: {
      normallyClosed: 'Нормально замкнутый (НЗ)',
      normallyOpen: 'Нормально разомкнутый (НО)',
    } satisfies Record<DoorContactType, string>,
    verifyModes: {
      face: 'Лицо',
      card: 'Карта',
      Pw: 'Пин-код',
      cardOrFace: 'Карта или лицо',
      cardOrPw: 'Карта или пин-код',
      faceOrPw: 'Лицо или пин-код',
      cardOrfaceOrPw: 'Карта, лицо или пин-код',
      faceAndCard: 'Лицо и карта',
      faceAndPw: 'Лицо и пин-код',
      cardAndPw: 'Карта и пин-код',
      faceAndCardAndPw: 'Лицо, карта и пин-код',
    } satisfies Record<DeviceVerifyMode, string>,
    languages: {
      Russian: 'Русский',
      English: 'Английский',
      Kazak: 'Казахский',
      Uzbek: 'Узбекский',
    } satisfies Record<DeviceLanguage, string>,
    settingsNotAdopted: 'Терминал ещё не принят: параметры показаны как есть, менять их можно после принятия устройства.',

    // Распознавание лиц, эко-режим и маска (разведка В19). Переключатели видны сразу,
    // числа — под «Дополнительно»: неверный порог ломает узнавание.
    settingsRecognitionSection: 'Распознавание лиц',
    settingsSwitchValues: { on: 'Включено', off: 'Выключено' },
    settingsAntiSpoofing: 'Защита от подделки лица',
    settingsAntiSpoofingHint: 'Терминал проверяет, что перед ним живой человек, а не фото или экран телефона.',
    settingsAntiSpoofingLevel: 'Уровень защиты от подделки',
    antiSpoofingLevels: {
      general: 'Общий',
      enhancive: 'Расширенный',
      professional: 'Профессиональный',
    } satisfies Record<DeviceAntiSpoofingLevel, string>,
    settingsMask: 'Обнаружение маски',
    settingsNoMaskStrategy: 'Человек без маски',
    noMaskStrategies: {
      noTipsAndOpenDoor: 'Пускать',
      tipsAndOpenDoor: 'Пускать с напоминанием',
      tipsAndNotOpenDoor: 'Не пускать',
    } satisfies Record<DeviceNoMaskStrategy, string>,
    settingsEco: 'Эко-режим',
    settingsEcoHint: 'В темноте терминал узнаёт лица инфракрасной камерой — со своими порогами соответствия.',
    settingsAdvanced: 'Дополнительно: пороги и углы',
    settingsAdvancedWarning:
      'Меняйте, только если понимаете последствия: слишком высокий порог — терминал перестаёт узнавать своих, слишком низкий — начинает пускать похожих.',
    settingsAdvancedFace: 'Лицо',
    settingsAdvancedEco: 'Эко-режим',
    settingsAdvancedMask: 'Лицо в маске',
    settingsPitch: 'Угол наклона головы',
    settingsYaw: 'Угол поворота головы',
    settingsQualityScore: 'Качество лица для распознавания',
    settingsQualityThreshold1: 'Качество лица для сверки 1:1',
    settingsMatchThreshold1: 'Порог соответствия 1:1',
    settingsMatchThresholdN: 'Порог соответствия 1:N',
    settingsMatchHint: '1:1 — сверка с одним сотрудником (например, после карты), 1:N — поиск среди всех лиц терминала.',
    settingsRecognitionTimeout: 'Время ожидания распознавания',
    settingsEcoChangeThreshold: 'Порог включения эко-режима',
    settingsMaskMatchThreshold1: 'Порог для лица в маске 1:1',
    settingsMaskMatchThresholdN: 'Порог для лица в маске 1:N',
    settingsRangeOf: (min: number, max: number) => `От ${min} до ${max}`,
    settingsDegreesSuffix: '°',

    // Смена IP-адреса терминала (шаг 123).
    networkChange: 'Сменить IP-адрес',
    networkChangeTitle: (name: string) => `Смена IP-адреса: ${name}`,
    networkChangeNeedsOnline: 'Сменить адрес можно, когда устройство на связи.',
    networkCurrent: 'Сейчас на терминале',
    networkAddressing: 'Адресация',
    networkAddressingStatic: 'Статический адрес',
    networkAddressingDhcp: 'DHCP',
    networkSubnetMask: 'Маска',
    networkGateway: 'Шлюз',
    networkDhcpWarning:
      'Терминал получает адрес по DHCP — такой адрес может смениться сам, и система потеряет терминал. Система задаст ему статический адрес; маска и шлюз останутся нынешними.',
    networkNewHost: 'Новый IP-адрес',
    networkNewHostHint:
      'Порт, логин и пароль не меняются. Терминал может перезагрузиться: проверка, что он отвечает по новому адресу, займёт до нескольких минут.',
    networkSubmit: 'Сменить адрес',
    networkRequested: 'Адрес отправлен терминалу — проверяем, что он отвечает по новому адресу',
    networkInProgress: (oldHost: string, newHost: string) => `Смена адреса ${oldHost} → ${newHost}`,
    networkStates: {
      applying: 'отправляем адрес терминалу',
      checkingNew: 'ждём терминал по новому адресу',
      checkingOld: 'по новому адресу не ответил — проверяем прежний',
    },
    networkDone: (oldHost: string, newHost: string) => `Адрес терминала изменён: ${oldHost} → ${newHost}`,
    networkFailedTitle: 'Адрес не сменился',
  },

  /**
   * Баннер доверия к часам сервера (шаг 97). Время терминалам выставляет
   * сервер; пока его часам нет доверия (у Pi нет батарейки часов), время не
   * выставляется — иначе «уехавшие» часы испортили бы все терминалы разом.
   */
  serverClock: {
    untrustedTitle: 'Время сервера не подтверждено',
    untrustedText:
      'Сервер не синхронизирует часы по сети, поэтому время терминалам не выставляется. Если время ниже верное — подтвердите его. Если нет — исправьте время сервера.',
    forcedText:
      'Время терминалам не выставляется: так задано в настройках сервера (DEVICE_CLOCK_TRUST).',
    serverTime: 'Время сервера',
    confirm: 'Время верное',
    confirmTitle: 'Подтверждение времени сервера',
    confirmed: 'Время сервера подтверждено — терминалы получат его при следующей проверке',
    suspectTitle: 'Похоже, неверно время сервера',
    /** Часы сервера и браузера расходятся больше 5 минут (шаг 81, риск «нет RTC»). */
    skewTitle: 'Часы сервера и вашего компьютера расходятся',
    skewText: (minutes: number, serverAhead: boolean) =>
      `Часы сервера ${serverAhead ? 'спешат' : 'отстают'} на ${minutes} ${pluralizeMinutes(minutes)} относительно вашего компьютера. ` +
      'Время проходов в журнале и сроки доступа считаются по часам сервера — проверьте их (синхронизацию по сети) или часы компьютера.',
  },

  /** Справочник должностей (шаг 46) — копия структуры экрана устройств. */
  positions: {
    title: 'Должности',
    create: 'Добавить должность',
    createTitle: 'Новая должность',
    editTitle: 'Изменение должности',
    confirmDeleteTitle: 'Удаление должности',
    columnName: 'Название',
    columnUpdatedAt: 'Изменено',
    empty: 'Должностей пока нет',
    name: 'Название',
    created: 'Должность создана',
    updated: 'Должность изменена',
    deleted: 'Должность удалена',
    confirmDeleteMessage: (name: string) =>
      `Должность «${name}» будет удалена. У сотрудников с этой должностью поле «Должность» будет очищено`,
  },

  /** Зоны объекта и размещение дверей (этап 3, шаги 131–132). */
  territories: {
    /** Экран «Территории» (шаг 132). */
    title: 'Территории',
    description: 'Зоны объекта и двери между ними: куда ведёт дверь и что считать входом, а что выходом',
    create: 'Новая зона',
    createTitle: 'Новая зона',
    editTitle: 'Изменение зоны',
    name: 'Название',
    namePlaceholder: 'Например: Офис, Склад, Серверная',
    zoneDescription: 'Описание',
    descriptionCounter: (length: number, max: number) => `${length} / ${max}`,
    created: 'Зона создана',
    updated: 'Зона изменена',
    hidden: 'Зона скрыта',
    restored: 'Зона восстановлена',
    zonesTitle: 'Зоны',
    search: 'Поиск зоны',
    nothingFound: 'Ничего не найдено',
    noZone: 'Без зоны',
    noZoneDescription: 'Двери, которые ещё не поставлены в зону: никого не пускают, а проходы через них попадают в журнал без направления',
    /** Бейдж числа дверей у зоны (aria-label и подсказка). */
    doorCount: (count: number) => `Дверей: ${count}`,
    hiddenZones: 'Скрытые зоны',
    hiddenZonesCount: (count: number) => `Скрытые зоны (${count})`,
    hiddenEmpty: 'Скрытых зон нет',
    restore: 'Восстановить',
    allZones: 'Все зоны',
    zoneActions: 'Действия с зоной',
    hide: 'Скрыть',
    confirmHideTitle: 'Скрытие зоны',
    confirmHideMessage: (name: string) =>
      `Зона «${name}» будет скрыта. Проходы через двери зоны останутся в журнале с её именем`,
    addDoor: 'Добавить дверь',
    columnDevice: 'Устройство',
    columnTerminal: 'Терминал',
    columnButton: 'Кнопка',
    notCounted: 'не учитывается',
    editPlacement: 'Изменить размещение',
    removeFromZone: 'Убрать из зоны',
    place: 'Разместить',
    confirmRemoveTitle: 'Убрать дверь из зоны',
    confirmRemoveMessage: (device: string, zone: string) =>
      `«${device}» больше не будет дверью зоны «${zone}». Новые проходы через неё попадут в журнал без направления`,
    removedFromZone: 'Дверь убрана из зоны',
    emptyZone: 'В зоне пока нет дверей',
    noUnplaced: 'Все двери размещены по зонам',
    empty: 'Зон пока нет',
    emptyHint: 'Зона — часть объекта: офис, склад, серверная. Дверь ведёт в зону — так система знает, куда прошёл человек',
    zoneGone: 'Зона скрыта или удалена',
    /** Окно размещения двери (шаг 132; его же открывает карточка устройства, шаг 133). */
    placementTitle: 'Размещение двери',
    placementTitleOf: (device: string) => `Размещение двери «${device}»`,
    device: 'Устройство',
    devicePlaceholder: 'Выберите устройство',
    deviceCurrently: (zone: string) => `сейчас: ${zone}`,
    noDevices: 'Устройств нет',
    zone: 'Зона двери',
    zonePlaceholder: 'Выберите зону',
    outer: 'Вторая сторона',
    terminal: 'Терминал (лицо, карта, QR, пин)',
    button: 'Кнопка выхода',
    directionIn: 'Вход',
    directionOut: 'Выход',
    directionNone: 'Не учитывать',
    directionNoneHint: 'Проходы попадут в журнал без направления',
    buttonHint: 'Кнопка не знает, кто вышел: в журнале будет выход без сотрудника, в учёт времени он не попадёт.',
    placementSaved: 'Размещение сохранено',
    /** Последствия размещения до сохранения (шаг 138). */
    impactTitle: 'Доступ',
    impactNone: 'Доступ через эту дверь не изменится',
    impactLoading: 'Считаем, кого затронет…',
    impactGains: (groups: readonly PlacementImpactGroup[]) => `Начнёт пускать: ${impactList(groups)}`,
    impactLosses: (groups: readonly PlacementImpactGroup[]) => `Перестанет пускать: ${impactList(groups)}`,
    /** Подтверждение «Убрать из зоны»: «Дверь перестанет пускать: Склад (30 чел.)». */
    removeImpactLosses: (groups: readonly PlacementImpactGroup[]) => `Дверь перестанет пускать: ${impactList(groups)}`,
    confirmLossTitle: 'Сотрудники потеряют доступ',
    /** «30 сотрудников перестанут проходить через «Главный вход». …» */
    confirmLossMessage: (count: number, device: string) => {
      const single = count % 10 === 1 && count % 100 !== 11;
      return (
        `${count} ${pluralizeEmployees(count)} ${single ? 'перестанет' : 'перестанут'} проходить через «${device}». ` +
        'Терминал получит изменения в течение нескольких секунд'
      );
    },
    confirmLossSave: 'Сохранить',
    outside: OUTSIDE,
    /** «Снаружи → Офис»; `null` — снаружи. */
    movement: (from: string | null, to: string | null): string => `${from ?? OUTSIDE} → ${to ?? OUTSIDE}`,
    /** Скрытая зона в направлении журнала и фотоконтроля (шаг 135). */
    hiddenZoneName: (name: string) => `${name} (скрыта)`,
    /**
     * {placement} события device.placementChanged. Имя зоны не склоняется (как ФИО):
     * «дверь зоны «Офис» со стороны «Снаружи»: терминал — вход, кнопка — выход».
     */
    placementSummary: (p: {
      zone: string | null;
      outer: string | null;
      terminal: PlacementDirection | null;
      button: PlacementDirection | null;
    }): string => {
      if (p.zone === null) return 'не размещено';
      const direction = (value: PlacementDirection | null) => (value === null ? 'не учитывается' : PLACEMENT_DIRECTION_LABELS[value]);
      return `дверь зоны «${p.zone}» со стороны «${p.outer ?? OUTSIDE}»: терминал — ${direction(p.terminal)}, кнопка — ${direction(p.button)}`;
    },
  },

  /** Дерево подразделений (шаг 50). */
  departments: {
    title: 'Подразделения',
    create: 'Добавить подразделение',
    createTitle: 'Новое подразделение',
    createChildTitle: 'Новое вложенное подразделение',
    editTitle: 'Переименование подразделения',
    confirmDeleteTitle: 'Удаление подразделения',
    empty: 'Подразделений пока нет',
    name: 'Название',
    created: 'Подразделение создано',
    updated: 'Подразделение переименовано',
    deleted: 'Подразделение удалено',
    confirmDeleteMessage: (name: string) => `Подразделение «${name}» будет удалено`,
    /** Пункты меню узла дерева. */
    menuAddChild: 'Добавить вложенное',
    menuRename: 'Переименовать',
    menuDelete: 'Удалить',
    menuActions: 'Действия с подразделением',
    /** Шаг 152: назначение графика работы — шторка с историей. */
    menuWorkSchedule: 'График работы…',
    expand: 'Развернуть',
    collapse: 'Свернуть',
    childCountHint: (count: number) => `Вложенных подразделений: ${count}`,
    /**
     * Массовое редактирование структуры: перетаскивание мышью, пальцем или
     * с клавиатуры, изменения применяются одной кнопкой «Сохранить».
     */
    restructure: 'Массовое редактирование',
    restructureTitle: 'Редактирование структуры',
    restructureHint:
      'Перетаскивайте подразделения мышью за строку или пальцем за ручку справа: на строку — чтобы вложить, ' +
      'между строками — чтобы поставить рядом. ' +
      'Изменения применятся после сохранения.',
    restructureKeyboardHint: 'С клавиатуры: фокус на ручке, ↑ ↓ — порядок, → — вложить в соседа сверху, ← — вынести на уровень выше.',
    restructureChanges: (count: number) =>
      count === 0 ? 'Изменений нет' : `${count} ${pluralizeMoves(count)}`,
    restructureUndo: 'Отменить шаг',
    restructureSave: 'Сохранить структуру',
    /** Та же кнопка на узком экране. */
    restructureSaveShort: 'Сохранить',
    restructureSaving: (done: number, total: number) => `Сохранение… ${done} из ${total}`,
    restructureSaved: 'Структура подразделений сохранена',
    restructurePartial: (applied: number, total: number) =>
      `Применено ${applied} из ${total} — остальные перемещения не сохранены. Дерево обновлено с сервера.`,
    restructureStaleTitle: 'Структуру изменил другой пользователь',
    restructureStale: 'Пока вы редактировали, подразделения изменились. Начните заново, чтобы не затереть чужие изменения.',
    restructureStaleShort: 'Начните заново, чтобы не затереть чужие изменения',
    restructureHelp: 'Как перемещать',
    restructureRestart: 'Начать заново',
    restructureLeaveTitle: 'Несохранённые изменения',
    restructureLeaveMessage: 'Перемещения подразделений не сохранены и будут потеряны.',
    restructureLeaveConfirm: 'Уйти без сохранения',
    restructureDiscardTitle: 'Отменить изменения?',
    restructureDiscardMessage: (count: number) => `Будет отброшено: ${count} ${pluralizeMoves(count)}.`,
    restructureDiscardConfirm: 'Отбросить',
    restructureMoved: 'Перемещено',
    dragHandle: (name: string) => `Переместить «${name}»`,
    dropRefusedCycle: 'Нельзя вложить подразделение в самого себя',
    dropRefusedNameTaken: 'Здесь уже есть подразделение с таким названием',
    /** Число сотрудников у узла дерева (шаг 60) — бейдж считает поддерево, подсказка — прямых. */
    personaCountDirectHint: (direct: number) => `Прямо в подразделении: ${direct}`,
  },

  /**
   * Названия дней недели, понедельник первым (шаг 53) — порядок совпадает
   * с `weekday` в интервалах расписания (1 = понедельник, 7 = воскресенье).
   */
  weekdays: {
    short: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'],
    full: [
      'Понедельник',
      'Вторник',
      'Среда',
      'Четверг',
      'Пятница',
      'Суббота',
      'Воскресенье',
    ],
  },

  /** Расписания: список (шаг 53, по образцу шага 45) и редактор недели. */
  schedules: {
    title: 'Расписания',
    create: 'Добавить расписание',
    createTitle: 'Новое расписание',
    editTitle: 'Изменение расписания',
    confirmDeleteTitle: 'Удаление расписания',
    columnName: 'Название',
    columnDescription: 'Описание',
    columnIntervalCount: 'Интервалов',
    columnAccessGroupCount: 'В группах доступа',
    columnUpdatedAt: 'Изменено',
    empty: 'Расписаний пока нет',
    /** Заглушка для пустого описания в таблице. */
    emptyDescription: '—',
    name: 'Название',
    description: 'Описание',
    created: 'Расписание создано',
    updated: 'Расписание изменено',
    deleted: 'Расписание удалено',
    confirmDeleteMessage: (name: string) => `Расписание «${name}» будет удалено`,
    save: 'Сохранить',
    cancel: 'Отмена',
    /** Быстрые действия над всей неделей. */
    allDay: 'Круглосуточно',
    clearAll: 'Очистить всё',
    /** Меню и поля строки дня. */
    addInterval: 'Добавить интервал',
    maxIntervalsReached: (max: number) => `Не больше ${max} интервалов в день`,
    dayMenu: 'Меню дня',
    copyToWeekdays: 'Копировать на будни',
    copyToAllDays: 'Копировать на все дни',
    clearDay: 'Очистить день',
    removeInterval: 'Удалить интервал',
    timePlaceholder: 'ЧЧ:ММ',
    invalidTimeFormat: 'Формат ЧЧ:ММ',
    /** Текст совпадает с overlapMessage в saveScheduleSchema — та же формулировка для клиентской и серверной проверки. */
    overlapMessage: (start: string, end: string) => `Пересекается с интервалом ${start}–${end}`,
  },

  /** Раздел «Рабочее время» (шаг 151): графики работы, редактор с предпросмотром, производственный календарь. */
  workTime: {
    title: 'Рабочее время',
    tabSchedules: 'Графики',
    tabCalendar: 'Календарь',
    tabAbsences: 'Отсутствия',

    // Список графиков
    createSchedule: 'Новый график',
    createFirstSchedule: 'Создать первый график',
    emptySchedules: 'Графиков работы пока нет',
    emptySchedulesHint: 'В редакторе есть шаблоны: пятидневка, 2/2, сутки через трое, свободный график',
    columnName: 'Название',
    columnKind: 'Вид',
    columnSummary: 'Кратко',
    columnUsage: 'Применяется',
    kindBadges: {
      weekly: 'Пятидневка',
      cycle: 'Сменный',
      flexible: 'Свободный',
    } satisfies Record<WorkScheduleKind, string>,
    /** «Пн–Пт 09:00–18:00, перерыв 60 мин», «Цикл 4 дня: 08:00–08:00 и 3 выходных», «Пн–Пт по 8 ч». */
    scheduleSummary: (schedule: WorkScheduleDefinition) => workScheduleSummary(schedule),
    /** «3 подразделения · 12 сотрудников»; ничего — «Не назначен». */
    usageLine: (departments: number, personas: number) => {
      const parts = [
        ...(departments > 0 ? [`${departments} ${pluralizeDepartments(departments)}`] : []),
        ...(personas > 0 ? [`${personas} ${pluralizeEmployees(personas)}`] : []),
      ];
      return parts.length > 0 ? parts.join(' · ') : 'Не назначен';
    },
    confirmDeleteTitle: 'Удаление графика',
    confirmDeleteMessage: (name: string) => `График «${name}» будет удалён.`,
    confirmDeleteInUseMessage: (name: string, usage: string) =>
      `График «${name}» назначен: ${usage}. Удалить его можно, только когда ни одно назначение на него не ссылается — ` +
      'сначала назначьте другой график.',
    deleted: 'График удалён',

    // Редактор
    backToList: 'К графикам',
    newSchedule: 'Новый график',
    created: 'График создан',
    updated: 'График сохранён',
    leaveTitle: 'Уйти без сохранения?',
    leaveMessage: 'Изменения графика не сохранены и будут потеряны.',
    leaveConfirm: 'Уйти без сохранения',
    name: 'Название',
    namePlaceholder: 'Например, «Офис 9–18»',
    kind: 'Вид графика',
    kindTitles: {
      weekly: 'По дням недели',
      cycle: 'Сменный цикл',
      flexible: 'Свободный',
    } satisfies Record<WorkScheduleKind, string>,
    kindDescriptions: {
      weekly: 'Офис, пятидневка',
      cycle: '2/2, сутки через трое',
      flexible: 'Только норма часов, без времени прихода (опоздания не считаются)',
    } satisfies Record<WorkScheduleKind, string>,
    templates: 'Заполнить по шаблону',
    templateNames: {
      fiveDay: 'Пятидневка 9:00–18:00',
      twoByTwo: '2/2 по 12 ч с 08:00',
      dayThree: 'Сутки через трое с 08:00',
      flexible8: 'Свободный 8 ч',
    },
    templateConfirmTitle: 'Заменить дни по шаблону?',
    templateConfirmMessage: (template: string) => `Дни графика заменятся шаблоном «${template}». Ваши правки дней пропадут.`,
    templateConfirm: 'Заменить',
    daysTitle: 'Дни',
    copyMondayToWeekdays: 'Как в понедельник → все будни',
    cycleDay: (index: number) => `День ${index}`,
    columnDay: 'День',
    columnWorking: 'Рабочий',
    columnStart: 'Начало',
    columnEnd: 'Конец',
    columnBreak: 'Перерыв, мин',
    columnNorm: 'Норма, ч:мм',
    workingSwitch: (day: string) => `${day}: рабочий день`,
    nextDay: '+1 день',
    /** Длительность смены у поля «конец»: «9 ч», «7 ч 30 мин». */
    duration: (minutes: number) => formatWorkHours(minutes),
    invalidTime: 'Формат ЧЧ:ММ',
    invalidNorm: 'Формат Ч:ММ, не больше 24:00',
    cycleLength: 'Длина цикла, дней',
    cycleAnchor: 'Первый день цикла',
    cycleAnchorHint: 'В этот день — день 1',
    tolerancesTitle: 'Допуски',
    lateTolerance: 'Опоздание не считается до, мин',
    earlyTolerance: 'Ранний уход не считается до, мин',
    calculation: 'Подсчёт отработанного',
    calculationTitles: {
      firstLast: 'Первый вход — последний выход (рекомендуется)',
      intervals: 'Сумма интервалов на объекте',
    } satisfies Record<WorkCalculation, string>,
    calculationDescriptions: {
      firstLast: 'От первого прохода внутрь до последнего наружу',
      intervals: 'Точнее, но любой пропущенный выход портит день',
    } satisfies Record<WorkCalculation, string>,
    respectHolidays: 'Учитывать праздники',
    respectHolidaysCycleHint: 'Выключено — смены идут и в праздники (суточная охрана)',
    respectHolidaysAlways: 'Праздники производственного календаря у этого вида учитываются всегда',

    // Предпросмотр
    previewTitle: 'Предпросмотр',
    previewHint: 'Как график ляжет на календарь — с праздниками и переносами',
    previewNoAnchor: 'Укажите первый день цикла — без него не понять, на какие даты приходятся смены',
    /** «В месяце: 22 рабочих дня, 176 ч». */
    monthTotals: (days: number, minutes: number) =>
      `В месяце: ${days} ${pluralizeWorkDays(days)}, ${formatWorkHours(minutes)}`,
    /** Подписи в клетке дня: «9–18», «08→», «8 ч», «−1 ч». */
    shortenedMark: '−1 ч',
    normMark: (minutes: number) => formatWorkHours(minutes),
    dayTooltipShift: (start: string, end: string, nextDay: boolean) => `${start}–${end}${nextDay ? ' (+1 день)' : ''}`,
    dayTooltipShortened: 'Сокращённый день — на час короче',
    /** weekday — из `weekdaysAccusative`: «Рабочий перенос: работают как во вторник». */
    dayTooltipTransfer: (weekday: string) => `Рабочий перенос: работают как ${weekday}`,
    weekdaysAccusative: ['в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу', 'в воскресенье'],
    legendWork: 'рабочий',
    legendHoliday: 'праздник',
    legendShort: 'сокращённый',
    legendTransfer: 'перенос',

    // Календарь
    previousYear: 'Предыдущий год',
    nextYear: 'Следующий год',
    addHoliday: 'Добавить праздник',
    addFixedHolidays: 'Добавить фиксированные праздники РФ',
    fixedHolidaysAdded: (count: number) => `Добавлено ${count} ${pluralizeDates(count)}`,
    holidaysTitle: (year: number) => `Праздники и переносы ${year} года`,
    holidaysEmpty: 'В этом году дней календаря нет',
    holidaysEmptyHint: 'Добавьте фиксированные праздники РФ, а переносы — по постановлению правительства на год',
    columnDate: 'Дата',
    columnHolidayKind: 'Вид',
    columnHolidayName: 'Название',
    holidayKindBadges: {
      holiday: 'Праздник',
      workday: 'Рабочий перенос',
      short: 'Сокращённый',
    } satisfies Record<HolidayKind, string>,
    /** «вместо: понедельник» у переноса. */
    replacesLine: (weekday: string) => `вместо: ${weekday.toLowerCase()}`,
    holidayModalCreate: 'Новый день календаря',
    holidayModalEdit: 'День календаря',
    holidayDate: 'Дата',
    holidayKind: 'Вид дня',
    holidayKindTitles: {
      holiday: 'Праздник — выходной',
      workday: 'Рабочий перенос',
      short: 'Сокращённый',
    } satisfies Record<HolidayKind, string>,
    holidayKindDescriptions: {
      holiday: 'Нерабочий день для пятидневки и свободного графика',
      workday: 'Выходной стал рабочим: работают по графику выбранного дня недели',
      short: 'Предпраздничный — на час короче',
    } satisfies Record<HolidayKind, string>,
    holidayName: 'Название',
    holidayNamePlaceholder: 'Например, «Перенос с 3 января»',
    /** Варианты — `weekdaysAccusative`: «Работают как — во вторник». */
    holidayReplacesWeekday: 'Работают как',
    holidaySaved: 'День календаря сохранён',
    holidayDeleted: 'День календаря удалён',
    holidayDeleteTitle: 'Удаление дня календаря',
    holidayDeleteMessage: (date: string, name: string) => `«${name}» (${date}) будет удалён из календаря.`,
    selectDate: 'Выберите дату',

    /** Назначение графика подразделению и сотруднику (шаг 152). */
    assignment: {
      blockTitle: 'Рабочее время',
      /** Ссылка из карточки сотрудника на «Табель по дням» за этот месяц (шаг 154). */
      timesheetLink: 'Табель за месяц',
      drawerSubtitle: 'Действует на сотрудников подразделения и вложенных, у кого нет личного графика',
      current: 'Сейчас',
      history: 'История',
      historyEmpty: 'Назначений ещё не было',
      /** «по подразделению «Склад»» — откуда график. */
      fromDepartment: (name: string) => `по подразделению «${name}»`,
      notAssigned: 'не назначен',
      /** Первый вариант в выборе графика сотрудника и строка истории с `null`. */
      asDepartment: 'Как у подразделения',
      /** Строка истории: «с 01.10.2026 — 5/2 офис». */
      historyRow: (date: string, name: string) => `с ${date} — ${name}`,
      /** Бейдж будущей строки: «с 01.11». */
      pendingBadge: (date: string) => `с ${date}`,
      activeHint: 'Действующее назначение не удаляется — назначьте другой график с нужной даты',
      change: 'Изменить график',
      cancelPending: 'Отменить',
      cancelPendingTitle: 'Отмена назначения',
      cancelPendingMessage: (date: string, name: string) => `Назначение с ${date} — ${name} — будет отменено.`,
      cancelPendingConfirm: 'Отменить назначение',
      cancelled: 'Назначение отменено',
      modalTitle: 'Изменение графика',
      schedule: 'График',
      selectSchedule: 'Выберите график',
      validFrom: 'С даты',
      validFromHint: 'Прошлые месяцы закрыты',
      saved: 'График назначен',
      preview: 'Что изменится',
      /** Подписи для `assignmentChange`: имя графика в кавычках или слова. */
      quoted: (name: string) => `«${name}»`,
      noneLabel: 'без графика',
      asDepartmentLabel: 'как у подразделения',
      /** «С 15.10 вместо «5/2 офис» — «2/2 по 12 ч»». */
      assignmentChange: (from: string, oldName: string, newName: string) => `С ${from} вместо ${oldName} — ${newName}`,
      noChange: 'Ничего не изменится: этот график уже действует с этой даты',
      noSchedules: 'Графиков работы пока нет — создайте их на вкладке «Графики»',
    },

    /** Отсутствия: блок карточки, вкладка, окно (шаг 152). */
    absences: {
      blockTitle: 'Отсутствия',
      blockEmpty: 'Ближайших отсутствий нет',
      all: 'Все отсутствия',
      add: 'Добавить',
      create: 'Добавить отсутствие',
      empty: 'Отсутствий за период нет',
      emptyHint: 'Отпуска, больничные и командировки — чтобы табель не считал их прогулом',
      /** «ОТ Отпуск» — буква табеля и название. */
      kindLabel: (code: string, name: string) => `${code} ${name.charAt(0).toUpperCase()}${name.slice(1)}`,
      /** «01.11.2026 – 14.11.2026». */
      period: (from: string, to: string) => `${from} – ${to}`,
      /** «14 дней». */
      daysCount: (count: number) => `${count} ${pluralizeDays(count)}`,
      /** Под периодом в окне: «14 календарных дней». */
      calendarDays: (count: number) => `${count} ${pluralizeCalendar(count)} ${pluralizeDays(count)}`,
      filterPeriod: 'Период',
      filterDepartments: 'Подразделения',
      filterDepartmentsHint: 'Вместе с вложенными',
      filterPersonas: 'Сотрудники',
      filterPersonasPlaceholder: 'ФИО или табельный номер',
      any: 'Все',
      columnPersona: 'Сотрудник',
      columnDepartment: 'Подразделение',
      columnKind: 'Вид',
      columnFrom: 'С',
      columnTo: 'По',
      columnDays: 'Дней',
      columnNote: 'Комментарий',
      personaDeleted: 'удалён',
      menuActions: 'Действия с отсутствием',
      modalCreate: 'Новое отсутствие',
      modalEdit: 'Отсутствие',
      persona: 'Сотрудник',
      selectPersona: 'Выберите сотрудника',
      kind: 'Вид',
      dates: 'Период',
      datesPlaceholder: 'С — по',
      selectDates: 'Выберите даты',
      note: 'Комментарий',
      noteCounter: (length: number, max: number) => `${length} / ${max}`,
      openOverlapping: 'Открыть пересекающееся',
      nothingFound: 'Никого не нашли',
      created: 'Отсутствие добавлено',
      updated: 'Отсутствие сохранено',
      deleted: 'Отсутствие удалено',
      deleteTitle: 'Удаление отсутствия',
      deleteMessage: (fio: string, period: string) => `${fio}: отсутствие ${period} будет удалено.`,
    },
  },

  /** Группы доступа: список (шаг 56, по образцу шага 45) и форма состава. */
  accessGroups: {
    title: 'Группы доступа',
    create: 'Добавить группу',
    createTitle: 'Новая группа доступа',
    editTitle: 'Изменение группы доступа',
    confirmDeleteTitle: 'Удаление группы доступа',
    columnName: 'Название',
    columnDescription: 'Описание',
    columnZoneCount: 'Зоны',
    columnDoorCount: 'Двери',
    columnUpdatedAt: 'Изменено',
    empty: 'Групп доступа пока нет',
    emptyDescription: '—',
    name: 'Название',
    description: 'Описание',
    created: 'Группа доступа создана',
    updated: 'Группа доступа изменена',
    deleted: 'Группа доступа удалена',
    confirmDeleteMessage: (name: string) => `Группа доступа «${name}» будет удалена`,
    /** Счётчик рядом с кнопкой добавления — лимит терминалов Hikvision (128 групп). */
    usage: (n: number, max: number) => `Групп: ${n} из ${max}`,
    limitReachedHint: 'Достигнут предел количества групп',
    /** Состав группы — строки «зона + расписание + все двери / выбранные» (шаг 137). */
    zonesTitle: 'Зоны и расписания',
    addZone: 'Добавить зону',
    columnZone: 'Зона',
    columnSchedule: 'Расписание',
    removeZone: 'Убрать зону из группы',
    allDoors: (count: number) => `Все двери (${count})`,
    selectedDoors: 'Выбранные',
    zoneWithoutDoors: 'В зоне нет дверей — строка пока никого не пускает',
    doorsTotal: (count: number) => `Группа пускает через ${count} ${pluralizeDoors(count)}`,
    /** Подсказки при пустых справочниках зон/расписаний — со ссылкой, если есть право на раздел. */
    noZonesHint: 'Сначала добавьте зону и разместите в ней двери в разделе «Территории»',
    noZonesHintLink: 'Перейти к территориям',
    noSchedulesHint: 'Сначала добавьте расписание в разделе «Расписания»',
    noSchedulesHintLink: 'Перейти к расписаниям',
  },

  /** Список сотрудников (шаг 60) — поиск, сортировка и постраничный вывод, состояние в URL. */
  personas: {
    title: 'Сотрудники',
    /** Подсказка в строке поиска — под выбранное поле (у статусных полей — в выпадающем списке). */
    searchFieldPlaceholder: {
      lastName: 'Начало фамилии',
      firstName: 'Начало имени',
      middleName: 'Начало отчества',
      personnelNumber: 'Табельный номер',
      department: 'Название подразделения',
      position: 'Название должности',
      accessGroup: 'Название группы доступа',
      validity: 'Выберите срок доступа',
      phone: 'Цифры телефона',
      createdAt: 'ДД.ММ.ГГГГ, ММ.ГГГГ или ГГГГ',
      cards: 'Номер карты или его часть',
      plates: 'Автономер или его часть',
      photo: 'Выберите состояние фото',
      any: 'ФИО, табельный, карта или автономер',
    } satisfies Record<PersonaSearchField, string>,
    /** Пункты выбора поля поиска справа в строке поиска. */
    searchField: PERSONA_SEARCH_FIELD_LABELS,
    searchFieldLabel: 'Искать по',
    /** Значения статусных полей поиска: срок доступа и фото. */
    searchValidity: {
      active: 'Действует',
      pending: 'Ещё не начался',
      expired: 'Истёк',
    } satisfies Record<ValidityStatus, string>,
    searchPhoto: {
      none: 'Нет фото',
      unchecked: 'Не проверено терминалом',
      accepted: 'Подходит терминалу',
      rejected: 'Не подходит терминалу',
    } satisfies Record<PhotoFilterStatus, string>,
    found: (n: number) => `Найдено: ${n} ${pluralizeEmployees(n)}`,
    empty: 'Сотрудников пока нет',
    emptySearch: 'Никого не найдено',
    /** Заголовки колонок (шаги 60, 69) — они же пункты меню «Колонки». */
    columns: PERSONA_COLUMN_LABELS,
    /**
     * Текст диапазона срока доступа. `from`/`until` — уже отформатированные
     * строки 'ДД.ММ.ГГГГ' (см. formatDateOnly в client/lib/format.ts) или
     * null — «без ограничения с этой стороны»; форматирование строке даты
     * не место здесь, чтобы не тащить в shared разбор дат ради одной строки.
     */
    validityRange: (from: string | null, until: string | null) => {
      if (from === null && until === null) return 'бессрочно';
      if (from !== null && until !== null) return `с ${from} по ${until}`;
      if (until !== null) return `по ${until}`;
      return `с ${from}`;
    },
    validityExpired: 'Истёк',
    validityPending: 'Ещё не начался',
    /** Меню выбора видимых колонок (шаг 61). */
    columnsMenu: 'Колонки',
    columnsReset: 'По умолчанию',
    /** Добавление и меню строки (шаг 62). */
    addItem: 'Добавить сотрудника',
    editItem: 'Изменить',
    deleteItem: 'Удалить',
    confirmDeleteTitle: 'Удалить сотрудника?',
    // С шага 70 у сотрудника есть пропуска: оператор должен узнать об их
    // отзыве до удаления, а не когда восстановит сотрудника без пропусков.
    confirmDeleteMessage: (fio: string) =>
      `Сотрудник ${fio} будет перемещён в удалённые, его можно будет восстановить. ` +
      'Карты, автономера и пин-код будут отозваны. При восстановлении их нужно выдать заново; фото сохранится.',
    created: 'Сотрудник добавлен',
    updated: 'Сотрудник изменён',
    deleted: 'Сотрудник удалён',
  },

  /** Форма сотрудника — Drawer на экране списка, одна на создание и изменение (шаг 62). */
  personaForm: {
    createTitle: 'Новый сотрудник',
    /** Блок данных в профиле сотрудника — один на создание и изменение. */
    sectionTitle: 'Данные сотрудника',
    /** Вместо блоков идентификаторов, пока сотрудник не создан. */
    identifiersTitle: 'Идентификаторы',
    identifiersAfterSave: 'Карты, автономера, пин-код и фото можно будет добавить сразу после сохранения.',
    create: 'Создать сотрудника',
    /** Полоса сохранения в профиле. */
    unsavedChanges: 'Есть несохранённые изменения',
    saveHotkey: 'Ctrl + S',
    leaveTitle: 'Уйти без сохранения?',
    leaveMessage: 'Изменения данных сотрудника не сохранены и будут потеряны.',
    leaveConfirm: 'Уйти без сохранения',
    /** Разделы формы. */
    sectionPerson: 'Личные данные',
    sectionWork: 'Место работы',
    sectionAccess: 'Доступ',
    sectionContacts: 'Контакты и примечание',
    notePlaceholder: 'Например: пропуск на время ремонта, водитель директора',
    noteCounter: (length: number, max: number) => `${length} / ${max}`,
    lastName: 'Фамилия',
    firstName: 'Имя',
    middleName: 'Отчество',
    gender: 'Пол',
    /** Пол сотрудника (шаг 164): по нему согласуются тексты рассылок — «пришёл» / «пришла». */
    genders: { male: 'Мужской', female: 'Женский' } satisfies Record<PersonaGender, string>,
    personnelNumber: 'Табельный номер',
    department: 'Подразделение',
    departmentPlaceholder: 'Выберите подразделение',
    departmentRequired: 'Выберите подразделение',
    accessGroupRequired: 'Выберите группу доступа',
    position: 'Должность',
    noPosition: 'Без должности',
    accessGroup: 'Группа доступа',
    validFrom: 'Доступ с',
    validUntil: 'Доступ по',
    validityHint: 'Пустое поле — без ограничения',
    phone: 'Телефон',
    email: 'E-mail',
    emailPlaceholder: 'name@company.ru',
    telegram: 'Telegram',
    telegramPlaceholder: '@username',
    /** Подсказки кнопок в полях контактов. */
    callPhone: 'Позвонить',
    writeEmail: 'Написать письмо',
    openTelegram: 'Открыть чат в Telegram',
    note: 'Примечание',
    /** Диалог однофамильца — persona.fioExists (шаг 58), confirmable. */
    duplicateTitle: 'Это другой человек?',
    duplicateCount: (n: number) => `Найдено совпадений: ${n}`,
    duplicateConfirm: 'Это другой человек, сохранить',
    /** Ссылка на найденного однофамильца — в новой вкладке, чтобы форма не потерялась (шаг 70). */
    duplicateOpen: 'Открыть карточку найденного сотрудника',
  },

  /**
   * Карточка сотрудника и блок «Идентификаторы» (шаг 69). Тексты ошибок сюда
   * не входят: они приходят с сервера, а на клиенте берутся из formatErrorMessage.
   */
  personaIdentifiers: {
    notFound: 'Сотрудник не найден или удалён',
    backToList: 'К списку',
    sectionTitle: 'Идентификаторы',
    counter: (count: number, max: number) => `${count} из ${max}`,
    assign: 'Выдать',
    /** Незанятый слот карты или автономера: строк в блоке всегда столько, сколько лимит. */
    slotFree: 'Свободно',

    cardsTitle: 'Карты доступа',
    cardPlaceholder: 'Номер карты',
    cardIssuedAt: (date: string) => `выдана ${date}`,
    cardsLimitHint: (max: number) => `Выдано ${max} карт — больше нельзя. Чтобы выдать новую, отзовите одну из выданных`,
    revokeCard: 'Отозвать',
    confirmRevokeCardTitle: 'Отозвать карту?',
    confirmRevokeCardMessage: (number: string) => `Карта ${number} перестанет открывать двери.`,
    cardAssigned: 'Карта выдана',
    cardRevoked: 'Карта отозвана',

    platesTitle: 'Автономера',
    platePlaceholder: 'Номер автомобиля',
    plateAddedAt: (date: string) => `закреплён ${date}`,
    /** Нормализованная форма, если отличается от введённой: по ней идёт поиск. */
    plateInSystem: (number: string) => `в системе: ${number}`,
    platesLimitHint: (max: number) =>
      `Закреплено ${max} автономеров — больше нельзя. Чтобы добавить новый, открепите один из закреплённых`,
    revokePlate: 'Открепить',
    confirmRevokePlateTitle: 'Открепить автономер?',
    confirmRevokePlateMessage: (number: string) => `Автономер ${number} перестанет открывать шлагбаум.`,
    plateAssigned: 'Автономер закреплён',
    plateRevoked: 'Автономер откреплён',

    pinTitle: 'Пин-код',
    pinIsSet: 'Установлен',
    pinNotSet: 'Не установлен',
    pinSetAction: 'Установить',
    pinChangeAction: 'Сменить',
    pinClearAction: 'Сбросить',
    pinSetHint: 'Сотрудник может проходить по пин-коду. Сам код не показывается никому.',
    pinNotSetHint: 'Пин-код не назначен — проход по коду недоступен.',
    pinModalTitle: 'Пин-код сотрудника',
    pin: 'Пин-код',
    pinConfirm: 'Повторите пин-код',
    pinMismatch: 'Пин-коды не совпадают',
    confirmClearPinTitle: 'Сбросить пин-код?',
    confirmClearPinMessage: 'Сотрудник не сможет пройти по пин-коду, пока не установят новый.',
    pinSaved: 'Пин-код установлен',
    pinCleared: 'Пин-код сброшен',

    photoTitle: 'Фото',
    photoUpload: 'Загрузить файл',
    photoReplace: 'Заменить файлом',
    photoActions: 'Действия с фото',
    photoDropHint: 'Файл можно перетащить на фото',
    photoDelete: 'Удалить фото',
    photoAlt: (fio: string) => `Фото: ${fio}`,
    confirmDeletePhotoTitle: 'Удалить фото?',
    confirmDeletePhotoMessage: 'Фото сотрудника будет удалено.',
    photoUploaded: 'Фото загружено',
    photoDeleted: 'Фото удалено',
  },

  /** Снятие лица и карты терминалом из карточки сотрудника (шаг 124). */
  terminalCapture: {
    terminal: 'Терминал',
    terminalPlaceholder: 'Выберите терминал',
    noTerminals: 'Нет терминалов на связи, которые это умеют. Загрузите файл или введите номер вручную.',
    faceAction: 'Снять терминалом',
    faceTitle: 'Снять лицо терминалом',
    faceStart: 'Снять',
    faceAgain: 'Снять ещё раз',
    faceWaiting: 'Попросите сотрудника встать перед камерой терминала и смотреть в неё.',
    // Шаг 219: обратный отсчёт окна терминала и что после него.
    faceCountdown: (seconds: number) => `Терминал ждёт лицо — ещё ${seconds} с`,
    cardCountdown: (seconds: number) => `Терминал ждёт карту — ещё ${seconds} с`,
    answerWaiting: 'Ждём ответа терминала…',
    stop: 'Остановить',
    /** «Снять (через 7 с)» — терминал ещё добегает брошенное снятие. */
    retryIn: (action: string, seconds: number) => `${action} (через ${seconds} с)`,
    serverTimeout: 'Сервер не ответил вовремя — проверьте связь и повторите',
    // Не копия ошибки device.captureBusy, а живой отсчёт: число в тексте сервера застывает.
    busyWait: (seconds: number) => `Терминал ещё занят прошлым снятием — повторить можно через ${seconds} с`,
    faceHint: 'Терминал снимет лицо того, кто стоит перед камерой. Фото сохранится, только когда вы нажмёте «Сохранить фото».',
    facePreviewAlt: 'Снимок терминала',
    faceSave: 'Сохранить фото',
    cardAction: 'Считать терминалом',
    cardTitle: 'Считать карту терминалом',
    cardStart: 'Считать',
    cardWaiting: 'Приложите карту к считывателю терминала.',
    cardHint: 'Номер подставится в поле «Номер карты» — выдайте карту кнопкой «Выдать».',
    cardRead: (cardNo: string) => `Считана карта ${cardNo}`,
    unknownCardsTitle: 'Недавние неизвестные карты',
    unknownCardsHint: 'Карты, которые терминалы не узнали за последние сутки. Выберите, чтобы подставить номер.',
    unknownCardsEmpty: 'За сутки терминалы не встречали незнакомых карт.',
    unknownCardSeen: (deviceName: string, time: string) => `${deviceName}, ${time}`,
    unknownCardPick: 'Подставить',
  },

  /** «Поиск по карте» над списком сотрудников: чья карта — по номеру или считанная терминалом. */
  cardSearch: {
    openButton: 'Поиск по карте',
    title: 'Поиск по карте',
    numberLabel: 'Номер карты',
    numberPlaceholder: 'Например, 0012345678',
    find: 'Найти',
    readFromDevice: 'Считать с устройства',
    pickDevice: 'С какого терминала считать',
    noDevices: 'Нет терминалов на связи, которые умеют считывать карты',
    // Шаг 219: с отсчётом окна терминала.
    waiting: (deviceName: string, seconds: number) => `Приложите карту к считывателю терминала «${deviceName}» — ещё ${seconds} с`,
  },

  /**
   * Подошло ли фото терминалу: пометка у фото в карточке, уведомление на любом
   * экране, фильтр списка. `reasons` подставляет и сервер — в текст ошибки
   * `device.faceRejected` и в событие `persona.photoRejected`, — поэтому
   * формулировки здесь со строчной буквы и без точки.
   */
  photoCheck: {
    reasons: {
      noFace: 'на фото не найдено лицо',
      poorQuality: 'лицо на фото слишком мелкое или нечёткое',
      unreadable: 'файл фото не удалось прочитать',
      tooLarge: 'файл фото слишком большой для терминала',
      other: 'причина не расшифрована',
    } satisfies Record<FaceRejectReason, string>,
    /** Что сделать оператору — по причине. */
    advice: {
      noFace: 'Загрузите портрет, на котором лицо видно целиком: анфас, без маски и тёмных очков.',
      poorQuality: 'Загрузите снимок, где лицо крупное и резкое: портрет по плечи при ровном свете, без бликов и теней.',
      unreadable: 'Загрузите фото заново — файл, похоже, повреждён.',
      tooLarge: 'Загрузите фото меньшего размера.',
      other: 'Попробуйте другое фото: лицо анфас, крупно, при ровном свете.',
    } satisfies Record<FaceRejectReason, string>,
    /** Подпись бейджа у фото. */
    badge: {
      unchecked: 'Не проверено',
      accepted: 'Подходит',
      rejected: 'Не подходит',
    },
    /** Бейдж в шапке карточки — рядом с ФИО «Не подходит» без слова «фото» непонятно. */
    headerBadge: 'Фото не подходит',
    /** Подсказка к значку на фото в шапке карточки. */
    headerHint: {
      accepted: 'Терминал принял фото — сотрудник может проходить по лицу',
      rejected: 'Фото не подошло терминалу — подробности в блоке «Фото»',
    },
    /** Подсказка к значку, когда фото удалено после отказа терминала. */
    removedHint: 'Фото не подошло терминалу и удалено — загрузите другое',
    uncheckedHint: 'Фото проверит терминал, когда сотрудника запишут на устройство.',
    acceptedHint: (date: string) => `Терминал принял фото ${date}. Сотрудник может проходить по лицу.`,
    rejectedTitle: 'Фото не подошло для прохода по лицу',
    /** Имя устройства отрисовывается отдельно (ссылкой), поэтому текст разбит на части. */
    rejectedByPrefix: 'Устройство «',
    rejectedBySuffix: (date: string, reason: string) => `» не приняло фото ${date}: ${reason}.`,
    rejectedKept:
      'Фото осталось в карточке, но на терминал не записано. Карты и пин-код сотрудника на терминале действуют как обычно.',
    removedTitle: 'Фото не подошло для прохода по лицу и удалено',
    removedNote:
      'Фото удалено из карточки и со всех терминалов. Карты и пин-код сотрудника на терминале действуют как обычно.',
    terminalCode: (code: string) => `Код терминала: ${code}`,
    /** Уведомление на любом экране. */
    noticeTitle: 'Фото не подошло для терминала',
    noticeMessage: (fio: string, deviceName: string, reason: string) =>
      `${fio}: устройство «${deviceName}» не приняло фото — ${reason}`,
    noticeRemovedTitle: 'Фото не подошло и удалено',
    noticeRemovedMessage: (fio: string, deviceName: string, reason: string) =>
      `${fio}: устройство «${deviceName}» не приняло фото — ${reason}. Фото удалено, загрузите другое.`,
    /** Отказов сразу много (первая заливка терминала) — одно уведомление вместо десятков. */
    noticeManyTitle: 'Терминалы не приняли фото',
    noticeManyMessage: (count: number) =>
      `Фото не подошло у ${count} ${pluralizeEmployeesGenitive(count)}. Загрузите им другие фото.`,
    openRejectedList: 'Показать сотрудников',
  },

  /** Шапка и сведения карточки сотрудника (шаг 70). */
  personaCard: {
    noPosition: 'Без должности',
    /** Кнопки шапки. */
    history: 'История',
    moreActions: 'Ещё действия',
    openPhoto: 'Открыть фото',
    /** Строка под шапкой: когда карточку создали и меняли. */
    meta: (createdAt: string, updatedAt: string) => `Создан ${createdAt} · изменён ${updatedAt}`,
  },

  /** Лента «История изменений» в карточке сотрудника (шаг 74). */
  personaHistory: {
    title: 'История изменений',
    empty: 'Изменений пока нет',
    loadMore: 'Показать ещё',
    /** Подписи полей — те же, что в форме сотрудника: оператор узнаёт поле по подписи. */
    fields: {
      lastName: 'Фамилия',
      firstName: 'Имя',
      middleName: 'Отчество',
      gender: 'Пол',
      personnelNumber: 'Табельный номер',
      department: 'Подразделение',
      position: 'Должность',
      accessGroup: 'Группа доступа',
      phone: 'Телефон',
      email: 'E-mail',
      telegram: 'Telegram',
      note: 'Примечание',
      validFrom: 'Доступ с',
      validUntil: 'Доступ по',
    } satisfies Record<PersonaHistoryField, string>,
    change: (before: string, after: string) => `${before} → ${after}`,
    /** Подписи Spoiler длинного примечания. */
    showMore: 'Показать полностью',
    showLess: 'Свернуть',
  },

  /** Ссылка на сотрудника в нотификации об ошибке по params.personaId (шаг 70). */
  notify: {
    openPersona: 'Открыть карточку сотрудника',
  },

  /** Уведомления по вкладке (шаг 196, ADR-0036): что сейчас поменял другой оператор. */
  liveNotices: {
    byActor: (name: string) => `Оператор: ${name}`,
    /** Пачка за секунду — одно уведомление: «12 изменений». */
    manyTitle: (count: number) => `${count} ${pluralizeChanges(count)}`,
    /** До трёх имён, остальные — числом: «Операторы: Петров, Сидоров и ещё 2». */
    manyBy: (names: readonly string[], rest: number) => {
      if (names.length === 1 && rest === 0) return `Оператор: ${names[0]}`;
      return rest > 0 ? `Операторы: ${names.join(', ')} и ещё ${rest}` : `Операторы: ${names.join(', ')}`;
    },
  },

  /** Плашки активного фильтра над списком сотрудников (шаг 64). */
  personaFilters: {
    removeDimension: 'Снять фильтр',
    /** Имя записи, которой уже нет в справочнике (удалили, пока ссылка лежала в закладках). */
    unknownItem: '(удалено)',
    departmentsSummary: (mode: FilterMode, names: readonly string[], withDescendants: boolean) =>
      `Подразделение: ${filterModeWord(mode)} ${joinFilterNames(names)}${withDescendants ? ' (с вложенными)' : ''}`,
    /** `withoutPosition` — выбрано «Без должности»; идёт первым, как и в списке выбора. */
    positionsSummary: (mode: FilterMode, names: readonly string[], withoutPosition: boolean) =>
      `Должность: ${filterModeWord(mode)} ${joinFilterNames(withoutPosition ? ['без должности', ...names] : names)}`,
    accessGroupsSummary: (mode: FilterMode, names: readonly string[]) =>
      `Группа доступа: ${filterModeWord(mode)} ${joinFilterNames(names)}`,
    validitySummary: (statuses: readonly ValidityStatus[]) =>
      `Срок доступа: ${statuses.map((status) => VALIDITY_SUMMARY_WORDS[status]).join(', ')}`,
    photoSummary: (statuses: readonly PhotoFilterStatus[]) =>
      `Фото: ${statuses.map((status) => PHOTO_SUMMARY_WORDS[status]).join(', ')}`,
  },

  /** Массовые операции над сотрудниками (шаги 76–77). */
  personaBulk: {
    /**
     * Что делает операция. Одна строка на обе стороны: сервер подставляет её
     * в событие persona.bulkUpdated, клиент — в подтверждение (шаг 77).
     */
    operationSummary: (summary: BulkOperationSummary): string => {
      switch (summary.kind) {
        case 'accessGroup':
          return `Смена группы доступа на «${summary.name}»`;
        case 'department':
          return `Перевод в подразделение «${summary.path}»`;
        case 'position':
          return summary.name === null ? 'Снятие должности' : `Смена должности на «${summary.name}»`;
        case 'validity':
          return 'Изменение срока доступа';
      }
    },

    // Страница «Массовое изменение» (шаг 77).
    title: 'Массовое изменение',
    openButton: 'Массовое изменение',
    whoTitle: 'Кого изменить',
    whatTitle: 'Что сделать',
    joinAnd: 'И',
    joinOr: 'ИЛИ',
    /** Отрицание в первой строке условий — начало фразы. */
    firstNegate: { positive: 'Обновить тех, у кого', negative: 'Обновить тех, у кого не' },
    nextNegate: { positive: 'у кого', negative: 'у кого не' },
    fields: {
      accessGroup: 'группа доступа',
      department: 'подразделение',
      position: 'должность',
      validity: 'срок доступа',
    } satisfies Record<BulkCondition['field'], string>,
    valuesPlaceholder: 'Выберите значения',
    withDescendants: 'С вложенными',
    noPosition: 'Без должности',
    validityStatus: {
      active: 'Действует',
      pending: 'Ещё не начался',
      expired: 'Истёк',
    } satisfies Record<ValidityStatus, string>,
    addCondition: '+ Добавить условие',
    removeCondition: 'Удалить условие',
    conditionsLimit: (max: number) => `Условий — не больше ${max}`,
    /**
     * Расшифровка условий. «И» связывает сильнее «ИЛИ»; скобки — только вокруг
     * группы из нескольких условий и только если групп больше одной.
     */
    selectionExplanation: (groups: ReadonlyArray<readonly BulkConditionText[]>): string => {
      const parts = groups.map((group) => {
        const text = group.map(describeBulkCondition).join(' и ');
        return groups.length > 1 && group.length > 1 ? `(${text})` : text;
      });
      return `Будут выбраны сотрудники, у которых: ${parts.join(' или ')}`;
    },

    operationLabel: 'Изменить',
    operations: {
      accessGroup: 'Сменить группу доступа',
      department: 'Перевести в подразделение',
      position: 'Сменить должность',
      validity: 'Изменить срок доступа',
      delete: 'Удалить сотрудников',
    } satisfies Record<BulkOperation['kind'], string>,
    deleteUnavailable: 'Удаление недоступно: нужно право «Удаление сотрудников»',
    targetAccessGroup: 'Новая группа доступа',
    targetDepartment: 'Новое подразделение',
    targetPosition: 'Новая должность',
    validFrom: 'Начало доступа',
    validUntil: 'Окончание доступа',
    dateModes: { keep: 'Не менять', set: 'Установить', clear: 'Без ограничения' },
    deleteWarningTitle: 'Сотрудники будут удалены',
    deleteWarning:
      'Сотрудники уйдут в удалённые. Их карты, автономера и пин-коды будут отозваны, фото сохранится. ' +
      'Восстанавливать придётся по одному.',

    previewButton: 'Показать, кого затронет',
    /** Подсказки к незаполненной фразе — пока она не собрана, запрос не строится вовсе. */
    conditionValuesMissing: 'Выберите значения в каждом условии',
    operationTargetMissing: 'Выберите, на что изменить',
    dateMissing: 'Укажите дату',
    stalePreview: 'Условия изменились — посмотрите предпросмотр ещё раз',
    updateTotals: (matched: number, affected: number, unchanged: number) =>
      `Подходят под условия: ${matched}. Изменятся: ${affected}. Уже с этим значением: ${unchanged}`,
    deleteTotals: (affected: number, revoked: { cards: number; plates: number; pins: number }) =>
      `Будут удалены: ${affected}. Будут отозваны карты — ${revoked.cards}, автономера — ${revoked.plates}, ` +
      `пин-коды — ${revoked.pins}`,
    conflictsTitle: (count: number) =>
      `Начало доступа окажется позже окончания у сотрудников: ${count}. Применить нельзя — измените срок или условия`,
    /** Даты — уже в виде ДД.ММ.ГГГГ. */
    conflictItem: (fio: string, validFrom: string, validUntil: string) => `${fio}: ${validFrom} — ${validUntil}`,
    more: (count: number) => `…и ещё ${count}`,
    nobody: 'Изменять некого',
    columns: { fio: 'ФИО', department: 'Подразделение', changes: 'Изменения' },
    applyButton: (count: number) => `Применить к ${count} ${pluralizeEmployeesDative(count)}`,
    confirmTitle: 'Подтвердите массовое изменение',
    confirmUpdate: (operation: string, count: number) => `${operation} — сотрудников: ${count}. Продолжить?`,
    confirmDeleteTitle: 'Удалить сотрудников?',
    confirmDelete: (count: number) =>
      `Будут удалены сотрудники: ${count}. Их карты, автономера и пин-коды сразу перестанут открывать двери, ` +
      'а восстанавливать удалённых придётся по одному. Продолжить?',
    confirmApply: 'Применить',
    confirmDeleteButton: 'Удалить',
    updated: (count: number) => `Изменено сотрудников: ${count}`,
    deleted: (count: number) => `Удалено сотрудников: ${count}`,
  },

  /** Удалённые сотрудники — просмотр и восстановление (шаг 78). */
  personaTrash: {
    title: 'Удалённые сотрудники',
    openButton: 'Удалённые',
    searchPlaceholder: 'ФИО или табельный номер',
    empty: 'Удалённых сотрудников нет',
    emptySearch: 'Никого не найдено',
    columnFio: 'ФИО',
    columnPersonnelNumber: 'Таб. номер',
    columnDepartment: 'Подразделение',
    columnDeletedAt: 'Удалён',
    columnDeletedBy: 'Кто удалил',
    restore: 'Восстановить',
    history: 'История',
    historyTitle: (fio: string) => `История: ${fio}`,
    confirmTitle: 'Восстановить сотрудника?',
    confirmMessage:
      'Сотрудник вернётся в список. Карты, автономера и пин-код были отозваны при удалении — ' +
      'их нужно выдать заново. Фото сохранилось',
    confirmButton: 'Восстановить',
    duplicateConfirm: 'Это другой человек, восстановить',
    restored: 'Сотрудник восстановлен',
    // ФИО — только в именительном падеже: «уже у {fio}» дало бы «уже у Петров Пётр».
    personnelNumberCleared: (number: string, ownerFio: string) =>
      `Табельный номер ${number} уже занят — владелец: ${ownerFio}. У восстановленного сотрудника он очищен`,
  },
  /** Раздел «Рассылки» (этап 5): экран — шаг 161; тексты сервера для аудита — внизу секции. */
  notifications: {
    title: 'Рассылки',
    subtitle: 'Сообщения о событиях системы в Telegram и на почту',
    tabRules: 'Правила',
    tabRecipients: 'Получатели',
    tabBot: 'Бот',
    tabMail: 'Почта',
    tabDeliveries: 'Отчёты по расписанию',
    tabLog: 'Журнал отправки',
    /** Состояние каналов доставки и «Отправить сейчас» (шаг 191). */
    delivery: {
      title: 'Доставка',
      queueEmpty: 'Очередь пуста',
      queuedSince: (count: number, time: string | null) =>
        `Отправляется: ${count}${time ? ` · самое старое — ${time}` : ''}`,
      pausedSince: (time: string | null) => (time ? `Нет связи с ${time}` : 'Нет связи'),
      inQueue: (count: number) => `В очереди: ${count}`,
      nextAttempt: (time: string) => `следующая попытка в ${time}`,
      retryNow: 'Отправить сейчас',
      keepsTrying: 'Сообщения не пропадут: система повторяет сама и отправит всё, как только связь вернётся',
      retryOk: (count: number) =>
        count > 0 ? `Связь есть — отправляем ${count} ${pluralizeMessages(count)}` : 'Связь есть, очередь пуста',
      retryFailed: (reason: string) => `Связи по-прежнему нет: ${reason}`,
      /** Строка над плашками журнала: «Telegram: нет связи с 14:02, ждут 37». */
      logPaused: (channel: string, time: string | null, count: number) =>
        `${channel}: нет связи${time ? ` с ${time}` : ''}, ${pluralForm(count, 'ждёт', 'ждут', 'ждут')} ${count}`,
    },
    /** Вкладка «Отчёты по расписанию» и шторка рассылки (шаг 167). */
    deliveries: {
      create: 'Новая рассылка',
      columnName: 'Название',
      columnReport: 'Отчёт',
      columnWhen: 'Когда',
      columnWho: 'Кому',
      columnNext: 'Следующая',
      columnLast: 'Прошлая',
      columnEnabled: 'Включено',
      runNow: 'Отправить сейчас',
      runQueued: 'Отчёт формируется и будет отправлен — итог появится в журнале отправки',
      runNeedsSave: 'Сначала сохраните изменения',
      edit: 'Изменить',
      delete: 'Удалить',
      enabledLabel: (name: string) => `Рассылка «${name}» включена`,
      empty: 'Отчётов по расписанию пока нет',
      emptyHint:
        'Например: «Каждое утро в 9:30 — кто не пришёл» директору или «1-го числа — табель за прошлый месяц» бухгалтерии',
      lastOk: 'отправлено',
      lastFailed: 'ошибка',
      lastSkipped: 'пропущено: сервер был выключен',
      lastNever: 'ещё не было',
      nextOff: 'выключена',
      ownerHint: (name: string) => `Отчёт строится с правами владельца: ${name}`,
      created: 'Рассылка создана',
      updated: 'Рассылка сохранена',
      deleted: 'Рассылка удалена',
      toggled: (enabled: boolean) => (enabled ? 'Рассылка включена' : 'Рассылка выключена'),
      confirmDeleteTitle: 'Удалить рассылку?',
      confirmDeleteMessage: (name: string) => `Рассылка «${name}» будет удалена — отчёт по ней перестанет приходить.`,
      /** Шторка рассылки. */
      drawerNew: 'Новая рассылка',
      drawerSubtitle: 'Какой отчёт, когда и кому присылать',
      sectionName: 'Название',
      namePlaceholder: 'Например, «Не пришли — директору»',
      sectionReport: 'Отчёт',
      preset: 'Сохранённый отчёт',
      presetPlaceholder: 'Выберите отчёт',
      presetRequired: 'Выберите отчёт',
      presetHint: 'Отчёт строится с вашими правами на момент отправки',
      noPresets: 'Сохранённых отчётов пока нет.',
      noPresetsLink: 'Сохраните отчёт на экране «Отчёты»',
      foreignOwner: (name: string) =>
        `Владелец рассылки — ${name}: отчёт строится с правами владельца. Чтобы изменить рассылку, выберите свой ` +
        'сохранённый отчёт — рассылка перейдёт к вам и будет строиться с вашими правами.',
      sectionWhen: 'Когда',
      frequency: 'Частота',
      frequencyDaily: 'По дням недели',
      frequencyMonthly: 'Раз в месяц',
      weekdays: 'Дни недели',
      weekdaysWorking: 'Будни',
      weekdaysAll: 'Каждый день',
      weekdaysRequired: 'Выберите хотя бы один день недели',
      dayOfMonth: 'День месяца',
      dayOfMonthHint: '29–31 бывают не в каждом месяце',
      time: 'Время',
      timeHint: 'По часам сервера',
      sectionFormat: 'Что прислать',
      formats: {
        both: {
          title: 'PDF и сводка (рекомендуется)',
          description: 'Документ с номером и QR-кодом, в подписи — главные цифры',
        },
        pdf: { title: 'Только PDF', description: 'Документ с номером и QR-кодом, без сводки' },
        summary: {
          title: 'Только сводка в тексте',
          description: 'Главные цифры и первые строки отчёта сообщением, без документа',
        },
      },
      sectionRecipients: 'Кому',
      recipients: 'Получатели',
      recipientsPlaceholder: 'Выберите получателей',
      emailPdfHint: 'Почтой придёт PDF вложением',
      /**
       * Когда уходит рассылка: «по будням в 09:30», «каждый день в 09:30»,
       * «пн, ср, пт в 09:30», «1-го числа в 08:00».
       */
      deliveryWhen: (p: {
        frequency: 'daily' | 'monthly';
        weekdays: readonly number[];
        dayOfMonth: number | null;
        time: string;
      }): string => {
        if (p.frequency === 'monthly') return `${p.dayOfMonth ?? '?'}-го числа в ${p.time}`;
        const days = [...p.weekdays].sort((a, b) => a - b).join(',');
        if (days === '') return '—';
        if (days === '1,2,3,4,5,6,7') return `каждый день в ${p.time}`;
        if (days === '1,2,3,4,5') return `по будням в ${p.time}`;
        if (days === '6,7') return `по выходным в ${p.time}`;
        const short = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
        return `${[...p.weekdays].sort((a, b) => a - b).map((day) => short[day - 1]).join(', ')} в ${p.time}`;
      },
      /**
       * Момент запуска относительно «сейчас» (местное время браузера):
       * «сегодня в 09:30», «завтра в 09:30», «вчера в 09:30», «пт, 24 октября в 09:30».
       */
      nextRunLabel: (at: Date, now: Date = new Date()): string => {
        const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
        const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
        const days = Math.round((dayStart(at) - dayStart(now)) / 86_400_000);
        if (days === 0) return `сегодня в ${time}`;
        if (days === 1) return `завтра в ${time}`;
        if (days === -1) return `вчера в ${time}`;
        const date = at.toLocaleDateString('ru-RU', {
          weekday: 'short',
          day: 'numeric',
          month: 'long',
          ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
        });
        return `${date} в ${time}`;
      },
    },
    /** Вкладка «Журнал отправки» (шаг 167). */
    log: {
      statSent: 'Отправлено',
      statQueued: 'В очереди',
      statFailed: 'Ошибок',
      statDropped: 'Выброшено',
      statsHint:
        'Счётчики — с запуска сервера. Журнал хранится в памяти: после перезапуска сервера начинается заново. ' +
        'Неотправленные сообщения хранятся в базе и переживают перезапуск сервера',
      onlyErrors: 'Только ошибки',
      search: 'Поиск по получателю',
      columnTime: 'Время',
      columnRecipient: 'Получатель',
      columnSource: 'Источник',
      columnWhat: 'Что',
      columnOutcome: 'Итог',
      columnReason: 'Причина',
      /** Источник «правило» — в записи только имя правила. */
      ruleSource: (name: string) => `Правило «${name}»`,
      outcomes: {
        sent: 'отправлено',
        retrying: 'повтор',
        dropped: 'не отправлено',
        failed: 'ошибка',
      },
      empty: 'Журнал пуст',
      emptyHint: 'Здесь появится каждое сообщение, которое сервер отправил или не смог отправить',
      notFound: 'Ничего не найдено',
      /** Причины очереди и канала по коду записи (`DeliveryErrorCode`); код из `ERROR_CATALOG` — его шаблоном. */
      reasons: {
        recipientInactive: 'получатель не подключён',
        channelNotConfigured: 'канал не настроен',
        channelOff: 'бот выключен или не настроен',
        channelUnavailable: 'нет связи с сервером канала',
        overflow: 'перегрузка — сообщение пропущено',
        overloaded: 'очередь переполнена — сообщение пропущено',
        recipientGone: 'получатель отключился — сообщение пропущено',
        shutdown: 'сервер остановлен',
        duplicate: 'уже отправлено по другому правилу',
        noDoorOutcome: 'проход по датчику не подтвердился',
        clockUntrusted: 'отложено: часы сервера не подтверждены',
        noChat: 'чат не подключён',
        // Почта (шаг 170).
        mailOff: 'почта выключена или не настроена',
        noAddress: 'адрес почты не задан',
        auth: 'почтовый сервер не принял логин или пароль',
        certificate: 'сертификат почтового сервера не принят',
      } as Record<string, string>,
      /** Коды ответа канала — у Telegram и почты одни и те же коды значат разное (шаг 171). */
      channelReasons: {
        telegram: {
          network: 'нет связи с Telegram',
          timeout: 'Telegram не ответил вовремя',
          '400': 'Telegram отклонил сообщение',
          '401': 'токен бота отозван',
          '403': 'бот заблокирован',
          '429': 'слишком частые сообщения — повтор позже',
        } as Record<string, string>,
        email: {
          network: 'нет связи с почтовым сервером',
          timeout: 'почтовый сервер не ответил вовремя',
          '530': 'почтовый сервер не принял логин или пароль',
          '534': 'почтовый сервер не принял логин или пароль',
          '535': 'почтовый сервер не принял логин или пароль',
          '550': 'почтовый сервер ответил, что такого адреса нет',
          '551': 'почтовый сервер ответил, что такого адреса нет',
          '552': 'письмо слишком большое для ящика получателя',
          '553': 'адрес не принят почтовым сервером',
        } as Record<string, string>,
      },
      /**
       * Код без своего текста: Telegram 5xx — «сбой Telegram»; почта 4xx — временный
       * отказ, 5xx — письмо отклонено; прочее — «ошибка N».
       */
      unknownReason: (code: string, channel: 'telegram' | 'email' | null = 'telegram'): string => {
        if (channel === 'email') {
          if (/^4\d\d$/.test(code)) return `почтовый сервер временно не принимает письма (${code})`;
          if (/^5\d\d$/.test(code)) return `почтовый сервер отклонил письмо (${code})`;
          return `ошибка ${code}`;
        }
        return /^5\d\d$/.test(code) ? `сбой на стороне Telegram (${code})` : `ошибка ${code}`;
      },
      columnChannel: 'Канал',
      channelFilter: 'Канал',
      channelAll: 'Все каналы',
      /** Разбивка счётчика плашки по каналам: «Telegram 12 · почта 3». */
      channelBreakdown: (telegram: number, email: number): string => `Telegram ${telegram} · почта ${email}`,
    },
    /** Вкладка «Правила» и редактор правила (шаг 165). */
    rules: {
      create: 'Новое правило',
      /** Меню шаблонов (шаг 168): название правила и события заполнены, получатели — нет. */
      fromTemplate: 'Из шаблона',
      templates: {
        fire: 'Пожарная тревога — эвакуационный список',
        offline: 'Терминалы не на связи',
        logins: 'Безопасность входа',
        server: 'Проблемы сервера',
        arrivals: 'Приход и уход сотрудника',
        intercom: 'Вызовы домофона — охране',
      },
      columnName: 'Название',
      columnWhat: 'Что',
      columnWho: 'Кому',
      columnWhen: 'Когда',
      columnEnabled: 'Включено',
      always: 'всегда',
      more: (count: number) => `+${count}`,
      edit: 'Изменить',
      delete: 'Удалить',
      enabledLabel: (name: string) => `Правило «${name}» включено`,
      empty: 'Правил пока нет',
      emptyHint:
        'Правило решает, о чём и кому сообщать. Например: «Сообщать директору, когда приходят руководители», ' +
        '«Тревоги дверей — в группу охраны»',
      botNotReady: 'Ни бот, ни почта не настроены или выключены — сообщения по правилам не уйдут.',
      botNotReadyLink: 'Настроить бота',
      noActiveRecipients: 'Нет ни одного подключённого получателя — сообщения по правилам некому отправить.',
      noActiveRecipientsLink: 'К получателям',
      /** Статус получателя в подсказке у серого имени. */
      recipientStatus: (status: string, channel: 'telegram' | 'email' = 'telegram'): string =>
        channel === 'email' && status === 'blocked'
          ? 'адреса нет на сервере'
          : ((
          {
            unlinked: 'не подключён',
            pendingLink: 'ждёт входа по ссылке',
            pendingConfirm: 'ждёт подтверждения',
            pendingCode: 'ждёт кода из письма',
            active: 'активен',
            blocked: 'заблокировал бота',
            left: 'рассылка остановлена',
          } as Record<string, string>
        )[status] ?? status),
      created: 'Правило создано',
      updated: 'Правило сохранено',
      deleted: 'Правило удалено',
      toggled: (enabled: boolean) => (enabled ? 'Правило включено' : 'Правило выключено'),
      confirmDeleteTitle: 'Удалить правило?',
      confirmDeleteMessage: (name: string) => `Правило «${name}» будет удалено — сообщения по нему перестанут приходить.`,
      /** Шторка редактора. */
      drawerNew: 'Новое правило',
      drawerSubtitle: 'Что случилось, о ком и где, когда и кому сообщить',
      sectionName: 'Название',
      namePlaceholder: 'Например, «Приходы руководителей»',
      sectionWhat: 'Что случилось',
      kind: 'Вид событий',
      triggers: 'События',
      needPermission: (permission: string) => `Нужно право «${permission}»`,
      incompatible: 'Не сочетается с выбранными: у этого события другие фильтры',
      personFiltersReset: 'Фильтры сотрудников сброшены',
      sectionScope: 'О ком и где',
      personas: 'Сотрудники',
      departments: 'Подразделения',
      departmentsHint: 'Включая вложенные',
      devices: 'Двери',
      territories: 'Зоны',
      territoriesHint: 'Откуда или куда прошёл',
      territoriesCallHint: 'Где стоит терминал, с которого вызов',
      numbers: 'Номера домофона',
      numbersHint: 'Только для вызовов: на какой номер звонят',
      numberOption: (number: string, name: string): string => `${number} — ${name}`,
      anyPlaceholder: 'Любые',
      sectionWhen: 'Когда',
      whenAlways: 'Всегда',
      whenSchedule: 'Только по расписанию',
      schedule: 'Расписание',
      scheduleHint: 'Например, ночью и в выходные — расписание из справочника «Расписания»',
      schedulePlaceholder: 'Выберите расписание',
      scheduleRequired: 'Выберите расписание',
      sectionOffline: 'Терминал не на связи',
      offlineMinutes: 'Сообщать, если нет связи дольше, мин',
      sectionPhoto: 'Кадр с камеры',
      attachPhoto: 'Прикладывать кадр с камеры',
      photoWarning: 'Кадр уйдёт на серверы Telegram и будет храниться там. Включайте, только если это допустимо на объекте.',
      sectionRecipients: 'Кому',
      recipients: 'Получатели',
      recipientsPlaceholder: 'Выберите получателей',
      groupHint: 'Сообщения в группу увидят все участники группы',
      /** Блок «Письма» (шаг 171): только если среди получателей есть почта. */
      emailMode: {
        title: 'Письма',
        immediate: 'Сразу',
        digest: 'Сводкой',
        every: 'Как часто',
        everyMinutes: (minutes: number): string => `раз в ${minutes} минут`,
        digestHint: 'Сводка — одно письмо со всеми событиями за период; удобно для проходов',
        alwaysImmediateHint: 'Пожарная тревога и вызовы домофона приходят сразу всегда',
        immediateHint: 'Письмо на каждое событие',
      },
      previewChannel: 'Канал предпросмотра',
      previewTelegram: 'Telegram',
      previewEmail: 'Письмо',
      previewSubject: 'Тема',
      sectionPreview: 'Как будет выглядеть',
      previewFor: (trigger: string) => `Пример для события «${trigger}»`,
      previewEmpty: 'Выберите событие — здесь появится пример сообщения',
      sendTest: 'Отправить тест',
      testSent: 'Тестовое сообщение поставлено в очередь всем получателям правила',
      testNeedsSave: 'Сначала сохраните изменения',
      /**
       * Итог раздела «О ком и где» фразой: «Все сотрудники подразделения «Склад»
       * на любых дверях». Пустой фильтр — «любые». ФИО — в именительном падеже.
       */
      scopeSummary: (p: {
        withPeople: boolean;
        personas: readonly string[];
        departments: readonly string[];
        devices: readonly string[];
        territories: readonly string[];
        /** Зона — где стоит терминал (вызовы, шаг 180), а не откуда или куда прошёл. */
        territoryOfDevice?: boolean;
      }): string => {
        const list = (names: readonly string[], quote: boolean) => {
          const shown = names.slice(0, 3).map((name) => (quote ? `«${name}»` : name));
          return names.length > 3 ? `${shown.join(', ')} и ещё ${names.length - 3}` : shown.join(', ');
        };
        const where = [
          p.devices.length === 0
            ? 'на любых дверях'
            : `${p.devices.length === 1 ? 'на двери' : 'на дверях'} ${list(p.devices, true)}`,
          p.territories.length === 0
            ? null
            : `${p.territories.length === 1 ? 'в зоне' : 'в зонах'} ${list(p.territories, true)}${p.territoryOfDevice ? '' : ' (откуда или куда)'}`,
        ]
          .filter(Boolean)
          .join(' ');
        if (!p.withPeople) return where.charAt(0).toUpperCase() + where.slice(1);
        // Оба фильтра сразу — пересечение: сотрудник из списка и из подразделения.
        const departments =
          p.departments.length === 0
            ? null
            : `${p.departments.length === 1 ? 'подразделения' : 'подразделений'} ${list(p.departments, true)}`;
        const people =
          p.personas.length > 0
            ? `${p.personas.length === 1 ? 'Сотрудник' : 'Сотрудники'} ${list(p.personas, false)}${
                departments ? ` из ${departments}` : ''
              }`
            : `Все сотрудники${departments ? ` ${departments}` : ''}`;
        return `${people} ${where}`;
      },
    },
    /** Вкладка «Бот». */
    bot: {
      cardTitle: 'Telegram-бот',
      statusOk: (username: string | null) => (username ? `на связи · @${username}` : 'на связи'),
      statusError: (reason: string) => `нет связи · ${reason}`,
      statusKeyMismatch: 'нужно ввести токен заново',
      statusOff: 'выключен',
      /** Код последней ошибки Bot API словами (`TelegramBotErrorCode`). */
      errorReason: (code: number | 'network' | 'timeout' | null): string => {
        if (code === 'network') return 'нет сети или прокси недоступен';
        if (code === 'timeout') return 'Telegram не ответил вовремя';
        if (code === 401) return 'токен отозван';
        if (code === 404) return 'токен не найден';
        if (code === 409) return 'бота опрашивает другой сервер';
        if (code === 429) return 'слишком частые запросы';
        if (code === null) return 'причина неизвестна';
        return `ошибка ${code}`;
      },
      token: 'Токен бота',
      tokenReplace: 'Заменить токен',
      tokenSet: 'Токен задан',
      tokenHint: 'Получите у @BotFather. Токен хранится зашифрованным и больше не показывается',
      tokenReplaceHint: 'Оставьте пустым, чтобы не менять',
      useProxy: 'Через прокси',
      proxyUrl: 'Адрес прокси',
      proxyPlaceholder: 'http://логин:пароль@host:port',
      proxyHint: 'Если Telegram недоступен из сети объекта',
      proxySetHint: 'Адрес задан и не показывается. Оставьте пустым, чтобы не менять',
      enabled: 'Включён',
      check: 'Проверить связь',
      saved: 'Настройки бота сохранены',
      checkOk: 'Связь с Telegram есть',
      checkFailed: (reason: string) => `Нет связи с Telegram: ${reason}`,
      lastOkAt: (when: string) => `Последний удачный обмен: ${when}`,
      howToTitle: 'Как создать бота',
      howToSteps: [
        'Откройте в Telegram @BotFather и нажмите «Запустить».',
        'Отправьте команду /newbot, придумайте боту имя и адрес, оканчивающийся на bot.',
        'Скопируйте токен из ответа BotFather и вставьте его в поле «Токен бота».',
      ],
    },
    /** Вкладка «Почта» и окно кода получателя-почты (шаг 171). */
    mail: {
      cardTitle: 'Почтовый сервер',
      statusOk: (from: string | null) => (from ? `работает · ${from}` : 'работает'),
      statusUnreachable: 'нет связи',
      statusAuthFailed: 'отказ входа',
      statusKeyMismatch: 'нужно ввести пароль заново',
      statusOff: 'выключено',
      /** Пояснение к красному статусу по коду последней ошибки (`MailErrorCode`). */
      errorReason: (code: number | 'network' | 'timeout' | 'certificate' | null): string => {
        if (code === 'network') return 'сервер не найден или не отвечает';
        if (code === 'timeout') return 'сервер не ответил вовремя';
        if (code === 'certificate') return 'сертификат сервера не принят';
        if (code === 530 || code === 534 || code === 535) return 'логин или пароль не приняты';
        if (code === null) return 'причина неизвестна';
        return `ошибка ${code}`;
      },
      provider: 'Почтовая служба',
      providers: { yandex: 'Яндекс', mailru: 'Mail.ru', gmail: 'Gmail', custom: 'Свой сервер' },
      /** Предустановки служб: поля остаются редактируемыми. */
      presets: {
        yandex: { host: 'smtp.yandex.ru', port: 465, security: 'tls' },
        mailru: { host: 'smtp.mail.ru', port: 465, security: 'tls' },
        gmail: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
      },
      host: 'Сервер',
      hostPlaceholder: 'smtp.company.ru',
      port: 'Порт',
      security: 'Защита',
      securityTls: 'TLS',
      securityStarttls: 'STARTTLS',
      securityNone: 'Без шифрования',
      securityNoneHint: 'Только для почтового сервера в сети объекта',
      username: 'Логин',
      usernamePlaceholder: 'robot@company.ru',
      usernameHint: 'Обычно — адрес ящика. Пусто — вход без пароля (почтовый сервер в сети организации)',
      password: 'Пароль',
      passwordSet: 'Пароль задан',
      passwordReplace: 'Заменить пароль',
      passwordReplaceHint: 'Оставьте пустым, чтобы не менять',
      passwordHint: 'Хранится зашифрованным и больше не показывается',
      appPasswordTitle: 'Нужен пароль приложения, а не пароль от почты',
      appPasswordHowTo: {
        yandex:
          'Яндекс ID → «Безопасность» → «Пароли приложений» → «Почта»: создайте пароль и вставьте его сюда. ' +
          'В настройках почты («Почтовые программы») должен быть разрешён доступ по IMAP с паролями приложений.',
        mailru:
          'Mail ID → «Безопасность» → «Пароли для внешних приложений»: создайте пароль с доступом «Почта» и ' +
          'вставьте его сюда.',
        gmail:
          'Аккаунт Google → «Безопасность»: включите двухэтапную аутентификацию, затем «Пароли приложений» — ' +
          'создайте пароль из 16 букв и вставьте его сюда.',
      },
      fromAddress: 'Адрес отправителя',
      fromAddressHint: 'У Яндекса, Mail.ru и Gmail — тот же адрес, что и логин',
      fromName: 'Имя отправителя',
      fromNamePlaceholder: 'СКУД «Рефлекс» — Склад №3',
      maxPerHour: 'Не больше писем в час',
      maxPerHourHint: 'У бесплатных ящиков есть дневные лимиты',
      allowSelfSigned: 'Доверять самоподписанному сертификату',
      selfSignedWarning:
        'Сервер не будет проверяться: письма и пароль может перехватить тот, кто встанет между сервером СКУД и ' +
        'почтовым сервером. Включайте, только если почтовый сервер — в сети объекта и сертификат у него свой.',
      enabled: 'Включено',
      check: 'Проверить вход',
      checkOk: 'Вход на почтовый сервер выполнен',
      checkFailed: (reason: string) => `Почтовый сервер: ${reason}`,
      sendTest: 'Отправить проверочное письмо…',
      saved: 'Настройки почты сохранены',
      lastOkAt: (when: string) => `Последний удачный обмен: ${when}`,
      /** Окно проверочного письма. */
      testTitle: 'Проверочное письмо',
      testTo: 'Кому',
      testHint: 'Письмо уйдёт сразу, мимо получателей. Не больше 5 писем в час',
      testSend: 'Отправить',
      testSent: (to: string) => `Письмо отправлено на ${to} — проверьте ящик и папку «Спам»`,
      /** «ivan@company.ru» → «i***@company.ru»: адрес в окне кода, чтобы не читать его вслух целиком. */
      maskEmail: (address: string): string => {
        const at = address.lastIndexOf('@');
        if (at <= 0) return address;
        return `${address.charAt(0)}***${address.slice(at)}`;
      },
      /** Окно получателя-почты. */
      name: 'Имя',
      namePlaceholder: 'Например, «Директор» или «Бухгалтерия»',
      email: 'Адрес почты',
      emailPlaceholder: 'ivan@company.ru',
      sendCode: 'Отправить код',
      changeEmailTitle: (name: string) => `Сменить адрес: ${name}`,
      newEmail: 'Новый адрес',
      changeEmailHint: 'На новый адрес уйдёт письмо с кодом; до ввода кода рассылка на почту приостановится',
      codeTitle: (name: string) => `Код подтверждения: ${name}`,
      codeSentTo: (masked: string) => `Код отправлен на ${masked}`,
      code: 'Код из письма',
      codeHint: 'Попросите получателя назвать код из письма. Письмо может попасть в «Спам»',
      attemptsLeft: (count: number): string => `Осталось попыток: ${count}`,
      verify: 'Подтвердить',
      resend: 'Отправить ещё раз',
      resendIn: (seconds: number): string => `Отправить ещё раз через ${seconds} с`,
      codeResent: 'Новый код отправлен',
      verified: 'Адрес подтверждён — письма будут приходить на него',
    },
    /** Вкладка «Получатели». */
    recipients: {
      add: 'Добавить получателя',
      botRequired: 'Сначала подключите бота',
      mailRequired: 'Сначала настройте почту',
      channelRequired: 'Сначала подключите бота или настройте почту',
      empty: 'Получателей пока нет',
      emptyHint: 'Добавьте получателя: в Telegram он подключится по QR-коду, на почту — по коду из письма',
      columnName: 'Имя',
      columnChannel: 'Канал',
      channelTelegram: 'Telegram',
      channelEmail: 'Почта',
      columnKind: 'Вид',
      columnTarget: 'Куда',
      changeEmail: 'Сменить адрес',
      sendCode: 'Отправить код',
      sendTestEmail: 'Отправить проверочное письмо',
      columnStatus: 'Статус',
      columnOperator: 'Оператор',
      columnUsage: 'Используется',
      kindPrivate: 'личный',
      kindGroup: 'группа',
      statusUnlinked: 'не подключён',
      statusPendingLink: (seconds: number) =>
        seconds > 0 ? `ждёт входа по ссылке · ещё ${Math.ceil(seconds / 60)} мин` : 'ссылка устарела',
      statusPendingConfirm: 'ждёт подтверждения',
      statusPendingCode: 'ждёт код',
      statusEmailGone: 'адреса нет на сервере',
      statusActive: 'активен',
      statusBlocked: 'заблокировал бота',
      statusLeft: 'бот исключён из группы',
      statusLeftPrivate: 'рассылка остановлена',
      confirm: 'Подтвердить',
      reject: 'Отклонить',
      edit: 'Изменить',
      newLink: 'Новая ссылка',
      sendTest: 'Отправить проверочное сообщение',
      testQueued: 'Отправлено в очередь — проверьте журнал отправки',
      delete: 'Удалить',
      confirmed: 'Получатель подключён',
      rejected: 'Подключение отклонено',
      updated: 'Получатель изменён',
      deleted: 'Получатель удалён',
      editTitle: 'Изменить получателя',
      confirmDeleteTitle: 'Удалить получателя?',
      confirmDeleteMessage: (name: string, rules: number, deliveries: number): string =>
        rules + deliveries === 0
          ? `Получатель «${name}» будет удалён.`
          : `Получатель «${name}» будет удалён и убран из ${recipientUsageList(rules, deliveries, 'genitive')}.`,
    },
    /** «3 правила, 1 рассылка» — где получатель используется; нигде — прочерк. */
    recipientUsage: (rules: number, deliveries: number): string =>
      rules + deliveries === 0 ? '—' : recipientUsageList(rules, deliveries, 'nominative'),
    /** Окно «Добавить получателя» / «Новая ссылка». */
    linkModal: {
      createTitle: 'Добавить получателя',
      /** Шаг 1 окна (шаг 171): канал. */
      channel: 'Канал',
      channelTelegramTitle: 'Telegram',
      channelTelegramDescription: 'Личный чат или группа',
      channelEmailTitle: 'Почта',
      channelEmailDescription: 'На адрес',
      newLinkTitle: (name: string) => `Новая ссылка: ${name}`,
      name: 'Имя',
      namePlaceholder: 'Например, «Директор» или «Охрана — группа»',
      kind: 'Куда отправлять',
      kindPrivateTitle: 'Личный чат',
      kindPrivateDescription: 'Сообщения одному человеку',
      kindGroupTitle: 'Группа',
      kindGroupDescription: 'Видят все участники группы',
      user: 'Это оператор системы',
      userPlaceholder: 'Не выбран',
      userHint: 'Необязательно: отметка для удобства, права оператора это не меняет',
      groupWarning: 'Всё, что придёт в группу, увидят все её участники',
      createLink: 'Создать ссылку',
      newLinkWarning: 'Прежний чат будет отвязан: рассылка в него прекратится, пока по новой ссылке не подключатся снова',
      issueLink: 'Выдать ссылку',
      linkLabel: 'Ссылка подключения',
      copy: 'Скопировать',
      copied: 'Скопировано',
      expiresIn: 'Ссылка действует ещё',
      instructionPrivate: 'Откройте ссылку на телефоне и нажмите «Запустить»',
      instructionGroup: 'Откройте ссылку, выберите группу и добавьте бота',
      waiting: 'Ждём, когда по ссылке подключатся…',
      connected: (chat: string) => `Подключился: ${chat}`,
      expired: 'Ссылка устарела',
      createNew: 'Создать новую',
      active: 'Получатель подключён — сообщения будут приходить в этот чат',
      done: 'Готово',
      close: 'Закрыть',
    },
    /** Обратный отсчёт срока ссылки: «14:32». */
    linkExpiresIn: (seconds: number): string => {
      const total = Math.max(0, Math.floor(seconds));
      return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    },
    /** Чат из Telegram для экрана: «Иван Петров (@ivpetrov)». */
    telegramChat: (title: string | null, username: string | null): string =>
      [title, username ? `(@${username})` : null].filter(Boolean).join(' ') || '—',
    /** {changes} аудита `telegram.botSaved` (шаг 159): только признаки, без токена и адреса прокси. */
    botSavedSummary: (p: { enabled: boolean; tokenChanged: boolean; proxyConfigured: boolean }): string =>
      [
        p.enabled ? 'бот включён' : 'бот выключен',
        p.tokenChanged ? 'токен заменён' : 'токен прежний',
        p.proxyConfigured ? 'через прокси' : 'без прокси',
      ].join(', '),
    /** {changes} аудита `mail.settingsSaved` (шаг 169): без пароля — только сменён ли он. */
    mailSavedSummary: (p: {
      enabled: boolean;
      host: string;
      port: number;
      fromAddress: string;
      passwordChanged: boolean;
    }): string =>
      [
        p.enabled ? 'почта включена' : 'почта выключена',
        `сервер ${p.host}:${p.port}`,
        `отправитель ${p.fromAddress}`,
        p.passwordChanged ? 'пароль заменён' : 'пароль прежний',
      ].join(', '),
    /** {state} аудита `notificationRule.toggled` (шаг 163). */
    ruleEnabledState: (enabled: boolean): string => (enabled ? 'включено' : 'выключено'),
    /** {chat} аудита получателя (шаг 160): имя из Telegram и @username, если есть. */
    telegramChatLabel: (title: string | null, username: string | null): string =>
      [title ? `«${title}»` : null, username ? `(@${username})` : null].filter(Boolean).join(' ') || 'без имени',
    /** {reason} аудита `notificationRecipient.lost`. */
    recipientLostReasons: {
      blocked: 'пользователь заблокировал бота',
      left: 'бота исключили из группы',
      stopped: 'в чате отправлена команда /stop',
      /** Почта (шаг 170): сервер ответил «такого адреса нет» (550/551/553). */
      emailGone: 'почтовый сервер ответил, что такого адреса нет',
    },
    /** {chat} аудита `notificationRecipient.confirmed`: чат Telegram или адрес почты (шаг 170). */
    confirmedTarget: {
      telegram: (chat: string): string => `чата Telegram ${chat}`,
      email: (email: string): string => `адреса ${email}`,
    },
  },

  // --- Домофония (этап 6) ---
  intercom: {
    /** {state} ошибки `intercom.deviceUnavailable` у непринятого устройства (шаг 175); остальные — `devices.states`. */
    stateNotAdopted: 'Не принято',
    /** Диагностика устройства (шаг 213): регистрация терминала на SIP-станции. */
    sipRegisteredUntil: (time: string) => `SIP: зарегистрирован до ${time}`,
    sipNotRegistered: 'нет регистрации',
    sipNotListening: 'SIP: станция не слушает',
    /** Диагностика устройства (шаг 214): справочник номеров на терминале. */
    phonebookMatches: (count: number) => `Номеров на терминале: ${count} (совпадает)`,
    phonebookUnchecked: 'Номеров на терминале: не проверялись',
    phonebookDiffers: 'Номеров на терминале: не совпадает',
    /** {reason} записи `intercom.talkEnded` (шаг 176). */
    talkEndReasons: {
      operator: 'завершил оператор',
      silence: 'нет звука от оператора',
      timeLimit: 'истёк предел времени разговора',
      mediaClosed: 'оператор закрыл видео',
      loggedOut: 'сессия оператора закрыта',
      permissions: 'изменились права оператора',
      deviceOffline: 'устройство недоступно',
      deviceDropped: 'устройство прервало звук',
      shutdown: 'остановка сервера',
      mediaLost: 'связь с терминалом потеряна',
    } satisfies Record<IntercomTalkEndReason, string>,
    /** {recipients} записи `intercom.callMissed`, когда активных адресатов не осталось. */
    callNoRecipients: '—',
    /** {reason} записи `intercom.callMissed` (шаг 215). */
    callMissReasons: {
      noAnswer: 'никто не ответил',
      unavailable: 'никого нет в сети',
      allDeclined: 'все отклонили',
      cancelled: 'посетитель положил трубку',
    } satisfies Record<IntercomCallMissReason, string>,
    /** Пропущенные вызовы на главной (шаг 217). */
    missed: {
      title: 'Пропущенные вызовы',
      /** Причина для адресата: `unavailable` — про него самого. */
      reasons: {
        noAnswer: 'никто не ответил',
        unavailable: 'вы были не в сети',
        allDeclined: 'все отклонили',
        cancelled: 'посетитель положил трубку',
      } satisfies Record<IntercomCallMissReason, string>,
      ringSeconds: (seconds: number): string => `звонил ${Math.max(0, Math.round(seconds))} с`,
      /** «Вход в цех» → 5 Начальник производства. Номера нет — у «Центра» не был назначен. */
      route: (device: string, number: string, name: string): string =>
        number === '' ? `«${device}» → номер не назначен` : `«${device}» → ${number} ${name}`,
      snapshot: 'Снимок звонящего',
      noSnapshot: 'Без снимка',
      video: 'Видео',
    },
    /** {who} записи `intercom.callEnded`, когда трубку положил ответивший. Имя — именительный падеж. */
    callHungUpByOperator: (name: string): string => `трубку положил ${name}`,
    /** {who} записи `intercom.callEnded`, когда трубку положил посетитель. */
    callHungUpByVisitor: 'трубку положил посетитель',
    /** {who} записи `intercom.callEnded`, когда терминал не прислал ACK на ответ. */
    callHungUpByTimeout: 'терминал не подтвердил разговор',
    /** {duration} записи `intercom.talkEnded`: «45 с», «1 мин 05 с». */
    talkDuration: (seconds: number): string => {
      const whole = Math.max(0, Math.round(seconds));
      const minutes = Math.floor(whole / 60);
      const rest = whole % 60;
      return minutes === 0 ? `${rest} с` : `${minutes} мин ${String(rest).padStart(2, '0')} с`;
    },
    /** {changes} записи `intercom.numberUpdated` (шаг 211). */
    numberChangeSummary: (p: { renamed: boolean; recipients: boolean; door: boolean; scope: boolean }): string => {
      const parts = [
        p.renamed ? 'номер или название' : null,
        p.recipients ? 'адресаты' : null,
        p.door ? 'открытие двери' : null,
        p.scope ? 'откуда можно набрать' : null,
      ].filter((part): part is string => part !== null);
      return parts.join(', ');
    },
    /** {where} записи `intercom.centerChanged`: общая настройка или имя терминала. */
    centerWhere: (deviceName: string | null): string =>
      deviceName === null ? 'для всех терминалов' : `устройства «${deviceName}»`,
    /** {call} записи `intercom.centerChanged`. `inherit` — строка терминала удалена. */
    centerCall: (p: { inherit: boolean; number: { number: string; name: string } | null }): string => {
      if (p.inherit) return 'как у всех';
      if (p.number === null) return 'не назначена';
      return `номер ${p.number.number} «${p.number.name}»`;
    },

    // Справочник номеров (шаг 212).
    numbers: {
      title: 'Номера домофона',
      create: 'Добавить номер',
      createTitle: 'Новый номер',
      editTitle: 'Номер',
      empty: 'Номеров пока нет',
      emptyHint: 'Посетитель набирает номер на клавиатуре терминала — звонок приходит выбранным людям',
      emptySearch: 'Ничего не найдено',
      search: 'Поиск',
      searchPlaceholder: 'Номер, название или адресат',
      columnNumber: 'Номер',
      columnName: 'Название',
      columnRecipients: 'Кому звонит',
      columnDoor: 'Дверь',
      columnOrigin: 'Откуда',
      canOpenDoor: 'Можно открыть дверь',
      nobodyAnswers: 'Никто не ответит: все адресаты отключены',
      recipientDisabled: 'Учётная запись отключена',
      recipientsMore: (count: number): string =>
        `и ещё ${count} ${pluralForm(count, 'адресат', 'адресата', 'адресатов')}`,
      numberHint: 'Набирается на клавиатуре терминала',
      recipientsLabel: 'Кому звонит',
      recipientsHint: 'Звонит у всех сразу, разговаривает первый ответивший',
      recipientsPlaceholder: 'Учётные записи',
      recipientOption: (name: string, active: boolean): string => (active ? name : `${name} (отключена)`),
      doorLabel: 'Адресат может открыть дверь звонящего терминала',
      doorHint: 'Только во время разговора, даже без права управлять дверями',
      scopeLabel: 'Можно набрать с',
      scopeAll: 'Всех терминалов',
      scopeSelected: 'Выбранных',
      zonesLabel: 'Зоны',
      zonesPlaceholder: 'Зоны',
      terminalsLabel: 'Терминалы',
      terminalsPlaceholder: 'Терминалы',
      terminalsCount: (count: number): string => `${count} ${pluralForm(count, 'терминал', 'терминала', 'терминалов')}`,
      zonesCount: (count: number): string => `${count} ${pluralForm(count, 'зона', 'зоны', 'зон')}`,
      willReceive: (count: number): string => {
        const verb = count % 10 === 1 && count % 100 !== 11 ? 'получит' : 'получат';
        return `Номер ${verb} ${count} ${pluralForm(count, 'терминал', 'терминала', 'терминалов')}`;
      },
      originAll: 'Все терминалы',
      originCounts: (terminals: number, zones: number): string => {
        const parts: string[] = [];
        if (terminals > 0) parts.push(`${terminals} ${pluralForm(terminals, 'терминал', 'терминала', 'терминалов')}`);
        if (zones > 0) parts.push(`${zones} ${pluralForm(zones, 'зона', 'зоны', 'зон')}`);
        return parts.join(', ');
      },
      openTaken: 'открыть',
      missing: 'Этого номера уже нет',
      created: 'Номер добавлен',
      updated: 'Номер изменён',
      deleted: 'Номер удалён',
      confirmDeleteTitle: 'Удалить номер',
      confirmDelete: (title: string): string => `Удалить номер «${title}»?`,
      confirmDeleteCenter: (p: { title: string; global: boolean; terminals: number }): string => {
        const places: string[] = [];
        if (p.global) places.push('в общей настройке');
        if (p.terminals > 0) {
          places.push(`у ${p.terminals} ${pluralForm(p.terminals, 'терминала', 'терминалов', 'терминалов')}`);
        }
        return (
          `Номер «${p.title}» — кнопка «Центр» ${places.join(' и ')}. ` +
          'После удаления там она никуда не позвонит: терминал прозвонит минуту и скажет «нет ответа».'
        );
      },
      numberTitle: (number: string, name: string): string => `${number} — ${name}`,
      centerLabel: 'Кнопка «Центр» на терминалах звонит на',
      centerNowhere: 'Никуда — терминал прозвонит минуту и скажет «нет ответа»',
      centerSaved: 'Кнопка «Центр» сохранена',
      deviceCenterLabel: 'Кнопка «Центр» этого терминала',
      deviceCenterInherit: (title: string | null): string =>
        title === null ? 'Как у всех (никуда)' : `Как у всех (${title})`,
      deviceSectionTitle: 'Домофон',
      userBlockTitle: 'Номера домофона',
    },

    // Окно разговора (шаг 177).
    sectionTitle: 'Видео и разговор',
    sectionText: 'Видео с терминала, звук и разговор с человеком у двери.',
    sectionNeedsOnline: 'Доступно, когда устройство на связи.',
    open: 'Открыть',
    openVideo: 'Видео и разговор',
    /** Размещение двери в шапке окна: «Цех ↔ Снаружи». */
    placement: (zone: string, outer: string | null): string => `${zone} ↔ ${outer ?? OUTSIDE}`,
    fullscreen: 'На весь экран',
    exitFullscreen: 'Выйти из полноэкранного режима',
    talk: 'Говорить',
    onAir: 'В эфире',
    pushToTalkHint: 'Удерживайте пробел, чтобы говорить, пока окно в фокусе.',
    talkBusy: (userName: string): string => `Сейчас говорит ${userName}`,
    talkEnded: 'Разговор завершён',
    soundOn: 'Включить звук терминала',
    soundOff: 'Выключить звук терминала',
    enableSound: 'Включить звук',
    openDoor: 'Открыть дверь',
    close: 'Закрыть',
    retry: 'Подключиться снова',
    connecting: 'Подключаемся к терминалу…',
    reconnecting: 'Восстанавливаем связь…',
    level: 'Уровень микрофона',
    videoUnsupported: 'Браузер не умеет показывать видео — обновите Chrome, Edge, Firefox или Safari. Звук и разговор работают.',
    /** Почему сервер закрыл поток видео (кадр `end`). */
    mediaEndReasons: {
      authFailed: 'Видео остановлено: неверный пароль устройства.',
      unavailable: 'Видео остановлено: терминал недоступен.',
      slow: 'Видео остановлено: сеть не успевала передавать кадры.',
      deviceChanged: 'Видео остановлено: устройство выключено или изменены его настройки подключения.',
      forbidden: 'Видео остановлено: изменились права доступа.',
      shutdown: 'Видео остановлено: сервер перезапускается.',
    } satisfies Record<MediaEndReason, string>,
    micInsecure: 'Микрофон доступен только по HTTPS.',
    /** Страница открыта по http:// с адреса в сети (шаг 229): браузер не даёт ни звук, ни микрофон. */
    mediaInsecure: 'Звук и микрофон недоступны: страница открыта без защищённого соединения.',
    mediaInsecureHow: 'Откройте систему по адресу, начинающемуся с https://. Видео работает и так.',
    micDenied: 'Разрешите микрофон для этого сайта в настройках браузера.',
    micDeniedHow: 'Нажмите значок замка слева в адресной строке → «Микрофон» → «Разрешить» и снова нажмите «Говорить».',
    micNotFound: 'Микрофон не найден. Подключите микрофон или гарнитуру.',
    micFailed: 'Не удалось включить микрофон: он занят другой программой или недоступен.',

    // Звонок у адресатов поверх любого экрана (шаг 179).
    calls: {
      /** Заголовок карточки: «Вызов на 5 · Начальник производства». */
      cardTitle: (number: string, name: string): string => `Вызов на ${number} · ${name}`,
      fromDevice: (deviceName: string): string => `с терминала «${deviceName}»`,
      /** «звонит 0:12». */
      ringingFor: (seconds: number): string => {
        const whole = Math.max(0, Math.floor(seconds));
        return `звонит ${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
      },
      answer: 'Ответить',
      decline: 'Отклонить',
      declineOnlyMine: 'Отклонить только у меня — у остальных адресатов продолжит звонить',
      keyboardHint: 'Enter — ответить, Esc — отклонить',
      connecting: 'Соединяем…',
      /** Род учётной записи неизвестен — «Ответил(а)». Имя — именительный падеж. */
      answeredBy: (name: string): string => `Ответил(а) ${name}`,
      missed: 'Пропущенный вызов',
      ended: 'Вызов завершён',
      /** Для экранного диктора (`aria-live`) и уведомления браузера. */
      announce: (number: string, deviceName: string): string => `Вызов на номер ${number} с терминала «${deviceName}»`,
      notificationTitle: (number: string, deviceName: string): string => `Вызов на номер ${number} с «${deviceName}»`,
      soundBlocked: 'Нажмите, чтобы включить звук вызова',
      /** Подзаголовок окна разговора: номер, на который звонили. */
      callNumber: (number: string, name: string): string => `Номер ${number} · ${name}`,
      hangUp: 'Завершить',
      noMicrophone: 'Микрофон не включился — посетитель вас не слышит. Видео, звук терминала и дверь работают.',
      // Выключатель звука вызова рядом с колокольчиком тревог и пункт меню пользователя — только у адресатов
      // хотя бы одного номера.
      ringSound: 'Звук вызова домофона',
      ringSoundOn: 'Звук вызова домофона включён — нажмите, чтобы выключить',
      ringSoundOff: 'Звук вызова домофона выключен — нажмите, чтобы включить',
      notificationsEnable: 'Уведомлять о вызовах, когда вкладка свёрнута',
      notificationsOn: 'Уведомления о вызовах включены',
      notificationsDenied: 'Уведомления о вызовах запрещены в настройках браузера',
    },
  },
} as const;

/**
 * Условие отбора для расшифровки (шаг 77): имена из справочника — в кавычках,
 * «без должности» и статусы срока — словами, без кавычек.
 */
export interface BulkConditionText {
  field: BulkCondition['field'];
  negate: boolean;
  names: readonly string[];
  withoutPosition?: boolean;
  statuses?: readonly ValidityStatus[];
  withDescendants?: boolean;
}

function describeBulkCondition(condition: BulkConditionText): string {
  const values = [
    ...(condition.withoutPosition ? ['без должности'] : []),
    ...condition.names.map((name) => `«${name}»`),
    ...(condition.statuses ?? []).map((status) => VALIDITY_SUMMARY_WORDS[status]),
  ].join(', ');
  const field = UI_MESSAGES.personaBulk.fields[condition.field];
  return `${field} — ${condition.negate ? 'не ' : ''}${values}${condition.withDescendants ? ' с вложенными' : ''}`;
}

/** «Применить к 1 сотруднику», «… к 40 сотрудникам» — дательный падеж. */
function pluralizeEmployeesDative(count: number): string {
  return count % 10 === 1 && count % 100 !== 11 ? 'сотруднику' : 'сотрудникам';
}

const VALIDITY_SUMMARY_WORDS: Record<ValidityStatus, string> = {
  active: 'действует',
  pending: 'ещё не начался',
  expired: 'истёк',
};

const PHOTO_SUMMARY_WORDS: Record<PhotoFilterStatus, string> = {
  none: 'нет',
  unchecked: 'не проверено',
  accepted: 'подходит',
  rejected: 'не подходит',
};

/** «у 1 сотрудника», «у 12 сотрудников» — родительный падеж. */
function pluralizeEmployeesGenitive(count: number): string {
  return count % 10 === 1 && count % 100 !== 11 ? 'сотрудника' : 'сотрудников';
}

function filterModeWord(mode: FilterMode): string {
  return mode === 'include' ? 'только' : 'кроме';
}

/** Больше трёх имён в плашку не влезают — остаток сворачивается в «и ещё N». */
const SUMMARY_NAMES_LIMIT = 3;

function joinFilterNames(names: readonly string[]): string {
  if (names.length <= SUMMARY_NAMES_LIMIT) return names.join(', ');
  return `${names.slice(0, SUMMARY_NAMES_LIMIT).join(', ')} и ещё ${names.length - SUMMARY_NAMES_LIMIT}`;
}

/**
 * Склоняет слово «день» по числу: 1 день, 2 дня, 5 дней.
 *
 * Нужно для баннера grace-периода — «Система работает ещё 3 дней»
 * выглядит как недоделка, а срок здесь читает заказчик.
 */
export function pluralizeDays(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'дней';
  if (last === 1) return 'день';
  if (last >= 2 && last <= 4) return 'дня';
  return 'дней';
}

/** «месяц» по числу: 1 месяц, 3 месяца, 36 месяцев (автоархив, шаг 232). */
export function pluralizeMonths(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'месяцев';
  if (last === 1) return 'месяц';
  if (last >= 2 && last <= 4) return 'месяца';
  return 'месяцев';
}

/** «файл» по числу: 1 файл, 2 файла, 5 файлов (итог удаления по сроку, шаг 233). */
export function pluralizeFiles(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'файлов';
  if (last === 1) return 'файл';
  if (last >= 2 && last <= 4) return 'файла';
  return 'файлов';
}

/** «изменение» по числу: 1 изменение, 2 изменения, 5 изменений (уведомления по вкладке, шаг 196). */
function pluralizeChanges(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'изменений';
  if (last === 1) return 'изменение';
  if (last >= 2 && last <= 4) return 'изменения';
  return 'изменений';
}

/** «календарный» по числу: 1 календарный день, 2 календарных дня, 5 календарных дней. */
export function pluralizeCalendar(count: number): string {
  return count % 10 === 1 && count % 100 !== 11 ? 'календарный' : 'календарных';
}

/** «дня» / «дней» после «не больше», «длиннее»: 1 дня, 2 дней, 93 дней (родительный падеж). */
export function pluralizeDaysGenitive(count: number): string {
  return count % 10 === 1 && count % 100 !== 11 ? 'дня' : 'дней';
}

/**
 * Склоняет слово «сотрудник» по числу: 1 сотрудник, 2 сотрудника, 5 сотрудников.
 * По образцу pluralizeDays — нужно строке «Найдено: N …» над списком (шаг 60).
 */
export function pluralizeEmployees(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'сотрудников';
  if (last === 1) return 'сотрудник';
  if (last >= 2 && last <= 4) return 'сотрудника';
  return 'сотрудников';
}

/** «Уборка (4 чел.), Офис (120 чел.)» — группы в предпросмотре размещения (шаг 138). */
function impactList(groups: readonly PlacementImpactGroup[]): string {
  return groups.map((group) => `${group.name} (${group.personaCount} чел.)`).join(', ');
}

/** Склоняет слово «дверь» по числу (винительный падеж): через 1 дверь, 2 двери, 5 дверей. */
export function pluralizeDoors(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'дверей';
  if (last === 1) return 'дверь';
  if (last >= 2 && last <= 4) return 'двери';
  return 'дверей';
}

/** Склоняет слово «минута» по числу (винительный падеж): на 1 минуту, 2 минуты, 5 минут. */
export function pluralizeMinutes(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'минут';
  if (last === 1) return 'минуту';
  if (last >= 2 && last <= 4) return 'минуты';
  return 'минут';
}

/**
 * Сколько человек внутри (табло «Кто на объекте», шаг 146): «5 ч 12 мин»,
 * «2 дня 3 ч», «меньше минуты» — два старших разряда, как у простоя.
 */
export function insideFor(minutes: number): string {
  const total = Math.max(0, Math.floor(minutes));
  if (total < 1) return 'меньше минуты';
  const days = Math.floor(total / 1_440);
  const hours = Math.floor((total % 1_440) / 60);
  const rest = total % 60;

  // Соседние разряды: «2 дня 5 мин» без часов читалось бы как опечатка.
  const parts =
    days > 0
      ? [`${days} ${pluralizeDays(days)}`, hours > 0 ? `${hours} ч` : '']
      : [hours > 0 ? `${hours} ч` : '', rest > 0 ? `${rest} мин` : ''];
  return parts.filter(Boolean).join(' ');
}

/** Склоняет слово «ядро» по числу: 1 ядро, 2 ядра, 8 ядер. */
function pluralizeCores(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'ядер';
  if (last === 1) return 'ядро';
  if (last >= 2 && last <= 4) return 'ядра';
  return 'ядер';
}

const BYTE_UNITS = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'] as const;
const BIT_RATE_UNITS = ['бит/с', 'кбит/с', 'Мбит/с', 'Гбит/с'] as const;

/** Объём в двоичных единицах (как у `free -h`): меньше десяти — с десятыми, «3,7 ГБ», «512 МБ». */
export function formatBytes(bytes: number): string {
  return scaled(bytes, 1024, BYTE_UNITS);
}

/** Скорость сети в десятичных единицах, как у канала: «94 Мбит/с», «1,2 кбит/с». */
export function formatBitsPerSecond(bitsPerSecond: number): string {
  return scaled(bitsPerSecond, 1000, BIT_RATE_UNITS);
}

function scaled(value: number, base: number, units: readonly string[]): string {
  let unit = 0;
  while (Math.abs(value) >= base && unit < units.length - 1) {
    value /= base;
    unit += 1;
  }
  const digits = unit > 0 && Math.abs(value) < 10 ? 1 : 0;
  return `${value.toLocaleString('ru-RU', { maximumFractionDigits: digits })} ${units[unit]}`;
}

/** Склоняет слово «перемещение» по числу: 1 перемещение, 2 перемещения, 5 перемещений. */
export function pluralizeMoves(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'перемещений';
  if (last === 1) return 'перемещение';
  if (last >= 2 && last <= 4) return 'перемещения';
  return 'перемещений';
}

/** Склонение по числу: формы для 1, 2–4 и 5+ («день», «дня», «дней»). */
function pluralForm(count: number, one: string, few: string, many: string): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

function pluralizeDepartments(count: number): string {
  return pluralForm(count, 'подразделение', 'подразделения', 'подразделений');
}

function pluralizeWorkDays(count: number): string {
  return pluralForm(count, 'рабочий день', 'рабочих дня', 'рабочих дней');
}

function pluralizeDaysOff(count: number): string {
  return pluralForm(count, 'выходной', 'выходных', 'выходных');
}

function pluralizeDates(count: number): string {
  return pluralForm(count, 'дата', 'даты', 'дат');
}

/** Часы рабочего времени: «8 ч», «7 ч 30 мин», «45 мин». */
function formatWorkHours(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} мин`;
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`;
}

/** Описание рабочего дня графика для «Кратко»: «09:00–18:00, перерыв 60 мин», «по 8 ч». */
function workDayLabel(kind: WorkScheduleKind, day: WorkDayDefinition): string {
  const duration = day.durationMinutes ?? 0;
  if (kind === 'flexible' || day.startMinute === null) return `по ${formatWorkHours(duration)}`;
  const end = (day.startMinute + duration) % 1440;
  const range = `${formatTimeOfDay(day.startMinute)}–${formatTimeOfDay(end)}`;
  return day.breakMinutes > 0 ? `${range}, перерыв ${day.breakMinutes} мин` : range;
}

/**
 * Краткое описание графика в списке (шаг 151). По дням недели — подряд идущие
 * дни с одинаковым временем сливаются в диапазон («Пн–Пт»); цикл — смены по
 * порядку и число выходных.
 */
function workScheduleSummary(schedule: WorkScheduleDefinition): string {
  const working = schedule.days.filter((day) => day.isWorking && day.durationMinutes !== null);
  if (working.length === 0) return 'Нет рабочих дней';

  if (schedule.kind === 'cycle') {
    const length = schedule.cycleLength ?? schedule.days.length;
    const shifts: { label: string; count: number }[] = [];
    for (const day of working) {
      const label = workDayLabel(schedule.kind, day);
      const last = shifts.at(-1);
      if (last?.label === label) last.count += 1;
      else shifts.push({ label, count: 1 });
    }
    const shiftText = shifts.map((shift) => (shift.count > 1 ? `${shift.label} ×${shift.count}` : shift.label)).join(', ');
    const off = length - working.length;
    return `Цикл ${length} ${pluralizeDays(length)}: ${shiftText}${off > 0 ? ` и ${off} ${pluralizeDaysOff(off)}` : ''}`;
  }

  const short = UI_MESSAGES.weekdays.short;
  const groups: { from: number; to: number; label: string }[] = [];
  for (let dayIndex = 1; dayIndex <= 7; dayIndex += 1) {
    const day = working.find((candidate) => candidate.dayIndex === dayIndex);
    if (!day) continue;
    const label = workDayLabel(schedule.kind, day);
    const last = groups.at(-1);
    if (last && last.to === dayIndex - 1 && last.label === label) last.to = dayIndex;
    else groups.push({ from: dayIndex, to: dayIndex, label });
  }
  return groups
    .map((group) => {
      const days = group.from === group.to ? short[group.from - 1] : `${short[group.from - 1]}–${short[group.to - 1]}`;
      return `${days} ${group.label}`;
    })
    .join('; ');
}

/** Формы слова для `pluralForm`: [1, 2–4, 5+]. */
const RULE_FORMS = { nominative: ['правило', 'правила', 'правил'], genitive: ['правила', 'правил', 'правил'] } as const;
const DELIVERY_FORMS = { nominative: ['рассылка', 'рассылки', 'рассылок'], genitive: ['рассылки', 'рассылок', 'рассылок'] } as const;

function pluralFormOf(count: number, [one, few, many]: readonly [string, string, string]): string {
  return pluralForm(count, one, few, many);
}

/** «3 правила, 1 рассылка» (именительный) или «из 3 правил и 1 рассылки» (родительный); нули опускаются. */
function recipientUsageList(rules: number, deliveries: number, grammaticalCase: 'nominative' | 'genitive'): string {
  const parts = [
    rules > 0 ? `${rules} ${pluralFormOf(rules, RULE_FORMS[grammaticalCase])}` : null,
    deliveries > 0 ? `${deliveries} ${pluralFormOf(deliveries, DELIVERY_FORMS[grammaticalCase])}` : null,
  ].filter((part): part is string => part !== null);
  return parts.join(grammaticalCase === 'nominative' ? ', ' : ' и ');
}

/** Текст баннера о частичной замене оборудования. */
export function hardwareGraceMessage(daysLeft: number): string {
  return (
    `Система работает ещё ${daysLeft} ${pluralizeDays(daysLeft)}. ` +
    'Обратитесь к поставщику за новым лицензионным ключом.'
  );
}

/** Приветствие на стартовой странице. */
export function welcomeMessage(displayName: string): string {
  return `Добро пожаловать, ${displayName}!`;
}

/**
 * Длительность простоя для журнала: «40 с», «5 мин», «2 ч 5 мин», «3 дня 4 ч».
 * Два старших разряда: «связи не было 2 ч 5 мин 12 с» — лишняя точность.
 * Подставляется в шаблон `device.connectionRestored` ({downtime}, шаг 94).
 */
/**
 * Оценка длительности «около …»: секунды, пока их меньше минуты, дальше —
 * минуты (к ближайшей) и часы, без секунд. Лица при принятии — по 1 с
 * на человека (шаг 226), поэтому «90 с» читается как «2 мин».
 */
export function formatDurationApprox(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} с`;
  const minutes = Math.round(totalSeconds / 60);
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} ч ${rest} мин` : `${hours} ч`;
}

export function formatDowntime(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${pluralizeDays(days)}`);
  if (hours > 0) parts.push(`${hours} ч`);
  if (minutes > 0) parts.push(`${minutes} мин`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds} с`);
  return parts.slice(0, 2).join(' ');
}

/** Смещение пояса: 180 → «UTC+03:00», −300 → «UTC−05:00». */
export function formatUtcOffsetLabel(offsetMinutes: number): string {
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `UTC${offsetMinutes < 0 ? '−' : '+'}${hh}:${mm}`;
}

/**
 * Момент по часам с данным смещением: «29.09.2026 14:03:12 (UTC+03:00)».
 * Не зависит от пояса того, кто форматирует: сервер подставляет так своё время
 * в журнал (`system.clockConfirmed`), и читатель видит его без пересчёта.
 */
export function formatClockMoment(ms: number, offsetMinutes: number): string {
  const shifted = new Date(Math.floor(ms / 1000) * 1000 + offsetMinutes * 60_000);
  const p = (value: number) => String(value).padStart(2, '0');
  return (
    `${p(shifted.getUTCDate())}.${p(shifted.getUTCMonth() + 1)}.${shifted.getUTCFullYear()} ` +
    `${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}:${p(shifted.getUTCSeconds())} ` +
    `(${formatUtcOffsetLabel(offsetMinutes)})`
  );
}

/** Расхождение часов терминала (шаг 97): «спешат на 10 мин 5 с», «отстают на 2 с», «меньше секунды». */
export function formatClockSkew(skewMs: number): string {
  if (Math.abs(skewMs) < 1000) return 'меньше секунды';
  return `${skewMs > 0 ? 'спешат' : 'отстают'} на ${formatDowntime(Math.abs(skewMs))}`;
}

/** {drift} шаблона `device.clockCorrected`: «10 мин 5 с (спешили)». */
export function formatClockCorrection(skewMs: number): string {
  return `${formatDowntime(Math.abs(skewMs))} (${skewMs > 0 ? 'спешили' : 'отставали'})`;
}

/** Баннер «похоже, неверно время сервера»: медиана расхождения терминалов. */
export function serverClockSuspectMessage(medianSkewMs: number): string {
  return (
    `Часы терминалов в среднем ${formatClockSkew(medianSkewMs)} относительно сервера. ` +
    'Скорее всего, неверно время сервера — проверьте его.'
  );
}

/** Вопрос в подтверждении «время верное». */
export function confirmServerClockMessage(serverTime: string): string {
  return (
    `Сейчас на сервере ${serverTime}. Подтвердите, только если это время верное: ` +
    'сервер выставит его всем терминалам, а от времени терминала зависят расписания доступа и время проходов в журнале.'
  );
}

/** «1 сообщение», «3 сообщения», «37 сообщений» (шаг 191). */
function pluralizeMessages(count: number): string {
  return pluralForm(count, 'сообщение', 'сообщения', 'сообщений');
}
