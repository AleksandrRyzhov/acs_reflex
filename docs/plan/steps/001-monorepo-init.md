# Шаг 1. Инициализация монорепозитория

**Фаза:** A · **Зависит от:** — · **Тип:** инфраструктура

## Цель

Создать структуру Bun-монорепозитория с тремя пакетами. Код приложения ещё не пишется — только каркас, на который встанут следующие шаги.

## Что сделать

### 1. Корневой `package.json`

```json
{
  "name": "reflex",
  "private": true,
  "type": "module",
  "workspaces": ["packages/*"],
  "scripts": {
    "typecheck": "bun run --filter '*' typecheck",
    "test": "bun test"
  }
}
```

Поле `version` в приватном корне не нужно.

### 2. Каталоги пакетов

```
packages/shared/src/
packages/server/src/
packages/client/src/
```

В каждом — свой `package.json`:

- `@reflex/shared` — `"main": "./src/index.ts"`, без зависимостей
- `@reflex/server` — зависит от `@reflex/shared` через `"workspace:*"`
- `@reflex/client` — зависит от `@reflex/shared` через `"workspace:*"`

Зависимости самих фреймворков **не добавляй** — они появятся на шагах 3, 4, 9.

### 3. `tsconfig.json` в корне

Базовый конфиг, который наследуют пакеты:

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "forceConsistentCasingInFileNames": true
  }
}
```

`strict` и `noUncheckedIndexedAccess` обязательны — включить их позже на готовом коде будет дорого.

В каждом пакете — свой `tsconfig.json` с `"extends": "../../tsconfig.json"`.

### 4. `.gitignore`

```
node_modules/
dist/
build/
*.log
.env
.env.*
!.env.example
.DS_Store
packages/server/generated/
data/
```

`.env` и `data/` обязательны: туда попадут пароли БД и тома Postgres.

### 5. `.editorconfig`

UTF-8, LF, отступ 2 пробела, финальная перевод строки, обрезка хвостовых пробелов.

**LF важен**: разработка на Windows, деплой на Linux. Без этого будут ложные диффы.

## Критерий готовности

```bash
bun install          # отрабатывает без ошибок
bun pm ls            # показывает 3 workspace-пакета
```

- `packages/shared/src/index.ts` существует (может быть пустым или с `export {}`)
- Импорт `@reflex/shared` из `packages/server` резолвится (проверить `bun build --dry-run` или простым импортом)

## Что проверить

- `bun install` не создал лишних зависимостей в `bun.lock`
- `.gitignore` покрывает `.env` — секреты не должны попасть в git
- `git status` чистый после `bun install`, кроме `bun.lock`

## Не делать

- Не устанавливать NestJS, React, Prisma — это шаги 3, 4, 9
- Не создавать модули и компоненты
- Не настраивать линтеры и форматтеры (отдельное решение, не в этом шаге)
