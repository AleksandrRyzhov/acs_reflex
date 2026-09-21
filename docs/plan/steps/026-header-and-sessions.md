# Шаг 26. Шапка приложения и список сессий

**Фаза:** C · **Зависит от:** [25] · **Тип:** UI

## Цель

Дать оператору выйти из системы и увидеть свои активные сессии. Завершает фазу C: после этого шага аутентификация закрыта целиком.

## Контекст

Шаг 25 добавил `AuthController` (`/auth/login`, `/auth/me`, `/auth/logout`) и страницу `/login`. Шапка сейчас — статичная строка с названием организации в [root.tsx](../../../packages/client/src/routes/root.tsx). Модель `Session` уже существует в [schema.prisma](../../../packages/server/prisma/schema.prisma) (id, userId, tokenHash, csrfToken, userAgent, ipAddress, createdAt, lastSeenAt, expiresAt) — новых полей она не требует.

Эталон структуры серверного модуля и клиентского запроса — `_PATTERNS.md`, эталон формы — [LoginForm.tsx](../../../packages/client/src/components/auth/LoginForm.tsx).

## Что сделать

### 1. Сервер: эндпоинты сессий

В `AuthController` ([auth.controller.ts](../../../packages/server/src/modules/auth/auth.controller.ts)) или отдельном `SessionsController` — на усмотрение, но не дублируй `AuthModule`:

- `GET /auth/sessions` — список сессий текущего пользователя (`@UseGuards(SessionGuard)`), отсортированный по `lastSeenAt` убыванию. Отдавать: `id`, `userAgent`, `ipAddress`, `createdAt`, `lastSeenAt`, `expiresAt`, `current: boolean` (совпадает ли с сессией из cookie запроса). **Не отдавать `tokenHash` и `csrfToken`.**
- `DELETE /auth/sessions/:id` — закрыть чужую (в смысле «другую свою», не другого пользователя) сессию по её `id`, `@UseGuards(SessionGuard, CsrfGuard)`. Проверить, что сессия принадлежит `request.user` — иначе `AppException` с новым кодом (см. п. 3). Закрытие текущей сессии этим методом запрещено — для этого уже есть `/auth/logout`; verify по `id !== request.session.id` (для этого `SessionGuard` должен положить в `request` не только `user`, но и `session` — сейчас кладёт только `user`, проверь [session.guard.ts](../../../packages/server/src/modules/auth/session.guard.ts) и расширь при необходимости).

Метод в `AuthService` или новом `SessionsService` — реши по объёму, но бизнес-логику (выборка, проверка владения) не клади в контроллер.

### 2. Новый код ошибки

`shared/src/errors/codes.ts`:

```ts
'auth.sessionNotOwned': {
  status: ErrorStatus.forbidden,
  template: 'Сессия принадлежит другому пользователю',
},
```

### 3. Shared: тип и схема

`shared/src/schemas/auth.ts` — добавить рядом с `CurrentUser`:

```ts
export interface SessionInfo {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}
```

### 4. Клиент: шапка приложения

В `root.tsx` заменить статичную шапку на `AppShell.Header` с:

- названием организации (уже есть);
- именем текущего пользователя (`currentUser.data.displayName`) через `Menu` (Mantine) с пунктами «Мои сессии» (переход на новую страницу, см. п. 5) и «Выйти»;
- «Выйти» — `useMutation` с `authApi.logout()`, по успеху: `csrfStorage.clear()`, `queryClient.invalidateQueries({ queryKey: CURRENT_USER_KEY })` (редирект на `/login` подхватит существующий эффект в `root.tsx` — новый код для этого не нужен), уведомление `notify.info('Вы вышли из системы')`.

Шапка должна показываться только когда `stage === 'ready' && isAuthenticated` — на `/login` её быть не должно (сейчас `Outlet` рендерится всегда внутри `AppShell`; на `/login` шапка не нужна вовсе, продумай, как её скрыть без дублирования разметки — например, вынести `AppShell` целиком под условие «авторизован», а для `/login` рендерить только `Outlet`).

### 5. Клиент: страница списка сессий

`packages/client/src/routes/sessions.tsx`, маршрут `/sessions`:

- `useQuery` на `GET /auth/sessions` (`authApi.sessions()` — добавь в `api/auth.ts`);
- таблица (Mantine `Table`): устройство/браузер (userAgent как есть — парсинг User-Agent не делать, это отдельная задача не по плану), IP, последняя активность, дата входа, бэйдж «Эта сессия» на текущей;
- кнопка «Завершить» на каждой строке кроме текущей — `useMutation` на `DELETE /auth/sessions/:id`, по успеху `invalidateQueries` на список сессий.

### 6. Тесты

- e2e (по образцу [auth.controller.e2e.spec.ts](../../../packages/server/src/modules/auth/auth.controller.e2e.spec.ts)): список отдаёт только свои сессии и помечает текущую; закрытие чужой сессии (другого пользователя) → `auth.sessionNotOwned`; закрытие несуществующего id → подходящая ошибка (реши по паттерну — скорее всего 404, заведи код если его ещё нет); закрытие текущей сессии через `DELETE /auth/sessions/:id` запрещено.
- Не тестировать рендер Mantine-компонентов — только серверный контракт (проект не настраивает клиентские UI-тесты, это осознанный пробел, см. `_PATTERNS.md`).

## Ограничения

- Никаких новых зависимостей (парсинг User-Agent, если аж очень хочется покрасивее — не в этом шаге).
- Логика владения сессией — на сервере; клиент не решает, чья это сессия.
- Пин-коды тут ни при чём, но общее правило проекта: ничего чувствительного (tokenHash, csrfToken чужих сессий) не должно уходить в тело ответа `/auth/sessions`.

## Паттерны

- Контроллер/сервис — по образцу `AuthController`/`AuthService`.
- Запросы с клиента — `useQuery`/`useMutation` + `api.get`/`api.delete`, как в `_PATTERNS.md`.
- Ошибки — `AppException` с кодом из registry, никакого голого `throw`.

## После

- `bun test` (зелёные)
- `bun run typecheck` (зелёные)
- Обновить `docs/plan/PROGRESS.md` (отметить `[x]` на шаге 26 — это закрывает фазу C)
- Визуально проверить в браузере: шапка с именем и меню, список сессий, выход из системы с другой вкладки/сессии
- Коммит на русском с атрибуцией

## Примечание

Это последний шаг фазы C. После него фаза D (права) может полагаться на то, что `request.user` в `SessionGuard` — рабочий, проверенный конец цепочки логина.
