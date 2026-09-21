# Шаг 27. Реестр permissions в shared

**Фаза:** D · **Зависит от:** [19, 26] · **Тип:** серверный

## Цель

Сделать реестр прав рабочим и проверенным: покрыть его тестами инвариантов и дать серверу единственный способ узнать эффективные права пользователя. Шаг 28 (`PermissionsGuard`) и шаг 30 (проверка подмножества прав при создании пользователей) опираются именно на это.

## Контекст

Каталог [catalog.ts](../../../packages/shared/src/permissions/catalog.ts) был написан авансом на шаге 11 — под сидирование и под будущие модули. Сейчас он **не используется нигде**: ни одного импорта за пределами самого файла, ни одного теста.

Что в нём уже есть: `PERMISSION_GROUPS`, `PERMISSION_CATALOG` (право → группа, заголовок, `implies`), `Permission`, `ALL_PERMISSIONS`, `expandPermissions`, `isPermission`, `findExcessPermissions`. Экспортируется из [index.ts](../../../packages/shared/src/index.ts).

Что уже готово в БД ([schema.prisma](../../../packages/server/prisma/schema.prisma)): модель `UserPermission(userId, permission)` с составным PK и каскадом по пользователю. Суперадмин строк в ней **не имеет** — у него все права всегда, см. комментарий в [activation.seed.ts](../../../packages/server/src/modules/license/activation.seed.ts#L53-L55).

Коды ошибок `permission.denied`, `permission.notSubset`, `permission.superadminProtected` уже в [codes.ts](../../../packages/shared/src/errors/codes.ts) — новых не нужно.

`SessionGuard` кладёт в запрос `user` и `session` ([session.guard.ts](../../../packages/server/src/modules/auth/session.guard.ts#L55-L56)), но не права.

## Что сделать

### 1. Тесты каталога прав (unit, в shared)

`packages/shared/src/permissions/catalog.spec.ts` — по образцу [errors.spec.ts](../../../packages/shared/src/errors/errors.spec.ts).

Инварианты каталога:

- каждое право принадлежит существующей группе из `PERMISSION_GROUPS`;
- у каждого права непустой русский `title`;
- ключи следуют формату `группа.действие` в camelCase, и префикс ключа совпадает с его `group` (`users.create` не может лежать в группе `personas`);
- каждое право из `implies` существует в каталоге;
- в `implies` нет ссылки права на само себя;
- граф `implies` ациклический (обход с пометкой «в процессе обхода»);
- каждая группа из `PERMISSION_GROUPS` содержит хотя бы одно право — пустая группа означала бы пустой раздел в UI на шаге 29.

`expandPermissions`:

- раскрывает транзитивно (`personas.bulk` → `personas.update` → `personas.view`);
- игнорирует неизвестные строки, не падая: в БД могло остаться право, выпиленное из каталога при обновлении версии;
- на пустом входе даёт пустой набор.

`findExcessPermissions`:

- возвращает именно те права, которых нет у выдающего, включая раскрытые по `implies` (выдача `personas.update` оператором без `personas.view` — превышение, потому что `view` подразумевается);
- пустой массив, когда выдаваемое — подмножество имеющегося.

### 2. Сервер: модуль permissions

Новый модуль `packages/server/src/modules/permissions/` по структуре из `_PATTERNS.md`:

```
permissions.service.ts    чтение эффективных прав пользователя
permissions.module.ts     сборка, экспорт сервиса
permissions.service.spec.ts
```

`PermissionsService`:

- `getEffectivePermissions(user: User): Promise<ReadonlySet<Permission>>` — для суперадмина возвращает `new Set(ALL_PERMISSIONS)` **без запроса в БД** (у него нет строк в `user_permissions`, и поход туда был бы лишней записью на SD-карту при каждом запросе); для остальных читает `user_permissions` и прогоняет через `expandPermissions`;
- `has(user, permission)` — удобная обёртка, ею будет пользоваться guard шага 28;
- кэш в памяти с TTL, по образцу [session-cache.service.ts](../../../packages/server/src/modules/auth/session-cache.service.ts): права читаются на каждый защищённый запрос, а меняются редко. TTL возьми тот же, 5 минут, константой рядом с кодом и с комментарием.
- `invalidate(userId)` — сброс кэша одного пользователя. Вызывать его пока неоткуда (смена прав появится на шаге 30), но метод нужен сразу: без него кэш нельзя будет сбросить, а мгновенный отзыв прав — заявленная причина, по которой в проекте серверные сессии, а не JWT (см. [README плана](../README.md), таблица решений).

Не добавляй `PermissionsGuard`, декоратор `@RequirePermissions` и отдачу прав клиенту — это шаги 28 и 29.

Модуль подключить в [app.module.ts](../../../packages/server/src/app.module.ts).

### 3. Тесты сервиса (integration, реальная БД)

`permissions.service.spec.ts` — по образцу [session-cache.service.spec.ts](../../../packages/server/src/modules/auth/session-cache.service.spec.ts), Prisma не мокать:

- обычный пользователь получает ровно свои права плюс раскрытые по `implies`;
- суперадмин получает все права каталога, **не имея ни одной строки** в `user_permissions`;
- удаление пользователя каскадом удаляет его права (инвариант схемы — отдельный именованный тест);
- `invalidate` заставляет сервис перечитать права: выдали право в обход сервиса → до `invalidate` старый набор, после — новый;
- строка в БД, отсутствующая в каталоге, не ломает выдачу и не попадает в результат.

## Ограничения

- Реестр прав живёт **только** в `shared`. Никаких вторых списков на сервере или клиенте — матричный тест шага 79 сверяется с ним.
- Никаких новых зависимостей.
- Права суперадмина не материализуются в `user_permissions` ни при каких условиях.
- Русские тексты — только `title` внутри каталога (он и есть словарь для UI); в сервисе русских строк быть не должно.

## Паттерны

- Структура модуля и тестов — `_PATTERNS.md`.
- Кэш — по образцу `SessionCacheService`.
- Ошибки — `AppException` с готовыми кодами `permission.*`; голый `throw` запрещён.

## После

- `bun test` (зелёные)
- `bun run typecheck` (зелёные)
- Отметить `[x]` на шаге 27 в [PROGRESS.md](../PROGRESS.md)
- Коммит на русском с атрибуцией

## Примечание

Визуальной проверки шаг не требует: наружу он ничего не отдаёт. Первый видимый результат фазы D — шаг 29.
