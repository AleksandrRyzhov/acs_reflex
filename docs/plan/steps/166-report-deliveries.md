# Шаг 166. Отчёты по расписанию (сервер)

**Этап:** 5, фаза S · **Зависит от:** [162], [147], [143] · **Тип:** серверный

## Цель

«Каждый будний день в 9:30 — «Не пришли сегодня» директору», «1-го числа — табель за прошлый месяц бухгалтерии».
Рассылка берёт сохранённый отчёт, строит PDF-документ с номером и QR и шлёт его с краткой сводкой.

Прочитай: [ADR-0032](../../adr/0032-telegram-notifications.md), п. 5; [ADR-0030](../../adr/0030-pdf-documents-authenticity.md);
[ADR-0014](../../adr/0014-device-time.md) (доверие к часам, `ClockTrust`).

## 1. Таблицы

`report_deliveries`, `report_delivery_weekdays`, `report_delivery_recipients` — по модели этапа. CHECK:
`frequency IN ('daily','monthly')`, `(frequency = 'monthly') = (day_of_month IS NOT NULL)`, `day_of_month 1..28`,
`time_minute 0..1439`, `format IN ('pdf','summary','both')`, `last_run_status IN ('ok','failed','skipped')`.
`preset_id` → `report_presets` **Cascade** (удалили сохранённый отчёт — удалилась и рассылка; UI предупредит).

## 2. API — `modules/notifications/deliveries/`

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /report-deliveries` | `notifications.view` | — | `ReportDeliveryItem[]` (с набором, владельцем, получателями, следующим запуском, последним итогом) |
| `POST /report-deliveries` | `notifications.manage` | `saveReportDeliverySchema` | `ReportDeliveryItem` |
| `PUT /report-deliveries/:id` | `notifications.manage` | то же | `ReportDeliveryItem` |
| `PUT /report-deliveries/:id/enabled` | `notifications.manage` | `{ enabled }` | `ReportDeliveryItem` |
| `POST /report-deliveries/:id/run` | `notifications.manage` | — | 202 — «Отправить сейчас» |
| `DELETE /report-deliveries/:id` | `notifications.manage` | — | 204 |

- `saveReportDeliverySchema`: `name`, `enabled`, `presetId`, `frequency`, `weekdays` (1..7, ≥ 1 у `daily`),
  `dayOfMonth`, `time` (`ЧЧ:ММ` → минуты), `format`, `recipientIds` (≥ 1).
- **Набор — только свой:** `presetId` должен принадлежать текущему оператору (иначе 404, как в шаге 147). Владелец
  рассылки = владелец набора.
- Аудит `reportDelivery.created/updated/deleted/toggled/runRequested`. SSE → ключ списка.
- `nextRunAt` в ответе — расчёт чистой функцией (п. 3).

## 3. Когда запускать — `shared/src/notifications/delivery-schedule.ts`

`nextRun(delivery, after: Date, timeZone): Date` и `dueRun(delivery, lastRunAt, now, timeZone): Date | null` —
плановый момент, который пора выполнить (последний наступивший и ещё не выполненный), или `null`. Чистые функции,
местное время — через `zoned.ts`. Тесты: будни 9:30; 1-е число; переход месяца; первый запуск после создания
(не выполнять «вчерашний» плановый момент, наступивший до создания рассылки).

## 4. Планировщик — `ReportDeliveryScheduler`

- Тик раз в 30 с (в тестах выключен, вызов тика — вручную). Рассылки — в памяти, перечитываются по `audit.committed`
  (`reportDelivery.*`, `reportPreset.*`).
- Для каждой включённой: `dueRun(...)`:
  - плановый момент старше **3 ч** — пропуск: `last_run_status = 'skipped'`, `last_error_code =
    'reportDelivery.missed'`, `last_run_at = плановый`; ничего не шлётся;
  - **часы сервера не заслуживают доверия** (`ClockTrust.state().trusted === false`) — не запускать, в
    журнал отправки — «отложено: часы сервера не подтверждены»; health уже показывает проблему часов;
  - иначе — выполнить.
- Выполнение — **по одной** рассылке за раз (очередь в памяти), под общим лимитером отчётов (ADR-0029, п. 5): «занят» —
  повтор через 60 с.
- Шаги выполнения:
  1. Владелец активен и у него **сейчас** есть право на тип отчёта (эффективные права из БД) — иначе `failed`,
     `reportDelivery.ownerNoAccess`.
  2. Параметры — `presetToReportQuery(preset)`, период — относительно планового момента (не «сейчас»: опоздавший
     запуск в 10:15 строит отчёт «на 9:30»; для «сегодня» и «не пришли» — на момент фактического запуска, с пометкой в
     подзаголовке «сформирован с опозданием в 10:15»).
  3. `format` с PDF — документ через `ReportDocumentsService` с `source: 'schedule'`, автор — владелец (снимок имени),
     QR — `PUBLIC_BASE_URL` или `reflex:doc:<номер>` (ADR-0030, п. 6).
  4. Подпись (`summarizeReport(result)` — новая функция в shared: заголовок, период, показатели, до 10 первых строк
     первого раздела или «Нет данных»; ≤ 1000 символов) → `NotificationContent` (строки сводки — `lines`).
  5. Каждому активному получателю (любого канала) — `OutgoingNotification` (`priority: 'bulk'`) с `document` или без — по `format`. Транспорт сам решит, как показать: Telegram — документ с подписью, почта (шаг 170) — письмо с вложением.
  6. `last_run_at = плановый момент`, `last_run_status = 'ok'` — одним `UPDATE` (это не журнал — допустимо;
     одна запись на запуск).
- «Отправить сейчас» — то же выполнение вне расписания, `last_run_*` **не** меняет.
- Ошибка формирования — `failed` + код ошибки (`reports.timeout`, `reports.tooLarge`…), сообщение получателям не
  уходит; в журнале отправки — запись.

## Тесты

- `delivery-schedule.spec.ts` — функции п. 3.
- `report-deliveries.e2e.spec.ts` (фейковый Telegram, тик вручную, подменённые часы и `ClockTrust`):
  «в 9:30 уходит документ с подписью-сводкой, номер документа есть в report_documents с source schedule»;
  «опоздание 45 мин — уходит с пометкой»; «опоздание 4 ч — skipped с причиной»; «часы не доверены — не уходит»;
  «у владельца отняли право — failed ownerNoAccess»; «чужой набор при создании — 404»; «отправить сейчас не меняет
  last_run»; «формат summary — без документа»; «удаление набора удаляет рассылку».

## Ограничения

- PDF не хранится; повторная отправка = новый документ.
- Не обходить лимитер отчётов.

## После

- `docs/modules/notifications.md` — рассылки по расписанию, правила пропуска и опоздания.
- `[x]` в PROGRESS, заметка, коммит.
