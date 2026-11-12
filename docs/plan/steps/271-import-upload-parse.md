# 271. Импорт сотрудников: загрузка файла, проверка структуры и ячеек

> Этап 7, фаза 3 · [stage7-launch.md](../stage7-launch.md#импорт-сотрудников--что-входит) · ADR-0051, ADR-0050,
> ADR-0009 · после шага 270

## Зачем

Кадровик приносит выгрузку из 1С или старой СКУД. В ней лист называется «Лист1», «ФИО» стоит одной колонкой,
даты записаны как `31.12.2026`, а карты Excel превратил в числа: `0012345678` стал `12345678`, 20-значный номер
округлился. Если это молча проглотить, люди придут на проходную с картами, которые не откроют дверь. После шага
сервер принимает `.xlsx`, разбирает его в фоновом потоке и открывает **сеанс импорта**. Плохой файл получает
понятный отказ: «нет колонки «Имя»», «файл .xls — сохраните как .xlsx», а не «файл повреждён». Каждая плохая ячейка
получает ошибку с адресом («C14: Дата в формате ГГГГ-ММ-ДД»). Сопоставление с базой — шаг 272.

## Прочитать

- `docs/adr/0051-persona-import.md` — «Решение» (после шага 270)
- `docs/adr/0009-pin-encryption-and-hmac-lookup.md` — «Решение»; `docs/adr/0050-background-workers.md` — «Решение»
- `docs/modules/personas-import.md` (после шага 270)
- код: `shared/src/schemas/persona-import.ts`, `persona.ts` (экспортированные части схемы), `persona-card.ts`,
  `persona-plate.ts`, `persona-pin.ts`, `shared/src/personas/name.ts` (`normalizeSearchText`),
  `shared/src/errors/codes.ts` (раздел сотрудников); `server/src/common/http/read-raw-body.ts`,
  `common/workers/worker-pool.ts`, `common/workers/worker-protocol.ts`, `workers/tasks.ts`,
  `modules/personas/import/*` (шаг 270), `modules/personas/pin/pin-cipher.ts`, `pin/persona-pins.service.ts`
  (как берётся `PIN_CIPHER`), `modules/personas/photo/persona-photos.controller.ts` (образец сырого тела)

## Решения

Уже принято — не пересматривать:

1. **Загрузка — сырым телом**, как фото: `POST /api/personas/import`. `Content-Type` — тип xlsx, имя файла —
   заголовок `X-File-Name` (URL-кодирование; нужно для журнала и экрана). Тело до `PERSONA_IMPORT_MAX_FILE_BYTES`
   (`readRawBody`, отказ — `personaImport.fileTooLarge`).
2. **Тип файла — по подписи**, не по расширению. `PK\x03\x04` — разбирать. `D0 CF 11 E0` (`.xls` или `.xlsx` под
   паролем) — `personaImport.unsupportedFile`: «Нужен файл Excel .xlsx. Файлы .xls, .csv и защищённые паролем не
   читаются — сохраните как «Книга Excel (.xlsx)» без пароля». Остальное — тот же код.
3. **Разбор — задача пула `personas.importParse`** (`interactive`). Вход — байты файла, выход — `{ structure,
   rows: Uint8Array, pins }`. `rows` — UTF-8 JSON строк **без пин-кодов**, передачей буфера. `pins` — пары
   «строка → пин». Пин дальше живёт только в памяти сеанса (ADR-0051, п. 2). Сообщения об ошибках потока не
   содержат значений ячеек: текст ошибки уходит через протокол пула и может попасть в лог.
4. **Лист и шапка.** Лист «Сотрудники» (сравнение `normalizeSearchText`), иначе первый лист. Шапка — первая из
   строк 1–10, где не меньше двух знакомых заголовков. Сравнение заголовков: регистр, ё/е, пробелы, звёздочка
   в конце; синонимы — из `PERSONA_IMPORT_COLUMNS` («Таб. номер», «Табельный №», «Email», «Почта»…). Обязательны
   «Фамилия» и «Имя» либо одна «ФИО». Нет — `personaImport.missingColumns` `{columns}`. Шапки нет —
   `personaImport.sheetNotFound`. Знакомый заголовок дважды — `personaImport.duplicateColumns` `{columns}`.
   Незнакомые колонки не ошибка: их названия уходят в `structure.unknownColumns` (предупреждение на экране).
5. **Строки.** Полностью пустые пропускаются. Больше 5000 — `personaImport.tooManyRows` `{count, max}` (отказ
   целиком: строки не режутся молча). Ни одной — `personaImport.empty`. Номер строки — номер строки Excel, адрес
   ячейки — `C14`.
6. **Значения ячеек:**
   - текст — обрезка пробелов; число в текстовой колонке — строкой без `.0` и без экспоненты;
   - **идентификаторы** (табельный, карты, автономера, пин, телефон): целое число → строка; дробное или не меньше
     10¹⁵ (Excel уже потерял цифры) — ошибка `personaImport.numberDistorted` `{column}`: «Excel записал значение
     числом и исказил его — задайте колонке «{column}» формат «Текстовый» и введите заново». Если в колонке есть
     числовые ячейки, добавляется одно предупреждение на колонку `{column, count}`: «записаны числом — ведущие нули
     могли пропасть»;
   - **даты** — ячейка-дата по правилу из разведки шага 270 (ловушка UTC); текст `ДД.ММ.ГГГГ`, `Д.М.ГГГГ`,
     `ГГГГ-ММ-ДД` → `ГГГГ-ММ-ДД`; затем `validityDateSchema`;
   - **пол** — «М», «Ж», «Муж», «Жен», «Мужской», «Женский» (без регистра) → `male` / `female`; другое — ошибка
     «Пол: «Мужской» или «Женский»»;
   - **«ФИО» одной колонкой** — по пробелам: одно слово — ошибка «Нужны фамилия и имя»; два — фамилия, имя; три и
     больше — фамилия, имя, остальное — отчество («Мамедов Эльдар Рашид оглы» → отчество «Рашид оглы»);
   - справочники (подразделение, должность, группа) — строкой как есть, разрешение — шаг 272.
7. **Правила полей — те же, что у формы.** `personaImportRowSchema` в `shared` собирается из экспортированных
   частей `savePersonaSchema`, `cardNumberSchema`, `plateNumberSchema`, `pinSchema`. Ошибка Zod → ошибка ячейки
   `personaImport.invalidValue` `{column}` с текстом проблемы Zod. Фамилия и имя проверяются всегда. Остальное
   проверяется, только если заполнено: обязательность для нового сотрудника зависит от сопоставления (шаг 272).
   Текст ошибки пина фиксированный (`pinSchema`): значение пина не попадает никуда.
8. **Сеанс** (`PersonaImportSessions`, в памяти, ADR-0051, п. 2): id (UUID), владелец (оператор), имя файла,
   `structure`, `rows` (байты), `pins: Map<строка, пин>`, `pinLookups: Map<строка, HMAC>` и `personaIds:
   Map<строка, UUID>`. UUID заранее выдаётся каждой строке: пин шифруется с AAD = personaId (ADR-0009), и id
   нового сотрудника должен быть известен до транзакции (шаг 274). HMAC считается `PinCipher.lookup` в основном
   потоке **пачками по 250 с уступкой циклу** (`setImmediate`): 5000 пинов не держат цикл дольше 20 мс подряд.
   Сеанс виден только владельцу: чужой id — `personaImport.sessionNotFound`, как и истёкший. Пределы — два сеанса
   на сервер, один на оператора: новая загрузка закрывает прежний сеанс этого оператора. Третий оператор получает
   `personaImport.busy` `{operators}` — имена тех, у кого сейчас открыт импорт. Закрытие (применение, отмена, 30
   мин без запросов — проверка раз в минуту, таймер `unref`) удаляет каталог `import/<id>/`. При старте сервера
   каталог `<PHOTO_STORAGE_DIR>/import/` удаляется целиком.

## Сделать

**shared**

- `schemas/persona-import.ts`: `personaImportRowSchema`, `PersonaImportCellError` (`row`, `address | null`,
  `column | null`, `code`, `params`, `message`), `PersonaImportStructure` (`sheetName`, `headerRow`, `rowCount`,
  `columns`, `unknownColumns`, `numericColumns: {column, count}[]`), `PersonaImportSession` (`id`, `fileName`,
  `structure`, `cellErrorCount`, `idleExpiresAt`).
- `errors/codes.ts`, раздел «Импорт сотрудников»: `personaImport.unsupportedFile`, `fileTooLarge` `{maxMb}`,
  `sheetNotFound`, `missingColumns` `{columns}`, `duplicateColumns` `{columns}`, `tooManyRows` `{count, max}`,
  `empty`, `sessionNotFound` («Импорт не найден: он закрыт, прошло 30 минут без действий или сервер
  перезапускался. Загрузите файл снова»), `busy` `{operators}`, `numberDistorted` `{column}`, `invalidValue`
  `{column}`.
- `messages/ui/personas.ts`, секция `personaImport`: текст предупреждения о числовых колонках.

**server** (`modules/personas/import/`)

- `import-parse.ts` — чистые функции разбора (п. 4–7), без Nest; `import-parse.task.ts` — задача
  `personas.importParse` (вызывает `read-excel-file` и `import-parse.ts`); строка в `workers/tasks.ts`.
- `persona-import.sessions.ts` — `PersonaImportSessions` (п. 8): `create`, `get(id, operator)`, `touch`, `close`,
  `currentFor(operator)`; `OnModuleInit` — очистка `import/`; `OnModuleDestroy` — снять таймер.
- `persona-import.service.ts` — `upload(bytes, fileName, actor)`: подпись (п. 2) → пул → HMAC пачками → сеанс;
  ошибки пула → `personaImport.serverBusy` / `personaImport.tooHeavy` (шаг 270).
- `persona-import.controller.ts` — `POST /api/personas/import` (п. 1) → `PersonaImportSession`;
  `GET /api/personas/import/current` → сеанс оператора или `null` (экран продолжает импорт после перезагрузки
  страницы); `DELETE /api/personas/import/:id` → 204. Всё — `@RequirePermissions('personas.import')`.

## Не делать

- Сопоставление с базой, справочники, конфликты карт и пинов — шаг 272.
- Фото — шаг 273.
- Хранить байты файла или пины на диске и в БД — запрещено (ADR-0051, п. 2).
- Обрезать файл до 5000 строк молча — отказ целиком (п. 5).

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `import-parse.spec.ts` › «шаблон шага 270 с примерами разбирается без ошибок» | весь круг: шаблон → разбор |
| `import-parse.spec.ts` › «лист «Сотрудники» находится среди других; без него — первый» | |
| `import-parse.spec.ts` › «шапка во 2-й строке после заголовка документа; синонимы и звёздочки» | |
| `import-parse.spec.ts` › «нет «Имя» — missingColumns с названием колонки» | |
| `import-parse.spec.ts` › «колонка дважды — duplicateColumns» | |
| `import-parse.spec.ts` › «незнакомые колонки — в unknownColumns, строки разбираются» | |
| `import-parse.spec.ts` › «5001 строка — tooManyRows; пустые строки не считаются» | |
| `import-parse.spec.ts` › «карта числом 12345678 — строка, предупреждение по колонке» | |
| `import-parse.spec.ts` › «карта числом 12345678901234567890 — numberDistorted» | |
| `import-parse.spec.ts` › «дата ячейкой, «31.12.2026» и «2026-12-31» — одна дата; «32.01.2026» — ошибка с адресом» | |
| `import-parse.spec.ts` › «пол: М/жен/Мужской; «X» — ошибка» | |
| `import-parse.spec.ts` › «ФИО одной колонкой: два слова, четыре слова, одно слово — ошибка» | |
| `import-parse.spec.ts` › «пин не попадает в rows и в тексты ошибок» | неверный пин `12` — текст ошибки без значения; `rows` без пина |
| `import-parse.spec.ts` › «правила полей те же, что у формы» | e-mail, телефон, Telegram, длины — тексты `savePersonaSchema` |
| `persona-import.controller.e2e.spec.ts` › «.xls и .xlsx под паролем — unsupportedFile» | подписи файлов из фикстуры |
| `persona-import.controller.e2e.spec.ts` › «файл больше 5 МБ — fileTooLarge до разбора» | |
| `persona-import.controller.e2e.spec.ts` › «сеанс виден только владельцу» | другой оператор с правом — sessionNotFound |
| `persona-import.controller.e2e.spec.ts` › «новая загрузка закрывает прежний сеанс оператора; третий оператор — busy с именами» | |
| `persona-import.sessions.spec.ts` › «30 минут без запросов — сеанс закрыт, каталог удалён» | время подставное |
| `persona-import.sessions.spec.ts` › «при старте каталог import/ удаляется» | |
| `persona-import.service.spec.ts` › «HMAC 5000 пинов — пачками, цикл не занят дольше 20 мс подряд» | замер интервалов `setImmediate` |

## Обновить документы

- `docs/modules/personas-import.md` — «Сеанс», «Разбор файла»: правила п. 2–7, маршруты
- `docs/modules/personas.md` — «API»: три маршрута
- `docs/DATA_FLOW.md` — новый раздел «Импорт сотрудников»: файл → поток → сеанс (дальше дополняют шаги 272–274)

## Готово, когда

- [ ] Файл из шаблона и «чужой» файл (лист «Лист1», «ФИО» одной колонкой, даты текстом, карты числами)
  разбираются; каждая плохая ячейка — ошибка с адресом и понятным текстом.
- [ ] `.xls`, `.xlsx` под паролем, файл больше 5 МБ и больше 5000 строк получают свой понятный отказ.
- [ ] Пин-код нет в логах, ответах, тексте ошибок и на диске (тест и просмотр кода).
- [ ] Сеанс закрывается по времени, закрывает каталог фото и не переживает перезапуск.
- [ ] `bun run typecheck` и полный `bun run test` зелёные, покрытие не ниже порога.
