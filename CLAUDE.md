# СКУД «Рефлекс» — соглашения проекта

Система контроля и управления доступом. Bun-монорепозиторий: NestJS-сервер, React-клиент, общий пакет `shared`.
Сервер на Orange/Raspberry Pi управляет терминалами распознавания лиц по ISAPI.

**Правила каталогов** — прочитать, если трогаешь их код:
[packages/client/CLAUDE.md](packages/client/CLAUDE.md) (клиент, тексты, дизайн, проверка UI) ·
[modules/devices/CLAUDE.md](packages/server/src/modules/devices/CLAUDE.md) (всё, что говорит с терминалом, включая
`intercom`).

## Документы

| Задача | Документ |
|---|---|
| Текущий этап, статус шагов | [PROGRESS.md](docs/plan/PROGRESS.md) → план этапа [stage7-launch.md](docs/plan/stage7-launch.md) |
| Задание шага | `docs/plan/steps/NNN-*.md` (шаги 85–129 — раздел «Шаги» в [stage2-devices.md](docs/plan/stage2-devices.md#шаги)) |
| Как устроена система | [ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Модуль, который трогаешь | оглавление `docs/modules/<модуль>.md` ([список](docs/modules/)), затем нужная часть |
| Таблицы, ограничения БД | [DATA_MODEL.md](docs/DATA_MODEL.md) + `packages/server/prisma/schema.prisma` |
| Как данные идут через систему | [DATA_FLOW.md](docs/DATA_FLOW.md) |
| **Перед написанием модуля** — образцы кода | [PATTERNS.md](docs/PATTERNS.md) |
| Запуск, тесты, миграции, env, все ловушки | [DEV_GUIDE.md](docs/DEV_GUIDE.md) |
| Плата: стенд, выпуск, изделия (`bun run board`, `release`, `board:factory`) | [BOARDS.md](docs/BOARDS.md) |
| Почему решено так | [ADR — оглавление, колонка «когда читать»](docs/adr/README.md), [план и решения этапов](docs/plan/README.md) |
| Незакрытое (`T…`), отложенное (`D…`) | [BACKLOG.md](docs/plan/BACKLOG.md) — искать по номеру, целиком не читать |

**Беречь контекст.** Не читать целиком: `docs/plan/archive/*` (история этапов 1–6), `BACKLOG.md` — только поиском
(`Grep`) нужного места. Словарь `shared/src/messages/ui/` — открывать файл своего экрана. Документ модуля — только
раздел, который нужен.

**Куда писать.** Как устроено сейчас — `docs/modules/` (без истории шагов: «шаг 165 добавил…» не пишется). Почему
так — ADR. Что сделано в шаге — заметка ≤ 15 строк в [progress-log.md](docs/plan/progress-log.md). Что не
доделано — строка в BACKLOG со следующим номером.

## Работа по шагам

Порядок выполнения шага (чтение, проверка, самопроверка, закрытие) — [docs/plan/AGENTS.md](docs/plan/AGENTS.md),
обязателен. Новое задание шага пишется по шаблону [steps/_TEMPLATE.md](docs/plan/steps/_TEMPLATE.md).

Делай **ровно один шаг** за раз и ровно то, что в нём написано.

- Не забегай вперёд: не создавай файлы будущих шагов, даже если «логично сразу».
- Не расширяй объём по своей инициативе. Заметил проблему вне шага — строка в BACKLOG, не чини молча.
- Отметка `[x]` в PROGRESS (одна строка) — только после зелёных тестов. Закрыл хвост — удали его строку из BACKLOG.
- Шаг изменил API, таблицы, поток данных или правило — обнови соответствующий файл `docs/` в том же коммите.

## Запреты

Нарушение любого — повод переделать работу.

1. **Никаких JSON/JSONB-полей в БД.** Ни `Json`, ни `Json?`, ни массивов скаляров. Всё реляционно, отдельными
   таблицами и колонками. Структуру JSON невозможно безопасно мигрировать.
2. **Никаких новых зависимостей без спроса.** Если кажется, что нужна библиотека — спроси. Сначала ищи решение во
   встроенном в Bun.
3. **`Bun.password`, а не bcrypt/argon2.** Хэширование паролей операторов — только встроенным модулем. Пин-коды
   сотрудников **не хэшируются, а шифруются** встроенным `node:crypto`: терминалам нужен пин в открытом виде (ADR-0009).
4. **События неизменяемы.** Никаких `UPDATE`/`DELETE` по таблице `events` из кода приложения (то же для
   `events_archive`, `persona_changes`, `passage_outcomes`, `report_documents`, `intercom_missed_calls` и
   `intercom_missed_call_recipients`).
5. **Никаких секретов в репозитории.** Приватный ключ лицензий, пароли БД, ключ пин-кодов — только в env и `.gitignore`.
6. **Пин-код нигде не логируется и не отдаётся** — ни в логах, ни в событиях, ни в истории изменений, ни в ответах
   API. Ни в открытом, ни в зашифрованном виде.

## Версии

Фиксированные, **без** `^` и `~` — `bun install` не должен подтянуть ничего нового:

```
bun 1.4.2 · @nestjs/core 12.0.3 · prisma / @prisma/client 7.10.0 (НЕ 8.x — ADR-0001, stage7) ·
typescript 5.9.3 (НЕ 7 — ADR-0003) · react 19.3.0 · @mantine/core 9.6.1 · vite 8.3.0 · zod 4.6.5
```

Не запускай `bunx prisma@latest` — `latest` указывает на 8.x.

## Язык

- **Имена** (переменные, типы, файлы) — английский. **Комментарии в коде** — русский; английские комментарии в
  существующих файлах не переводить.
- **Тексты для пользователя** — русский, только в словарях `shared/src/messages/` (интерфейс — `ui/<экран>.ts`; правила —
  [packages/client/CLAUDE.md](packages/client/CLAUDE.md#тексты)). Никаких русских строк в компонентах и сервисах.
- **Сообщения для разработчика** (`throw new Error('Root element #root not found')`) — английские, не в словарь.
- **Общение с пользователем и коммиты** — русский.

Проверка перед коммитом — должно быть пусто (`\p{Cyrillic}`, а не `[А-Яа-я]`: в Git Bash диапазон ловит «—» и «·»):

```bash
grep -rnP "\p{Cyrillic}" packages/client/src packages/server/src/modules/reports --include=*.tsx --include=*.ts | grep -v "\.spec\.ts" | grep -vE "^[^:]+:[0-9]+:\s*(//|\*|/\*|\{/\*)"
```

## Ошибки

Единый формат для UI и внешнего API. Никогда не бросай голый `throw new Error('текст')` из бизнес-логики.

```ts
// код — только в shared/src/errors/codes.ts (статус + шаблон)
throw new AppException('persona.cardTaken', { cardNo, fio, personaId });
// → { code, message: 'Карта … уже выдана — владелец: …', params: {…}, fieldErrors?: {…} }
```

- В `params` всегда клади **идентификаторы** (`personaId`), а не только текст: по ним клиент строит ссылку.
- **ФИО не склоняется**: `{fio}` только в именительном падеже — `… — владелец: {fio}`, не «Сотруднику {fio} …».

## База данных

- Изменения схемы — только `prisma migrate dev`, никогда `db push`. CHECK и частичные индексы — руками в `migration.sql`.
- Журнал `events` — **один на всё** ([ADR-0023](docs/adr/0023-unified-events-journal.md)): аудит (`type` задан) и
  события терминала (`type IS NULL`). Партиционирован ручным SQL, без FK, бессрочный. Перед `migrate dev` —
  [ADR-0008](docs/adr/0008-events-partitioning.md) и ADR-0023. В тесте события терминала — фильтр `type: null`.
  Архив `events_archive` той же структуры ([ADR-0047](docs/adr/0047-storage-retention-and-events-archive.md)):
  новая колонка — в обе таблицы.
- Лимиты (5 карт, 5 номеров, 1 пин, 8 интервалов, 128 групп) — колонка `slot` + CHECK + unique-индекс, **не `COUNT`
  в коде** — иначе гонки.
- Мягко удалённые сотрудники (`deletedAt`) фильтруются **только в `PersonasRepository`**. Прямой
  `prisma.persona.findMany` вне репозитория — ошибка ревью.
- `onDelete`: `Restrict` для подразделения и группы доступа, `SetNull` для должности.
- Даты срока доступа — строка `ГГГГ-ММ-ДД` до `toDbDate`/`fromDbDate`; «сегодня» — `localDateString`, не `CURRENT_DATE`.

## Сервер

- Feature-модули в `packages/server/src/modules/`, общее — в `common/`. Образцы — [PATTERNS](docs/PATTERNS.md).
- **Доступ закрыт по умолчанию.** Глобальный `AccessGuard` (`modules/access/`): лицензия → сессия → CSRF на
  изменяющих методах → права. Маршрут объявляет ровно одно: `@RequirePermissions(...)`, `@SessionOnly()` или
  `@Public()`; без объявления — 403. `@UseGuards` для доступа не используется. Новый `@Public`/`@SessionOnly` —
  правка закрытого списка в `access.matrix.e2e.spec.ts`.
- Валидация входа — Zod-схемами из `shared` через `ZodValidationPipe`. Не дублируй схемы на сервере.
- **Транзакцию открывает сервис, не репозиторий.** Методы репозитория принимают `PrismaLike` первым параметром.
- Аудит — `AuditWriter` **в той же транзакции**, что и операция. Такая транзакция открывается через
  `withDomainEvents`, а не `prisma.$transaction` — даже без доменных событий: это единственная точка «после
  коммита» ([ADR-0006](docs/adr/0006-poke-in-with-domain-events.md)). Прямой `$transaction` с `audit.write` — ошибка ревью.
- Внутри транзакции — только БД: `Bun.password`, шифрование, HWID, HTTP — до неё. `P2002`/`P2003` ловить вокруг
  всей `withDomainEvents`.
- К терминалу — только через драйвер и `DeviceLane`, вне транзакции; сервисы сотрудников и групп терминал не
  вызывают (изменение → `audit.committed` → сверка). Остальное — [devices/CLAUDE.md](packages/server/src/modules/devices/CLAUDE.md).

## Тесты

- Тесты — на своих базах, не в базе разработки ([ADR-0037](docs/adr/0037-fast-isolated-test-databases.md)). Один раз:
  `docker compose -f docker-compose.test.yml up -d --wait`.
- **Во время работы** — `bun run test -- packages/server/src/modules/<модуль>`. **Перед отметкой шага** —
  `bun run test` (всё кроме load, с порогом покрытия). Красные тесты или покрытие ниже порога — шаг не сделан;
  порог не опускать — дописать тест.
- Замер скорости — только в `*.load.spec.ts`, `bun run test:load`: на шагах [GATE] и шагах, меняющих запросы отчётов,
  журнала, списков, синхронизацию или приём событий.
- Unit — на чистую логику. Integration — на инварианты БД через реальную тестовую БД, **Prisma не мокать**. Каждое
  правило целостности из плана — отдельный именованный тест.
- **Тест с БД берёт свою базу** — `createIsolatedPrisma` / `createE2eApp` / `createE2eDatabase`; load-спек — с
  `{ durable: true }`. `DATABASE_URL` в тестах — тестовый сервер, не `.env`.
- **Ожидаемая ошибка — только `expectRejects(() => …)`** ([testing/expect-rejects.ts](packages/server/src/testing/expect-rejects.ts)).
  `.rejects` не принимает `PrismaPromise`; `expect(async () => …).toThrow()` роняет Bun 1.4.2. Вместо
  `.not.toThrow()` — просто `await`.
- Плавающий тест не перезапускают до зелёного: строка в BACKLOG (область «Плавающие тесты») с именем и выводом.

## Команды

```bash
docker compose up -d && bun run dev:setup   # postgres + активация + admin/admin123 (один раз)
bun run dev                                 # сервер :3000 + клиент :5173
bun run test [-- <пути>]                    # тесты без load; с путями — только они
bun run test:load                           # замеры скорости
bun run typecheck
bun run docs:check                          # ссылки в документах: файл и якорь существуют
cd packages/server && bunx --bun prisma migrate dev --name <имя>   # Prisma — ВСЕГДА --bun и из packages/server
```

## Главные ловушки (все — [DEV_GUIDE](docs/DEV_GUIDE.md#известные-ловушки))

- `bunx prisma` без `--bun` выполняется под Node. Установка браузера Playwright — наоборот, под Node: `bun run ui:browser`.
- `localhost` в `DATABASE_URL` может не резолвиться (порт только на IPv6) — `127.0.0.1`.
- Опции декораторов в корневом `tsconfig.json` нельзя удалять (ADR-0002). `dev:server` — только из корня.
- `URL.pathname` на Windows даёт `/D:/...` — `fileURLToPath`. `&` в npm-скриптах не работает — `bun run --parallel a b`.
- `bun test --version` гоняет все тесты, включая load. Версия — `bun --version`.

## Целевое железо

Orange/Raspberry Pi, 1–4 ГБ RAM (профиль памяти по плате — [ADR-0039](docs/adr/0039-memory-profile-by-board.md),
числа только в `common/memory-profile/memory-profile.ts`), SD или eMMC. Логи — stdout → journald, не в файл.
Состояние связи, троттлинг, журнал обмена — в памяти; то, что нельзя потерять при перезапуске (очереди доставки,
неотправленное), — в БД. Массовые операции — батчами. Сервер работает **вне Docker** (нужны `/proc` и `/sys` для
HWID); в Docker только Postgres.
