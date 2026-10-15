# Модуль personas — сотрудники

`packages/server/src/modules/personas/` · ADR: [0009 пин](../adr/0009-pin-encryption-and-hmac-lookup.md),
[0010 фото](../adr/0010-persona-photo-storage.md) · shared: `personas/{name,plate,validity,filter,search-date}.ts`,
`schemas/persona*.ts`

«Сотрудник» (`Persona`) — человек, которому выдаётся доступ. «Оператор» (`User`) — пользователь системы.

## Структура

| Путь | Что делает |
|---|---|
| `personas.controller/service.ts` | CRUD, список с фильтрами, корзина (мягко удалённые), восстановление |
| `personas.repository.ts` | **Единственная дверь в таблицу `personas`**: фильтр `deleted_at IS NULL` во всех методах, кроме названных `*IncludingDeleted` / `*Deleted*` |
| `persona-filter.service.ts` | `PersonaFilter` → условие Prisma; общий для списка и массовых операций |
| `cards/` | Карты: `slot 1..5`, номер уникален глобально; ошибка `persona.cardTaken` с `personaId` владельца |
| `plates/` | Автономера: нормализация `normalizePlateNumber` (кириллица → латиница, верхний регистр), исходная форма — для показа |
| `pin/` | Пин: `PinCipher` (AES-256-GCM, AAD = `personaId`, HMAC для unique), `PinKeyCheckService` при старте; 10 отказов «занят» оператору за 15 мин — `persona.pinTakenTooOften` (ADR-0009, «Компромиссы») |
| `photo/` | Фото: `probeImage` (magic bytes, ≤ 25 Мп), `PhotoStorage` (sha256), `BunPreviewGenerator` (`Bun.Image`), `PhotoFiles` (сборка мусора после коммита) |
| `history/` | `persona_changes`: `PersonaHistoryWriter` (только в tx), diff «было/стало» со снимками имён |
| `bulk/` | Массовые операции: `PersonaBulkPlanner` — одна функция для предпросмотра и применения |

## Правила

- **Мягкое удаление** отзывает карты, номера и пин в той же транзакции (событие на каждый отзыв). Фото остаётся.
- **Восстановление**: без пропусков; если табельный номер занят другим — он очищается с предупреждением
  (`PersonaRestoreResult`).
- **Срок доступа** `validFrom`/`validUntil` — строка `ГГГГ-ММ-ДД` от формы до репозитория; `Date` только в
  `toDbDate`/`fromDbDate` (`common/time/date-only.ts`). «Сегодня» — `localDateString(new Date())`, не
  `CURRENT_DATE`. Границы 2000-01-01…2037-12-31 (терминалы). Статус вычисляется, не хранится.
- **Дубликат ФИО** — предупреждение с подтверждением, не запрет.
- **Пол** (`gender`: `male` / `female`, шаг 164) — обязателен, по умолчанию «Мужской» и в БД (CHECK `personas_gender`),
  и в схеме (`savePersonaSchema`: не передан — `male`), и в форме (выбор «Пол» рядом с отчеством). Нужен рассылкам:
  ФИО не склоняется, а глагол согласуется — «пришёл» / «пришла». В истории — подписью («Мужской» → «Женский»),
  колонки `persona_changes.gender_before/after`. На терминал не уходит.
- **Пин** не отдаётся наружу ни в каком виде: в ответах только `hasPin`; `PUT`/`DELETE` пина отвечают 204.
  Расшифровывается только в `devices/sync/terminal-pins.ts` перед отправкой на терминал.
- **История** пишется в той же транзакции, что и изменение; для пина — только факт (CHECK).
- **Массовые операции**: условия «у кого [не] …» через «И»/«ИЛИ» («И» сильнее). Предпросмотр отдаёт «сегодня» и
  отпечаток отобранных; применение под блокировкой строк пересчитывает план на ту же дату, при расхождении — 409
  без записи. Журнал — одно событие на операцию, история — у каждого. Удаление пачкой требует ещё и
  `personas.delete`.
- **Терминал**: `terminal_no` выдаёт последовательность; изменения доходят до устройств только через
  `audit.committed` (модуль устройств сервис сотрудников не вызывает и наоборот).

## API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/personas` | `personas.view` | `personaListQuerySchema` (фильтры, сортировка, страница) | `PersonaListPage` |
| `GET /api/personas/reference` | `personas.view` | — | `PersonaReference` (справочники для формы и фильтров) |
| `GET /api/personas/department-counts` | `personas.view` | — | `PersonaDepartmentCounts` |
| `GET /api/personas/photo-rejections` | `personas.view` | — | `PhotoRejectionNotice[]` (свежие отказы терминалов) |
| `GET /api/personas/by-card` | `personas.view` | `cardOwnerQuerySchema` | `PersonaCardOwner` |
| `GET /api/personas/deleted` | `personas.view` | `deletedPersonaListQuerySchema` | `DeletedPersonaPage` |
| `GET /api/personas/:id` | `personas.view` | — | `PersonaDetail` |
| `POST /api/personas` | `personas.create` | `savePersonaSchema` | `PersonaDetail` |
| `PUT /api/personas/:id` | `personas.update` | `savePersonaSchema` | `PersonaDetail` |
| `DELETE /api/personas/:id` | `personas.delete` | — | 204 (мягкое удаление) |
| `POST /api/personas/:id/restore` | `personas.delete` | `restorePersonaSchema` | `PersonaRestoreResult` |
| `POST /api/personas/:id/cards` | `personas.update` | `assignCardSchema` | `PersonaCardInfo` |
| `DELETE /api/personas/:id/cards/:cardId` | `personas.update` | — | 204 |
| `POST /api/personas/:id/plates` | `personas.update` | `assignPlateSchema` | `PersonaPlateInfo` |
| `DELETE /api/personas/:id/plates/:plateId` | `personas.update` | — | 204 |
| `PUT /api/personas/:id/pin` | `personas.update` | `setPinSchema` | 204 |
| `DELETE /api/personas/:id/pin` | `personas.update` | — | 204 |
| `PUT /api/personas/:id/photo` | `personas.update` | сырое тело `image/jpeg` \| `image/png` | `PersonaPhotoInfo` |
| `DELETE /api/personas/:id/photo` | `personas.update` | — | 204 |
| `GET /api/personas/:id/photo` | `personas.view` | `photoVariantQuerySchema` (оригинал / превью) | файл или `X-Accel-Redirect` |
| `GET /api/personas/:id/history` | `personas.history` | `personaHistoryQuerySchema` (курсор) | `PersonaHistoryPage` |
| `POST /api/personas/bulk/preview` | `personas.bulk` | `bulkPreviewRequestSchema` | `BulkPreview` |
| `POST /api/personas/bulk/update` | `personas.bulk` | `bulkUpdateRequestSchema` | `BulkApplyResult` |
| `POST /api/personas/bulk/delete` | `personas.bulk` + `personas.delete` | `bulkDeleteRequestSchema` | `BulkApplyResult` |
| `GET /api/personas/:id/devices` | `personas.view` + `devices.view` | — | `PersonaDeviceSync[]` (контроллер в `devices/sync`) |
| `GET /api/personas/:id/work-schedules` | `workTime.view` | — | `WorkScheduleAssignments` — личные графики с даты и что действует сегодня (контроллер в `work-time`, шаг 150) |
| `PUT /api/personas/:id/work-schedules` | `workTime.manage` | `savePersonaWorkScheduleSchema` (`workScheduleId: null` — как у подразделения) | `WorkScheduleAssignments` |
| `DELETE /api/personas/:id/work-schedules/:validFrom` | `workTime.manage` | — | `WorkScheduleAssignments`; только ещё не вступившее |

## Где используется

- `devices`: `PersonasRepository`, `PersonaPinsRepository`, `PersonaCardsRepository` подключены провайдерами;
  `PhotoFiles` — для удаления фото после отказа терминала.
- `journal`, `photo-control`: ФИО по `persona_id`, включая удалённых.
- `work-time` (шаг 150): `findActiveNameAndDepartment` — назначения графика (удалённый — 404);
  `findDepartmentIdsByIdsIncludingDeleted` — текущее подразделение для `WorkScheduleResolver`.
- `reports`: сырой SQL берёт активных сотрудников только через `activePersonasSql()` из `personas.repository.ts`
  (шаг 145) — единственное место фильтра удалённых для отчётов.
- Клиент: `pages/personas*.tsx`, `pages/persona.tsx` (маршруты — `routes/`), `components/personas/**`. Карточка:
  слева данные сотрудника, справа пин-код, карты, автономера и (шаг 152, под `workTime.view` — без права блоков нет)
  «Рабочее время» — график и история назначений — и «Отсутствия» — до 5 текущих и ближайших на год вперёд; «Все
  отсутствия» ведёт на вкладку раздела с этим сотрудником (`components/work-time/PersonaWorkTimeBlocks.tsx`).

## Нагрузка (цели)

Список 5000 сотрудников < 50 мс; массовая операция над 1000 < 6 с — проверяется в `*.load.spec.ts`.
