# Шаг 241. Скорость роста данных и модель прогноза

**Этап:** вне плана — прогноз заполнения карты ([ADR-0048](../../adr/0048-storage-fill-forecast.md)) ·
**Зависит от:** 233, 238 · **Тип:** сервер + shared

## Цель

`GET /storage` отдаёт, с какой скоростью растут кадры, снимки, оригиналы PDF и журнал событий, а общая чистая
функция по этим скоростям, занятому и свободному месту и срокам хранения считает, на сколько дней хватит карты.

Прочитай: ADR-0048 целиком; ADR-0047, п. 1, 20; `modules/storage/day-folders.ts`, `storage-usage.service.ts`,
`storage-usage.repository.ts`; `shared/src/storage/overview.ts`.

## 1. Shared: `shared/src/storage/forecast.ts`

- Константы: `STORAGE_GROWTH_WINDOW_DAYS = 14`, `STORAGE_GROWTH_MIN_DAYS = 7`, `STORAGE_FORECAST_MAX_DAYS = 3650`,
  `STORAGE_FORECAST_RESERVE_BYTES = 1024 ** 3` (порог `disk.low`; health берёт его же).
- Типы: `StorageGrowth = { observedDays; files: Record<StorageFileStore, { bytesPerDay; filesPerDay }>; events: {
  bytesPerDay; rowsPerDay } }`.
- `forecastStorageFill({ freeBytes, files: Record<store, bytes>, growth }, settings)` →
  - `{ status: 'insufficientData', daysToWait }` — `observedDays < 7`;
  - `{ status: 'ready', daysLeft: number | null, ceilings: Record<store, number> }` — `daysLeft` до того, как свободное
    опустится до резерва (0 — уже ниже), `null` — дольше 10 лет или никогда; `ceilings` — потолок хранилища
    `bytesPerDay × срок` (оригиналы со сроком 0 — 0).
- Модель — ADR-0048, п. 5–7: хранилище прибавит `max(0, потолок − занято)` со своей скоростью, журнал — без предела,
  кусочно-линейно по точкам выхода хранилищ на потолок.
- Именованные unit-тесты: «файлы со сроком упираются в потолок», «журнал растёт без предела», «всё в потолках и
  журнал не растёт — больше 10 лет», «мало данных — ждать N дней», «занято больше потолка — освобождение не
  засчитывается», «уже ниже резерва — 0 дней», «оригиналы со сроком 0 — потолок 0».

## 2. Сервер: скорость

- `measureDayFolders` (или рядом) за тот же обход собирает размеры дней окна — `{ day, files, bytes }` за 14 дней до
  сегодняшнего (UTC) не включительно. `measure()` хранилища отдаёт их серверу (в API — только итог).
- `StorageUsageRepository.firstEventAt(db)` — `SELECT occurred_at FROM events ORDER BY occurred_at LIMIT 1`.
- `StorageUsageService.growth(files, database, now)` — по ADR-0048, п. 1–3: возраст системы, окно по хранилищу
  `min(14, возраст, срок)`, журнал — по полному прошлому месяцу или по возрасту. Обзор: `StorageOverview.growth`.
- Тесты: скорость по папкам дней (фиктивные папки, как в `storage.controller.e2e.spec.ts`), журнал по партициям
  (`eventsUsage`-подобная чистая функция с партициями на вход), возраст системы — по файлам, по первому событию,
  по архиву.

## 3. Документы

`storage.md` — поле `growth` и расчёт; DATA_FLOW не меняется (новых записей нет).

## Проверка

`bun run test -- packages/server/src/modules/storage packages/shared/src/storage`, затем `bun run typecheck` и
`bun run test`. UI нет.
