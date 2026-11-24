# 253. Пул фоновых потоков: PDF собирается, не останавливая проходную и домофон

> Этап 7, фаза 1 · [stage7-launch.md](../stage7-launch.md) · ADR-0050 (пишется в этом шаге) · закрывает хвост T037
> (часть «сборка PDF»; строки опозданий, нарушений, посещаемости — шаг 254)

## Зачем

PDF собирается сплошным JS в основном потоке сервера: табель на 1000 строк — ~4,5 с на ПК, на Pi ~20 с. Всё это
время сервер не принимает проходы, не шлёт кадры домофона и не отвечает интерфейсу. Замер шага 252: задержка
цикла событий 4,4 мс в покое → **488 мс** во время PDF, кадр звонка — до 96 мс, пачка проходов до журнала — до
1 080 мс. После шага PDF собирается в отдельном потоке на другом ядре; основной поток только ждёт ответ. Шаг 254
перенесёт туда же табель, посещаемость и фото — поэтому пул общий, а не «поток для PDF».

## Прочитать

- `docs/adr/0039-memory-profile-by-board.md` — «Решение»; `docs/adr/0029-*.md` — п. 5 (лимитер отчётов)
- `docs/modules/reports/pdf.md` — раздел «PDF» и «Документы и проверка» (до «Оригинал по QR»)
- код: `modules/reports/pdf/report-pdf-renderer.ts`, `pdf/qr.ts`, `pdf/report-pdf.load.spec.ts`,
  `modules/reports/documents/report-documents.service.ts`, `reports.service.ts` (`document`, `limited`),
  `reports.controller.ts` (`exportPdf`), `reports.module.ts`, `report-limiter.ts`,
  `notifications/deliveries/report-delivery-scheduler.ts` (`execute`, `build`),
  `notifications/router/system-notifications.ts` (эвакуационный список),
  `devices/devices.controller.ts` (`abandonedBy` — образец отмены по обрыву),
  `common/memory-profile/memory-profile.ts`, `config/app-config.service.ts` (`memoryProfile`),
  `system/event-loop/event-loop-lag.load.spec.ts`

## Решения

Уже принято — не пересматривать:

1. **Пул — `node:worker_threads`, общий на сервер**, `common/workers/`. Один файл входа потока
   (`src/workers/background.worker.ts`) с таблицей задач по имени; задача — чистая функция «данные → данные», без
   Nest, Prisma и сети: в поток уходит то, что уже прочитано из БД. Шаг 254 добавляет задачи в ту же таблицу.
2. **Размер пула — по профилю памяти и ядрам:** `min(profile.workerThreads, max(1, ядер − 1))`; `small` — 1,
   `medium` — 2, `large` — 2. Одно ядро всегда остаётся основному потоку.
3. **Потоки запускаются по требованию и гаснут без работы** через 60 с: запуск потока с загрузкой pdf-lib ~0,7 с
   на ПК, простой поток — ~16 МБ; на плате 1 ГБ держать их постоянно незачем.
4. **Очередь с приоритетом:** `urgent` (эвакуационный список при пожаре) → `interactive` (оператор у экрана) →
   `background` (рассылка по расписанию); внутри приоритета — по порядку. Предел ожидающих — 8; сверх —
   `WorkerPoolBusyError`, отчёты переводят её в `reports.busy` (рассылка по расписанию на него уже повторяет позже).
5. **Отмена — `AbortSignal`:** ждущая задача снимается из очереди, идущая — поток останавливается (`terminate`) и
   при следующей задаче запускается новый. Выгрузка с экрана отменяется, когда браузер ушёл до ответа (как
   `abandonedBy` у снимка лица). Отменённый PDF **не регистрируется** в `report_documents` и не пишет
   `report.exported`: документ, который никто не получил, не выдан.
6. **Предел памяти — сторож по памяти процесса.** `resourceLimits` Bun 1.4.2 молча игнорирует (проверено: поток
   съел 9 ГБ). Пока идут задачи, пул раз в 100 мс смотрит RSS процесса; выше потолка профиля — останавливает
   одну задачу: самую низкую по приоритету, из них — начатую последней; она получает `WorkerMemoryError`, отчёты
   переводят в новый код `reports.tooHeavy`. Потолок ниже `memoryHigh` юнита: `small` 400 МБ, `medium` 704 МБ,
   `large` 960 МБ — сервер не доходит до перезапуска systemd, проходная и звонки не рвутся.
7. **Лимитер отчётов (ADR-0029, п. 5) остаётся и охватывает только расчёт отчёта** (SQL и строки — пока в
   основном потоке). Сборка PDF и регистрация документа — после лимитера, в очереди пула: пока PDF одного
   оператора собирается на другом ядре, следующий отчёт уже считается.
8. **В поток уходит `ReportResult` и текст QR**, обратно — байты PDF (передачей буфера, без копии) и число
   страниц. Шрифты поток читает сам и держит, пока жив.
9. Задача упала с исключением — у вызывающего `WorkerTaskError` (имя и текст, без данных отчёта), поток
   продолжает работать; поток умер сам — его задача получает `WorkerCrashedError`, пул запускает новый поток.
   Для оператора обе — `common.internal`; сервер не падает.

## Сделать

**shared**

- `errors/codes.ts`, раздел отчётов: `'reports.tooHeavy'` — 422, «Отчёт не помещается в память сервера — сузьте
  период или область»; `'reports.exportCanceled'` — 409, «Выгрузка отменена» (ответ уже некому отдать — код
  нужен, чтобы отмена не была голой ошибкой и не писалась в лог как 500).

**server — пул** (`common/workers/`)

- `worker-pool.ts`: `WorkerPool` (`OnModuleDestroy`) — `run<T>(task: string, payload: unknown, options:
  { priority: WorkerPriority; signal?: AbortSignal }): Promise<T>`; `stats(): { threads; busy; queued }`.
  Ошибки — классы `WorkerPoolBusyError`, `WorkerCanceledError`, `WorkerMemoryError`, `WorkerTaskError`,
  `WorkerCrashedError`, `WorkerPoolClosedError` (сообщения — английские). Остановка модуля: потоки
  останавливаются, ждущие и идущие задачи получают `WorkerPoolClosedError`.
- `worker-protocol.ts`: сообщения `{ id, task, payload }` → `{ id, ok: true, value }` | `{ id, ok: false, error:
  { name, message } }`; в потоке — `serveTasks(tasks)`: таблица задач, ответ с передачей буферов из
  `transfer`, после задачи — `Bun.gc(false)`.
- `worker-pool.settings.ts`: DI-токен `WORKER_POOL_SETTINGS` — `{ entry: URL; threads; maxQueued: 8; idleMs:
  60_000; memoryCeilingBytes; memorySampleMs: 100 }`, фабрика из `AppConfigService.memoryProfile` и
  `os.availableParallelism()`; тест подменяет.
- `workers.module.ts` — `@Global()`, провайдеры пула и настроек.
- `memory-profile.ts`: в `MemoryProfile` — `workerThreads` (1 / 2 / 2) и `workerMemoryCeilingMb` (400 / 704 / 960)
  с комментарием, откуда числа.
- `src/workers/background.worker.ts` — вход потока: `import 'reflect-metadata'` не нужен (задачи без Nest),
  `serveTasks(BACKGROUND_TASKS)`; `src/workers/tasks.ts` — таблица `{ 'reports.pdf': renderReportPdfTask }`.
- `testing/test.worker.ts` — вход потока для тестов пула: `echo`, `sleep`, `allocate` (растит память до отмены),
  `throw`, `exit` (поток умирает сам), `bytes` (возвращает буфер передачей).

**server — PDF в пул**

- `report-pdf-renderer.ts`: рисование — функция `renderReportPdf(result, options, timeZone)` без Nest;
  `QrMatrix` в опциях заменяется `qrText` — матрицу строит поток (`createQrMatrix`).
- `pdf/report-pdf.task.ts`: `renderReportPdfTask({ result, options, timeZone })` → `{ value: { bytes, pageCount },
  transfer: [bytes.buffer] }`.
- `ReportPdfRenderer.render(result, options, { priority, signal })` — `pool.run('reports.pdf', …)`; ошибки пула →
  `reports.busy` / `reports.tooHeavy` / `reports.exportCanceled`, остальные пробрасываются.
- `QR_FACTORY` убирается из `ReportDocumentsService` (тест, проверявший текст QR, проверяет `qrText` в опциях
  рендерера).
- `reports.service.ts`, `document()`: лимитер охватывает только `build`; `render` — после него.
- `report-documents.service.ts`: `ExportOptions` — `priority?: WorkerPriority` (по умолчанию `interactive`) и
  `signal?: AbortSignal`; после сборки PDF отменённая выгрузка не регистрируется (`reports.exportCanceled`).
- `reports.controller.ts`: `exportPdf` передаёт сигнал обрыва ответа; `abandonedBy` выносится из
  `devices.controller.ts` в `common/http/abandoned-by.ts`, оба контроллера берут его оттуда.
- `report-delivery-scheduler.ts` — `priority: 'background'`; `system-notifications.ts` (эвакуация) — `'urgent'`.

**замер**

- `event-loop-lag.load.spec.ts` — прогнать как есть, цифры фазы 3 (PDF) — в шапку файла рядом с исходными
  («после шага 253»). Порог не вводится — шаг 254.

## Не делать

- Табель, посещаемость, фото, строки опозданий и нарушений — в пул: шаг 254 (и повтор замера с порогом).
- Отмену эвакуационного списка по таймауту — хвост шага 261.
- Отмену расчёта отчёта (SQL) по обрыву — не в этом шаге; отменяется только сборка PDF.
- Показ числа потоков на «Мониторинге» и в health.
- Отмену запроса из клиента (кнопка «Отмена» выгрузки) — экрана не меняем.

## Тесты

| Тест (файл › название) | Что проверяет |
|---|---|
| `worker-pool.spec.ts` › «задача выполняется в потоке и возвращает результат» | `echo` |
| `worker-pool.spec.ts` › «буфер возвращается передачей» | `bytes`: байты целы, длина верна |
| `worker-pool.spec.ts` › «потоков не больше threads, остальное ждёт» | 2 потока, 4 `sleep` — одновременно не больше 2 |
| `worker-pool.spec.ts` › «urgent и interactive обгоняют background» | 1 поток занят; в очереди background, interactive, urgent — порядок завершения urgent → interactive → background |
| `worker-pool.spec.ts` › «сверх maxQueued — WorkerPoolBusyError» | |
| `worker-pool.spec.ts` › «отмена ждущей задачи снимает её из очереди» | задача не начинается, `WorkerCanceledError` |
| `worker-pool.spec.ts` › «отмена идущей задачи останавливает поток, следующая задача выполняется» | `sleep` 10 с отменён — ошибка сразу, следующий `echo` проходит |
| `worker-pool.spec.ts` › «выше потолка памяти задача останавливается, сервер жив» | `allocate`, потолок = RSS + 100 МБ → `WorkerMemoryError`, затем `echo` проходит |
| `worker-pool.spec.ts` › «по памяти останавливается низший приоритет» | 2 потока: interactive `sleep` и background `allocate` — остановлен background |
| `worker-pool.spec.ts` › «исключение задачи — WorkerTaskError, поток жив» | `throw`, затем `echo` в том же потоке |
| `worker-pool.spec.ts` › «поток умер сам — WorkerCrashedError, следующий поток новый» | `exit` |
| `worker-pool.spec.ts` › «без работы поток гаснет через idleMs» | `stats().threads` → 0 |
| `worker-pool.spec.ts` › «остановка модуля завершает ждущие и идущие задачи» | `WorkerPoolClosedError` |
| `worker-pool.spec.ts` › «основной поток не ждёт задачу» | `sleep`-занятость 300 мс в потоке — таймер основного потока опаздывает < 50 мс |
| `report-pdf-renderer.spec.ts` (есть) | рисование — через `renderReportPdf` и через пул: PDF открывается, страниц столько же |
| `memory-profile.spec.ts` › «потоков и потолок по профилю» | числа профилей, потолок ниже `memoryHigh` |
| `worker-pool.settings.spec.ts` › «потоков не больше ядер − 1, не меньше 1» | 1, 2 и 8 ядер |
| `reports.timesheet.e2e.spec.ts` › «PDF собирается в пуле» (или ближайший e2e выгрузки) | ответ — PDF, документ зарегистрирован |
| `reports.archive.e2e.spec.ts` или e2e выгрузки › «обрыв до ответа — документ не выдан» | запрос PDF оборван клиентом — в `report_documents` и журнале ничего |
| `report-delivery-scheduler` спек › «рассылка просит пул с приоритетом background» | опция дошла до рендерера |

## Обновить документы

- `docs/adr/0050-background-workers.md` — новый; `docs/adr/README.md` — строка 0050.
- `docs/adr/0039-memory-profile-by-board.md` — «Решение»: потоки и потолок памяти пула в профиле.
- `docs/modules/reports/pdf.md` — «PDF»: сборка в пуле, приоритеты, отмена, `reports.tooHeavy`.
- `docs/ARCHITECTURE.md` — «Сквозные механизмы»: пул фоновых потоков (одна строка).
- `docs/plan/BACKLOG.md` — T037: остаётся часть шага 254.
- `docs/plan/stage7-launch.md` — строка 253: цифры фазы PDF после шага.

## Готово, когда

- [ ] PDF любого отчёта собирается в фоновом потоке; во время PDF задержка цикла событий (фаза 3 замера 252) —
  того же порядка, что в фазе 2, а не сотни мс; цифры записаны.
- [ ] Рассылка по расписанию пропускает вперёд выгрузку с экрана и эвакуационный список.
- [ ] Оборванная выгрузка останавливает поток и не оставляет документа и записи журнала.
- [ ] Задача, раздувшая память выше потолка, останавливается с `reports.tooHeavy`, сервер продолжает работу.
- [ ] `bun run typecheck` и полный `bun run test` зелёные, покрытие не ниже порога.
