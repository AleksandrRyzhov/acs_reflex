# Шаг 54. AccessGroups: модель и CRUD

**Фаза:** F · **Зависит от:** [51] · **Тип:** серверный

## Цель

Группа доступа отвечает на вопрос «куда и когда»: это набор пар «устройство + расписание». Сотрудник получает доступ через группу (шаг 57). Этот шаг — CRUD групп вместе с составом. Лимит в 128 групп — на шаге 55.

## Контекст

**Модели уже есть** ([`schema.prisma`](../../../packages/server/prisma/schema.prisma)):

- `AccessGroup` — `name @unique`, `description?`;
- `AccessGroupItem` — `accessGroupId` (`Cascade`), `deviceId` (`Restrict`), `scheduleId` (`Restrict`), `@@unique([accessGroupId, deviceId])`: устройство встречается в группе не больше одного раза.

Сидирование создаёт группу «Всегда» без устройств. Права `accessGroups.view` / `accessGroups.manage`, события `accessGroup.*` и `AuditTarget.accessGroup` уже есть.

Шаги 44 и 51 уже запрещают удалять устройство и расписание, входящие в группу (`device.inUse`, `schedule.inUse`). Их тесты создавали группы напрямую через Prisma, теперь это можно проверить через API.

**Проблема прав в форме.** Чтобы собрать состав группы, форме нужны списки устройств и расписаний. Но у оператора с `accessGroups.manage` может не быть `devices.view` и `schedules.view`. Тогда `GET /devices` ответит ему 403, и форма не заработает. Решение: **справочные данные для формы отдаёт модуль-потребитель под своим правом** — `GET /access-groups/reference` под `accessGroups.view`, только `id` и `name`. Тот же приём будет у сотрудников (шаг 58).

## Что сделать

### 1. Shared

`shared/src/schemas/access-group.ts`:

```ts
export const accessGroupItemSchema = z.object({ deviceId: entityIdSchema, scheduleId: entityIdSchema });

export const saveAccessGroupSchema = z.object({
  name: directoryNameSchema,
  description: z.string().trim().max(500).nullish().transform((v) => v || null),
  items: z.array(accessGroupItemSchema).max(200),
}).superRefine(/* повтор deviceId → issue на items.<i>.deviceId: «Устройство уже есть в группе» */);
```

Типы:

- `AccessGroupListItem { id, name, description, itemCount, updatedAt }`;
- `AccessGroupDetail { id, name, description, items: Array<{ deviceId, deviceName, scheduleId, scheduleName }>, createdAt, updatedAt }`, элементы отсортированы по имени устройства;
- `AccessGroupReference { devices: Array<{ id, name }>, schedules: Array<{ id, name }> }`.

Коды:

| Код | Статус | Шаблон |
|---|---|---|
| `accessGroup.nameTaken` | 409 | `Группа доступа «{name}» уже есть` (+ `fieldErrors.name`) |
| `accessGroup.itemReferenceMissing` | 422 | `Устройство или расписание не найдено — обновите страницу` |

### 2. Модуль `modules/access-groups/`

| Метод | Путь | Право |
|---|---|---|
| GET | `/access-groups` | `accessGroups.view` |
| GET | `/access-groups/reference` | `accessGroups.view` |
| GET | `/access-groups/:id` | `accessGroups.view` |
| POST | `/access-groups` | `accessGroups.manage` |
| PUT | `/access-groups/:id` | `accessGroups.manage` |
| DELETE | `/access-groups/:id` | `accessGroups.manage` |

**Объявляй `/reference` в контроллере раньше `/:id`.** Express сопоставляет маршруты в порядке объявления, и `:id` с проверкой UUID ответит на `reference` ошибкой 400.

Для `reference` модулю нужны устройства и расписания. Импортируй `DevicesModule` и `SchedulesModule` (экспортируй из них репозитории), а не пиши запросы к чужим таблицам в своём репозитории.

**Сохранение.** Создание и изменение — одна логика, в одной транзакции:

1. При изменении — сначала `update` самой группы: это блокировка строки, как у расписаний на шаге 51.
2. Проверка ссылок: устройства и расписания из `items` загрузи одним запросом на каждую таблицу. На каждую отсутствующую ссылку — `accessGroup.itemReferenceMissing` с `fieldErrors['items.<i>.deviceId']` или `fieldErrors['items.<i>.scheduleId']`.
3. `deleteMany` элементов, затем `createMany` новых.
4. Событие `accessGroup.created` или `accessGroup.updated`.

Перехват вокруг транзакции:

- `P2002` по имени → `accessGroup.nameTaken`;
- `P2003` (устройство удалили между проверкой и вставкой) → `accessGroup.itemReferenceMissing` без `fieldErrors`.

Какое ограничение нарушено, определяй хелпером `violatedConstraint` из шага 44.

Если ничего не изменилось (сравнивай наборы пар), ничего не записывай и событие не создавай.

**Удаление.** Сначала событие, потом удаление; элементы удалятся каскадом. Сотрудников, которые ссылаются на группу, пока нет — это правило появится на шаге 57.

### 3. Тесты

Интеграционные и e2e:

- создание с составом; `GET /:id` отдаёт имена устройств и расписаний;
- устройство повторяется в составе → 400, `fieldErrors['items.1.deviceId']`;
- несуществующее устройство → 422 `accessGroup.itemReferenceMissing` с `fieldErrors` на нужный элемент;
- изменение заменяет состав целиком; сохранение без изменений не пишет событие;
- `accessGroup.nameTaken`;
- **«устройство из группы нельзя удалить»** и **«расписание из группы нельзя удалить»** — теперь через API групп;
- **`/reference` доступен оператору только с `accessGroups.view`**, без `devices.view` и `schedules.view`; этому же оператору `GET /devices` отвечает 403;
- `GET /access-groups/reference` отвечает 200, а не 400 (маршрут не перекрыт `:id`);
- каждый эндпоинт без права → 403.

## Ограничения

- Лимит 128 и `slot` — шаг 55.
- В `/reference` не отдавать ничего, кроме `id` и `name`.
- Не добавлять к элементу группы собственное расписание «по умолчанию», исключения, праздники — этого нет в плане.
- Никаких новых зависимостей.

## Паттерны

- Модуль — по образцу `modules/devices/`; вложенный состав заменяется целиком под блокировкой (шаг 51).
- Данные другого модуля — через его экспортированный репозиторий, а не запросом к чужой таблице.

## После

- `bun run test`, `bun run typecheck` (зелёные)
- Отметить `[x]` на шаге 54 в [PROGRESS.md](../PROGRESS.md)
- Коммит на русском с атрибуцией

## Примечание

Эндпоинт `/reference` выглядит как дубль `/devices` и `/schedules`, но это не так. Он отвечает на вопрос «что можно выбрать в этой форме» — под правом этой формы. Без него набор прав «управляет группами, но не видит справочник устройств» формально разрешён, а на деле не работает.
