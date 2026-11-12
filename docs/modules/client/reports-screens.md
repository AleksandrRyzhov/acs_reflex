# Модуль client — отчёты, архив, «Кто на объекте»

Часть документа модуля, оглавление — [client.md](../client.md).

## Отчёты

`pages/reports.tsx` (каталог), `pages/report.tsx` (экран), `pages/verify.tsx` (проверка); маршруты — `routes/reports.tsx`,
`routes/verify.tsx`. Экран отчёта общий: новый отчёт — строка `REPORT_CATALOG`, тексты в `REPORT_MESSAGES`, поля формы
— его `fields`.

- **Параметры в URL** (`report-search.ts`): те же имена и значения, что у `reportQuerySchema`, — строка уходит в запрос
  как есть. `validateSearch` не бросает: испорченное поле — к умолчанию, свой период без дат или с перепутанными —
  к периоду отчёта по умолчанию. Умолчания в URL не пишутся: период, равный `REPORT_CATALOG[тип].defaultPeriod`
  («сегодня», у табеля — «этот месяц»; `draftFromSearch`/`searchFromDraft` получают его параметром), и
  `includeNested=1`. Без `period` в URL сервер берёт то же умолчание.
- **Форма** (`ReportParamsForm`): черновик → «Сформировать» пишет в URL (те же параметры — `refetch`). Форма монтируется
  заново по `key` от параметров («Назад», ссылка). Свой период проверяется на клиенте: обе даты и не длиннее
  `maxPeriodDays`. Узкий экран — кнопка «Параметры (N)» → `Drawer` снизу, период — `Select`. Поле `threshold` —
  `NumberInput` «Не показывать меньше, мин» (0..600); в URL — `threshold`, 0 не пишется, в наборе — `ReportPreset.threshold`.
- **Запрос**: `queryKeys.reports.result(type, params)`, `staleTime` 30 с, `keepPreviousData`; прошлый результат — под
  маской `rx-report-result[data-stale]`, первый раз — `ReportViewSkeleton`. SSE отчёт не трогает. Ошибка — `Alert` с
  `message` сервера и «Повторить»; `reports.busy` — оранжевый.
- **`ReportView`** знает только `ReportResult`: подзаголовок и время формирования, плашки показателей, примечания,
  таблицы. Ширины колонок — доли `weight`, ширина таблицы — `weight × 64 px` (не меньше 600); дата, время и числа — без
  переноса. Сортировка — на клиенте по `sort` ячейки (иначе по тексту, пустые в конце), цикл «по возрастанию → по
  убыванию → как прислал сервер»; заголовки групп стоят на месте, сортируются строки внутри группы, итог группы — после
  её строк, итоги в конце таблицы — в `Tfoot` (видны всегда). Показ по 200 строк данных («Показать ещё»). Тон ячейки —
  `rx-report-cell--success|warning|danger|muted`, `hint` — `Tooltip`. Ссылки — только при праве на экран назначения:
  `persona` → карточка, `journal` → `/journal?period=custom&from=&to=` (местное время).
- **Компактный раздел** (> `REPORT_COMPACT_COLUMNS` = 15 колонок — сетка табеля): шрифт `xs`, `weight × 36 px`,
  без переноса (кроме первой колонки), классы `rx-report-compact rx-report-sticky-first` — первая колонка (ФИО) и
  текст строк-групп прилипают слева при прокрутке вбок (у таблицы `overflow: clip`, а не `hidden`: иначе `sticky`
  прилипает к самой таблице). На узком экране (≤ 48em) вес первой колонки — не больше 3. Тон заголовка колонки
  (`headerTone`) — класс `rx-report-head--<тон>` (выходные и праздники в сетке — серее шапки).
- **PDF** (`useReportPdf`): `POST /reports/<тип>/pdf?<параметры URL>` через `apiRequestBlob` → сохранение через временную
  ссылку (`createObjectURL`, `revokeObjectURL` через 1 с) под именем из `filename*`; нотификация «Документ № … сохранён»
  с «Скопировать номер». Ошибки — общая нотификация мутаций.
- **Проверка**: `/verify` — номер разбирается `parseDocumentNumber` и открывается `/verify/XXXX-XXXX-XXXX`; карточка —
  `GET /verify/:number` (`queryKeys.verifyDocument`); файл — своя область перетаскивания (`rx-drop`, `FileButton` +
  `onDragOver`/`onDrop`), больше 25 МБ — отказ до отправки, тело уходит как `application/octet-stream` (файл чужого типа
  получает «не совпадает», а не 415).
- **«Мои отчёты»** (сервер — [reports.md, «Сохранённые отчёты»](../reports/presets.md#сохранённые-отчёты)): над каталогом
  — `ReportPresetsSection` (нет наборов — нет раздела): строки-карточки `rx-preset-row` «имя · отчёт · период ·
  область» (первые два имени и «+ N»), клик — `/reports/<тип>?<параметры набора>&preset=<id>` (`searchFromPreset`),
  меню «⋯» — «Переименовать» (`PUT` с прежними параметрами), «Удалить» (`ConfirmModal`). Нет права на отчёт набора —
  строка приглушена с подсказкой. На экране отчёта `SavePresetButton` (`subtle`): без набора — модалка с именем
  (`PresetNameModal`, `POST`, затем `preset` в URL); из набора — меню «Сохранить изменения» (`PUT` параметров из URL,
  неактивно без изменений) и «Сохранить как новый»; параметры URL ≠ набор (`sameReportSearch`) — оранжевая точка
  `Indicator` и строка в меню. Имя набора — над заголовком. Набор — `GET /report-presets/:id`
  (`queryKeys.reportPresets.detail`), список — `queryKeys.reportPresets.list`; SSE `reportPreset.*` →
  `queryKeys.reportPresets.all`. «Сформировать» оставляет `preset` в URL; чужой или удалённый набор (404) — экран
  как без него.

## Архив в отчётах и журнале

Сервер — [ADR-0047](../../adr/0047-storage-retention-and-events-archive.md), п. 17–19.

- **Граница** — `useArchiveBoundary()` (`components/journal/useArchiveBoundary.ts`): `GET /events-archive/state`,
  `queryKeys.eventsArchive.state`, `staleTime` 5 мин; SSE `journal.monthArchived/monthRestored` перечитывают её
  (вместе со `storage`). `reachesArchive(from)` сравнивает **моменты**: начало периода раньше полуночи UTC 1-го числа
  границы. Восточнее UTC первые часы месяца после границы — ещё архив, и галочка у такого периода есть. Граница не
  пришла — `undefined`.
- **`ArchiveToggle`** (`components/journal/ArchiveToggle.tsx`) — `Checkbox` «+ архивные события» с подсказкой о
  скорости. Рендерится, **только** если период задевает архив. При отправке формы галочка, скрытая сменой периода,
  в URL не уходит (пока граница не пришла — остаётся как есть). `ArchiveSkippedAlert` — оранжевый `Alert` «Часть
  периода — до … — в архиве» с кнопкой `subtle` «Показать с архивом».
- **Дата границы** — `formatArchiveBoundary` (`lib/format.ts`): «01.03.2026», время — только если в поясе экрана это
  не полночь («01.03.2026 03:00»). Пояс — браузера: экранам журнала и отчётов сервер свой пояс не отдаёт, и журнал
  показывает время событий так же.
- **Отчёты**: у `REPORT_CATALOG[тип].archivable` — `ArchiveToggle` под периодом. Начало периода — `draftPeriodStart`
  (`resolveReportPeriod` в поясе браузера). В URL — `archive=1`, считается в «Параметры (N)». `archive` у
  неархивного отчёта (ссылка, набранная руками) экран отбрасывает. Свой `Alert` не рисуется: примечание сервера
  `kind: 'archiveNotIncluded'` получает в `ReportView` кнопку «Показать с архивом» (`onShowArchive`, ставит
  `archive=1`). Пока строится отчёт с архивом — `Loader` и «Читаем архив…». «Мои отчёты»: `includeArchive` набора ↔
  `archive` (`searchFromPreset`, `presetInputFromSearch`, переименование), на карточке — `Badge` «с архивом».
- **Журнал**: `ArchiveToggle` — на странице фильтра, под периодом (`periodBounds(...).from`; «последние сутки» без
  `from` архива не задевают). `archive=1` в URL → `JournalListParams.archive`; плашка «С архивом» над лентой
  (снимается крестиком, в «Фильтр · N» не считается). По `archive` первой страницы: `skipped` — `ArchiveSkippedAlert`
  над лентой и в конце ленты «Более ранние события — в архиве» + «Показать с архивом» вместо «Это все события…»; с
  архивом — `Divider` «Архив — события до …» перед первой строкой старше границы (в таблице — строкой `colSpan`).
- Карточка сотрудника (последние события) архив не показывает: её «Весь журнал» ведёт в журнал, где галочка есть.

## Кто на объекте

`pages/presence.tsx`, маршрут `routes/presence.tsx` (`presence.search.ts`), компоненты — `components/presence/`,
плашка главной — `components/home/PresenceCard.tsx`. Сервер — [reports.md, «Присутствие»](../reports/presence.md#присутствие).

- **Данные**: `GET /presence?departments=` → `queryKeys.presence.snapshot(params)`, `staleTime` 5 с, `refetchInterval`
  60 с (страховка без SSE и пересчёт «дольше суток»), `keepPreviousData`. Плашка главной — `GET /presence/summary`,
  `queryKeys.presence.summary`. Оба под `queryKeys.presence.all = ['presence']`.
- **SSE**: `journal.appended` и `journal.passageDecided` → `queryKeys.presence.all` (кадры троттлятся сервером раз в
  секунду). Оба сигнала требуют `journal.view` (каталог событий): у оператора только с `reports.view` табло обновляется
  раз в минуту.
- **URL**: `zone` — номер зоны, фильтрует **на клиенте** (счётчики плашек — по всем зонам); зона, которой нет в ответе, —
  как «Все зоны». `department` — id подразделений через запятую (пикер подразделений, с вложенными), уходит в запрос.
  Поиск по ФИО — на клиенте, в URL не пишется.
- **Список**: сортировка по ФИО и по «Внутри с» (`rx-sort`, по умолчанию — ФИО); «08:57 · 5 ч 12 мин» пересчитывается
  локальным таймером раз в 30 с (`useNow`); «дольше суток» — по ответу или уже по местным часам. Новая строка (ключ —
  человек + время прохода, переход в другую зону — тоже «новая») подсвечивается 3 с (`rx-row-fresh` / `rx-card-fresh`);
  смена фильтров подсветки не даёт. Узкий экран — карточки.
- **PDF**: «Выгрузить PDF» — отчёт `presence` с текущими зоной и подразделениями; «Эвакуационный список» (и «Эвакуация»
  на главной) — отчёт `evacuation` **без параметров**, без подтверждения. Оба — `useReportPdf`.
