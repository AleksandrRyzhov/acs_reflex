# Шаг 28. PermissionsGuard и декоратор

**Фаза:** D · **Зависит от:** [27] · **Тип:** серверный

## Цель

Дать эндпоинтам способ объявить требуемые права и научить сервер их проверять. После этого шага у каждого защищённого маршрута есть машинно-читаемое объявление прав — на него обопрутся шаг 29 (отдача прав клиенту) и матричный тест шага 79.

## Контекст

Шаг 27 дал [`PermissionsService`](../../../packages/server/src/modules/permissions/permissions.service.ts) с методами `getEffectivePermissions(user)`, `has(user, permission)` и `invalidate(userId)`. Права раскрываются по `implies` и кэшируются на 5 минут; суперадмин получает весь каталог без запроса в БД.

[`SessionGuard`](../../../packages/server/src/modules/auth/session.guard.ts) кладёт в запрос `user` и `session` (тип `AuthenticatedRequest`). [`CsrfGuard`](../../../packages/server/src/modules/auth/csrf.guard.ts) — готовый образец guard-а, читающего метаданные через `Reflector.getAllAndOverride` (см. `SKIP_CSRF` и `skip-csrf.decorator.ts` (удалён: доступ теперь объявляют `@Public`/`@SessionOnly`, см. `modules/access/`)). Порядок guard-ов в `@UseGuards` — это порядок выполнения, см. [`auth.controller.ts:97`](../../../packages/server/src/modules/auth/auth.controller.ts#L97).

Код ошибки `permission.denied` (403, «Недостаточно прав для выполнения операции») уже есть в [`codes.ts`](../../../packages/shared/src/errors/codes.ts) — новых кодов не нужно.

Сейчас в проекте нет ни одного эндпоинта с правами: `/auth/*` и `/health` доступны любой действующей сессии, `/activation/*` — вообще без неё. Это нормально и менять не нужно (см. «Ограничения»).

## Что сделать

### 1. Декоратор `@RequirePermissions`

`packages/server/src/modules/permissions/require-permissions.decorator.ts`, по образцу `skip-csrf.decorator.ts`:

```ts
export const REQUIRE_PERMISSIONS = 'requirePermissions';
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(REQUIRE_PERMISSIONS, permissions);
```

Аргументы типизируй как `Permission` из `shared`, а не `string`: опечатка в названии права должна падать на компиляции, а не на матричном тесте.

Несколько прав в одном декораторе означают **И** (нужны все). Вариант «любое из» не нужен — в плане нет ни одного такого эндпоинта, а неявная семантика опаснее её отсутствия. Задокументируй это решение комментарием в декораторе.

### 2. `PermissionsGuard`

`packages/server/src/modules/permissions/permissions.guard.ts`:

- читает метаданные через `reflector.getAllAndOverride(REQUIRE_PERMISSIONS, [handler, class])` — декоратор должен работать и на методе, и на контроллере целиком;
- если метаданных нет — **бросает** `permission.denied`, а не пропускает запрос. Guard применяется точечно, и его наличие без `@RequirePermissions` означает ошибку разработчика: пропускать такой запрос — значит молча открыть эндпоинт. Проверь это отдельным тестом;
- если `request.user` не установлен — `auth.sessionExpired`: `PermissionsGuard` работает только вслед за `SessionGuard`, порядок `@UseGuards(SessionGuard, PermissionsGuard)` обязателен. (Сравни с `CsrfGuard`, который в этой ситуации пропускает запрос — там это осознанно, потому что он вешается и на эндпоинты без сессии; здесь наоборот.)
- права берёт из `PermissionsService.getEffectivePermissions`, требует, чтобы присутствовали **все** перечисленные;
- при нехватке — `AppException('permission.denied')`. В `params` **не клади** список недостающих прав: это подсказка атакующему о структуре системы, а оператору она ничего не даёт — он всё равно не может выдать их себе сам.

Зарегистрируй guard в [`permissions.module.ts`](../../../packages/server/src/modules/permissions/permissions.module.ts) и экспортируй — его будут импортировать модули фазы F.

Глобально guard **не** регистрируй: часть эндпоинтов (логин, health, активация) правами не закрывается, и глобальный guard потребовал бы декоратора-исключения на каждом из них — лишняя поверхность для ошибки.

### 3. Тесты

`permissions.guard.spec.ts` — unit, с поддельным `ExecutionContext` (как в [`csrf.guard.spec.ts`](../../../packages/server/src/modules/auth/csrf.guard.spec.ts)), `PermissionsService` можно подменить заглушкой, тут БД не нужна:

- пользователь со всеми требуемыми правами проходит;
- при нехватке хотя бы одного из нескольких — `permission.denied` со статусом 403;
- право, выданное через `implies`, засчитывается (оператор с `personas.bulk` проходит проверку на `personas.view`);
- суперадмин проходит любую проверку;
- эндпоинт без `@RequirePermissions` → `permission.denied` (см. выше);
- запрос без `request.user` → `auth.sessionExpired`;
- декоратор на классе действует на методы; декоратор на методе перекрывает классовый.

Добавь и e2e-проверку на реальном маршруте — по образцу [`auth.controller.e2e.spec.ts`](../../../packages/server/src/modules/auth/auth.controller.e2e.spec.ts). Постоянного эндпоинта под это в проекте пока нет, поэтому заведи тестовый контроллер **внутри спеки** (не в `src/modules/`): два маршрута, закрытых разными правами. Проверь 403 без права и 200 с правом, включая выдачу права через `implies`. Тестовый контроллер не должен попадать в `AppModule`.

## Ограничения

- Не добавляй `@RequirePermissions` на существующие эндпоинты `/auth/*` и `/health`: они защищаются сессией, а не правами. Оператор без единого права обязан иметь возможность войти, увидеть себя и выйти.
- Не трогай клиент: отдача прав и `PermissionGate` — шаг 29.
- Не пиши матричный тест прав: это шаг 79, и до фазы F ему нечего проверять.
- Никаких новых зависимостей.
- Список недостающих прав не уходит в ответ.

## Паттерны

- Guard и декоратор метаданных — по образцу `CsrfGuard` / `SkipCsrf`.
- Ошибки — `AppException` с кодами из реестра; голый `throw` запрещён.
- Структура модуля и тестов — [`_PATTERNS.md`](../../PATTERNS.md).

## После

- `bun test` (зелёные)
- `bun run typecheck` (зелёные)
- Отметить `[x]` на шаге 28 в [PROGRESS.md](../PROGRESS.md)
- Коммит на русском с атрибуцией

## Примечание

Визуальной проверки шаг не требует. Первый видимый результат фазы D — шаг 29, где права начнут приезжать на клиент и скрывать недоступные разделы.
