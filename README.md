# СКУД «Рефлекс»

Система контроля и управления доступом. Веб-приложение для управления сотрудниками, правами доступа и терминалами распознавания лиц.

## Требования

- [Bun](https://bun.sh) 1.4+
- Docker (только для PostgreSQL)

## Запуск

```bash
bun install

cp .env.example .env        # на Windows: copy .env.example .env
docker compose up -d        # PostgreSQL 18

cd packages/server && bunx --bun prisma migrate dev && cd ../..

bun run dev
```

Клиент: http://localhost:5173 · API: http://localhost:3000/api

## Команды

| Команда | Назначение |
|---|---|
| `bun run dev` | Сервер и клиент одновременно |
| `bun run dev:server` | Только сервер (:3000) |
| `bun run dev:client` | Только клиент (:5173) |
| `bun run test` | Тесты (требуется поднятый PostgreSQL) |
| `bun run typecheck` | Проверка типов |
| `bun run build` | Production-сборка клиента |

Команды Prisma выполняются из `packages/server` и **обязательно** с флагом `--bun`:

```bash
cd packages/server
bunx --bun prisma migrate dev --name <имя>
bunx --bun prisma studio
```

## Структура

```
packages/
  shared/    коды ошибок, права, Zod-схемы, тексты — общее для сервера и клиента
  server/    NestJS + Prisma
  client/    React + Mantine + TanStack
docs/
  plan/      архитектура, 84 шага реализации, статус
  adr/       записи архитектурных решений
  iflow/     документация ISAPI для интеграции с устройствами
```

## Документация

- [Архитектура и решения](docs/plan/README.md)
- [Паттерны кода](docs/plan/steps/_PATTERNS.md) — читать перед написанием модуля
- [Прогресс реализации](docs/plan/PROGRESS.md)
- [Лицензирование](docs/licensing.md) — выпуск ключей, смена оборудования
- [Подготовка партии устройств](docs/production.md) — эталонный образ, фабричная активация
- [Соглашения и известные ловушки](CLAUDE.md)

## Развёртывание

Сервер работает **вне Docker** (в Docker только PostgreSQL): ему нужен прямой доступ к `/proc` и `/sys` для вычисления отпечатка оборудования при проверке лицензии.

Подробная инструкция появится на шаге 84.
