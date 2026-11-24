/**
 * Тексты интерфейса — секции `personas`, `personaForm`, `personaIdentifiers`, `terminalCapture`, `cardSearch`,
 * `photoCheck`, `personaCard`, `personaHistory`, `personaFilters`, `personaBulk`, `personaTrash`.
 * Правила словаря — `ui/index.ts`.
 */

import type { FilterMode, PhotoFilterStatus } from '../../personas/filter';
import type { BulkCondition, BulkOperation, BulkOperationSummary } from '../../schemas/persona-bulk';
import type { PersonaHistoryField } from '../../schemas/persona-history';
import type { PersonaColumnId, PersonaGender, PersonaSearchField } from '../../schemas/persona';
import type { FaceRejectReason } from '../../schemas/persona-photo';
import type { ValidityStatus } from '../../personas/validity';
import { type BulkConditionText, pluralizeEmployees } from './format';
import { UI_MESSAGES } from './index';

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

/** Список сотрудников (шаг 60) — поиск, сортировка и постраничный вывод, состояние в URL. */
export const personasMessages = {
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
} as const;

/** Форма сотрудника — Drawer на экране списка, одна на создание и изменение (шаг 62). */
export const personaFormMessages = {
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
} as const;

/**
 * Карточка сотрудника и блок «Идентификаторы» (шаг 69). Тексты ошибок сюда
 * не входят: они приходят с сервера, а на клиенте берутся из formatErrorMessage.
 */
export const personaIdentifiersMessages = {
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
} as const;

/** Снятие лица и карты терминалом из карточки сотрудника (шаг 124). */
export const terminalCaptureMessages = {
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
} as const;

/** «Поиск по карте» над списком сотрудников: чья карта — по номеру или считанная терминалом. */
export const cardSearchMessages = {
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
} as const;

/**
 * Подошло ли фото терминалу: пометка у фото в карточке, уведомление на любом
 * экране, фильтр списка. `reasons` подставляет и сервер — в текст ошибки
 * `device.faceRejected` и в событие `persona.photoRejected`, — поэтому
 * формулировки здесь со строчной буквы и без точки.
 */
export const photoCheckMessages = {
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
} as const;

/** Шапка и сведения карточки сотрудника (шаг 70). */
export const personaCardMessages = {
  noPosition: 'Без должности',
  /** Кнопки шапки. */
  history: 'История',
  moreActions: 'Ещё действия',
  openPhoto: 'Открыть фото',
  /** Строка под шапкой: когда карточку создали и меняли. */
  meta: (createdAt: string, updatedAt: string) => `Создан ${createdAt} · изменён ${updatedAt}`,
} as const;

/** Лента «История изменений» в карточке сотрудника (шаг 74). */
export const personaHistoryMessages = {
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
} as const;

/** Плашки активного фильтра над списком сотрудников (шаг 64). */
export const personaFiltersMessages = {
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
} as const;

/** Массовые операции над сотрудниками (шаги 76–77). */
export const personaBulkMessages = {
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
} as const;

/** Удалённые сотрудники — просмотр и восстановление (шаг 78). */
export const personaTrashMessages = {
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
} as const;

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
