# 250. Вид события хранится в журнале: колонка `kind`, приём пишет вид, старые строки переведены

> Этап 7, фаза 1 · [stage7-launch.md](../stage7-launch.md#фаза-1-фундамент) · ADR-0049, п. 5–7, 10

## Зачем

После шага 249 у системы есть свой словарь видов событий и перевод «код Hikvision → вид» в драйвере, но в журнал
по-прежнему пишется только код `major`/`minor`. Отчётам и рассылкам (шаг 251) пришлось бы переводить код при
каждом чтении — то есть знать драйвер устройства. После шага у каждой строки события терминала в `events` и
`events_archive` есть вид (`passage.face`, `door.forcedOpen`, …): его пишет приём, старые строки переводит
миграция, а база не даёт записать событие терминала без вида. **Для оператора ничего не меняется**: журнал,
отчёты и рассылки до шага 251 читают коды, как раньше.

## Прочитать

- `docs/adr/0049-own-event-kinds.md` — «Решение», п. 5–7, 10
- `docs/DATA_MODEL.md` — разделы `events` и `events_archive`
- [devices/AGENTS.md](../../../packages/server/src/modules/devices/AGENTS.md)
- миграции: `20261005120000_unified_events` (тело CHECK `events_kind`), `20261110181614_events_archive`,
  `20261008183900_access_by_zones` (образец явной транзакции)
- код: `devices/events/normalize-acs-event.ts`, `devices/events/device-events.ts` (`commit`, `toRows`,
  `noteStorageAlarms`), `devices/events/device-events.repository.ts` (`TerminalEventRow`),
  `devices/driver/isapi-event-kinds.ts`, `shared/src/events/kinds.ts`, `events/events-source.sql.ts`
- тесты: `normalize-acs-event.spec.ts`, `device-events.e2e.spec.ts`, `events/events-archive-structure.integration.spec.ts`,
  `events/events-source.integration.spec.ts`

## Решения

Уже принято — не пересматривать:

1. **Колонка `kind TEXT`** в `events` и `events_archive` (в Prisma — `kind String?`), последняя по порядку в обеих
   таблицах и в `EVENT_COLUMNS`. Не enum и не FK: каталог видов пополняется без миграции (ADR-0049, п. 2).
2. **CHECK `events_kind`** (то же имя в обеих таблицах — его сопоставляет `ATTACH PARTITION`): у события терминала
   `kind IS NOT NULL`, у записи аудита `kind IS NULL`; остальное тело — прежнее. Значение вида база не проверяет —
   это делает тип `EventKind` в коде.
3. **Перевод старых строк — та же миграция**, по таблице перевода, записанной в ней списком `VALUES (major, minor,
   kind)`; кода нет в списке — `alarm.unknown` при `major = 1`, иначе `device.unknown` (как `isapiEventKind`).
   Список совпадает с `ISAPI_EVENT_KINDS` — это проверяет тест; при пополнении таблицы драйвера старая миграция
   не правится (ADR-0049, п. 7).
4. **По партициям, одной транзакцией.** Миграция в явном `BEGIN … COMMIT` (Prisma сама транзакцию не открывает —
   образец `access_by_zones`): `UPDATE` по одной партиции за раз (`DO`-блок по `pg_inherits` обоих родителей),
   `WHERE type IS NULL AND kind IS NULL`. Половина переведённого журнала хуже, чем долгая миграция; строк до первых
   объектов мало (ADR-0049, «Контекст»). Это не нарушение запрета №4: запрет — про код приложения, перевод
   миграцией решён ADR-0049, п. 7, 10.
5. **Индекса по `kind` нет.** Запросы по виду появляются в шаге 251, там и решается индекс — по замеру.
6. **Приём определяет вид один раз:** `normalizeAcsEvent` отдаёт `kind` (через `isapiEventKind`), строка
   `TerminalEventRow` несёт `kind: EventKind`. Собственные решения приёма — по виду: что хранить
   (`EVENT_KINDS[kind].storedByDefault`), сигнал фотоконтролю (категории `passage`, `denied`), тревога двери
   (`DOOR_ALARM_KINDS`), «нет памяти на терминале» (`EVENTS_LOST_KINDS`, вместо `STORAGE_ALARM_*`). Направление
   (`eventMovement`) и строка `journal.committed` (`CommittedTerminalRow`) — без изменений до шага 251.
7. **Неизвестный код — предупреждение в лог один раз на код за запуск:** `Unknown ISAPI event code 0x5/0x99
   stored as device.unknown` — без тела события и без устройства в тексте сверх его id. Набор запомненных кодов —
   не больше 256 (сломанный терминал не раздует память); после предела предупреждения не пишутся.

## Сделать

1. `packages/server/prisma/schema.prisma`: `kind String?` в `Event` и `EventArchive` с комментарием (вид из
   `EVENT_KINDS`, пишет приём; `major`/`minor` — сырой код для диагностики, ADR-0049, п. 6). Комментарий к
   `major`/`minor` («вид не хранится») — исправить.
2. Миграция `cd packages/server && bunx --bun prisma migrate dev --create-only --name event_kind`, затем руками:
   `BEGIN;` → `ADD COLUMN "kind" TEXT` в обе таблицы → временная таблица перевода `ON COMMIT DROP` с `VALUES` →
   `DO`-блок: `UPDATE` каждой партиции `events` и `events_archive` → `DROP CONSTRAINT "events_kind"` и `ADD
   CONSTRAINT "events_kind"` с новым телом у обеих таблиц → `COMMIT;`. Шапка миграции — что, почему так и как
   пополнять перевод потом.
3. `events/events-source.sql.ts`: `'kind'` последним в `EVENT_COLUMNS`.
4. `devices/events/normalize-acs-event.ts`: `kind: EventKind` в `NormalizedAcsEvent`.
5. `devices/events/device-events.repository.ts`: `kind: EventKind` в `TerminalEventRow`.
6. `devices/events/device-events.ts`: `kind` в `toRows`; решения приёма по виду (решение 6); предупреждение о
   неизвестном коде (решение 7) — при приёме страницы, до записи.
7. Тестовые вставки событий терминала (`testing/report-load-fixture.ts`, спеки с `event.createMany` /
   `eventArchive.createMany` / `INSERT INTO events`) — с `kind` того же смысла, что код строки.

## Не делать

- Журнал, фильтры, отчёты, рассылки, фотоконтроль, «кто где», `eventMovement`, `CommittedTerminalRow` — на вид,
  удаление `access-catalog.ts`, тест-сторож `major`/`minor` вне драйвера и приёма — шаг 251.
- Индекс по `kind` — шаг 251, по замеру.
- Менять названия, категории, важность видов; добавлять коды в таблицу перевода.

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `normalize-acs-event.spec.ts` › «вид события — перевод кода драйвером» | `0x5/0x4b` → `passage.face`, неизвестный `0x5/0x999` → `device.unknown`, `0x1/0x999` → `alarm.unknown` |
| `device-events.e2e.spec.ts` › «приём пишет вид события в строку журнала» | проход и отказ с фейкового терминала — `kind` в `events` |
| `device-events.e2e.spec.ts` › «неизвестный код хранится как device.unknown, предупреждение — один раз» | два события с одним неизвестным кодом — две строки `device.unknown`, одно предупреждение |
| `device-events-archive.e2e.spec.ts` › «позднее событие в архиве — с видом» | строка в `events_archive` с `kind` |
| `events/event-kind.integration.spec.ts` › «событие терминала без вида база не принимает» | CHECK `events_kind` в `events` и `events_archive` |
| `event-kind.integration.spec.ts` › «у записи аудита вида нет» | аудит с `kind` — отказ CHECK |
| `event-kind.integration.spec.ts` › «перевод в миграции совпадает с таблицей драйвера» | `VALUES` миграции = `ISAPI_EVENT_KINDS`, ни лишних, ни пропущенных |
| `event-kind.integration.spec.ts` › «миграция переводит старые строки обеих таблиц» | база в состоянии до миграции (колонки нет, прежний CHECK), строки известного и неизвестного кода, аудит, в `events` и в партиции архива → перевод из файла миграции → виды как у `isapiEventKind`, у аудита `NULL` |
| `events-archive-structure.integration.spec.ts`, `events-source.integration.spec.ts` | существующие — зелёные с новой колонкой |

Замер: приём меняется на одно поле строки и поиск в таблице перевода — `bun run test:load` прогнать, пороги
существующих замеров приёма (`device-resilience.load.spec.ts`) не должны ухудшиться.

## Обновить документы

- `docs/DATA_MODEL.md` — `events`: колонка `kind`, CHECK `events_kind` (строка таблицы правил); `events_archive` —
  «та же структура» уже покрывает
- `docs/adr/0049-own-event-kinds.md` — «Статус»: хранение сделано (шаг 250)
- `docs/modules/devices/structure.md` — строка `events/`: приём пишет вид, предупреждение о неизвестном коде
- `docs/modules/shared.md` — строка `events/kinds.ts`, если в ней сказано «будет храниться»

## Готово, когда

- [ ] каждая строка события терминала в `events` и `events_archive` имеет вид; без вида база её не принимает
- [ ] старые строки переведены миграцией с тем же результатом, что даёт `isapiEventKind` (тест)
- [ ] неизвестный код хранится как `*.unknown`, в логе — одно предупреждение на код за запуск, без тела события
- [ ] поведение журнала, отчётов, рассылок не изменилось: их код не тронут, их тесты зелёные
- [ ] `bun run typecheck`, полный `bun run test` и `bun run test:load` зелёные, покрытие не ниже порога;
      `bun run docs:check` — 0 битых
