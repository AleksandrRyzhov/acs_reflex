# Модуль storage — сроки хранения и архив журнала

`packages/server/src/modules/storage/` · Shared: `shared/src/storage/settings.ts`, `shared/src/storage/overview.ts` ·
Решение: [ADR-0047](../adr/0047-storage-retention-and-events-archive.md) · Шаги 232–240

## Что делает

Сроки хранения трёх файловых хранилищ и срок автоархива журнала событий — одна строка `storage_settings`. Срок
меняется через API (экран «Система → Хранение» — шаг 238) и действует сразу, без перезапуска сервера. Архива
журнала пока нет (шаги 234–235): срок автоархива только хранится и проверяется.

С шага 233 модуль ещё показывает, сколько места занимает каждая часть данных (карта памяти, база, журнал по
партициям, файлы хранилищ), и что удалит новый срок — до того, как его сохранят.

| Поле | По умолчанию | Диапазон | Кто читает |
|---|---|---|---|
| `passagePhotosRetentionDays` | 90 | 7…1095 | `PassagePhotoStorage` (кадры проходов) |
| `intercomSnapshotsRetentionDays` | 90 | 7…1095 | `IntercomSnapshotStore` (снимки звонящих) |
| `reportOriginalsRetentionDays` | 365 | `0` (не хранить) или 30…3650 | `ReportOriginalStore` (оригиналы PDF) |
| `eventsArchiveAfterMonths` | 36 | `null` (выключен) или 3…120 | автоархив (шаг 235) |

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
  storage-usage.repository.ts      pg_database_size, партиции events (размер, reltuples, нижняя граница)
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

`StorageSettings` — четыре срока, `updatedAt` и `updatedBy: { id, name } | null` (`null` — строку создал сервер или
оператор удалён). Вне диапазона — 400 с `fieldErrors` по полям. Главный администратор проходит без явных прав, как
везде.

`StorageOverview` (`shared/src/storage/overview.ts`):

- `settings` — как `GET /storage/settings`;
- `disk: { totalBytes, freeBytes } | null` — карта памяти с каталогом данных (`PHOTO_STORAGE_DIR`), тот же `statfs`,
  что у мониторинга сервера (`SYSTEM_METRICS_SOURCE.disk`); `freeBytes` — доступно процессу (`bavail`, как у `df`);
  `null` — ОС не ответила;
- `database: { databaseBytes, events, archive }` — `pg_database_size(current_database())`; `events: { bytes,
  estimatedRows, oldestMonth, newestMonth }` по партициям `events` (`pg_total_relation_size` и `reltuples`, у ни разу
  не анализированной партиции `-1` → 0; месяцы `ГГГГ-ММ` по нижней границе, партиции наперёд в `newestMonth` не
  идут); `archive: null` — шаг 235;
- `files: { passagePhotos, intercomSnapshots, reportOriginals }` — `{ files, bytes, oldestDay: 'ГГГГ-ММ-ДД' | null }`
  по `measure()` хранилища.

`StoragePreview` — `files` по тем же трём хранилищам: у хранилища, чей срок **уменьшается**, — `previewSweep` с новым
сроком (`{ files, bytes, fromDay, toDay }` или `null`, если удалять нечего), у остальных — `null`; `archive: null`
(шаг 235). Срок 0 у оригиналов меньше любого — «удалится всё», включая сегодняшний день. Предпросмотр ничего не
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
- Тест, которому нужен срок, задаёт его `setStorageSettings`, а не через `test-app-config`.
