# 274. Импорт сотрудников: применение одной транзакцией

> Этап 7, фаза 3 · [stage7-launch.md](../stage7-launch.md#импорт-сотрудников--что-входит) · ADR-0051, ADR-0006,
> ADR-0009, ADR-0010, ADR-0020 · после шагов 267 и 273

## Зачем

Предпросмотр показал: создать 1 650, перезаписать 300, оставить 36, пропустить 14 с ошибками. Оператор нажимает
«Импортировать». Нужно ровно это. Не «почти это», если за минуту коллега выдал одну из карт. И не половина файла,
если на 1200-й строке оборвалась связь с базой. После шага применение — одна транзакция с аудитом.
Подразделения и должности из файла создаются в ней же. Сотрудники, карты, автономера, пины, фото, история
подразделений (шаг 267) и история изменений пишутся пачками. Журнал получает одну запись «Импорт из файла» с
итогами. План пересчитывается под блокировкой и сверяется с отпечатком: разошёлся — ничего не записано, оператор
видит обновлённый предпросмотр. Терминалы получают людей обычной сверкой после коммита.

## Прочитать

- `docs/adr/0051-persona-import.md` — «Решение», «Последствия»; `docs/adr/0006-poke-in-with-domain-events.md` —
  «Решение»; `docs/adr/0009-pin-encryption-and-hmac-lookup.md` — «Решение»; `docs/adr/0010-persona-photo-storage.md`
  — «Решение»
- `docs/modules/personas-import.md`; `docs/modules/personas.md` — «Правила»
- код: `modules/personas/import/*` (шаги 270–273); `personas/bulk/persona-bulk.service.ts` (образец: блокировка,
  отпечаток, `BULK_TRANSACTION_TIMEOUT_MS`, одно событие на операцию); `personas/personas.service.ts` (`create`,
  `wrapConstraintViolations`); `personas.repository.ts` (`create`, `lockManyByIds`, `updateManyByIds`);
  `cards/persona-cards.repository.ts`, `plates/persona-plates.repository.ts`, `pin/persona-pins.repository.ts`,
  `pin/persona-pins.service.ts` (шифрование, проверка ключа), `photo/persona-photos.service.ts` (`upload`:
  блокировка по sha, `deleteDiscard`), `photo/persona-photos.repository.ts`, `photo/photo-files.ts`,
  `photo/photo-storage.ts`; `history/persona-history.writer.ts` (`writeMany`), `history/persona-diff.ts`;
  `persona-department-periods.repository.ts` (шаг 267); `departments/departments.service.ts` (`create`: путь,
  глубина, порядок, блокировка дерева), `positions/positions.repository.ts`; `common/database/advisory-locks.ts`;
  `devices/sync/sync-scope.ts`; `shared/src/events/catalog.ts` (раздел «Сотрудники»); клиент —
  `lib/sse/invalidation-map.ts`

## Решения

Уже принято — не пересматривать:

1. **Порядок применения** — `POST /api/personas/import/:id/apply` `{ decisions, today, fingerprint }`:
   1. **до транзакции:** план без блокировок той же задачей `personas.importPlan`; отпечаток не тот —
      `personaImport.changed` сразу, без открытия транзакции. Затем проверка ключа пинов (`persona.pinKeyMismatch`,
      как в `PersonaPinsService`). Затем шифрование пинов строк плана пачками по 250 с уступкой циклу: id новых —
      заранее выданные сеансом (шаг 271, п. 8), у перезаписываемых — id цели. И перенос фото плана из каталога сеанса
      в хранилище (`rename`; файл с этим sha уже есть — временный удаляется). Файл раньше БД — как у ручной загрузки
      (ADR-0010).
   2. **транзакция** `withDomainEvents`, предел 60 с (как `BULK_TRANSACTION_TIMEOUT_MS`): блокировка
      `ADVISORY_LOCKS.personaImport` (импорты — по одному); `departmentsTree`, если создаются подразделения;
      `lockManyByIds` целей перезаписи; снимок шага 272 **внутри транзакции**; план в пуле; отпечаток не тот —
      `personaImport.changed`, ничего не записано.
   3. **запись пачками по 500:** подразделения (родители раньше детей; путь, глубина и порядок — как в
      `DepartmentsService.create`) и должности, на каждое — `department.created` / `position.created` в журнал;
      новые сотрудники (`createMany` с заранее выданными id, `searchName` — `normalizePersonaName`); перезапись;
      карты и автономера в свободные слоты; пины (новый — вставка, замена — `ON CONFLICT (persona_id, slot) DO
      UPDATE`); строки фото и снятие `persona_photo_discards` у этих сотрудников; история подразделений — строка
      «с сегодня» новым и тем, кому сменили подразделение (правило шага 267, п. 3); история изменений; одна запись
      журнала.
   4. **после коммита:** `PhotoFiles.release` прежних sha заменённых фото; закрытие сеанса (каталог удаляется);
      ответ — итог.
2. **Перезапись — одним запросом на пачку:** `UPDATE personas p SET col = COALESCE(v.col, p.col), …,
   search_name = …, updated_at = now() FROM (VALUES …) v WHERE p.id = v.id AND p.deleted_at IS NULL`. Это
   возможно, потому что пустая ячейка не меняет поле (решение заказчика): `NULL` во `VALUES` значит «не трогать».
   Метод — `PersonasRepository.updateManyForImport`, единственная дверь в таблицу.
3. **История изменений** (`writeMany`): у каждого созданного и перезаписанного — запись `persona.imported` с
   изменениями (`diffPersona`: у нового — от пустого, у перезаписанного — «было → стало»). На каждую добавленную
   карту — `persona.cardAssigned` со значением. На автономер — `persona.plateAssigned`. На пин —
   `persona.pinSet` (без значения). На фото — `persona.photoChanged`. Порядок — как в шаге 76: сначала
   `persona.imported`, потом идентификаторы.
4. **Журнал** — одна запись `persona.imported` на импорт: «Импорт из файла «{fileName}»: создано — {created},
   перезаписано — {updated}, пропущено — {skipped}», `affectedCount` = создано + перезаписано. Карты, пины и фото
   в журнал по одной не пишутся: 10 000 строк журнала ради одной операции не нужны, подробности — в истории
   каждого. Созданные подразделения и должности — своими записями: их видно в журнале справочников.
5. **Терминалы.** `SYNC_RULES['persona.imported'] = 'all'` — как у массовых операций: полный раунд на каждом
   устройстве после коммита, пачками сверки. Сервис импорта терминал не вызывает (правило devices/AGENTS.md, п. 3).
6. **Гонки.** Нарушение уникальности (`P2002`: карта, номер, табельный, HMAC пина, имя подразделения или должности)
   и внешнего ключа (`P2003`: подразделение или группа удалены) ловятся **вокруг всей** `withDomainEvents` и
   переводятся в `personaImport.changed`. Отпечаток ловит почти всё раньше, это — страховка. Фото, перенесённое
   до транзакции: если транзакция откатилась, файл остаётся без строки — «лишние килобайты», как у ручной
   загрузки (ADR-0010). Но у импорта это до 5000 файлов, поэтому после отката сервис сам зовёт
   `PhotoFiles.release` для каждого перенесённого sha: строк на него нет — файл удаляется. Общая уборка файлов без
   строк (падение процесса между переносом и транзакцией) — хвост T125.
7. **Итог** — `PersonaImportResult`: `created`, `updated`, `kept`, `skippedErrors`, `skippedInFile`,
   `departmentsCreated`, `positionsCreated`, `cardsAdded`, `platesAdded`, `pinsSet`, `photosSet` и `skippedRows`.
   `skippedRows` — `{ row, fio, messages[] }` каждой пропущенной из-за ошибок строки: экран итога говорит
   оператору, что не вошло и почему (решение заказчика — уведомить). Сеанс после применения закрыт: повторное
   нажатие — `personaImport.sessionNotFound`, двойного импорта нет.

## Сделать

**shared**

- `events/catalog.ts`: `persona.imported` (группа `personas`, `requiredPermission: 'personas.view'`, шаблон п. 4;
  тест каталога «пин-код нигде не фигурирует» проходит).
- `schemas/persona-import.ts`: `personaImportApplySchema`, `PersonaImportResult`.
- `messages/ui/personas.ts`: подпись `persona.imported` в истории сотрудника — «Импорт из файла».

**server**

- `common/database/advisory-locks.ts`: `personaImport`; `takeAdvisoryLocksFor(db, key, objects)` — блокировки по
  sha фото одним запросом (`unnest`), как `takeAdvisoryLockFor` по одному в `PersonaPhotosService.upload`.
- `personas.repository.ts`: `createManyForImport`, `updateManyForImport` (п. 2).
- `cards/…`, `plates/…`: `createMany` пачками; `pin/persona-pins.repository.ts`: `upsertMany`;
  `photo/persona-photos.repository.ts`: `upsertMany`, `deleteDiscards`; `photo/photo-storage.ts`:
  `adopt(sha, mime, fromRoot)` — перенос оригинала и превью из каталога сеанса.
- `persona-department-periods.repository.ts` (шаг 267): запись пачкой «с даты».
- `import/persona-import.apply.ts` (или метод сервиса) — п. 1, 3, 4, 6, 7; `persona-import.controller.ts` —
  маршрут `apply`.
- `devices/sync/sync-scope.ts`: строка п. 5.

**client**

- `lib/sse/invalidation-map.ts`: `persona.imported` → сотрудники, подразделения, должности, назначения графиков
  (ключи `queryKeys`).

## Не делать

- Экран — шаг 275.
- Запись на терминалы из сервиса импорта — только сверка после коммита (п. 5).
- Отзыв карт, очистку полей, удаление сотрудников, которых нет в файле, — нет (решения заказчика).
- Общую уборку файлов фото без строк — хвост T125 (п. 6).

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `persona-import.apply.e2e.spec.ts` › «создано, перезаписано, оставлено — ровно как в предпросмотре» | счётчики итога = `totals`; данные в БД |
| `persona-import.apply.e2e.spec.ts` › «пустая ячейка не меняет поле, заполненная — меняет» | телефон и срок остались, подразделение сменилось |
| `persona-import.apply.e2e.spec.ts` › «карты добавлены в свободные слоты, прежние на месте» | |
| `persona-import.apply.e2e.spec.ts` › «пин зашифрован с AAD нового id и расшифровывается; в ответе и журнале его нет» | |
| `persona-import.apply.e2e.spec.ts` › «строки с ошибками пропущены и перечислены в skippedRows» | |
| `persona-import.apply.e2e.spec.ts` › «подразделение по пути создано с родителями; должность создана; события в журнале» | |
| `persona-import.apply.e2e.spec.ts` › «журнал — одна запись persona.imported, история — у каждого» | |
| `persona-import.apply.e2e.spec.ts` › «история подразделений: новым и переведённым — строка с сегодня» | |
| `persona-import.apply.e2e.spec.ts` › «фото: новый — задано, перезапись — заменено, прежний файл освобождён» | |
| `persona-import.apply.e2e.spec.ts` › «пока открыт предпросмотр, карту выдали другому — changed, ничего не записано» | |
| `persona-import.apply.e2e.spec.ts` › «цель перезаписи изменили в карточке — changed» | `updatedAt` в отпечатке |
| `persona-import.apply.e2e.spec.ts` › «два применения одного сеанса подряд — второе sessionNotFound» | |
| `persona-import.apply.e2e.spec.ts` › «два импорта двух операторов одновременно — по очереди, без двойников» | блокировка `personaImport` |
| `persona-import.apply.e2e.spec.ts` › «после коммита — audit.committed с областью all» | сверка запрошена для всех устройств |
| `persona-import.apply.e2e.spec.ts` › «откат транзакции — ни сотрудников, ни подразделений, ни журнала; перенесённые фото удалены» | сбой посреди записи подставным репозиторием |
| `sync-scope.spec.ts` (есть) | новый тип решён |

Замер: `persona-import.load.spec.ts` › «применение 5000 новых с 2 картами, 30 % с пином, 50 новых подразделений» —
ПК ≤ 15 с: на Pi вчетверо дольше, это ровно предел транзакции 60 с. Задержка цикла событий во время применения — не
больше фона плюс 20 мс. Цифры — в шапку. Полный замер — шаг 276.

## Обновить документы

- `docs/modules/personas-import.md` — «Применение»: п. 1–7
- `docs/modules/personas.md` — «Правила»: импорт — одна транзакция, одно событие, история у каждого; «API» — маршрут
- `docs/DATA_FLOW.md` — «Импорт сотрудников»: применение → `audit.committed` → сверка; раздел 1 — новый тип в
  таблице живых обновлений, если она там перечислена

## Готово, когда

- [ ] Применение записывает ровно то, что показал предпросмотр, или не записывает ничего (отпечаток, откат).
- [ ] 5000 строк применяются в пределах замера; проходная и звонок не заикаются (порог задержки цикла).
- [ ] Журнал — одна запись на импорт; история — у каждого затронутого; пины нигде не видны.
- [ ] Импортированные доходят до терминалов обычной сверкой (e2e с фейковым терминалом: человек записан).
- [ ] `bun run typecheck` и полный `bun run test` зелёные, покрытие не ниже порога.
