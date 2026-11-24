# Модуль devices — правила и структура кода

Часть документа модуля, оглавление — [devices.md](../devices.md).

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
    `effectiveGrantsSql`** (`modules/access-groups/effective-grants.sql.ts`, [ADR-0026](../../adr/0026-access-by-zones.md),
    п. 4): сверка (`desiredTerminalStateSql`, `reconcileTemplates`, `findGroupDeviceIds`), распределитель шаблонов и
    отказ в удалении (`findAccessGroupsUsing`), счётчик `accessGroupCount`. Свой JOIN на таблицы состава групп — ошибка
    ревью: сверка удалит с терминала каждого, кого такой JOIN «не пустит». Таблицу напрямую трогают только писатели.
    Фрагмент читает `access_group_zones` + `access_group_zone_doors`: группа пускает через все двери зоны
    строки или только через выбранные; дверь без зоны не пускает никого.

## Структура

| Папка | Ключевые классы | Что делает |
|---|---|---|
| `isapi/` | `IsapiClient`, `IsapiAuthGuard`, `DigestContext`, `xml.ts`, `multipart.ts`, `time.ts`, `isapi-errors.ts` | Транспорт: digest MD5/SHA-256, правила 401, классы ошибок a–e, XML без DOCTYPE, потоковый multipart, время ISAPI ([ADR-0012](../../adr/0012-isapi-transport.md)) |
| `driver/` | `AccessDeviceDriver`, `IsapiDriver`, `InMemoryDriver`, `isapi-event-kinds.ts` | Узкий интерфейс операций терминала; `ISAPI_EVENT_KINDS` и `isapiEventKind(major, minor)` — перевод кода события ISAPI в свой вид ([ADR-0049](../../adr/0049-own-event-kinds.md)): неизвестный код — `alarm.unknown` (major 0x1) или `device.unknown`; `InMemoryDriver` — для тестов планировщика. Канал звука [домофонии](../intercom/talk.md#разговор--intercomtalks): `openTalk()` (`PUT TwoWayAudio/channels/1/open` → `sessionId`, занят — `invalidOperation`) и `closeTalk(sessionId | null)` (без `sessionId` — снять застрявший сеанс); идут через `DeviceLane` с приоритетом `door`. `callSignal('answer' | 'hangUp')` (`PUT VideoIntercom/callSignal?format=json`, ответ и отбой «Центра»; `reject` драйвер не умеет: терминал объявит «линия занята»). `IsapiDriver` без лимитов (`null`) — только для разговора, сверка с ним бросает |
| `runtime/` | `DeviceSupervisor`, `DeviceLane(s)`, `DeviceSemaphores`, `ClockTrust`, `DeviceClocks` | Тик 1 с, очередь устройства, лимиты Pi, доверие к часам и выставление времени ([ADR-0014](../../adr/0014-device-time.md)) |
| `connection/` | `DeviceConnections`, `DeviceConnectionService`, `DeviceClients`, `device-capabilities.ts`, `DeviceAddressPolicy` | Машина состояний связи, проверка связи (probe), capabilities (в том числе для [домофонии](../intercom.md): порт RTSP `rtsp_port` из `Security/adminAccesses`, предел разговора `talk_time_seconds` из `VideoIntercom/operationTime`, канал видео `video_channel` из `Streaming/channels`; `CAPABILITIES_READ_VERSION` = 8), разрешённые сети |
| `credentials/` | `DeviceSecretCipher`, `DeviceSecretKeyCheckService` | Пароль устройства: AES-256-GCM, ключ HKDF из `PIN_MASTER_KEY` ([ADR-0021](../../adr/0021-device-secrets-and-identity.md)) |
| `adoption/` | `DeviceAdoptionService`, `classify.ts` | Принятие: до него ничего не пишется и не читается; «Оставить сотрудников системы» или «Очистить терминал» ([Принятие](adoption.md#принятие)) |
| `events/` | `DeviceEvents`, `DeviceEventStreams`, `ContiguousWindow`, `DevicePassagePhotos`, `PassagePhotoStorage` | Приём событий по курсору, поток-сигнал, кадры проходов ([ADR-0016](../../adr/0016-event-ingestion-protocol.md), [0017](../../adr/0017-passage-photos.md)). Вид события определяется при нормализации (`isapiEventKind`) и пишется в `events.kind`; что хранить, сигналы фотоконтроля и тревоги двери, «нет памяти на терминале» — по виду ([ADR-0049](../../adr/0049-own-event-kinds.md)). Неизвестный код — `alarm.unknown`/`device.unknown` и одно предупреждение в лог на код за запуск (не больше 256 кодов), без тела события. Часть `voiceTalkEvent` с `target.unitType: "center"` — кнопка «Центр»: не событие журнала (нет `serialNo`, курсор и `events` не трогаются), а сигнал `onCenterCall(deviceId, request|cancel, currentEvent)` для [домофонии](../intercom/calls.md#кнопка-центр) |
| `passages/` | `PassageConfirmations`, `match-passages.ts` | Фиксация прохода по датчику двери → `passage_outcomes` ([ADR-0024](../../adr/0024-passage-confirmation-door-sensor.md)) |
| `payload/` | `user-info.ts`, `card-face.ts`, `week-plan.ts`, `payload-versions.ts` | Сборка тел ISAPI из БД; `PAYLOAD_VERSION` / `FACE_PROFILE_VERSION` — смена = полная перезаливка ([ADR-0018](../../adr/0018-terminal-mapping.md)) |
| `sync/` | `SyncTrigger`, `SyncRoundPreparer`, `DeviceSyncExecutor`, `round-planner.ts`, `DeviceSyncRepository`, `DeviceDeepReconciler`, `TerminalPins` | Сверка желаемого и применённого, раунды, исполнитель, глубокая сверка ([ADR-0019](../../adr/0019-desired-state-reconciliation.md), [0020](../../adr/0020-audit-committed-signal.md)) |
| `faces/` | `TerminalFaces`, `BunTerminalFaceDeriver` (`Bun.Image`), `PhotoVerdicts` | JPEG для терминала (`<sha>.terminal.vN.jpg`), приговор терминала фото |
| `settings/` | `DeviceSettingsService`, `DeviceTerminalSettings`, `DeviceControlService`, `DeviceNetworkService`, `recognition-settings.ts` | Параметры двери/терминала/распознавания, дверь и перезагрузка, смена IP ([ADR-0022](../../adr/0022-device-settings-and-network.md)) |
| `capture/` | `DeviceCaptureService`, `DeviceCaptures` | Снятие лица и карты терминалом (одно на устройство, синхронизация ждёт). Отмены у терминала нет (В22): отмену делает сервер по обрыву запроса браузера и помнит, сколько терминал ещё занят; очередь ≤ 5 с, молчание после окна — обрыв связи ([ADR-0043](../../adr/0043-terminal-capture-cancel-and-loss.md)) |
| `copy/` | `DeviceCopyService` | Второе устройство «как первое» — только БД |
| `placement/` | `DevicePlacementService` | [Размещение двери](placement.md#размещение-двери): зона, вторая сторона, направления — только БД |
| `diagnostics/` | `DeviceDiagnosticsService`, `DeviceExchangeLog` | Health и диагностика из памяти, без запросов к терминалу. Строка справочника — хеш в базе против желаемого списка |
| `discovery/` | `DeviceDiscoveryService`, `discoverySourceOf`, `SERVER_NETWORKS` | [Поиск в сети](discovery.md#поиск-в-сети): общая часть — источники драйверов, сверка с системой и справочником |
| `discovery/isapi/` | `SadpDiscoverySource`, `DgramSadpTransport`, `sadp-messages.ts` | SADP — источник драйвера `isapi` (ADR-0046, п. 8) |
| `catalog/` | `driverOf` | Драйвер устройства по записи [справочника](catalog.md#справочник-устройств) — точка выбора драйвера |
| `cli/` | `isapi-recon.ts` | Разведка живого терминала — не часть сервера |
