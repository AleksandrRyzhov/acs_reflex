# 248. Словарь `ui.ts` — файлы по экранам

> Этап 7, фаза 0 · [stage7-launch.md](../stage7-launch.md)

## Зачем

Все тексты интерфейса — в одном файле `packages/shared/src/messages/ui.ts`: 4 094 строки, 267 КБ. Агент, которому
нужно добавить строку на экран «Устройства», ищет её секцию в огромном файле, а при правке читает его кусками и
рискует перепутать соседние секции. После шага у каждого экрана свой файл ≤ 50 КБ; импорт `UI_MESSAGES` во всём
проекте и **все тексты остаются прежними** — для пользователя ничего не меняется.

## Прочитать

- [packages/client/CLAUDE.md](../../../packages/client/CLAUDE.md), раздел «Тексты»
- `packages/shared/src/messages/ui.ts` — строки 1–250 (импорты и закрытые помощники) и 3668–4094 (экспортируемые
  функции); секции между ними читать по мере переноса
- `packages/shared/src/index.ts` — как экспортируются словари
- `packages/shared/src/messages/ui.spec.ts`

## Решения

1. **`messages/ui.ts` становится каталогом `messages/ui/`** с `index.ts`. Импорты `'../messages/ui'`,
   `'./messages/ui'` и `@reflex/shared` разрешаются в `ui/index.ts` сами (`moduleResolution: bundler`) — ни один
   импорт в проекте не меняется.
2. **Раскладка секций `UI_MESSAGES` по файлам** (ключ объекта → файл):

   | Файл `messages/ui/…` | Секции |
   |---|---|
   | `common.ts` | `common`, `routing`, `header`, `sse`, `notify`, `liveNotices`, `nav`, `weekdays`, `serverClock` |
   | `home.ts` | `home` |
   | `auth.ts` | `login`, `sessions`, `activation`, `setup`, `license`, `users` |
   | `journal.ts` | `journal`, `doorAlarm`, `photoControl`, `presence` |
   | `reports.ts` | `reports`, `verify` |
   | `system.ts` | `system` |
   | `devices.ts` | `devices` |
   | `directories.ts` | `positions`, `territories`, `departments`, `schedules`, `accessGroups` |
   | `work-time.ts` | `workTime` |
   | `personas.ts` | `personas`, `personaForm`, `personaIdentifiers`, `terminalCapture`, `cardSearch`, `photoCheck`, `personaCard`, `personaHistory`, `personaFilters`, `personaBulk`, `personaTrash` |
   | `notifications.ts` | `notifications` |
   | `intercom.ts` | `intercom` |

   Каждый файл экспортирует по константе на секцию: `export const devicesMessages = { … } as const;` (имя —
   `<секция>Messages`). `index.ts` собирает `export const UI_MESSAGES = { common: commonMessages, … } as const;` **в
   прежнем порядке ключей**.
3. **Экспортируемые функции** (`pluralizeDays`, `formatBytes`, `welcomeMessage`, `BulkConditionText` и все прочие
   `export` после объекта) — в `ui/format.ts`, `index.ts` реэкспортирует их (`export * from './format'`): набор
   экспортов модуля не меняется.
4. **Закрытые помощники** (строки 45–250: `DOOR_COMMAND_SUMMARIES`, `MONTH_NAMES`, `storageValueLabel`, `OUTSIDE` и
   т. д.) — в файл той единственной секции, которая их использует; нужные нескольким файлам — в `ui/internal.ts`, он
   из `index.ts` **не** экспортируется.
5. **Перенос — дословный.** Ни один текст, комментарий, имя ключа или тело функции не меняется. Это проверяется
   снимком (раздел «Тесты»).
6. `ui.spec.ts` остаётся на месте (`messages/ui.spec.ts`): импорт `'./ui'` разрешается в каталог.

## Сделать

1. **До переноса** — снять снимок: разовый скрипт во временном каталоге (не коммитить) пишет в файл
   `JSON.stringify(UI_MESSAGES, (k, v) => typeof v === 'function' ? 'fn:' + v.toString() : v)` и список имён
   `Object.keys(await import('…/messages/ui'))`.
2. Создать `messages/ui/*.ts` по таблице, `index.ts`, `format.ts`, при необходимости `internal.ts`; удалить
   `messages/ui.ts`.
3. После переноса — тот же скрипт, сравнить оба файла снимка: должны совпасть байт в байт.
4. Обновить упоминания пути `messages/ui.ts` в документах (см. ниже).

## Не делать

- Не менять тексты, не «исправлять» опечатки и склонения — найденное записать строкой в BACKLOG.
- Не трогать другие словари (`messages/reports.ts`, `work-time.ts`, `notifications.ts`) — у них свои экспорты.
- Не переименовывать ключи `UI_MESSAGES` и не менять импорты в клиенте и сервере.

## Тесты

Новых тестов нет — поведение не меняется. Проверка:

| Проверка | Ожидание |
|---|---|
| Снимок `UI_MESSAGES` и список экспортов до и после | совпадают байт в байт |
| `bun run typecheck` | без ошибок во всех пакетах (типы `as const` сохранились: клиент видит литеральные строки) |
| `bun run test -- packages/shared` | зелёные, в том числе `ui.spec.ts` |
| Полный `bun run test` | зелёный, покрытие не ниже порога (тексты используются сервером и клиентом) |
| Проверка кириллицы из CLAUDE.md | пусто |
| `wc -c packages/shared/src/messages/ui/*.ts` | каждый файл ≤ 50 КБ |

## Обновить документы

- [CLAUDE.md](../../../CLAUDE.md): «Беречь контекст» — вместо `shared/src/messages/ui.ts` —
  «`shared/src/messages/ui/` — открывать файл своего экрана»; раздел «Язык» — путь словаря.
- [packages/client/CLAUDE.md](../../../packages/client/CLAUDE.md), «Тексты»: строка — в файл экрана
  `shared/src/messages/ui/<экран>.ts`; коротко перечислить файлы (без ссылки на это задание).
- [docs/PATTERNS.md](../../PATTERNS.md) (строки о `messages/ui.ts`), [docs/modules/shared.md](../../modules/shared.md)
  (строка `messages/ui.ts`), [docs/modules/client.md](../../modules/client.md) (если упоминает путь).

## Готово, когда

- [ ] `messages/ui.ts` удалён, секции — в файлах по таблице, каждый ≤ 50 КБ
- [ ] Снимок `UI_MESSAGES` и список экспортов до и после совпадают
- [ ] Ни один импорт в `packages/client` и `packages/server` не изменился (`git diff --stat` показывает только
      `packages/shared/src/messages/` и документы)
- [ ] `bun run typecheck` и полный `bun run test` зелёные
