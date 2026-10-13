# Шаг 147. Сохранённые отчёты («Мои отчёты»)

**Этап:** 4, фаза Q · **Зависит от:** [144] · **Тип:** серверный + UI

## Цель

Оператор сохраняет набор параметров под именем («Склад — вчера») и открывает его одним кликом. Тот же набор этап 5
будет рассылать по расписанию, поэтому хранение — строгое и реляционное.

Прочитай: [ADR-0029](../../adr/0029-reports-result-and-effective-passages.md), п. 8;
[stage4, «Модель данных»](../stage4-reports.md#отчёты).

## 1. Таблицы

Миграция: `report_presets` и четыре таблицы области — по модели данных этапа. В `migration.sql` руками:

- CHECK `period_kind IN (…REPORT_PERIOD_KINDS…)`;
- CHECK `(period_kind = 'custom') = (date_from IS NOT NULL AND date_to IS NOT NULL)` и `date_from <= date_to`;
- CHECK `group_by IS NULL OR group_by IN ('department', 'territory', 'device', 'day')` (список — константа в shared,
  на этом шаге может быть пуст в использовании, но колонка заводится сразу — меньше миграций);
- `threshold_minutes` — `0..10080`.

`report_type` — без CHECK (каталог пополняется без миграций), проверяется Zod-схемой по ключам `REPORT_CATALOG`.

## 2. API — `modules/reports/presets/`

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /report-presets` | `reports.view` | — | `ReportPreset[]` — **только свои** (владелец = текущий оператор) |
| `POST /report-presets` | `reports.view` | `saveReportPresetSchema` | `ReportPreset` |
| `PUT /report-presets/:id` | `reports.view` | `saveReportPresetSchema` | `ReportPreset` |
| `DELETE /report-presets/:id` | `reports.view` | — | 204 |

- `saveReportPresetSchema` (shared): `name` (1–100), `reportType`, и поля `reportQuerySchema` (период, даты,
  области, `includeNested`). Списки — массивы id (≤ 100 каждый).
- Право на **тип** отчёта проверяется при сохранении: нельзя сохранить отчёт, который не можешь открыть
  (`common.forbidden` или существующий код отказа в праве — найди в `codes.ts`).
- Чужой набор (другой владелец) — 404, а не 403: не подтверждаем, что он существует.
- Имя уникально у владельца — `P2002` вокруг транзакции → `reportPreset.nameTaken` (`fieldErrors.name`).
- Сотрудник, зона или дверь из области удалены физически — строка области уходит каскадом; мягко удалённый сотрудник
  остаётся (отчёт покажет его с пометкой). Скрытая зона остаётся.
- Аудит: `reportPreset.created/updated/deleted` (`requiredPermission: 'reports.view'`, видит владелец и
  администратор — как остальной аудит), транзакция — `withDomainEvents`. SSE: `reportPreset.*` → ключ списка.
- `ReportPreset` в ответе — с именами сущностей области (для подписи «Склад, Охрана + 2») одним запросом на вид.
- Перевод набора в параметры отчёта — функция `presetToReportQuery(preset)` в shared (её же возьмёт рассылка
  этапа 5).

## 3. UI

- Каталог `/reports`: сверху раздел **«Мои отчёты»** (если есть): строки-карточки «имя · отчёт · период · область»,
  клик — `/reports/<тип>?<параметры набора>&preset=<id>`; меню «⋯»: «Переименовать», «Удалить» (`ConfirmModal`).
- Экран отчёта: в `PageHeader` — `subtle`-кнопка «Сохранить» → модалка с именем. Открыт из набора (`preset` в URL) —
  «Сохранить изменения» (`PUT`) и «Сохранить как новый»; заголовок показывает имя набора над названием отчёта.
  Параметры в URL отличаются от набора — у кнопки точка-индикатор «есть несохранённые изменения».
- Тексты — `UI_MESSAGES.reports.presets`.

## Тесты

`report-presets.e2e.spec.ts`:

- «набор сохраняется и читается с областью и именами»;
- «чужой набор — 404 на чтение, изменение и удаление»;
- «нельзя сохранить отчёт без права на него»;
- «custom без дат — 400; from > to — 400»;
- «имя занято у этого владельца — 409 с fieldErrors.name; у другого — можно»;
- «удаление двери убирает её из области набора».

`report-presets.integration.spec.ts`: CHECK-ограничения напрямую (`expectRejects`).

## Проверка

- `bun run test`, `typecheck`, кириллица.
- `ui:check -- --route /reports` с сохранённым набором; экран отчёта из набора. Светлая, тёмная, 390 px.

## После

- `docs/modules/reports.md` — «Сохранённые отчёты»; `docs/DATA_MODEL.md` — таблицы.
- `[x]` в PROGRESS, заметка, коммит.
