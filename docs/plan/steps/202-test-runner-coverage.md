# Шаг 202. Запуск тестов: потоки по ядрам, покрытие и его порог

**Этап:** вне плана · **Зависит от:** [201] · **Тип:** инфраструктура тестов · [ADR-0037](../../adr/0037-fast-isolated-test-databases.md), пп. 3, 5

## Цель

Одна команда для агента и CI; load — отдельно; покрытие видно на каждом прогоне и не может незаметно упасть.

## 1. `scripts/test.ts`

```
bun scripts/test.ts [--load | --all] [-- <пути>]
```

1. База отвечает (`SELECT 1`, 5 с) — иначе сообщение с `docker compose -f docker-compose.test.yml up -d --wait`,
   код 1.
2. `prepareTestTemplate` — до потоков; «Test DB template built in N s», если строился.
3. Unit: `bun test --timeout 30000 --parallel=<N> --path-ignore-patterns='**/*.load.spec.ts'`; без путей — ещё
   `--coverage --coverage-reporter=lcov --coverage-dir=coverage`. `N` — `TEST_PARALLEL` или `min(8, ядра)`.
4. Load: `bun test --timeout 30000 .load.spec.ts` (по одному файлу), `TEST_DATABASE_URL` — не нужен: спеки сами
   просят `durable`.
5. Покрытие после зелёного полного unit: строка `Coverage: server L% lines, F% funcs · shared …`; порог —
   `COVERAGE_THRESHOLDS` в скрипте; ниже — список 10 файлов пакета с наибольшим числом непокрытых строк, код 1.

## 2. Обвязка

- `package.json`: `test` → `bun scripts/test.ts`, `test:load` → `--load`, `test:all` → `--all`; `test:unit` удалить.
- `bunfig.toml`: `coverageSkipTestFiles = true`, `coveragePathIgnorePatterns` — `testing/`, `generated/`.
- `.gitignore`: `coverage/`.
- CI: вместо `services.postgres` — шаг `docker compose -f docker-compose.test.yml up -d --wait`; `migrate deploy`
  убрать (`generate` оставить); `bun run test`, затем `bun run test:load`.

## Тесты

Сам прогон: `bun run test` зелёный трижды подряд, `bun run test:load` зелёный.

## Проверка

`bun run test` с остановленным `postgres-test` → понятное сообщение за ~5 с, а не 283 упавших файла.
