# 251. Журнал, отчёты, рассылки, фотоконтроль и «кто где» читают вид события; коды производителя — только в драйвере

> Этап 7, фаза 1 · [stage7-launch.md](../stage7-launch.md#фаза-1-фундамент) · ADR-0049, п. 1, 4, 9, 10 · закрывает
> хвосты: T050

## Зачем

После шага 250 у каждой строки события терминала есть вид (`kind`), но журнал и его фильтр, отчёты (списки кодов в
SQL), рассылки, фотоконтроль, «кто где», направление прохода и фиксация по датчику двери по-прежнему работают с
кодом Hikvision через `access-catalog.ts`. Второй производитель — это снова правка всех этих мест. После шага они
читают только вид, прежний каталог кодов удалён, а тест-сторож не даёт коду производителя появиться вне драйвера и
приёма. Для оператора переход незаметен — кроме T050: правило «Вскрытие терминала» больше не присылает 🛠 о
восстановлении датчика, о превышении попыток и о неизвестных кодах — только о тревогах важности `alarm`.

## Прочитать

- `docs/adr/0049-own-event-kinds.md` — «Решение», «Последствия»
- `docs/modules/reports/effective-passages.md`, `docs/modules/notifications/router.md` — таблица классификации
- код: `shared/src/events/kinds.ts`, `shared/src/events/access-catalog.ts`, `shared/src/territories/movement.ts`,
  `shared/src/notifications/format.ts`, `shared/src/schemas/journal.ts`, `journal/journal.repository.ts`,
  `journal/journal.service.ts`, `photo-control/photo-control.{repository,service}.ts`,
  `reports/sql/{effective-passages,terminal-events}.sql.ts`, `reports/definitions/violations.report.ts`,
  `notifications/router/{classify-terminal-event,format-notification,notification-router}.ts`,
  `notifications/missed/missed-events.{repository,service}.ts`, `devices/passages/passage-outcomes.repository.ts`,
  `devices/events/device-events.ts` (`toRows`, `toCommittedRow`), `common/events/domain-events.map.ts`
- тесты: `devices/driver/isapi-event-kinds.spec.ts`, `shared/src/events/access-catalog.spec.ts`

## Решения

Уже принято — не пересматривать:

1. **`major`/`minor` читают только:** драйвер (`devices/driver/`, CLI разведки `devices/cli/`), приём
   (`devices/events/`), список колонок журнала и архива `events/events-source.sql.ts`, показ кода производителя для
   диагностики `events/raw-event-code.ts`, фейки устройств и фикстуры `testing/`. Список закрытый — его держит
   тест-сторож; спеки не проверяются (их вставки пишут строку так, как её пишет приём).
2. **Код производителя оператору — только для диагностики:** подсказка `code` у строки журнала (поле API остаётся)
   и название неизвестного вида («Событие устройства 0x5/0x99»). Оба берут `rawEventCode(row)` — единственное
   место вне драйвера, где читаются сырые колонки.
3. **`access-catalog.ts` удаляется** вместе с экспортом из `shared`. Категории — `EVENT_KIND_CATEGORIES`, наборы —
   `DOOR_ALARM_KINDS`, `PASSAGE_EVENT_KINDS`, `DOOR_OPENED_KIND`, `EXIT_BUTTON_PRESSED_KIND`,
   `DOOR_UNLOCK_CAUSE_KINDS`. Проверки образцов живого терминала из `access-catalog.spec.ts` переезжают в
   `isapi-event-kinds.spec.ts` — это коды драйвера.
4. **Вид из строки БД** (`kind TEXT`) — через `storedEventKind(value)` в `kinds.ts`: ключа нет в каталоге (база
   новее выпуска) или `NULL` — `device.unknown`, без падения.
5. **Условия по виду в запросах — `kind IN (…)`** вместо `(major, minor) IN (…)`. Журнал по категории и важности —
   виды каталога, подходящие под фильтр (все — без условия на вид, как прежнее `'all'`); неизвестные виды
   попадают в свою категорию, как раньше. `terminalEventsSql` по категориям — виды категорий **без** `*.unknown`
   («код, которого нет в каталоге, сюда не попадает» — как было).
6. **Индекса по `kind` нет.** Условие по коду индекса тоже не имело: запросы ограничены периодом (партиции и
   `occurred_at`) или ключом устройства; условие по виду заменяет условие по коду один к одному. Решение
   подтверждает `bun run test:load` — пороги существующих замеров не ухудшаются.
7. **Строка `journal.committed`** (`CommittedTerminalRow`) несёт `kind` вместо `major`/`minor`;
   `eventMovement(kind, placement)`; `TerminalNotificationData.kind`; `ClassifiedRow.kind`.
8. **T050:** триггер `deviceTamper` — вид категории `alarm` **и** важности `alarm` (вскрытие корпуса, считывателя,
   модуля двери, принуждение, потеря событий). Восстановление (`info`), превышение попыток (`warning`),
   `alarm.unknown` (`info`) — без сообщения. Описание триггера в словаре не меняется: оно уже говорит о тревогах.
9. Неизвестный вид в рассылке и фотоконтроле не встречается (классификация и выборка его не берут) — название
   строится без кода (`eventKindTitle(kind, null)`).

## Сделать

1. `shared/src/events/kinds.ts`: `storedEventKind(value: string | null): EventKind`; `access-catalog.ts` и
   `access-catalog.spec.ts` — удалить, экспорт из `shared/src/index.ts` — убрать.
2. `shared`: `territories/movement.ts` — `eventMovement(kind, placement)`; `notifications/format.ts` — `kind` в
   `TerminalNotificationData`, примеры предпросмотра — видами; `schemas/journal.ts`, `schemas/photo-control.ts` —
   `EVENT_KIND_CATEGORIES`, `EventKindCategory`.
3. `server/src/modules/events/raw-event-code.ts`: `rawEventCode(row: { major: number | null; minor: number | null }):
   string | null` — `0x5/0x4b`, `null` без кода.
4. `journal.repository.ts`: `JournalFilter.access` — по `EventKindDefinition`; `kindCondition(matches)` вместо
   `accessCodeCondition`; тревоги двери — `kind IN DOOR_ALARM_KINDS`. `journal.service.ts` — вид, название,
   важность из `EVENT_KINDS[storedEventKind(row.kind)]`, `code` — `rawEventCode`.
5. `photo-control`: выборка `kind IN` виды `passage` и `denied`; названия — по виду.
6. `reports/sql/effective-passages.sql.ts`: `e.kind IN (PASSAGE_EVENT_KINDS)`, колонка `e.kind` вместо `major,
   minor`; `terminal-events.sql.ts` — виды категорий без неизвестных, колонка `e.kind`; `violations.report.ts` —
   `DOOR_ALARM_KINDS`.
7. `notifications`: `classifyTerminalEvent` и `isPassageKind` — по виду, T050; `format-notification.ts` — по виду;
   `notification-router.ts` — `isPassageKind`; `missed-events.repository.ts` — `kind` вместо `major`/`minor`,
   сервис — `storedEventKind`.
8. `devices/passages/passage-outcomes.repository.ts` — `kind IN` виды проходов, причин и «дверь открыта».
9. `common/events/domain-events.map.ts` — `kind: EventKind` в `CommittedTerminalRow`; `device-events.ts` —
   `eventMovement(event.kind, …)`, `toCommittedRow` с видом.
10. Клиент: `JournalFilterFields.tsx` — `EVENT_KIND_CATEGORIES`.
11. `events/vendor-codes-boundary.spec.ts` — тест-сторож (решение 1).

## Не делать

- Менять названия, категории, важность видов, таблицу перевода, ответы API журнала и фотоконтроля.
- Индекс по `kind` (решение 6).
- Поток событий терминала и домофонию (`event-stream.ts`, кнопка «Центр») — это код драйвера (ADR-0046).
- Описание триггера «Вскрытие терминала» в словаре.

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `events/vendor-codes-boundary.spec.ts` › «коды производителя — только в драйвере и приёме» | ни одного `major`/`minor` в исходниках `server`, `shared`, `client` вне списка решения 1 |
| `vendor-codes-boundary.spec.ts` › «сторож видит нарушение» | образец строки с `row.major` вне списка ловится тем же правилом |
| `classify-terminal-event.spec.ts` › «вскрытие терминала — только тревоги важности alarm (T050)» | `alarm.caseTampered`, `alarm.duress` → `deviceTamper`; `alarm.caseTamperRestored`, `alarm.cardAttemptsExceeded`, `alarm.unknown` → ничего |
| `classify-terminal-event.spec.ts` (существующие) | проход, приход, уход, отказ, неизвестный, тревога двери — по виду |
| `kinds.spec.ts` › «вид из строки БД: чужой ключ и NULL — device.unknown» | `storedEventKind` |
| `isapi-event-kinds.spec.ts` › проверки образцов живого терминала, шум, тревоги двери | переехавшие из `access-catalog.spec.ts` |
| `journal.e2e.spec.ts` › «фильтр по категории — по виду: неизвестный код в своей категории» | строки `alarm.unknown`, `device.unknown` и известного вида; фильтр «Тревога» / «Терминал» |
| существующие спеки журнала, отчётов, «кто где», фотоконтроля, рассылок, датчика двери | зелёные без изменения ожиданий |

Замер: меняются запросы отчётов, журнала, фотоконтроля — `bun run test:load`, пороги существующих замеров не
ухудшаются.

## Обновить документы

- `docs/adr/0049-own-event-kinds.md` — «Статус»: потребители — шаг 251 (сделано)
- `docs/modules/shared.md` — строка `access-catalog.ts` удалить, `kinds.ts` — `storedEventKind`
- `docs/modules/reports/effective-passages.md`, `docs/modules/reports/attendance.md` — виды вместо кодов
- `docs/modules/notifications/router.md` — таблица классификации (T050)
- `docs/modules/journal-sse.md` — фильтр и `journal.committed` по виду
- `packages/server/src/modules/devices/AGENTS.md`, п. 11 — список, где коды разрешены
- BACKLOG — удалить T050

## Готово, когда

- [ ] журнал, его фильтр, отчёты, «кто где», фотоконтроль, рассылки, направление прохода и итог по датчику двери
      работают по виду; `access-catalog.ts` удалён
- [ ] тест-сторож зелёный и ловит нарушение
- [ ] «Вскрытие терминала» — только тревоги важности `alarm` (тест)
- [ ] `bun run typecheck`, полный `bun run test` и `bun run test:load` зелёные, покрытие не ниже порога;
      `bun run docs:check` — 0 битых
