# Шаг 200. Тестовые базы Postgres отдельно от разработки

**Этап:** вне плана · **Зависит от:** — · **Тип:** инфраструктура · [ADR-0037](../../adr/0037-fast-isolated-test-databases.md), п. 1

## Цель

Тесты не ходят в базу разработки и не ждут синхронной записи на диск Windows.

## 1. `docker-compose.test.yml`

Отдельный проект Compose `name: reflex-test` (иначе Compose считает контейнер разработки «сиротой» этого файла).

- `postgres-test`: `postgres:18-alpine`, `127.0.0.1:${TEST_POSTGRES_PORT:-5433}`, `tmpfs` на `/var/lib/postgresql`,
  `-c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=300 -c jit=off`, healthcheck.
- `postgres-load`: `127.0.0.1:${TEST_LOAD_POSTGRES_PORT:-5434}`, том `reflex-test-load`, конфиг
  `deploy/postgres/postgresql.pi.conf` (как на устройстве), `shm_size: 256mb`, healthcheck.
- Пользователь/пароль/база — `reflex`/`reflex`/`reflex`, `--locale=C.UTF-8`, как у базы разработки.

## 2. `testing/test-databases.ts` и preload

- `TEST_DATABASE_URL_DEFAULT`, `TEST_LOAD_DATABASE_URL_DEFAULT` — адреса служебной базы `postgres` на 5433/5434.
- `test-env.ts`: `TEST_DATABASE_URL ||=`, `TEST_LOAD_DATABASE_URL ||=`; `DATABASE_URL = TEST_DATABASE_URL` —
  **безусловно**: значение из `.env` разработчика в тестах не используется.

## Тесты

Отдельных нет: проверяет полный прогон шага 202.

## Проверка

`docker compose -f docker-compose.test.yml up -d --wait` → оба контейнера `healthy`; `docker compose ps` у
`docker-compose.yml` разработки не изменился.
