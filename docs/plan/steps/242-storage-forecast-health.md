# Шаг 242. Предупреждение «место скоро кончится» на главной и в рассылке

**Этап:** вне плана — прогноз заполнения карты ([ADR-0048](../../adr/0048-storage-fill-forecast.md)) ·
**Зависит от:** 241 · **Тип:** сервер + shared (+ одна правка клиента)

## Цель

Если по прогнозу при сохранённых сроках место кончится меньше чем через 30 дней, на главной в «Состоянии системы» —
замечание, а получатели рассылки о проблемах сервера получают сообщение. Меньше 7 дней — красным.

Прочитай: ADR-0048, п. 7, 10, 11; `modules/health/health.service.ts`; `notifications/router/system-notifications.ts`
(проблемы health); `shared/src/schemas/health.ts`; `messages/notifications.ts` (тексты проблем);
`client/src/components/home/SystemStatusCard.tsx`.

## 1. Прогноз в памяти

- `StorageForecastMonitor` (`modules/storage/`): считает `forecastStorageFill` по `StorageUsageService` (обзор
  файлов из кэша, свободное место — `SYSTEM_METRICS_SOURCE.disk`) и **сохранённым** срокам: через минуту после запуска,
  раз в час (`STORAGE_FORECAST_INTERVAL_MS`) и после смены сроков (`onChange`). Последний итог — в памяти, `daysLeft()`
  синхронно (`null` — нет прогноза или дольше 10 лет). Сбой расчёта — строка лога, прошлый итог остаётся. Таймер в
  тестах выключен по образцу `EventsAutoArchive` (`settled()` / ручной `refresh()`).
- Порог резерва — `STORAGE_FORECAST_RESERVE_BYTES` из shared; `DISK_LOW_BYTES` health — он же.

## 2. Health

- Коды `disk.fillingSoon` (< 30 дней) и `disk.fillingFast` (< 7) в `HEALTH_PROBLEMS`; не ставятся при `disk.low` и
  `disk.critical`. `HealthResponse.disk.daysLeft: number | null`.
- `HEALTH_URGENT_PROBLEMS` в `schemas/health.ts`: `database.unavailable`, `disk.critical`, `disk.low`,
  `disk.fillingFast` — на главной такие строки красные (`SystemStatusCard`: `c="red"` у пункта списка).
- Тексты: `UI_MESSAGES.home.problems` («По прогнозу место на карте памяти кончится меньше чем через месяц —
  уменьшите сроки хранения или замените карту», «… меньше чем через неделю …»), `notifications.ts` — для рассылки.
- Тесты: `health.service.spec.ts` — именованные «прогноз меньше 30 дней — disk.fillingSoon», «меньше 7 — только
  disk.fillingFast», «уже disk.low — прогнозных кодов нет»; монитор — пересчёт после смены сроков, сбой расчёта
  оставляет прошлый итог; `system-triggers.spec.ts` — рассылка нового кода.

## 3. Документы

`docs/modules/health.md` (если есть, иначе раздел в `storage.md`) — коды и порог; ADR-0048 уточнить, если по ходу
решено иначе.

## Проверка

`bun run test -- packages/server/src/modules/health packages/server/src/modules/storage
packages/server/src/modules/notifications`, затем `typecheck`, `bun run test`. Главная — `bun run ui:check -- --route /`
(строка красная при подменённом ответе health — разовым скриптом).
