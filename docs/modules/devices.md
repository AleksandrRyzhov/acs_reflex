# Модуль devices — терминалы ISAPI

`packages/server/src/modules/devices/` (~90 файлов) · План и обоснования — [stage2-devices.md](../plan/stage2-devices.md) ·
Профиль терминала — [ADR-0011](../adr/0011-device-profile-iflow-f-kd-3323pmc.md) · Образцы ответов —
[docs/iflow/recon/](../iflow/recon/F-KD-3323PMC-V4.48.40/README.md) · Справочник ISAPI — [docs/iflow/](../iflow/)

Поддерживаемое железо: iFlow F-KD-3323PMC (Hikvision-совместимый, прошивка V4.48.40) — [справочник устройств](#справочник-устройств). Потоки —
[DATA_FLOW §2–3, §7](../DATA_FLOW.md#2-синхронизация-бд--терминалы).

## Правила модуля (обязательны)

1. Тела запросов и ответов ISAPI, `Authorization`, пароль устройства и пин **не логируются** и не попадают в ошибки
   (ответ `UserInfo/Search` содержит пины открытым текстом). В лог — метод, путь без query, статус, `subStatusCode`.
2. К терминалу — только через драйвер и `DeviceLane`; никакого `fetch` из сервисов.
3. Сервисы сотрудников, групп и расписаний устройство не вызывают: изменение → `audit.committed` → сверка.
4. Работа с терминалом — вне транзакции БД.
5. Лимиты и форматы — из `device_capabilities`, не константами.
6. События терминала — только `INSERT` в `events` (`type IS NULL`) и только через курсор `AcsEvent`; поток — сигнал.
7. Триггеры и функции БД не используются.
8. В тестах фон выключен; терминал — `startFakeIsapiDevice()` на порту 0 или `InMemoryDriver`.
9. Спорное поведение терминала не угадывается: проверяется скриптом разведки, образец кладётся в `docs/iflow/recon/`.
10. «Кто куда допущен» (группы устройства, устройства группы, расписание группы на устройстве) читается **только через
    `effectiveGrantsSql`** (`modules/access-groups/effective-grants.sql.ts`, [ADR-0026](../adr/0026-access-by-zones.md),
    п. 4): сверка (`desiredTerminalStateSql`, `reconcileTemplates`, `findGroupDeviceIds`), распределитель шаблонов и
    отказ в удалении (`findAccessGroupsUsing`), счётчик `accessGroupCount`. Свой JOIN на таблицы состава групп — ошибка
    ревью: сверка удалит с терминала каждого, кого такой JOIN «не пустит». Таблицу напрямую трогают только писатели.
    С шага 137 фрагмент читает `access_group_zones` + `access_group_zone_doors`: группа пускает через все двери зоны
    строки или только через выбранные; дверь без зоны не пускает никого.

## Структура

| Папка | Ключевые классы | Что делает |
|---|---|---|
| `isapi/` | `IsapiClient`, `IsapiAuthGuard`, `DigestContext`, `xml.ts`, `multipart.ts`, `time.ts`, `isapi-errors.ts` | Транспорт: digest MD5/SHA-256, правила 401, классы ошибок a–e, XML без DOCTYPE, потоковый multipart, время ISAPI ([ADR-0012](../adr/0012-isapi-transport.md)) |
| `driver/` | `AccessDeviceDriver`, `IsapiDriver`, `InMemoryDriver` | Узкий интерфейс операций терминала; `InMemoryDriver` — для тестов планировщика. С шага 176 — и канал звука [домофонии](intercom.md#разговор--intercomtalks-шаг-176): `openTalk()` (`PUT TwoWayAudio/channels/1/open` → `sessionId`, занят — `invalidOperation`) и `closeTalk(sessionId | null)` (без `sessionId` — снять застрявший сеанс); идут через `DeviceLane` с приоритетом `door`. С шага 178 — `callSignal('answer' | 'hangUp')` (`PUT VideoIntercom/callSignal?format=json`, ответ и отбой «Центра»; `reject` драйвер не умеет: терминал объявит «линия занята»). `IsapiDriver` без лимитов (`null`) — только для разговора, сверка с ним бросает |
| `runtime/` | `DeviceSupervisor`, `DeviceLane(s)`, `DeviceSemaphores`, `ClockTrust`, `DeviceClocks` | Тик 1 с, очередь устройства, лимиты Pi, доверие к часам и выставление времени ([ADR-0014](../adr/0014-device-time.md)) |
| `connection/` | `DeviceConnections`, `DeviceConnectionService`, `DeviceClients`, `device-capabilities.ts`, `DeviceAddressPolicy` | Машина состояний связи, проверка связи (probe), capabilities (с шага 175 — и порт RTSP `rtsp_port` из `Security/adminAccesses` для [домофонии](intercom.md), с шага 176 — предел разговора `talk_time_seconds` из `VideoIntercom/operationTime`, с шага 217 — канал видео `video_channel` из `Streaming/channels`; `CAPABILITIES_READ_VERSION` = 8), разрешённые сети |
| `credentials/` | `DeviceSecretCipher`, `DeviceSecretKeyCheckService` | Пароль устройства: AES-256-GCM, ключ HKDF из `PIN_MASTER_KEY` ([ADR-0021](../adr/0021-device-secrets-and-identity.md)) |
| `adoption/` | `DeviceAdoptionService`, `classify.ts` | Принятие: до него ничего не пишется и не читается; «Оставить сотрудников системы» или «Очистить терминал» ([Принятие](#принятие)) |
| `events/` | `DeviceEvents`, `DeviceEventStreams`, `ContiguousWindow`, `DevicePassagePhotos`, `PassagePhotoStorage` | Приём событий по курсору, поток-сигнал, кадры проходов ([ADR-0016](../adr/0016-event-ingestion-protocol.md), [0017](../adr/0017-passage-photos.md)). Часть `voiceTalkEvent` с `target.unitType: "center"` — кнопка «Центр» (шаг 178): не событие журнала (нет `serialNo`, курсор и `events` не трогаются), а сигнал `onCenterCall(deviceId, request|cancel, currentEvent)` для [домофонии](intercom.md#кнопка-центр-шаг-178) |
| `passages/` | `PassageConfirmations`, `match-passages.ts` | Фиксация прохода по датчику двери → `passage_outcomes` ([ADR-0024](../adr/0024-passage-confirmation-door-sensor.md)) |
| `payload/` | `user-info.ts`, `card-face.ts`, `week-plan.ts`, `payload-versions.ts` | Сборка тел ISAPI из БД; `PAYLOAD_VERSION` / `FACE_PROFILE_VERSION` — смена = полная перезаливка ([ADR-0018](../adr/0018-terminal-mapping.md)) |
| `sync/` | `SyncTrigger`, `SyncRoundPreparer`, `DeviceSyncExecutor`, `round-planner.ts`, `DeviceSyncRepository`, `DeviceDeepReconciler`, `TerminalPins` | Сверка желаемого и применённого, раунды, исполнитель, глубокая сверка ([ADR-0019](../adr/0019-desired-state-reconciliation.md), [0020](../adr/0020-audit-committed-signal.md)) |
| `faces/` | `TerminalFaces`, `BunTerminalFaceDeriver` (`Bun.Image`), `PhotoVerdicts` | JPEG для терминала (`<sha>.terminal.vN.jpg`), приговор терминала фото |
| `settings/` | `DeviceSettingsService`, `DeviceTerminalSettings`, `DeviceControlService`, `DeviceNetworkService`, `recognition-settings.ts` | Параметры двери/терминала/распознавания, дверь и перезагрузка, смена IP ([ADR-0022](../adr/0022-device-settings-and-network.md)) |
| `capture/` | `DeviceCaptureService`, `DeviceCaptures` | Снятие лица и карты терминалом (одно на устройство, синхронизация ждёт). Отмены у терминала нет (В22): отмену делает сервер по обрыву запроса браузера и помнит, сколько терминал ещё занят; очередь ≤ 5 с, молчание после окна — обрыв связи ([ADR-0043](../adr/0043-terminal-capture-cancel-and-loss.md)) |
| `copy/` | `DeviceCopyService` | Второе устройство «как первое» — только БД |
| `placement/` | `DevicePlacementService` | [Размещение двери](#размещение-двери): зона, вторая сторона, направления — только БД |
| `diagnostics/` | `DeviceDiagnosticsService`, `DeviceExchangeLog` | Health и диагностика из памяти, без запросов к терминалу. Строка справочника — хеш в базе против желаемого списка (шаг 214) |
| `discovery/` | `DeviceDiscoveryService`, `discoverySourceOf`, `SERVER_NETWORKS` | [Поиск в сети](#поиск-в-сети): общая часть — источники драйверов, сверка с системой и справочником |
| `discovery/isapi/` | `SadpDiscoverySource`, `DgramSadpTransport`, `sadp-messages.ts` | SADP — источник драйвера `isapi` (ADR-0046, п. 8) |
| `catalog/` | `driverOf` | Драйвер устройства по записи [справочника](#справочник-устройств) — точка выбора драйвера |
| `cli/` | `isapi-recon.ts` | Разведка живого терминала — не часть сервера |

## Жизненный цикл устройства

```mermaid
stateDiagram-v2
  [*] --> unconfigured: создано без host
  unconfigured --> connecting: PUT /connection
  connecting --> online: deviceInfo + capabilities
  connecting --> offline: сеть (backoff с джиттером ≤ 60 с)
  connecting --> authFailed: 401 на свежем nonce (стоп, без авто-повторов)
  connecting --> identityMismatch: другой серийный номер (карантин, adoption_state = replaced)
  connecting --> unsupported: нет обязательных возможностей
  offline --> connecting
  authFailed --> connecting: новый пароль / «повторить»
  online --> offline
  online --> disabled: PUT /enabled false
  disabled --> connecting
```

`adoption_state`: `new` → (`POST /adoption`) → `adopted`; `replaced` — подменённый терминал, до
`POST /confirm-replacement`. Синхронизация, приём событий, кадры и настройки работают только для `adopted`.

## Фоновые циклы (DeviceSupervisor, тик 1 с)

| Что | Когда |
|---|---|
| Подключение / переподключение | backoff ≤ 60 с; при подключении — `deviceInfo`, capabilities (если сменилась прошивка или `read_version`), часы, догон событий, поток, полный раунд |
| Проверка связи online-устройства | раз в `livenessIntervalMs`, если поток или обмен молчали |
| Часы терминала | при подключении и раз в час; расхождение > 3 с → `PUT /ISAPI/System/time` (если `ClockTrust`) |
| Приём событий | по сигналу потока и страховочным опросом |
| Синхронизация | `audit.committed` (debounce 500 мс / ≤ 2 с), подключение, страховка раз в 5 мин, ночная глубокая сверка (разнесена по 3 ч) |
| Настройки терминала | при подключении, изменении и раз в час: чтение → сравнение → запись объекта целиком. У модели с домофонией туда же SIP/1 и `callPriority` (шаг 214): `FIXED_TERMINAL_SETTINGS_VERSION` в цели прохода, смена версии перезаливает уже принятые |
| Справочник номеров | `intercom.number*`, `device.placement*`, принятие (debounce 500 мс), подключение и раз в сутки. Хеш сошёлся — терминал не читаем. Глубокая сверка читает книгу и удаляет чужие записи; строку хеша без изменения не переписывает. Людей не трогает |
| Очистка кадров проходов (`PassagePhotoStorage`) | целыми днями старше срока; срок — `storage_settings` (шаг 232), читается при каждой операции; уборка раз в час и сразу после смены срока |

Остановка: `DeviceSupervisor.onModuleDestroy` ждёт задачи всех очередей до 8 с.

## API

Все маршруты `/api/devices`, сессия + права; изменяющие — с CSRF.

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /devices` · `GET /:id` | `devices.view` | — | `DeviceItem[]` / `DeviceItem` |
| `GET /devices/statuses` · `GET /:id/status` | `devices.view` | — | `DeviceStatus[]` / `DeviceStatus` (из памяти) |
| `GET /:id/diagnostics` | `devices.view` | — | `DeviceDiagnostics` |
| `GET /devices/clock` · `POST /clock/confirm` | `view` / `manage` | — | `ServerClockStatus` |
| `POST /devices` | `devices.manage` | `createDeviceSchema` (`saveDeviceSchema` + `catalogModel`) | `DeviceItem` |
| `PUT /:id` | `devices.manage` | `saveDeviceSchema` (модель не меняется) | `DeviceItem` |
| `POST /:id/copy` | `devices.manage` | `copyDeviceSchema` | `DeviceItem` |
| `PUT /:id/connection` | `devices.manage` | `saveDeviceConnectionSchema` (host, port, scheme, login, password) | `DeviceItem` |
| `POST /:id/probe` | `devices.manage` | `probeDeviceSchema` | `DeviceProbeResult` |
| `PUT /:id/enabled` | `devices.manage` | `setDeviceEnabledSchema` | `DeviceItem` |
| `PUT /:id/passage-photos` | `devices.manage` | `setPassagePhotosSchema` | `DeviceItem` |
| `PUT /:id/placement` | `devices.manage` | `saveDevicePlacementSchema` | `DeviceItem` ([размещение](#размещение-двери)) |
| `POST /:id/placement/preview` | `devices.manage` | `saveDevicePlacementSchema` | `PlacementImpact` (кого дверь начнёт и перестанет пускать, только чтение, [шаг 138](#размещение-двери)) |
| `GET /devices/placement-reference` | `devices.manage` | — | `DevicePlacementReference` (нескрытые зоны для окна размещения) |
| `POST /devices/discovery/search` | `devices.manage` | — | `DeviceDiscoveryResult` ([поиск в сети](#поиск-в-сети); 503 `device.discoveryUnavailable`) |
| `GET /:id/settings` | `devices.view` | — | `DeviceSettingsView` |
| `POST /:id/settings/read` | `devices.view` | — | `DeviceSettingsReading` (чтение с терминала) |
| `PUT /:id/settings` | `devices.manage` | `saveDeviceSettingsSchema` | `DeviceSettingsView` (сначала терминал, потом БД) |
| `POST /:id/adoption/inspect` · `POST /:id/adoption` | `devices.manage` | — / `adoptDeviceSchema` | `DeviceAdoptionInspection` / `DeviceItem` |
| `POST /:id/confirm-replacement` | `devices.manage` | — | `DeviceItem` |
| `GET /:id/sync` | `devices.view` | — | `DeviceSyncOverview` |
| `POST /:id/sync` · `/full-resync` · `/deep-reconcile` | `devices.manage` | — | 204 (ставит работу в очередь) |
| `POST /doors` | `devices.control` | `doorCommandSchema` | `DoorsCommandResult` — команда всем включённым устройствам (пожар, блокировка, отбой; аудит 2026-10), итог по каждому; принятые пишутся в журнал как одиночные |
| `POST /:id/door` | `devices.control` | `doorCommandSchema`: `open` \| `holdOpen` \| `holdClosed` \| `normal` | 204 |
| `POST /:id/reboot` | `devices.manage` | — | 204 |
| `POST /:id/network/inspect` · `POST /:id/network` | `devices.manage` | — / `changeDeviceNetworkSchema` | `DeviceNetworkView` / `DeviceNetworkChangeStatus` |
| `GET /devices/capture/sources` | `personas.view` | — | `DeviceCaptureSource[]` |
| `GET /devices/capture/unknown-cards` | `personas.update` | — | `UnknownCard[]` |
| `POST /:id/capture/face` | `personas.update` | — | JPEG (сохраняется обычным `PUT /personas/:id/photo`) |
| `POST /:id/capture/card` | `personas.view` | — | `CapturedCard` |
| `DELETE /:id` | `devices.manage` | `?notCleared=true&detachAccessGroups=true` | 204 |

<a id="health"></a>`GET /api/health` (модуль `health`, без сессии и лицензии; тип — `HealthResponse` в `shared`):
`status` — `ok`, `degraded` (200, есть `problems`) или `down` (503: база не ответила на `SELECT 1` за 2 с или на
диске данных меньше 256 МиБ); `problems` — коды для мониторинга (`HEALTH_PROBLEMS`: место < 1 ГиБ, чужой ключ
пин-кодов или паролей устройств, нет генератора превью, часы, партиции журнала меньше чем на месяц вперёд, ограниченный
режим или grace-период лицензии, Telegram-бот без связи 15 минут или с чужим ключом токена —
[notifications](notifications.md#состояние-бота); неудачная задача автоархива журнала `events.archiveFailing` — до
первой удачной, [storage](storage.md#архив-журнала); прогноз заполнения карты `disk.fillingSoon` (< 30 дней) и
`disk.fillingFast` (< 7, на главной красным — `HEALTH_URGENT_PROBLEMS`), при `disk.low` не ставятся — [storage](storage.md#прогноз-заполнения),
`disk.daysLeft`); версия, `uptimeSeconds`, время ответа базы, свободное место, признаки часов
(`trusted`, `suspect`) и агрегаты устройств — без имён, адресов и id; без базы `devices: null`. Время сервера
health не отдаёт (ADR-0014). Ответ не кэшируется (`Cache-Control: no-store`).

## Справочник устройств

Шаг 230, [ADR-0046](../adr/0046-device-catalog.md). Какие модели можно добавить и каким кодом с ними говорить —
`shared/src/devices/catalog.ts` (`DEVICE_CATALOG`), в коде, пополняется выпуском. Оператор справочник только видит.

**Запись** (`DeviceCatalogModel`): `key` (хранится в `devices.catalog_model`), `vendor` (имя — `UI_MESSAGES.devices.vendors`),
`name` (как на коробке), `reportedModels` (что устройство сообщает в `deviceInfo.model`), `driver` (`isapi`), `kind`
(`faceTerminal` | `controller`), `intercom`, `testedFirmware` (подпись, не запрет), `profile` (ADR профиля), `addable`.
Лимитов и форматов в записи нет — они в `device_capabilities`. Подпись «iFlow F-KD-3323PMC» —
`UI_MESSAGES.devices.catalogModelLabel(entry)`. Сейчас запись одна — `iflow.f-kd-3323pmc`.

**Записи не удаляются.** Снятая с поддержки модель — `addable: false`: новые не добавить (ни созданием, ни копией),
уже добавленные работают.

**Где действует:**

- **Создание** — `catalogModel` обязателен и только из `addable`, иначе 400 с `fieldErrors.catalogModel` = текст
  `device.modelNotSupported`. `PUT /:id` модель не меняет. В журнале `device.created` — `catalogModel` в `params`.
- **Копия** берёт модель источника; источник снятой модели — `device.modelNotSupported`.
- **Проверка связи** (`probe`): после `deviceInfo`, до сохранения идентичности — `checkReportedModel`
  (`connection/device-model-check.ts`): `deviceInfo.model` ищется в `reportedModels` записей драйвера устройства
  (точно, после `trim`). Совпала с моделью устройства — дальше; с другой записью — `device.modelMismatch {expected,
  actual}` (409); нет в справочнике или пусто — `device.modelNotSupported {model}` (422). Идентичность и сертификат
  при отказе не сохраняются, пароль остаётся — как при других отказах.
- **Принятие** (и после `replaced`) — та же сверка по сохранённой `devices.model` до любого обращения к терминалу.
- **Подключение** (`DeviceConnections`, `acceptIdentity`): непринятое устройство сверяется так же, как при проверке
  связи, — чужая модель даёт состояние `unsupported` с `device.modelMismatch` / `device.modelNotSupported`, связь не
  держится (повтор — раз в `backoffMaxMs`), идентичность не пишется, к терминалу — только `deviceInfo`. Принятое
  модель **не** сверяет: расхождение видно в `DeviceItem.modelCheck` (`ok` | `mismatch` | `notSupported`; `null` —
  модель ещё не прочитана), предупреждение на странице — только у принятого.
- **Ключа нет в справочнике** (система откатилась на старый выпуск) — `connectionGap` = `modelUnknown`, проверяется
  первым: связь не держится, состояние `unconfigured` с `device.modelUnknown`; проверка связи и принятие — тот же отказ.

**Клиент** (шаг 231): выбор модели — `components/devices/DeviceModelSelect.tsx` (только `addable`, группы по
производителю, единственная запись выбрана заранее) — первым полем ручного ввода в мастере добавления (шаг 225).
Копия показывает модель образца текстом. Список — колонка «Модель», страница устройства — строка «Производитель и
модель» над `model` из `deviceInfo`; ключа нет в справочнике — «Неизвестная модель» серым. `modelCheck` не `ok` —
оранжевый `Alert` `UI_MESSAGES.devices.catalog.modelCheckNote` (у неизвестного ключа его нет: причину даёт статус
`device.modelUnknown`, панель принятия при нём скрыта, как у ненастроенного). Раздел домофонии — только при
`intercom: true` модели. Отказы проверки связи — текстом сервера в панели проверки, без идентичности.

**Точка выбора драйвера** — `driverOf(device)` (`catalog/device-driver.ts`) и `switch` с `assertNever` в
`syncDriverFactory` (`sync/sync-executor.ts`) и `DeviceClients.build`. Второй драйвер ломает сборку ровно здесь.
Остальной код ISAPI вызывается только для устройств драйвера `isapi` (ADR-0046, итоги, «Потом»).

**Как добавить модель того же драйвера** (ADR-0046, п. 11):

1. Разведка живого устройства — `devices/cli/isapi-recon.ts read|behavior`, образцы — в `docs/iflow/recon/<модель>/`.
2. Профиль модели — свой ADR (как [ADR-0011](../adr/0011-device-profile-iflow-f-kd-3323pmc.md)): что проверено, что нет.
3. Доработка кода интеграции, если профиль требует; тесты на фейке (`startFakeIsapiDevice({ identity: { model } })`).
4. Запись в `DEVICE_CATALOG`: новый `key`, `reportedModels` не пересекаются с записями того же драйвера
   (`catalog.spec.ts`), производитель — в `DEVICE_VENDORS` и `UI_MESSAGES.devices.vendors`.
5. Выпуск. Миграция не нужна: CHECK на `catalog_model` нет.

**Новый драйвер** (свои контроллеры, другой протокол) — свой ADR и план: интерфейс драйвера, перенос модулей ISAPI,
перевод событий в коды системы.

**Тесты:** `testing/catalog-model.ts` — `addCatalogModel()` подменяет справочник на время теста (вторая запись
`SECOND_TEST_MODEL`); e2e-клиент подставляет `catalogModel` в `POST /devices` по умолчанию (`TEST_CATALOG_MODEL`),
`catalogModel: undefined` — запрос без поля. Фейк для разработки с моделью не из справочника — `bun run dev:devices`
(последний порт, DS-K1T671M).

## Поиск в сети

Шаг 222, [ADR-0044](../adr/0044-device-discovery-activation-adoption.md) (п. 1–3, «Пересмотр 2026-11-01»), разведка
В23–В25. **Только подсеть сервера**: терминал из чужой подсети отвечает на поиск по адресу отправителя, и без
маршрута ответ не доходит (В27). Пароль и адрес терминалу задаёт монтажник на его экране — активации из системы нет.

- `POST /devices/discovery/search` — по требованию (окно добавления, «Искать снова»), в фоне поиска нет. Один поиск на
  сервер: второй запрос во время поиска ждёт тот же; готовый результат отдаётся 10 с без новой рассылки. В памяти, на
  диск ничего, аудита нет.
- **Источники драйверов** (ADR-0046, п. 8, 10): `discoverySourceOf(driver)` — `switch` с `assertNever`; у `isapi` —
  `SadpDiscoverySource`. Новый драйвер — своя ветка.
- **SADP** (`discovery/isapi/`): `<Probe><Uuid/><Types>inquiry</Types></Probe>` с сокета на каждом IPv4-адресе сервера
  (кроме loopback и /32) на `239.255.255.250:37020`, `255.255.255.255` и broadcast подсети; окно 3 с. Терминал
  отвечает на **тот же сокет** (временный порт) — порт 37020 не занимается, с SADP Tool на том же компьютере не
  конфликтует. Все сокеты закрываются по концу окна. Ни один не отправил — 503 `device.discoveryUnavailable` (в лог —
  коды ОС).
- **Разбор** `ProbeMatch` — `isapi/xml.ts` (без DOCTYPE), не больше 16 КиБ, поле ≤ 128, MAC и IPv4 по форме, `Uuid`
  наш; иначе ответ отброшен (ответ не подписан — подсказка, а не удостоверение, ADR-0044, п. 2). Поля приводятся к
  виду `deviceInfo`: MAC `88:DE:39:…`, прошивка `V4.48.40 build 260629`; модель (`DeviceDescription`) и серийный номер
  (`DeviceSN`) совпадают с `deviceInfo` буква в букву (В24). Дубли — по MAC.
- **Сверка**: `inSystem` — по серийному номеру, иначе по MAC (без учёта регистра; один запрос
  `findByIdentities`); `catalogModel` — `matchReportedModel`, `addable: false` — `null`; `addressAllowed` —
  `DeviceAddressPolicy`; `sameSubnet` — сети интерфейсов сервера. Порядок: новые → неактивированные → в системе → не
  поддерживается; внутри — по адресу. `retired` («был в системе», шаг 221) — последнее удаление с этим серийным номером
  (`device_retirements`, один запрос `findRetiredBySerials`), только если устройство не `inSystem`.
- **В лог** — только числа (`discovery: N devices, K ms`), без тел, серийных номеров и MAC.
- **Тесты**: `testing/fake-sadp-responder.ts` — ответ из образца разведки, `loopbackSadpTransport(port)` — настоящий
  dgram-транспорт, но на фейк по loopback. **Разработка**: `bun run dev:devices -- --sadp` — фейки отвечают на поиск
  dev-сервера (слушает `0.0.0.0:37020`, вступает в группу; с запущенной SADP Tool не стартует).

## Мастер добавления

Шаги 225–226, [ADR-0044](../adr/0044-device-discovery-activation-adoption.md), п. 10–15.
Новых маршрутов нет: мастер собран из `POST /devices/discovery/search`, `POST /devices`, `PUT /devices/:id`,
`PUT /:id/connection`, `PUT /:id/placement`, `POST /:id/placement/preview`, `POST /:id/probe`, `GET /:id/status`,
`GET /devices/placement-reference`, `POST /:id/adoption/inspect`, `POST /:id/adoption` и `DELETE /:id`. Клиент —
`components/devices/add/`; окно создания `DeviceForm` больше не создаёт (форма — только страница устройства).
Поля размещения — `DevicePlacementFields` (им же окно на странице устройства), фиксация прохода — `PassageFields`
(им же форма страницы). Сводка и выбор принятия — `AdoptionChoice`, общий с панелью на странице устройства.

- **Найти.** Поиск — мутация при открытии и по «Искать снова», без автоповторов. Строку нельзя выбрать
  (`discovered-state.ts`, первая причина по порядку): не активирован; уже в системе (бейдж — ссылка на устройство);
  модели нет в справочнике («Не поддерживается»); модель не сообщена («Только вручную»); адрес вне
  `DEVICE_ALLOWED_NETWORKS`. «Был в системе» и «Другая подсеть» выбор не запрещают. Пусто — `EmptyBlock`, отказ поиска
  (`device.discoveryUnavailable`) — `Alert`; оба с «Ввести вручную»: модель из справочника, затем адрес.
- **Подключить.** Черновик — `POST /devices` с моделью (найденной или выбранной) и названием-заготовкой
  «модель адрес» (`UI_MESSAGES.devices.add.draftName`; занято — «(2)»… до 5 попыток), затем подключение (HTTPS,
  стандартный порт) и проверка связи. Повтор после ошибки меняет тот же черновик. Отпечаток сертификата,
  подтверждённый в этом окне, повтор отправляет сам (`trustedFingerprint`): после неверного пароля сертификат не
  спрашивается снова; `device.certificateChanged` — спросить заново. Проверку мастер сам не повторяет.
  `device.authFailed` — на поле пароля; остальное — `Alert`; при `modelMismatch`/`modelNotSupported` «Подключить»
  неактивна.
- **«Назад» с «Подключить»** — пока связь не проверена; черновик (пустой, без идентичности и сертификата) мастер
  удаляет `DELETE /:id` (в журнале — создание и удаление, в `device_retirements` — строка без серийного номера), иначе
  повтор с другой моделью или адресом создал бы второе устройство (модель не меняется, ADR-0046, п. 5).
- **Карточка терминала** — что вернула проверка связи (`IdentityTable` с моделью справочника и адресом,
  `Capabilities` — общие с панелью проверки, `DeviceIdentity.tsx`) и «На терминале сейчас: N человек»:
  `adoption/inspect` запускается сам, когда статус устройства — «на связи» (по SSE `device.statusChanged`), один раз.
  «Далее» — шаг «Дверь».
- **Дверь.** Слева название (заготовка выделена) и фиксация прохода, справа размещение. Зон нет — предупреждение
  и ссылка «Территории» при `territories.view`; список зон — `GET /devices/placement-reference` (`devices.manage`).
  Под зоной: без зоны дверь никого не пускает. «Далее» без зоны спрашивает подтверждение и зону не пишет.
  Иначе `PUT /devices/:id` (название и фиксация) и `PUT /:id/placement` — только изменившееся; смена зоны с потерей
  доступа подтверждается, как в окне размещения. Ошибки — на полях.
- **Принять.** Сразу `POST /:id/adoption/inspect` (заготовка, пока идёт). Три числа (`own`, `ownElsewhere`,
  `strangers`; нули видны) или «Терминал пуст». Выбор: «Оставить сотрудников системы» (только при `own > 0`,
  по умолчанию) или «Очистить терминал». Известный терминал (`retired`) при «Оставить» — проходы с даты удаления
  будут загружены; при «Очистить» — не будут. «Принять»; «Очистить» при людях на терминале — красная кнопка и
  подтверждение с числом. «Принять позже» закрывает окно и открывает страницу устройства. `device.adoptionStale` —
  текст ошибки и «Проверить заново», выбор не сбрасывается. Успех — уведомление, окно закрывается, страница
  устройства (там сверка, шаг 118).
- **Страница устройства.** `DeviceAdoptionPanel` показывает тот же `AdoptionChoice` после проверки. Проверка —
  по кнопке, страница к терминалу сама не обращается.
- **Закрыли окно после создания** (крест, не «Принять» и не «Принять позже») — серое уведомление «добавлено, но не
  принято», список обновляется. «Принять» и «Принять позже» открывают страницу устройства.
- В состоянии мастера и кэше мутаций пароль терминала не задерживается: мутация подключения — `gcTime: 0`.

## Принятие

Шаги 116, 221, [ADR-0044](../adr/0044-device-discovery-activation-adoption.md), п. 11–15. Тело
`{ mode: 'keepOwn' | 'clear', expected: { persons, own, ownElsewhere, strangers }, serialNumber }`.

- **Проверка** (`inspect`) — люди терминала постранично (`listUsers`, задача `settings`; из драйвера выходят только
  номер и имя, пин — нет), сотрудники каждой страницы — одним запросом
  (`PersonasRepository.findTerminalPeopleIncludingDeleted`, с удалёнными). `classifyTerminalPeople`:
  - **свой** — номер равен `terminal_no` сотрудника, чью группу пускает эта дверь по нынешнему размещению
    (`effectiveGrantsSql`; номер шаблона не нужен — у непринятого его нет), **и** имя равно `formatTerminalName` с
    лимитом этого терминала;
  - **наш, но не сюда** (`ownElsewhere`) — номер и имя сотрудника, которого дверь не пускает, или удалённого;
  - **чужой** — остальные, в том числе наш номер под другим именем.

  `retired` — удаление с этим серийным номером той же модели справочника и с курсором (только при `own > 0`): «его
  проходы с этого дня будут загружены».
- **Принятие** перечитывает и пересчитывает: другие числа или серийный номер — `device.adoptionStale`, на терминале
  ничего не удалено; `keepOwn` при `own = 0` — 400 `device.adoptionNothingToKeep` (`fieldErrors.mode`).
  - `clear` — `clearAll`, журнал `device.cleared`, `device.foreignPersonsRemoved {count = все}`, `device.adopted`;
    курсор событий — от последнего события терминала (без истории).
  - `keepOwn` — `deleteUsers` всех, кроме своих, затем `clearPlans` (одна задача `revoke`); транзакция:
    `markAdopted`, `forgetTerminal`, `recordKeptPersons` (строки `device_personas` своих: все части `REWRITE_MARK`,
    `applied_template_no NULL`), курсор `continueCursor` из `device_retirements` (если есть), журнал
    `device.foreignPersonsRemoved {count = strangers}` и `device.adoptedKeepingOwn {name, count}` (`SYNC_RULES` —
    `device`, полный раунд).
- **Раунд после «Оставить»**: у человека есть `applied_user_hash`, но нет `applied_template_no` («на терминале, шаблон
  неизвестен», `standsOnUnknownTemplate`). Раунд пишет ему `UserInfo` и карты (старые снимаются, пишутся из системы),
  лицо — позже, и берёт таких сразу после «горячих». **Пока такие есть (`countKeptPending`), шаблоны не пишутся
  совсем** (`holdTemplates`): до переписи свой не проходит ни по номеру из чужой раздачи (под ним может оказаться
  шаблон другой группы), ни со сроком, пином или картой, отозванными, пока терминала не было. Шаблоны — в раунде после
  последнего из них; лица — обычный `change` против `REWRITE_MARK`. Свой с отказом по данным (класс a) шаблоны не
  держит: раунд снимает его с терминала (`refused`), дальше он обычное `add`.
- **Догон проходов известного терминала**: принятие после работы на терминале читает номер последнего события
  (`DeviceEvents.newestSerialNoOf`) — границу `device_event_cursors.catch_up_until_serial_no`. Проход с номером до
  границы засчитывается сотруднику, только если ФИО в событии равно `formatTerminalName` сотрудника с этим номером;
  иначе — «неизвестный» (`personaId NULL`, имя с терминала). Журнал оказался сброшен (проверка при подключении) — новая
  эпоха начинается **с границы**: история того времени не грузится, она может быть чужого объекта. Курсор прошёл
  границу — она снимается.
- **Удаление устройства** пишет строку `device_retirements` (`insertRetirement`, в транзакции удаления): название,
  модель, серийный номер, MAC, курсор (`resume_from` → `last_serial_no NULL`). Курсор продолжается только при той же
  модели; если журнал терминала сброшен, обычная проверка при подключении откроет новую эпоху (ADR-0016, п. 6). Если
  курсор уже есть (эпоху открыл карантин замены), он не трогается.
- Сбой посреди (связь пропала после `deleteUsers`) — устройство остаётся `new`, проверка покажет, что осталось.

## Размещение двери

Шаг 131, [ADR-0025](../adr/0025-territories-and-door-placement.md), п. 4. Устройство — одна дверь; проход идёт из двух
источников: терминал (лицо, карта, QR, пин) и кнопка выхода (без человека). Размещение — четыре колонки `devices`:
зона двери, вторая сторона (`NULL` — снаружи) и куда пускает каждый источник относительно зоны двери: `in` — со
второй стороны в зону, `out` — из зоны, `NULL` — не учитывать. Зоны — [territories](territories.md).

- `PUT /:id/placement` (`devices.manage`, `saveDevicePlacementSchema`) → `DeviceItem`. `territoryId: null` — снять
  с зоны, тогда и остальные поля `null` (иначе 400, `fieldErrors.territoryId`); вторая сторона = зона — 400
  (`fieldErrors.outerTerritoryId`). То же держит CHECK `devices_placement`.
- `DevicePlacementService` (`placement/`): одна транзакция `withDomainEvents` под `ADVISORY_LOCKS.accessLayout`
  (та же блокировка, что у скрытия зоны): устройство (`common.notFound`) и зоны из тела одним запросом; зоны нет
  или она скрыта — 422 `device.placementZoneMissing` с `fieldErrors` на своё поле. Без изменений — ни записи, ни
  события. Иначе `update` и запись журнала `device.placementChanged` — «Изменено размещение устройства {name}:
  {placement}», `{placement}` — `UI_MESSAGES.territories.placementSummary` («дверь зоны «Офис» со стороны «Снаружи»:
  терминал — вход, кнопка — выход» / «не размещено»).
- `DeviceItem.placement: DevicePlacement | null` — зоны как `TerritoryRef { id, name, deleted }` (скрытая — с
  пометкой); `findAll` / `findById` подтягивают обе зоны одним запросом (`include`).
- `SYNC_RULES['device.placementChanged'] = 'device'`: зона двери решает, кого она пускает
  ([ADR-0026](../adr/0026-access-by-zones.md)) — раунд устройства перераспределяет шаблоны (группы старой зоны
  выводятся, новой — получают номера).
- Дверь сменила зону — в той же транзакции удаляются её строки «выбранные двери» старой зоны
  (`removeSelectedDoor`) и пишется `accessGroup.updated` каждой затронутой группе (ADR-0026, п. 5): иначе при
  возврате двери доступ воскрес бы без действия оператора.
- **Предпросмотр** (шаг 138, ADR-0026, п. 9): `POST /:id/placement/preview` (`devices.manage`, то же тело) →
  `PlacementImpact { gains, losses }`, элементы `{ accessGroupId, name, personaCount }` по имени группы.
  `DevicePlacementService.preview` — только чтение, без транзакции и блокировки. Зона та же (меняются вторая сторона
  и направления) — оба списка пустые. «Сейчас» — `findAccessGroupsUsing` (`effectiveGrantsSql`); «станет» — группы
  со строкой новой зоны и `all_doors` (`findAllDoorsGroups`): выбранные двери старой зоны при переносе удаляются, а
  в новой дверь ещё нигде не выбрана; снять с зоны — пусто. Скрытая/несуществующая новая зона —
  `device.placementZoneMissing`. `personaCount` — `PersonasRepository.countByAccessGroups` (без удалённых; не
  `_count.personas`), группа без сотрудников — 0.
- Истории размещений нет: новое действует с момента сохранения; направление в события пишет шаг 134.
- **Копия** с флагом `accessGroups` («В ту же зону и группы доступа», шаг 137) встаёт в размещение образца (зона,
  вторая сторона, направления; журнал `device.placementChanged`) и добавляется в `access_group_zone_doors` рядом с
  образцом во всех строках, где он выбран явно (`accessGroup.updated` этим группам); группы «все двери зоны» её
  пускают и так. Без флага — не размещена. Под `ADVISORY_LOCKS.accessLayout`.
- **Удаление**: «в группах» — группы из `findAccessGroupsUsing` (`effectiveGrantsSql`). С `detachAccessGroups=true`
  удаляются выбранные двери устройства, `accessGroup.updated` — только группам, где дверь была выбрана явно
  (строки «все двери» не меняются). Выбранные двери уходят и каскадом (FK `Cascade`); терминал защищает
  `countAppliedPersonas` (`device.notCleared`).
- `GET /devices/placement-reference` (шаг 133, `devices.manage`, объявлен раньше `/:id`) →
  `DevicePlacementReference { territories: { id, name }[] }` — нескрытые зоны по имени
  (`DevicesRepository.findActiveZones`). Справочник окна в карточке устройства: у установщика может не быть
  `territories.view` (приём шага 54, как `/access-groups/reference`).
- **Клиент.** Карточка устройства — четвёртый блок «Размещение» в ряду «Связь / Терминал / Время»
  (`SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}`): зона двери (ссылка на `/territories?zone=<id>` при
  `territories.view`; скрытая — бейдж «скрыта», без ссылки), вторая сторона или «Снаружи», `MovementBadge` терминала
  и кнопки. Не размещено — «Дверь не размещена: направление проходов не записывается». Кнопка «Изменить» /
  «Разместить» (`devices.manage`) прижата к низу блока и открывает `DevicePlacementModal` (шаг 132); справочник
  грузится ключом `queryKeys.devices.placementReference` только при открытом окне. Список устройств — колонка
  «Зона» после «Название» (скрытая — приглушённо, подсказка «Зона скрыта»; неразмещённая — «—» без подсветки).

## Ловушки терминала

- **Датчик двери назван наоборот — НЕ МЕНЯТЬ.** `Door/param` `magneticType`: нормально замкнутому геркону (замкнут —
  дверь закрыта) нужен `alwaysOpen`, нормально разомкнутому — `alwaysClose`; у кнопки (`openButtonType`) и замка —
  по названию. Проверено заказчиком на живом терминале 2026-10-09 (шаг 139, разведка В21), соответствие —
  `settings/door-contacts.ts`. Запись `Door/param` даёт в журнале терминала ложный «взлом» в момент записи.
- **401 без `WWW-Authenticate`** — не «неверный пароль», а просроченный nonce (~3 с): сбросить nonce, рукопожатие
  заново. `authFailed` — только отказ на свежем вызове, иначе исправный терминал «блокируется».
- После 3–5 отказов пароля терминал блокирует IP примерно на 30 мин → авто-повторов нет.
- **`Content-Type` врёт**: XML приходит как JSON и наоборот — разбирать по первому символу тела.
- **`400 badJsonContent` «message has only URL and no message body»** — любое недопустимое значение (дефис в
  `employeeNo`, длинное имя, пересекающиеся интервалы, чужая карта), а не пустое тело.
- **`AcsEvent`**: `beginSerialNo` работает только с `endSerialNo`; выдача отсортирована по времени, не по номеру —
  курсор двигается по непрерывному префиксу (`ContiguousWindow`).
- **`alertStream` молча закрывается** после ~11 с тишины → `subscribeEvent` с heartbeat.
- **`pictureURL` в журнале не бывает**: кадр прохода только в потоке, частью `image/jpeg` сразу после события, при
  `AcsCfg.uploadVerificationPic`. `saveCapPic` — не кадр распознавания.
- Шаблоны прав 1 и 2 у F-KD-3323PMC заводские; диапазон номеров шаблонов — из capabilities.
- **Номер шаблона ≥ 256 молча выпадает из `RightPlan`** (шаг 220, В32): `UserInfo/SetUp` — `statusCode 1`, но
  человек остаётся без шаблона и получает отказ `0x7` «вне расписания», хотя capabilities дают шаблоны 1–1024. Система
  не задета: её шаблоны — в пересечении с недельными планами (1–128, `device-capabilities.ts`). Модель с бо́льшим
  числом планов — ограничить 255.
- **`ClearPlansCfg` (планы и шаблоны прав) людей, карты и лица не трогает**, а человек с `RightPlan` на стёртый шаблон
  не проходит (`0x7`) — до записи шаблона его группы (В32, основа «Оставить своих», ADR-0044, п. 12). Стирает и
  заводские шаблоны 1–2 (`enable false`, `weekPlanNo 0`). Как только план и шаблон записаны — проходит, даже до
  перезаписи `UserInfo`.
- **Запись поверх существующего** (В32 (а)–(в)): `UserInfo/SetUp`, `CardInfo/SetUp` той же карты и `FDSetUp` (то же
  или другое фото) — `statusCode 1`, карты и лица не теряются, дублей нет. На этом стоит «Оставить своих».
- **`name` в событии `AcsEvent` — это `UserInfo.name` человека** (образцы разведки с однозначным маскированием:
  `users/search.json` и `behavior/acsEvent-*.json` — одна маска у одного номера). На этом стоит сверка догона по ФИО.
- **После сброса к заводским** — статика `192.0.0.64/24` (из другой подсети поиск SADP его не найдёт: ответ уходит
  unicast отправителю), часовой пояс `CST-8` при местных цифрах (`DeviceClocks` исправляет при подключении), сброс
  по ISAPI (`factoryReset`) — `invalidOperation`, только с экрана (В27).
- **SADP: ответ — на исходный порт отправителя**, `inquiry_v32` и адресный запрос — без ответа; MAC `88-de-39-…`,
  прошивка без пробела перед `build` — приводить к виду `deviceInfo` (В23–В25).
- **`SubpicAnalysisModelingError` бывает и на годном фото** — разово, на файле, который этот же терминал раньше
  принимал (2026-10-19: сотрудник удалён и через 6 с возвращён). Поэтому отказ в уже принятом фото — повтор с
  растущей паузой (`device.faceRetrying`), а не удаление ([ADR-0019](../adr/0019-desired-state-reconciliation.md), п. 72).
- **Домофония живёт на потоке событий.** Без открытого `subscribeEvent` кнопка «Центр» пишет «ошибка вызова» (шаг
  173), а вызов по номеру на SIP-станцию не переходит в разговор: на `200 OK` станции терминал шлёт видео, но не звук,
  и через ~15 с пишет «нет ответа» (шаг 210, С1).
- **«Центр» приходит только потоком событий**, и при включённой SIP-станции тоже (шаг 210, С4): `voiceTalkEvent`
  `request` без `serialNo` и строка журнала `5/0x33`; без ответа через ~64 с — `cancel` (в журнал не пишется).
  `callStatus` всё это время `idle`. Ответ и отбой — `callSignal`, отказ (`reject`) — «линия занята» (шаг 173).
- **Любой отказ SIP-станции — «линия занята».** При открытом потоке событий на `480`, `486`, `404`, `603`, `408`,
  `487` и даже `480` после гудков терминал сразу пишет «линия занята, попробуйте перезвонить позже». «Нет ответа» —
  только его собственный таймаут, 60 с без ответа (шаг 210, С2). Без потока `480`/`486` дают «нет ответа» через 15 с
  — это обрыв без потока, а не смысл кода: не путать.
- **Справочник номеров теряет ведущий ноль:** `roomNo` `05` хранится как `5` (одна запись), `0` — `roomNoInvalid`.
- **`telephone-event` «#» в SIP-разговоре открывает дверь** (`3/0x400`), хотя `Door/CustomDTMFParams` — `notSupport`.
- **Снятие лица и карты не отменить** (В22): `cancelFlag` из capabilities не работает ни в каком виде, закрытие
  соединения терминал не замечает — до конца окна (~17–19 с) он отвечает `deviceBusy`. Конец окна карты — **404
  `deviceError`**, а не «таймаут»; молчание после окна — обрыв связи (ADR-0043).

## Разведка живого терминала

Только в шагах [GATE], адрес и пароль — в локальном `.env` (`DEVICE_RECON_*`):

```bash
bun packages/server/src/modules/devices/cli/isapi-recon.ts read       # capabilities и настройки, только чтение
bun packages/server/src/modules/devices/cli/isapi-recon.ts behavior   # digest, nonce, выборка событий, HTTPS
```

Остальные команды (запись, очистка, смена IP) меняют терминал — см. шапку скрипта.

Домофония (шаг 173, `cli/recon-intercom.ts`, опции — в шапке файла; медиа не сохраняются — только счётчики):

```bash
bun packages/server/src/modules/devices/cli/isapi-recon.ts intercom-read   # VideoIntercom, SIP, TwoWayAudio, Streaming — только чтение
bun packages/server/src/modules/devices/cli/isapi-recon.ts rtsp-probe      # RTSP: SDP, счётчики RTP, --sessions N; не меняет терминал
bun packages/server/src/modules/devices/cli/isapi-recon.ts intercom-call   # таймлайн вызова; --answer-after/--reject-after/--hangup-after меняют состояние вызова
bun packages/server/src/modules/devices/cli/isapi-recon.ts intercom-talk   # сеанс звука с синтетическим тоном
bun packages/server/src/modules/devices/cli/isapi-recon.ts sip-probe       # компьютер разведки — SIP-станция терминала (Д13, шаг 210)
bun packages/server/src/modules/devices/cli/isapi-recon.ts phonebook-probe # справочник номеров PhoneNumberRecords (шаг 210, С9)
```

`sip-probe` (`cli/recon-sip.ts`) временно направляет `SIP/1` терминала на компьютер разведки, `--room 5 --phones
5005,5006` добавляет запись справочника `PhoneNumberRecords`, `--voip-first` меняет `callPriority`. Шаг 210 добавил
план звонков: `--variants a,b,c,d,e,f,n,r` (`r` — гудки, потом `480`) и `--reject 480,486,404,603,408,487,503` — N-й звонок получает N-й ответ (человек просто
набирает номер снова; какой ответ следующий, команда пишет в консоль). Ещё: `--with-events` (поток событий рядом — без
него терминал не разговаривает по SIP, см. README разведки, С1), `--call-status`, `--dtmf 1# --dtmf-mode rtp|info|tone` (`tone` — тон в самом звуке),
`--expires`, `--outage-at N --outage-seconds M` (станция «падает»), `--register-reply 403 --register-reply-at N`,
`--hangup-after N`, `--samples <имя>` (своя папка образцов на опыт). Всё возвращается в `finally` (свои записи
справочника → `callPriority` → `SIP/1`) и проверяется чтением. **Не снимать процесс принудительно** — настройки
останутся; остановить — `--stop-file <путь>` (опыт заканчивается, как только файл появился) или Ctrl+C.

`phonebook-probe` (`cli/recon-phonebook.ts`) — справочник номеров терминала: правка, повтор номера, ведущий ноль,
4–5 телефонов, `--bulk 2000` — время записи и поиска при полном справочнике. Трогает только свои записи: всё, чего не
было до запуска, удаляет в `finally`.

`intercom-call` слушает `subscribeEvent` — с сервером разработки, который держит свою подписку, не запускать (одна
подписка с одного IP). Помощники потока событий — `cli/recon-stream.ts`.

## Не сделано / открыто

- Политика «терминалы по NTP объекта» (ADR-0014) — нет.
- Запись `CardReaderCfg` и языка на живом терминале, перезагрузка при смене языка — проверить на шаге 129.
- Шаги 121–122 не отмечены: полный прогон тестов нестабилен (таймаут `beforeAll`).
