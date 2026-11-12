# Модуль devices — связь и фоновые циклы

Часть документа модуля, оглавление — [devices.md](../devices.md).

## Жизненный цикл устройства

```mermaid
stateDiagram-v2
  [*] --> unconfigured: создано без host
  unconfigured --> connecting: PUT /connection
  connecting --> online: deviceInfo + capabilities
  connecting --> offline: сеть (backoff с джиттером ≤ 60 с)
  connecting --> authFailed: 401 на свежем nonce (стоп, без авто-повторов)
  connecting --> identityMismatch: другой серийный номер (карантин, adoption_state = replaced)
  connecting --> unsupported: нет обязательных возможностей
  offline --> connecting
  authFailed --> connecting: новый пароль / «повторить»
  online --> offline
  online --> disabled: PUT /enabled false
  disabled --> connecting
```

`adoption_state`: `new` → (`POST /adoption`) → `adopted`; `replaced` — подменённый терминал, до
`POST /confirm-replacement`. Синхронизация, приём событий, кадры и настройки работают только для `adopted`.

## Фоновые циклы (DeviceSupervisor, тик 1 с)

| Что | Когда |
|---|---|
| Подключение / переподключение | backoff ≤ 60 с; при подключении — `deviceInfo`, capabilities (если сменилась прошивка или `read_version`), часы, догон событий, поток, полный раунд |
| Проверка связи online-устройства | раз в `livenessIntervalMs`, если поток или обмен молчали |
| Часы терминала | при подключении и раз в час; расхождение > 3 с → `PUT /ISAPI/System/time` (если `ClockTrust`) |
| Приём событий | по сигналу потока и страховочным опросом |
| Синхронизация | `audit.committed` (debounce 500 мс / ≤ 2 с), подключение, страховка раз в 5 мин, ночная глубокая сверка (разнесена по 3 ч) |
| Настройки терминала | при подключении, изменении и раз в час: чтение → сравнение → запись объекта целиком. У модели с домофонией туда же SIP/1 и `callPriority`: `FIXED_TERMINAL_SETTINGS_VERSION` в цели прохода, смена версии перезаливает уже принятые |
| Справочник номеров | `intercom.number*`, `device.placement*`, принятие (debounce 500 мс), подключение и раз в сутки. Хеш сошёлся — терминал не читаем. Глубокая сверка читает книгу и удаляет чужие записи; строку хеша без изменения не переписывает. Людей не трогает |
| Очистка кадров проходов (`PassagePhotoStorage`) | целыми днями старше срока; срок — `storage_settings`, читается при каждой операции; уборка раз в час и сразу после смены срока |

Остановка: `DeviceSupervisor.onModuleDestroy` ждёт задачи всех очередей до 8 с.
