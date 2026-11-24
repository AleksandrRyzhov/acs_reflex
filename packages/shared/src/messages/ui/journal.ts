/** Тексты интерфейса — секции `journal`, `doorAlarm`, `photoControl`, `presence`. Правила словаря — `ui/index.ts`. */

import { insideFor } from './format';

/**
 * Единый журнал событий (ADR-0023): проходы и события терминалов, действия
 * операторов и системы — одна лента.
 */
export const journalMessages = {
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
} as const;

/** Нотификация о тревоге двери (шаг 105): заголовок — название события из каталога. */
export const doorAlarmMessages = {
  details: (deviceName: string, time: string) => `${deviceName} · ${time}`,
  openDevice: 'Открыть устройство',
} as const;

/** Фотоконтроль: живые кадры проходов, окно на устройство. */
export const photoControlMessages = {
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
} as const;

/** Табло «Кто на объекте» и плашка на главной (шаг 146). */
export const presenceMessages = {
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
} as const;
