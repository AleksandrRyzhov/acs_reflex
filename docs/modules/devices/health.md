# Модуль devices — health

Часть документа модуля, оглавление — [devices.md](../devices.md).

## Health

`GET /api/health` (модуль `health`, без сессии и лицензии; тип — `HealthResponse` в `shared`):
`status` — `ok`, `degraded` (200, есть `problems`) или `down` (503: база не ответила на `SELECT 1` за 2 с или на
диске данных меньше 256 МиБ); `problems` — коды для мониторинга (`HEALTH_PROBLEMS`: место < 1 ГиБ, чужой ключ
пин-кодов или паролей устройств, нет генератора превью, часы, партиции журнала меньше чем на месяц вперёд, ограниченный
режим или grace-период лицензии, Telegram-бот без связи 15 минут или с чужим ключом токена —
[notifications](../notifications/telegram.md#состояние-бота); неудачная задача автоархива журнала `events.archiveFailing` — до
первой удачной, [storage](../storage.md#архив-журнала); прогноз заполнения карты `disk.fillingSoon` (< 30 дней) и
`disk.fillingFast` (< 7, на главной красным — `HEALTH_URGENT_PROBLEMS`), при `disk.low` не ставятся — [storage](../storage.md#прогноз-заполнения),
`disk.daysLeft`); версия, `uptimeSeconds`, время ответа базы, свободное место, признаки часов
(`trusted`, `suspect`) и агрегаты устройств — без имён, адресов и id; без базы `devices: null`. Время сервера
health не отдаёт (ADR-0014). Ответ не кэшируется (`Cache-Control: no-store`).
