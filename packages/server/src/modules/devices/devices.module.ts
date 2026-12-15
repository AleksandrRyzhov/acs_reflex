import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { SipDiagnosticsModule } from '../intercom/sip/sip-diagnostics.module';
import { SipAccountsRepository, SipPasswordCipher } from '../intercom/sip/sip-accounts.repository';
import { IntercomPhonebookRepository } from './intercom/intercom-phonebook.repository';
import {
  DEFAULT_PHONEBOOK_SYNC_SETTINGS,
  IntercomPhonebookSync,
  PHONEBOOK_SYNC_SETTINGS,
} from './intercom/intercom-phonebook-sync';
import { AppConfigService } from '../../config/app-config.service';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../../database/database.module';
import { AuditModule } from '../audit/audit.module';
import { PermissionsModule } from '../permissions/permissions.module';
import { DEVICE_ADDRESS_POLICY, DeviceAddressPolicy } from './connection/device-address-policy';
import { DEVICE_SECRET_CIPHER, DeviceSecretCipher } from './credentials/device-secret-cipher';
import { DeviceSecretKeyCheckService } from './credentials/device-secret-key-check.service';
import { DeviceAdoptionService } from './adoption/device-adoption.service';
import { DeviceCaptureService } from './capture/device-capture.service';
import { DEFAULT_DEVICE_CAPTURE_SETTINGS, DEVICE_CAPTURE_SETTINGS, DeviceCaptures } from './capture/device-captures';
import { PersonaCardsRepository } from '../personas/cards/persona-cards.repository';
import { DevicesController } from './devices.controller';
import { DevicesRepository } from './devices.repository';
import { DeviceConnectionService } from './connection/device-connection.service';
import { DeviceCopyService } from './copy/device-copy.service';
import { DeviceClients } from './connection/device-clients';
import { DeviceDiagnosticsService } from './diagnostics/device-diagnostics.service';
import { DeviceDiscoveryService } from './discovery/device-discovery.service';
import {
  DEFAULT_DEVICE_DISCOVERY_SETTINGS,
  DEVICE_DISCOVERY_SETTINGS,
  type DeviceDiscoverySettings,
} from './discovery/device-discovery.settings';
import { DEVICE_DISCOVERY_SOURCES, discoverySourceOf } from './discovery/discovery-source';
import {
  DgramSadpTransport,
  SADP_TRANSPORT,
  segmentSadpTargets,
  serverSadpInterfaces,
  type SadpTransport,
} from './discovery/isapi/sadp-transport';
import { SERVER_NETWORKS, systemServerNetworks } from './discovery/server-networks';
import { DeviceExchangeLog } from './diagnostics/device-exchange-log';
import { DevicePlacementService } from './placement/device-placement.service';
import {
  DEFAULT_DEVICE_CONNECTION_SETTINGS,
  DEVICE_CONNECTION_SETTINGS,
} from './connection/device-connection.constants';
import { DeviceConnections } from './connection/device-connections';
import { DevicesService } from './devices.service';
import { DEFAULT_ISAPI_TRANSPORT_SETTINGS, ISAPI_TRANSPORT_SETTINGS } from './isapi/isapi-client';
import { DeviceLanes } from './runtime/device-lanes';
import {
  DEFAULT_DEVICE_LANE_AGING_STEP_MS,
  DEFAULT_DEVICE_SHUTDOWN_DEADLINE_MS,
  DEFAULT_DEVICE_SUPERVISOR_TICK_MS,
  DEVICE_LANE_AGING_STEP_MS,
  DEVICE_RUNTIME_LIMITS,
  DEVICE_SHUTDOWN_DEADLINE_MS,
  DEVICE_SUPERVISOR_TICK_MS,
  type DeviceRuntimeLimits,
  deviceRuntimeLimitsFor,
} from './runtime/device-runtime.constants';
import { CLOCK_TRUST_PROBE, ClockTrust, SYSTEM_CLOCK_TRUST_PROBE } from './runtime/clock-trust';
import {
  DEFAULT_DEVICE_CLOCK_SETTINGS,
  DEVICE_CLOCK_SETTINGS,
  DeviceClocks,
  SERVER_CLOCK,
  SYSTEM_SERVER_CLOCK,
} from './runtime/device-clocks';
import { DeviceSupervisor } from './runtime/device-supervisor';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents } from './events/device-events';
import { DeviceEventsRepository } from './events/device-events.repository';
import {
  DEFAULT_PASSAGE_CONFIRMATION_SETTINGS,
  PASSAGE_CONFIRMATION_SETTINGS,
  PassageConfirmations,
} from './passages/passage-confirmations';
import { PassageOutcomesRepository } from './passages/passage-outcomes.repository';
import {
  DEFAULT_DEVICE_EVENT_STREAM_SETTINGS,
  DEVICE_EVENT_STREAM_SETTINGS,
  DeviceEventStreams,
} from './events/device-event-streams';
import { DevicePassagePhotos } from './events/device-passage-photos';
import {
  DEFAULT_PASSAGE_PHOTO_SETTINGS,
  FREE_DISK_SPACE,
  PASSAGE_PHOTO_SETTINGS,
  PassagePhotoStorage,
  SYSTEM_FREE_DISK_SPACE,
} from './events/passage-photo-storage';
import { EventsModule } from '../events/events.module';
import { PersonasRepository } from '../personas/personas.repository';
import { PersonaPinsRepository } from '../personas/pin/persona-pins.repository';
import { PIN_CIPHER, PinCipher } from '../personas/pin/pin-cipher';
import { TERMINAL_FACE_DERIVER, BunTerminalFaceDeriver } from './faces/terminal-face-deriver';
import { TerminalFaces } from './faces/terminal-faces';
import { DeviceSemaphores } from './runtime/semaphore';
import { DeviceDeepReconciler } from './sync/deep-reconcile';
import { DeviceControlService } from './settings/device-control.service';
import { DeviceNetworkChanges } from './settings/device-network-changes';
import {
  DEFAULT_DEVICE_NETWORK_SETTINGS,
  DEVICE_NETWORK_SETTINGS,
  DeviceNetworkService,
} from './settings/device-network.service';
import { DeviceSettingsRepository } from './settings/device-settings.repository';
import { DeviceSettingsService } from './settings/device-settings.service';
import {
  DEFAULT_DEVICE_SETTINGS_TIMING,
  DEVICE_SETTINGS_TIMING,
  DeviceTerminalSettings,
} from './settings/device-terminal-settings';
import { DeepReconcileService } from './sync/deep-reconcile.service';
import { DeviceSyncRepository } from './sync/device-sync.repository';
import { DeviceSyncService } from './sync/device-sync.service';
import { PersonaDevicesController } from './sync/persona-devices.controller';
import { DeviceTemplateAllocator } from './sync/device-template-allocator';
import { DEFAULT_SYNC_ROUND_BUDGET, SYNC_ROUND_BUDGET } from './sync/round-planner';
import { DEVICE_SYNC_RUNNER } from './sync/sync-runner';
import { DeviceSyncExecutor, syncDriverFactory, SYNC_DRIVER_FACTORY } from './sync/sync-executor';
import { ZktecoEvents } from './zkteco/zkteco-events';
import { ZktecoPushController } from './zkteco/zkteco-push.controller';
import { ZktecoPushHub } from './zkteco/zkteco-push-hub';
import { DEFAULT_SYNC_EXECUTOR_SETTINGS, DEVICE_SYNC_EXECUTOR_SETTINGS } from './sync/sync-failures';
import { SyncRoundPreparer } from './sync/sync-round-preparer';
import { DEFAULT_SYNC_TRIGGER_SETTINGS, DEVICE_SYNC_TRIGGER_SETTINGS, SyncTrigger } from './sync/sync-trigger';
import { TerminalPins } from './sync/terminal-pins';
import { PhotoVerdicts } from './faces/photo-verdicts';
import { PersonaPhotosRepository } from '../personas/photo/persona-photos.repository';
import { PhotoFiles } from '../personas/photo/photo-files';
import { PersonaHistoryWriter } from '../personas/history/persona-history.writer';
import { DEVICE_DRIVERS } from '@reflex/shared';

// AuthModule — SessionGuard, CsrfGuard.
// PermissionsModule — PermissionsGuard.
// AuditModule — DevicesService пишет device.* события.
// ISAPI_TRANSPORT_SETTINGS — таймауты и пороги транспорта (шаг 86); клиентов
// создают DeviceClients (шаг 94) и проверка связи (шаг 92),
// тесты подменяют значения.
// DeviceConnectionService — форма подключения и проверка связи (шаг 92).
// DeviceCopyService — копия устройства: новое устройство с подключением, параметрами
// и группами доступа образца, одной транзакцией в БД; на терминал — после принятия.
// DEVICE_SECRET_CIPHER, DEVICE_ADDRESS_POLICY — шаг 90; фабрики, а не useClass:
// параметры конструктора берутся из конфигурации, DI их не знает.
// Среда выполнения (шаг 93): DeviceSupervisor (тик), DeviceLanes (очереди
// устройств, их берёт и проверка связи), DeviceSemaphores (общие лимиты Pi);
// интервалы и лимиты — под DI-токенами, тесты их подменяют.
// Связь (шаг 94): DeviceConnections — машина состояний связи, её зовёт тик;
// DeviceClients — клиенты ISAPI и общий на устройство IsapiAuthGuard (его
// берёт и проверка связи); DEVICE_CONNECTION_SETTINGS — паузы и интервалы.
// Время (шаг 97): ClockTrust — доверие к часам сервера, DeviceClocks — часы
// терминалов (их зовёт DeviceConnections); CLOCK_TRUST_PROBE и SERVER_CLOCK —
// признаки хоста и часы сервера, тесты их подменяют. DeviceClocks экспортируется
// для health.
// Приём событий (шаг 100): DeviceEvents — выборка журнала терминала по курсору
// (её зовёт тик), DeviceEventsRepository — курсор и события терминала в журнале
// events (курсор сдвигает и карантин DeviceConnections); DEVICE_EVENT_SETTINGS —
// период опроса и лимит ожидания в дыре. EventsModule — партиции events.
// Поток событий (шаг 101): DeviceEventStreams — подписка subscribeEvent как
// сигнал для DeviceEvents и признак «на связи» для DeviceConnections;
// DEVICE_EVENT_STREAM_SETTINGS — heartbeat, сторож, паузы переподключения.
// Фиксация прохода по датчику (ADR-0024): PassageConfirmations — сопоставление
// проходов с «дверь открыта» после каждой выборки DeviceEvents, итоги — в
// passage_outcomes (PassageOutcomesRepository, экспортируется для журнала);
// PASSAGE_CONFIRMATION_SETTINGS — запас окна, ожидание, глубина.
// Кадры проходов (шаг 102): DevicePassagePhotos — выгрузка кадров на терминале
// по переключателю устройства и приём кадров из потока, PassagePhotoStorage — файлы
// по дням и их уборка раз в час, срок — StorageSettingsService (шаг 232, StorageModule);
// PASSAGE_PHOTO_SETTINGS — лимиты и интервалы,
// FREE_DISK_SPACE — свободное место (тесты «заполняют диск» подменой).
// Чтение журнала — JournalModule (ADR-0023): он импортирует этот модуль ради имён
// устройств и кадров проходов (PassagePhotoStorage экспортируется).
// PersonasRepository — провайдером здесь, а не импортом PersonasModule:
// тот через AccessGroupsModule уже импортирует DevicesModule, импорт замкнул
// бы цикл; репозиторий без состояния и зависимостей, второй экземпляр ничего
// не делит.
// Синхронизация (шаг 106): DeviceSyncRepository — что записано на терминалы
// (device_templates, device_personas), DeviceTemplateAllocator — номера шаблонов
// групп на устройстве; их зовёт раунд синхронизации (шаг 111).
// Когда синхронизировать (шаг 109): SyncTrigger — сигнал audit.committed,
// подключение и страховка (его зовёт тик); DEVICE_SYNC_TRIGGER_SETTINGS —
// дебаунс и интервалы; DEVICE_SYNC_RUNNER — раунд устройства.
// Раунд (шаг 111): SyncRoundPreparer — номера шаблонов и сверка одной
// транзакцией и план по фазам; SYNC_ROUND_BUDGET — сколько операций в раунде.
// Исполнитель (шаг 112): DeviceSyncExecutor — раунд через очередь устройства и
// запись применённого (он и есть DEVICE_SYNC_RUNNER); SYNC_DRIVER_FACTORY — драйвер
// устройства на раунд (тесты подставляют InMemoryDriver); DEVICE_SYNC_EXECUTOR_SETTINGS —
// пачки, backoff и паузы.
// Лица (шаг 114): TerminalFaces — производный JPEG для терминалов (кэш рядом с фото,
// семафор image); TERMINAL_FACE_DERIVER — сам Bun.Image, фабрикой, как генератор
// превью: тесты подменяют его, где пиксели лица не важны.
// Пины (шаг 115): TerminalPins — единственное место расшифровки пина, при отправке
// UserInfo. PIN_CIPHER и PersonaPinsRepository — провайдерами здесь, по той же
// причине, что PersonasRepository (цикл импорта); шифр строится из того же
// PIN_MASTER_KEY, состояния у него нет.
// Принятие (шаг 116): DeviceAdoptionService — проверка терминала и принятие с
// очисткой; драйвер берёт из SYNC_DRIVER_FACTORY, как раунд синхронизации.
// Глубокая сверка (шаг 117): DeviceDeepReconciler — список людей с терминала против
// device_personas (его зовёт SyncTrigger в слоте раунда устройства: ночью, при
// расхождении счётчиков после подключения, по кнопке); DeepReconcileService — кнопка.
// Приговор терминала фото: PhotoVerdicts — пометка «подходит / не подходит» у фото
// сотрудника или его удаление при явном отказе (persona.photoRejected / photoDiscarded)
// и история; PersonaPhotosRepository, PhotoFiles (освобождение файла) и
// PersonaHistoryWriter — провайдерами здесь, как PersonasRepository (цикл импорта),
// состояния у них нет.
// Статус синхронизации (шаг 118): DeviceSyncService — ход раунда, очередь по фазам и
// отказы устройства, сотрудник на устройствах, «перезалить всё»; кнопку «синхронизировать»
// ставит в слот раунда DeepReconcileService. PersonaDevicesController — GET /personas/:id/devices
// здесь, а не в PersonasModule: тот не может импортировать DevicesModule (цикл, см. выше).
// Управление (шаг 120): DeviceControlService — дверь (приоритет door, резервный слот очереди)
// и перезагрузка терминала.
// Параметры (шаг 121): DeviceSettingsService — выбор оператора в БД, DeviceSettingsRepository —
// device_settings, device_door_settings и варианты из capabilities; DeviceTerminalSettings —
// приведение терминала к ним (его зовёт тик); DEVICE_SETTINGS_TIMING — раз в час и повтор.
// Смена IP (шаг 123): DeviceNetworkService — проверки, запись адреса на терминал и проверка
// нового и старого адреса в фоне; DeviceNetworkChanges — её ход в памяти (статус устройства);
// DEVICE_NETWORK_SETTINGS — сколько ждать терминал.
// Health и диагностика (шаг 125): DeviceExchangeLog — время ответа и последние ошибки
// обмена в памяти (его кормят клиенты DeviceClients); DeviceDiagnosticsService —
// GET /devices/:id/diagnostics и агрегаты устройств для health (экспортируется).
// Снятие терминалом (шаг 124): DeviceCaptureService — снятие лица и карты и «недавние неизвестные
// карты»; DeviceCaptures — снятия в полёте и сколько терминал ещё занят брошенным снятием (одно на
// терминал; SyncTrigger не начинает раунд, пока терминал снимает); DEVICE_CAPTURE_SETTINGS — окна
// и паузы снятия (шаг 219, ADR-0043). PersonaCardsRepository — провайдером здесь, как PersonasRepository (цикл импорта).
// Размещение (шаг 131): DevicePlacementService — зона двери, вторая сторона и направления; только БД.
// Поиск в сети (шаг 222): DeviceDiscoveryService — поиск по требованию и сверка с системой;
// DEVICE_DISCOVERY_SOURCES — источники драйверов (SADP у isapi), SADP_TRANSPORT — сокеты
// (тесты шлют фейку на loopback), SERVER_NETWORKS — сети интерфейсов сервера,
// DEVICE_DISCOVERY_SETTINGS — окно и лимиты.
@Module({
  imports: [DatabaseModule, AuthModule, PermissionsModule, AuditModule, EventsModule, SipDiagnosticsModule, StorageModule],
  controllers: [DevicesController, PersonaDevicesController, ZktecoPushController],
  providers: [
    DevicesRepository,
    DevicesService,
    ZktecoPushHub,
    ZktecoEvents,
    DeviceConnectionService,
    DeviceCopyService,
    DevicePlacementService,
    DeviceDiscoveryService,
    { provide: DEVICE_DISCOVERY_SETTINGS, useValue: DEFAULT_DEVICE_DISCOVERY_SETTINGS },
    {
      provide: SADP_TRANSPORT,
      useFactory: (settings: DeviceDiscoverySettings) =>
        new DgramSadpTransport({
          interfaces: serverSadpInterfaces,
          targets: segmentSadpTargets,
          // Each terminal answers every copy of the probe: three targets on each interface.
          maxReplies: settings.maxDevices * 8,
          maxReplyBytes: settings.maxReplyBytes,
        }),
      inject: [DEVICE_DISCOVERY_SETTINGS],
    },
    {
      provide: DEVICE_DISCOVERY_SOURCES,
      useFactory: (sadpTransport: SadpTransport, settings: DeviceDiscoverySettings) =>
        DEVICE_DRIVERS.map((driver) => discoverySourceOf(driver, { sadpTransport, settings })).filter(
          (source): source is NonNullable<typeof source> => source !== null,
        ),
      inject: [SADP_TRANSPORT, DEVICE_DISCOVERY_SETTINGS],
    },
    { provide: SERVER_NETWORKS, useValue: systemServerNetworks },
    DeviceAdoptionService,
    DeviceClients,
    DeviceExchangeLog,
    DeviceDiagnosticsService,
    DeviceCaptureService,
    DeviceCaptures,
    { provide: DEVICE_CAPTURE_SETTINGS, useValue: DEFAULT_DEVICE_CAPTURE_SETTINGS },
    PersonaCardsRepository,
    DeviceConnections,
    { provide: DEVICE_CONNECTION_SETTINGS, useValue: DEFAULT_DEVICE_CONNECTION_SETTINGS },
    ClockTrust,
    DeviceClocks,
    { provide: CLOCK_TRUST_PROBE, useValue: SYSTEM_CLOCK_TRUST_PROBE },
    { provide: DEVICE_CLOCK_SETTINGS, useValue: DEFAULT_DEVICE_CLOCK_SETTINGS },
    { provide: SERVER_CLOCK, useValue: SYSTEM_SERVER_CLOCK },
    DeviceEvents,
    DeviceEventsRepository,
    PersonasRepository,
    { provide: DEVICE_EVENT_SETTINGS, useValue: DEFAULT_DEVICE_EVENT_SETTINGS },
    PassageConfirmations,
    PassageOutcomesRepository,
    { provide: PASSAGE_CONFIRMATION_SETTINGS, useValue: DEFAULT_PASSAGE_CONFIRMATION_SETTINGS },
    DeviceEventStreams,
    { provide: DEVICE_EVENT_STREAM_SETTINGS, useValue: DEFAULT_DEVICE_EVENT_STREAM_SETTINGS },
    DevicePassagePhotos,
    PassagePhotoStorage,
    { provide: PASSAGE_PHOTO_SETTINGS, useValue: DEFAULT_PASSAGE_PHOTO_SETTINGS },
    { provide: FREE_DISK_SPACE, useValue: SYSTEM_FREE_DISK_SPACE },
    DeviceLanes,
    DeviceSupervisor,
    DeviceSyncRepository,
    DeviceTemplateAllocator,
    SyncRoundPreparer,
    { provide: SYNC_ROUND_BUDGET, useValue: DEFAULT_SYNC_ROUND_BUDGET },
    SyncTrigger,
    DeviceDeepReconciler,
    DeepReconcileService,
    DeviceSyncService,
    DeviceControlService,
    DeviceNetworkChanges,
    DeviceNetworkService,
    { provide: DEVICE_NETWORK_SETTINGS, useValue: DEFAULT_DEVICE_NETWORK_SETTINGS },
    DeviceSettingsRepository,
    DeviceSettingsService,
    DeviceTerminalSettings,
    {
      provide: SipPasswordCipher,
      useFactory: (config: AppConfigService) => new SipPasswordCipher(config.pinMasterKey),
      inject: [AppConfigService],
    },
    SipAccountsRepository,
    IntercomPhonebookRepository,
    IntercomPhonebookSync,
    { provide: PHONEBOOK_SYNC_SETTINGS, useValue: DEFAULT_PHONEBOOK_SYNC_SETTINGS },
    { provide: DEVICE_SETTINGS_TIMING, useValue: DEFAULT_DEVICE_SETTINGS_TIMING },
    { provide: DEVICE_SYNC_TRIGGER_SETTINGS, useValue: DEFAULT_SYNC_TRIGGER_SETTINGS },
    DeviceSyncExecutor,
    { provide: DEVICE_SYNC_RUNNER, useExisting: DeviceSyncExecutor },
    { provide: DEVICE_SYNC_EXECUTOR_SETTINGS, useValue: DEFAULT_SYNC_EXECUTOR_SETTINGS },
    {
      provide: SYNC_DRIVER_FACTORY,
      useFactory: (clients: DeviceClients, hub: ZktecoPushHub) => syncDriverFactory(clients, hub),
      inject: [DeviceClients, ZktecoPushHub],
    },
    TerminalFaces,
    PhotoVerdicts,
    PersonaPhotosRepository,
    PhotoFiles,
    PersonaHistoryWriter,
    TerminalPins,
    PersonaPinsRepository,
    {
      provide: PIN_CIPHER,
      useFactory: (config: AppConfigService) => new PinCipher(config.pinMasterKey),
      inject: [AppConfigService],
    },
    { provide: TERMINAL_FACE_DERIVER, useFactory: () => new BunTerminalFaceDeriver() },
    { provide: DEVICE_SUPERVISOR_TICK_MS, useValue: DEFAULT_DEVICE_SUPERVISOR_TICK_MS },
    { provide: DEVICE_LANE_AGING_STEP_MS, useValue: DEFAULT_DEVICE_LANE_AGING_STEP_MS },
    { provide: DEVICE_SHUTDOWN_DEADLINE_MS, useValue: DEFAULT_DEVICE_SHUTDOWN_DEADLINE_MS },
    {
      provide: DEVICE_RUNTIME_LIMITS,
      useFactory: (config: AppConfigService) => deviceRuntimeLimitsFor(config.memoryProfile.name),
      inject: [AppConfigService],
    },
    {
      provide: DeviceSemaphores,
      useFactory: (limits: DeviceRuntimeLimits) => new DeviceSemaphores(limits),
      inject: [DEVICE_RUNTIME_LIMITS],
    },
    { provide: ISAPI_TRANSPORT_SETTINGS, useValue: DEFAULT_ISAPI_TRANSPORT_SETTINGS },
    {
      provide: DEVICE_SECRET_CIPHER,
      useFactory: (config: AppConfigService) => new DeviceSecretCipher(config.pinMasterKey),
      inject: [AppConfigService],
    },
    DeviceSecretKeyCheckService,
    {
      provide: DEVICE_ADDRESS_POLICY,
      useFactory: (config: AppConfigService) =>
        new DeviceAddressPolicy(config.deviceAllowedNetworks, { allowLoopback: !config.isProduction }),
      inject: [AppConfigService],
    },
  ],
  exports: [
    DevicesService,
    DevicesRepository,
    PassagePhotoStorage,
    // Журнал: итог прохода по датчику в строке прохода (ADR-0024).
    PassageOutcomesRepository,
    ISAPI_TRANSPORT_SETTINGS,
    DEVICE_SECRET_CIPHER,
    DEVICE_ADDRESS_POLICY,
    DeviceSecretKeyCheckService,
    DeviceClocks,
    // Отчёты по расписанию (шаг 166): не запускаются, пока часам сервера нет доверия.
    ClockTrust,
    DeviceDiagnosticsService,
    // Фотоконтроль: состояние связи в заголовке окна устройства.
    DeviceConnections,
    // Домофония (шаг 176): `TwoWayAudio/open|close` — в очереди устройства с приоритетом двери, клиенты — те же.
    DeviceClients,
    // Дверь из разговора (шаг 215): та же команда, что у обычной двери, через очередь `door`.
    DeviceControlService,
    DeviceLanes,
    // Кнопка «Центр» (шаг 178): `voiceTalkEvent` из потока событий — сигнал движку вызовов.
    DeviceEventStreams,
    // Health-check (шаг 81): место на диске тем же способом, что у кадров проходов.
    FREE_DISK_SPACE,
  ],
})
export class DevicesModule {}
