# 279. Запрет повторного прохода: положение человека, сброс вручную и по расписанию

> Этап 7, фаза 3 · [stage7-launch.md](../stage7-launch.md#запрет-повторного-прохода-antipassback--что-входит) · ADR шага 277 ·
> ADR-0029 (присутствие) · после шага 278
> Метки: —

## Зачем

Запрет решает по тому, где человек сейчас. Кто вышел «криво» (по кнопке, за коллегой), тот для системы остаётся
внутри, и утром его не пустят. Для этого есть сброс: охранник сбрасывает одного, администратор — всех или по
расписанию («каждые N дней в 03:00»). Заказчик решил так: сброс забывает положение только для запрета, а убирать ли
человека заодно с табло «Кто на объекте» и из эвакуационного списка — выбор в настройках, сразу «не убирать». Иначе
ночной сторож, вошедший в 22:00, в 04:00 пропал бы из эвакуационного списка. После шага есть: положение человека
для запрета, сброс через API, расписание, выбор для табло и список «числятся внутри» для экрана сброса.

## Прочитать

- ADR шага 277 — «Решение» п. 2, 8
- `docs/modules/reports/presence.md` — «Присутствие» целиком; `docs/modules/reports/effective-passages.md` —
  «Состоявшийся проход»
- код: `reports/sql/presence.sql.ts` (`presenceSql`, `PRESENCE_LOOKBACK_DAYS`, запас «из будущего»),
  `reports/sql/effective-passages.sql.ts`, `reports/presence/presence.service.ts` (`snapshot`, `summary`, `read`,
  `statement_timeout`), `personas/personas.repository.ts` (`activePersonasSql`);
  `storage/events-auto-archive.ts` и `storage/storage-clock.ts` (образец тика: `BackgroundWork`, интервал и часы
  через DI, проверка при запуске); `shared/src/time/zoned.ts` (`zonedInstant`, `addDays`, `zonedDateString`);
  `modules/antipassback/*` (шаг 278)
- тесты: `reports/sql/presence.integration.spec.ts`, `reports/presence/presence.e2e.spec.ts`

## Решения

Уже принято — не пересматривать:

1. **Положение для запрета** — как у табло: последний состоявшийся проход сотрудника с направлением
   (`effectivePassagesSql`) за `[now − 14 дней, now + 5 мин)`, но **только после последнего сброса** — его личного
   или «всех». Нет такого прохода — «неизвестно» (`{ known: false }`), запрет пускает в обе стороны. Таблицы «где
   сейчас» нет, как и у табло (ADR-0029, п. 4): одна SQL-функция, общая с `presenceSql`.
2. **Сброс — строка в неизменяемой таблице** `antipassback_resets`: время, сотрудник (`NULL` — все), источник
   (`manual` / `scheduled`), кто. Только `INSERT` — таблица добавляется в запрет №4 корневого `AGENTS.md`. Журнал —
   `antipassback.reset` в той же транзакции (`withDomainEvents`): один сотрудник — с `personaId`; выбранные — одна
   запись с числом (`affectedCount`); все — «всех»; по расписанию — без оператора.
3. **Выбор «сброс убирает с табло»** (`reset_clears_presence`, по умолчанию `false`). Включён — `presenceSql`
   применяет то же условие «после последнего сброса»: человек пропадает с табло, из эвакуационного списка, отчётов
   «Кто на объекте» и «Эвакуационный список» и из Telegram до следующего прохода. Условие действует на все сбросы
   (табло считается, а не хранится): включили выбор — сразу пропадают те, чей последний проход раньше последнего
   сброса. Выключен — табло как сейчас.
4. **Расписание** — «каждые N дней в ЧЧ:ММ» по поясу сервера (как отчёты и рассылки): `N` — 1…30, время —
   минуты суток 0…1439. Хранится `next_scheduled_reset_at` — следующий срок. Включили или поменяли — срок
   пересчитывается: сегодня в ЧЧ:ММ, если ещё не наступило, иначе завтра. После сброса — `срок + N дней`, пропуская
   прошедшие. Сервер был выключен в срок — **один** сброс при запуске (а не по одному на каждый пропущенный срок):
   иначе утром не войдут те, кто забыл выйти.
5. **Тик расписания** — по образцу `EventsAutoArchive`: раз в минуту (`BackgroundWork`, интервал и часы через DI),
   плюс проверка при запуске и после сохранения настроек. Сброс по расписанию — та же операция, что ручной «всех», с
   `actor: null`.
6. **Список «числятся внутри»** — для экрана сброса (шаг 282) и выбора: люди, чьё положение для запрета — зона с
   запретом. Сотрудник (имя текущее), подразделение, зона, с какого времени, дверь; по ФИО. Мимо лимитера отчётов,
   но в транзакции `READ ONLY` с `statement_timeout` 5 с и `work_mem` 16 МБ — как `PresenceService.snapshot`.
7. **Выбранных за раз — до 5000** (предел системы, как у импорта). «Всех» — одна строка с `persona_id NULL`.
8. **После сброса** — доменное событие `antipassback.reset` (`{ personaIds } | { all: true }`, после коммита): шаг 280
   забывает по нему «пропущенных, но ещё не записанных».

## Сделать

**shared**

- `schemas/antipassback.ts`: `antipassbackResetSchema` — `{ personaIds: uuid[] (1…5000, без повторов) }` или
  `{ all: true }`; в `saveAntipassbackSettingsSchema` — `scheduledReset: { enabled, everyDays (1…30), at
  ('ЧЧ:ММ') }`, `resetClearsPresence: boolean`. В `AntipassbackSettings` — те же поля и `nextScheduledResetAt`
  (`string | null`).
- `AntipassbackInsideItem`: `{ personaId, name, department: { id, name } | null, territory: { id, name },
  since, deviceName: string | null }`.
- `events/catalog.ts`: `antipassback.reset` — «Сброшен запрет повторного прохода: {who}» (`{who}` — ФИО / «N
  сотрудников» / «все»; «по расписанию» — словарём), `requiredPermission: 'antipassback.reset'`.
- `settingsChangesSummary` (шаг 278) — расписание и выбор для табло.

**server**

- Миграция `antipassback_resets`:
  - `antipassback_resets` — `id bigserial PK`, `reset_at timestamptz NOT NULL DEFAULT now()`, `persona_id uuid NULL`,
    `source text NOT NULL` (CHECK `IN ('manual','scheduled')`), `actor_user_id uuid NULL`. **Без FK** (живёт столько
    же, сколько журнал, как `passage_outcomes`). Индексы: `(persona_id, reset_at DESC) WHERE persona_id IS NOT NULL`
    и `(reset_at DESC) WHERE persona_id IS NULL` — руками в `migration.sql`.
  - `antipassback_settings`: `scheduled_reset_enabled bool DEFAULT false`, `scheduled_reset_every_days smallint
    DEFAULT 1` (CHECK 1…30), `scheduled_reset_minute smallint DEFAULT 180` (CHECK 0…1439),
    `next_scheduled_reset_at timestamptz NULL` (CHECK: задан ⇔ расписание включено), `reset_clears_presence bool
    DEFAULT false`.
- `antipassback/antipassback-positions.sql.ts`: `lastResetSql(personaColumn)` — подзапрос «время последнего сброса
  сотрудника или всех» (`GREATEST` двух); `positionsSql({ now, personaIds? })` → `persona_id`, `territory_id`
  (`NULL` — снаружи), `since`, `device_id` — по п. 1 на `effectivePassagesSql` и `activePersonasSql` (свой `WHERE
  kind IN` — ошибка ревью).
- `AntipassbackPositions`: `positionOf(db, personaId, now)` → `Position` (шаг 278) — один сотрудник, индекс
  `persona_id` (его зовёт решение шага 280, должно быть быстрым); `inside(db, now)` → `AntipassbackInsideItem[]` (п. 6).
- `reports/sql/presence.sql.ts`: `PresenceScope.afterResets?: boolean` — то же условие `lastResetSql`;
  `PresenceService` передаёт `resetClearsPresence` из `AntipassbackSettingsService.current()` во все вызовы
  (`snapshot`, `summary`, `read`). Модуль отчётов импортирует модуль запрета, не наоборот.
- `antipassback-resets.service.ts`: `reset(dto, actor | null, source)` — п. 2, 7, 8; одна транзакция; ответ —
  `{ count }` (сколько сотрудников; «все» — число людей, числившихся внутри до сброса).
- `antipassback-scheduler.ts` — п. 4–5: `nextScheduledReset(settings, from, timeZone)` (чистая, рядом спек) на
  `zonedInstant` и `addDays`; тик; после сброса — `next_scheduled_reset_at` в той же транзакции, что строка сброса.
- `antipassback-settings.service.ts`: сохранение расписания и выбора; пересчёт срока (п. 4).
- Контроллер: `GET /api/antipassback/inside` (`antipassback.reset`) → `AntipassbackInsideItem[]`;
  `POST /api/antipassback/resets` (`antipassback.reset`, `antipassbackResetSchema`) → `{ count }`. Неизвестный
  сотрудник в списке — `common.validation` (`fieldErrors.personaIds`), удалённый — сбрасывается (вреда нет).
- `AGENTS.md` (корень), запрет №4 — `antipassback_resets` в список неизменяемых.

## Не делать

- Решение на терминале — шаг 280; экран — шаг 282.
- Сброс по зоне («всех в «Складе»») — заказчик просил одного, выбранных и всех.
- Отдельную таблицу положения или кэш «где сейчас» — п. 1.
- Менять `effectivePassagesSql`.

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `antipassback-positions.integration.spec.ts` › «последний проход с направлением — положение; без направления пропускается» | |
| `antipassback-positions.integration.spec.ts` › «сброс сотрудника после прохода — неизвестно; проход после сброса — снова известно» | |
| `antipassback-positions.integration.spec.ts` › «сброс всех действует на каждого» | |
| `antipassback-positions.integration.spec.ts` › «проход старше 14 дней — неизвестно; отказ, abandoned и кнопка — не проходы» | |
| `antipassback-positions.integration.spec.ts` › «inside — только люди в зонах с запретом, по ФИО» | |
| `antipassback-scheduler.spec.ts` › «каждые 2 дня в 03:00 — 15-го, 17-го, 19-го» | `nextScheduledReset` |
| `antipassback-scheduler.spec.ts` › «включили в 10:00 на 03:00 — первый срок завтра» | |
| `antipassback-scheduler.spec.ts` › «сервер был выключен три срока — один сброс при запуске, следующий — в будущем» | |
| `antipassback-scheduler.spec.ts` › «срок по поясу сервера, а не UTC» | |
| `antipassback-resets.e2e.spec.ts` › «сброс одного — строка, журнал с ФИО, событие после коммита» | |
| `antipassback-resets.e2e.spec.ts` › «сброс выбранных — одна запись журнала с числом» | |
| `antipassback-resets.e2e.spec.ts` › «сброс по расписанию — без оператора, срок сдвинут в той же транзакции» | |
| `antipassback-resets.e2e.spec.ts` › «antipassback.reset достаточно; без права — 403» | |
| `antipassback-resets.e2e.spec.ts` › «больше 5000 — 400» | |
| `presence.e2e.spec.ts` › «выбор выключен — сброс не меняет табло и эвакуационный список» | |
| `presence.e2e.spec.ts` › «выбор включён — сброшенный пропадает с табло до следующего прохода» | |
| `antipassback.guard.spec.ts` › «по antipassback_resets — только INSERT» | обход кода, как `personas/history/persona-history.guard.spec.ts` |

Замер (меняется запрос табло): `antipassback.load.spec.ts` › «положение одного сотрудника» — 2000 сотрудников, месяц
проходов, 300 сбросов: p99 `positionOf` ≤ 20 мс (ПК); «inside» — не дольше `snapshot` того же объёма плюс 50 %;
`reports.load.spec.ts` › «GET /presence (снимок табло) — < 300 мс» (есть) — проходит и с включённым `afterResets`. Цифры — в шапку спека.

## Обновить документы

- `docs/modules/antipassback.md` — «Положение», «Сброс», «Расписание», API
- `docs/modules/reports/presence.md` — «Правило»: условие сброса при включённом выборе
- `docs/DATA_MODEL.md` — `antipassback_resets`, новые колонки `antipassback_settings`
- корневой `AGENTS.md` — запрет №4

## Готово, когда

- [ ] Положение для запрета учитывает сброс; табло меняется от сброса только при включённом выборе.
- [ ] Сброс одного, выбранных и всех работает через API с одним правом `antipassback.reset` и пишет журнал.
- [ ] Расписание «каждые N дней в ЧЧ:ММ» срабатывает по поясу сервера; пропущенный срок — один сброс при запуске.
- [ ] Замер записан, пороги выдержаны.
- [ ] `bun run typecheck` и полный `bun run test` зелёные, покрытие не ниже порога.
