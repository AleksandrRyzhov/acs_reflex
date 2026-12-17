import { z } from 'zod';
import { findCatalogModel } from '../devices/catalog';
import { formatErrorMessage } from '../errors/codes';
import { directoryNameSchema } from './common';
import { PLACEMENT_DIRECTIONS, type DevicePlacement } from './territory';

/**
 * Создание и изменение устройства — одна схема на оба случая.
 * Изменение в справочниках — полная замена редактируемых полей (PUT),
 * а не частичное обновление.
 */
/**
 * Фиксация прохода (ADR-0024) — когда система считает, что человек прошёл:
 * - `presentation` — сразу, как терминал узнал лицо, карту или пин и открыл замок;
 * - `doorSensor`   — предъявление только разрешает проход; засчитывается он, когда
 *                    после него датчик двери сообщил «дверь открыта» за время
 *                    открытия замка. Не сообщил — отказ от прохода.
 * Настройка сервера, терминалу не пишется.
 */
export const PASSAGE_CONFIRMATION_MODES = ['presentation', 'doorSensor'] as const;
export type PassageConfirmationMode = (typeof PASSAGE_CONFIRMATION_MODES)[number];

/** Итог прохода по датчику: дверь открыта — подтверждён; не открыта — отказ от прохода. */
export const PASSAGE_OUTCOMES = ['confirmed', 'abandoned'] as const;
export type PassageOutcome = (typeof PASSAGE_OUTCOMES)[number];

/**
 * Тип прохода (ADR-0024) — кому засчитать открытие, когда до него узнаны двое:
 * - `door`      — последнему: приложил и передумал, следом прошёл другой;
 * - `turnstile` — первому в очереди: у турникета идут по порядку.
 */
export const PASSAGE_KINDS = ['door', 'turnstile'] as const;
export type PassageKind = (typeof PASSAGE_KINDS)[number];

export const saveDeviceSchema = z.object({
  name: directoryNameSchema,
  /** Нет в запросе — по предъявлению: окно создания задаёт только название. */
  passageConfirmation: z.enum(PASSAGE_CONFIRMATION_MODES).default('presentation'),
  passageKind: z.enum(PASSAGE_KINDS).default('door'),
});

export type SaveDeviceDto = z.infer<typeof saveDeviceSchema>;

/**
 * Модель из справочника (ADR-0046, п. 6): только та, что `addable`. Задаётся
 * при создании и не меняется — `PUT /devices/:id` идёт по `saveDeviceSchema`.
 */
export const catalogModelSchema = z.string().superRefine((key, ctx) => {
  if (findCatalogModel(key)?.addable === true) return;
  ctx.addIssue({ code: 'custom', message: formatErrorMessage('device.modelNotSupported', { model: key }) });
});

export const createDeviceSchema = saveDeviceSchema
  .extend({
    catalogModel: catalogModelSchema,
    /**
     * Серийный номер терминала. Для ZKTeco Push обязателен (ADR-0053): по нему
     * терминал стучится на `/iclock/*`. Для ISAPI не задаётся — читается при
     * проверке связи.
     */
    serialNumber: z.string().trim().min(1, 'Укажите серийный номер').max(64, 'Не длиннее 64 символов').optional(),
  })
  .superRefine((dto, ctx) => {
    const entry = findCatalogModel(dto.catalogModel);
    if (entry?.driver === 'zkteco' && (dto.serialNumber === undefined || dto.serialNumber === '')) {
      ctx.addIssue({ code: 'custom', path: ['serialNumber'], message: 'Укажите серийный номер терминала' });
    }
  });

export type CreateDeviceDto = z.infer<typeof createDeviceSchema>;

/** HTTPS — по умолчанию: сертификат терминала закрепляется (ADR-0011, п. 4). */
export const DEVICE_SCHEMES = ['https', 'http'] as const;
export type DeviceScheme = (typeof DEVICE_SCHEMES)[number];


/**
 * Кадры проходов (шаг 102, ADR-0017): `true` — терминал снимает и присылает кадры,
 * сервер хранит их `PASSAGE_PHOTOS_RETENTION_DAYS`; `false` — выключено на терминале.
 * `null` (по умолчанию) — не управляем: настройку терминала сервер не трогает,
 * кадров не хранит, пока оператор не выбрал.
 */
export const setPassagePhotosSchema = z.object({
  enabled: z.boolean().nullable(),
});

export type SetPassagePhotosDto = z.infer<typeof setPassagePhotosSchema>;

/** Номер зоны в теле: верхняя граница — `INT` Postgres, больше — 400, а не 500 от базы. */
const placementTerritoryIdSchema = z.number().int().positive().max(2_147_483_647);

/**
 * Размещение двери (шаг 131, ADR-0025, п. 4). `territoryId: null` — снять с
 * зоны: тогда и остальные три поля `null` (то же требует CHECK `devices_placement`).
 */
export const saveDevicePlacementSchema = z
  .object({
    territoryId: placementTerritoryIdSchema.nullable(),
    outerTerritoryId: placementTerritoryIdSchema.nullable(),
    terminalDirection: z.enum(PLACEMENT_DIRECTIONS).nullable(),
    buttonDirection: z.enum(PLACEMENT_DIRECTIONS).nullable(),
  })
  .superRefine((placement, ctx) => {
    const { territoryId, outerTerritoryId, terminalDirection, buttonDirection } = placement;
    if (territoryId === null && (outerTerritoryId !== null || terminalDirection !== null || buttonDirection !== null)) {
      ctx.addIssue({ code: 'custom', path: ['territoryId'], message: 'Выберите зону двери' });
    }
    if (territoryId !== null && outerTerritoryId === territoryId) {
      ctx.addIssue({ code: 'custom', path: ['outerTerritoryId'], message: 'Вторая сторона совпадает с зоной двери' });
    }
  });

export type SaveDevicePlacementDto = z.infer<typeof saveDevicePlacementSchema>;

/**
 * Принятие устройства: `new` → `adopted` (шаг 116); `replaced` — карантин:
 * по адресу принятого устройства ответил другой терминал (шаг 94).
 */
export const DEVICE_ADOPTION_STATES = ['new', 'adopted', 'replaced'] as const;
export type DeviceAdoptionState = (typeof DEVICE_ADOPTION_STATES)[number];

/**
 * Что на терминале перед принятием (шаги 116, 221; ADR-0044, п. 11). Люди
 * делятся на три группы: свои остаются при «Оставить сотрудников системы»,
 * остальные удаляются при любом выборе.
 */
export interface DeviceAdoptionInspection {
  /** Людей на терминале сейчас. */
  persons: number;
  /** Свои: номер и ФИО сотрудника, которого пускает эта дверь. */
  own: number;
  /** Номер и ФИО сотрудника системы, которого эта дверь не пускает (или удалённого). */
  ownElsewhere: number;
  /** Остальные. */
  strangers: number;
  /** Серийный номер ответившего терминала — принятие проверит, что отвечает он же. */
  serialNumber: string | null;
  /**
   * Терминал был в системе и удалён (ADR-0044, п. 14–15): при «Оставить» его
   * проходы с тех пор будут загружены. Только при `own > 0`.
   */
  retired: DeviceRetirement | null;
}

/** Последнее удаление устройства с этим серийным номером. */
export interface DeviceRetirement {
  name: string;
  /** ISO-время удаления. */
  deletedAt: string;
}

/** «Оставить сотрудников системы» или «Очистить терминал» (ADR-0044, п. 11). */
export const DEVICE_ADOPTION_MODES = ['keepOwn', 'clear'] as const;
export type DeviceAdoptionMode = (typeof DEVICE_ADOPTION_MODES)[number];

const adoptionCount = z.number().int().min(0);

/**
 * Принять устройство (шаги 116, 221). То, что оператор видел при проверке:
 * если на терминале или в желаемом уже другие числа или отвечает другой
 * терминал — отказ, удалять то, чего оператор не видел, нельзя.
 */
export const adoptDeviceSchema = z.object({
  mode: z.enum(DEVICE_ADOPTION_MODES),
  expected: z.object({
    persons: adoptionCount,
    own: adoptionCount,
    ownElsewhere: adoptionCount,
    strangers: adoptionCount,
  }),
  serialNumber: z.string().nullable(),
});

export type AdoptDeviceDto = z.infer<typeof adoptDeviceSchema>;

/**
 * Удаление устройства (шаг 116): `notCleared=true` — оператор подтвердил, что
 * удаляет устройство, на терминале которого остаются записанные системой люди.
 * `detachAccessGroups=true` — подтвердил, что устройство уберётся из групп
 * доступа, в которые входит.
 */
export const removeDeviceQuerySchema = z.object({
  notCleared: z.literal('true').optional(),
  detachAccessGroups: z.literal('true').optional(),
});

export type RemoveDeviceQuery = z.infer<typeof removeDeviceQuerySchema>;

/** Включить / выключить устройство (шаг 96). */
export const setDeviceEnabledSchema = z.object({
  enabled: z.boolean(),
});

export type SetDeviceEnabledDto = z.infer<typeof setDeviceEnabledSchema>;

/**
 * Управление дверью (шаг 120): открыть на время открытия замка, держать
 * открытой, держать закрытой, вернуть обычный режим. Имена — наши, а не ISAPI:
 * перевод в команды терминала — на сервере (settings/door-control.ts).
 */
export const DOOR_COMMANDS = ['open', 'holdOpen', 'holdClosed', 'normal'] as const;
export type DoorCommand = (typeof DOOR_COMMANDS)[number];

export const doorCommandSchema = z.object({
  command: z.enum(DOOR_COMMANDS),
});

export type DoorCommandDto = z.infer<typeof doorCommandSchema>;

/**
 * Итог команды всем дверям (`POST /devices/doors`, аудит 2026-10): пожар —
 * держать открытыми, блокировка — закрытыми, отбой — обычный режим. По
 * устройству: `error: null` — терминал принял команду, иначе — почему нет
 * (не на связи, отказ терминала) тем же текстом, что у одной двери.
 */
export interface DoorsCommandResult {
  results: Array<{
    deviceId: string;
    name: string;
    error: { code: string; message: string } | null;
  }>;
}

/**
 * Терминал, которым можно снять лицо или считать карту прямо сейчас (шаг 124):
 * включён, на связи, не в карантине и умеет хотя бы одно из двух. Список —
 * для карточки сотрудника, под правом `personas.update`, а не `devices.view`:
 * снимает тот, кто правит сотрудника.
 */
export interface DeviceCaptureSource {
  id: string;
  name: string;
  /** `CaptureFaceData` в capabilities терминала. */
  face: boolean;
  /** `CaptureCardInfo` в capabilities терминала. */
  card: boolean;
  /**
   * Сколько терминал ждёт лица и карты (шаг 219, разведка В22) — для обратного
   * отсчёта в окне снятия. Потом терминал сам отвечает «не дождался».
   */
  windowSeconds: { face: number; card: number };
}

/**
 * Номер карты, считанный терминалом (шаг 124) — строкой, как его отдал
 * терминал: ведущие нули значимы (recon В9). Проверку формата делает
 * обычная выдача карты.
 */
export interface CapturedCard {
  cardNo: string;
}

/**
 * Карта, которой недавно отказали как незарегистрированной (0x5/0x09) —
 * запасной путь, когда считать карту терминалом не вышло (шаг 124). Уже
 * выданные карты в список не попадают.
 */
export interface UnknownCard {
  cardNo: string;
  deviceId: string;
  /** Имя устройства на момент прохода (`device_name_snapshot`). */
  deviceName: string;
  /** Последний отказ этой карте, ISO. */
  occurredAt: string;
}

/**
 * Смена IP-адреса терминала (шаг 123, ADR-0022). Только адрес: маска, шлюз и
 * DNS остаются, как на терминале. Что это IPv4 из разрешённых сетей, решает
 * сервер — как у формы подключения.
 */
export const changeDeviceNetworkSchema = z.object({
  host: z.string().trim().min(1, 'Укажите новый IP-адрес').max(45, 'Не длиннее 45 символов'),
});

export type ChangeDeviceNetworkDto = z.infer<typeof changeDeviceNetworkSchema>;

/** Сеть терминала, как он её сообщил (`GET /devices/:id/network`); `null` — поля нет в ответе. */
export interface DeviceNetworkView {
  /** `static` / `dhcp` — как ответил терминал. */
  addressingType: string | null;
  ipAddress: string | null;
  subnetMask: string | null;
  gateway: string | null;
}

/**
 * Ход смены адреса — в памяти сервера, как состояние связи:
 * - `applying`    — новый адрес отправлен терминалу;
 * - `checkingNew` — ждём терминал по новому адресу;
 * - `checkingOld` — по новому не ответил: проверяем, остался ли на прежнем;
 * - `done`        — терминал отвечает по новому адресу, адрес сохранён;
 * - `failed`      — адрес не сменился или терминал пропал (причина — в `error`).
 */
export const DEVICE_NETWORK_CHANGE_STATES = ['applying', 'checkingNew', 'checkingOld', 'done', 'failed'] as const;
export type DeviceNetworkChangeState = (typeof DEVICE_NETWORK_CHANGE_STATES)[number];

export interface DeviceNetworkChangeStatus {
  state: DeviceNetworkChangeState;
  oldHost: string;
  newHost: string;
  startedAt: string;
  /** `null` — ещё идёт. */
  finishedAt: string | null;
  error: { code: string; message: string } | null;
}

/**
 * Параметры подключения (шаг 92). Полная замена, как у справочников, кроме
 * пароля: он только на запись — сервер его не отдаёт, пустая строка значит
 * «оставить прежний».
 *
 * Адрес здесь проверяется только на непустоту: IP ли это и входит ли он в
 * разрешённые сети, решает сервер (`DEVICE_ALLOWED_NETWORKS` — настройка
 * сервера, клиент её не знает).
 */
export const saveDeviceConnectionSchema = z.object({
  host: z.string().trim().min(1, 'Укажите IP-адрес устройства').max(45, 'Не длиннее 45 символов'),
  // null — стандартный порт схемы (443 / 80).
  port: z.number().int('Целое число').min(1, 'От 1 до 65535').max(65535, 'От 1 до 65535').nullable(),
  scheme: z.enum(DEVICE_SCHEMES),
  login: z.string().trim().min(1, 'Укажите логин').max(32, 'Не длиннее 32 символов'),
  // Не trim: пробел в пароле — часть пароля.
  password: z.string().max(64, 'Не длиннее 64 символов'),
});

export type SaveDeviceConnectionDto = z.infer<typeof saveDeviceConnectionSchema>;

/**
 * Копия устройства: второй терминал, настроенный как первый. Своё у копии —
 * название, адрес и пароль (пустой — тот же, что у образца). Всё остальное
 * берётся у образца: логин, протокол и порт, фиксация и тип прохода,
 * кадры проходов, параметры двери и терминала и — если `accessGroups` —
 * размещение (та же зона, вторая сторона, направления) и места в «выбранных
 * дверях» групп рядом с образцом (ADR-0026).
 *
 * Копия, как любое новое устройство, ничего не пишет на терминал до
 * принятия: параметры и люди попадут на него после принятия.
 */
export const copyDeviceSchema = z.object({
  name: directoryNameSchema,
  host: saveDeviceConnectionSchema.shape.host,
  password: saveDeviceConnectionSchema.shape.password,
  accessGroups: z.boolean(),
});

export type CopyDeviceDto = z.infer<typeof copyDeviceSchema>;

/** Отпечаток сертификата: SHA-256, `AB:CD:…` — как его показывают браузеры и openssl. */
export const certificateFingerprintSchema = z
  .string()
  .regex(/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/, 'Некорректный отпечаток сертификата');

/**
 * Проверка связи. `trustedFingerprint` — отпечаток, который оператор видел и
 * подтвердил: сертификат закрепляется, только если терминал отдаёт именно его.
 */
export const probeDeviceSchema = z.object({
  trustedFingerprint: certificateFingerprintSchema.optional(),
});

export type ProbeDeviceDto = z.infer<typeof probeDeviceSchema>;

/** Итог сверки модели устройства со справочником (ADR-0046, п. 7). */
export const DEVICE_MODEL_CHECK_STATES = ['ok', 'mismatch', 'notSupported'] as const;
export type DeviceModelCheckState = (typeof DEVICE_MODEL_CHECK_STATES)[number];

/** Устройство в списке/карточке. */
export interface DeviceItem {
  id: string;
  name: string;
  /** В скольких группах доступа используется устройство — объясняет, почему его нельзя удалить. */
  accessGroupCount: number;

  /** Адрес, логин и пароль заданы — с устройством можно связаться. */
  configured: boolean;
  host: string | null;
  port: number | null;
  scheme: DeviceScheme;
  login: string | null;
  /** Сам пароль наружу не выходит никогда. */
  hasPassword: boolean;
  /** Кадры проходов; `null` — не управляем (оператор не выбирал). */
  passagePhotos: boolean | null;
  /** Фиксация прохода (ADR-0024). */
  passageConfirmation: PassageConfirmationMode;
  /** Тип прохода — кому засчитать открытие при очереди (ADR-0024). */
  passageKind: PassageKind;
  /** Выключено — связь не держим (обслуживание); терминал при этом продолжает пускать. */
  enabled: boolean;
  adoptionState: DeviceAdoptionState;
  /** Отпечаток закреплённого сертификата; `null` — HTTP или ещё не подтверждён. */
  certificateFingerprint: string | null;
  /** Размещение двери (ADR-0025, п. 4); `null` — не размещено. */
  placement: DevicePlacement | null;

  /** Ключ модели справочника (ADR-0046); может отсутствовать в справочнике этого выпуска (`modelUnknown`). */
  catalogModel: string;
  /**
   * Сверка `model` со справочником (ADR-0046, п. 7): `mismatch` — устройство
   * сообщает другую модель справочника, `notSupported` — модель не из
   * справочника. `null` — модель ещё не прочитана.
   */
  modelCheck: DeviceModelCheckState | null;

  /** Идентичность, прочитанная при последней успешной проверке связи. */
  model: string | null;
  serialNumber: string | null;
  macAddress: string | null;
  firmwareVersion: string | null;

  createdAt: string;
  updatedAt: string;
}

/** Что терминал сообщил о себе (`/ISAPI/System/deviceInfo`). */
export interface DeviceIdentity {
  model: string | null;
  serialNumber: string | null;
  macAddress: string | null;
  firmwareVersion: string | null;
}

/**
 * Сводка возможностей — для оператора, чтобы увидеть, что терминал подходит.
 * `null` у ёмкости — терминал её не сообщил.
 */
export interface DeviceCapabilitySummary {
  maxPersons: number | null;
  maxCards: number | null;
  maxFaces: number | null;
  cards: boolean;
  faces: boolean;
  events: boolean;
  captureFace: boolean;
  captureCard: boolean;
  doorControl: boolean;
}

/**
 * Состояние связи сервера с устройством (шаг 94, stage2-devices.md, «Архитектура»):
 * - `unconfigured`     — нет адреса или пароля, сертификат HTTPS не подтверждён,
 *                        адрес вне разрешённых сетей, пароль зашифрован другим ключом;
 * - `connecting`       — первое подключение ещё не завершилось;
 * - `online`           — на связи;
 * - `offline`          — нет связи, повтор по расписанию (пауза растёт до минуты);
 * - `authFailed`       — терминал не принял пароль: связь остановлена до смены пароля
 *                        или повторной проверки связи оператором;
 * - `identityMismatch` — отвечает другой терминал (серийный номер, MAC, сертификат);
 * - `unsupported`      — терминал не умеет обязательного;
 * - `disabled`         — выключено оператором.
 */
export const DEVICE_CONNECTION_STATES = [
  'unconfigured',
  'connecting',
  'online',
  'offline',
  'authFailed',
  'identityMismatch',
  'unsupported',
  'disabled',
] as const;
export type DeviceConnectionState = (typeof DEVICE_CONNECTION_STATES)[number];

/** Число записей на терминале (UserInfo/Count, CardInfo/Count, FDLib/Count); `null` — не сообщил. */
export interface DeviceRecordCounts {
  persons: number | null;
  cards: number | null;
  faces: number | null;
}

/**
 * Состояние связи — `GET /devices/:id/status`. Живёт в памяти сервера: после
 * перезапуска время начала состояния неизвестно, пока устройство не ответит.
 */
export interface DeviceStatus {
  deviceId: string;
  state: DeviceConnectionState;
  /** Когда устройство перешло в это состояние; `null` — не отслеживалось с запуска сервера. */
  since: string | null;
  /** Причина состояния — в том же виде, что ошибка API; `null` — причины нет (на связи). */
  error: { code: string; message: string } | null;
  /** Следующая попытка подключения; `null` — не запланирована (на связи или остановлено). */
  nextAttemptAt: string | null;
  /** Последний успешный обмен с устройством с запуска сервера. */
  lastSeenAt: string | null;
  /** Счётчики, прочитанные при последнем подключении. */
  counts: DeviceRecordCounts | null;
  /**
   * Счётчики изменились, пока связи не было: на терминале что-то меняли не
   * через систему. Повод для глубокой сверки (шаг 117).
   */
  countsChanged: boolean;
  /** Часы терминала при последней проверке (шаг 97); `null` — с запуска сервера не проверялись. */
  clock: DeviceClockStatus | null;
  /** Последняя смена IP-адреса с запуска сервера (шаг 123); `null` — не меняли. */
  network: DeviceNetworkChangeStatus | null;
}

/**
 * Итог последней проверки часов терминала (шаг 97, stage2-devices.md, «Время»):
 * - `inSync`    — расхождение в пределах допуска, пояс и режим верные;
 * - `corrected` — время, пояс или режим выставлены сервером;
 * - `untrusted` — часам сервера нет доверия: время терминалу не выставлялось;
 * - `failed`    — терминал не отдал время или не принял его (причина — в `error`).
 */
export const DEVICE_CLOCK_OUTCOMES = ['inSync', 'corrected', 'untrusted', 'failed'] as const;
export type DeviceClockOutcome = (typeof DEVICE_CLOCK_OUTCOMES)[number];

/** Часы терминала — живут в памяти сервера, как и состояние связи. */
export interface DeviceClockStatus {
  outcome: DeviceClockOutcome;
  /** Когда проверено. */
  checkedAt: string;
  /** Время терминала в момент проверки; `null` — прочитать не удалось. */
  deviceTime: string | null;
  /** Терминал минус сервер, мс, до поправки: плюс — спешит, минус — отстаёт. */
  skewMs: number | null;
  /** `manual` / `NTP` — как сообщил терминал. */
  timeMode: string | null;
  /** Смещение пояса терминала, минуты к востоку от UTC. */
  utcOffsetMinutes: number | null;
  /** Последняя поправка с запуска сервера. */
  correctedAt: string | null;
  error: { code: string; message: string } | null;
}

/**
 * Часы сервера (шаг 97): доверяем ли им настолько, чтобы выставлять время
 * терминалам. Источник доверия:
 * - `forced`      — задано переменной `DEVICE_CLOCK_TRUST` (`trusted` или `never`);
 * - `systemd`     — systemd-timesyncd подтвердил синхронизацию;
 * - `operator`    — оператор подтвердил время после загрузки сервера;
 * - `development` — режим разработки.
 */
export const SERVER_CLOCK_TRUST_SOURCES = ['forced', 'systemd', 'operator', 'development'] as const;
export type ServerClockTrustSource = (typeof SERVER_CLOCK_TRUST_SOURCES)[number];

export interface ServerClockStatus {
  trusted: boolean;
  /** Почему доверяем или (для `forced`) почему нет; `null` — не доверяем и подтверждения нет. */
  source: ServerClockTrustSource | null;
  /** Время сервера в момент ответа — оператор сверяет его со своими часами. */
  serverTime: string;
  /** Смещение пояса сервера, минуты к востоку от UTC: его получают терминалы. */
  utcOffsetMinutes: number;
  /** Подтверждение оператора возможно: доверие не задано переменной и ещё не получено. */
  canConfirm: boolean;
  /** Медиана расхождения часов терминалов с сервером, мс; `null` — не с чем сравнить. */
  devicesMedianSkewMs: number | null;
  /** Часы терминалов в среднем расходятся с сервером больше чем на 2 мин — похоже, неверно время сервера. */
  suspect: boolean;
}

/**
 * Итог проверки связи.
 *
 * `certificateUntrusted` — терминал по HTTPS отдал сертификат, который ещё не
 * закреплён (первое подключение) или отличается от закреплённого. Пароль ему
 * не отправлялся: оператор сначала подтверждает отпечаток.
 */
export type DeviceProbeResult =
  | {
      outcome: 'certificateUntrusted';
      fingerprint: string;
      /** Прежний закреплённый — если сертификат сменился. */
      pinnedFingerprint: string | null;
    }
  | {
      outcome: 'connected';
      identity: DeviceIdentity;
      capabilities: DeviceCapabilitySummary;
      /** `null` — HTTP. */
      certificate: { fingerprint: string; pinnedNow: boolean } | null;
    };
