---
name: db-migration
description: Правила изменения схемы БД СКУД «Рефлекс» — schema.prisma, новая миграция, таблица, колонка, CHECK, индекс, партиции журнала events. Использовать перед любой правкой packages/server/prisma и при ошибках prisma migrate.
---

# Изменение схемы БД

## Команды

Всегда из `packages/server` и всегда с `--bun` (без него Prisma запускается под Node и ломается):

```bash
cd packages/server
bunx --bun prisma migrate dev --name <имя>   # единственный способ изменить схему
bunx --bun prisma generate                   # клиент — в packages/server/generated/prisma
```

- `db push` — никогда. `prisma@latest` — никогда: `latest` — это 8.x, проект на 7.10.0 (ADR-0001).
- `DATABASE_URL` — с `127.0.0.1`, не `localhost` (порт может быть проброшен только на IPv6).
- `migrate dev` в неинтерактивном терминале отказывается удалять непустую таблицу («non-interactive»): SQL —
  `prisma migrate diff --from-schema <старая схема> --to-schema prisma/schema.prisma --script`, папку миграции —
  руками, затем `migrate dev` её применяет.
- Prisma выполняет `migration.sql` **без общей транзакции**: скрипт из нескольких шагов переноса данных
  оборачивать в `BEGIN; … COMMIT;`.

## Запреты схемы

- **Никаких `Json`, `Json?` и массивов скаляров.** Всё реляционно: отдельные таблицы и колонки.
- Триггеры и функции БД не используются: логика — в коде сервиса.
- Секреты в БД — только зашифрованными (`node:crypto`); пин не хэшируется, а шифруется (ADR-0009).

## Что Prisma не умеет — руками в `migration.sql`

- CHECK-ограничения и частичные индексы. После `migrate dev` открой созданный `migration.sql` и допиши.
- **Лимиты «не больше N»** (5 карт, 5 номеров, 1 пин, 8 интервалов, 128 групп): колонка `slot` + CHECK на
  диапазон + unique-индекс. Не `COUNT` в коде — иначе гонка двух операторов.

## Журнал `events`

- Один на всё (ADR-0023): аудит (`type` задан) и события терминала (`type IS NULL`). Партиционирован ручным
  SQL, без FK, бессрочный.
- `migrate dev` предлагает пересоздать `events` или удалить частичные индексы — **остановись**. Прочитай
  `docs/adr/0008-events-partitioning.md` и ADR-0023, SQL миграции правь руками.
- Новая колонка, CHECK или индекс в `events` — **той же миграцией** в `events_archive` (ADR-0047), CHECK — с тем же
  именем. Сторож: `events-archive-structure.integration.spec.ts`.
- Неизменяемые таблицы — только `INSERT`: `events`, `events_archive`, `persona_changes`, `passage_outcomes`,
  `report_documents`, `intercom_missed_calls`, `intercom_missed_call_recipients`. Новая такая таблица — в этот
  список в корневом `CLAUDE.md` (запрет №4) и свой тест-сторож.

## Связи и данные

- `onDelete`: `Restrict` для подразделения и группы доступа, `SetNull` для должности.
- Даты срока доступа — строка `ГГГГ-ММ-ДД` до `toDbDate` / `fromDbDate`; «сегодня» — `localDateString`, не
  `CURRENT_DATE`.
- Строка настроек с CHECK: `upsert` Prisma — это `INSERT … ON CONFLICT`, и Postgres проверяет CHECK вставляемой
  строки до конфликта. Подробности — `docs/DEV_GUIDE.md`, «Известные ловушки».

## После миграции

- Тестовые базы пересоберут шаблон сами (ADR-0037) — отдельной команды нет.
- Каждое новое правило целостности — отдельный именованный integration-тест на реальной тестовой БД (Prisma не
  мокать); ожидаемая ошибка — `expectRejects(() => …)`.
- `docs/DATA_MODEL.md` — в том же коммите.
