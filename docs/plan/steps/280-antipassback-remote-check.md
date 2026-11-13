# 280. Запрет повторного прохода: удалённая проверка в драйвере и решение сервера

> Этап 7, фаза 3 · [stage7-launch.md](../stage7-launch.md#запрет-повторного-прохода-antipassback--что-входит) · ADR шага 277 ·
> ADR границы драйвера (шаг 269), ADR-0049, ADR-0016 · после шагов 278, 279 и шагов переноса настроек терминала
> и приёма событий в драйвер (шаг 269 их пишет)
> Метки: —

## Зачем

Правило, настройки и положение человека есть (278–279), но терминал о них не знает и пускает всех, у кого есть
доступ. После шага терминал двери зоны с запретом перед открытием спрашивает сервер. Сервер за доли секунды
отвечает «пустить» или «нет» и отдаёт текст на экран. Сценарий: Петров вошёл по лицу, протянул карту через турникет
коллеге, тот прикладывает её через секунду — терминал пишет «Запрет повторного прохода». Без сервера терминал
пускает (решение заказчика). Остальные терминалы проверку не включают и сервер не ждут.

## Прочитать

- ADR шага 277 — «Решение» целиком, особенно канал (п. 4), возможность драйвера (п. 5), время (п. 6);
  `docs/iflow/recon/F-KD-3323PMC-V4.48.40/acs/remote-check.log.md` (разведка 277)
- ADR границы драйвера (шаг 269) — «Решение»: возможности, общие причины ошибок, как экран узнаёт возможность
- `packages/server/src/modules/devices/CLAUDE.md`; `docs/modules/devices/terminal-traps.md` — что добавила разведка 277
- `docs/modules/devices/structure.md` — `events/`, `settings/`, `runtime/`
- код: интерфейс драйвера и `IsapiDriver`, `InMemoryDriver` (в том виде, что оставили шаги переноса 269);
  `devices/events/device-event-streams.ts` (`onCenterCall` — образец сигнала из потока), `events/event-stream.ts`;
  `devices/events/device-passage-photos.ts` (тик настройки терминала: при подключении, при изменении, раз в час;
  `AcsCfg` целиком); `devices/settings/device-terminal-settings.ts` (одна задача очереди на чтение и запись `AcsCfg`);
  `devices/runtime/device-lane.ts` (`LanePriority`); `devices/connection/device-capabilities.ts`
  (`CAPABILITIES_READ_VERSION`); `intercom/sip/sip-advertised-host.ts`; `devices/driver/isapi-event-kinds.ts`;
  `shared/src/events/kinds.ts`; `modules/antipassback/*` (278–279); `personas/personas.repository.ts`
  (`findIdsByTerminalNosIncludingDeleted`); `testing/fake-isapi-device.ts` (`addEvents`, сигналы потока)
- тесты: `devices/device-resilience.load.spec.ts`, `system/event-loop/event-loop-lag.load.spec.ts` (образцы замера)

## Решения

Уже принято — не пересматривать:

1. **Возможность драйвера `remoteCheck`** — по ADR границы драйвера, на своих типах, без полей ISAPI:
   - в возможностях устройства: `remoteCheck: { textMaxLength, textUnit: 'chars' | 'bytes', timeoutSeconds: { min,
     max } } | null` (из capabilities терминала; `null` — не умеет);
   - `configureRemoteCheck(config: RemoteCheckConfig | null)` — `null` выключает; `RemoteCheckConfig`:
     `{ timeoutSeconds; whenServerUnreachable: 'allow'; listener: RemoteCheckListener | null }` (адрес сервера и
     учётка — только для канала, где терминал приходит сам);
   - запрос — сигнал драйвера `onRemoteCheck(deviceId, request)`, `RemoteCheckRequest`: `{ requestId; employeeNo;
     occurredAt; readerNo | null }`; ответ — `answerRemoteCheck(deviceId, request, { allow: boolean; text: string |
     null })`. Как запрос приходит и уходит ответ (поток и `PUT`, или входящий HTTP) — дело драйвера, по каналу
     ADR 277.
   Общий код не знает `AcsCfg`, `checkResult`, `serialNo`.
2. **Где проверка включена.** Терминал двери, у которой зона двери или вторая сторона — зона с запретом, а
   направление терминала задано, и драйвер умеет `remoteCheck`. Остальным — выключена (проходы там не ждут
   сервера). Таймаут — **3 с** (если разведка 277 не дала причины для другого числа). Без сервера — пускать
   (решение заказчика). Терминал сначала проверяет свои права (Д6 разведки), сервер решает только о повторе.
3. **Настройка терминалов** — тик по образцу `DevicePassagePhotos`: при подключении, при изменении (`audit.committed`
   с `antipassback.*`, `device.placementChanged`, `device.deleted`, смена возможностей) и раз в час: прочитать →
   сравнить → записать при отличии. Только принятые устройства. Запись `AcsCfg` — **в одной задаче очереди** с
   другими писателями `AcsCfg` (кадры проходов, настройки терминала) или одним методом драйвера, который пишет
   все наши поля разом — как решили шаги переноса 269: иначе запись одного между чтением и записью другого вернёт
   старое значение (ловушка `device-terminal-settings.ts`).
4. **Условие «вход и выход через терминал» (шаг 278) учитывает возможность.** Вход и выход считаются только через
   терминалы, которые умеют `remoteCheck`; остальные двери зоны — в `AntipassbackSettings.zones[].unsupported`
   (подсказка «терминал не умеет проверку — через эту дверь запрет не действует»). `lostZones` при переносе и
   удалении — по тому же правилу.
5. **Решение** (`AntipassbackDecisions.decide`):
   1. сотрудник по номеру на терминале (`findIdsByTerminalNosIncludingDeleted`); не найден → пустить (запрет судит
      только своих);
   2. направление — по размещению двери из памяти (перечитывается по `audit.committed` с `device.*`), как у приёма
      событий (`eventMovement` с категорией прохода);
   3. положение: «пропущен, но ещё не записан» (п. 6) новее строки журнала — берётся он, иначе `positionOf` (279);
   4. `antipassbackVerdict` (278) с зонами и исключениями из `current()`;
   5. ответ: пустить → `{ allow: true, text: null }`; отказ → `{ allow: false, text: current().denialText }`;
      исключение → пустить.
   Решения одного сотрудника идут **по очереди** (замок в памяти по `personaId`): карта, протянутая на соседний
   турникет, не проскочит между чтением положения и записью «пропущен».
6. **«Пропущен, но ещё не записан».** Проход попадает в журнал через курсор с задержкой (ADR-0016). Если сервер
   ждёт записи, карта, переданная назад через 1–2 с, пройдёт. Поэтому после «пустить» с движением через зону с
   запретом сервер запоминает в памяти `{ personaId → territoryId (куда), deviceId, requestId, at }`. Запись
   забывается: по `journal.committed`, когда пришла строка этого прохода (или любой более поздний проход
   сотрудника); через 60 с; по сбросу (`antipassback.reset`, 279). Переживать перезапуск не нужно: после запуска
   положение берётся из журнала, а запрос, оборванный перезапуском, терминал решил сам.
7. **Время и отказ сервера.** Ответ — сразу после решения, запись решения в БД — **после** ответа (п. 8), не на
   пути к двери. Запрос положения — с `statement_timeout` 500 мс. Ошибка, тайм-аут, нет настроек — **пустить** и
   строка лога (без тела запроса): медленный сервер не должен закрыть проходную. Цель — ответ сервера ≤ 100 мс p99
   на ПК, ≤ 1 с у терминала на плате.
8. **Решения-нарушения хранятся.** Неизменяемая таблица `antipassback_decisions` — только отказы (`denied`) и
   исключения (`exempt`; обычные «пустить» не пишутся — 8000 строк в день ни о чём). Ключ — событие терминала
   `(device_id, occurred_at, serial_no)`, как у `passage_outcomes` (Д1 разведки: `serialNo` события = номер запроса,
   время = время запроса). Колонки: `persona_id`, `verdict` (CHECK `IN ('denied','exempt','unchecked')` — третье
   значение пишет шаг 281), `reason` (CHECK `IN ('alreadyInside','notInside')`), `territory_id`, `decided_at`.
   Без FK. Только `INSERT` (с `skipDuplicates`: повтор запроса — та же строка) — в запрет №4 корневого `CLAUDE.md`.
9. **Канал «терминал приходит сам»** (если ADR 277 выбрал его): маршрут `@Public()` в модуле устройств, тело ≤
   64 КБ, устройство узнаётся по учётке, которую сервер записал ему в `httpHosts` (на каждое устройство своя, как SIP:
   `accounts.ensure`), и по адресу источника = адресу устройства; иначе 401 без тела. Адрес сервера для терминала —
   `localAddressToward(device.host)` или переменная окружения (как `INTERCOM_SIP_ADVERTISED_HOST`). Маршрут — в
   закрытый список `access.matrix.e2e.spec.ts`.
10. **Вид события отказа** — свой (ADR-0049): код, который терминал пишет при отказе сервера (Р4), — строка
    `isapi-event-kinds.ts` и вид `denied.remoteCheck` («Отказ: проверка сервера», категория `denied`) в
    `shared/events/kinds.ts`. Причина («уже в зоне «Склад»») — из `antipassback_decisions`, шаг 281.

## Сделать

**shared**

- `events/kinds.ts`: `denied.remoteCheck` (п. 10); `devices/` (тип возможностей устройства) — `remoteCheck` (п. 1).
- `schemas/antipassback.ts`: `AntipassbackSettings.zones[].unsupported` (п. 4).

**server — драйвер**

- Интерфейс драйвера — возможность и методы п. 1; `IsapiDriver` — реализация по каналу ADR 277 (поля `AcsCfg`:
  `remoteCheckDoorEnabled`, `checkChannelType`, `remoteCheckTimeout`, `offlineDevCheckOpenDoorEnabled: true`,
  `needDeviceCheck: true`, `remoteCheckUserTypeList: ['normal']` и что ещё потребовала разведка); разбор запроса и
  ответ — внутри драйвера; ошибки — общими причинами.
- `connection/device-capabilities.ts` — чтение `remoteCheck` из capabilities терминала; `CAPABILITIES_READ_VERSION`
  + 1.
- `isapi-event-kinds.ts` — строка кода отказа (п. 10); её случай — в `isapi-event-kinds.spec.ts`.
- `InMemoryDriver` — возможность и методы; `testing/fake-isapi-device.ts` — удалённая проверка: включается записью
  `AcsCfg`, `presentForRemoteCheck(employeeNo)` шлёт запрос по каналу, ждёт ответ до таймаута, пишет в свой журнал
  проход или отказ (как терминал по Р4), без ответа — пускает; счётчик запросов для тестов.

**server — модуль `antipassback/`**

- `antipassback-terminals.ts` (тик, п. 2–3): желаемое для каждого устройства — `RemoteCheckConfig` или `null`;
  состояние «включено / выключено / не умеет / ошибка» — в памяти для health и диагностики устройства (одна строка:
  «Запрет повторного прохода: проверка сервером включена»).
- `antipassback-pending.ts` — п. 6.
- `antipassback-decisions.ts` — п. 5, 7, 8; подписка на `onRemoteCheck` драйверов.
- `antipassback.repository.ts` — `insertDecision(db, …)`; `findZoneDoors` — с возможностью устройства (п. 4).
- Миграция `antipassback_decisions` (п. 8); `CLAUDE.md` (корень) — запрет №4.
- (если канал «приходит сам») маршрут и учётка устройства (п. 9).

**BACKLOG** — проверка на живом терминале уже стоит хвостом T126 (`Ф5 · терминал`); дополнить его тем, что не
проверяет фейк (найдено при работе).

## Не делать

- Причину отказа в журнале, «прошёл без проверки» и отчёт — шаг 281; экран — шаг 282.
- Свой antipassback терминала (`AntiSneakCfg`) — отложен (D11).
- Гостей и чёрный список через удалённую проверку — отдельная функция; `remoteCheckUserTypeList` — только `normal`.
- Режим «без сервера — не пускать» — отклонён заказчиком.
- Рассылку о нарушении — заказчик решил «только журнал и отчёт».

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `antipassback-decisions.integration.spec.ts` › «второй вход через секунду, до записи прохода в журнал, — отказ» | п. 6 |
| `antipassback-decisions.integration.spec.ts` › «выход без входа — отказ «не входил»» | |
| `antipassback-decisions.integration.spec.ts` › «положение неизвестно — пустить; чужой номер — пустить» | |
| `antipassback-decisions.integration.spec.ts` › «исключение — пустить, строка exempt» | |
| `antipassback-decisions.integration.spec.ts` › «два терминала одновременно для одного сотрудника — пущен один» | замок п. 5 |
| `antipassback-decisions.integration.spec.ts` › «запрос положения не ответил за 500 мс — пустить, строка лога» | п. 7 |
| `antipassback-decisions.integration.spec.ts` › «сброс забывает пропущенного» | |
| `antipassback-decisions.integration.spec.ts` › «пропущенный забывается, когда пришла строка его прохода» | |
| `antipassback-decisions.integration.spec.ts` › «повтор того же запроса — одна строка решения» | `skipDuplicates` |
| `antipassback-terminals.e2e.spec.ts` › «проверка включается только на терминалах дверей зон с запретом» | фейк: `AcsCfg` |
| `antipassback-terminals.e2e.spec.ts` › «зону выключили — проверка выключена за один тик» | |
| `antipassback-terminals.e2e.spec.ts` › «запись AcsCfg не теряет кадры проходов» | п. 3: оба поля после двух писателей |
| `antipassback-terminals.e2e.spec.ts` › «терминал не умеет — не включается, дверь в unsupported, вход через неё не считается» | п. 4 |
| `antipassback-remote-check.e2e.spec.ts` › «фейк: отказ — текст настроек на «экране», строка denied.remoteCheck в журнале» | весь путь |
| `antipassback-remote-check.e2e.spec.ts` › «сервер остановлен — фейк пускает после таймаута» | |
| (канал «приходит сам») `antipassback-remote-check.e2e.spec.ts` › «чужая учётка или адрес — 401 без тела» | |
| `access.matrix.e2e.spec.ts` (есть) | новый `@Public` — в закрытом списке |
| `antipassback.guard.spec.ts` › «по antipassback_decisions — только INSERT» | |

Замер (новый путь приёма): `antipassback.load.spec.ts` › «ответ на проверку под нагрузкой» — 20 фейковых терминалов
по 2 запроса в секунду 60 с, одновременно табель за месяц на 2000 сотрудников и поток проходов: время ответа
сервера p99 ≤ 100 мс, максимум ≤ 500 мс (ПК), запросов к БД на решение — не больше двух. Цифры — в шапку спека и в
строку 280 плана этапа; на плате — пункт T126.

## Обновить документы

- `docs/modules/antipassback.md` — «Удалённая проверка»: где включена, решение, «пропущен, но не записан», время,
  отказ сервера
- `docs/modules/devices/structure.md` — возможность `remoteCheck` одной строкой; `docs/modules/devices/health.md` —
  строка состояния
- `docs/DATA_MODEL.md` — `antipassback_decisions`; корневой `CLAUDE.md` — запрет №4
- ADR шага 277 — цифры замера в «Последствия»

## Готово, когда

- [ ] Терминал двери зоны с запретом спрашивает сервер; повторный вход и выход без входа — отказ с текстом на экране;
  остальные терминалы проверку не включают.
- [ ] Карта, переданная назад до записи прохода в журнал, не проходит.
- [ ] Без сервера и при его ошибке проход открывается.
- [ ] Общий код не знает полей ISAPI удалённой проверки: всё — в драйвере.
- [ ] Замер записан, пороги выдержаны.
- [ ] `bun run typecheck` и полный `bun run test` зелёные, покрытие не ниже порога.
