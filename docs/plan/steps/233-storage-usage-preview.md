# Шаг 233. Хранение: занятое место и предпросмотр удаления

**Этап:** вне плана — хранение и архив ([ADR-0047](../../adr/0047-storage-retention-and-events-archive.md)) ·
**Зависит от:** 232 · **Тип:** серверный

## Цель

API показывает, сколько места на карте занимает каждая часть данных и что именно удалит новый срок, — до того, как
администратор нажмёт «Сохранить». Архивных цифр пока нет (таблица появится в шаге 234): поля журнала отдают
оперативную часть, архивная — `null`.

Прочитай: ADR-0047, п. 4, 20; шаг 232 (модуль `storage`); `health` (как сейчас считается свободное место — то же
`statfs`, не дублировать); раскладку файлов трёх хранилищ (каталоги дней).

## 1. Замер хранилища

Каждое из трёх хранилищ получает два метода (общий код — `modules/storage/day-folders.ts`; хранилища раскладывают
файлы по дням одинаково — проверь и вынеси обход в одно место):

- `measure(): Promise<{ files, bytes, oldestDay: 'ГГГГ-ММ-ДД' | null }>` — обход каталогов дней (`readdir` +
  `stat`), только чтение;
- `previewSweep(retentionDays, now): Promise<{ files, bytes, fromDay, toDay } | null>` — что удалила бы уборка с
  этим сроком (те же правила «целыми днями», что и `sweep`; `null` — ничего). Логика «какие дни старше срока» — одна
  функция и для `sweep`, и для `previewSweep`: иначе предпросмотр разойдётся с удалением.

Кэш `measure` — в `StorageUsageService`, 10 минут, сбрасывается после каждого `sweep` хранилища (`onSwept`).
Одновременные запросы ждут один обход, а не запускают свои.

## 2. Журнал и база

`StorageUsageService.database()`:

- `databaseBytes` — `pg_database_size(current_database())`;
- `events: { bytes, estimatedRows, oldestMonth, newestMonth }` — по партициям `events` (родитель по `relname` +
  `current_schema()`, как в `EventsPartitionService.listPartitions`, а не `regclass` — ловушка ADR-0008):
  `pg_total_relation_size` и `reltuples` (у ни разу не анализированной партиции `-1` → считать 0);
- `archive: null` (шаг 235 заполнит).

## 3. API

| Маршрут | Право | Ответ |
|---|---|---|
| `GET /storage` | `system.view` | `StorageOverview` |
| `POST /storage/settings/preview` | `system.storage` | `StoragePreview` |

- `StorageOverview` (`shared/src/storage/overview.ts`): `settings` (из шага 232), `disk: { totalBytes, freeBytes }`,
  `database` (п. 2), `files: { passagePhotos, intercomSnapshots, reportOriginals }` — по `measure()`.
- `POST /storage/settings/preview`: тело — `storageSettingsSchema`. Ответ — по хранилищу, у которого срок
  **уменьшается**, `previewSweep` с новым сроком (у остальных — `null`); `archive: null` (шаг 235). Срок 0 у
  оригиналов — «удалится всё».
- В `update` шага 232: перед транзакцией — тот же предпросмотр. Его итог пишется в `params.removed` аудита
  `storage.settingsChanged` (`[{ store, files, bytes }]`) — в журнале видно, сколько удалило решение.

## 4. Документы

[storage.md](../../modules/storage.md) — API, кэш замера, правило «одна функция дней для уборки и предпросмотра».

## Тесты

- `day-folders.spec.ts`: какие дни старше срока (граница дня по UTC, как у хранилищ); пустой каталог; чужие файлы
  в корне не считаются.
- Именованный тест «предпросмотр совпадает с уборкой»: три хранилища, файлы за 10 дней → `previewSweep(5)` →
  `sweep` со сроком 5 удаляет ровно `files` файлов.
- `storage.controller.e2e.spec.ts`: `GET /storage` — цифры совпадают с разложенными файлами; права (`system.view`
  — 200, без — 403); preview — 403 без `system.storage`; увеличение срока — `null` у хранилища.
- Кэш: второй `GET` в течение 10 минут не обходит каталог (шпион на `measure`); после `sweep` — обходит.
- Аудит `storage.settingsChanged` с `params.removed`.
- Покрытие не ниже порога.
