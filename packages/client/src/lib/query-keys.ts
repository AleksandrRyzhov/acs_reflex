import type { DeletedPersonaListQueryDto, PersonaListQueryDto, ReportType } from '@reflex/shared';
import type { JournalListParams } from '../api/journal';
import type { PresenceParams } from '../api/presence';
import type { ReportQueryParams } from '../api/reports';

/** Параметры запроса списка сотрудников, участвующие в ключе кэша (шаг 60). */
type PersonaListParams = Partial<PersonaListQueryDto>;

/**
 * Ключи запросов TanStack Query — общее место для хуков/api и карты
 * инвалидации SSE (`sse/invalidation-map.ts`), чтобы оба списка не могли
 * разойтись между собой.
 */
export const queryKeys = {
  users: {
    all: ['users'] as const,
    detail: (id: string) => ['users', id] as const,
    /** Номера на карточке учётной записи (шаг 212). Префикс — все карточки, с id — одна. */
    intercomNumbersAll: ['users', 'intercom-numbers'] as const,
    intercomNumbers: (id: string) => ['users', 'intercom-numbers', id] as const,
  },
  sessions: {
    all: ['auth', 'sessions'] as const,
  },
  currentUser: ['auth', 'currentUser'] as const,
  serverClockSkew: ['auth', 'clockSkew'] as const,
  activationStatus: ['activation', 'status'] as const,
  // Состояние системы на главной (шаг 81): перечитывается по таймеру — health не событие.
  health: ['health'] as const,
  // Раздел «Система»: версия, лицензия, пояс — меняется заменой ключа (system.licenseReplaced).
  system: ['system'] as const,
  // Поток мониторинга (ADR-0028) — не под 'system': замена ключа перечитывает
  // сведения о лицензии, а перезапускать из-за неё поток незачем.
  systemMetrics: ['systemMetrics'] as const,
  // Вкладка «Хранение» (шаг 238): обзор `GET /storage` и задача переноса журнала.
  storage: {
    all: ['storage'] as const,
    overview: ['storage', 'overview'] as const,
    // Медленная часть — обход папок с файлами и рост (шаг 244).
    files: ['storage', 'files'] as const,
    job: ['storage', 'job'] as const,
  },
  // Граница архива журнала `GET /events-archive/state` (шаг 239): галочка «+ архивные события» в отчётах и журнале.
  eventsArchive: {
    state: ['eventsArchive', 'state'] as const,
  },
  journal: {
    /** Всё под 'journal': имена зон в строках журнала (шаг 135) — territory.* перечитывает их. */
    all: ['journal'] as const,
    /**
     * Страницы журнала (ADR-0023) — бесконечная прокрутка вниз. SSE их не
     * трогает: новые события приходят хвостом (`newer`).
     */
    list: (params: JournalListParams) => ['journal', 'list', params] as const,
    /**
     * Хвост живой ленты — строки новее верхней показанной (`useJournalFeed`).
     * Его будят journal.appended (события терминала) и кадр каждой записи
     * аудита (invalidation-map.ts).
     */
    newerAll: ['journal', 'newer'] as const,
    newer: (params: JournalListParams) => ['journal', 'newer', params] as const,
    /**
     * Итоги доступа по датчику двери за последние минуты (ADR-0024) —
     * накладываются на уже показанные строки ленты. Будит journal.passageDecided.
     */
    outcomes: ['journal', 'outcomes'] as const,
    /**
     * Последние события в карточках сотрудника и устройства (шаг 105). Живые,
     * как лента: будятся теми же сигналами.
     */
    recentAll: ['journal', 'recent'] as const,
    recent: (params: JournalListParams) => ['journal', 'recent', params] as const,
    /** Свежие тревоги двери для нотификации (шаг 105) — будит journal.doorAlarm. */
    doorAlarms: ['journal', 'doorAlarms'] as const,
  },
  devices: {
    all: ['devices'] as const,
    // Под 'devices' (шаг 96): device.statusChanged и device.* инвалидируют
    // devices.all — и список, и статусы, и страницу устройства.
    statuses: ['devices', 'statuses'] as const,
    detail: (id: string) => ['devices', 'detail', id] as const,
    status: (id: string) => ['devices', 'status', id] as const,
    // Под 'devices' (шаг 97): device.statusChanged после проверки часов терминала
    // обновляет и баннер «время сервера не подтверждено».
    clock: ['devices', 'clock'] as const,
    // Под 'devices' (шаг 118): ход синхронизации живёт в памяти сервера и
    // обновляется по транзитному device.syncProgress — только этот ключ, а не
    // devices.all: во время заливки кадр приходит раз в секунду, и список
    // устройств перечитывался бы вместе с ним.
    syncAll: ['devices', 'sync'] as const,
    // Под 'devices' (шаг 122): статус приведения терминала живёт в памяти
    // сервера и перечитывается вместе со статусом связи.
    settings: (id: string) => ['devices', 'settings', id] as const,
    // Под 'devices' (шаг 214): SIP-регистрация живёт в памяти станции и не будит
    // журнал, поэтому страница ещё и опрашивает диагностику сама.
    diagnostics: (id: string) => ['devices', 'diagnostics', id] as const,
    sync: (id: string) => ['devices', 'sync', id] as const,
    // Под 'devices' (шаг 124): терминалы для снятия — те, что на связи;
    // device.statusChanged обновляет список в открытом диалоге.
    captureSources: ['devices', 'captureSources'] as const,
    // Под 'devices' (шаг 133): зоны меняются редко, а territory.* и так
    // инвалидирует devices.all (шаг 132). Грузится только при открытом окне.
    placementReference: ['devices', 'placementReference'] as const,
    // Под 'devices' (шаг 138): правка групп и размещения перечитывает предпросмотр
    // в открытом окне. Зона null — «Убрать из зоны».
    placementPreview: (id: string, territoryId: number | null) =>
      ['devices', 'placementPreview', id, territoryId] as const,
  },
  // Не под 'devices' (шаг 177): кто говорит через терминал — будит только
  // транзитный intercom.talkChanged своего устройства, а не каждый статус связи.
  intercom: {
    all: ['intercom'] as const,
    status: (deviceId: string) => ['intercom', 'status', deviceId] as const,
    // Справочник и кнопка «Центр» (шаг 212). Под 'intercom': переподключение
    // перечитывает и их (общий ключ без данных кадра), кадр разговора — нет.
    numbers: ['intercom', 'numbers'] as const,
    settings: ['intercom', 'settings'] as const,
    // Мои вызовы (шаг 215): карточки звонка `IncomingCallDock` (шаг 179).
    calls: ['intercom', 'calls'] as const,
    // Мои пропущенные на главной (шаг 217). Под 'intercom', 'calls': адресный кадр
    // intercom.callForMe после пропущенного перечитывает и их.
    missed: ['intercom', 'calls', 'missed'] as const,
    // Номера, где я адресат (шаг 179). Под 'intercom', 'numbers': правка справочника перечитывает и их.
    myNumbers: ['intercom', 'numbers', 'mine'] as const,
    // Список для фильтра правила рассылки (шаг 180). Под 'intercom', 'numbers' — по той же причине.
    numberOptions: ['intercom', 'numbers', 'options'] as const,
  },
  // Не под 'devices' (шаг 123): чтение сети — запрос к терминалу, а ключи
  // ['devices', …] инвалидирует каждый device.statusChanged.
  deviceNetwork: (id: string) => ['deviceNetwork', id] as const,
  // Не под 'devices' по той же причине: чтение параметров — четыре запроса к терминалу.
  deviceSettingsReading: (id: string) => ['deviceSettingsReading', id] as const,
  // Не под 'devices' по той же причине: люди на терминале — постраничное чтение с него (мастер добавления, шаг 225).
  deviceAdoptionInspection: (id: string) => ['deviceAdoptionInspection', id] as const,
  // Недавние неизвестные карты (шаг 124): перечитываются при каждом открытии диалога.
  unknownCards: ['unknownCards'] as const,
  positions: {
    all: ['positions'] as const,
  },
  territories: {
    all: ['territories'] as const,
    // Под 'territories' (шаг 132): зоны и двери экрана одним запросом — у оператора
    // может не быть devices.view, поэтому не под 'devices'.
    layout: ['territories', 'layout'] as const,
    // Грузится только при раскрытии «Скрытые зоны».
    hidden: ['territories', 'hidden'] as const,
  },
  departments: {
    all: ['departments'] as const,
  },
  schedules: {
    all: ['schedules'] as const,
    detail: (id: string) => ['schedules', id] as const,
  },
  accessGroups: {
    all: ['accessGroups'] as const,
    detail: (id: string) => ['accessGroups', id] as const,
    reference: ['accessGroups', 'reference'] as const,
  },
  personas: {
    all: ['personas'] as const,
    list: (params: PersonaListParams) => ['personas', 'list', params] as const,
    detail: (id: string) => ['personas', 'detail', id] as const,
    // Все карточки: приговор терминала фото меняется ходом синхронизации (device.syncProgress).
    detailAll: ['personas', 'detail'] as const,
    reference: ['personas', 'reference'] as const,
    departmentCounts: ['personas', 'departmentCounts'] as const,
    // Под 'personas': SSE persona.* инвалидирует personas.all и заодно ленту (шаг 74).
    history: (id: string) => ['personas', 'history', id] as const,
    // Под 'personas': SSE persona.* (в том числе restored/deleted) обновит корзину сама (шаг 78).
    deleted: (params: Partial<DeletedPersonaListQueryDto>) => ['personas', 'deleted', params] as const,
    // Под 'personas' (шаг 118): изменение сотрудника меняет и его статус на устройствах;
    // ход синхронизации (device.syncProgress) обновляет только этот ключ.
    devicesAll: ['personas', 'devices'] as const,
    devices: (id: string) => ['personas', 'devices', id] as const,
    // Не под 'personas': иначе каждое изменение любого сотрудника перечитывало бы
    // уведомитель на всех экранах; перечитывается только по persona.photoRejected и photoDiscarded.
    photoRejections: ['photoRejections'] as const,
  },
  // Отчёты (шаг 144): снимок на момент формирования — SSE его не трогает, свежесть — staleTime экрана.
  reports: {
    all: ['reports'] as const,
    result: (type: ReportType, params: ReportQueryParams) => ['reports', 'result', type, params] as const,
  },
  // «Мои отчёты» (шаг 147): будят reportPreset.*.
  reportPresets: {
    all: ['reportPresets'] as const,
    list: ['reportPresets', 'list'] as const,
    detail: (id: string) => ['reportPresets', 'detail', id] as const,
  },
  // Графики работы (шаг 148): будят workSchedule.*. Экраны — шаг 151.
  workSchedules: {
    all: ['workSchedules'] as const,
    list: ['workSchedules', 'list'] as const,
    detail: (id: string) => ['workSchedules', 'detail', id] as const,
  },
  // Производственный календарь (шаг 149): будят holiday.*. Событие не знает год — перечитываются все годы.
  holidays: {
    all: ['holidays'] as const,
    year: (year: number) => ['holidays', 'year', year] as const,
  },
  // Отсутствия (шаг 149): будят absence.*; список и отсутствия сотрудника — под одним префиксом.
  // Экраны — шаг 152.
  absences: {
    all: ['absences'] as const,
    list: (params: Readonly<Record<string, string | boolean | undefined>>) => ['absences', 'list', params] as const,
    persona: (personaId: string) => ['absences', 'persona', personaId] as const,
  },
  // Назначения графиков работы (шаг 150): будят workScheduleAssignment.* и workSchedule.*.
  // Назначение подразделению меняет «действует сегодня» у вложенных и у сотрудников —
  // поэтому событие перечитывает все назначения, а не одно. Экраны — шаг 152.
  workScheduleAssignments: {
    all: ['workScheduleAssignments'] as const,
    department: (departmentId: string) => ['workScheduleAssignments', 'department', departmentId] as const,
    persona: (personaId: string) => ['workScheduleAssignments', 'persona', personaId] as const,
  },
  // Кто на объекте (шаг 146): живое — будят journal.appended и journal.passageDecided.
  presence: {
    all: ['presence'] as const,
    snapshot: (params: PresenceParams) => ['presence', 'snapshot', params] as const,
    // Плашка на главной — под тем же 'presence', тот же SSE-ключ.
    summary: ['presence', 'summary'] as const,
  },
  // Проверка документа — без входа; документ неизменен (шаг 143).
  verifyDocument: (number: string) => ['verifyDocument', number] as const,
  // Раздел «Рассылки» (шаг 161): настройки бота и получатели.
  notifications: {
    all: ['notifications'] as const,
    bot: ['notifications', 'bot'] as const,
    // Настройки почты (шаг 169); экран — шаг 171.
    mail: ['notifications', 'mail'] as const,
    // Окно подключения следит за статусом получателя по этому же ключу.
    recipients: ['notifications', 'recipients'] as const,
    // Правила событий (шаг 163); экран — шаг 165.
    rules: ['notifications', 'rules'] as const,
    // Отчёты по расписанию и журнал отправки (шаг 167). Журнал — опросом раз в 5 с, без SSE.
    deliveries: ['notifications', 'deliveries'] as const,
    log: ['notifications', 'log'] as const,
    // Состояние каналов доставки (шаг 191) — опросом: 10 с, пока канал на паузе или очередь не пуста.
    channels: ['notifications', 'channels'] as const,
  },
  photoControl: {
    all: ['photoControl'] as const,
    // Список устройств экрана: devices.* его не накрывает — у оператора
    // фотоконтроля может не быть devices.view и ключей ['devices', …].
    devices: ['photoControl', 'devices'] as const,
    // Последний проход окна: photoControl.passage будит только окно своего устройства.
    latest: (deviceId: string) => ['photoControl', 'latest', deviceId] as const,
    // Свежие тревоги — красная рамка окна двери (шаг 198).
    doorAlarms: ['photoControl', 'doorAlarms'] as const,
  },
} as const;
