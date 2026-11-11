# Модуль storage — сроки хранения и архив журнала

`packages/server/src/modules/storage/` · Shared: `shared/src/storage/settings.ts`, `shared/src/storage/overview.ts`,
`shared/src/storage/archive.ts` ·
Решение: [ADR-0047](../adr/0047-storage-retention-and-events-archive.md) · Шаги 232–240

## Что делает

Сроки хранения трёх файловых хранилищ и срок автоархива журнала событий — одна строка `storage_settings`. Срок
меняется через API и на экране «Система → Хранение» (`/system?tab=storage`, шаг 238, клиент —
`components/system/storage/`, см. [client.md](client.md)) и действует сразу, без перезапуска сервера.

С шага 233 модуль ещё показывает, сколько места занимает каждая часть данных (карта памяти, база, журнал по
партициям, файлы хранилищ), и что удалит новый срок — до того, как его сохранят.

С шага 235 модуль переносит месяцы журнала событий в архив `events_archive` и обратно — кнопкой и автоархивом
(раздел «[Архив журнала](#архив-журнала)»). Сам перенос одного месяца — `EventsArchiveMover` модуля `events`.

| Поле | По умолчанию | Диапазон | Кто читает |
|---|---|---|---|
| `passagePhotosRetentionDays` | 90 | 7…1095 | `PassagePhotoStorage` (кадры проходов) |
| `intercomSnapshotsRetentionDays` | 90 | 7…1095 | `IntercomSnapshotStore` (снимки звонящих) |
| `reportOriginalsRetentionDays` | 365 | `0` (не хранить) или 30…3650 | `ReportOriginalStore` (оригиналы PDF) |
| `eventsArchiveAfterMonths` | 36 | `null` (выключен) или 3…120 | `EventsAutoArchive`; `EventsArchiveJobs` (запрет возврата) |

Границы — одна таблица `STORAGE_LIMITS` (shared): из неё Zod-схема `storageSettingsSchema` и проверка значений
`.env` при первом запуске. CHECK `storage_settings_<колонка>_range` в миграции повторяют те же числа руками.

## Структура

```
modules/storage/
  storage.module.ts                импортируют хранилища (DevicesModule, IntercomSnapshotsModule, ReportsModule)
  storage-settings.repository.ts   read, lock (FOR UPDATE), upsertInitial (ON CONFLICT DO NOTHING), update
  storage-settings.service.ts      onModuleInit, current(), view(), update(), onChange(), reload()
  storage.controller.ts            GET /storage, GET/PUT /storage/settings, POST /storage/settings/preview
  day-folders.ts                   обход папок дней трёх хранилищ: список, «старше границы», уборка, предпросмотр, замер
  storage-files.registry.ts        хранилища регистрируются сами (measure, previewSweep, onSwept)
  storage-usage.service.ts         overview(), database(), measure() с кэшем, preview(), removed()
  storage-usage.repository.ts      pg_database_size, партиции events и events_archive (размер, reltuples, нижняя граница)
  events-archive-jobs.ts           EventsArchiveJobs — задача переноса и возврата: start, job, wait, onFinished
  events-auto-archive.ts           EventsAutoArchive — раз в час ночью и сразу после смены срока; isFailing для health
  events-archive-state.controller.ts  GET /events-archive/state (@SessionOnly)
  storage-clock.ts                 STORAGE_CLOCK — часы задачи и автоархива (тест подставляет свои)
modules/events/events-archive-mover.ts  EventsArchiveMover — один месяц: archiveMonth, restoreMonth
common/lifecycle/coalesced-task.ts уборка «сейчас», повторные вызовы — один следующий проход
testing/storage-settings.ts        setStorageSettings(app | prisma, values), fakeStorageSettings()
```

## API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/storage/settings` | `system.view` | — | `StorageSettings` |
| `PUT /api/storage/settings` | `system.storage` | `storageSettingsSchema` (все четыре поля) | `StorageSettings` |
| `GET /api/storage` | `system.view` | — | `StorageOverview` |
| `POST /api/storage/settings/preview` | `system.storage` | `storageSettingsSchema` | `StoragePreview` (200) |
| `POST /api/storage/events-archive/archive` | `system.storage` | `{ before: 'ГГГГ-ММ' }` | `ArchiveJob` (202) |
| `POST /api/storage/events-archive/restore` | `system.storage` | `{ from: 'ГГГГ-ММ' }` | `ArchiveJob` (202) |
| `GET /api/storage/events-archive/job` | `system.view` | — | `ArchiveJob` или `null` |
| `GET /api/events-archive/state` | `@SessionOnly` | — | `{ boundary: 'ГГГГ-ММ-01' \| null }` |

`StorageSettings` — четыре срока, `updatedAt` и `updatedBy: { id, name } | null` (`null` — строку создал сервер или
оператор удалён). Вне диапазона — 400 с `fieldErrors` по полям. Главный администратор проходит без явных прав, как
везде.

`StorageOverview` (`shared/src/storage/overview.ts`):

- `settings` — как `GET /storage/settings`;
- `disk: { totalBytes, freeBytes } | null` — карта памяти с каталогом данных (`PHOTO_STORAGE_DIR`), тот же `statfs`,
  что у мониторинга сервера (`SYSTEM_METRICS_SOURCE.disk`); `freeBytes` — доступно процессу (`bavail`, как у `df`);
  `null` — ОС не ответила;
- `database: { databaseBytes, events, archive, boundary }` — `pg_database_size(current_database())`; `events: { bytes,
  estimatedRows, oldestMonth, newestMonth }` по партициям `events` (`pg_total_relation_size` и `reltuples`, у ни разу
  не анализированной партиции `-1` → 0; месяцы `ГГГГ-ММ` по нижней границе, партиции наперёд в `newestMonth` не
  идут); `months: [{ month, estimatedRows }]` (шаг 238) — те же месяцы по возрастанию с оценкой строк каждого,
  без партиций наперёд: по ним экран считает итог окна переноса и возврата; `archive` — та же форма по партициям `events_archive`, `null` — архив пуст; `boundary` — граница архива
  `ГГГГ-ММ-01` из `EventsArchiveState`, `null` — архив пуст;
- *с шага 244 `files` и `growth` — в `GET /storage/files` (`StorageFilesOverview`), см. ниже; `GET /storage` обходит
  только каталог Postgres и `statfs` и отвечает за миллисекунды;*
- `files: { passagePhotos, intercomSnapshots, reportOriginals }` — `{ files, bytes, oldestDay: 'ГГГГ-ММ-ДД' | null }`
  по `measure()` хранилища;
- `job` — последняя задача переноса или возврата (`ArchiveJob`), `null` — с запуска сервера задач не было.
- `growth` (шаг 241, [ADR-0048](../adr/0048-storage-fill-forecast.md)) — скорость роста: `observedDays` (сколько дней
  система наблюдается, не больше 14), `files` — по хранилищу `{ bytesPerDay, filesPerDay }` за полные дни окна до
  сегодняшнего (UTC), делённые на `min(14, возраст, срок)`; `events` — `{ bytesPerDay, rowsPerDay }` по полному
  прошлому месяцу (система моложе — всё, что есть, на возраст). Считается чистой функцией `storageGrowth`
  (`storage-growth.ts`) из того же обхода папок дней (`measureDayFolders` отдаёт размеры по дням) и каталога
  партиций; возраст — от старейшего дня файлов и первого события (`firstEventAt`, одна строка по PK), непустой
  архив — старше окна. Прогноз по скорости — `forecastStorageFill` (`shared/src/storage/forecast.ts`): файлы со
  сроком растут до потолка «рост × срок», журнал — без предела, «заполнится» — свободного меньше 1 ГиБ.

`StoragePreview` — `files` по тем же трём хранилищам: у хранилища, чей срок **уменьшается**, — `previewSweep` с новым
сроком (`{ files, bytes, fromDay, toDay }` или `null`, если удалять нечего), у остальных — `null`. `archive: { months, estimatedRows } | null` (шаг 235) — что
унёс бы автоархив с новым сроком: месяцы оперативного журнала целиком старше «начало текущего месяца − N»,
`reltuples` суммой; `null` — срок не меняется, автоархив выключается или переносить нечего. Срок 0 у оригиналов меньше любого — «удалится всё», включая сегодняшний день. Предпросмотр ничего не
меняет, а сервер подтверждения не требует: `PUT` и есть решение (ADR-0047, п. 4).

## Правила

- **Срок читается при операции, а не в конструкторе.** `StorageSettingsService.current()` синхронный и отдаёт
  строку из памяти; хранилища зовут его при записи, отдаче, уборке и расчёте `expiresAt` оригинала. Константы и поля
  со сроком в хранилищах — ошибка ревью.
- **Уборка.** Каждое хранилище заводит свой таймер раз в час (`sweepIntervalMs`) всегда, даже при сроке 0 у
  оригиналов. `sweepSoon()` запускает проход сейчас в `BackgroundWork` хранилища; вызовы во время прохода
  склеиваются в один следующий (`CoalescedTask`). Срок 0 у оригиналов — новые не пишутся, а очередная уборка
  удаляет все существующие, включая сегодняшние.
- **Смена срока.** `update()` — `withDomainEvents`: строка под `FOR UPDATE`, `repository.update` и
  `AuditWriter.write('storage.settingsChanged')` с изменёнными полями в `{changes}` («кадры проходов: 90 дней → 30
  дней»). Ничего не изменилось — ни записи, ни аудита, ни `updated_at`. После коммита сервис обновляет память и
  зовёт слушателей `onChange(prev, next)`. Хранилище подписывается в своём `onModuleInit` и зовёт `sweepSoon()`, если
  изменилось его поле. Сама уборка в журнал не пишется (ADR-0047, п. 6).
- **Итог предпросмотра в аудите** (шаг 233). Перед транзакцией `update()` считает тот же предпросмотр, что
  `POST /storage/settings/preview` (обход папок — вне транзакции). `params` событий в базе не хранятся — только
  `summary`, поэтому итог идёт текстом: шаблон «Изменены сроки хранения данных: {changes}{removed}», `{removed}` —
  `UI_MESSAGES.system.storageRemovedSummary` («. По новому сроку удаляются: кадры проходов — 12 340 файлов
  (380 МБ)») или пусто.
- **Одна функция дней для уборки и предпросмотра.** Раскладка трёх хранилищ одна (`ГГГГ/ММ/ДД/`, день — UTC), её
  обход — `day-folders.ts`: `removeDaysPastCutoff` и `previewDaysPastCutoff` берут дни из одной `daysPastCutoff`
  (`isDayPastCutoff`: день целиком раньше границы). Границу срока у каждого хранилища считает одна функция
  `sweepCutoff`/`retentionCutoff` — и для `sweep`, и для `previewSweep` (у оригиналов срок 0 — «сейчас + сутки»).
  Свой обход папок в хранилище — ошибка ревью: предпросмотр разойдётся с удалением. Папки — только из цифр: чужие
  файлы и каталоги в корне не считаются и не удаляются.
- **Кэш замера** — в `StorageUsageService`, по хранилищу, 10 минут (`STORAGE_USAGE_CACHE_MS`). Обход сотен тысяч
  кадров на SD дорог: одновременные запросы ждут один обход (в кэше — промис), сбой обхода не кэшируется. Каждый
  проход уборки хранилища (`sweep`, удалил он что-то или нет) зовёт `onSwept`, и кэш этого хранилища сбрасывается.
- **Регистрация хранилищ.** Хранилища живут в DevicesModule, IntercomSnapshotsModule и ReportsModule, которые
  импортируют StorageModule; обратный импорт — цикл. Поэтому каждое в своём `onModuleInit` регистрируется в
  `StorageFilesRegistry`. Журнал и база — только каталог Postgres: ни одной строки `events` не читается.
- **Первый запуск** (`onModuleInit`). Строки нет — `upsertInitial` значениями: переменная `.env` прежних версий
  (`PASSAGE_PHOTOS_RETENTION_DAYS`, `INTERCOM_SNAPSHOT_RETENTION_DAYS`, `REPORT_ORIGINALS_RETENTION_DAYS`) задана и в
  диапазоне — её значение, иначе по умолчанию (вне диапазона — строка лога). Затем строка перечитывается: вторая
  копия сервера могла вставить её первой. Строка есть, а переменная задана и расходится — одна строка лога на
  переменную «… no longer applies … (now N days)». Миграция строку не вставляет: прочитать `.env` она не может, а
  молча заменить заданные 180 дней на 90 значило бы удалить кадры за три месяца.
- **Порядок модулей.** Хранилища импортируют `StorageModule`, не наоборот: Nest инициализирует его первым, и
  `current()` готов к их `onModuleInit`. До `onModuleInit` сервиса `current()` бросает ошибку разработчика.

## Архив журнала

Шаг 235, [ADR-0047](../adr/0047-storage-retention-and-events-archive.md), п. 8–15, 19.

- **Месяц** в API — `ГГГГ-ММ` (`archiveMonthSchema`), по UTC, как партиции. Архив «до X» уносит месяцы раньше X (X
  не включая), возврат «с X» — месяцы с X включительно.
- **Перенос месяца** — `EventsArchiveMover.archiveMonth(month, actor)` / `restoreMonth`. Партиция ищется в каталоге
  исходной таблицы. До транзакции и **мимо** очереди DDL — `ensureBoundsConstraint` (CHECK границ, `VALIDATE` читает
  месяц, но журнал не держит) и оценка строк `reltuples`. Затем через `EventsPartitionService.serialized` —
  `withDomainEvents`: `SET LOCAL lock_timeout`, `DETACH PARTITION` от одной таблицы, `ATTACH PARTITION … FOR VALUES`
  к другой, `AuditWriter.write('journal.monthArchived' | 'journal.monthRestored', { month: 'март 2023',
  estimatedRows })`. После коммита — `EventsArchiveState.refresh()`. Строки не переписываются: `xmin` тот же.
- **Блокировка.** `lock_timeout` 3 с; отказ (`55P03`, `isLockTimeout`) — повтор через 10 с, всего 5 попыток, затем
  `storage.archiveLockTimeout` (503). Числа — `EVENTS_ARCHIVE_MOVE_OPTIONS` (тест ставит 200/100 мс). Остальные
  ошибки — сразу наружу; сбой любого шага откатывает и перенос, и аудит.
- **Задача** `EventsArchiveJobs.start({ kind: 'archive', before } | { kind: 'restore', from }, actor)`:
  - уже идёт (или идут проверки предыдущего `start`) — `storage.archiveBusy` (409);
  - архив: `before` позже прошлого месяца — `storage.archiveTooRecent` (422, `fieldErrors.before`, `params.minMonth`
    — прошлый месяц, `latestName` — самый поздний месяц, который можно перенести); месяцы — партиции `events`
    раньше `before`, от самого старого;
  - возврат: при включённом автоархиве `from` раньше `начало текущего месяца − N` — `storage.restoreBelowAutoArchive`
    (409, `params.autoBoundary`); месяцы — партиции `events_archive` с `from`, от самого нового;
  - пусто — `storage.archiveNothingToMove` (422);
  - месяцы по одному в `BackgroundWork`; после каждого — транзитный `storage.archiveProgress` с `progress: { done,
    total, month }`. Сбой месяца — `status: 'failed'`, `error: { code, message }`, перенесённые остаются; сбой без
    кода — `common.internal`. `onModuleDestroy` доделывает текущий месяц, следующих не начинает.
  - `ArchiveJob` в памяти, последняя — до следующей; `actor: null` — автоархив.
- **Автоархив** `EventsAutoArchive`: таймер раз в час (`EVENTS_AUTO_ARCHIVE_INTERVAL_MS`); при сроке не `null` и
  часах сервера 02:00–05:00 — задача `archive` с `before = начало текущего месяца (UTC) − N`, `actor: null`.
  `archiveBusy` и `archiveNothingToMove` — тик пропускается. Смена срока (`onChange`) — проверка сразу, без
  ночного окна. Неудачная задача автоархива — `isFailing` → `events.archiveFailing` в health, до первой удачной
  задачи автоархива; строку лога пишет задача.
- **Часы** задачи и автоархива — `STORAGE_CLOCK`; месяц — по UTC, ночное окно — по поясу процесса.

## Прогноз заполнения

[ADR-0048](../adr/0048-storage-fill-forecast.md), шаги 241–243. `StorageForecastMonitor` (`storage-forecast-monitor.ts`) считает
`forecastStorageFill` по обзору и `filesOverview` (`StorageUsageService.overview` — обход папок из кэша) и **сохранённым** срокам: через
минуту после запуска, раз в час (`STORAGE_FORECAST_TIMING`) и после смены сроков (`onChange`); итог — в памяти,
`daysLeft()` синхронно (`null` — мало данных, ОС не сообщила место или дольше 10 лет). Сбой расчёта — строка лога,
прошлый итог остаётся. Health: меньше `STORAGE_FORECAST_WARN_DAYS` (30) — `disk.fillingSoon`, меньше
`STORAGE_FORECAST_URGENT_DAYS` (7) — `disk.fillingFast`; при `disk.low`/`disk.critical` прогнозных кодов нет. Рассылка
«проблемы сервера» их **не** рассылает (решение заказчика, ADR-0048, п. 14: `HEALTH_PROBLEMS_NOT_MAILED`) —
прогноз видит администратор на главной и на вкладке «Хранение». Порог «заполнилась» — `STORAGE_FORECAST_RESERVE_BYTES`
(1 ГиБ) = `DISK_LOW_BYTES`.

## Тесты

- `storage-settings.integration.spec.ts` — CHECK каждого диапазона снизу и сверху, `id = 2`, `SET NULL` автора.
- `storage-settings.service.spec.ts` — первый запуск без `.env`, с `.env`, вне диапазона, второй запуск.
- `storage.controller.e2e.spec.ts` — права, аудит, повтор без аудита, `fieldErrors`, суперадмин; «новый срок кадров
  действует без перезапуска».
- `report-documents.e2e.spec.ts` — «срок 0 у оригиналов включается на лету».
- `day-folders.spec.ts` — дни старше границы по UTC, пустой каталог, чужие файлы, предпросмотр = уборка.
- `storage-usage.service.spec.ts` — именованный «предпросмотр совпадает с уборкой» (три настоящих хранилища), кэш
  замера, предпросмотр только при уменьшении, `eventsUsage`.
- `storage.controller.e2e.spec.ts` (шаг 233) — `GET /storage` против разложенных файлов, права, кэш (шпион на
  `measure`), предпросмотр, `{removed}` в аудите.
- `events-archive.e2e.spec.ts` (шаг 235) — пять месяцев данных: именованные «перенос не переписывает строки»,
  «возврат возвращает те же строки», «архив — самые старые месяцы подряд», «перенос не ждёт длинный запрос дольше
  lock_timeout»; аудит в одной транзакции (сбой `ATTACH`), ошибки задачи, кадры хода, сбой второго месяца,
  автоархив (ночь/день/`null`/смена срока/`isFailing`), права, обзор и предпросмотр.
- Тест, которому нужен срок, задаёт его `setStorageSettings`, а не через `test-app-config`. После смены срока
  автоархива — `EventsAutoArchive.settled()`, затем `EventsArchiveJobs.wait()`.
