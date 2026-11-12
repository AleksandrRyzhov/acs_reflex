/** Тексты интерфейса — секции `reports`, `verify`. Правила словаря — `ui/index.ts`. */

import type { ReportPeriodKind } from '../../reports/params';
import { pluralizeDaysGenitive } from './format';

/**
 * Раздел «Отчёты» (шаг 144): каталог и общий экран отчёта. Названия отчётов,
 * разделов каталога и колонок — в `REPORT_MESSAGES`: их же видят PDF и Telegram.
 */
export const reportsMessages = {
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
} as const;

/** Страница проверки документа (шаг 144, ADR-0030) — открывается без входа. */
export const verifyMessages = {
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
} as const;
