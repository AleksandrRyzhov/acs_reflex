# Модули auth, permissions, users — вход, права, операторы

`packages/server/src/modules/{auth,permissions,users}/`, `common/rate-limit/` · Каталог прав:
`shared/src/permissions/catalog.ts`

## Что делают

**auth** — вход и сессии.
- `AuthService.login`: rate limit по IP → `PasswordService` (единственная точка `Bun.password`) → строка `sessions`
  (хэш токена + `csrf_token`, TTL 24 ч) → cookie `Authorization` (HttpOnly, SameSite=Strict, Secure в production; `session-cookie.ts`).
- `SessionGuard` — сессия из `SessionCacheService` (кэш в памяти), `request.user`. `last_seen_at` пишется не чаще
  раза в 5 минут (`LAST_SEEN_WRITE_INTERVAL_MS`): иначе каждый запрос — запись на SD.
- Вход: пароль проверяется раньше признака «отключён» (статус без пароля не раскрывается); для несуществующего логина
  хэш тоже считается (`PasswordService.verifyAgainstNothing`) — время ответа не выдаёт, есть ли логин. Истёкшие сессии
  удаляются при входе, в «Моих сессиях» не показываются.
- `/auth/me` отдаёт и `csrfToken` сессии: токен у клиента только в памяти вкладки, открытая после входа или
  перезагруженная вкладка иначе не могла бы сохранять. CSRF-токен сравнивается за постоянное время.
- `CsrfGuard` — заголовок `x-csrf-token` и `Origin` (`ALLOWED_ORIGINS` + собственный Host); без сессии отказывает.
  Отказ по `Origin` — `auth.originNotAllowed` и строка в лог с обоими адресами; по токену — `auth.csrfTokenInvalid`.
  Свой Host узнаётся, только если прокси передаёт его как есть: nginx — `$http_host`, Vite — `changeOrigin: false`
  (иначе страница по адресу в сети, например с телефона, не сохраняет ничего; ADR-0045).
- `RateLimitService` (`common/rate-limit`): 5 **неудачных** попыток за 15 мин с IP (успешный вход лимит не тратит —
  пост с пересменкой, терминальный сервер, NAT); плюс 10 неудач одного логина за 15 мин с любых адресов — вход в
  учётку блокируется до конца окна, аудит `auth.accountLocked`. В development пределы ×10 и окно — минута. Источник — память,
  `login_attempts` — для восстановления после перезапуска.
- `trust proxy = loopback` (`app.setup.ts`): IP берётся из `X-Forwarded-For` только от nginx на той же машине.

**permissions** — эффективные права.
- Плоский список строк, без ролей. 23 права, у каждого `group`, `title`, `implies` (например, `personas.update` →
  `personas.view`).
- `PermissionsService.getEffectivePermissions(user)` (с кэшем, `invalidate(userId)`): `user_permissions` + раскрытие по `implies`; суперадмин — все права.
- `@RequirePermissions(...a)` — «И» (нужны все). `PermissionsGuard` без метаданных отказывает (403).

**users** — операторы.
- Создавать можно только с подмножеством своих прав. Менять, сбрасывать пароль, отключать и удалять — только
  оператора, чьи права не шире своих (`permission.targetExceedsOwn`): иначе `users.update` сбросил бы пароль более
  сильной учётке и вошёл под ней.
- Свой пароль — только с текущим (`POST /users/me/password`, меню пользователя), любому вошедшему; остальные его
  сессии закрываются, текущая остаётся. `POST /users/:id/password` на себя — `user.ownPasswordViaProfile`.
- Забытый пароль (в том числе главного администратора) — с консоли устройства: `users/cli/reset-password.ts`
  (тот же `passwordSchema`, все сессии оператора закрываются, аудит `user.passwordChanged` без оператора).
- Пароль: 8–128 символов, не из словаря частых паролей (`passwordSchema`).
- Суперадмин один (частичный unique-индекс), его нельзя удалить или отключить и нельзя менять его права; логин и
  пароль меняет только он сам (6 инвариантов суперадмина).
- Отключение, удаление или смена прав отзывают сессии через доменные события `user.deactivated` / `user.deleted` /
  `user.permissionsChanged` → сброс кэша сессий.

## Доступ к маршруту — закрыт по умолчанию

Глобальный `AccessGuard` (`modules/access/access.guard.ts`) на каждом запросе: `ActivationGuard` →
`@Public()`? → `SessionGuard` → `CsrfGuard` (POST/PUT/PATCH/DELETE) → `@RequireFeature()`? → `@SessionOnly()`? →
`PermissionsGuard`.
Маршрут объявляет ровно одно:

```ts
@Get()
@RequirePermissions('positions.view')     // обычный маршрут; CSRF на изменяющих — автоматически

@Get('me')
@SessionOnly()                            // любой вошедший оператор

@Post('login')
@Public()                                 // без сессии
```

Без объявления — 403. `@UseGuards` для доступа не пишется. Матричный тест
(`modules/access/access.matrix.e2e.spec.ts`) собирает все маршруты приложения и проверяет: одно объявление, закрытые
списки `@Public` и `@SessionOnly`, 401 без сессии, 403 без права, 403 без CSRF, пропуск с правом.

**Публичные маршруты** (закрытый список `PUBLIC_ROUTES` матричного теста): активация (`POST /activation`,
`/activation/replace`, `/activation/setup`, `GET /activation/status`), `POST /auth/login`, `GET /health` и проверка
подлинности документов отчётов — `GET /verify/:number`, `POST /verify` (ADR-0030, п. 7; лимит частоты по IP,
[reports.md](reports/pdf.md#документы-и-проверка)). Публичный `POST` CSRF не проверяет: `AccessGuard` выходит до сессии.

**Выключаемые функции** ([ADR-0052](../adr/0052-intercom-hidden-by-default.md)). `@RequireFeature('intercom')` на классе
контроллера — функция выключена в `.env` (`INTERCOM_ENABLED=false`) — 404 `feature.disabled` с `params: { feature }`.
Проверка — после сессии и CSRF, до `@SessionOnly` и прав: без сессии по-прежнему 401. Пометка не заменяет объявление
доступа; на `@Public` её быть не может (матричный тест). Какие функции включены — `serverFeatures(config)`
(`modules/access/features.ts`).

**`CurrentUser` из `GET /auth/me`:** `permissions` — эффективные права, отсортированные, **без прав выключенных
функций** (`withoutDisabledFeatures`; функцию права даёт `permissionFeature` из `shared/permissions/catalog.ts` — по
группе каталога), и у суперадмина тоже; `features: Features` (`{ intercom: boolean }`) — что включено на сервере.
В БД права не меняются, `PermissionsGuard` их не фильтрует: маршруты функции закрыты `@RequireFeature`.
Подразумеваемые права других групп (`devices.view` от `intercom.use`) остаются.

## Права

| Группа | Права |
|---|---|
| Сотрудники | `personas.view`, `.create`, `.update`, `.delete`, `.bulk` (→ view+update), `.history` |
| Справочники | `positions.*`, `departments.*`, `schedules.*`, `accessGroups.*` — `view` / `manage` |
| Устройства | `devices.view`, `devices.manage`, `devices.control` (дверь) |
| Операторы | `users.view`, `.create`, `.update`, `.delete` |
| Журнал / охрана | `journal.view`, `photoControl.view` |
| Отчёты | `reports.view` — отчёты о проходах, присутствии, нарушениях, посещаемости, эвакуации (`GET /api/reports/*`) и их выгрузка в PDF (`POST /api/reports/*/pdf`, открыта в ограниченном режиме лицензии); не требует `personas.view` (ADR-0029, п. 6). `reports.timesheet` (→ view) — «Табель», «Табель по дням» и «Опоздания и ранние уходы» (`GET/POST /api/reports/timesheet*`, `/lateness*`); «Не пришли сегодня», «Нарушения» и «Посещаемость подразделений» — под `reports.view`: «Нарушения» нужны охране без доступа к табелям (разделы «Работа в выходные» и «Дни без выхода» в них видны тоже) |
| Рабочее время | `workTime.view` — графики работы (позже праздники, назначения, отсутствия); `workTime.manage` (→ view) — их изменение (ADR-0031, п. 8). Табель и опоздания — не здесь: `reports.timesheet` (группа «Отчёты») |
| Система | `system.view` — раздел «Система» (`GET /api/system`: версия, лицензия, часы и пояс сервера, ключ подписи документов `reportSigningKey`), сроки хранения (`GET /api/storage/settings`). `system.storage` (→ view) — «Хранение данных и архив событий»: менять сроки хранения файлов (`PUT /api/storage/settings`) и переносить месяцы журнала в архив и обратно ([ADR-0047](../adr/0047-storage-retention-and-events-archive.md), п. 5; [storage](storage.md)) |
| Рассылки | `notifications.view`, `notifications.manage` (→ view) — Telegram-бот ([notifications](notifications.md)) |
| Домофония | `intercom.use` (→ `devices.view`) — видео и звук терминала (`GET /api/intercom/:deviceId/media`), разговор с терминалом; дверь из разговора — `devices.control`. `intercom.manage` (→ `users.view`, `devices.view`) — справочник номеров и кнопка «Центр»; быть адресатом права не требует ([intercom](intercom/numbers.md#справочник-номеров)) |

## API

| Метод и путь | Доступ | Вход | Ответ |
|---|---|---|---|
| `POST /api/auth/login` | `@Public` | `loginRequestSchema` | `LoginResponse` (`csrfToken`) + cookie |
| `GET /api/auth/me` | сессия | — | `CurrentUser` (с эффективными правами без выключенных функций и `features`) |
| `GET /api/auth/clock` | сессия | — | `ServerClock` — время сервера для баннера расхождения часов (> 5 мин); публично не отдаётся (ADR-0014) |
| `POST /api/auth/logout` | сессия + CSRF | — | 204 |
| `GET /api/auth/sessions` | сессия | — | `SessionInfo[]` своих сессий |
| `DELETE /api/auth/sessions/:id` | сессия + CSRF | — | 204 |
| `GET /api/users` | `users.view` | — | `UserListItem[]` |
| `GET /api/users/:id` | `users.view` | — | `UserDetail` |
| `POST /api/users` | `users.create` | `createUserSchema` | `UserDetail` |
| `PATCH /api/users/:id` | `users.update` | `updateUserSchema` | `UserDetail` |
| `POST /api/users/me/password` | сессия + CSRF | `changeOwnPasswordSchema` (текущий + новый) | 204 |
| `POST /api/users/:id/password` | `users.update` | `changePasswordSchema` | 204 |
| `DELETE /api/users/:id` | `users.delete` | — | 204 |

## Где используется

- Все модули: `SessionGuard`, `CsrfGuard`, `PermissionsGuard` из `AuthModule` / `PermissionsModule`.
- `SseController` фильтрует события по правам соединения (`visibleEventTypes`).
- Клиент: `useCurrentUser`, `usePermission`, `<PermissionGate>`, `api/csrf.ts` (токен и id пользователя — в памяти
  вкладки); `api/client.ts` на `auth.csrfTokenInvalid` повторяет запрос один раз со свежим токеном того же пользователя.
