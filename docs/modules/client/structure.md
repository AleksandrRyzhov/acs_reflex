# Модуль client — структура `src/`, маршруты, правила

Часть документа модуля, оглавление — [client.md](../client.md).

## Структура `src/`

| Путь | Что там |
|---|---|
| `main.tsx` | Корень: `MantineProvider` (тема `lib/theme.ts`) → `DatesProvider` (ru) → `QueryClientProvider` → `SseProvider` → `RouterProvider` |
| `router.ts` | Дерево маршрутов (типизированное); `defaultNotFoundComponent`/`defaultErrorComponent` — русские 404 и сбой экрана |
| `routes/*.tsx` | Маршруты: `createRoute` (путь, `validateSearch`) и `lazyRouteComponent` — экран грузится отдельным файлом. Вход, активация, настройка и корень — без ленивой загрузки |
| `pages/*.tsx` | Экраны маршрутов (отдельные файлы — разбиение бандла); экспорт `<Name>RouteComponent` — гейт права + экран. Хуки маршрута (`xRoute.useSearch()`) — импортом из `routes/` |
| `api/*.ts` | Функции запросов по ресурсам; `client.ts` — `apiRequest`/`api`, `apiRequestBlob` (файл + заголовки: имя из `Content-Disposition`), `apiStream` (тело-поток: видео домофона), `ApiError` (`message`, `params`, `fieldErrors`); `csrf.ts` — токен в памяти вкладки; отказ по CSRF-токену — один повтор со свежим токеном (ADR-0045) |
| `lib/query-keys.ts` | **Все** ключи TanStack Query |
| `lib/query-client.ts` | `QueryClient`: ошибки мутаций показываются нотификацией автоматически (`mutationCache`) |
| `lib/sse/SseProvider.tsx` | `EventSource('/api/sse')` после входа, watchdog тишины, переподключение с backoff |
| `lib/sse/invalidation-map.ts` | `SSE_INVALIDATION_MAP`: тип события → ключи для `invalidateQueries` |
| `lib/features.ts` | Что принадлежит скрываемой функции: `notificationTriggerFeature`, `journalTypeFeature`, `fileStoreFeature`, `isFeatureOn`; фильтры экранов — рядом с экраном (`visibleNavSections`, `visiblePermissionGroups`, `offeredKindTriggers`, `visibleRuleTemplates`, `visibleFileStores`) |
| `lib/forms.ts` | `zodFormValidator`, `applyServerFieldErrors` для `@mantine/form` |
| `lib/format.ts`, `lib/notify.tsx` | Форматирование дат/чисел, нотификации |
| `hooks/` | `useCurrentUser`, `usePermission`, `useFeature` / `useFeatures` (включённые функции из `CurrentUser.features`, ADR-0052; до ответа — всё выключено), `useActivationStatus`, `useInfiniteScroll`, `usePrependScrollAnchor`, `useColumnVisibility`, `useFitPageSize`, `useNearViewport`, `useNow` (текущее время с тиком — обратный отсчёт) |
| `components/common/` | Кирпичи: `PageHeader`, `EmptyBlock`, `BackButton`, `SectionCard`, `ConfirmModal`, `GatedButton`, `NoAccess`, `OptionCards` (выбор вариантами-карточками `rx-option-card` с описанием; форма устройства, окно размещения; `OptionCheckCards` — множественный выбор теми же карточками, неактивная — с причиной в подсказке), `QrCode` (QR-код SVG-путём из матрицы `qrcode-generator` 2.0.4, ADR-0030; белая подложка `rx-qr` в любой теме) |
| `components/layout/` | `AppNavbar`, `ShellControls` (пользователь `UserMenu`, `SseStatusIndicator`, звук, оформление — внизу меню на компьютере, в шапке на телефоне; ADR-0038), `AuthLayout`, `ColorSchemeMenu`, `AlarmSoundToggle` (звук тревог, `lib/alarm-sound.ts`), `ClockSkewBanner` (часы сервера и браузера, `GET /auth/clock`), `nav-items.ts` — **единственный** список пунктов меню |
| `components/home/` | Дашборд главной: `SystemStatusCard` (`/health`), `DevicesOverviewCard`, `PresenceCard` (`/presence/summary`), `LatestPassagesCard`; частое действие — «Добавить сотрудника» в заголовке (ряда кнопок, повторяющего меню, нет) |
| `components/pickers/ScopePickers.tsx` | Поля области — `DepartmentPicker`, `PersonaPicker` (поиск на сервере), `TerritoryPicker`, `DevicePicker` и хуки справочников (`useDeviceOptions`…, `usePersonaNames`): значение — массив id, подписи задаёт экран; без права на справочник поля нет. Общие для фильтра журнала и параметров отчётов |
| `components/reports/` | Отчёты: `ReportView` — результат любого отчёта, `ReportChart` — раздел-график, `ReportParamsForm`, `report-search.ts` (параметры в URL), `useReportPdf` |
| `components/presence/` | Табло «Кто на объекте»: `ZoneTiles`, `PresenceList` (таблица / карточки), `presence-time.ts` (`useNow`, `formatSince`, `useFreshKeys`) |
| `components/work-time/` | Рабочее время: `WorkSchedulesTab`, `WorkScheduleEditor` + `DaysTable` + `schedule-form.ts` (форма ⇄ DTO, шаблоны), `SchedulePreview`, `CalendarMonth` (месяц с раскрашенными днями), `HolidayCalendarTab`, `HolidayModal`; `WorkScheduleAssignment` (назначение графика подразделению и сотруднику), `AbsencesTab`, `AbsenceModal` (+ `AbsenceDeleteConfirm`), `PersonaWorkTimeBlocks` (блоки карточки сотрудника; ссылка «Табель за месяц» → `/reports/timesheetDays?personas=<id>&period=thisMonth` под `reports.timesheet`) |
| `components/intercom/`, `lib/intercom/` | Окно разговора, справочник номеров и звонок у адресата — [окно](intercom-screens.md#окно-разговора), [справочник](intercom-screens.md#справочник-номеров), [звонок](intercom-screens.md#звонок-у-адресата) |
| `components/devices/add/` | Мастер «Добавить устройство»: `DeviceAddWizard` (окно, `Stepper`, `useReducer` — `wizard-state.ts`), `FindStep` (поиск в подсети, ввод вручную; почему строку не выбрать — `discovered-state.ts`), `ConnectStep` (пароль → черновик → проверка связи → карточка терминала) — [devices.md](../devices/discovery.md#мастер-добавления) |
| `components/icons.tsx` | Все иконки (только отсюда) |
| `components/PermissionGate.tsx` | Скрыть/заменить по праву (UX; сервер проверяет всегда) |
| `components/FeatureGate.tsx` | Не монтировать, если функция выключена (ADR-0052): ни разметки, ни запросов детей |
| `components/<экран>/` | Компоненты конкретных экранов |
| `styles/theme.css` | Доводка классами `rx-*` |

## Маршруты

| Путь | Экран | Право |
|---|---|---|
| `/activation`, `/setup` | Активация / фабричная настройка | без входа |
| `/login` | Вход | без входа |
| `/verify`, `/verify/$documentNumber` | Проверка документа отчёта: номер, карточка документа, сверка файла (`AuthLayout`, без каркаса и без редиректа на вход — `isPublicPath` в `routes/root.tsx`) | без входа |
| `/` | Главная: состояние системы, устройства не на связи, кто на объекте, последние проходы, быстрые действия (блоки — под своими правами) | вход |
| `/sessions` | Мои сессии | вход |
| `/personas`, `/personas/new`, `/personas/$personaId` | Сотрудники: список, карточка | `personas.view` |
| `/personas/bulk` | Массовые операции | `personas.bulk` |
| `/personas/deleted` | Корзина | `personas.view` |
| `/journal`, `/journal/filter` | Единый журнал и фильтр (мобильный); `archive=1` — «+ архивные события» | `journal.view` |
| `/access-events` | Старый адрес журнала проходов → редирект в `/journal` | — |
| `/photo-control` | Фотоконтроль | `photoControl.view` |
| `/presence?zone=&department=` | Кто на объекте: плашки зон, список, эвакуационный список (см. ниже) | `reports.view` |
| `/reports` | Каталог отчётов: разделы по `group`, карточка без права — приглушена с подсказкой | `reports.view` |
| `/reports/$reportType` | Экран отчёта (общий): параметры в URL (`?period=&from=&to=&departments=&includeNested=0&personas=&territories=&devices=&archive=1`) | право отчёта из `REPORT_CATALOG` |
| `/remote` | Двери и перезагрузка терминалов; «все двери» — пожар, блокировка, отбой (от 2 устройств) | `devices.control` |
| `/devices`, `/devices/$deviceId` | Устройства, карточка (связь, принятие, синхронизация, параметры, сеть; у модели с домофоном — видео и кнопка «Центр») | `devices.view` |
| `/intercom/numbers?open=` | Справочник номеров домофона: список, кнопка «Центр», окно номера (`open` — открыть номер) | `intercom.manage` |
| `/territories?zone=` | Территории: зоны и двери с направлениями, окно размещения (см. ниже) | `territories.view` |
| `/work-time?tab=schedules\|calendar\|absences` | Рабочее время: графики работы, производственный календарь года, отсутствия (у отсутствий в URL ещё `from`, `to`, `departments`, `personas`; см. ниже) | `workTime.view` |
| `/work-time/schedules/new`, `/work-time/schedules/$scheduleId` | Редактор графика с предпросмотром на два месяца; без `workTime.manage` — только чтение | `workTime.view` |
| `/positions`, `/departments`, `/schedules`, `/schedules/new`, `/schedules/$scheduleId`, `/access-groups` | Справочники | `*.view` |
| `/users` | Операторы | `users.view` |
| `/notifications?tab=rules\|deliveries\|recipients\|log\|bot` | Рассылки: правила, отчёты по расписанию, получатели Telegram, журнал отправки и бот (см. ниже); `&open=<id>` — открыть шторку правила или рассылки (ссылка из журнала) | `notifications.view` |
| `/system` | Система: состояние сервера, лицензия (замена ключа в grace/ограниченном режиме), время и пояс; вкладка «Мониторинг» (`?tab=monitoring`) — процессор, память, диск, сеть и отзывчивость сервера (задержка цикла событий) в реальном времени (ADR-0028); карточка «Документы отчётов» — ключ подписи с копированием; вкладка «Хранение» (`?tab=storage`, `components/system/storage/`) — карта памяти по частям, журнал и архив (оценка «≈»), автоархив, перенос и возврат месяцев с итогом и ходом задачи, сроки кадров, снимков и оригиналов PDF; прогноз заполнения карты (ADR-0048: `ForecastBlock` — `forecastStorageFill` по введённым срокам, «до ≈ … ГБ» под полем срока, колонка «В день»); «Сохранить» — `POST /storage/settings/preview`, при удалении или переносе — подтверждение, затем `PUT /storage/settings`; без `system.storage` — только смотреть. SSE: `storage.settingsChanged`, `journal.monthArchived/monthRestored` → `storage`, `storage.archiveProgress` → задача | `system.view` |

## Правила

- Серверные данные — только `useQuery`/`useMutation`; никаких `useEffect` + `fetch`.
- **Исключение — медиапоток домофона**: видео и звук терминала — не сущность с GET, а бесконечный поток,
  поэтому не TanStack Query, а свой хук `useIntercomMedia` (`fetch` с `AbortController`, чтение `ReadableStream`), как
  `EventSource` в `SseProvider`. Статус разговора (`GET /intercom/:id/status`) — обычный `useQuery`.
- SSE → только `invalidateQueries`, никогда `setQueryData`. Исключение по смыслу — ленты журнала: хвост грузится
  отдельным запросом (`after`), слияние по первичному ключу (`lib/journal-feed.ts`).
- Русских строк в компонентах нет: всё в `UI_MESSAGES` (`shared/src/messages/ui/<экран>.ts`); ошибки — готовый `message` с
  сервера, фолбэк `formatErrorMessage('common.internal')`.
- Новый экран: `PageHeader`, `PermissionGate` + `NoAccess`, состояния загрузки/ошибки/пусто, ключ в `queryKeys`,
  строки в `SSE_INVALIDATION_MAP` и `nav-items.ts` ([чек-лист](../../PATTERNS.md#экран-справочника)). Экран — в
  `pages/<имя>.tsx`, маршрут — в `routes/<имя>.tsx` с `lazyRouteComponent`.
- Свой `onError` у `useMutation` отключает общую нотификацию `mutationCache`: без ошибок полей показывай сам —
  `if (!applyServerFieldErrors(form, error)) notify.error(error)`.
- Узкий экран (≤ 48em, телефон охранника): таблицы журнала — карточками, список сотрудников — две колонки; шапка с
  бургером есть только здесь. В заголовке экрана на любой ширине — одна главная кнопка, редкое — в меню «⋯».
- **Элемент скрываемой функции** (сейчас — домофония, ADR-0052) — под `useFeature` / `FeatureGate`, а не только
  под правом: выключенная функция не оставляет ни пункта, ни запроса. Компоненты `features` не читают; скрытые
  значения формы (права оператора, событие правила, срок хранения) при сохранении уходят как были.
- Действия в строке — `GatedButton` (кнопка дизейблится с подсказкой), а не скрытие.
- Акцент — палитра `brand` (индиго, ADR-0038); хексы, `.m_*`/`.mantine-*` селекторы и `color="blue"` запрещены.
- Тестов UI в проекте нет намеренно: проверка — `bun run ui:check` и скриншоты ([DEV_GUIDE](../../DEV_GUIDE.md#визуальная-проверка-ui)).
