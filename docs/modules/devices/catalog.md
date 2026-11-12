# Модуль devices — справочник устройств

Часть документа модуля, оглавление — [devices.md](../devices.md).

## Справочник устройств

[ADR-0046](../../adr/0046-device-catalog.md). Какие модели можно добавить и каким кодом с ними говорить —
`shared/src/devices/catalog.ts` (`DEVICE_CATALOG`), в коде, пополняется выпуском. Оператор справочник только видит.

**Запись** (`DeviceCatalogModel`): `key` (хранится в `devices.catalog_model`), `vendor` (имя — `UI_MESSAGES.devices.vendors`),
`name` (как на коробке), `reportedModels` (что устройство сообщает в `deviceInfo.model`), `driver` (`isapi`), `kind`
(`faceTerminal` | `controller`), `intercom`, `testedFirmware` (подпись, не запрет), `profile` (ADR профиля), `addable`.
Лимитов и форматов в записи нет — они в `device_capabilities`. Подпись «iFlow F-KD-3323PMC» —
`UI_MESSAGES.devices.catalogModelLabel(entry)`. Сейчас запись одна — `iflow.f-kd-3323pmc`.

**Записи не удаляются.** Снятая с поддержки модель — `addable: false`: новые не добавить (ни созданием, ни копией),
уже добавленные работают.

**Где действует:**

- **Создание** — `catalogModel` обязателен и только из `addable`, иначе 400 с `fieldErrors.catalogModel` = текст
  `device.modelNotSupported`. `PUT /:id` модель не меняет. В журнале `device.created` — `catalogModel` в `params`.
- **Копия** берёт модель источника; источник снятой модели — `device.modelNotSupported`.
- **Проверка связи** (`probe`): после `deviceInfo`, до сохранения идентичности — `checkReportedModel`
  (`connection/device-model-check.ts`): `deviceInfo.model` ищется в `reportedModels` записей драйвера устройства
  (точно, после `trim`). Совпала с моделью устройства — дальше; с другой записью — `device.modelMismatch {expected,
  actual}` (409); нет в справочнике или пусто — `device.modelNotSupported {model}` (422). Идентичность и сертификат
  при отказе не сохраняются, пароль остаётся — как при других отказах.
- **Принятие** (и после `replaced`) — та же сверка по сохранённой `devices.model` до любого обращения к терминалу.
- **Подключение** (`DeviceConnections`, `acceptIdentity`): непринятое устройство сверяется так же, как при проверке
  связи, — чужая модель даёт состояние `unsupported` с `device.modelMismatch` / `device.modelNotSupported`, связь не
  держится (повтор — раз в `backoffMaxMs`), идентичность не пишется, к терминалу — только `deviceInfo`. Принятое
  модель **не** сверяет: расхождение видно в `DeviceItem.modelCheck` (`ok` | `mismatch` | `notSupported`; `null` —
  модель ещё не прочитана), предупреждение на странице — только у принятого.
- **Ключа нет в справочнике** (система откатилась на старый выпуск) — `connectionGap` = `modelUnknown`, проверяется
  первым: связь не держится, состояние `unconfigured` с `device.modelUnknown`; проверка связи и принятие — тот же отказ.

**Клиент**: выбор модели — `components/devices/DeviceModelSelect.tsx` (только `addable`, группы по
производителю, единственная запись выбрана заранее) — первым полем ручного ввода в мастере добавления.
Копия показывает модель образца текстом. Список — колонка «Модель», страница устройства — строка «Производитель и
модель» над `model` из `deviceInfo`; ключа нет в справочнике — «Неизвестная модель» серым. `modelCheck` не `ok` —
оранжевый `Alert` `UI_MESSAGES.devices.catalog.modelCheckNote` (у неизвестного ключа его нет: причину даёт статус
`device.modelUnknown`, панель принятия при нём скрыта, как у ненастроенного). Раздел домофонии — только при
`intercom: true` модели. Отказы проверки связи — текстом сервера в панели проверки, без идентичности.

**Точка выбора драйвера** — `driverOf(device)` (`catalog/device-driver.ts`) и `switch` с `assertNever` в
`syncDriverFactory` (`sync/sync-executor.ts`) и `DeviceClients.build`. Второй драйвер ломает сборку ровно здесь.
Остальной код ISAPI вызывается только для устройств драйвера `isapi` (ADR-0046, итоги, «Потом»).

**Как добавить модель того же драйвера** (ADR-0046, п. 11):

1. Разведка живого устройства — `devices/cli/isapi-recon.ts read|behavior`, образцы — в `docs/iflow/recon/<модель>/`.
2. Профиль модели — свой ADR (как [ADR-0011](../../adr/0011-device-profile-iflow-f-kd-3323pmc.md)): что проверено, что нет.
3. Доработка кода интеграции, если профиль требует; тесты на фейке (`startFakeIsapiDevice({ identity: { model } })`).
4. Запись в `DEVICE_CATALOG`: новый `key`, `reportedModels` не пересекаются с записями того же драйвера
   (`catalog.spec.ts`), производитель — в `DEVICE_VENDORS` и `UI_MESSAGES.devices.vendors`.
5. Выпуск. Миграция не нужна: CHECK на `catalog_model` нет.

**Новый драйвер** (свои контроллеры, другой протокол) — свой ADR и план: интерфейс драйвера, перенос модулей ISAPI,
перевод событий в коды системы.

**Тесты:** `testing/catalog-model.ts` — `addCatalogModel()` подменяет справочник на время теста (вторая запись
`SECOND_TEST_MODEL`); e2e-клиент подставляет `catalogModel` в `POST /devices` по умолчанию (`TEST_CATALOG_MODEL`),
`catalogModel: undefined` — запрос без поля. Фейк для разработки с моделью не из справочника — `bun run dev:devices`
(последний порт, DS-K1T671M).
