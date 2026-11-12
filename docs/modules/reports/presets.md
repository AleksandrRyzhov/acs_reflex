# Модуль reports — сохранённые отчёты

Часть документа модуля, оглавление — [reports.md](../reports.md).

## Сохранённые отчёты

[ADR-0029](../../adr/0029-reports-result-and-effective-passages.md), п. 8 — «Мои отчёты»: набор параметров под
именем. Хранение реляционное — его же рассылает рассылка по расписанию (`presetToReportQuery`).

**Таблицы** ([DATA_MODEL](../../DATA_MODEL.md)): `report_presets` (владелец → `users` Cascade, имя, `report_type`,
`period_kind`, `date_from`/`date_to` только у `custom`, `include_nested`, заведённая заранее `group_by`,
`threshold_minutes` — порог отчёта; 0 хранится как `NULL`; `include_archive` — «+ архивные события») и область `report_preset_departments` · `_personas` · `_territories` · `_devices` (PK пары, FK
Cascade на обе стороны). CHECK — в `migration.sql`; `report_type` без CHECK — проверяет Zod по ключам `REPORT_CATALOG`.

| Маршрут | Право | Вход → ответ |
|---|---|---|
| `GET /api/report-presets` | `reports.view` | `ReportPreset[]` — только свои, по имени |
| `GET /api/report-presets/:id` | `reports.view` | `ReportPreset`; чужой — 404 |
| `POST /api/report-presets` | `reports.view` | `saveReportPresetSchema` → `ReportPreset` |
| `PUT /api/report-presets/:id` | `reports.view` | `saveReportPresetSchema` → `ReportPreset` (замена целиком) |
| `DELETE /api/report-presets/:id` | `reports.view` | 204 |

- `saveReportPresetSchema` (`shared/src/reports/presets.ts`): `name` (1–100, обрезается), `reportType`, `period`,
  `from`/`to` (у не `custom` отбрасываются), `departments`, `includeNested`, `personas`, `territories` (номера), `devices` —
  массивы ≤ 100, повторы схлопываются. `threshold` (0..600) — только у отчёта с полем
  `threshold` в `fields`, у остальных обнуляется; в ответе `ReportPreset.threshold` (0 — без порога).
  `includeArchive` (по умолчанию `false`) — только у `archivable` отчёта, у остальных сбрасывается;
  `presetToReportQuery` переводит его в `archive`, поэтому рассылка по расписанию строит отчёт набора с архивом
  без своего кода. Смена галочки — изменение набора (`sameParams` её сравнивает, аудит `reportPreset.updated`).
- **Право на отчёт** — при `POST`/`PUT`: нет права открыть отчёт этого типа — 403 `permission.denied`. Право — прямо
  из `REPORT_CATALOG` (тест — «Табель» под `reports.timesheet` у владельца с `reports.view`).
- **Чужой набор — 404** (`common.notFound`) на чтение, изменение и удаление: владелец — в каждом запросе репозитория.
- Имя уникально у владельца: `P2002` вокруг транзакции → 409 `reportPreset.nameTaken` с `fieldErrors.name`; `P2003`
  (сущность области удалили, пока открыта форма) → 400 `common.validation`. `PUT` без изменений ничего не пишет.
- Удалённая физически дверь (зона, сотрудник, подразделение) уходит из области каскадом; мягко удалённый сотрудник
  (`deleted: true`) и скрытая зона (`hidden: true`) остаются. Имена — текущие, по запросу на вид сущности, по алфавиту.
- Аудит `reportPreset.created/updated/deleted` (`entity_type = 'reportPreset'`, `params` — имя и название отчёта,
  `requiredPermission: 'reports.view'`), транзакция — `withDomainEvents`; терминалы не трогает (`sync-scope`: `none`).
  SSE → `queryKeys.reportPresets.all`.
- Отчёт набора, убранный из каталога, в списке не показывается.
