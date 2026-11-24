# 258. Устройства: понятная причина «модель не из справочника», «оставить своих» без перезаливки лиц, догон и отказ Desfire

> Этап 7, фаза 2 · [stage7-launch.md](../stage7-launch.md) · ADR-0046, ADR-0044, ADR-0049 · закрывает хвосты: T016,
> T119, T120, T123

## Зачем

- После отката системы на выпуск без модели терминала часть экранов отвечает «не настроено» или молчит, а не
  «модель не из справочника этого выпуска» — оператор ищет ошибку в адресе и пароле (T016).
- Терминал, принятый с «оставить сотрудников системы», после записи `UserInfo` снимает и заново заливает лица всех
  своих — часы работы и секунды без доступа у каждого (T119).
- Нет теста, что догон месяцев проходов не задерживает живые события (T120).
- Отказ по карте Desfire (`0x5/0xbc`) пишется «Событием устройства», не попадает в «Нарушения» и рассылку отказа
  (T123).

## Прочитать

- `packages/server/src/modules/devices/AGENTS.md`
- `docs/adr/0046-device-catalog.md` — п. 5; `docs/adr/0044-device-discovery-activation-adoption.md` — п. 12; `docs/adr/0049-own-event-kinds.md` — п. 7
- `docs/modules/devices/adoption.md` — раздел о «Оставить сотрудников системы»
- код: `connection/device-clients.ts` (`connectionGap`), `connection/device-connections.ts` (строка с `modelUnknown`
  — образец перевода), `settings/device-reachable.ts`, `sync/deep-reconcile.service.ts`,
  `capture/device-capture.service.ts`, `intercom/media/intercom-media-hub.ts`, `sync/device-sync.repository.ts`
  (`recordKeptPersons`), `sync/round-planner.ts` (`candidateOf`, `standsOnUnknownTemplate`),
  `adoption/device-adoption.service.ts` (`keepOwn`), `driver/isapi-event-kinds.ts`, `shared/src/events/kinds.ts`,
  миграция `20261112120000_event_kind` (образец перевода строк), `events/device-events.ts` (приём догона)

## Решения

Уже принято — не пересматривать:

1. **Причина — одной функцией.** `connectionGapError(gap, params): AppException` рядом с `connectionGap`:
   `modelUnknown` → `device.modelUnknown`, `notConfigured` → `device.notConfigured`, `certificateNotConfirmed` →
   `device.certificateNotConfirmed`. Все места, которые сейчас бросают `device.notConfigured` на любой `gap`
   (`device-reachable.ts`, `deep-reconcile.service.ts`, снятие терминалом), — через неё. Видео домофонии
   (`intercom-media-hub.ts`) возвращает `null` — оставить, но причину для экрана брать из той же функции, если экран
   её показывает; если нет — не добавлять.
2. **«Оставить своих» — лицо на терминале считается записанным.** При принятии `keepOwn` своему, у которого
   терминал показывает лицо (`numOfFace > 0` в списке `UserInfo` — проверить на тестовом терминале), в
   `device_personas` пишется `applied_face_key` = текущий ключ лица сотрудника в системе, а не `REWRITE_MARK`;
   лица нет на терминале — `NULL` (лицо зальётся обычным `add` части). `UserInfo` и карты — как сейчас
   (`REWRITE_MARK`, раунд с `retemplate`). Цена решения: если фото в системе поменяли, пока терминал был удалён,
   на терминале останется прежнее фото того же человека до следующей смены фото — оператор, выбравший «оставить
   своих», сказал, что данные на терминале — свои. Записать в ADR-0044 («Последствия»).
3. **Догон не тормозит живой поток** (T120) — проверяется замером, код меняется, только если замер не проходит:
   тогда — строка BACKLOG с цифрами, а не правка в этом шаге.
4. **`0x5/0xbc` → `denied.cardEncryptionFailed`** (тот же вид, что `0x77`: для оператора это один отказ —
   «не пройдена проверка шифрования карты»). Старые строки `device.unknown` с `major = 5`, `minor = 0xbc` в
   `events` и `events_archive` переводятся миграцией данных по сырым колонкам (ADR-0049, п. 7), пачками, как в
   миграции шага 250.

## Сделать

- `connection/device-clients.ts` — `connectionGapError`; вызовы по п. 1.
- `adoption/device-adoption.service.ts`, `sync/device-sync.repository.ts` — `recordKeptPersons(db, deviceId,
  people: { personaId; faceOnTerminal: boolean }[])`, ключ лица по п. 2 (ключ — тот же, что пишет обычная
  запись лица; найти его источник в `sync-scope.ts` / `round-planner.ts`, не вычислять заново).
- Разведка на тестовом терминале 192.168.0.125 (разрешено): у человека с лицом `UserInfo/Search` отдаёт
  `numOfFace` — запись в `docs/iflow/recon/F-KD-3323PMC-V4.48.40/` (файл по образцу соседних). Нет такого поля —
  остановиться и сообщить: решение п. 2 тогда требует запроса лиц (`FDSearch`) — другой объём.
- `driver/isapi-event-kinds.ts` — `0xbc: 'denied.cardEncryptionFailed'`; список недокументированных кодов в тесте —
  убрать `0xbc`, если он там есть.
- Миграция `packages/server/prisma/migrations/<дата>_event_kind_desfire/migration.sql` — `UPDATE` вида строк по п. 4
  в обеих таблицах (миграция — не код приложения, запрет 4 AGENTS.md её не касается; так же сделан шаг 250).
- `events/device-events.load.spec.ts` (новый или ближайший `*.load.spec.ts` приёма) — сценарий T120.

## Не делать

- Сравнивать сами лица на терминале и в системе (скачивание `FDSearch`) — не в этом шаге.
- Менять порядок раунда для `retemplate`.
- Новые виды событий, кроме перевода `0xbc`.

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `device-reachable.spec.ts` (или ближайший) › «модель не из справочника — device.modelUnknown, а не notConfigured» | |
| `deep-reconcile.e2e.spec.ts` › «глубокая сверка устройства неизвестной модели — device.modelUnknown» | |
| `device-capture` спек › «снятие терминалом устройства неизвестной модели — device.modelUnknown» | |
| `device-adoption` e2e › «оставить своих: лицо на терминале не снимается и не заливается» | фейк со своим человеком и лицом: после раундов — ни одного `FDDelete`/`FDSetUp` для него, `UserInfo` записан |
| `device-adoption` e2e › «оставить своих: лица на терминале нет — заливается» | |
| `round-planner.spec.ts` › «свой, принятый с лицом, — без части лица» | |
| `isapi-event-kinds.spec.ts` › «0x5/0xbc — denied.cardEncryptionFailed» | |
| миграция — `event-kind-migration.integration.spec.ts` (или образец шага 250) › «device.unknown с 0x5/0xbc переведён в обеих таблицах» | |
| `*.load.spec.ts` › «догон 50 000 проходов: живое событие доходит до журнала не позже чем вдвое против покоя» | фейк отдаёт историю страницами, параллельно — живое событие раз в секунду; медиана задержки живого — порог |

Замер: `bun run test:load` нового сценария, цифры — в шапку спека.

## Обновить документы

- `docs/modules/devices/adoption.md` — «Оставить сотрудников системы»: лица не перезаливаются
- `docs/adr/0044-device-discovery-activation-adoption.md` — «Последствия» (п. 2 решений)
- `docs/modules/devices/health.md` или раздел, где описан `connectionGap`, — причина для оператора
- `docs/plan/BACKLOG.md` — удалить T016, T119, T120, T123

## Готово, когда

- [ ] Все места, что не говорят с устройством неизвестной модели, отвечают `device.modelUnknown`.
- [ ] Принятие «оставить своих» не снимает и не заливает лица, которые на терминале уже есть.
- [ ] Догон истории не задерживает живые события сверх порога; цифры записаны.
- [ ] `0x5/0xbc` — «Отказ: не пройдена проверка шифрования карты», старые строки переведены.
- [ ] `bun run typecheck` и полный `bun run test` зелёные.
