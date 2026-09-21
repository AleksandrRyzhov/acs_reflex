# ADR-0004: Монтирование тома Postgres 18

- **Дата:** 2026-09-21
- **Статус:** принято
- **Шаг:** 4 (GATE)

## Контекст

При первом запуске `postgres:18-alpine` со стандартным для прошлых версий монтированием контейнер уходил в бесконечный перезапуск:

```yaml
volumes:
  - ./data/postgres:/var/lib/postgresql/data   # НЕПРАВИЛЬНО для 18+
```

```
Error: in 18+, these Docker images are configured to store database data in a
       format which is compatible with "pg_ctlcluster" (specifically, using
       major-version-specific directory names).
       Counter to that, there appears to be PostgreSQL data in:
         /var/lib/postgresql/data (unused mount/volume)
```

Healthcheck показывал `unhealthy`, контейнер перезапускался по кругу.

## Решение

Монтировать **на уровень выше**:

```yaml
volumes:
  - ./data/postgres:/var/lib/postgresql       # ПРАВИЛЬНО для 18+
```

## Обоснование

Начиная с 18, образ хранит данные в подкаталоге с номером мажорной версии (`/var/lib/postgresql/18/docker`). Это соответствует тому, как устроен сам PostgreSQL, и позволяет выполнять `pg_upgrade --link` без пересечения точек монтирования — обе версии оказываются внутри одного тома.

Для продукта, который годами работает у заказчика, это существенно: обновление мажорной версии PostgreSQL на месте станет выполнимой операцией.

## Последствия

- Данные лежат в `./data/postgres/18/docker`, а не в `./data/postgres` напрямую.
- Скрипты бэкапа (шаг 83) должны учитывать вложенность. Предпочтительно `pg_dump` через контейнер, а не копирование каталога.
- При переносе на Pi путь тома выносится на SSD, если он есть (см. документацию развёртывания, шаг 84).

## Проверка

```bash
docker compose up -d
docker inspect --format '{{.State.Health.Status}}' reflex-postgres   # healthy
docker exec reflex-postgres psql -U reflex -d reflex -c "SELECT version();"
# PostgreSQL 18.6 on x86_64-pc-linux-musl
```
