# Шаг 201. База на файл — копия шаблона с миграциями

**Этап:** вне плана · **Зависит от:** [200] · **Тип:** инфраструктура тестов · [ADR-0037](../../adr/0037-fast-isolated-test-databases.md), п. 2

## Цель

Каждый файл с БД получает свою базу за ~0,1 с, а не схему снимком DDL за 2–7 с; структура — ровно та, что даёт
`prisma migrate deploy`.

## 1. `testing/e2e-database.ts`

```ts
export interface TestDatabaseOptions { readonly durable?: boolean }
export interface E2eDatabase { readonly databaseUrl: string; drop(): Promise<void> }
export function createE2eDatabase(label: string, options?: TestDatabaseOptions): Promise<E2eDatabase>
export function createIsolatedPrisma(label: string, options?: TestDatabaseOptions): Promise<IsolatedPrisma>
export function prepareTestTemplate(serverUrl: string): Promise<{ name: string; built: boolean }>
export function migrationsFingerprint(dir?: string): Promise<string>
export function sweepStaleTestDatabases(serverUrl: string, now?: Date): Promise<string[]>
```

- Сервер: `durable` → `TEST_LOAD_DATABASE_URL`, иначе `TEST_DATABASE_URL`.
- Шаблон `reflex_tpl_<16 hex отпечатка>`: нет — `CREATE DATABASE reflex_tpl_build_<uuid>` →
  `bun x --bun prisma migrate deploy` (cwd `packages/server`, `DATABASE_URL` — эта база; вывод — только при ошибке)
  → `ALLOW_CONNECTIONS false` → `COMMENT` с временем → `RENAME`. Имя уже занято (`42P04`) — удалить свою копию.
  Обещание кэшируется на процесс по адресу сервера.
- База файла: `reflex_t_<секунды>_<метка ≤ 32, [a-z0-9_]>_<8 hex>`; `CREATE DATABASE … TEMPLATE`; шаблона нет
  (`3D000`) — пересобрать и повторить один раз; `55006` — повтор с паузой до 10 раз.
- `drop()` — `DROP DATABASE IF EXISTS … WITH (FORCE)`.
- Уборка раз на процесс и сервер: базы файлов старше 6 ч, шаблоны с чужим отпечатком старше 7 дней.
- Снимок DDL (`SCHEMA_SNAPSHOT_QUERY`) и поле `schema` удаляются.

## 2. Вызовы

- `createE2eApp(label, { durable })` — передаёт в `createE2eDatabase`.
- Все `*.load.spec.ts` — `durable: true`; `device-resilience.load` — без `{ schema }` у `PrismaPg`.
- `common/__tests__/event-models.spec.ts`, `prisma-gate.spec.ts` — `createIsolatedPrisma` вместо `DATABASE_URL`
  (писали в `public` базы разработки).

## Тесты — `testing/e2e-database.spec.ts` (вместо сравнения снимка)

- в базе файла применены все миграции из каталога, ни одна не откатана;
- `events` партиционирована, номер строки — из своей последовательности;
- две базы файлов не видят строк друг друга;
- `drop()` удаляет базу и при открытом соединении;
- уборка удаляет базу файла с меткой времени старше 6 ч и не трогает свежую;
- отпечаток меняется при правке `migration.sql` и не зависит от порядка чтения каталога.

## Проверка

`bun test packages/server/src/testing` зелёный; 12 параллельных копий одного шаблона проходят без ошибок.
