# ADR-0005: Особенности Prisma 7 на Bun в монорепозитории

- **Дата:** 2026-09-21
- **Статус:** принято
- **Шаг:** 4 (GATE)

## Контекст

Prisma 7 заметно отличается от привычной 6.x, а монорепозиторий и Windows добавляют свои нюансы. При настройке всплыло четыре проблемы, каждая с неочевидным сообщением об ошибке.

## Решения

### 1. Запускать CLI с флагом `--bun`

```bash
bunx --bun prisma migrate dev     # правильно
bunx prisma migrate dev           # откатится на Node.js
```

Без флага Prisma CLI выполняется под Node.js, а не под Bun.

### 2. URL подключения — в `prisma.config.ts`, а не в схеме

В Prisma 7 блок `datasource` больше не содержит `url`. Строка подключения задаётся в `prisma.config.ts`.

### 3. Загружать корневой `.env` явно

`.env` в монорепозитории один и лежит в корне, а Prisma ищет рядом с конфигом. Симптом:

```
PrismaConfigEnvError: Cannot resolve environment variable: DATABASE_URL
```

Решение — загрузка в `prisma.config.ts` через `fileURLToPath`, **не** через `URL.pathname`: на Windows `pathname` возвращает `/D:/acs_reflex/.env` с ведущим слэшем, и файл не открывается (`ENOENT: no such file or directory, open '/D:/acs_reflex/.env'`).

### 4. В строке подключения — `127.0.0.1`, а не `localhost`

Docker Desktop на этой машине пробросил порт только на IPv6 (`::1`, `::`), записи для IPv4 не появилось. Prisma резолвила `localhost` в IPv4 и падала:

```
Error: P1001  Can't reach database server at `localhost:5432`
```

При этом `docker exec psql` работал, а контейнер был `healthy` — из-за чего проблема выглядит как отказ БД, хотя дело в разрешении имени. `127.0.0.1` снимает неоднозначность.

## Особенности, выявленные тестами

### `PrismaPromise` — не настоящий Promise

Методы клиента возвращают `PrismaPromise` (thenable), который `bun:test` не принимает в `.rejects`:

```ts
// не работает
await expect(prisma.position.create({ data })).rejects.toThrow();

// работает
await expect(async () => {
  await prisma.position.create({ data });
}).toThrow();
```

### Генерация в TypeScript, а не в бинарник

Генератор `prisma-client` (не `prisma-client-js`) выдаёт `.ts`-исходники в `generated/prisma/`. Строка `Query Compiler: enabled` в `prisma --version` подтверждает отсутствие Rust-бинарника.

**Это существенно для проекта:** снимается риск несовместимости нативного движка с ARM64 на Orange/Raspberry Pi.

Каталог `generated/` внесён в `.gitignore` — он воспроизводится командой `prisma generate`.

## Проверено на этом шаге

Bun 1.4.2 + Prisma 7.10.0 + PostgreSQL 18.6, 5 тестов:

- подключение и сырой SQL-запрос;
- версия сервера — 18.x;
- CRUD через сгенерированный клиент, включая `@default(uuid()) @db.Uuid`;
- **откат транзакции при исключении** — инвариант, на котором держится `AuditWriter`;
- срабатывание unique-ограничения.
