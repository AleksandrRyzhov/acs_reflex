# Шаг 230. Справочник поддерживаемых устройств: модель устройства, сверка, выбор драйвера

**Этап:** 2 · **Зависит от:** — · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-31

## Цель

В системе записано, какие устройства можно добавлять: производитель, модель, каким кодом с ней говорить. У каждого
устройства — модель из этого справочника. Добавить модель не из справочника нельзя. Если по адресу отвечает другая
модель, проверка связи говорит об этом сразу, а не сбоями сверки ([ADR-0046](../../adr/0046-device-catalog.md)).

Прочитай: ADR-0046 целиком (итоги проверки — что делается сейчас, а что потом); ADR-0011, «Последствия»;
`shared/src/schemas/device.ts` (`saveDeviceSchema`, `copyDeviceSchema`); `devices.service.ts` (`create`);
`copy/device-copy.service.ts`; `connection/device-connection.service.ts` (`probe`); `connection/device-profile.ts`
(`parseDeviceIdentity`); `connection/device-clients.ts` (`connectionGap`, `build`); `sync/sync-executor.ts`
(`isapiSyncDriverFactory`); `adoption/device-adoption.service.ts`; `testing/fake-isapi-device.ts` (`FakeIsapiIdentity`).

## 1. Справочник — `shared/src/devices/catalog.ts`

- `DEVICE_DRIVERS = ['isapi']`, `DEVICE_KINDS = ['faceTerminal', 'controller']`, `DEVICE_VENDORS = ['iflow']` — `as
  const` и типы.
- `DeviceCatalogModel` — как в ADR-0046, п. 2. Одна запись:

  ```ts
  {
    key: 'iflow.f-kd-3323pmc', vendor: 'iflow', name: 'F-KD-3323PMC', reportedModels: ['F-KD-3323PMC'],
    driver: 'isapi', kind: 'faceTerminal', intercom: true, testedFirmware: ['V4.48.40'], profile: 'ADR-0011',
    addable: true,
  }
  ```

  Комментарий над записью: «проверено не полностью — ADR-0011, «Не проверено»; добавлять можно (ADR-0046, ответ 3)».
- Функции: `findCatalogModel(key) → DeviceCatalogModel | null`, `addableCatalogModels()`,
  `matchReportedModel(driver, reported) → DeviceCatalogModel | null` (точное совпадение после `trim`, ADR-0046, п. 7).
- Комментарий над массивом — порядок добавления модели (ADR-0046, п. 11) и «записи не удаляются, только
  `addable: false`».
- Экспорт из `shared/src/index.ts`. Имена производителей — `UI_MESSAGES.devices.vendors.iflow` (`'iFlow'`) и функция
  `catalogModelLabel(entry)` в словаре: «iFlow F-KD-3323PMC».

## 2. База

- Миграция `device_catalog_model`: `devices.catalog_model TEXT NOT NULL`. Добавить с `DEFAULT 'iflow.f-kd-3323pmc'`,
  заполнить существующие строки и снять `DEFAULT` в том же `migration.sql`: у новой строки модель задаётся явно.
  CHECK нет (ADR-0046, п. 5). Prisma: `catalogModel String @map("catalog_model")` с комментарием.
- `devices_serial_number_key` не трогать (ADR-0046, итоги).

## 3. Создание и копия

- `createDeviceSchema = saveDeviceSchema.extend({ catalogModel })`: ключ есть в справочнике и `addable`, иначе
  `fieldErrors.catalogModel` с текстом `device.modelNotSupported`. `PUT /devices/:id` — по-прежнему `saveDeviceSchema`
  (модель не меняется).
- `POST /devices` принимает `createDeviceSchema`. Журнал `device.created` дополняется `catalogModel` в `params`
  (текст события не меняется).
- Копия (шаг 137) — модель источника. Источник с `addable: false` — `device.modelNotSupported`.
- Ответы API устройства (`DeviceDto`, список) — поле `catalogModel`. Справочник клиент берёт из `shared`, отдельного
  маршрута нет.

## 4. Сверка модели

`checkReportedModel(device, identity) → 'ok' | { mismatch: DeviceCatalogModel } | 'notSupported'` — чистая функция
(`connection/device-model-check.ts`) по ADR-0046, п. 7. Пустой `identity.model` — `notSupported`.

- `probe`: после `deviceInfo`, **до** сохранения идентичности и capabilities. `mismatch` → `device.modelMismatch
  {expected, actual}` (409), `notSupported` → `device.modelNotSupported {model}` (422). Идентичность в этом случае не
  пишется: устройство остаётся «не проверенным». Пароль и сертификат сохраняются, как при остальных отказах проверки.
- Принятие (в том числе из `replaced`): та же проверка по сохранённой `devices.model` перед любым обращением к
  терминалу.
- Подключение уже принятого устройства (`DeviceConnections`) **не** сверяет модель (ADR-0046, п. 7). Если
  сохранённая `model` расходится со справочником, это видно в ответе API (`modelCheck`), а показывает шаг 231.
- Коды ошибок — `shared/src/errors/codes.ts`. В `params` — `deviceId`.

## 5. Точка выбора драйвера

- `driverOf(device: { catalogModel }) → DeviceDriver | null` (`devices/catalog/device-driver.ts` на сервере).
- `connectionGap`: новая причина `modelUnknown` — ключа нет в справочнике (система откатилась на старый выпуск).
  Она проверяется первой, связь не держится. Состояние связи — `unconfigured` с ошибкой `device.modelUnknown`
  («Модель устройства неизвестна этой версии системы — обновите систему»), как `device.notConfigured` в
  `device-connections.ts`.
- `switch (driver)` с `assertNever` (добавить в `shared`, если его нет) в `isapiSyncDriverFactory` → `syncDriverFactory`
  и в `DeviceClients.build`. Третья точка — источники поиска — появится в шаге 222.
- Больше ничего не переносить: остальной код ISAPI остаётся, где лежит (ADR-0046, итоги, «Потом»).

## 6. Фейки и разработка

- `startFakeIsapiDevice({ identity: { model } })` уже позволяет задать модель — проверить. Иначе — добавить.
- Хелперы тестов, создающие устройства (`createE2eApp`, фабрики в `testing/`), передают `catalogModel` по умолчанию.
- `scripts/dev-fake-devices.ts`: ещё один фейк с моделью `DS-K1T671M` — увидеть отказ «не поддерживается» вживую.

## 7. Документы

- [devices.md](../../modules/devices.md): раздел «Справочник устройств» (что в записи, как добавить модель — чек-лист
  ADR-0046, п. 11), API (`catalogModel`, новые ошибки), «Структура» (`catalog/`).
- [DATA_MODEL.md](../../DATA_MODEL.md) — `devices.catalog_model`.
- [ADR-0011](../../adr/0011-device-profile-iflow-f-kd-3323pmc.md), «Последствия» — «и запись в справочнике
  (ADR-0046)»; stage2-devices.md, абзац про `AccessDeviceDriver` — ссылка на ADR-0046.

## Тесты

- `catalog.spec.ts` (shared): ключи уникальны; `reportedModels` не пересекаются между записями одного драйвера;
  `findCatalogModel`, `matchReportedModel` (пробелы по краям, чужой драйвер, пустая строка).
- `device-model-check.spec.ts`: совпало; другая запись — `mismatch`; нет в справочнике; пустая модель.
- `devices.controller.e2e.spec.ts`: создание без `catalogModel` — 400 на поле; с неизвестным ключом —
  `device.modelNotSupported` на поле; копия берёт модель источника.
- Именованный тест «проверка связи с неподдерживаемой моделью не сохраняет идентичность»: фейк с `DS-K1T671M` →
  `device.modelNotSupported`, `serial_number` NULL. То же для `modelMismatch` (вторая запись справочника —
  подмена в тесте).
- Принятие устройства с неподдерживаемой сохранённой моделью — отказ, на фейк не ушло ни одного запроса.
- `devices-model.integration.spec.ts`: `catalog_model NOT NULL`, миграция заполнила существующие строки.
- `connectionGap`: неизвестный ключ — `modelUnknown`, ни одного запроса к фейку.
- Покрытие не ниже порога.
