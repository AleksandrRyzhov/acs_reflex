# 278. Запрет повторного прохода: правило, зоны, исключения, текст и права

> Этап 7, фаза 3 · [stage7-launch.md](../stage7-launch.md#запрет-повторного-прохода-antipassback--что-входит) · ADR шага 277 ·
> ADR-0025, ADR-0026 · после шага 277
> Метки: —

## Зачем

Запрету нужны настройки: в каких зонах он действует, на кого не действует и что написать на терминале. Плюс одно
жёсткое условие заказчика: включить запрет можно только в зоне, где и вход, и выход идут через терминал. Иначе
система не знает, кто вышел: кладовщика, ушедшего на обед через кнопку, она не пустит обратно. Это условие должно
держаться и потом: перенос последней выходной двери в другую зону не может молча оставить запрет, который
нечем исполнять. После шага настройки хранятся и меняются через API, правило «пустить или нет» — чистая функция с
тестами. Терминалы этот шаг не трогает (шаг 280), экрана нет (шаг 282).

## Прочитать

- ADR шага 277 — «Решение» п. 1–3, 9
- `docs/modules/territories.md` — «Зоны», «Правила»; `docs/modules/devices/placement.md` — «Размещение двери»
- `docs/PATTERNS.md` — «Модуль сервера», «Транзакции и аудит», «e2e-тест модуля»; образец настроек одной строкой — `modules/storage/`
- код: `shared/src/territories/movement.ts` (`eventMovement`, `PlacementForMovement`), `shared/src/schemas/device.ts`
  (`saveDevicePlacementSchema`, `removeDeviceQuerySchema`), `shared/src/schemas/territory.ts` (`PlacementImpact`),
  `shared/src/permissions/catalog.ts`, `shared/src/events/catalog.ts` (группы, `storage.settingsChanged` — образец
  `{changes}`), `shared/src/events/live-sections.ts`, `shared/src/errors/codes.ts` (`territory.hasDoors`,
  `device.placementZoneMissing`); `server/src/modules/storage/storage-settings.service.ts` (`current`, `onChange`,
  `update`), `storage-settings.repository.ts`; `devices/placement/device-placement.service.ts` (`preview`, `save`);
  `devices/devices.service.ts` (`remove` с `detachAccessGroups`); `devices/devices.repository.ts`
  (`findExitButtonOnlyDoors`); `devices/sync/sync-scope.ts` (`SYNC_RULES`); `common/database/advisory-locks.ts`;
  `access/access.matrix.e2e.spec.ts`

## Решения

Уже принято — не пересматривать:

1. **Правило** (чистая функция, без БД): проход «откуда → куда» — `Movement` из `eventMovement` по направлению
   терминала. `to` — зона с запретом, а человек уже в ней → отказ «уже внутри» (`alreadyInside`, зона `to`).
   Иначе `from` — зона с запретом, а человек известно где и не в ней → отказ «не входил» (`notInside`, зона `from`).
   Положение «неизвестно» (нет прохода за 14 дней или был сброс — шаг 279) → пустить. У двери нет направления → пустить.
   Нарушение у человека из группы-исключения → «пустить как исключение» (`exempt`), а не «пустить».
2. **Вход и выход через терминал.** Вход в зону Z — дверь, где терминал ведёт в Z: `territory_id = Z` и
   `terminal_direction = 'in'` или `outer_territory_id = Z` и `terminal_direction = 'out'`. Выход — наоборот. Включить
   запрет в Z можно, только если у неё есть хотя бы один такой вход **и** хотя бы один такой выход (решение
   заказчика). Двери, где выход из Z только по кнопке (`button_direction` ведёт из Z, терминал — нет), — подсказка,
   не запрет. Какой терминал умеет удалённую проверку, этот шаг не знает: условие «и терминал умеет проверку»
   добавит шаг 280.
3. **Условие держится всегда.** Перенос двери (`PUT /devices/:id/placement`) и удаление устройства, после которых
   зона с запретом теряет последний вход или выход через терминал, без подтверждения отказываются с кодом и списком
   зон; с подтверждением (`disableAntipassback`) — запрет в этих зонах выключается **в той же транзакции**, с
   записью журнала на каждую зону. Как у `detachAccessGroups` при удалении. Предпросмотр размещения показывает эти
   зоны заранее.
4. **Хранение** — по образцу `storage_settings`: строка настроек в памяти (`current()`, `onChange`), сохранение —
   `withDomainEvents` + `AuditWriter` под `ADVISORY_LOCKS.accessLayout` (та же блокировка, что у размещения:
   двери зоны не меняются между проверкой и записью). Без изменений — ни записи, ни журнала.
5. **Права** (решение заказчика: два, отдельной группой): группа `antipassback` — «Запрет повторного прохода»;
   `antipassback.reset` — «Сброс запрета повторного прохода» (пост охраны: сбросить человека, увидеть, кто числится
   внутри); `antipassback.manage` — «Настройка запрета повторного прохода», `implies: ['antipassback.reset']`. Экран
   настроек сам отдаёт зоны, двери и группы — `territories.view` и `accessGroups.view` не нужны (как
   `/devices/placement-reference`).
6. **Текст на терминале** — `NULL` = по умолчанию «Запрет повторного прохода» (словарь); свой — до 64 знаков (или
   байт — по Р5 разведки 277), без переводов строк. Пустая строка после `trim` — `NULL`.
7. Зона, скрытая при включённом запрете, невозможна: в зоне с запретом есть двери, а зону с дверями скрыть нельзя
   (`territory.hasDoors`). Отдельной проверки не нужно — тест это фиксирует.

## Сделать

**shared**

- `permissions/catalog.ts` — п. 5, группа в `PERMISSION_GROUPS` после `territories`.
- `schemas/antipassback.ts` (новый, экспорт из `index.ts`): `saveAntipassbackSettingsSchema` — `zoneIds`
  (целые номера зон, без повторов), `exemptGroupIds` (uuid, без повторов), `denialText` (`string | null`, п. 6).
  Ответ `AntipassbackSettings`: `zones` — все нескрытые зоны по имени: `{ id, name, enabled, entries, exits,
  buttonOnlyExits, enforceable }` (двери — `{ id, name }` по имени); `groups` — все группы доступа `{ id, name }`;
  `exemptGroupIds`; `denialText`; `updatedAt`; `updatedBy` (`{ id, name } | null`).
  `PlacementImpact` (`schemas/territory.ts`) — поле `antipassbackLoss: { zoneId, name, missing: 'entry' | 'exit' |
  'both' }[]`. `saveDevicePlacementSchema` — `disableAntipassback: boolean` (по умолчанию `false`);
  `removeDeviceQuerySchema` — `disableAntipassback: z.literal('true').optional()`.
- `errors/codes.ts`: `antipassback.zoneMissing` (422, зона не найдена или скрыта — «обновите страницу»,
  `fieldErrors.zoneIds`); `antipassback.zoneNotEnforceable` (422: «В зоне «{name}» нет входа через терминал» /
  «…выхода…» / «…ни входа, ни выхода…» — три кода или один с `{missing}` по словарю, `params.zoneId`,
  `fieldErrors.zoneIds`); `device.breaksAntipassback` (409: «После этого в зоне «{zones}» не останется входа или
  выхода через терминал — запрет повторного прохода в ней выключится», `params.zoneIds` и `zones` — имена через
  запятую). Группа не найдена — `P2003` → `common.validation`, как у правил рассылки.
- `events/catalog.ts`: группа `antipassback` в `EVENT_GROUPS`; `antipassback.settingsChanged` («Изменены настройки
  запрета повторного прохода: {changes}», `requiredPermission: 'antipassback.reset'`) и `antipassback.zoneDisabled`
  («Запрет повторного прохода в зоне {name} выключен: {reason}» — `reason` — «перенос двери {device}» / «удаление
  устройства {device}»; та же `requiredPermission`).
- `events/live-sections.ts`: `antipassback: ['antipassback']`.
- `messages/ui/antipassback.ts` (новый, в `ui/index.ts`): `defaultDenialText`, `settingsChangesSummary` (только
  изменённое: «зоны: +Склад, −Офис; исключения: +Охрана; текст на терминале») и тексты `missing`. Тексты экрана —
  в шаге 282 в тот же файл.

**server — модуль `modules/antipassback/`** (новый, в `app.module.ts`)

- Миграция `antipassback_settings`:
  - `antipassback_settings` — одна строка (`id smallint PK DEFAULT 1`, CHECK `id = 1`; вставляется миграцией):
    `denial_text varchar(64) NULL` (+ CHECK предела по п. 6, если байты — `octet_length`), `updated_at`,
    `updated_by_user_id` (FK `SetNull`).
  - `antipassback_zones` — `territory_id int PK` (FK → `territories`, `Restrict`), `enabled_at timestamptz DEFAULT now()`.
  - `antipassback_exempt_groups` — `access_group_id uuid PK` (FK → `access_groups`, `Cascade`: удалённая группа
    просто перестаёт быть исключением).
- `antipassback.repository.ts`: `findSettings`, `saveSettings(tx, …)`, `replaceZones(tx, ids)` (возвращает
  включённые и выключенные), `replaceExemptGroups(tx, ids)`, `findZoneDoors(db)` — одним запросом нескрытые зоны и
  размещённые двери с `territory_id`, `outer_territory_id`, `terminal_direction`, `button_direction`.
- `antipassback-doors.ts` (чистый): `zoneDoors(doors, zoneId)` → `{ entries, exits, buttonOnlyExits }` по п. 2;
  `lostZones(zones, before, after)` — зоны с запретом, которые после изменения дверей теряют вход или выход.
- `antipassback-rule.ts` (чистый): `antipassbackVerdict({ movement, position, zones, exempt })` →
  `{ verdict: 'allow' } | { verdict: 'deny' | 'exempt'; reason: 'alreadyInside' | 'notInside'; territoryId }`;
  `position` — `{ known: false } | { known: true; territoryId: number | null }` (`null` — снаружи). П. 1.
- `antipassback-settings.service.ts`: `onModuleInit` — строка и зоны в память; `current()` — `{ zones: ReadonlySet<number>;
  exemptGroupIds: ReadonlySet<string>; denialText: string }` (текст уже с умолчанием); `onChange(listener)`;
  `view()` → `AntipassbackSettings`; `update(dto, actor)` — п. 4: под блокировкой перечитать зоны и двери; зона
  скрыта или нет — `antipassback.zoneMissing`; зона без входа или выхода — `antipassback.zoneNotEnforceable`
  (первая по имени, остальные — тем же кодом при следующем сохранении: экран 282 не даст выбрать такую); запись и
  `antipassback.settingsChanged`. `reload()` — по `audit.committed` с типами `antipassback.*` (второй экземпляр
  настроек не держим — образец `StorageSettingsService.reload`).
- `antipassback.controller.ts`: `GET /api/antipassback/settings` (`antipassback.manage`) → `AntipassbackSettings`;
  `PUT /api/antipassback/settings` (`antipassback.manage`, `saveAntipassbackSettingsSchema`) → `AntipassbackSettings`.
- `devices/sync/sync-scope.ts`: `antipassback.*` → `none` (терминалы настраивает шаг 280 своим тиком, не раунд сверки).

**server — двери не ломают условие (п. 3)**

- `DevicePlacementService.preview` — `antipassbackLoss` (`lostZones` по дверям до и после); `save` — тот же расчёт
  под блокировкой: непусто и `disableAntipassback = false` → `device.breaksAntipassback`; `true` — удалить зоны из
  `antipassback_zones` и `antipassback.zoneDisabled` каждой (в транзакции размещения). Модуль устройств берёт
  `AntipassbackRepository` (экспорт модуля), не сервис: транзакция — его.
- `DevicesService.remove` — то же с `disableAntipassback` (до `deleteById`, после `assertNotInUse`); контроллер —
  флаг из `removeDeviceQuerySchema`.
- Копия устройства (`DeviceCopyService`) двери добавляет, условие не ломает — без изменений.

## Не делать

- Положение человека и сброс — шаг 279; удалённую проверку и настройку терминалов — шаг 280.
- Экран и кнопки — шаг 282 (кроме полей API, которые им нужны).
- Режим «только записывать» — его нет (решение заказчика).
- Менять `presenceSql` и табло.

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `antipassback-rule.spec.ts` › «вход в зону, где уже числится, — отказ «уже внутри»» | |
| `antipassback-rule.spec.ts` › «выход из зоны, где не числится, — отказ «не входил»» | снаружи и из другой зоны |
| `antipassback-rule.spec.ts` › «положение неизвестно — пустить в обе стороны» | |
| `antipassback-rule.spec.ts` › «дверь между двумя зонами с запретом — обе проверки» | «Офис → Склад», человек в «Складе» |
| `antipassback-rule.spec.ts` › «зона без запрета и дверь без направления — пустить» | |
| `antipassback-rule.spec.ts` › «исключение — пустить как исключение, а не отказ» | |
| `antipassback-doors.spec.ts` › «вход и выход считаются по обеим сторонам двери» | `territory_id` и `outer_territory_id`, `in` и `out` |
| `antipassback-doors.spec.ts` › «выход только кнопкой — подсказка, не выход» | |
| `antipassback-settings.e2e.spec.ts` › «зона без выхода через терминал — antipassback.zoneNotEnforceable» | |
| `antipassback-settings.e2e.spec.ts` › «включение, исключения, текст — сохраняются и пишут один журнал с изменениями» | |
| `antipassback-settings.e2e.spec.ts` › «без изменений — ни записи, ни журнала» | |
| `antipassback-settings.e2e.spec.ts` › «текст длиннее предела — 400 с fieldErrors.denialText; пустой — по умолчанию» | |
| `antipassback-settings.e2e.spec.ts` › «настройки — только antipassback.manage; antipassback.reset — 403» | |
| `antipassback-settings.e2e.spec.ts` › «удалённая группа перестаёт быть исключением» | `Cascade` |
| `device-placement.e2e.spec.ts` › «перенос последнего выхода зоны с запретом — device.breaksAntipassback» | |
| `device-placement.e2e.spec.ts` › «с disableAntipassback — запрет зоны выключен, журнал zoneDisabled в той же транзакции» | |
| `device-placement.e2e.spec.ts` › «предпросмотр показывает зоны, которые потеряют вход или выход» | |
| `devices.controller.e2e.spec.ts` › «удаление последнего входа зоны с запретом — без флага 409, с флагом выключает» | |
| `territories.controller.e2e.spec.ts` › «зону с запретом скрыть нельзя — territory.hasDoors» | п. 7 |
| `catalog.spec.ts` (права) › «antipassback.manage включает antipassback.reset» | |

## Обновить документы

- `docs/modules/antipassback.md` (новый): назначение, правило, вход и выход через терминал, API, журнал, права;
  строка в оглавлении модулей, если оно есть
- `docs/modules/devices/placement.md` — `antipassbackLoss`, `disableAntipassback`, удаление с флагом
- `docs/modules/auth-permissions.md` — два права и группа
- `docs/DATA_MODEL.md` — три таблицы
- ADR шага 277 — если реализация уточнила решение

## Готово, когда

- [ ] Настройки зон, исключений и текста сохраняются через API; зону без входа или выхода через терминал включить нельзя.
- [ ] Перенос или удаление двери не оставляет запрет в зоне без входа или выхода: отказ или выключение с журналом.
- [ ] Правило — чистая функция, все случаи из «Тестов» зелёные.
- [ ] `bun run typecheck` и полный `bun run test` зелёные, покрытие не ниже порога.
