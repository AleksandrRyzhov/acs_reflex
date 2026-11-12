# Модуль reports — PDF, документы и проверка

Часть документа модуля, оглавление — [reports.md](../reports.md).

## PDF

ADR-0030. `ReportsService.document(type, query, render)` — тот же отчёт с лимитом строк PDF
(`REPORT_PDF_MAX_ROWS` = 20 000, токен `REPORT_PDF_ROW_LIMIT`): `truncated` → `reports.tooLarge`, обрезанный документ не
выдаётся. Лимитер отчётов охватывает только расчёт; `render` (сборка PDF и регистрация документа) — после него.
На диск PDF не пишется. Точка входа — `POST …/pdf` (ниже, «Документы и проверка»).

**Сборка — в пуле фоновых потоков** ([ADR-0050](../../adr/0050-background-workers.md)): `ReportPdfRenderer.render(result,
options, { priority, signal })` ставит задачу `reports.pdf` в `WorkerPool`; рисует `renderReportPdf`
(`pdf/report-pdf-draw.ts`, без Nest) в потоке, туда уходят `ReportResult`, подвал и **текст** QR (`qrText`, матрицу
строит поток), обратно — байты передачей. Приоритет: эвакуационный список — `urgent`, выгрузка с экрана —
`interactive`, рассылка — `background`. Ошибки пула → коды: очередь полна — `reports.busy`, выше потолка памяти —
`reports.tooHeavy`, отмена — `reports.exportCanceled`. Выгрузка с экрана отменяется, когда браузер ушёл до ответа
(`abandonedBy`): поток останавливается, документ не регистрируется, `report.exported` не пишется.

**Вёрстка** (`pdf-layout.ts`, два прохода — разложить → нарисовать, поэтому «Стр. N из M» известно):

- A4 595×842 pt, `landscape` — 842×595; поля 36 pt. Заголовок 16 pt, подзаголовок 10, таблица 9 (компактный раздел — больше
  `REPORT_COMPACT_COLUMNS` = 15 колонок, сетка табеля — 7 pt, поле ячейки 1,5 pt, минимум колонки 14 pt; слово,
  которое не влезает в колонку («23:05», «Прогул»), ужимается кеглем до 5 pt, а не режется по буквам).
- Колонки — по `weight`, минимум 28 pt; числа и длительности — вправо. Ячейка — по словам, длинное слово режется,
  не больше 3 строк, дальше «…»; высота строки — по самой высокой ячейке.
- `group` — во всю ширину, полужирным, серая заливка, не остаётся последней на странице. `total` — полужирным с линией
  сверху. Шапка таблицы — на каждой странице, раздел на следующей — «<название> (продолжение)» (у раздела без
  `title` — название отчёта).
- `headerTone` колонки — фон ячейки шапки темнее серой шапки (выходные в сетке табеля), текст — как у шапки.
- Тона: светлая заливка + цвет текста, заливки разной плотности серого (`success` ≈ 0,94, `warning` ≈ 0,87, `danger`
  ≈ 0,81) — различимы при ч/б печати; `muted` — серый текст.
- Первая страница: заголовок, подзаголовок, показатели плашками 120×36 в ряд, примечания (`warning` — жёлтая
  плашка); справа вверху — QR-код 63×63 и под ним «Проверка подлинности» (6 pt) в месте 72×72. Пустой отчёт — строка
  «Нет данных за выбранный период».
- Подвал: строка «Документ № XXXX-XXXX-XXXX» (`documentNumber`; без него — пусто), ниже слева «СКУД «Рефлекс» ·
  сформирован ДД.ММ.ГГГГ ЧЧ:ММ · <оператор>», справа «Стр. N из M».
- Метаданные: `Title` — название отчёта, `Author`/`Creator` — «СКУД «Рефлекс»», `Producer`, `CreationDate` =
  `generatedAt`, язык `ru-RU`. Тексты — `REPORT_MESSAGES.pdf`.

**Скорость и память** сборки в потоке (замер — `report-pdf.load.spec.ts`, без пула, 5000 строк × 6 колонок, 313 страниц): на dev-машине
~1–2 с и +70 МБ; 20 000 строк — ~6 с и +170 МБ. Держится на трёх решениях — не возвращать:

1. `plainFontkit` (`pdf-fonts.ts`) — fontkit для `registerFontkit` с `layout` без shaping OpenType (`glyphsForString`
   по `cmap`, текст в NFC). pdf-lib берёт из `layout` только глифы, сдвиги GPOS не применяет, а сам shaping Noto
   Sans — ~0,5 мс на строку: 44 с на 5000 строк. Теряются только лигатуры (латинское «ffi» — три буквы) и формы
   сложных письменностей. Разобранный шрифт кэшируется на процесс; подмножество — своё у каждого документа.
2. `PageDrawer` рисует не `page.drawText` (~10 команд-объектов на строку, все живут до `save`), а собирает команды
   страницы (графика, поверх — текст одним `BT…ET`, цвет и шрифт — только при смене) и сразу пишет их сжатым
   потоком (`context.flateStream` + `addContentStream`). Без этого — +435 МБ.
3. `useObjectStreams: false` — словари (`/FontFile2`, `/ToUnicode`) читаются и старыми просмотрщиками.

**Шрифты.** Noto Sans Regular и Bold, запасной — Noto Sans Math (`PdfText`): символ, которого нет в Noto Sans, но есть
в запасном, рисуется им — так «Снаружи → Офис» не становится квадратом. Все три — `hinted/ttf`: у `unhinted` глифы
нечётной длины, а fontkit при подмножестве < 64 КБ пишет `loca` в коротком формате и портит глифы после нечётного
(в PDF пропадают буквы). Тесты `report-pdf-renderer.spec.ts` сверяют контуры подмножества с исходным шрифтом и
проверяют, что нечётных глифов нет.

## Документы и проверка

ADR-0030. Каждый выгруженный PDF — документ: номер, QR-код, строка в `report_documents` (SHA-256 и подпись);
повторное скачивание — новый документ. Сам файл хранится только зашифрованным ключом из QR — «Оригинал по QR» ниже
(ADR-0041).

**Выгрузка** — `POST /api/reports/<тип>/pdf` (свой метод контроллера на отчёт, право — как у отчёта, параметры — те же
query, тело пустое). `POST`, а не `GET`: каждая выгрузка пишет документ и запись журнала. `@AllowInRestrictedMode` —
эвакуационный список нужен и при недействительной лицензии. `ReportDocumentsService.export`:

1. отчёт — `ReportsService.document` (лимит строк PDF, под лимитером);
2. номер — `generateDocumentNumber(randomBytes(8))`: 60 бит в 12 символах base32 Крокфорда, показывается
   `XXXX-XXXX-XXXX` (`shared/src/reports/document-number.ts`);
3. QR (`QR_FACTORY`, уровень `M`) ведёт на `<адрес>/verify/<номер без дефисов>#<ключ оригинала>` — страницу клиента
   (ADR-0041). Адрес — `PUBLIC_BASE_URL`, иначе Origin запроса, если он прошёл проверку CSRF
   (`trustedOriginOf` из `csrf.guard.ts`: из `ALLOWED_ORIGINS` или свой хост), иначе в QR — текст
   `reflex:doc:<номер>#<ключ>`;
4. PDF с номером в подвале и QR → SHA-256 → подпись → **одна транзакция** `withDomainEvents`: `INSERT
   report_documents` + аудит `report.exported` (`entity_type = 'reportDocument'`, `entity_id` — номер; в `params`
   название, период, номер — без списков сотрудников). Совпадение номера (P2002 по `report_documents_pkey`) — один
   повтор с новым номером и заново собранным PDF (номер стоит в QR и подвале), вокруг всей транзакции;
5. **после коммита** — оригинал, зашифрованный ключом из QR, в `REPORT_ORIGINALS_DIR` (сбой — предупреждение в лог,
   выгрузка не падает). `ExportedDocument.originalKey` — для ссылки письма рассылки (`verificationUrl(number, key)`).

Рассылка по расписанию ([notifications](../notifications/scheduled-reports.md#отчёты-по-расписанию)) зовёт `export` с
`source = 'schedule'`, автором-владельцем набора, `trustedOrigin: null` и `ExportOptions`: `now` — «сейчас» отчёта
(плановый момент), `generatedAt` — настоящее время сборки, `extraSubtitle` — пометка «сформирован с опозданием».
Для этого модуль экспортирует `ReportsService`, `ReportDocumentsService`, `ReportPresetsRepository`,
`REPORT_TIME_ZONE` и `REPORT_CLOCK`.

Ответ: `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="report-XXXX-XXXX-XXXX.pdf";
filename*=UTF-8''<«Проходы за период 01.10.2026-13.10.2026.pdf»>`, `X-Document-Number: XXXX-XXXX-XXXX`,
`Cache-Control: no-store`.

**Подпись** (`ReportSigner`, токен `REPORT_SIGNER`): Ed25519 над `reflex-report:v1:<номер>:<sha256 hex>`. Семя —
`hkdfSync('sha256', PIN_MASTER_KEY, '', 'reflex/reports/sign/v1', 32)`, ключ — PKCS#8 из семени. Публичный ключ —
32 байта base64url (экспорт JWK, поле `x`) — в `GET /system` (`reportSigningKey`) и в каждом ответе проверки. Подпись
перепроверяется при каждом чтении (`signatureValid`): после замены `PIN_MASTER_KEY` старые документы показывают
`false`, а проверка по хэшу работает.

**Проверка** — без входа (`VerifyController`, `@Public`; AccessGuard для `@Public` не проверяет ни сессию, ни CSRF):

| Маршрут | Вход | Ответ / ошибки |
|---|---|---|
| `GET /api/verify/:number` | номер в любом виде: регистр, дефисы и пробелы не важны, `I`/`L` → `1`, `O` → `0` | `ReportDocumentPublic`; 400 `reports.documentNumberInvalid`; 404 `reports.documentNotFound` |
| `POST /api/verify` | сырое тело ≤ 25 МБ (`REPORT_VERIFY_MAX_BYTES`; nginx на устройстве пускает к `/api/` ≤ 6 МБ — свои PDF меньше), `application/pdf` или `application/octet-stream` | `{ match: true, document }` или `{ match: false }`; 415 `reports.verifyUnsupportedType`; 413 `photo.tooLarge` |

`ReportDocumentPublic` — номер, тип, название, период, когда, кто (снимок имени), источник, страниц, строк, `sha256`,
`signatureValid`, `publicKey`, `original` (`available` | `expired` | `missing`) и `originalKeptUntil`. **Ничего из
содержимого отчёта.** `POST` открыт и в ограниченном режиме лицензии — это чтение.

Частота — `FixedWindowLimiter` (`common/rate-limit/`, память, окно 60 с с первого запроса, устаревшие ключи
вычищаются не чаще раза в минуту): по IP (`request.ip`; за nginx — из `X-Forwarded-For`, которому верим только от
loopback) `GET` — 30, `POST` — 10 в минуту, оригинал — 10; сверх — 429 `common.tooManyRequests`. После перезапуска
счёт с нуля.

### Оригинал по QR

ADR-0041. Проверка по номеру говорит только «номер выдавался»: бумагу или отредактированный PDF с настоящим
QR так не поймать. QR несёт ещё и **ключ оригинала** — 16 случайных байт (base64url, 22 знака) во фрагменте адреса.
Сервер ключ не хранит: ни в базе, ни в журнале, ни в логах.

- **Шифр** (`report-original-cipher.ts`): ключ шифрования — HKDF-SHA256(ключ оригинала, info
  `reflex/reports/original/v1:<номер>`), AES-256-GCM, AAD — номер. Файл: `RXO1` · IV 12 байт · тег 16 байт ·
  шифротекст. Чужой ключ, чужой номер, испорченный байт — `openOriginal` даёт `null`.
- **Хранилище** (`ReportOriginalStore`): `REPORT_ORIGINALS_DIR/ГГГГ/ММ/ДД/<номер>.rxo`, день — UTC от `generatedAt`;
  запись через временный файл и `rename`. Срок — `storage_settings` (умолч. 365, `0` — не хранить; [storage](../storage.md)), читается при операции:
  старше срока — `expired`, даже если файл ещё на месте; папки дней удаляются раз в час (`REPORT_ORIGINAL_SETTINGS`) и сразу после смены
  срока; при сроке 0 уборка удаляет все оригиналы.
  Меньше 1 ГБ свободно — не пишет (строка в лог при смене состояния). Таблицы нет: `report_documents` неизменяема,
  файл находится по номеру и дате из неё.
- **`POST /api/verify/:number/original`**, тело `{ key }` (`reportOriginalRequestSchema`): расшифровка → SHA-256
  сверяется с `file_sha256` → PDF с заголовками как у выгрузки (`attachment`, `no-store`, `nosniff`). Ключ — в теле:
  адреса пишутся в журнал nginx. Ошибки: 400 `reports.originalKeyInvalid`, 404 `reports.originalExpired`,
  `reports.originalMissing` (нет файла или хэш не сошёлся), `reports.documentNotFound`.
- `parseVerifyLink` (`shared/src/reports/document-original.ts`) разбирает адрес из QR, `reflex:doc:…` и номер с бумаги.
