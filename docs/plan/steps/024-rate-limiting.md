# Шаг 24. Rate limiting на логин

**Фаза:** C · **Зависит от:** [22, 23] · **Тип:** безопасность

## Цель

Защитить эндпоинт логина от перебора паролей (brute-force). Максимум 5 попыток входа за 15 минут, потом блокировка на растущий интервал.

## Что сделать

### 1. Модель LoginAttempt в Prisma

`packages/server/prisma/schema.prisma` — новая таблица:

```prisma
model LoginAttempt {
  id        String   @id @default(cuid())
  ipAddress String?  // null для локальной разработки
  lastAttempt DateTime @default(now()) @updatedAt

  @@index([ipAddress])
}
```

Мигрировать: `cd packages/server && bunx --bun prisma migrate dev --name add_login_attempts`.

### 2. RateLimitService

`packages/server/src/common/rate-limit/rate-limit.service.ts`:

- `async checkLogin(ipAddress: string | undefined): Promise<void>` — проверяет, не превышен ли лимит
  - Находит все попытки за последние 15 минут с этого IP (или `ipAddress === undefined` → всегда разрешить для локальной разработки)
  - Если >= 5 попыток — бросить `auth.tooManyAttempts` с параметром `seconds` (сколько секунд ещё блокирован)
  - Формула: `ceil((5 - попыткиЗасчитаны) * 60)` — за каждую потраченную попытку добавляется по 60 сек блокировки
  - При 5 попытках → 5 * 60 = 300 с (5 минут), при 6 → 360 с (6 минут) и т.д.

- `async recordAttempt(ipAddress: string | undefined): Promise<void>` — добавляет запись попытки входа
  - Вставляет в LoginAttempt, очищает старые записи (> 1 часа)

### 3. Интеграция в AuthService.login

Вызвать в начале:

```ts
await this.rateLimit.checkLogin(context.ipAddress);
// ... валидация логина/пароля ...
await this.rateLimit.recordAttempt(context.ipAddress);
```

Порядок важен: сначала проверка (иначе неудачная попытка не защитит от атаки), потом вся логика, потом запись.

**Идемпотентность:** `login` может быть вызван несколько раз на одних данных из-за перезагрузки браузера или двойного клика. Запись попытки должна быть **последним** запросом в `login` — после успешного создания сессии. Иначе повторный клик добавит вторую попытку и сожжёт лимит впустую.

### 4. Unit-тесты RateLimitService (4+)

Не использовать реальную БД — только `Map` в памяти.

### 5. Интеграционный тест с реальной БД

Один тест в `auth.service.spec.ts`: на 5-й попытке login должен бросить `auth.tooManyAttempts` (проверяет интеграцию с БД, а не логику rate-limit'а).

### 6. Добавить ошибку (уже есть в registry)

Код `auth.tooManyAttempts` уже определён в `shared/src/errors/codes.ts`:

```ts
'auth.tooManyAttempts': {
  status: ErrorStatus.tooManyRequests,
  template: 'Слишком много попыток входа. Повторите через {seconds} с',
},
```

Параметр `seconds` — целое число секунд до разблокировки (вычисляется в checkLogin).

## Ограничения

- Никаких новых зависимостей (нет Redis, Memcached и т.п. — только Prisma)
- `ipAddress === undefined` → лимит не применяется (для локальной разработки)
- Очистка старых записей (> 1 часа) асинхронная в `recordAttempt`
- Никаких блокировок на уровне БД: всё в памяти между запросами (кэш)
- Unit-тесты не должны использовать реальную БД — в памяти
- Интеграционный тест — один, на реальной БД, только проверяет end-to-end

## Паттерны

- RateLimitService — инжектируется в AuthService
- Бросаем только `AppException` с кодом из registry
- Тесты: Bun-style (`bun:test`), unit в памяти, интеграция с реальной БД (откат транзакции)

## После

- `bun test` (зелёные)
- `bun run typecheck` (зелёные)
- Обновить `docs/plan/PROGRESS.md` (отметить `[x]` на шаге 24)
- Коммит на русском с атрибуцией

## Примечание

Даты в LoginAttempt будут обновляться на каждый запрос, ненужно отдельное поле `createdAt`. Проверка лимита — по `lastAttempt >= Date.now() - 15_min`, не по `createdAt`.
