# Модель данных

Источник истины — [`packages/server/prisma/schema.prisma`](../packages/server/prisma/schema.prisma): у каждой
модели там подробный комментарий. Здесь — карта и правила, которых в схеме не видно.

**Важно:** CHECK, частичные индексы и партиционирование `events` есть **только в миграциях**
(`prisma/migrations/*/migration.sql`), Prisma их не описывает. Перед `migrate dev` читай
[ADR-0008](adr/0008-events-partitioning.md) и [ADR-0023](adr/0023-unified-events-journal.md).

## Группы таблиц

| Группа | Таблицы | Модуль |
|---|---|---|
| Система | `licenses` (1 строка), `server_clock_confirmations` (1 строка), `storage_settings` (1 строка, шаг 232) | license, devices, storage |
| Операторы | `users`, `user_permissions`, `sessions`, `login_attempts` | auth, users |
| Справочники | `positions`, `departments` (дерево), `schedules`, `schedule_intervals`, `access_groups`, `access_group_zones`, `access_group_zone_doors` | directories |
| Территории | `territories` (номер `INT`, скрытие `deleted_at`) | territories |
| Сотрудники | `personas`, `persona_cards`, `persona_plates`, `persona_pins`, `persona_photos`, `persona_photo_discards`, `persona_changes` | personas |
| Устройства | `devices`, `device_capabilities`, `device_capability_options`, `device_capability_ranges`, `device_settings`, `device_door_settings`; `device_retirements` (удалённые, только `INSERT`, без FK, шаг 221) | devices |
| Состояние синхронизации | `device_templates`, `device_personas` | devices/sync |
| Журнал | `events` (партиционирована), `passage_outcomes`, `device_event_cursors` | journal, devices/events |
| Доставка SSE | `event_outbox`, `event_outbox_cursor` (1 строка) | sse |
| Отчёты | `report_documents` (только `INSERT`, без FK — документ переживает оператора); `report_presets` + `report_preset_departments` · `_personas` · `_territories` · `_devices` («Мои отчёты», шаг 147; `include_archive` — шаг 236) | reports |
| Рабочее время | `work_schedules`, `work_schedule_days` (PK `(work_schedule_id, day_index)`, Cascade) — графики работы, шаг 148; `holidays` (PK `date`) — производственный календарь, `absences` (→ `personas` Cascade) — отсутствия, шаг 149; `department_work_schedules`, `persona_work_schedules` (PK `(владелец, valid_from)`) — назначения графиков с даты, шаг 150 | work-time |
| Рассылки | `telegram_bot` (1 строка), `mail_settings` (1 строка, шаг 169), `notification_recipients`; `notification_rules` + `notification_rule_triggers` · `_departments` · `_personas` · `_devices` · `_territories` · `_recipients` (правила событий, шаг 163); `report_deliveries` + `report_delivery_weekdays` · `_recipients` (отчёты по расписанию, шаг 166); `notification_outbox` + `notification_outbox_lines` · `notification_outbox_documents` (неотправленное, шаг 183); `notification_fold_items` (накопленное для сводок, шаг 189); `notification_missed_events` (список под кнопкой «Показать пропущенные», шаг 218) | notifications |
| Домофония | `intercom_numbers`, `intercom_number_recipients` (slot 1–16), `intercom_number_devices`, `intercom_number_territories`, `intercom_settings` (1 строка), `intercom_device_settings` (замена «Центра» у терминала; строки нет — общая), `intercom_sip_accounts` (учётка терминала на SIP-станции; регистрация в базе не хранится), `intercom_device_phonebook` (хеш залитого справочника, одна строка на устройство), `intercom_missed_calls` и `intercom_missed_call_recipients` (пропущенные вызовы, только `INSERT`) | intercom |

## Связи

```mermaid
erDiagram
  users ||--o{ user_permissions : has
  users ||--o{ sessions : has
  departments ||--o{ departments : parent
  schedules ||--|{ schedule_intervals : has
  access_groups ||--o{ access_group_zones : "Cascade"
  access_group_zones }o--|| territories : "Restrict"
  access_group_zones }o--|| schedules : "Restrict"
  access_group_zones ||--o{ access_group_zone_doors : "Cascade"
  access_group_zone_doors }o--|| devices : "Cascade"
  personas }o--|| departments : "Restrict"
  personas }o--|| access_groups : "Restrict"
  personas }o--o| positions : "SetNull"
  personas ||--o{ persona_cards : "slot 1..5"
  personas ||--o{ persona_plates : "slot 1..5"
  personas ||--o| persona_pins : "slot 1"
  personas ||--o| persona_photos : has
  personas ||--o{ persona_changes : history
  devices ||--o| device_capabilities : has
  devices ||--o| device_settings : has
  devices ||--o{ device_door_settings : "door_no"
  devices ||--o| device_event_cursors : has
  devices ||--o{ device_templates : "template_no"
  devices ||--o{ device_personas : applied
  territories |o--o{ devices : "territory_id, Restrict"
  territories |o--o{ devices : "outer_territory_id, Restrict"
  personas ||--o{ device_personas : applied
  personas ||--o{ absences : "Cascade"
  departments ||--o{ department_work_schedules : "Cascade"
  personas ||--o{ persona_work_schedules : "Cascade"
  department_work_schedules }o--|| work_schedules : "Restrict"
  persona_work_schedules }o--o| work_schedules : "Restrict"
  device_templates |o--o{ device_personas : "applied_template_no"
  access_groups |o--o{ device_templates : "SetNull"
  users |o--o{ notification_recipients : "user_id, confirmed_by_user_id, SetNull"
  notification_rules }o--o| schedules : "active_schedule_id, Restrict"
  notification_rules ||--o{ notification_rule_recipients : "Cascade"
  notification_rules ||--o{ notification_rule_intercom_numbers : "Cascade"
  intercom_numbers ||--o{ notification_rule_intercom_numbers : "Cascade"
  notification_recipients ||--o{ notification_rule_recipients : "Cascade"
  report_presets ||--o{ report_deliveries : "Cascade"
  report_deliveries ||--o{ report_delivery_recipients : "Cascade"
  notification_recipients ||--o{ report_delivery_recipients : "Cascade"
  notification_recipients ||--o{ notification_outbox : "Cascade"
  notification_outbox ||--o{ notification_outbox_lines : "Cascade"
  notification_outbox_documents |o--o{ notification_outbox : "document_id, Restrict"
  notification_rules ||--o{ notification_fold_items : "Cascade"
  notification_recipients ||--o{ notification_fold_items : "Cascade"
  notification_outbox |o--o{ notification_fold_items : "outbox_id, Cascade"
  notification_rules ||--o{ notification_missed_events : "Cascade"
  notification_recipients ||--o{ notification_missed_events : "Cascade"
  intercom_numbers ||--o{ intercom_number_recipients : "slot 1..16, Cascade"
  users ||--o{ intercom_number_recipients : "Cascade"
  intercom_numbers ||--o{ intercom_number_devices : "Cascade"
  devices ||--o{ intercom_number_devices : "Cascade"
  intercom_numbers ||--o{ intercom_number_territories : "Cascade"
  intercom_number_territories }o--|| territories : "Restrict"
  intercom_settings |o--o| intercom_numbers : "center, SetNull"
  devices ||--o| intercom_device_settings : "Cascade"
  intercom_device_settings |o--o| intercom_numbers : "center, SetNull"
  devices ||--o| intercom_sip_accounts : "Cascade"
  devices ||--o| intercom_device_phonebook : "Cascade"
  devices |o--o{ intercom_missed_calls : "SetNull"
  intercom_numbers |o--o{ intercom_missed_calls : "SetNull"
  intercom_missed_calls ||--o{ intercom_missed_call_recipients : "Cascade"
  users ||--o{ intercom_missed_call_recipients : "Cascade"
```

`events`, `passage_outcomes`, `event_outbox` — **без FK** на что-либо: строки журнала переживают удаление
сущностей; имена хранятся снимками (`*_name_snapshot`), при чтении берутся текущие, снимок — запасной.

## Правила, которые держит БД

| Правило | Механизм |
|---|---|
| Ровно одна лицензия / один суперадмин | `id = 1` + CHECK / частичный unique по `is_superadmin` |
| 5 карт, 5 автономеров, 1 пин на сотрудника | `slot` + CHECK + unique `(persona_id, slot)` |
| Номер карты, автономер (нормализованный), пин — уникальны глобально | unique `number` / `lookup_hmac` |
| Табельный номер уникален среди неудалённых | частичный unique `WHERE deleted_at IS NULL` |
| Имя зоны уникально среди нескрытых | частичный unique `territories_name_active_key` `WHERE deleted_at IS NULL` |
| Размещение двери: без зоны нет второй стороны и направлений; вторая сторона ≠ зона; направления `in`/`out` | CHECK `devices_placement`; FK `territory_id`, `outer_territory_id` → `territories` (`Restrict`) |
| Имя подразделения уникально среди соседей | два частичных unique (корень / не корень) + CHECK `parent_id <> id` |
| ≤ 8 интервалов на день расписания | `slot 1..8` + unique `(schedule_id, weekday, slot)` |
| ≤ 128 групп доступа | `slot 1..128` unique |
| Нельзя удалить подразделение/группу с сотрудниками, расписание из строки группы | FK `Restrict` |
| Одна строка зоны в группе → у пары «группа, дверь» одно расписание (ADR-0026) | PK `access_group_zones (access_group_id, territory_id)` |
| Выбранная дверь — только у существующей строки группы | составной FK `access_group_zone_doors → access_group_zones` (на `@@id`) |
| Пин не попадает в историю | CHECK `persona_changes_pin_without_value` |
| Пол сотрудника — `male` или `female`, обязателен (по умолчанию `male`; шаг 164 — тексты рассылок «пришёл» / «пришла») | CHECK `personas_gender`, `NOT NULL DEFAULT 'male'` |
| Строка `events` — либо аудит, либо событие терминала; у события терминала есть вид, у аудита — нет | CHECK `events_kind` (`type` задан ⇔ аудит; `kind` задан ⇔ событие терминала) |
| Направление в `events` — только у строк терминала, откуда ≠ куда | CHECK `events_movement` |
| Номер шаблона не освобождается, пока на него ссылается применённый человек | FK `device_personas → device_templates` (`NoAction`) |
| Документ отчёта: номер — 12 символов base32 Крокфорда, хэш — 64 hex, подпись — 64 байта, `source` из списка; файл выдан один раз | CHECK `report_documents_id_format`, `_file_sha256_format`, `_signature_length`, `_source_check`, `_period_check`; unique `file_sha256` |
| Сохранённый отчёт: период из `REPORT_PERIOD_KINDS`, `custom` ⇔ обе даты (у остальных дат нет), `date_from ≤ date_to`; `group_by` из `REPORT_GROUP_BY_KINDS`; порог `0..10080`; имя уникально у владельца. `report_type` — без CHECK (проверяет Zod) | CHECK `report_presets_period_kind_check`, `_custom_dates_check`, `_dates_order_check`, `_group_by_check`, `_threshold_minutes_check`; unique `(owner_user_id, name)` |
| Область набора: пара «набор — сущность» одна; сущность удалена физически или удалён оператор — строки уходят | PK пары; FK `Cascade` на обе стороны и на `users` |
| График работы: вид из `WORK_SCHEDULE_KINDS`, способ — из `WORK_CALCULATIONS`; `cycle` ⇔ длина `2..28` и опорная дата (у остальных их нет); допуски `0..120`; имя уникально | CHECK `work_schedules_kind_check`, `_calculation_check`, `_cycle_check`, `_cycle_length_check`, `_tolerances_check`; unique `name` |
| День графика: номер `1..28`; рабочий ⇔ задана длительность (начало не обязательно — у свободного графика только норма); выходной — без начала, перерыв 0; начало `0..1439`, длительность `1..1440`, перерыв меньше длительности. Число дней и номер по виду графика — Zod | CHECK `work_schedule_days_day_index_check`, `_working_check`, `_start_check`, `_duration_check`, `_break_check`; PK `(work_schedule_id, day_index)` |
| День календаря: вид из `HOLIDAY_KINDS`; перенос `workday` ⇔ `replaces_weekday 1..7`; название `1..100`; одна строка на дату | CHECK `holidays_kind_check`, `_replaces_weekday_check`, `_name_check`; PK `date` |
| Отсутствие: вид из `ABSENCE_KINDS`; `date_from ≤ date_to`; примечание ≤ 500. **Пересечение** отсутствий одного сотрудника — не CHECK и не EXCLUDE (нужен `btree_gist`): сервис под `SELECT … FOR UPDATE` строки сотрудника | CHECK `absences_kind_check`, `_dates_check`, `_note_check`; индекс `(persona_id, date_from)` |
| Назначение графика: одна строка на дату у подразделения и у сотрудника (у сотрудника `work_schedule_id NULL` — «как у подразделения»); назначенный график не удаляется. «`valid_from` не раньше 1-го числа текущего месяца» и «удалить — только ещё не вступившую» — сервис (`localDateString`), не CHECK: «сегодня» меняется | PK `(department_id, valid_from)`, `(persona_id, valid_from)`; FK на `work_schedules` `Restrict` (→ `workSchedule.inUse`); на владельца — `Cascade` |
| `report_documents` неизменяема (ADR-0030) | только `INSERT` в коде (`ReportDocumentsRepository` без `update`/`delete`) |
| Пропущенные вызовы неизменяемы (шаг 217): снимки имён устройства и номера остаются, когда тех уже нет; источник и причина — из списков | только `INSERT` (`IntercomMissedCallsRepository`); CHECK `intercom_missed_calls_origin`, `_reason`, `_ring_seconds`, `_number_snapshot`; FK `devices`, `intercom_numbers` SetNull; адресаты — PK `(missed_call_id, user_id)`, FK `users` Cascade |
| Строковые перечисления (`adoption_state`, `passage_confirmation`, `mime_type`, …) | CHECK по спискам из `shared` |
| Получатель Telegram: код подключения есть ровно в `pendingLink`, чата нет ровно в `unlinked`/`pendingLink`; один чат — один получатель | CHECK `notification_recipients_telegram_*`; unique `chat_id`, `link_code_hash`, `name` |
| Получатель-почта (шаг 170): адрес задан, колонок Telegram нет, статусы `pendingCode`/`active`/`blocked`; хэш кода есть ровно в `pendingCode` и только со сроком; попыток `0..5`; у Telegram нет адреса; один адрес — один получатель, регистр не важен | CHECK `notification_recipients_email_channel`, `_email_code`, `_email_code_expires`, `_email_code_hex`, `_email_code_attempts`, `_telegram_no_email`; частичный unique `notification_recipients_email_key` `lower(email) WHERE channel = 'email'` |
| Правило рассылки: триггер — ключ закрытого каталога `NOTIFICATION_TRIGGERS` (новый триггер — новая миграция); `offline_minutes 1..1440`; почта — `email_mode` `immediate`/`digest`, сводка раз в `5`/`15`/`60` мин; имя уникально и не пустое; расписание правила не удаляется | CHECK `notification_rule_triggers_trigger`, `notification_rules_offline_minutes`, `_email_mode`, `_email_digest_minutes`, `_name_not_blank`; unique `name`; FK `active_schedule_id` `Restrict` (→ `schedule.inUseByRules`) |
| Рассылка отчёта: `frequency` — `daily`/`monthly`, день месяца ровно у `monthly` и `1..28`; `time_minute 0..1439`; `format` — `pdf`/`summary`/`both`; итог `ok`/`failed`/`skipped` вместе с `last_run_at`; день недели `1..7`; имя уникально и не пустое. «У ежедневной ≥ 1 дня» — Zod (между таблицами CHECK не пишется) | CHECK `report_deliveries_frequency`, `_day_of_month`, `_time_minute`, `_format`, `_last_run`, `_name_not_blank`, `report_delivery_weekdays_weekday`; unique `name`; FK `preset_id` `Cascade` |
| Неотправленное сообщение рассылки (шаг 183): приоритет `alarm`/`normal`/`bulk`, источник `rule`/`delivery`/`system`/`test`; ключ кадра — три колонки вместе или ни одной; позиция строки ≥ 0; адрес проверки документа — только при номере; документ со ссылками не удаляется | CHECK `notification_outbox_priority`, `_source_kind`, `_photo_key`, `notification_outbox_lines_position`, `notification_outbox_documents_verification`; FK `recipient_id` `Cascade`, `document_id` `Restrict` |
| Накопленное для сводки (шаг 189): вид `digest`/`burst`/`stale`, приоритет `alarm`/`normal`/`bulk`; `device_id` задан ⇔ вид `stale`; ключ кадра — три колонки вместе или ни одной | CHECK `notification_fold_items_kind`, `_priority`, `_device`, `_photo_key`; FK `rule_id`, `recipient_id`, `outbox_id` — `Cascade` |
| Накопленное для сводки «за время без связи» (шаг 218): номер события `serial_no` и `trigger` — вместе и только у `stale` (у строк до шага 218 — NULL). Список под кнопкой «Показать пропущенные»: ключ строки — (`batch_id`, `occurred_at`, `serial_no`), устройство без FK; уходит с правилом и получателем; `notification_outbox.missed_batch_id` — без FK (список живёт дольше сообщения) | CHECK `notification_fold_items_event_key`; PK `notification_missed_events (batch_id, occurred_at, serial_no)`; FK `rule_id`, `recipient_id` — `Cascade` |
| Номер домофона (шаг 211): 1–4 цифры без ведущего нуля и не `0`; название 1–64 после `trim`; адресатов ≤ 16 (`slot`); пара «номер — учётка» одна. Зону с номером не удалить. Кнопка «Центр» — одна общая строка; удаление номера обнуляет ссылки, строка терминала остаётся | CHECK `intercom_numbers_number_format`, `_name_trimmed`, `intercom_number_recipients_slot`, `intercom_settings_single_row`; unique `number`, `(number_id, user_id)`; FK адресата и терминала Cascade, зоны Restrict, номера «Центра» SetNull |
| Учётка SIP терминала (шаг 213): одна на устройство, имя уникально, ≤ 32 символов. Шифртекст пароля — nonce 12 байт и тег 16 байт. Удаление устройства уносит учётку. Регистрация (контакт и срок) в базе не хранится | PK `device_id`; unique `username`; CHECK `intercom_sip_accounts_password_nonce_length`, `_password_tag_length`; FK `devices` Cascade |
| Хеш справочника на терминале (шаг 214): одна строка на устройство, sha256 hex. Пишется после успешной заливки; тот же хеш строку не переписывает. Удаление устройства уносит строку | PK `device_id`; CHECK `intercom_device_phonebook_hash_hex`; FK `devices` Cascade |

## Ключевые сущности

**`personas`** — сотрудник (не путать с `users` = оператор).
- Мягкое удаление `deleted_at`: карты, номера и пин удаляются в той же транзакции, фото остаётся.
- `terminal_no` — из последовательности, никогда не меняется: `employeeNo` на терминале.
- `valid_from` / `valid_until` — `@db.Date`, включительно, `NULL` = без границы; от клиента до БД — строка
  `ГГГГ-ММ-ДД` (`toDbDate`/`fromDbDate`).
- `search_name` — нормализованное ФИО, пишет только репозиторий.

**`events`** — единый журнал ([ADR-0023](adr/0023-unified-events-journal.md)).
- `type IS NOT NULL` — запись аудита (`AuditWriter`); `type IS NULL` — событие терминала (приём по курсору).
- PK `(occurred_at, id)`, партиции по месяцу UTC (`events_YYYY_MM`), создаёт `EventsPartitionService`.
- Хранение **бессрочное**, ротации нет.
- Дедупликация событий терминала: unique `(device_id, occurred_at, serial_no)`.
- Частичные индексы (только в миграции): по `persona_id`, `type`, `actor_user_id`.
- `kind` (`TEXT`) — вид события терминала из `EVENT_KINDS` ([ADR-0049](adr/0049-own-event-kinds.md), п. 5): пишет
  приём, переводя код драйвером; строка, не enum — каталог пополняется без миграции. CHECK `events_kind`: у события
  терминала задан, у записи аудита `NULL`. `major`/`minor` — сырой код производителя для диагностики и повторного
  перевода. Строки до шага 250 переведены миграцией `event_kind` (её таблица перевода совпадает с
  `ISAPI_EVENT_KINDS` на момент шага; код, добавленный в драйвер позже, переводит миграция данных того выпуска).
  Индекса по `kind` нет.
- `from_territory_id`, `to_territory_id` (`INT?`, без FK) — откуда и куда прошёл, по размещению двери на момент
  приёма (шаг 134, ADR-0025, п. 5). `NULL` у одной стороны — снаружи; оба `NULL` — направления нет (не проход,
  дверь не размещена, строки до шага 134). CHECK `events_movement` (только в миграции): у записи аудита оба
  `NULL`; оба `NULL` или `from IS DISTINCT FROM to`. Индексов по зонам нет (ADR-0025, п. 9).
- У партиций, созданных с шага 234, — CHECK `"events_ГГГГ_ММ_bounds"` (границы месяца, ADR-0047, п. 9): с ним
  перенос месяца в архив не читает партицию. У старых партиций его добавляет `ensureBoundsConstraint` перед переносом.

**`events_archive`** — архив журнала (шаг 234, [ADR-0047](adr/0047-storage-retention-and-events-archive.md), п. 7).
- Вторая партиционированная таблица **той же структуры**, что `events`: колонки, CHECK `events_kind` и
  `events_movement` (**те же имена** — `ATTACH PARTITION` сопоставляет CHECK по имени), PK `(occurred_at, id)`,
  unique `(device_id, occurred_at, serial_no)`, те же частичные индексы (имена `events_archive_…`). Сверяет
  `events-archive-structure.integration.spec.ts`; новая колонка `events` — и сюда, и в `EVENT_COLUMNS`
  (`modules/events/events-source.sql.ts`, шаг 236: список колонок `UNION ALL` чтения с архивом; сверяет
  `events-source.integration.spec.ts` по `information_schema`, вместе с порядком).
- Партиции — те же `events_ГГГГ_ММ`: месяц переходит из `events` целиком (`DETACH`/`ATTACH`, шаг 235), без
  копирования строк. Архив — всегда самые старые месяцы подряд; **граница** (первый месяц не в архиве) —
  наибольшая верхняя граница партиций архива, из каталога (`EventsArchiveState`), отдельной таблицы нет.
- `id` без `DEFAULT`: у перенесённых строк — их id из `events`, у поздних событий — из `events_id_seq`.
- Только `INSERT` (запрет №4): поздние события терминала месяцев раньше границы.

**`territories`** — зона объекта (этап 3, [ADR-0025](adr/0025-territories-and-door-placement.md)).
- `id` — `INT` из последовательности (`SERIAL`), а не UUID: номер пишется в строки проходов (шаг 134).
- Не удаляется физически — `deleted_at` (скрыта); имя уникально среди нескрытых — частичный unique
  `territories_name_active_key` (`WHERE deleted_at IS NULL`, только в миграции).
- Плоский список: ни `parent_id`, ни ручного порядка.

**`intercom_numbers`** — номер домофона (шаг 211, [ADR-0042](adr/0042-intercom-numbers-sip-station.md)).
- `number` — строка 1–4 цифры без ведущего нуля: `05` и `5` терминал не различает, `0` не принимает (шаг 210).
- Адресаты — учётные записи, лимит слотом 1–16, не `COUNT` в коде. Пустой список после каскада удаления учётки допустим.
- «Откуда» — `all_terminals` или строки устройств и зон. Зона терминала — `devices.territory_id`.
- `intercom_settings` — одна строка, кнопка «Центр». `intercom_device_settings` есть только у терминала со своей заменой.

**`intercom_sip_accounts`** — учётка терминала на SIP-станции (шаг 213, ADR-0042, п. 8).
- Одна строка на устройство: PK `device_id` → `devices` (`Cascade`). `username` уникален, до 32 символов.
- Пароль — AES-256-GCM, как пароль устройства, но ключ HKDF с контекстом `intercom-sip`: `password_nonce` (12 байт), `password_cipher`, `password_tag` (16 байт), `password_key_id`. В API и журнал пароль не отдаётся.
- Живая регистрация (контакт и срок) в таблице нет: её держит память станции и сбрасывает перезапуск.

**`intercom_device_phonebook`** — хеш справочника, залитого на терминал (шаг 214).
- Одна строка на устройство: PK `device_id` → `devices` (`Cascade`). `hash` — sha256 hex желаемых записей `{ roomNo, phoneNumbers }`, CHECK `^[0-9a-f]{64}$`.
- Самих номеров здесь нет: желаемый список каждый раз считается из `intercom_numbers`. `applied_at` двигается только когда хеш сменился и заливка прошла.

**`intercom_missed_calls`** — пропущенный вызов домофона (шаг 217, ADR-0042, п. 6). Только `INSERT`, в той же
транзакции, что запись журнала `intercom.callMissed` (у неё `entity_type = 'intercomMissedCall'`, `entity_id` — id строки).
- `occurred_at` — начало вызова; `ring_seconds` — сколько звонил; `origin` `sip`/`center`; `reason` — `INTERCOM_CALL_MISS_REASONS`.
- `device_id`, `number_id` — `SetNull`; `device_name_snapshot`, `number_snapshot` (пусто — у «Центра» не было номера), `number_name_snapshot` остаются.
- `has_snapshot` — снимок звонящего записан в файл `INTERCOM_SNAPSHOTS_DIR/ГГГГ/ММ/ДД/<id>.jpg` (день UTC). Файл удаляется
  по сроку `INTERCOM_SNAPSHOT_RETENTION_DAYS`, флаг при этом не меняется: API отвечает 404, список — `hasSnapshot: false` по возрасту.

**`intercom_missed_call_recipients`** — кому звонил пропущенный (активные адресаты номера, кроме отключённых за время
звонка). Удаление учётной записи убирает её строку (`Cascade`); пропущенный остаётся.

**`devices.catalog_model`** (`TEXT NOT NULL`, шаг 230, [ADR-0046](adr/0046-device-catalog.md), п. 5) — ключ записи
справочника устройств (`shared/src/devices/catalog.ts`). Задаётся при создании и не меняется: другая модель — другое
устройство. Значения по умолчанию нет (миграция заполнила существующие строки `iflow.f-kd-3323pmc` и сняла его), CHECK
нет: новая модель — выпуск без миграции, ключ проверяет код (схема создания, `connectionGap` = `modelUnknown`). Драйвер
в базе не хранится — он из справочника. `model` рядом — что устройство сообщило о себе; сверка их — в коде.

**`devices` — размещение двери** (шаг 131, ADR-0025, п. 4). Четыре колонки, истории нет — новое размещение
действует с момента сохранения:
- `territory_id INT?` → `territories` (`Restrict`) — зона двери; `NULL` — не размещено;
- `outer_territory_id INT?` → `territories` (`Restrict`) — вторая сторона; `NULL` — снаружи;
- `terminal_direction`, `button_direction` (`in` / `out` / `NULL`) — куда пускает терминал и кнопка выхода
  относительно зоны двери: `in` — со второй стороны в зону, `out` — из зоны; `NULL` — не учитывать.
- CHECK `devices_placement` (только в миграции): при `territory_id IS NULL` остальные три `NULL`;
  `outer_territory_id <> territory_id`; направления — только `in`/`out`. Индексы по обеим колонкам зон.

**`storage_settings`** — сроки хранения файлов и автоархива (шаг 232, [ADR-0047](adr/0047-storage-retention-and-events-archive.md),
п. 1–2), одна строка. **Миграция её не вставляет:** сервер создаёт строку при первом запуске (`INSERT … ON CONFLICT DO
NOTHING`) значениями из `.env` прежних версий, если они в диапазоне, иначе — по умолчанию.
`passage_photos_retention_days smallint` (90; 7…1095), `intercom_snapshots_retention_days smallint` (90; 7…1095),
`report_originals_retention_days smallint` (365; `0` — не хранить или 30…3650), `events_archive_after_months smallint?`
(36; `NULL` — автоархив выключен, иначе 3…120), `updated_at`, `updated_by_user_id?` → `users` (`SetNull`).
- CHECK (только в миграции): `storage_settings_single_row` (`id = 1`), `storage_settings_<колонка>_range` у каждого
  срока. Те же числа — `STORAGE_LIMITS` в `shared/src/storage/settings.ts`.

**`mail_settings`** — настройки SMTP (шаг 169, [ADR-0034](adr/0034-email-notifications.md), п. 4), одна строка, как
`telegram_bot`: `enabled`, `host`, `port`, `security` (`tls` / `starttls` / `none`), `allow_self_signed`,
`username?` (`NULL` — вход без пароля), `password_nonce/cipher/tag/key_id`, `from_address`, `from_name`,
`max_per_hour smallint` (предел очереди, шаг 170), `updated_at`, `updated_by_user_id?` (`SetNull`).
- CHECK (только в миграции): `id = 1`, `port BETWEEN 1 AND 65535`, `security IN (…)`, `max_per_hour BETWEEN 1 AND
  3600`, шифр пароля — все четыре колонки или ни одной, nonce 12 и тег 16 байт.
- `security = 'none'` только для адреса в частной сети — правило сервиса (адрес может быть именем узла), не CHECK.

**`notification_recipients`** — получатель рассылок (этап 5, шаг 160, [ADR-0034](adr/0034-email-notifications.md), п. 1).
- Одна таблица на все каналы: `channel` (`telegram`, `email`), `status` (`unlinked`, `pendingLink`,
  `pendingConfirm`, `pendingCode`, `active`, `blocked`, `left`), колонки каждого канала необязательные — «какое поле у
  какого канала» держит CHECK (только в миграции).
- Telegram: `telegram_kind` (`private`/`group`), `chat_id bigint` (unique), имя и @username из Telegram, `linked_at`;
  одноразовый код — только SHA-256 hex в `link_code_hash` (unique) со сроком `link_code_expires_at`.
- Почта (шаг 170): `email` (частичный unique `lower(email)`), код из письма — только SHA-256 hex от `id:код` в
  `email_code_hash` со сроком `email_code_expires_at` (30 мин), `email_code_attempts smallint` (неверных вводов, до 5).
- `user_id` → `users` (`SetNull`) — получатель отмечен как оператор, права это не меняет; `confirmed_by_user_id` — кто
  подтвердил (`SetNull`).

**`notification_rules`** — правило событий (шаг 163, [ADR-0032](adr/0032-telegram-notifications.md), п. 5): `name`
(unique), `enabled`, `active_schedule_id?` → `schedules` (`Restrict`; `NULL` — активно всегда), `attach_photo`,
`offline_minutes smallint` (порог `deviceOffline`), `created_by_user_id?` (`SetNull`).
- Связи — отдельными таблицами с PK пары, все `Cascade` с обеих сторон: `notification_rule_triggers(rule_id, trigger)`,
  `_departments` (всегда с вложенными), `_personas` (мягко удалённый остаётся), `_devices`, `_territories` (скрытая
  остаётся), `_intercom_numbers` (шаг 180: фильтр вызовов домофона, удаление номера убирает его из правил), `_recipients`
  (удаление получателя убирает его из правил). `PUT` заменяет связи целиком.
- Почта (шаг 170, ADR-0034 п. 7): `email_mode` (`immediate` — письмо на событие, `digest` — сводкой; по умолчанию
  `digest`, у правил с тревогами миграция поставила `immediate`), `email_digest_minutes smallint` (5 / 15 / 60).

**`report_deliveries`** — отчёт по расписанию (шаг 166, ADR-0032, п. 5): `name` (unique), `enabled`, `preset_id` →
`report_presets` (`Cascade`: удалили сохранённый отчёт — удалилась и рассылка; владелец рассылки — владелец набора),
`frequency`, `time_minute smallint`, `day_of_month smallint?`, `format`, `last_run_at?`, `last_run_status?`,
`last_error_code?`.
- `last_run_*` — итог последнего **планового** запуска одним `UPDATE` без `updated_at` (это отметка, не журнал; «Отправить
  сейчас» её не трогает). `updated_at` — момент, с которого действует расписание: плановый момент до него не выполняется.
- Связи с PK пары, `Cascade`: `report_delivery_weekdays(delivery_id, weekday)` (1 — понедельник … 7 — воскресенье),
  `report_delivery_recipients(delivery_id, recipient_id)` (удаление получателя убирает его из рассылок).
- Каждый запуск — новый документ в `report_documents` с `source = schedule`; PDF хранится только зашифрованным
  оригиналом в файлах (ADR-0041), как у ручной выгрузки.

**`notification_outbox`** — неотправленное сообщение рассылки (шаг 183, [ADR-0035](adr/0035-durable-notification-delivery.md),
п. 1, 2, 4): копия сообщения очереди получателю из таблицы, пока оно не получило итог. `id uuid` задаёт код (UUID v7),
`recipient_id` → `notification_recipients` (`Cascade`), `priority`, `icon`, `title`, `at`, `late`, `trigger?` (копия
текста, без CHECK по каталогу), `source_kind`, `source_id?`, `source_label`, `created_at`; кадр — ключом
(`photo_device_id?`, `photo_serial_no?`, `photo_device_time?`), не байтами; `document_id?` →
`notification_outbox_documents` (`Restrict`).
- Строка за жизнь — один `INSERT` (только если ждёт дольше 3 с, пачкой) и один `DELETE`; попытки и паузы — в памяти,
  `UPDATE` нет. Письма с кодом и ответы бота не хранятся.
- `notification_outbox_lines(outbox_id, position)` — строки текста по порядку (`Cascade`), вместо массива.
- `notification_outbox_documents` — PDF отчёта по расписанию, один на всех получателей рассылки: `name`, `mime`,
  `bytes bytea`, `verification_number?`, `verification_url?`, `created_at`; удаляется с последним сообщением
  (`OutboxRepository.deleteMessages`).

**`notification_fold_items`** — событие, ждущее сводки (шаг 189, [ADR-0035](adr/0035-durable-notification-delivery.md),
п. 9): письма-сводки почты (`digest`), сводки всплеска Telegram (`burst`), сводки «за время без связи» (`stale`).
`id uuid` задаёт код, `kind`, `rule_id` → `notification_rules` и `recipient_id` → `notification_recipients`
(`Cascade`), `device_id?` (без FK, только у `stale` — ключ сводки), `device_name?`, `due_at` (срок сводки),
`occurred_at`, `priority`, `icon`, `text` (`digest` — название события, `burst` — строка сводки, `stale` — пусто),
`door?`, `direction?`, `passage_like`, ключ кадра (`photo_*`, три колонки), `outbox_id?` → `notification_outbox`
(`Cascade`). Индексы `rule_id`, `recipient_id`, `outbox_id`.
- Пишется сразу, без отсрочки (сводка ждёт ≥ 30 с), пачкой раз в секунду — в одной транзакции с `notification_outbox`.
- Сводка собрана — строки удаляются пачкой либо привязываются к сообщению (`UPDATE … SET outbox_id`, не копия) и
  уходят вместе с ним. При запуске читаются только непривязанные, по `occurred_at`.

**`persona_changes`** — история «было/стало» на каждое поле, значения — снимки имён. Только `INSERT`.

**`device_personas` / `device_templates`** — что реально записано на каждый терминал (хэши применённого).
Сверка сравнивает их с желаемым состоянием из БД ([ADR-0019](adr/0019-desired-state-reconciliation.md)). Строка с
`applied_user_hash` и без `applied_template_no` — человек, оставленный при принятии (шаг 221): на терминале, но
шаблон неизвестен; раунд сначала пишет ему `UserInfo`.

**`device_retirements`** (шаг 221, [ADR-0044](adr/0044-device-discovery-activation-adoption.md), п. 14) — строка на каждое
удаление устройства, в его транзакции: `device_id` (старый, без FK), название, `catalog_model`, серийный номер, MAC,
курсор событий на момент удаления (`last_serial_no` BIGINT — `NULL`, если курсора нет или карантин не дочитан;
`last_event_at`), `deleted_at`; индекс по `serial_number`. Только `INSERT`. По ней принятие «Оставить сотрудников
системы» продолжает курсор (проходы, пока терминала не было в системе, грузятся без пропуска и дублей), а поиск
показывает «был в системе». Граница догона — `device_event_cursors.catch_up_until_serial_no` (последнее событие на
момент принятия): проходы до неё засчитываются сотруднику только при совпавшем ФИО; `NULL` — догона нет.

**`device_settings` / `device_door_settings`** — `NULL` в колонке = «не управляем, как на терминале».

**`device_capabilities`** — лимиты и форматы терминала. Код берёт лимиты отсюда, не из констант. `rtsp_port`
(шаг 175, CHECK 1…65535) — порт RTSP из `Security/adminAccesses` для видео домофонии; `NULL` — берётся 554.
`talk_time_seconds` (шаг 176, CHECK 1…3600) — `talkTime` из `VideoIntercom/operationTime`, предел разговора через
терминал (у F-KD-3323PMC 90 при допустимых 30–300); `NULL` — не сообщил, предел — 300 с. `video_channel` (шаг 217,
CHECK 1…65535) — первый включённый H.264-канал `Streaming/channels`: RTSP хаба и снимок звонящего; `NULL` — берётся 101.

## Секреты в БД

| Что | Как хранится | Ключ |
|---|---|---|
| Пароль оператора | `Bun.password` хэш | — |
| Токен сессии | хэш значения cookie | — |
| Пин сотрудника | AES-256-GCM (`cipher_*`), AAD = `persona_id`, + HMAC для уникальности | `PIN_MASTER_KEY` |
| Пароль терминала | AES-256-GCM (`password_*`), ключ HKDF из мастер-ключа, AAD = `device_id` | `PIN_MASTER_KEY` |
| Подпись документа отчёта | Ed25519 (`report_documents.signature`), ключ HKDF из мастер-ключа (`reflex/reports/sign/v1`); в базе — только SHA-256 файла | `PIN_MASTER_KEY` |
| Снимок звонящего у пропущенного вызова (шаг 217) | файл `INTERCOM_SNAPSHOTS_DIR/ГГГГ/ММ/ДД/<id>.jpg`, каталог 700, файл 600, срок `INTERCOM_SNAPSHOT_RETENTION_DAYS` (30); у отвеченного вызова на диск не пишется | отдаётся только адресату этого вызова и `intercom.manage`; в бэкап не входит |
| Оригинал документа отчёта | AES-256-GCM, файл `REPORT_ORIGINALS_DIR/ГГГГ/ММ/ДД/<номер>.rxo`, срок `REPORT_ORIGINALS_RETENTION_DAYS` (ADR-0041) | ключ оригинала — **только в QR-коде** документа, сервер его не хранит |
| Токен Telegram-бота и адрес прокси | AES-256-GCM (`telegram_bot.token_*`, `proxy_*`), `MasterKeyCipher` с назначением `telegram` (HKDF `reflex/telegram/v1`), AAD = `telegram-bot`; все четыре колонки или ни одной (CHECK). Наружу — только «задан» и имя бота | `PIN_MASTER_KEY` |
| Пароль почтового ящика (SMTP) | AES-256-GCM (`mail_settings.password_*`), `MasterKeyCipher` с назначением `mail` (HKDF `reflex/mail/v1`), AAD = `mail-settings`; все четыре колонки или ни одной (CHECK). Наружу — только `passwordSet`; в аудите — «пароль заменён» или «прежний» | `PIN_MASTER_KEY` |
| Код подключения Telegram | SHA-256 hex (`notification_recipients.link_code_hash`, CHECK на 64 hex), 15 минут, стирается при подключении. Открытый код — только в ответе выпуска | — |
| Код первичной настройки | SHA-256 (`licenses.setup_code_hash`, CHECK на 64 hex), гасится после создания администратора | — |

`key_id` / `password_key_id` / `token_key_id` — отпечаток ключа: при старте сервер замечает чужой `PIN_MASTER_KEY` (БД
восстановили без `.env`) и блокирует установку пинов, а не ломает уникальность молча.

## Файлы вне БД

| Каталог (env) | Содержимое | Бэкап |
|---|---|---|
| `PHOTO_STORAGE_DIR` (`data/photos`) | `<sha[0..2]>/<sha>.<jpg\|png>`, `.thumb.jpg`, `.terminal.vN.jpg` | оригиналы — да; `.terminal.*` пересобираются |
| `PASSAGE_PHOTOS_DIR` (`data/passage-photos`) | `ГГГГ/ММ/ДД/…jpg`, удаляются целыми днями старше срока `storage_settings` | решается на шаге 83 |
