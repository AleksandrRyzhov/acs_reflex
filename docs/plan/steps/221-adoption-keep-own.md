# Шаг 221. Принятие «Оставить сотрудников системы» и проходы известного терминала

**Этап:** 2 · **Зависит от:** [220], [222], [230] · **В32 снят 2026-11-01 — п. 12 ADR-0044 подтверждён** · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-31

## Цель

Принятие терминала больше не обязано стирать всех. Оператор выбирает: **оставить сотрудников системы** (своих, ADR-0044,
п. 11) или **очистить терминал** (как раньше). Если терминал уже был в системе, удалён и добавлен снова, то при
«оставить» его проходы за время отсутствия загружаются, без пропуска и без дублей (п. 14).

Прочитай: [ADR-0044](../../adr/0044-device-discovery-activation-adoption.md), п. 11–15, и его «Итоги разведки 220»
(В32); `devices/adoption/device-adoption.service.ts`; `driver/access-device-driver.ts` (`listUsers`, `clearAll`,
`deleteUsers`) и `IsapiDriver`; `payload/user-info.ts` (`buildTerminalUser`); `PersonasRepository.desiredTerminalStateSql`;
`devices.service.ts` (`remove`); `events/device-events.repository.ts` (курсор); ADR-0016, п. 6 и 9; ADR-0019, п. 44–46.

## 1. Драйвер

- `listUsers` → страница `{ users: { employeeNo, name }[], totalMatches }`. Имя не секрет; **пин, как и раньше, из
  драйвера не выходит**: разбор берёт только два поля, остальное ответа отбрасывается. Глубокая сверка берёт только
  номера — поправить вызов.
- `clearPlans()` — `PUT /ISAPI/AccessControl/ClearPlansCfg?format=json`, тело (проверено, В32 (г)):
  `{"ClearPlansCfg":{"ClearFlags":{"userRightWeekPlan":true,"userRightTemplate":true}}}` → `statusCode 1`. Люди,
  карты и лица остаются; шаблоны (в том числе заводские 1–2) — `enable false`, `weekPlanNo 0`; `RightPlan` людей не
  меняется. Человек со стёртым шаблоном получает отказ `0x7`, пока шаблон его группы не записан снова (без
  перезаписи `UserInfo` — уже пускает). Класс очереди — `revoke`, как удаление.
  `InMemoryDriver` и фейк (`testing/fake-isapi-device.ts`) — то же поведение.

## 2. Проверка перед принятием

`inspect` → `DeviceAdoptionInspection`:

```ts
{
  persons: number;            // всего на терминале
  own: number;                // свои: останутся при «Оставить»
  ownElsewhere: number;       // сотрудники системы, которых эта дверь не пускает, и удалённые
  strangers: number;          // остальные
  serialNumber: string | null;
  retired: { name: string; deletedAt: string } | null;   // п. 4; только при own > 0
}
```

- Классификация — чистая функция `classifyTerminalPeople(users, personas, profile)` (`adoption/classify.ts`).
  «Свой» — номер равен `terminal_no` желаемого на этом устройстве сотрудника (`desiredTerminalStateSql`, по нынешнему
  размещению двери) **и** имя равно `buildTerminalUser(...).name` с профилем этого терминала. Номер сотрудника
  системы с другим именем — **чужой**. Номер не желаемого здесь сотрудника (в том числе удалённого — запрос
  `terminal_no` через `PersonasRepository`, с удалёнными) с совпавшим именем — `ownElsewhere`.
- Всё постранично (`listUsers`, класс `settings`), сотрудники — одним запросом по номерам страницы; 5000 человек —
  без загрузки всей базы в память (страницы терминала по 30).

## 3. Принятие

`adoptDeviceSchema` (shared):
`{ mode: 'keepOwn' | 'clear', expected: { persons, own, ownElsewhere, strangers }, serialNumber }`.

- Перечитать и пересчитать. Числа не совпали → `device.adoptionStale` (как сейчас). `keepOwn` при `own = 0` → 400
  `fieldErrors.mode`.
- `clear` — как сейчас (`clearAll`, `forgetTerminal`, журнал).
- `keepOwn`:
  1. `deleteUsers` — все, кроме своих, пачками по лимиту устройства (класс `revoke`);
  2. `clearPlans` (ADR-0044, п. 12);
  3. транзакция: `markAdopted`, `forgetTerminal`, курсор (п. 4), журнал: `device.foreignPersonsRemoved {count}` (если
     `strangers > 0`), новое `device.adoptedKeepingOwn {name, count}` («Принято устройство {name}: оставлены
     сотрудники системы — {count}») вместо `device.adopted`. `SYNC_RULES` у нового типа — как у `device.adopted`
     (полный раунд).
  4. Номера своих сверка не знает (`forgetTerminal`) — раунд пишет их как `add`, поверх (В32 (а)–(в): `UserInfo/SetUp`,
     `CardInfo/SetUp` и `FDSetUp` поверх существующего — `statusCode 1`, карты и лица не теряются, дублей нет). **Порядок
     раунда**: шаблоны и `UserInfo` всех — раньше лиц. Проверить в `round-planner.ts` и закрепить тестом.
- Ошибка посреди (связь пропала после `deleteUsers`) — устройство остаётся `new`. Повторная проверка покажет, что
  осталось, и принятие можно повторить (идемпотентно, как сейчас).

## 4. Удалённые устройства и курсор

- Миграция: таблица `device_retirements` — `id` (uuid), `device_id` (uuid, без FK), `name`, `catalog_model`
  (модель из справочника, шаг 230), `serial_number` (null), `mac_address` (null), `last_serial_no` (BIGINT, null),
  `last_event_at` (null), `deleted_at`; индекс по `serial_number`. Строки только вставляются.
- `DevicesService.remove` — в своей транзакции, до `deleteById`: строка из `devices` + `device_event_cursors`.
  Курсор с `resume_from` (карантин не дочитан) → `last_serial_no = NULL` (догон по номеру невозможен — история не
  берётся).
- `DevicesRepository.findRetiredBySerial(tx, serial)` — последнее удаление с этим номером. Курсор продолжается,
  только если `catalog_model` удаления совпадает с моделью нового устройства: при другой модели нумерация журнала
  может быть другой.
- Принятие `keepOwn`: есть удаление с `last_serial_no` → курсор нового устройства `{ epoch: 1, lastSerialNo:
  retired.lastSerialNo, resumeFrom: null }`, `last_event_at` — оттуда же. Дальше работает обычный приём: проверка
  «есть ли номер ≥ курсора» (ADR-0016, п. 6) сама начнёт новую эпоху, если журнал терминала сброшен. Без удаления
  или при `clear` — как сейчас (п. 9 ADR-0016, без истории). Не менять сам механизм курсора.
- Догон может быть большим (месяцы): он идёт обычным приёмом страницами, свежие события не ждут (проверить, что
  поток-сигнал не отстаёт, — тест ниже).

## 4а. «Был в системе» в поиске (шаг 222)

- `DiscoveredDevice` (`shared/src/schemas/device-discovery.ts`) — поле `retired: { name: string; deletedAt: string } | null`:
  последнее удаление с этим серийным номером (`findRetiredBySerial`), только если устройство не `inSystem`.
- В `DeviceDiscoveryService` — один запрос к `device_retirements` по списку серийных номеров ответа (не по одному).
- Тест в `device-discovery.e2e.spec.ts`: удалённое устройство с тем же серийным → `retired` с названием и датой;
  оно же снова в системе → `inSystem`, `retired: null`.

## 5. Документы

- [devices.md](../../modules/devices.md): «Принятие» (два режима, классификация), API (тело), «Ловушки» — то, что
  дал В32.
- ADR-0016 п. 9, ADR-0019 п. 44 — строка «кроме принятия со своими, ADR-0044».
- [DATA_MODEL.md](../../DATA_MODEL.md) — `device_retirements`; [DATA_FLOW.md](../../DATA_FLOW.md) — принятие.

## Тесты

- `classify.spec.ts`: свой; номер наш, имя другое — чужой; длинное ФИО обрезано по лимиту терминала — свой; не
  пускает эта дверь — `ownElsewhere`; удалённый — `ownElsewhere`; чужой номер.
- `device-adoption.e2e.spec.ts` (фейк):
  - `keepOwn`: свои остаются (лица и карты на фейке целы), чужие и «не сюда» удалены, планы стёрты, журнал, полный
    раунд пишет шаблоны и `UserInfo` раньше лиц;
  - `keepOwn` при `own = 0` — 400; числа изменились (оператор сменил группу между проверкой и принятием) —
    `device.adoptionStale`, на терминале ничего не удалено;
  - `clear` — как раньше (существующие тесты не меняются, кроме тела).
- Известный терминал (именованный тест «удалённый и добавленный снова терминал догоняет проходы»): устройство с
  принятыми событиями → удаление → на фейке новые события → новое устройство с тем же серийным → `keepOwn` → в
  `events` (с `type: null`) новые события под новым `device_id`, старые не продублированы; то же с `clear` — истории
  нет; журнал фейка сброшен — новая эпоха.
- `devices.service.spec.ts`: удаление пишет `device_retirements` с курсором; курсор с `resume_from` — `last_serial_no
  NULL`.
- Покрытие не ниже порога.
