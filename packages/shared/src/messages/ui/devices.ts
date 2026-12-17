/** Тексты интерфейса — секции `devices`. Правила словаря — `ui/index.ts`. */

import type { DeviceCatalogModel, DeviceVendor } from '../../devices/catalog';
import type { DoorCommand } from '../../schemas/device';
import type {
  DeviceAntiSpoofingLevel,
  DeviceFaceDistance,
  DeviceLanguage,
  DeviceNoMaskStrategy,
  DeviceVerifyMode,
  DoorContactType,
} from '../../schemas/device-settings';
import { pluralForm } from './internal';
import { formatDurationApprox } from './format';

/** Что сделано с дверью — для журнала (шаг 120, событие device.doorControlled). */
const DOOR_COMMAND_SUMMARIES: Record<DoorCommand, string> = {
  open: 'дверь открыта',
  holdOpen: 'дверь оставлена открытой',
  holdClosed: 'дверь заблокирована закрытой',
  normal: 'дверь возвращена в обычный режим',
};

/** Имена производителей из справочника устройств (ADR-0046, п. 4). */
const DEVICE_VENDOR_NAMES: Record<DeviceVendor, string> = {
  iflow: 'iFlow',
  zkteco: 'ZKTeco',
};

/** Справочник устройств (шаг 45) — эталон для остальных справочников. */
export const devicesMessages = {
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
  serialNumberPlaceholder: 'Серийный номер с экрана терминала',
  pushHint:
    'Терминал сам подключается к серверу (Push). Укажите серийный номер и на устройстве задайте адрес Cloud/ADMS: http://<этот-ПК>:3000/iclock',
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
    waitingPush:
      'Ждём первый запрос от терминала (Push). На устройстве в Cloud/ADMS должен быть адрес http://<этот-ПК>:3000/iclock — без /api. Когда терминал свяжется, нажмите «Проверить заново».',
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
} as const;
