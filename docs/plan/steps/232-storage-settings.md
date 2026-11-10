# Шаг 232. Настройки хранения: сроки в базе, применение без перезапуска

**Этап:** вне плана — хранение и архив ([ADR-0047](../../adr/0047-storage-retention-and-events-archive.md)) ·
**Зависит от:** — · **Тип:** серверный

## Цель

Сроки хранения кадров проходов, снимков звонящих и оригиналов PDF, а также срок автоархива событий хранятся в базе и
меняются через API. Новый срок действует сразу, без перезапуска сервера. Значения из `.env` переносятся один раз,
на первом запуске. Экрана в этом шаге нет (шаг 238), архива тоже нет (шаги 234–235): поле автоархива только
хранится и проверяется.

Прочитай: ADR-0047, п. 1–6; ADR-0017, п. 7; ADR-0041 (срок оригиналов); `config/env.schema.ts` и
`app-config.service.ts` (три переменные `*_RETENTION_DAYS`); `devices/events/passage-photo-storage.ts`,
`intercom/missed/intercom-snapshot-store.ts`, `reports/documents/report-original-store.ts` (как читается срок и
заводится таймер); [PATTERNS](../../PATTERNS.md) (модуль, сервис, репозиторий, аудит через `withDomainEvents`).

## 1. База

- Миграция `storage_settings`: таблица по ADR-0047, п. 1 — колонки, `DEFAULT`, CHECK диапазонов (имена CHECK
  `storage_settings_<колонка>_range`), CHECK `id = 1`, `updated_by_user_id` → `users` `ON DELETE SET NULL`.
  CHECK пишутся в `migration.sql` руками. **Строку миграция не вставляет** (п. 2).
- Prisma-модель `StorageSettings` с комментариями `///` у каждого поля (смысл и диапазон).

## 2. Shared

- `shared/src/storage/settings.ts`: константы `STORAGE_LIMITS` (мин/макс/по умолчанию для каждого поля — одна
  таблица, из неё и CHECK в комментарии, и Zod) и `storageSettingsSchema` (Zod): четыре поля,
  `reportOriginalsRetentionDays` — `0` или `30…3650`, `eventsArchiveAfterMonths` — `null` или `3…120`. Тип
  `StorageSettings` (+ `updatedAt`, `updatedBy: { id, name } | null`).
- Тексты ошибок полей — через существующий механизм `fieldErrors` (как в других схемах). Новых кодов ошибок нет.
- Право `system.storage` в `permissions/catalog.ts`: группа `system`, «Хранение данных и архив событий»,
  `implies: ['system.view']`, комментарий со ссылкой на ADR-0047, п. 5.
- Тип аудита `storage.settingsChanged` в каталоге событий: `requiredPermission: 'system.view'`, шаблон
  «Изменены сроки хранения данных», `severity: 'info'`.

## 3. Сервер — модуль `modules/storage/`

```
modules/storage/
  storage.module.ts
  storage-settings.repository.ts   read(db), upsertInitial(db, values), update(db, values, userId)
  storage-settings.service.ts      onModuleInit: создать строку при отсутствии; current(); update(); onChange(listener)
  storage.controller.ts            GET /storage/settings, PUT /storage/settings
```

- **Первый запуск** (`onModuleInit`): строки нет → `upsertInitial` (`INSERT … ON CONFLICT DO NOTHING`) значениями:
  переменная `.env` задана явно и в диапазоне — её значение, иначе — по умолчанию. Затем `read` (вторая копия
  сервера могла успеть первой). Строка есть, а переменная задана и расходится — один `logger.warn` на переменную:
  «PASSAGE_PHOTOS_RETENTION_DAYS больше не действует: срок — в разделе «Система → Хранение» (сейчас 90)». Сообщение
  для разработчика — английское, по правилам языка.
- `env.schema.ts`: у трёх переменных убрать `.default(...)` (станут `optional`), комментарий «только первый
  запуск, ADR-0047, п. 2». `AppConfigService` отдаёт `number | undefined`. Поправить `test-app-config.ts`.
  `.env.example` и [DEV_GUIDE](../../DEV_GUIDE.md) — то же.
- `current()` — синхронно из памяти. До `onModuleInit` вызов — ошибка разработчика (`throw new Error(...)`).
- `update(values, actor)`: `withDomainEvents` → `repository.update` + `AuditWriter.write('storage.settingsChanged',
  { params: { changes: [{ field, from, to }] } })`, только изменённые поля. Ничего не изменилось — без записи
  аудита и без `updated_at`, ответ тот же. После коммита — обновить память и вызвать слушателей `onChange(prev,
  next)`. `params.removed` (итог предпросмотра) добавит шаг 233 — сейчас не писать.
- Контроллер: `GET /storage/settings` — `@RequirePermissions('system.view')`; `PUT /storage/settings` —
  `@RequirePermissions('system.storage')`, тело `storageSettingsSchema`, ответ `StorageSettings`.
- Клиентскую инвалидацию по `storage.settingsChanged` (`SSE_INVALIDATION_MAP`) добавит шаг 238 вместе с экраном.

## 4. Хранилища читают срок из настроек

Во всех трёх хранилищах:

- срок — не поле из конструктора, а `settings.current().<поле>` в момент операции (запись, отдача, уборка,
  `expiresAt` оригинала);
- таймер уборки заводится всегда (раз в час, `sweepIntervalMs`), даже если срок 0. Срок 0 у оригиналов — новые не
  пишутся, а очередная уборка удаляет все существующие (ADR-0047, п. 3);
- `sweepSoon()`: запуск уборки в своей `BackgroundWork` сейчас, а повторные вызовы, пока она идёт, склеиваются в
  один следующий проход;
- `StorageSettingsService.onChange` → `sweepSoon()` у хранилища, чьё поле изменилось. Подписка — в
  `onModuleInit` хранилища. Порядок модулей: хранилища зависят от `StorageModule`, не наоборот.

Тесты, которые раньше задавали срок через `test-app-config`, задают его через настройки (хелпер в `testing/`:
`setStorageSettings(app | prisma, values)`).

## 5. Документы

- [DATA_MODEL.md](../../DATA_MODEL.md) — `storage_settings`.
- Новый [docs/modules/storage.md](../../modules/storage.md): структура, API, правило «срок читается при операции»,
  первый запуск.
- [auth-permissions.md](../../modules/auth-permissions.md) — право `system.storage`.
- [devices.md](../../modules/devices.md), строка «Очистка кадров проходов» — «срок — `storage_settings`».
- ADR-0017, п. 7 и ADR-0041 — строка «срок — на экране, ADR-0047».

## Тесты

- Integration `storage-settings.integration.spec.ts`: CHECK каждого диапазона (по именованному тесту на границу
  снизу и сверху; `0` у оригиналов допустим, `29` — нет; `NULL` у автоархива допустим, `2` — нет); вторая строка
  (`id = 2`) отклоняется.
- `storage-settings.service.spec.ts` (с БД): первый запуск без env — значения по умолчанию; с env 180 — 180; env
  вне диапазона — по умолчанию и предупреждение; второй запуск с другим env — строка не меняется, предупреждение.
- e2e `storage.controller.e2e.spec.ts`: `GET` с `system.view` — 200, без — 403; `PUT` с `system.storage` — 200,
  аудит с изменёнными полями; повтор тех же значений — без новой записи аудита; `PUT` с `system.view` — 403; вне
  диапазона — 400 с `fieldErrors`; суперадмин без явных прав — 200.
- Именованный тест «новый срок кадров действует без перезапуска»: кадр 100-дневной давности → `PUT` 30 дней →
  `sweepSoon` удалил день, без перезапуска приложения.
- Именованный тест «срок 0 у оригиналов включается на лету»: 0 → новый документ без оригинала; 365 → следующий с
  оригиналом.
- Матричный тест прав — новые маршруты обходятся автоматически, правка закрытого списка не нужна.
- Покрытие не ниже порога.
