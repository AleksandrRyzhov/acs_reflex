# ADR-0053: драйвер ZKTeco Push — SpeedFace V5L

- **Дата:** 2026-12-11
- **Статус:** принято (вводится)
- **Дополняет:** [ADR-0046](0046-device-catalog.md) (второй драйвер), [ADR-0049](0049-own-event-kinds.md),
  [ADR-0016](0016-event-ingestion-protocol.md); граница полного переноса ISAPI — шаг 269

## Контекст

Система говорила с терминалами только по ISAPI (iFlow / Hikvision OEM). Заказчик подключает ZKTeco
SpeedFace V5L по **классическому Push Protocol** (документация V1.3 / Push V3.1.1 в
`docs/zkteco/`). Транспорт обратный ISAPI: терминал сам ходит на сервер (`/iclock/*`), сервер отвечает
конфигом и командами на `getrequest`, события приходят `POST …/cdata?table=rtlog`.

Существующий путь ISAPI не должен менять поведение.

## Решения

1. **Драйвер `zkteco` в справочнике** (`DEVICE_DRIVERS`), модель `zkteco.speedface-v5l`, производитель
   `zkteco`, `intercom: false`. Идентичность — серийный номер `SN` из Push.
2. **Транспорт Push — отдельный модуль** `devices/zkteco/`: публичные маршруты `/iclock/cdata`,
   `/iclock/getrequest`, `/iclock/ping`, `/iclock/devicecmd`, `/iclock/registry`, `/iclock/push`.
   Без сессии UI (`@Public`); привязка — по `SN` к `devices.serial_number` устройств драйвера `zkteco`.
3. **Очередь команд** на устройство: `AccessDeviceDriver` (`ZktecoDriver`) ставит команды
   `C:{id}:…`, терминал забирает их на `GET /iclock/getrequest`, результат — `POST /iclock/devicecmd`.
   Общая `DeviceLane` по-прежнему упорядочивает работу сверки; HTTP исходящий к терминалу не нужен.
4. **Связь online:** не `deviceInfo` ISAPI, а недавняя активность Push (ping / getrequest / cdata).
   Устройство с драйвером `zkteco` считается настроенным, когда задан `serial_number` (host/пароль не
   обязательны). Тик `DeviceConnections` для `zkteco` не вызывает `IsapiClient`.
5. **События:** `rtlog` переводится таблицей `zktecoEventKind` в `EventKind` (ADR-0049); в журнал
   пишутся `major`/`minor` как код события ZKTeco и `0` (одномерный код), вид — в `kind`. Курсор
   эпохи для Push опирается на `index` записи терминала.
6. **ISAPI не трогаем:** `switch (driver)` с `assertNever` в фабрике сверки и клиентах; ветка `isapi`
   без изменений поведения. Настройки двери/сети/домофонии ISAPI для устройств `zkteco` не
   вызываются (экран — по возможностям; чего нет — выключено).
7. **Профиль модели** уточняется разведкой на живом SpeedFace V5L; расхождения с документом Push —
   в `docs/zkteco/recon/` и правках драйвера, не в общем коде.

## Последствия

- Появляется второй производитель без переписывания сверки сотрудников: та же `AccessDeviceDriver`.
- Полный паритет UI настроек iFlow (SADP, digest, TwoWayAudio) не требуется: у Push другой канал.
- Шаг 269 (граница драйвера для всего ISAPI) остаётся нужен для чистой подстановки третьего
  протокола в настройки/домофонию; этот ADR закрывает вертикаль Push: связь, синк, события.
