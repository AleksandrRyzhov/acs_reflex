# Модуль notifications — отчёты по расписанию

Часть документа модуля, оглавление — [notifications.md](../notifications.md).

## Отчёты по расписанию

ADR-0032, п. 5. «Каждый будний день в 9:30 — «Не пришли сегодня» директору», «1-го числа — табель за
прошлый месяц бухгалтерии»: сохранённый отчёт («Мои отчёты») + частота и время → PDF-документ (ADR-0030) и сводка —
получателям любого канала через общую очередь доставки. Экран — [client.md](../client/notifications-screen.md#отчёты-по-расписанию-и-журнал-отправки).

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/report-deliveries` | `notifications.view` | — | `ReportDeliveryItem[]` по имени |
| `POST /api/report-deliveries` | `notifications.manage` | `saveReportDeliverySchema` | 201 `ReportDeliveryItem` |
| `PUT /api/report-deliveries/:id` | `notifications.manage` | то же | `ReportDeliveryItem` — дни и получатели заменяются целиком |
| `PUT /api/report-deliveries/:id/enabled` | `notifications.manage` | `{ enabled }` | `ReportDeliveryItem` |
| `POST /api/report-deliveries/:id/run` | `notifications.manage` | — | 202 — «Отправить сейчас» |
| `DELETE /api/report-deliveries/:id` | `notifications.manage` | — | 204 |

- `saveReportDeliverySchema` (`shared/src/schemas/report-delivery.ts`): `name` (1–100), `enabled` (по умолчанию `true`),
  `presetId`, `frequency` (`daily`/`monthly`), `weekdays` (1 — понедельник … 7 — воскресенье, ≥ 1 у `daily`; у `monthly`
  отбрасываются), `dayOfMonth` (1..28, обязателен у `monthly`; у `daily` — `null`), `time` (`ЧЧ:ММ`, 00:00–23:59 →
  `timeMinute`), `format` (`pdf`/`summary`/`both`, по умолчанию `both`), `recipientIds` (1–100).
- **Набор — только свой:** `presetId` чужого оператора (или удалённый) — 404 `common.notFound`, как у «Моих отчётов». Владелец
  рассылки — владелец набора; при изменении чужой рассылки набор снова выбирается из своих — владелец меняется.
- `ReportDeliveryItem`: `id`, `name`, `enabled`, `preset` (`{ id, name, reportType }`), `owner` (`{ id, name }`),
  `frequency`, `weekdays`, `dayOfMonth`, `time` (`ЧЧ:ММ`), `format`, `recipients` (`{ id, name, channel, status }` по
  имени), `nextRunAt` (`nextRun` от «сейчас»; у выключенной — `null`), `lastRun` (`{ at, status, errorCode,
  errorMessage }` или `null`), `createdAt`, `updatedAt`.
- Имя занято — 409 `reportDelivery.nameTaken` (`fieldErrors.name`); нет рассылки — 404 `reportDelivery.notFound`; набор
  или получатель удалены, пока открыта форма (`P2003`), — 400 `common.validation`. Сохранение без изменений и
  включение уже включённой — без записи и без строки журнала.
- Аудит (право `notifications.view`, `entityType = reportDelivery`): `created`, `updated`, `deleted`, `toggled`
  (`{state}`), `runRequested`. Транзитный `reportDelivery.ran` — плановый запуск записал итог (одним ключом на все
  рассылки). SSE-ключ клиента — `notifications.deliveries`. У получателя `deliveryCount` — в скольких рассылках он есть.
- Удаление сохранённого отчёта удаляет его рассылки (`Cascade`, без своей строки журнала — есть `reportPreset.deleted`).
- Ограниченный режим лицензии: изменения и «Отправить сейчас» — 403 `license.restricted`; чтение открыто, плановые
  запуски идут (ADR-0032, п. 9).

### Когда запускать

`shared/src/notifications/delivery-schedule.ts` — чистые функции, местное время в поясе отчётов (`REPORT_TIME_ZONE`,
пояс сервера) через `zoned.ts`:

- `nextRun(schedule, after, tz)` — первый плановый момент строго после `after`;
- `dueRun(schedule, lastRunAt, now, tz)` — последний наступивший (≤ `now`) момент, если он позже `lastRunAt` **и позже
  `since`**, иначе `null`. `since` — `updated_at` рассылки: момент, наступивший до создания, изменения или включения,
  не выполняется («вчерашняя» отправка не уходит сразу после создания). Отметка о запуске `updated_at` не трогает.

### Планировщик — `ReportDeliveryScheduler`

Тик раз в 30 с (в тестах выключен — `REPORT_DELIVERY_SCHEDULER_ENABLED`; тест зовёт `tick(now)` и `whenIdle()`).
Включённые рассылки — в памяти (только поля расписания), перечитываются по `audit.committed` с типами
`reportDelivery.*` и `reportPreset.*`; нет БД — прежний снимок.

Для каждой рассылки с `dueRun ≠ null`, по порядку:

1. **Часам сервера нет доверия** (`ClockTrust.state().trusted === false`, ADR-0014) — ничего не запускается и не
   пишется; в журнал отправки — одна запись на плановый момент каждому получателю: `dropped` / `clockUntrusted`
   («отложено: часы сервера не подтверждены»). Часам поверили — тот же момент уходит (если не старше 3 ч). Проверка
   доверия — **раньше** проверки 3 ч: пропуск по неверным часам записал бы в `last_run_at` момент из будущего, и
   настоящие запуски не выполнялись бы, пока часы его не догонят.
2. **Плановый момент старше 3 ч** — пропуск: `last_run_status = skipped`, `last_error_code = reportDelivery.missed`,
   `last_run_at = плановый`; ничего не шлётся.
3. Иначе — в очередь в памяти. Очередь выполняется **по одной** рассылке, под общим лимитером отчётов (ADR-0029,
   п. 5): `reports.busy` — повтор не раньше чем через 60 с. Нет БД — тоже повтор, запуск не теряется.

**Выполнение:**

1. Владелец активен (`users.is_active`) и у него **сейчас** есть право на тип отчёта (`PermissionsService` — права из
   БД, кэш сбрасывается при их изменении) — иначе `failed`, `reportDelivery.ownerNoAccess`.
2. Параметры — `presetToReportQuery(preset)`. Период — относительно **планового** момента: опоздавший в 10:15 запуск
   строит отчёт «на 9:30» (вчера, прошлый месяц — как в 9:30). Отчёт «на сейчас» — за **сегодня** или без периода
   («Не пришли», присутствие, эвакуация) — на момент фактического запуска; если запуск позже планового больше чем на
   5 мин, в подзаголовок (и в PDF, и в сводку) добавляется «Сформирован с опозданием в 10:15». `generatedAt` документа —
   настоящее время сборки.
3. Формат с PDF — `ReportDocumentsService.export(…, 'schedule', { now, generatedAt, extraSubtitle })`: документ в
   `report_documents` с `source = schedule`, автор — владелец (снимок имени), запись журнала `report.exported` от его
   имени; QR — `PUBLIC_BASE_URL/verify/<номер>#<ключ>` или `reflex:doc:<номер>#<ключ>` (ADR-0030, п. 6; ADR-0041);
   «Адрес проверки» в письме — тот же, с ключом оригинала. Повтор — новый документ. Формат `summary` — `ReportsService.run` без документа.
4. Сводка — `summarizeReport(result)` (`shared/src/notifications/report-summary.ts`): значок 📊, заголовок отчёта,
   подзаголовок (период, область, пометка об опоздании), показатели «Метка: значение», до 10 первых строк первого
   табличного раздела («• ячейки через « · »», группа — её заголовок) и «и ещё N» или «Нет данных»; не длиннее 1000
   знаков. `format = pdf` — подпись из одного заголовка.
5. Каждому **активному** получателю (любого канала) — сообщение очереди с `priority: bulk`, `document` (если есть) и
   источником `{ kind: 'delivery', id, label: 'Рассылка «…»' }`. Telegram — документ с подписью (или текст), почта
   — письмо с вложением.
6. `last_run_at = плановый`, `last_run_status = ok` — одним `UPDATE` (не журнал: одна запись на запуск); в снимке
   памяти — сразу, чтобы следующий тик не поставил тот же момент.

- **Ошибка формирования** (`reports.timeout`, `reports.tooLarge`, `reportDelivery.ownerNoAccess`, …) — `failed` с
  кодом; получателям ничего не уходит, в журнал отправки — запись `failed` с кодом каждому получателю.
- **«Отправить сейчас»** — то же выполнение вне расписания на момент запроса, в той же очереди; `last_run_*` **не**
  меняет; можно и у выключенной рассылки. Плановый запуск выключенной или удалённой, пока ждала очереди, —
  отменяется.
- Константы — `report-delivery-scheduler.ts`: тик 30 с, догон 3 ч, повтор при занятом лимитере 60 с, «с опозданием» —
  5 мин.
