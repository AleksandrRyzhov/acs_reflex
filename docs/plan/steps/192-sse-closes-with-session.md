# Шаг 192. Поток SSE закрывается вместе с сессией

**Этап:** вне плана · **Зависит от:** — · **Тип:** сервер, безопасность · **Вне плана** — по запросу заказчика 2026-10-18,
[ADR-0036](../../adr/0036-live-notices-and-sse-performance.md), п. 4

## Цель

Открытый `GET /api/sse` закрывается, как только его сессия перестала действовать: выход, «закрыть сессию», отключение
или удаление пользователя, смена пароля (закрывает остальные сессии), истечение срока. Сейчас поток живёт до
переподключения и продолжает получать события (OWASP A01/A07).

Прочитай: `modules/sse/sse.hub.ts`, `sse.controller.ts`, `modules/auth/session-cache.service.ts`,
`session.guard.ts`; ADR-0036, п. 4.

## 1. Оповещение об отзыве — `SessionCacheService`

Все отзывы уже вызывают `invalidateCache(tokenHash)` (logout, revokeSession, users.service — смена пароля,
отключение, удаление; подписка на `user.deactivated`/`user.deleted`). Добавить:

```ts
onRevoked(listener: (tokenHash: string) => void): () => void   // возвращает отписку
```

`invalidateCache` после удаления из кэша вызывает всех подписчиков (каждого в `try/catch`: сбой подписчика не мешает
остальным и вызывающему). Доменное событие не нужно: модуль `sse` уже импортирует `AuthModule`, обратной зависимости нет.

## 2. Соединение знает свою сессию — `SseHub`

- В `SseConnection` — `sessionTokenHash: string` и `sessionExpiresAt: Date` (из `request.session`, контроллер).
- `disconnectSession(tokenHash)` — закрывает (`response.end()`) и убирает все соединения этой сессии.
- `disconnectExpired(now)` — то же для `sessionExpiresAt <= now`. Вызов — в шаге 193 из общего тика heartbeat; в этом
  шаге — из существующего `setInterval` heartbeat контроллера нельзя (он на соединение), поэтому в этом шаге хаб
  заводит свой таймер проверки раз в `DEFAULT_SSE_HEARTBEAT_INTERVAL_MS` (`unref`), останавливается в `onModuleDestroy`.
- Подписка на `onRevoked` — в `SseHub` (`OnModuleInit`), конструктор получает `SessionCacheService`. Отписка — в
  `onModuleDestroy`. Юнит-тесты хаба создают его с фейковым кэшем (`{ onRevoked: () => () => {} }`).

## Тесты

`sse.controller.e2e.spec.ts`, новый `describe('поток закрывается вместе с сессией (шаг 192)')`:

1. `POST /auth/logout` своей сессией → поток этой сессии получает конец (`reader.read()` → `done`), соединение
   ушло из `hub.count()`; поток другой сессии того же пользователя — открыт.
2. Отключение пользователя (`PATCH /users/:id` c `isActive: false` от админа или прямой вызов сервиса — как удобнее
   в файле) → все его потоки закрыты.
3. Сессия с `expiresAt` в прошлом через 50 мс после подключения (создать сессию на 1 с вперёд, подождать) → поток
   закрыт тиком проверки (интервал в тесте — `SSE_HEARTBEAT_INTERVAL_MS` = 30 мс уже подменён).

`sse.hub.spec.ts`: `disconnectSession` закрывает только соединения своей сессии; `disconnectExpired` — только истёкшие.

## Документация

`docs/modules/journal-sse.md`, таблица «sse — поток», строка `SseHub`: «закрывает соединения отозванной и истёкшей
сессии». `docs/modules/auth.md` (если есть раздел про кэш сессий) — `onRevoked`.
