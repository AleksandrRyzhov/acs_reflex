/** Тексты интерфейса — секции `system`. Правила словаря — `ui/index.ts`. */

import type { StorageSettingsChange, StorageSettingsField } from '../../storage/settings';
import { STORAGE_FILE_STORE_FIELDS, type StorageFileStore, type StorageRemoved } from '../../storage/overview';
import { formatBitsPerSecond, formatBytes, pluralizeDays, pluralizeFiles, pluralizeMonths } from './format';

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

/** Раздел «Система» (аудит 2026-10): состояние, лицензия, часы сервера. */
export const systemMessages = {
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
    /** Задержка цикла событий (шаг 252): насколько сервер запаздывает с ответом. */
    eventLoop: 'Отзывчивость сервера',
    eventLoopWorst: 'Худшая задержка за минуту',
    eventLoopP99: '99 % задержек — не больше',
    eventLoopHint: 'Задержка больше 20 мс — может заикаться звук домофона и опаздывать проходы в журнал',
    /** Домофония выключена (ADR-0052) — без упоминания её звука. */
    eventLoopHintNoIntercom: 'Задержка больше 20 мс — могут опаздывать проходы в журнал',
    eventLoopPending: 'Замер начнётся через 10 секунд после запуска',
    milliseconds: (value: number) => `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} мс`,
    percent: (value: number) => `${value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} %`,
    usedOf: (used: number, total: number) => `${formatBytes(used)} из ${formatBytes(total)}`,
    bytes: (bytes: number) => formatBytes(bytes),
    bitsPerSecond: (bitsPerSecond: number) => formatBitsPerSecond(bitsPerSecond),
    unknown: '—',
  },
} as const;

/** Склоняет слово «ядро» по числу: 1 ядро, 2 ядра, 8 ядер. */
function pluralizeCores(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) return 'ядер';
  if (last === 1) return 'ядро';
  if (last >= 2 && last <= 4) return 'ядра';
  return 'ядер';
}
