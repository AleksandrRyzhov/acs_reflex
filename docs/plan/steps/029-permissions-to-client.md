# Шаг 29. Отдача прав клиенту, PermissionGate

**Фаза:** D · **Зависит от:** [28] · **Тип:** UI

## Цель

Клиент должен знать, что оператору разрешено, чтобы скрывать недоступные разделы и дизейблить кнопки. После этого шага у интерфейса появляется единый механизм проверки прав — им будут пользоваться все экраны фаз F–H.

## Контекст

Шаг 27 дал [`PERMISSION_CATALOG`](../../../packages/shared/src/permissions/catalog.ts) с группами, заголовками и `implies`, функцию `expandPermissions` и тип `Permission`. Шаг 28 — [`PermissionsService.getEffectivePermissions(user)`](../../../packages/server/src/modules/permissions/permissions.service.ts), который уже раскрывает `implies` и кэширует результат на 5 минут; суперадмин получает весь каталог без запроса в БД.

На клиенте есть [`useCurrentUser`](../../../packages/client/src/hooks/useCurrentUser.ts) — `useQuery` на `GET /auth/me` с ключом `CURRENT_USER_KEY`, `staleTime` 5 минут и `retry: false`. Тип ответа — `CurrentUser` в [`shared/src/schemas/auth.ts`](../../../packages/shared/src/schemas/auth.ts): `id`, `login`, `displayName`, `isSuperadmin`.

[`root.tsx`](../../../packages/client/src/routes/root.tsx) уже разводит этапы `activation` / `setup` / `ready` и держит шапку с `UserMenu`.

## Что сделать

### 1. Сервер: права в ответе `/auth/me`

Расширь `CurrentUser` полем `permissions: Permission[]` и заполняй его в [`AuthController.me`](../../../packages/server/src/modules/auth/auth.controller.ts#L66) из `PermissionsService.getEffectivePermissions`. Метод станет асинхронным — `AuthModule` должен импортировать `PermissionsModule`.

Отдельный эндпоинт `GET /permissions/my` **не заводи**: права и личность пользователя всегда нужны вместе, а два запроса означали бы два разных момента времени и окно, в котором клиент знает пользователя, но не знает его прав.

Отдавай **эффективные** права (уже раскрытые по `implies`), а не сырые строки из `user_permissions`. Клиент не должен повторять логику раскрытия — иначе она разойдётся с серверной.

Порядок в массиве сделай стабильным (сортируй), иначе TanStack Query будет считать ответ изменившимся при каждом запросе.

### 2. Shared: каталог для UI

В [`catalog.ts`](../../../packages/shared/src/permissions/catalog.ts) добавь хелпер, отдающий права, сгруппированные по `PERMISSION_GROUPS`, — он понадобится и здесь (для отладочного вывода), и на шаге 32 (чекбоксы прав в форме пользователя). Не откладывай до 32: место ему в каталоге, а не в компоненте.

Ничего нового в `PERMISSION_CATALOG` не добавляй — набор прав зафиксирован на шаге 27.

### 3. Клиент: `usePermission`

`packages/client/src/hooks/usePermission.ts`:

```ts
export function usePermission(permission: Permission): boolean;
export function usePermissions(): ReadonlySet<Permission>;
```

Источник — `useCurrentUser()`. Пока данных нет (`isPending`) — возвращай `false`: интерфейс, мигающий кнопкой, которая тут же исчезает, хуже, чем появляющаяся с задержкой.

Суперадмин специально обрабатываться **не должен**: сервер уже прислал ему весь каталог. Проверка `isSuperadmin` на клиенте была бы вторым источником правды.

### 4. Клиент: `<PermissionGate>`

`packages/client/src/components/PermissionGate.tsx`:

```tsx
<PermissionGate permission="users.view">
  <UsersTable />
</PermissionGate>

<PermissionGate permission="users.create" fallback={<Tooltip .../>}>
  <Button>Создать</Button>
</PermissionGate>
```

- `permission` — одно право или массив (нужны **все**, как в `@RequirePermissions`; семантика двух механизмов обязана совпадать);
- `fallback` — необязательный; по умолчанию не рендерит ничего.

Комментарием зафиксируй: **клиентская проверка — это UX, а не безопасность.** Сервер проверяет всегда; гейт лишь избавляет оператора от кнопок, которые всё равно дали бы 403.

### 5. Клиент: сброс прав при смене сессии

При логауте и логине `CURRENT_USER_KEY` уже инвалидируется ([`root.tsx:146`](../../../packages/client/src/routes/root.tsx#L146)) — права приедут вместе с пользователем, отдельного кода не нужно. Проверь, что это действительно так, и если `staleTime: 5 * 60 * 1000` в `useCurrentUser` может отдать права предыдущего пользователя из кэша — почини именно это место, а не добавляй второй запрос.

### 6. Тесты

- e2e (образец — [`auth.controller.e2e.spec.ts`](../../../packages/server/src/modules/auth/auth.controller.e2e.spec.ts)): `/auth/me` отдаёт права оператора; право, выданное через `implies`, присутствует в ответе; суперадмин получает весь каталог; у оператора без прав массив пустой, а не отсутствует.
- unit на хелпер группировки в `shared` (рядом с [`catalog.spec.ts`](../../../packages/shared/src/permissions/catalog.spec.ts)): каждая группа каталога представлена, ни одно право не потеряно и не продублировано.
- Рендер Mantine-компонентов не тестируем — клиентских UI-тестов в проекте нет осознанно (см. `_PATTERNS.md`).

## Ограничения

- Не строить навигацию и меню разделов: разделов пока нет, первый появится на шаге 45. Здесь только механизм.
- Не добавлять `@RequirePermissions` на `/auth/*` — см. ограничения шага 28.
- Не делать CRUD пользователей: это шаг 30.
- Никаких новых зависимостей.

## Паттерны

- Запросы с клиента — только TanStack Query, см. `_PATTERNS.md`.
- Типы, общие для сторон, — в `shared`, не дублировать.
- Русские строки — только в `shared/src/messages/`, не в компонентах.

## После

- `bun test` (зелёные)
- `bun run typecheck` (зелёные)
- Визуально: войти суперадмином и оператором с урезанными правами, убедиться, что гейт скрывает обёрнутый элемент (временно оберни что-нибудь в шапке — и убери перед коммитом)
- Отметить `[x]` на шаге 29 в [PROGRESS.md](../PROGRESS.md)
- Коммит на русском с атрибуцией

## Примечание

`permissions` в `/auth/me` кэшируются на клиенте на 5 минут, как и на сервере. Мгновенный отзыв прав появится на шаге 39 через SSE-инвалидацию — до тех пор задержка до 5 минут ожидаема и не является дефектом.
