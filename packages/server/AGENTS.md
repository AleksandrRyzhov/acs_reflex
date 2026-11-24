# Сервер — правила

Дополняет корневой [AGENTS.md](../../AGENTS.md) (запреты, язык, формат ошибок — там). Действует для всего кода в
`packages/server/`. Код, который говорит с терминалом, — ещё и
[modules/devices/AGENTS.md](src/modules/devices/AGENTS.md). Образцы кода — [PATTERNS](../../docs/PATTERNS.md).

## Устройство

- Feature-модули в `src/modules/`, общее — в `src/common/`.
- **Доступ закрыт по умолчанию.** Глобальный `AccessGuard` (`modules/access/`): лицензия → сессия → CSRF на
  изменяющих методах → права. Маршрут объявляет ровно одно: `@RequirePermissions(...)`, `@SessionOnly()` или
  `@Public()`; без объявления — 403. `@UseGuards` для доступа не используется. Новый `@Public`/`@SessionOnly` —
  правка закрытого списка в `access.matrix.e2e.spec.ts`.
- Валидация входа — Zod-схемами из `shared` через `ZodValidationPipe`. Не дублируй схемы на сервере.
- **Транзакцию открывает сервис, не репозиторий.** Методы репозитория принимают `PrismaLike` первым параметром.
- Аудит — `AuditWriter` **в той же транзакции**, что и операция. Такая транзакция открывается через
  `withDomainEvents`, а не `prisma.$transaction` — даже без доменных событий: это единственная точка «после
  коммита» ([ADR-0006](../../docs/adr/0006-poke-in-with-domain-events.md)). Прямой `$transaction` с `audit.write` —
  ошибка ревью.
- Внутри транзакции — только БД: `Bun.password`, шифрование, HWID, HTTP — до неё. `P2002`/`P2003` ловить вокруг
  всей `withDomainEvents`.
- К терминалу — только через драйвер и `DeviceLane`, вне транзакции; сервисы сотрудников и групп терминал не
  вызывают (изменение → `audit.committed` → сверка).
- Тяжёлая работа (PDF, разбор файлов, массовые расчёты) — в пуле фоновых потоков, не в основном потоке
  ([ADR-0050](../../docs/adr/0050-background-workers.md)).
- Логи — stdout → journald, не в файл. Состояние связи, троттлинг, журнал обмена — в памяти; то, что нельзя
  потерять при перезапуске (очереди доставки, неотправленное), — в БД. Массовые операции — батчами.

## База данных

- **Правка схемы — сначала скилл `db-migration`** (`.agents/skills/db-migration/SKILL.md`): команды Prisma, CHECK
  и частичные индексы руками, партиции `events` и `events_archive`, `onDelete`. Только `prisma migrate dev`,
  никогда `db push`.
- Журнал `events` — **один на всё** ([ADR-0023](../../docs/adr/0023-unified-events-journal.md)): аудит (`type`
  задан) и события терминала (`type IS NULL`). Партиционирован ручным SQL, без FK, бессрочный. Архив
  `events_archive` — той же структуры ([ADR-0047](../../docs/adr/0047-storage-retention-and-events-archive.md)).
- Лимиты (5 карт, 5 номеров, 1 пин, 8 интервалов, 128 групп) — колонка `slot` + CHECK + unique-индекс, **не `COUNT`
  в коде** — иначе гонки.
- Мягко удалённые сотрудники (`deletedAt`) фильтруются **только в `PersonasRepository`**. Прямой
  `prisma.persona.findMany` вне репозитория — ошибка ревью.
- Даты срока доступа — строка `ГГГГ-ММ-ДД` до `toDbDate`/`fromDbDate`; «сегодня» — `localDateString`, не
  `CURRENT_DATE`.

## Тесты

Тестовые базы и когда что запускать — [DEV_GUIDE, «Тесты»](../../docs/DEV_GUIDE.md#тесты).

- Тесты — на своих базах, не в базе разработки ([ADR-0037](../../docs/adr/0037-fast-isolated-test-databases.md)).
  Базы не подняты — `docker compose -f docker-compose.test.yml up -d --wait`.
- Unit — на чистую логику. Integration — на инварианты БД через реальную тестовую БД, **Prisma не мокать**. Каждое
  правило целостности — отдельный именованный тест.
- **Тест с БД берёт свою базу** — `createIsolatedPrisma` / `createE2eApp` / `createE2eDatabase`; load-спек — с
  `{ durable: true }`. События терминала в тесте — фильтр `type: null`.
- **Ожидаемая ошибка — только `expectRejects(() => …)`** ([testing/expect-rejects.ts](src/testing/expect-rejects.ts)).
  `.rejects` не принимает `PrismaPromise`; `expect(async () => …).toThrow()` роняет Bun 1.4.2. Вместо
  `.not.toThrow()` — просто `await`.
- Порог покрытия не опускать — дописать тест. Тест проверяет поведение, а не то, что функция вызвана.
- Замер скорости — только в `*.load.spec.ts`: шаги [GATE] и шаги, меняющие запросы отчётов, журнала, списков,
  синхронизацию или приём событий.
- Плавающий тест не перезапускают до зелёного — порядок в [AGENTS.md](../../docs/plan/AGENTS.md), раздел «Проверить».
