# Модуль devices — размещение двери

Часть документа модуля, оглавление — [devices.md](../devices.md).

## Размещение двери

[ADR-0025](../../adr/0025-territories-and-door-placement.md), п. 4. Устройство — одна дверь; проход идёт из двух
источников: терминал (лицо, карта, QR, пин) и кнопка выхода (без человека). Размещение — четыре колонки `devices`:
зона двери, вторая сторона (`NULL` — снаружи) и куда пускает каждый источник относительно зоны двери: `in` — со
второй стороны в зону, `out` — из зоны, `NULL` — не учитывать. Зоны — [territories](../territories.md).

- `PUT /:id/placement` (`devices.manage`, `saveDevicePlacementSchema`) → `DeviceItem`. `territoryId: null` — снять
  с зоны, тогда и остальные поля `null` (иначе 400, `fieldErrors.territoryId`); вторая сторона = зона — 400
  (`fieldErrors.outerTerritoryId`). То же держит CHECK `devices_placement`.
- `DevicePlacementService` (`placement/`): одна транзакция `withDomainEvents` под `ADVISORY_LOCKS.accessLayout`
  (та же блокировка, что у скрытия зоны): устройство (`common.notFound`) и зоны из тела одним запросом; зоны нет
  или она скрыта — 422 `device.placementZoneMissing` с `fieldErrors` на своё поле. Без изменений — ни записи, ни
  события. Иначе `update` и запись журнала `device.placementChanged` — «Изменено размещение устройства {name}:
  {placement}», `{placement}` — `UI_MESSAGES.territories.placementSummary` («дверь зоны «Офис» со стороны «Снаружи»:
  терминал — вход, кнопка — выход» / «не размещено»).
- `DeviceItem.placement: DevicePlacement | null` — зоны как `TerritoryRef { id, name, deleted }` (скрытая — с
  пометкой); `findAll` / `findById` подтягивают обе зоны одним запросом (`include`).
- `SYNC_RULES['device.placementChanged'] = 'device'`: зона двери решает, кого она пускает
  ([ADR-0026](../../adr/0026-access-by-zones.md)) — раунд устройства перераспределяет шаблоны (группы старой зоны
  выводятся, новой — получают номера).
- Дверь сменила зону — в той же транзакции удаляются её строки «выбранные двери» старой зоны
  (`removeSelectedDoor`) и пишется `accessGroup.updated` каждой затронутой группе (ADR-0026, п. 5): иначе при
  возврате двери доступ воскрес бы без действия оператора.
- **Предпросмотр** (ADR-0026, п. 9): `POST /:id/placement/preview` (`devices.manage`, то же тело) →
  `PlacementImpact { gains, losses }`, элементы `{ accessGroupId, name, personaCount }` по имени группы.
  `DevicePlacementService.preview` — только чтение, без транзакции и блокировки. Зона та же (меняются вторая сторона
  и направления) — оба списка пустые. «Сейчас» — `findAccessGroupsUsing` (`effectiveGrantsSql`); «станет» — группы
  со строкой новой зоны и `all_doors` (`findAllDoorsGroups`): выбранные двери старой зоны при переносе удаляются, а
  в новой дверь ещё нигде не выбрана; снять с зоны — пусто. Скрытая/несуществующая новая зона —
  `device.placementZoneMissing`. `personaCount` — `PersonasRepository.countByAccessGroups` (без удалённых; не
  `_count.personas`), группа без сотрудников — 0.
- Истории размещений нет: новое действует с момента сохранения; направление пишется в событие при приёме
  (ADR-0025).
- **Копия** с флагом `accessGroups` («В ту же зону и группы доступа») встаёт в размещение образца (зона,
  вторая сторона, направления; журнал `device.placementChanged`) и добавляется в `access_group_zone_doors` рядом с
  образцом во всех строках, где он выбран явно (`accessGroup.updated` этим группам); группы «все двери зоны» её
  пускают и так. Без флага — не размещена. Под `ADVISORY_LOCKS.accessLayout`.
- **Удаление**: «в группах» — группы из `findAccessGroupsUsing` (`effectiveGrantsSql`). С `detachAccessGroups=true`
  удаляются выбранные двери устройства, `accessGroup.updated` — только группам, где дверь была выбрана явно
  (строки «все двери» не меняются). Выбранные двери уходят и каскадом (FK `Cascade`); терминал защищает
  `countAppliedPersonas` (`device.notCleared`).
- `GET /devices/placement-reference` (`devices.manage`, объявлен раньше `/:id`) →
  `DevicePlacementReference { territories: { id, name }[] }` — нескрытые зоны по имени
  (`DevicesRepository.findActiveZones`). Справочник окна в карточке устройства: у установщика может не быть
  `territories.view` (как `/access-groups/reference`).
- **Клиент.** Карточка устройства — четвёртый блок «Размещение» в ряду «Связь / Терминал / Время»
  (`SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}`): зона двери (ссылка на `/territories?zone=<id>` при
  `territories.view`; скрытая — бейдж «скрыта», без ссылки), вторая сторона или «Снаружи», `MovementBadge` терминала
  и кнопки. Не размещено — «Дверь не размещена: направление проходов не записывается». Кнопка «Изменить» /
  «Разместить» (`devices.manage`) прижата к низу блока и открывает `DevicePlacementModal`; справочник
  грузится ключом `queryKeys.devices.placementReference` только при открытом окне. Список устройств — колонка
  «Зона» после «Название» (скрытая — приглушённо, подсказка «Зона скрыта»; неразмещённая — «—» без подсветки).
