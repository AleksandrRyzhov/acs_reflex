# Потоки данных

Как данные проходят через систему. Схема модулей — [ARCHITECTURE](ARCHITECTURE.md), таблицы —
[DATA_MODEL](DATA_MODEL.md).

## 1. Действие оператора → журнал → живое обновление UI

Любая изменяющая операция (создать сотрудника, выдать карту, изменить группу…).

```mermaid
sequenceDiagram
  participant UI as Браузер
  participant C as Controller
  participant S as Service
  participant TX as withDomainEvents
  participant DB as Postgres
  participant D as OutboxDispatcher
  participant H as SseHub

  UI->>C: POST/PUT/DELETE + cookie Authorization + x-csrf-token
  C->>C: AccessGuard (лицензия → сессия → CSRF → права) → ZodValidationPipe
  C->>S: dto
  S->>S: тяжёлое ДО транзакции (Bun.password, HWID, HTTP)
  S->>TX: withDomainEvents(prisma, events, outbox, fn)
  TX->>DB: BEGIN
  S->>DB: repository.*(tx, …)
  S->>DB: AuditWriter.write(tx) → INSERT events + event_outbox
  TX->>DB: COMMIT
  TX->>TX: emitAll(доменные события), emit audit.committed
  TX->>D: poke()
  D->>DB: SELECT event_outbox
  D->>H: broadcast (фильтр по правам соединения)
  H-->>UI: SSE: id + type + ids, оператор, строка журнала
  UI->>UI: пачка 100 мс → invalidateQueries → перезапрос; уведомление на своей вкладке (ADR-0036)
```

- Откат транзакции откатывает и запись аудита, и outbox.
- Нарушение unique/FK (`P2002`/`P2003`) ловится **вокруг** `withDomainEvents`: оно может всплыть на коммите.
- Диспетчер ещё и опрашивает outbox каждые 500 мс: `poke()` даёт скорость, опрос даёт гарантию доставки.
- Клиент получает тип, id, оператора и строку журнала (`SseFrameData`, ADR-0036) — то же, что видит в журнале с этим
  правом. Данные экрана он перечитывает сам (`invalidateQueries`, не `setQueryData`); из кадра — только уведомление.
- Поток закрывается вместе с сессией: выход, отзыв, отключение пользователя, истечение срока (шаг 192).
- Переподключение: `Last-Event-ID` → догон из outbox (≤ 500), дальше — `sse.resyncRequired` (сброс кэша).
- Heartbeat `sse.heartbeat` раз в 25 с; клиентский watchdog показывает потерю связи ([ADR-0007](adr/0007-sse-heartbeat-event-and-watchdog.md)).

## 2. Синхронизация БД → терминалы

Сервисы сотрудников, групп, расписаний и номеров домофона устройство **не вызывают**. Мост — сигнал `audit.committed`.

```mermaid
sequenceDiagram
  participant TX as withDomainEvents
  participant T as SyncTrigger
  participant R as SyncRoundPreparer
  participant E as DeviceSyncExecutor
  participant L as DeviceLane
  participant TERM as Терминал
  participant DB as Postgres

  TX->>T: audit.committed {entries: ids затронутых сущностей}
  T->>T: sync-scope: сотрудник → точечно на всех; устройство (в т. ч. смена зоны двери) → полный раунд его; группа/расписание/bulk → полный везде. Номер домофона людей не будит
  T->>T: debounce 500 мс (не позже 2 с от первого сигнала)
  T->>R: раунд устройства
  R->>DB: одна tx: выделить номера шаблонов + SQL-сверка желаемого и применённого (хэши)
  R-->>E: план: только id и хэши, по фазам
  loop каждая фаза, каждый запрос — своя задача очереди
    E->>DB: прочитать данные в момент отправки (пин расшифровывается только здесь)
    E->>L: задача с приоритетом (revoke раньше apply, bulk последним)
    L->>TERM: ISAPI (UserInfo/SetUp, CardInfo/SetUp, FDLib/FDSetUp, UserRightWeekPlanCfg…)
    TERM-->>L: ответ / ошибка класса a–e
    E->>DB: device_personas / device_templates: применённые хэши или ошибка пары
  end
  E-->>UI: transient SSE device.syncProgress
```

- Другие поводы для раунда: подключение (полный раунд сразу), страховочный раунд раз в 5 мин, ночная глубокая
  сверка (читает список людей с терминала, удаляет чужих), кнопки оператора.
- «Сначала отнять»: удаления и отзыв доступа идут раньше добавлений.
- Классы ошибок: a — данные (не повторять до изменения входа), b — конфликт (повтор с backoff), c — устройство
  (пауза класса операций), d — временная (backoff), e — неизвестный исход (повтор, операции идемпотентны)
  — [ADR-0012](adr/0012-isapi-transport.md), [ADR-0019](adr/0019-desired-state-reconciliation.md).
- Пока устройство не **принято** (`adoption_state = adopted`), на него ничего не пишется и с него ничего не
  читается. Принятие — «Очистить терминал» (все люди, планы и шаблоны долой; проходы — с последнего события) или
  «Оставить сотрудников системы» (шаг 221, [ADR-0044](adr/0044-device-discovery-activation-adoption.md), п. 11–14):
  свои — номер и ФИО сотрудника, которого пускает эта дверь, — остаются с картами и лицами, остальные удаляются,
  планы и шаблоны стираются. Раунд сначала переписывает своим `UserInfo` и карты, шаблоны — только после всех своих,
  лица — последними: до переписи никто не проходит по старым данным. Терминал, который был в системе
  (`device_retirements` по серийному номеру), продолжает курсор событий с удаления — проходы за время отсутствия
  загружаются, но сотруднику засчитываются только при совпавшем ФИО в событии; сброшенный журнал — без истории.

## 3. Терминал → журнал проходов

```mermaid
sequenceDiagram
  participant TERM as Терминал
  participant ST as DeviceEventStreams
  participant EV as DeviceEvents
  participant L as DeviceLane
  participant DB as Postgres
  participant PC as PassageConfirmations
  participant NR as NotificationRouter
  participant OB as NotificationOutbox
  participant OS as OutboxStore
  participant TG as Telegram
  participant UI as Браузер

  TERM-->>ST: subscribeEvent (multipart, heartbeat 10 с): событие = только СИГНАЛ
  ST->>EV: «есть новое»
  TERM-->>ST: image/jpeg сразу после события → PassagePhotoStorage (файл на диск)
  EV->>L: задача events: AcsEvent beginSerialNo=cursor+1 … endSerialNo
  L->>TERM: POST /ISAPI/AccessControl/AcsEvent
  TERM-->>EV: страница (сортировка по ВРЕМЕНИ, не по номеру)
  EV->>EV: ContiguousWindow: курсор = непрерывный префикс номеров
  EV->>DB: одна tx: SELECT размещения двери + INSERT events (type NULL, откуда-куда, skipDuplicates) + UPDATE device_event_cursors
  EV->>PC: режим doorSensor → сопоставить проход с «дверь открыта»
  PC->>DB: INSERT passage_outcomes (confirmed / abandoned)
  EV-->>UI: transient SSE journal.appended / photoControl.passage / journal.doorAlarm
  EV-->>NR: после коммита: journal.committed (записанные строки)
  PC-->>NR: после записи: passage.decided (итоги датчика)
  NR->>OB: раз в 500 мс: строка → триггеры → правила → сообщения
  OB->>OS: track (сообщение получателю из таблицы)
  OS->>DB: ждёт > 3 с → пачкой раз в 1 с: INSERT notification_outbox (+ строки, документ)
  OB->>TG: sendMessage / sendPhoto (очередь, темп, повторы)
  OB->>OS: итог → settle
  OS->>DB: записанное → пачкой раз в 1 с: DELETE
```

- Поток только будит приём. Строки пишет **один** писатель — выборка по курсору
  ([ADR-0016](adr/0016-event-ingestion-protocol.md)): после обрыва или `kill -9` нет ни потерь, ни дублей.
- Время терминала неправдоподобно → `occurred_at = received_at`, исходное время сохраняется в `device_reported_at`.
  «Слишком старое» — раньше самой старой партиции **обеих** таблиц журнала (`events` и `events_archive`).
- **Вид события** ([ADR-0049](adr/0049-own-event-kinds.md)): драйвер переводит код `major`/`minor` в вид
  (`isapiEventKind`) при нормализации, строка пишется с `kind`; код остаётся в сырых колонках. Что хранить и какие
  сигналы дать после коммита (журнал, фотоконтроль, тревога двери), приём решает по виду. Неизвестный код —
  `*.unknown`, событие хранится.
- **Поздние события в архивный месяц** (шаг 234, [ADR-0047](adr/0047-storage-retention-and-events-archive.md),
  п. 13). Терминал после долгого обрыва присылает событие месяца, который уже в архиве. Пачка делится по границе
  архива (`EventsArchiveState.tableFor`): строки раньше неё — `INSERT` в `events_archive` (тот же
  `createMany({ skipDuplicates })`, тот же уникальный ключ, `id` из `events_id_seq`), остальные — в `events`; обе
  части — в той же транзакции, что курсор. Недостающая партиция месяца раньше границы создаётся в архиве. Перенос
  мог пройти между чтением границы и вставкой — вставка падает «нет партиции» (`23514`): граница перечитывается
  и вставка повторяется один раз. Лог — одна строка `debug` на страницу с поздними, не на событие.
- **Перенос месяца в архив и возврат** (шаг 235, ADR-0047, п. 8–15). Кнопка (`POST /storage/events-archive/…`) или
  ночной автоархив → `EventsArchiveJobs` (фон, один за раз) → по месяцу `EventsArchiveMover`: CHECK границ вне
  транзакции → транзакция `DETACH`/`ATTACH` + аудит `journal.month*` (ждёт блокировку журнала не дольше
  `lock_timeout`) → `EventsArchiveState.refresh()` → транзитный `storage.archiveProgress`. Строки журнала не
  читаются и не пишутся — меняется только каталог.
- Сотрудник по `employeeNo = terminal_no`, включая удалённых; ФИО при чтении берётся текущее.
- Направление (шаг 134, [ADR-0025](adr/0025-territories-and-door-placement.md), п. 5–6): в транзакции страницы —
  один `SELECT` размещения двери (`DeviceEventsRepository.findPlacement`), затем `eventMovement` на каждую строку →
  `from_territory_id`/`to_territory_id`. Проход и отказ — по направлению терминала, «нажата кнопка выхода»
  (`0x5/0x17`) — по направлению кнопки, остальное — без направления. Размещение — на момент приёма, не события:
  истории нет, догон после офлайна берёт текущее. Смена размещения записанные строки не меняет.
- Транзитные SSE-кадры (`device.*`, `journal.*`, `photoControl.passage`) в БД не пишутся, троттлинг в памяти
  ([ADR-0013](adr/0013-transient-sse.md)).
- **→ уведомления** (шаг 164, [ADR-0032](adr/0032-telegram-notifications.md), п. 6): после коммита страницы `DeviceEvents`
  эмитит доменное `journal.committed`, после записи итогов `PassageConfirmations` — `passage.decided`. Маршрутизатор
  рассылок (`NotificationRouter`) раз в 500 мс превращает строки в сообщения по правилам; журнал `events` он **не
  читает** (ни опроса, ни индексов). Доступ на двери «по датчику» ждёт итога в памяти (до 10 мин). Событие,
  пришедшее, пока сервер лежал, не уведомляет. Подробно — [notifications](modules/notifications/router.md#маршрутизатор-событий).
- **Неотправленное — в БД** (шаг 185, [ADR-0035](adr/0035-durable-notification-delivery.md)): очередь отдаёт
  каждое сообщение получателю из таблицы хранилищу `OutboxStore`; ушедшее за 3 с в БД не пишется, ждущее дольше —
  одной строкой (`INSERT` пачкой), итог — `DELETE` пачкой. Остановка дописывает всё неотправленное, запуск
  (`onApplicationBootstrap`) читает таблицу один раз и ставит прочитанное в очередь раньше нового. Ответы бота и письма
  с кодом не сохраняются.
- **→ отчёт по расписанию** (шаг 166): журнал не читается на каждый проход — `ReportDeliveryScheduler` раз в 30 с
  проверяет расписания в памяти; в плановый момент строит отчёт тем же `ReportsService` (под лимитером отчётов, с
  правами владельца набора), регистрирует PDF в `report_documents` и ставит документ со сводкой в очередь доставки.
  Подробно — [notifications](modules/notifications/scheduled-reports.md#отчёты-по-расписанию).

### Проход → кто где

Положение человека нигде не записывается: ни таблицы «где сейчас», ни кэша (износ SD,
[ADR-0029](adr/0029-reports-result-and-effective-passages.md), п. 4). Его вычисляет при чтении `presenceSql`
(`modules/reports/sql/presence.sql.ts`, шаг 145): для каждого неудалённого сотрудника (`activePersonasSql`) —
последний состоявшийся проход (`effectivePassagesSql`) **с направлением** за 14 дней (до «сейчас + 5 мин» — часы
терминала спешат). `to_territory_id` задан — человек в этой зоне; `NULL` — снаружи; прохода нет — снаружи («нет
данных»). Отказ, `abandoned` по датчику, кнопка выхода (у неё нет человека) и проход без направления положение не
меняют. Вышедший кнопкой числится внутри — табло и отчёты показывают двери «выход только кнопкой» и «дольше суток».
Новый проход виден табло со следующим запросом: клиент обновляет снимок по `journal.appended` (шаг 146).

## 4. Фото сотрудника

```mermaid
flowchart LR
  U[PUT /personas/:id/photo<br/>сырое тело jpeg/png] --> P[probeImage: magic bytes,<br/>≤ 25 Мп]
  P --> F[PhotoStorage: файл sha256<br/>tmp + rename]
  F --> V[Bun.Image → .thumb.jpg<br/>сбой — без превью]
  V --> T[tx: persona_photos + аудит]
  T --> G[после коммита: удалить<br/>файл без ссылок]
  T -. audit.committed .-> S[sync: TerminalFaces<br/>→ .terminal.vN.jpg → терминал]
  S --> R{терминал принял?}
  R -- да --> A[terminal_verdict = accepted]
  R -- нет лица/мелкое --> D[фото удаляется,<br/>persona_photo_discards]
  R -- иная ошибка --> X[terminal_verdict = rejected]
```

Отдача: в production `X-Accel-Redirect` на `/_photos/` (nginx `internal`), в разработке файл отдаёт сервер.

## 5. Вход оператора

1. `POST /api/auth/login` (без CSRF) → rate limit: 5 неудач за 15 мин с IP и 10 неудач одного логина с любых
   адресов (в development ×10 за минуту); успешный вход лимит не тратит.
2. `Bun.password.verify` → `sessions`: хэш случайного токена + `csrf_token`, TTL 24 ч.
3. Cookie `Authorization` (HttpOnly, SameSite=Strict, Path=/; Secure — всегда в production и за HTTPS в разработке; `modules/auth/session-cookie.ts`). CSRF-токен приходит в теле ответа, клиент
   держит его в памяти вкладки (`api/csrf.ts`) и шлёт заголовком `x-csrf-token`; открытая или перезагруженная вкладка берёт его из
   `GET /auth/me`.
4. Дальше `AccessGuard` вызывает `SessionGuard`: тот читает сессию через `SessionCacheService` (кэш в памяти), `CsrfGuard` сверяет токен и
   `Origin` (`ALLOWED_ORIGINS` + собственный Host): чужой или нет — `auth.originNotAllowed`, токен не тот —
   `auth.csrfTokenInvalid`. На второй клиент сам берёт свежий токен из `/auth/me` и повторяет запрос один раз, если
   сессия того же пользователя; другой пользователь — `auth.sessionChanged` без повтора (ADR-0045).
5. Права: `user_permissions`, раскрытые по `implies`; у суперадмина есть все права всегда.

## 6. Активация и запуск

```mermaid
flowchart TD
  S[Старт сервера] --> H[HwidService: cpuSerial, mac, sdCid<br/>dev: DEV_HWID_FILE]
  H --> K{License в БД?}
  K -- нет --> A[Только /api/activation/*, /api/health<br/>UI → /activation]
  A --> AC[POST /activation: ключ + админ<br/>одна tx: License + суперадмин + сид справочников]
  K -- есть --> M{Совпадение HWID}
  M -- 3/3 --> OK[Работа]
  M -- 2/3 --> G[Работа + баннер, grace 14 дней]
  G -- истёк --> R
  M -- ≤1/3 --> R[Ограниченный режим ADR-0027:<br/>чтение, вход, двери, отзыв доступа]
  R --> RK[POST /activation/replace:<br/>новый ключ, данные остаются]
  OK --> SUP[DeviceSupervisor стартует<br/>если DEVICE_WORKERS_ENABLED]
  R --> SUP
```

Фабричный вариант: ключ записан на производстве, у заказчика `POST /activation/setup` создаёт только
администратора — с кодом настройки с наклейки устройства ([production.md](production.md), ADR-0027).

## 7. Очередь устройства (DeviceLane)

Один запрос «в полёте» на терминал, чтения тоже. Приоритеты (со старением, чтобы ничто не голодало):

`door` > `revoke` > `events` > `settings` > `apply` > `bulk`

У двери есть резервный слот: «Открыть дверь» не ждёт снятия фото (до 45 с). Поток событий идёт мимо очереди,
у него свой контекст digest.

## 8. Видео терминала → браузер (домофония)

Мимо `DeviceLane` и мимо БД: долгое соединение заняло бы очередь двери, а кадры и звук не записываются (ADR-0033,
[intercom](modules/intercom.md)).

```mermaid
flowchart LR
  B1[Браузер] -- "GET /api/intercom/:id/media<br/>intercom.use" --> S[IntercomMediaService<br/>на связи? место есть?<br/>журнал intercom.videoOpened]
  S --> H[IntercomMediaHub]
  H -- "одна сессия на устройство" --> R[RtspSession<br/>rtsp://терминал:rtsp_port/…/101]
  R -- "H.264 Annex B, G.711µ" --> D[DeviceMediaSession<br/>кэш группы кадров]
  D -- "кадры 1–7" --> B1
  D --> B2[Браузер 2…4]
  A[audit.committed device.*<br/>отзыв прав] -. "end" .-> H
```

## 9. Голос оператора → терминал (домофония)

Управление каналом — через `DeviceLane` с приоритетом `door`, звук — мимо очереди и мимо БД: дверь открывается во
время разговора без ожидания, звук нигде не хранится (ADR-0033, п. 3–5; [intercom](modules/intercom/talk.md#разговор--intercomtalks)).

```mermaid
flowchart LR
  B[Браузер<br/>µ-law по ~100 мс] -- "POST /api/intercom/:id/talk" --> T[IntercomTalks<br/>один разговор на устройство]
  T -- "DeviceLane door:<br/>TwoWayAudio/open → sessionId" --> D[Терминал]
  T --> K[TalkAudioSink<br/>свой digest, свой сокет]
  B -- "POST /api/intercom/talk/:talkId/audio<br/>X-Seq, ≤ 1600 байт" --> T
  K -- "один PUT audioData, Content-Length с запасом,<br/>запас 300 мс, затор ≤ 1 с" --> D
  E[тишина 10 с · talkTime · видео закрыто<br/>выход · права · связь · устройство изменено] -. "конец" .-> T
  T -- "close · журнал talkStarted/talkEnded · SSE intercom.talkChanged" --> J[(events)]
```

## 10. Справочник номеров → терминалы

Номер домофона на терминал людей не пишет. Свой цикл `IntercomPhonebookSync` (шаг 214, [intercom](modules/intercom/sip-station.md#залив-на-терминал)): желаемый список — номера, которые можно набрать с этой двери, каждая запись — комната и один SIP-номер, равный ей. Адресаты в хеш не входят.

```mermaid
flowchart LR
  A[audit.committed<br/>intercom.number* · placement · принятие] --> S[IntercomPhonebookSync<br/>debounce 500 мс]
  S --> H{хеш = intercom_device_phonebook?}
  H -- да, не глубокая --> Z[ничего: ни чтения, ни записи]
  H -- нет или глубокая<br/>подключение · раз в сутки --> L[DeviceLane apply]
  L --> T[phoneSearch → POST / PUT / DELETE<br/>PhoneNumberRecords]
  T --> P[(intercom_device_phonebook<br/>только если хеш сменился)]
```

SIP/1 и `callPriority` идут сверкой постоянных настроек, не этим циклом: учётка создаётся до PUT, пароль в лог и API не попадает.

## 11. Пропущенный вызов → снимок звонящего (домофония)

Шаг 217 ([intercom](modules/intercom/missed-calls.md#пропущенные-вызовы-со-снимком)). Снимок снимается в начале звонка и
до итога живёт только в памяти: ответили — выброшен, пропустили — в файл, затем одна транзакция журнала и строки.

```mermaid
flowchart LR
  R[Вызов звонит<br/>SIP или «Центр»] --> L[DeviceLane, door<br/>GET Streaming/channels/101/picture ≤ 3 с]
  L --> M[CallEntry.snapshot<br/>в памяти]
  M -- ответили --> X[выброшен]
  M -- пропущен --> F[файл ГГГГ/ММ/ДД/id.jpg<br/>если ≥ 1 ГБ свободно]
  F --> T[withDomainEvents:<br/>intercom.callMissed + intercom_missed_calls + адресаты]
  T --> S[SSE intercom.callForMe адресатам<br/>→ главная перечитывает пропущенные]
```

Рассылки (шаг 180): `IntercomCalls` после смены состояния — `intercom.callStateChanged` (`ringing`, `answered`, `missed`,
`ended`) → `IntercomNotifications` → правила → очередь доставки. Кадр вызова — тот же снимок в памяти, кадр пропущенного —
файл выше ([notifications](modules/notifications/rules.md#вызовы-домофона)).
