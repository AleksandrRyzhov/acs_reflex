# Модуль storage — сроки хранения и архив журнала

`packages/server/src/modules/storage/` · Shared: `shared/src/storage/settings.ts` ·
Решение: [ADR-0047](../adr/0047-storage-retention-and-events-archive.md) · Шаги 232–240

## Что делает

Сроки хранения трёх файловых хранилищ и срок автоархива журнала событий — одна строка `storage_settings`. Срок
меняется через API (экран «Система → Хранение» — шаг 238) и действует сразу, без перезапуска сервера. Архива
журнала пока нет (шаги 234–235): срок автоархива только хранится и проверяется.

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
  storage.controller.ts            GET/PUT /storage/settings
common/lifecycle/coalesced-task.ts уборка «сейчас», повторные вызовы — один следующий проход
testing/storage-settings.ts        setStorageSettings(app | prisma, values), fakeStorageSettings()
```

## API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/storage/settings` | `system.view` | — | `StorageSettings` |
| `PUT /api/storage/settings` | `system.storage` | `storageSettingsSchema` (все четыре поля) | `StorageSettings` |

`StorageSettings` — четыре срока, `updatedAt` и `updatedBy: { id, name } | null` (`null` — строку создал сервер или
оператор удалён). Вне диапазона — 400 с `fieldErrors` по полям. Главный администратор проходит без явных прав, как
везде.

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
- Тест, которому нужен срок, задаёт его `setStorageSettings`, а не через `test-app-config`.
