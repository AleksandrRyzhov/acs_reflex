# Устройства — правила

Дополняет корневой [AGENTS.md](../../../../../AGENTS.md). Действует для всего кода, который говорит с терминалом:
`modules/devices/`, `modules/intercom/`, CLI разведки. **Ловушки терминала** —
[docs/modules/devices/terminal-traps.md](../../../../../docs/modules/devices/terminal-traps.md); устройство модуля и
API — по оглавлению [docs/modules/devices.md](../../../../../docs/modules/devices.md); профиль терминала iFlow F-KD-3323PMC —
[ADR-0011](../../../../../docs/adr/0011-device-profile-iflow-f-kd-3323pmc.md); образцы ответов —
[docs/iflow/recon/](../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/README.md).

1. Тела запросов и ответов ISAPI / Push, заголовок `Authorization`, пароль устройства и пин не логируются и не попадают
   в ошибки. Ответ `UserInfo/Search` содержит пины **открытым текстом** — это тоже тело; то же для тел `/iclock/*`.
2. К устройству — только через драйвер и очередь устройства (`DeviceLane`); никакого `fetch` к терминалу из сервисов.
   ZKTeco Push (ADR-0053): исходящего HTTP нет — команды через `ZktecoPushHub` на `getrequest`.
3. Сервис сотрудников, групп и расписаний устройство не вызывает: изменение в БД → `audit.committed` → сверка.
4. Любая работа с устройством — вне транзакции БД.
5. Лимиты и форматы устройства — из `device_capabilities`, не константами.
6. Журнал `events` неизменяем: только `INSERT` (события терминала — с `type IS NULL`, ADR-0023).
7. События ISAPI — через курсор `AcsEvent` (поток — только сигнал). События ZKTeco — `POST /iclock/cdata?table=rtlog`
   → `ZktecoEvents` (перевод `zkteco-event-kinds.ts`).
8. Триггеры и функции БД не используются: логика — в коде сервиса.
9. Фоновая работа с устройствами в тестах выключена; тест, которому нужно устройство, поднимает своё фейковое
   (`startFakeIsapiDevice`) на порту 0 и останавливает его в `afterAll`.
10. Спорное поведение терминала не угадывается: проверяется скриптом разведки, образец кладётся в `docs/iflow/recon/`.
11. Коды событий производителя (`major`/`minor` ISAPI; у ZKTeco — `event` как `major`, `minor=0`) — только в драйвере
    и приёме: наружу уходит свой вид события (`EventKind`), перевод — `driver/isapi-event-kinds.ts` /
    `driver/zkteco-event-kinds.ts` ([ADR-0049](../../../../../docs/adr/0049-own-event-kinds.md),
    [ADR-0053](../../../../../docs/adr/0053-zkteco-push-speedface-v5l.md)). Новый код — строка таблицы перевода, не
    ветка в отчёте. Где коды разрешены (`devices/driver/`, `devices/cli/`, `devices/events/`, `devices/zkteco/`,
    `testing/`, …) — тест-сторож `events/vendor-codes-boundary.spec.ts`.
12. **Датчик двери: НЗ → `alwaysOpen`, НО → `alwaysClose` — наоборот, чем у кнопки и замка. НЕ «ИСПРАВЛЯТЬ».**
    Проверено заказчиком на живом терминале (шаг 139, разведка В21): иначе замкнутый геркон — «взлом», замок
    закрывается при открытии двери, проход «по датчику» не засчитывается. `devices/settings/door-contacts.ts`.

Живой терминал — только скриптом разведки (`devices/cli/isapi-recon.ts read|behavior` — только чтение; остальные
команды меняют терминал). Адрес и пароль — в локальном `.env` (`DEVICE_RECON_*`).
