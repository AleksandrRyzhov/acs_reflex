# Модуль notifications — правила событий, системные триггеры, вызовы домофона

Часть документа модуля, оглавление — [notifications.md](../notifications.md).

## Правила событий

ADR-0032, п. 4–5. Правило — «что случилось» (триггеры) + «о ком и где» (область) + «когда активно»
(расписание доступа из справочника; нет — всегда) + «кому» (получатели любого канала и статуса: неактивный просто не
получит). Здесь — справочник; срабатывание — [маршрутизатор](router.md#маршрутизатор-событий).

### Каталог триггеров

`NOTIFICATION_TRIGGERS` (`shared/src/notifications/triggers.ts`) — **закрытый**: ключи повторены в CHECK
`notification_rule_triggers_trigger`, новый триггер — новая миграция. Названия, описания и группы экрана («Люди»,
«Безопасность», «Система») — `NOTIFICATION_MESSAGES.triggers` и `.triggerGroups`.

| Ключ | Смысл | `scope` | Право | Кадр | Где срабатывает |
|---|---|---|---|---|---|
| `arrival` | вошёл на объект снаружи | `person` | `journal.view` | да | маршрутизатор |
| `departure` | вышел наружу | `person` | `journal.view` | да | маршрутизатор |
| `passage` | любой состоявшийся проход | `person` | `journal.view` | да | маршрутизатор |
| `denied` | отказ сотруднику | `person` | `journal.view` | да | маршрутизатор |
| `unknownPerson` | отказ без сотрудника: чужая карта, неизвестное лицо | `place` | `journal.view` | да | маршрутизатор |
| `doorAlarm` | взлом, дверь долго открыта | `place` | `journal.view` | нет | маршрутизатор |
| `deviceTamper` | вскрытие терминала и прочие тревоги, кроме двери | `place` | `journal.view` | нет | маршрутизатор |
| `deviceOffline` | не на связи дольше N минут и снова на связи | `place` | `devices.view` | нет | системные триггеры |
| `emergency` | «все двери» — пожар, блокировка, отбой | `none` | `journal.view` | нет | системные триггеры |
| `loginFailures` | вход в систему заблокирован после неудач | `none` | `users.view` | нет | системные триггеры |
| `serverHealth` | проблемы сервера: диск, часы, лицензия, Telegram | `none` | `system.view` | нет | системные триггеры |
| `intercomCall` | вызов с терминала, пока звонит | `place` | `intercom.use` | да | вызовы домофона |
| `intercomMissed` | вызов остался без ответа | `place` | `intercom.use` | да | вызовы домофона |

`scope`: `person` — фильтры по сотрудникам, подразделениям (всегда с вложенными), дверям, зонам; `place` — только двери
и зоны; `none` — без фильтров. Пустой фильтр — «любые».

### Схема — `saveNotificationRuleSchema`

`name` (1–100), `enabled` (по умолчанию `true`), `triggers` (1+ из каталога), `personaIds`, `departmentIds`, `deviceIds`,
`territoryIds`, `numberIds` (номера домофона, только при триггере вызова; каждый ≤ 100, повторы схлопываются), `activeScheduleId` (`null` — всегда), `attachPhoto` (по умолчанию
`false`), `offlineMinutes` (1–1440, по умолчанию 5), `recipientIds` (1–100). `superRefine`:

- у всех триггеров **один** `scope`, иначе `fieldErrors.triggers` (к чему фильтр сотрудников — непонятно);
- `place` — `personaIds` и `departmentIds` пусты; `none` — пусты все четыре фильтра (ошибка — на своём поле);
- `attachPhoto` — только если у всех триггеров `photo: true` (`fieldErrors.attachPhoto`);
- `offlineMinutes` без `deviceOffline` сбрасывается в 5 без ошибки;
- `emailMode` (`immediate` / `digest`) не передан — по триггерам: сразу, если все — тревоги (`doorAlarm`,
  `deviceTamper`, `unknownPerson`, `emergency`), иначе сводкой (`defaultNotificationEmailMode` — им же форма правила в клиенте);
  `emailDigestMinutes` — 5 / 15 / 60, по умолчанию 5.

### Подмножество прав

Что получает получатель, решают правила, а не его права (ADR-0032, п. 4) — поэтому у редактора должно быть
`requiredPermission` **каждого** триггера правила: при создании; при изменении — и новых триггеров, и прежних (нельзя
переписать чужое правило с недоступными тебе событиями); при включении и выключении и при удалении — триггеров правила.
Иначе 403 `notificationRule.triggerForbidden`, в `params` — `trigger` (ключ) и `title` (первый по порядку каталога).
Эффективные права — `PermissionsService.getEffectivePermissions` (с `implies`), как при выдаче прав операторам.

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/notification-rules` | `notifications.view` | — | `NotificationRuleItem[]` по имени |
| `GET /api/notification-rules/:id` | `notifications.view` | — | `NotificationRuleItem` |
| `POST /api/notification-rules` | `notifications.manage` | `saveNotificationRuleSchema` | 201 `NotificationRuleItem` |
| `PUT /api/notification-rules/:id` | `notifications.manage` | `saveNotificationRuleSchema` | `NotificationRuleItem` — связи заменяются целиком в транзакции |
| `PUT /api/notification-rules/:id/enabled` | `notifications.manage` | `{ enabled }` | `NotificationRuleItem` |
| `DELETE /api/notification-rules/:id` | `notifications.manage` | — | 204 |
| `POST /api/notification-rules/:id/test` | `notifications.manage` | — | 202 — пример сообщения всем получателям правила |

- **«Отправить тест»**: пример сообщения **первого** триггера правила — `formatNotificationPreview` (тот же
  текст, что у настоящего события, на данных примера: «Иванов Иван Иванович», первая дверь правила или «Главный
  вход», время — сейчас) с пометкой: заголовок «Тест · …», последняя строка «Пример сообщения правила «…»». Ставится
  в очередь доставки каждому получателю правила (`priority: normal`, источник `test` с id и именем правила);
  неактивного получателя очередь выбросит с записью `recipientInactive`. Права на триггеры не нужны (данные
  вымышленные), правило не меняется, журнал не пишется. Нет правила — 404. У системных триггеров — их
  настоящий текст на данных примера: пожар «Петров А. А.», 12 из 13 дверей, 124 чел.; «не на связи» с порогом правила;
  блокировка учётки `admin`; «мало места на диске».
- `NotificationRuleItem`: `id`, `name`, `enabled`, `triggers` (по порядку каталога), `personas` (`{ id, name, deleted }`),
  `departments`, `devices` (`{ id, name }`), `territories` (`{ id, name, hidden }`), `activeSchedule` (`{ id, name }` или
  `null`), `attachPhoto`, `offlineMinutes`, `recipients` (`{ id, name, channel, status }`), `createdAt`, `updatedAt`.
  Списки — по имени.
- Имя занято — 409 `notificationRule.nameTaken` (`fieldErrors.name`); нет правила — 404 `notificationRule.notFound`;
  сотрудник, дверь, зона, подразделение, получатель или расписание удалены, пока открыта форма (`P2003`) — 400
  `common.validation`.
- Сохранение без изменений и включение уже включённого — без записи и без строки журнала.
- Аудит (право `notifications.view`, `entityType = notificationRule`): `created`, `updated`, `deleted`, `toggled`
  (`{state}` — «включено»/«выключено»). Расписание в `target` не кладётся: иначе `audit.committed` запустил бы сверку
  терминалов. SSE — ключ клиента `notifications.rules`; `notificationRule.created/updated/deleted` перечитывают и
  получателей (счётчик `ruleCount`).
- Доменное событие не нужно: маршрутизатор перечитывает правила по `audit.committed` с типами `notificationRule.*`.
- Расписание правила удалить нельзя — `schedule.inUseByRules` / `schedule.inUseByGroupsAndRules`
  ([directories](../directories.md#schedules--расписания)).
- Ограниченный режим лицензии: изменения — 403 `license.restricted`; чтение открыто.

## Системные триггеры

ADR-0032, п. 5–6. `SystemNotifications` (`router/system-notifications.ts`) — часть маршрутизатора, у которой
источник не строка терминала. Правила — из того же `RuleIndex` (у правила — `offlineMinutes`, у устройства — включено ли,
настроено ли, его зоны). «Когда активно» действует и здесь — на момент события (у «не на связи» — на момент отправки).
**Один получатель — одно сообщение о событии:** совпало несколько правил — сообщение первого по имени (у «не на связи»
второе правило того же получателя — `dropped` / `duplicate`). Сводки всплеска нет. Состояние — только в памяти.

| Триггер | Источник | Сообщение | Приоритет |
|---|---|---|---|
| `emergency` | `doors.allCommanded` | «🔥 Все двери открыты — Петров А. А., 14:05» / «🔒 Все двери заблокированы — …» / «✅ Двери в обычном режиме — …»; строка «Выполнено на 12 из 13 дверей» | `alarm` |
| `deviceOffline` | `device.connectionChanged` | «🔌 Терминал «Склад» не на связи 5 мин (с 14:02)»; вернулся — «✅ Терминал «Склад» снова на связи (без связи 12 мин)» | `alarm` / `normal` |
| `loginFailures` | `audit.committed`: `auth.tooManyAttempts`, `auth.accountLocked` | «🔐 » + готовый `summary` строки журнала; время | `alarm` |
| `serverHealth` | `HealthService` раз в 60 с | «⚠️ Сервер: мало места на диске» / «✅ Устранено: мало места на диске» | `normal` |

Тексты — `NOTIFICATION_MESSAGES.system` и функции `doorsNotificationText`, `deviceOfflineText`, `deviceOnlineText`,
`loginNotificationText`, `healthNotificationText` (`shared/src/notifications/format.ts`) — ими же предпросмотр редактора.

### «Все двери» (`emergency`)

- `DeviceControlService.doorAll` эмитит `doors.allCommanded` после того, как ответили все двери (каждая принятая — своя
  запись `device.doorControlled`). «Открыть на миг» все двери — не авария: события нет.
- **Пожар (`holdOpen`)** — эвакуационный список: **один** документ на все правила (`ReportDocumentsService.export`,
  отчёт `evacuation`, автор — оператор команды, `source: 'manual'`, `bypassLimiter` — мимо лимитера отчётов: запрос
  лёгкий, табеля в очереди не ждёт). Сообщение уходит **с документом** (подпись — текст сообщения и «На объекте: N чел.»).
- Список не построился за `evacuationTimeoutMs` (10 с) или отказал — сообщение без документа со строкой «На объекте:
  124 чел. Список не сформирован: не успел за 10 с» (или текст ошибки из каталога); число — `PresenceService.summary()`
  (`presenceSql`), не узнать и его — «нет данных». Опоздавшая сборка документа доделывается: он есть в
  `report_documents`, но никуда не отправлен.
- Работа идёт мимо общей цепочки системных триггеров: сообщения о связи не ждут сборки PDF.

### Связь терминалов (`deviceOffline`)

- `DeviceConnections.setState` эмитит `device.connectionChanged { deviceId, online, at }` только при смене «на связи ↔
  не на связи»; попытка подключения (`connecting`) — не вердикт. Первый вердикт после старта тоже сообщается: терминал,
  мёртвый с запуска, — `online: false`. `at` — начало простоя (первая неудачная проверка).
- На устройство — запись в памяти «с какого момента не на связи»; таймер (`tickMs`) сверяет её с правилами: у каждого
  правила свой порог `offlineMinutes`, срок — не раньше `startupQuietMs` (2 мин) после старта сервера (все подключаются
  заново). Вернулось после сообщения — «снова на связи» тем же получателям; раньше порога — тишина.
- Выключенное оператором (`enabled = false`) и не настроенное (`connectionGap`) — тишина; отсчёт идёт заново с момента,
  когда его включили или настроили. Удалённое — забывается.
- Фильтры правила: двери — устройство; зоны — внутренняя **или** внешняя зона двери.

### Входы в систему (`loginFailures`)

`AuditCommittedEntry.eventKey` (`{ occurredAt, id }` строки `events`) — по ключам пакета одним запросом
(`AuditSummariesRepository`, `occurred_at` в условии отсекает партиции) читается готовый `summary`: текст сообщения и
журнала совпадают. Правил с `loginFailures` нет — запроса нет.

### Состояние сервера (`serverHealth`)

- `ServerHealthFeed` — источник проблем: `HealthService` регистрирует в нём свой `check()` при старте (health сам зависит
  от рассылок, поэтому не наоборот). Тот же расчёт, что `GET /api/health`, без HTTP.
- Раз в `healthIntervalMs` (60 с): новая проблема — сообщение, ушедшая — «Устранено» (только если о её появлении
  сообщали). Вернулась раньше `healthRepeatQuietMs` (30 мин) после устранения — без сообщения (и без «устранено»
  потом). **Первая проверка после старта только запоминает набор.**
- Проблема канала не уходит в этот же канал: `telegram.unreachable`, `telegram.keyMismatch` — только получателям других
  каналов (почта); проблемы почты `mail.unreachable`, `mail.authFailed`, `mail.keyMismatch` — только в Telegram.
- Тексты — `NOTIFICATION_MESSAGES.system.healthProblems` по кодам `HEALTH_PROBLEMS`.

### Шаблоны правил

На вкладке «Правила» — меню «Из шаблона» рядом с «Новое правило» (и в пустом состоянии): «Пожарная тревога —
эвакуационный список» (`emergency`), «Терминалы не на связи» (`deviceOffline`), «Безопасность входа» (`loginFailures`),
«Проблемы сервера» (`serverHealth`), «Приход и уход сотрудника» (`arrival`, `departure`), «Вызовы домофона — охране»
(`intercomCall`, `intercomMissed`; кадр выключен — оператор решает сам, см. предупреждение о Telegram). Шаблон открывает шторку с
названием и событиями, получателей оператор выбирает сам. Шаблон с событием, на которое у оператора нет права, —
неактивен (`client/src/components/notifications/rule-templates.ts`).

## Вызовы домофона

`router/intercom-notifications.ts`, подписчик `intercom.callStateChanged` ([intercom](../intercom/calls.md#вызов-по-номеру)).
Всё — в памяти; одна цепочка держит порядок состояний вызова.

| Состояние | Триггер | Сообщение | Приоритет | Почта |
|---|---|---|---|---|
| `ringing` | `intercomCall` | «🔔 Вызов на 5 «Начальник производства» с «Вход в цех»» + время | `alarm` | всегда сразу |
| `missed` | `intercomMissed` | «📵 Пропущенный вызов на 5 …» + «Звонил N с» (меньше секунды — без строки) + время | `normal` | по режиму правила |
| `answered` | — | «✅ Ответил(а) Петров А. А.» + тот же вызов, только тем, кому ушёл `intercomCall` этого вызова | `normal` | сразу (`trigger: intercomCall`) |
| `ended` | — | не сообщается | | |

- Адресатов нет в браузере — только пропущенный `unavailable`, без «Вызова» перед ним (решение заказчика, 2026-11-08).
- Любая причина пропуска (`noAnswer`, `unavailable`, `allDeclined`, `cancelled`) — `intercomMissed`.
- Фильтры: двери и зоны — по размещению терминала, расписание, номера (`notification_rule_intercom_numbers`, только эти
  два триггера; другие триггеры того же правила не затрагиваются). У «Центра» без номера правило с фильтром номеров не срабатывает.
  Удаление последнего номера фильтра делает правило «любые номера» — как у дверей и зон.
- Один получатель — одно сообщение (первое правило по имени), остальным правилам — `duplicate`.
- Кадр при `attachPhoto`: у вызова — снимок движка (второй раз терминал не снимается), у пропущенного — файл снимка
  (`IntercomSnapshotStore`). Нет снимка — без кадра. Запись о вызове с кадром — 5 минут от `ringing`
  (`INTERCOM_CALL_MEMORY_MS`), чтобы очередь при упавшем канале не копила кадры в памяти; позже уходит текст.
- `photoKey` очереди — только для кадров проходов: сообщение о вызове, сохранённое на диск, после перезапуска уходит без кадра.

Редактор: группа «Домофон», поле номеров из `GET /intercom/numbers/options` (право `intercom.use`).
