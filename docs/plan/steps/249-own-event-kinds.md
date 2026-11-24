# 249. Свои виды событий: каталог `EventKind` и перевод кодов ISAPI в драйвере

> Этап 7, фаза 1 · [stage7-launch.md](../stage7-launch.md#фаза-1-фундамент) · ADR-0049 (создаётся этим шагом)

## Зачем

Сейчас смысл события терминала — это код Hikvision: пара чисел `major`/`minor` (`0x5/0x4b` — «Доступ по лицу»).
Каталог этих кодов лежит в общем пакете `shared`, и по ним напрямую считают отчёты, рассылки, журнал, фотоконтроль и
«кто где». Подключить контроллер другого производителя (у него свои коды) — значит переписывать все эти места.
После шага у системы есть свой словарь видов событий (`passage.face`, `door.forcedOpen`, …), а перевод «код
Hikvision → вид» лежит в драйвере. Шаг 250 начнёт писать вид в журнал, шаг 251 переведёт на него отчёты и рассылки
и удалит старый каталог. **Для оператора ничего не меняется**: названия, категории и важность — прежние.

## Прочитать

- `docs/adr/0015-access-events-storage.md` — п. 9; `docs/adr/0023-unified-events-journal.md` — п. 9–10;
  `docs/adr/0046-device-catalog.md` — раздел «Итоги проверки», таблица «База», строка `events.major / minor`
- [devices/AGENTS.md](../../../packages/server/src/modules/devices/AGENTS.md)
- код: `packages/shared/src/events/access-catalog.ts` и `access-catalog.spec.ts` (образец и то, с чем сверять),
  `packages/shared/src/events/index.ts`, `packages/shared/src/index.ts`
- места, где сейчас используются смысловые наборы кодов (только чтобы покрыть их видами, не править):
  `devices/events/device-events.ts` (`STORAGE_ALARM_*`), `devices/passages/passage-outcomes.repository.ts`

## Решения

Уже принято — не пересматривать:

1. **Вид события (`EventKind`) — свой словарь системы**, файл `packages/shared/src/events/kinds.ts`: ключ → категория,
   важность, «хранить по умолчанию», название, «предъявлена карта». Категории и их названия — прежние восемь
   (`passage`, `denied`, `button`, `door`, `remote`, `alarm`, `device`, `intercom`), переезжают в `kinds.ts`.
2. **Ключ вида — `<группа>.<имя>`** латиницей (`passage.face`), группа при создании совпадает с категорией. Ключ
   будет храниться в БД (шаг 250) и **не переименовывается никогда**; название, категория, важность — правятся в
   каталоге без миграции. Категория читается только из каталога, не из ключа.
3. **Один вид — одно название для оператора.** Коды с одинаковым смыслом и названием — один вид (`0x5/0x04` и
   `0x5/0x05` → `denied.cardPinTimeout`). Состав видов — ровно коды нынешнего каталога: каждый код переводится в вид
   с **теми же** категорией, важностью, хранением, названием и признаком карты.
4. **Перевод кода → вид — только в драйвере:** `packages/server/src/modules/devices/driver/isapi-event-kinds.ts`,
   таблица `major → minor → вид`, вложенная как сейчас (minor уникален только внутри major). В `shared` кодов
   производителя в новом коде нет.
5. **Неизвестный код** — событие не теряется: вид `alarm.unknown` для `major 0x1` (класс тревог ISAPI), иначе
   `device.unknown`; важность `info`, хранить; название — шаблон `Событие устройства {code}`, код подставляет тот, кто
   показывает (из сырых колонок). Это нынешнее поведение — без изменений.
6. **Смысловые наборы — видами:** тревоги двери, «дверь открыта» (датчик), «нажата кнопка выхода», причины открытия
   двери, проходы, потеря событий на терминале — константы в `kinds.ts` рядом с каталогом.
7. **Переходный период 249–251:** старый `access-catalog.ts` остаётся и работает как сейчас; его типы
   `AccessEventCategory`, `AccessEventDefinition` и `ACCESS_EVENT_CATEGORIES` становятся псевдонимами из `kinds.ts`.
   Тест сверяет старый каталог с переводом, пока шаг 251 не удалит старый.

## Сделать

1. `docs/adr/0049-own-event-kinds.md` — ADR по формату соседних (Дата, Статус, Шаги, Контекст, Решение,
   Последствия): решения 1–7, плюс что пишется при приёме и хранится (шаг 250), сырые `major`/`minor` остаются для
   диагностики, лог неизвестного кода — один раз на код за запуск (делает шаг 250), повторный перевод строк
   `*.unknown` после пополнения таблицы — миграцией данных того выпуска. Строка в `docs/adr/README.md`.
   Статусы: ADR-0015 и ADR-0023 — «п. 9 заменяется ADR-0049 (шаги 250–251)»; ADR-0046 — строка `events.major/minor`
   заменена ADR-0049.
2. `packages/shared/src/events/kinds.ts`:
   - `EVENT_KIND_CATEGORIES` (перенос `ACCESS_EVENT_CATEGORIES`), `type EventKindCategory`;
   - `interface EventKindDefinition { category; severity; storedByDefault; title; byCard? }`;
   - `EVENT_KINDS` — `as const satisfies Record<string, EventKindDefinition>`, `type EventKind = keyof typeof EVENT_KINDS`;
     `UNKNOWN_EVENT_KINDS = ['alarm.unknown', 'device.unknown']`;
   - `isEventKind(value: string): value is EventKind` (через `Object.hasOwn`);
   - `eventKindTitle(kind, code: string | null): string` — подставляет `{code}` у неизвестных;
   - наборы: `DOOR_ALARM_KINDS` (`door.forcedOpen`, `door.notClosedInTime`), `DOOR_OPENED_KIND`,
     `EXIT_BUTTON_PRESSED_KIND`, `DOOR_UNLOCK_CAUSE_KINDS`, `PASSAGE_EVENT_KINDS` (по категории `passage`),
     `EVENTS_LOST_KINDS` (`alarm.eventStorageFull`, `alarm.passageStorageFull`).
   - Экспорт — из `events/index.ts` и `shared/src/index.ts`.
3. `packages/shared/src/events/access-catalog.ts`: категории и типы — псевдонимы из `kinds.ts`, остальное без
   изменений.
4. `packages/server/src/modules/devices/driver/isapi-event-kinds.ts`: `ISAPI_EVENT_KINDS` (major → minor → вид) и
   `isapiEventKind(major, minor): EventKind`.
5. Комментарии кода — по-русски в новых файлах.

## Не делать

- Колонку вида в `events`/`events_archive`, запись вида при приёме, лог неизвестного кода, перевод старых строк —
  шаг 250.
- Переводить журнал, отчёты, рассылки, фотоконтроль, «кто где», фильтры на вид; удалять `access-catalog.ts`;
  тест-сторож `major`/`minor` вне драйвера — шаг 251.
- Менять названия, категории, важность любого кода; добавлять коды, которых нет в нынешнем каталоге.

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `shared/src/events/kinds.spec.ts` › «ключ вида — группа и имя латиницей» | формат `^[a-z]+\.[a-z][A-Za-z0-9]*$` у каждого ключа |
| `kinds.spec.ts` › «у каждого вида есть название и категория из списка» | непустое название, категория из `EVENT_KIND_CATEGORIES` |
| `kinds.spec.ts` › «шаблон кода — только у неизвестных видов» | `{code}` есть у `*.unknown` и больше ни у кого |
| `kinds.spec.ts` › «isEventKind не принимает чужое и ключи прототипа» | `'constructor'`, `'toString'`, `''`, `'passage'` — нет |
| `kinds.spec.ts` › «название неизвестного вида — с кодом производителя» | `eventKindTitle('device.unknown', '0x5/0x99')` |
| `driver/isapi-event-kinds.spec.ts` › «каждый код старого каталога переводится в вид с тем же описанием» | категория, важность, хранение, название, признак карты |
| `isapi-event-kinds.spec.ts` › «в таблице перевода ровно коды старого каталога» | ни лишних, ни пропущенных |
| `isapi-event-kinds.spec.ts` › «каждый известный вид достижим из таблицы» | нет видов без кода |
| `isapi-event-kinds.spec.ts` › «неизвестный код: тревога по major 0x1, иначе устройство — как в старом каталоге» | вид и описание совпадают с `describeAccessEvent` |
| `isapi-event-kinds.spec.ts` › «minor различается по major» | `0x2/0x400` и `0x3/0x400` — разные виды |
| `isapi-event-kinds.spec.ts` › «смысловые наборы совпадают со старыми кодами» | `DOOR_ALARM_CODES`, `DOOR_OPENED_CODE`, `EXIT_BUTTON_PRESSED_CODE`, `DOOR_UNLOCK_CAUSE_CODES`, `PASSAGE_CODES`, `0x1/0x40b` и `0x1/0x442` |

Замер не нужен: запросы и приём не меняются.

## Обновить документы

- `docs/adr/0049-own-event-kinds.md`, `docs/adr/README.md`, строки «Статус» ADR-0015, 0023, 0046
- `docs/modules/shared.md` — строка `events/kinds.ts`; строка `access-catalog.ts` — «до шага 251»
- `docs/modules/devices/structure.md` — строка `driver/`: таблица перевода
- `docs/iflow/event-codes.md` — шапка: перевод в виды — `isapi-event-kinds.ts`
- `packages/server/src/modules/devices/AGENTS.md` — правило: наружу из драйвера — вид, а не код (ADR-0049)

## Готово, когда

- [ ] ADR-0049 принят и в оглавлении; статусы ADR-0015, 0023, 0046 ссылаются на него
- [ ] каждый код нынешнего каталога переводится в вид с тем же описанием, неизвестный — как сейчас (тесты выше)
- [ ] поведение журнала, отчётов, рассылок не изменилось: их код не тронут, их тесты зелёные
- [ ] `bun run typecheck` и полный `bun run test` зелёные, покрытие не ниже порога; `bun run docs:check` — 0 битых
