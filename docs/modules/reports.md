# Отчёты: reports

Отчёты по проходам и рабочему времени: один результат `ReportResult` на экран, PDF и Telegram; выгрузка PDF —
документ с номером, QR и подписью, публичная проверка подлинности; табло «Кто на объекте»; сохранённые наборы
параметров «Мои отчёты». Решения — [ADR-0029](../adr/0029-reports-result-and-effective-passages.md), план —
[stage4-reports.md](../plan/stage4-reports.md). Экраны отчётов и страница проверки —
[client/reports-screens.md](client/reports-screens.md).

## Код

`packages/server/src/modules/reports/`, файлы по папкам — [framework](reports/framework.md#структура).

| Каталог | Что |
|---|---|
| корень модуля | модуль, контроллер (маршрут на отчёт), сервис-каркас, `ReportDefinition`, лимитер |
| `definitions/` | определения отчётов, по файлу на отчёт |
| `attendance/` | загрузчик расчёта рабочего времени, ячейки табелей |
| `presence/` | снимок «кто где»: табло, плашка главной, отчёты присутствия |
| `sql/` | SQL-фрагменты: состоявшийся проход, присутствие, события терминала |
| `pdf/` | раскладка и рендер PDF, шрифты, QR |
| `documents/` | документы: номер, подпись, оригиналы по QR, проверка |
| `presets/` | «Мои отчёты» |
| `shared/src/reports/` | каталог, результат, параметры, период, график, номер документа; тексты — `shared/src/messages/reports.ts` |
| `packages/server/assets/fonts/` | шрифты PDF |

## Части

| Часть | О чём | Читать, когда… |
|---|---|---|
| [framework](reports/framework.md) | Файлы модуля, маршруты, параметры, период, ошибки, лимитер и транзакция чтения, архив, `ReportResult`, график, как добавить отчёт | любой отчёт, новый отчёт, лимиты нагрузки |
| [pdf](reports/pdf.md) | Вёрстка PDF, скорость и память, шрифты; документ, подпись, проверка, оригинал по QR | PDF, `report_documents`, `/verify` |
| [effective-passages](reports/effective-passages.md) | `effectivePassagesSql` — единственный источник проходов, область, колонки; `terminalEventsSql` | любой SQL отчёта по журналу |
| [presence](reports/presence.md) | «Проходы за период», `presenceSql`, снимок присутствия, «Кто на объекте», эвакуационный список | табло, присутствие, проходы |
| [presets](reports/presets.md) | «Мои отчёты»: таблицы, маршруты, права, аудит | сохранённые наборы, рассылка по расписанию |
| [attendance](reports/attendance.md) | `AttendanceLoader`, «Табель», «Табель по дням», опоздания, «Не пришли сегодня», нарушения, посещаемость | отчёты рабочего времени |

## ADR

[0023](../adr/0023-unified-events-journal.md) единый журнал · [0024](../adr/0024-passage-confirmation-door-sensor.md)
фиксация прохода · [0027](../adr/0027-license-restricted-mode-and-setup-code.md) ограниченный режим ·
[0029](../adr/0029-reports-result-and-effective-passages.md) результат и состоявшийся проход ·
[0030](../adr/0030-pdf-documents-authenticity.md) PDF-документы · [0031](../adr/0031-work-time-accounting.md) рабочее
время · [0041](../adr/0041-report-original-by-qr.md) оригинал по QR ·
[0047](../adr/0047-storage-retention-and-events-archive.md) архив журнала
