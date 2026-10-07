# Модули auth, permissions, users — вход, права, операторы

`packages/server/src/modules/{auth,permissions,users}/`, `common/rate-limit/` · Каталог прав:
`shared/src/permissions/catalog.ts`

## Что делают

**auth** — вход и сессии.
- `AuthService.login`: rate limit по IP → `PasswordService` (единственная точка `Bun.password`) → строка `sessions`
  (хэш токена + `csrf_token`, TTL 24 ч) → cookie `Authorization` (HttpOnly, SameSite=Lax, Secure за HTTPS).
- `SessionGuard` — сессия из `SessionCacheService` (кэш в памяти), `request.user`.
- `CsrfGuard` — заголовок `x-csrf-token` и `Origin` (`ALLOWED_ORIGINS` + собственный Host). Логин помечен `@SkipCsrf`.
- `RateLimitService` (`common/rate-limit`): 5 попыток за 15 мин с IP; в development 50 в минуту. Источник — память,
  `login_attempts` — для восстановления после перезапуска.
- `trust proxy = loopback` (`app.setup.ts`): IP берётся из `X-Forwarded-For` только от nginx на той же машине.

**permissions** — эффективные права.
- Плоский список строк, без ролей. 23 права, у каждого `group`, `title`, `implies` (например, `personas.update` →
  `personas.view`).
- `PermissionsService.getEffectivePermissions(user)` (с кэшем, `invalidate(userId)`): `user_permissions` + раскрытие по `implies`; суперадмин — все права.
- `@RequirePermissions(...a)` — «И» (нужны все). `PermissionsGuard` без метаданных отказывает (403).

**users** — операторы.
- Создавать можно только с подмножеством своих прав.
- Суперадмин один (частичный unique-индекс), его нельзя удалить или отключить и нельзя менять его права; логин и
  пароль меняет только он сам (шаг 31, 6 инвариантов).
- Отключение, удаление или смена прав отзывают сессии через доменные события `user.deactivated` / `user.deleted` /
  `user.permissionsChanged` → сброс кэша сессий.

## Подключение guard'ов к маршруту

```ts
@Get()
@UseGuards(SessionGuard, PermissionsGuard)          // чтение
@RequirePermissions('positions.view')

@Post()
@UseGuards(SessionGuard, CsrfGuard, PermissionsGuard) // изменение
@RequirePermissions('positions.manage')
```

Порядок важен: `PermissionsGuard` и `CsrfGuard` читают `request.user`, его ставит `SessionGuard`.

## Права

| Группа | Права |
|---|---|
| Сотрудники | `personas.view`, `.create`, `.update`, `.delete`, `.bulk` (→ view+update), `.history` |
| Справочники | `positions.*`, `departments.*`, `schedules.*`, `accessGroups.*` — `view` / `manage` |
| Устройства | `devices.view`, `devices.manage`, `devices.control` (дверь) |
| Операторы | `users.view`, `.create`, `.update`, `.delete` |
| Журнал / охрана | `journal.view`, `photoControl.view` |

## API

| Метод и путь | Доступ | Вход | Ответ |
|---|---|---|---|
| `POST /api/auth/login` | — (без CSRF) | `loginRequestSchema` | `LoginResponse` (`csrfToken`) + cookie |
| `GET /api/auth/me` | сессия | — | `CurrentUser` (с эффективными правами) |
| `POST /api/auth/logout` | сессия + CSRF | — | 204 |
| `GET /api/auth/sessions` | сессия | — | `SessionInfo[]` своих сессий |
| `DELETE /api/auth/sessions/:id` | сессия + CSRF | — | 204 |
| `GET /api/users` | `users.view` | — | `UserListItem[]` |
| `GET /api/users/:id` | `users.view` | — | `UserDetail` |
| `POST /api/users` | `users.create` | `createUserSchema` | `UserDetail` |
| `PATCH /api/users/:id` | `users.update` | `updateUserSchema` | `UserDetail` |
| `POST /api/users/:id/password` | `users.update` | `changePasswordSchema` | 204 |
| `DELETE /api/users/:id` | `users.delete` | — | 204 |

## Где используется

- Все модули: `SessionGuard`, `CsrfGuard`, `PermissionsGuard` из `AuthModule` / `PermissionsModule`.
- `SseController` фильтрует события по правам соединения (`visibleEventTypes`).
- Клиент: `useCurrentUser`, `usePermission`, `<PermissionGate>`, `api/csrf.ts` (токен в `sessionStorage`).
