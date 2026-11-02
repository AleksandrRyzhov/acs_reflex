# Клиент — packages/client

React 19 + Mantine 9 + TanStack Query/Router, сборка Vite. Дизайн-система — [docs/ui/DESIGN.md](../ui/DESIGN.md)
(обязательно перед любым UI).

## Структура `src/`

| Путь | Что там |
|---|---|
| `main.tsx` | Корень: `MantineProvider` (тема `lib/theme.ts`) → `DatesProvider` (ru) → `QueryClientProvider` → `SseProvider` → `RouterProvider` |
| `router.ts` | Дерево маршрутов (типизированное); `defaultNotFoundComponent`/`defaultErrorComponent` — русские 404 и сбой экрана |
| `routes/*.tsx` | Маршруты: `createRoute` (путь, `validateSearch`) и `lazyRouteComponent` — экран грузится отдельным файлом. Вход, активация, настройка и корень — без ленивой загрузки |
| `pages/*.tsx` | Экраны маршрутов (аудит 2026-10: разбиение бандла); экспорт `<Name>RouteComponent` — гейт права + экран. Хуки маршрута (`xRoute.useSearch()`) — импортом из `routes/` |
| `api/*.ts` | Функции запросов по ресурсам; `client.ts` — `apiRequest`/`api`, `apiRequestBlob` (файл + заголовки: имя из `Content-Disposition`, шаг 144), `apiStream` (тело-поток: видео домофона, шаг 177), `ApiError` (`message`, `params`, `fieldErrors`); `csrf.ts` — токен в памяти вкладки; отказ по CSRF-токену — один повтор со свежим токеном (ADR-0045) |
| `lib/query-keys.ts` | **Все** ключи TanStack Query |
| `lib/query-client.ts` | `QueryClient`: ошибки мутаций показываются нотификацией автоматически (`mutationCache`) |
| `lib/sse/SseProvider.tsx` | `EventSource('/api/sse')` после входа, watchdog тишины, переподключение с backoff |
| `lib/sse/invalidation-map.ts` | `SSE_INVALIDATION_MAP`: тип события → ключи для `invalidateQueries` |
| `lib/forms.ts` | `zodFormValidator`, `applyServerFieldErrors` для `@mantine/form` |
| `lib/format.ts`, `lib/notify.tsx` | Форматирование дат/чисел, нотификации |
| `hooks/` | `useCurrentUser`, `usePermission`, `useActivationStatus`, `useInfiniteScroll`, `usePrependScrollAnchor`, `useColumnVisibility`, `useFitPageSize`, `useNearViewport`, `useNow` (текущее время с тиком — обратный отсчёт) |
| `components/common/` | Кирпичи: `PageHeader`, `EmptyBlock`, `BackButton`, `SectionCard`, `ConfirmModal`, `GatedButton`, `NoAccess`, `OptionCards` (выбор вариантами-карточками `rx-option-card` с описанием; форма устройства, окно размещения; `OptionCheckCards` — множественный выбор теми же карточками, неактивная — с причиной в подсказке, шаг 165), `QrCode` (QR-код SVG-путём из матрицы `qrcode-generator` 2.0.4, ADR-0030; белая подложка `rx-qr` в любой теме) |
| `components/layout/` | `AppNavbar`, `ShellControls` (пользователь `UserMenu`, `SseStatusIndicator`, звук, оформление — внизу меню на компьютере, в шапке на телефоне; ADR-0038), `AuthLayout`, `ColorSchemeMenu`, `AlarmSoundToggle` (звук тревог, `lib/alarm-sound.ts`), `ClockSkewBanner` (часы сервера и браузера, `GET /auth/clock`), `nav-items.ts` — **единственный** список пунктов меню |
| `components/home/` | Дашборд главной: `SystemStatusCard` (`/health`), `DevicesOverviewCard`, `PresenceCard` (`/presence/summary`, шаг 146), `LatestPassagesCard`; частое действие — «Добавить сотрудника» в заголовке (ряд кнопок, повторявший меню, убран в ревизии 2026-10) |
| `components/pickers/ScopePickers.tsx` | Поля области — `DepartmentPicker`, `PersonaPicker` (поиск на сервере), `TerritoryPicker`, `DevicePicker` и хуки справочников (`useDeviceOptions`…, `usePersonaNames`): значение — массив id, подписи задаёт экран; без права на справочник поля нет. Общие для фильтра журнала и параметров отчётов (шаг 144) |
| `components/reports/` | Отчёты (шаг 144): `ReportView` — результат любого отчёта, `ReportChart` — раздел-график (шаг 156), `ReportParamsForm`, `report-search.ts` (параметры в URL), `useReportPdf` |
| `components/presence/` | Табло «Кто на объекте» (шаг 146): `ZoneTiles`, `PresenceList` (таблица / карточки), `presence-time.ts` (`useNow`, `formatSince`, `useFreshKeys`) |
| `components/work-time/` | Рабочее время (шаг 151): `WorkSchedulesTab`, `WorkScheduleEditor` + `DaysTable` + `schedule-form.ts` (форма ⇄ DTO, шаблоны), `SchedulePreview`, `CalendarMonth` (месяц с раскрашенными днями), `HolidayCalendarTab`, `HolidayModal`; шаг 152 — `WorkScheduleAssignment` (назначение графика подразделению и сотруднику), `AbsencesTab`, `AbsenceModal` (+ `AbsenceDeleteConfirm`), `PersonaWorkTimeBlocks` (блоки карточки сотрудника; ссылка «Табель за месяц» → `/reports/timesheetDays?personas=<id>&period=thisMonth` под `reports.timesheet`, шаг 154) |
| `components/intercom/`, `lib/intercom/` | Окно разговора с терминалом (шаг 177) — [ниже](#окно-разговора-шаг-177) |
| `components/devices/add/` | Мастер «Добавить устройство» (шаг 225): `DeviceAddWizard` (окно, `Stepper`, `useReducer` — `wizard-state.ts`), `FindStep` (поиск в подсети, ввод вручную; почему строку не выбрать — `discovered-state.ts`), `ConnectStep` (пароль → черновик → проверка связи → карточка терминала) — [devices.md](devices.md#мастер-добавления) |
| `components/icons.tsx` | Все иконки (только отсюда) |
| `components/PermissionGate.tsx` | Скрыть/заменить по праву (UX; сервер проверяет всегда) |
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
| `/journal`, `/journal/filter` | Единый журнал и фильтр (мобильный) | `journal.view` |
| `/access-events` | Старый адрес журнала проходов → редирект в `/journal` | — |
| `/photo-control` | Фотоконтроль | `photoControl.view` |
| `/presence?zone=&department=` | Кто на объекте: плашки зон, список, эвакуационный список (см. ниже) | `reports.view` |
| `/reports` | Каталог отчётов: разделы по `group`, карточка без права — приглушена с подсказкой | `reports.view` |
| `/reports/$reportType` | Экран отчёта (общий): параметры в URL (`?period=&from=&to=&departments=&includeNested=0&personas=&territories=&devices=`) | право отчёта из `REPORT_CATALOG` |
| `/remote` | Двери и перезагрузка терминалов; «все двери» — пожар, блокировка, отбой (от 2 устройств) | `devices.control` |
| `/devices`, `/devices/$deviceId` | Устройства, карточка (связь, принятие, синхронизация, параметры, сеть) | `devices.view` |
| `/territories?zone=` | Территории: зоны и двери с направлениями, окно размещения (см. ниже) | `territories.view` |
| `/work-time?tab=schedules\|calendar\|absences` | Рабочее время: графики работы, производственный календарь года, отсутствия (у отсутствий в URL ещё `from`, `to`, `departments`, `personas`; см. ниже) | `workTime.view` |
| `/work-time/schedules/new`, `/work-time/schedules/$scheduleId` | Редактор графика с предпросмотром на два месяца; без `workTime.manage` — только чтение | `workTime.view` |
| `/positions`, `/departments`, `/schedules`, `/schedules/new`, `/schedules/$scheduleId`, `/access-groups` | Справочники | `*.view` |
| `/users` | Операторы | `users.view` |
| `/notifications?tab=rules\|deliveries\|recipients\|log\|bot` | Рассылки: правила, отчёты по расписанию, получатели Telegram, журнал отправки и бот (см. ниже); `&open=<id>` — открыть шторку правила или рассылки (ссылка из журнала, шаг 167) | `notifications.view` |
| `/system` | Система: состояние сервера, лицензия (замена ключа в grace/ограниченном режиме), время и пояс; вкладка «Мониторинг» (`?tab=monitoring`) — процессор, память, диск, сеть в реальном времени (ADR-0028); карточка «Документы отчётов» — ключ подписи с копированием | `system.view` |

## Правила

- Серверные данные — только `useQuery`/`useMutation`; никаких `useEffect` + `fetch`.
- **Исключение — медиапоток домофона** (шаг 177): видео и звук терминала — не сущность с GET, а бесконечный поток,
  поэтому не TanStack Query, а свой хук `useIntercomMedia` (`fetch` с `AbortController`, чтение `ReadableStream`), как
  `EventSource` в `SseProvider`. Статус разговора (`GET /intercom/:id/status`) — обычный `useQuery`.
- SSE → только `invalidateQueries`, никогда `setQueryData`. Исключение по смыслу — ленты журнала: хвост грузится
  отдельным запросом (`after`), слияние по первичному ключу (`lib/journal-feed.ts`).
- Русских строк в компонентах нет: всё в `UI_MESSAGES` (`shared/src/messages/ui.ts`); ошибки — готовый `message` с
  сервера, фолбэк `formatErrorMessage('common.internal')`.
- Новый экран: `PageHeader`, `PermissionGate` + `NoAccess`, состояния загрузки/ошибки/пусто, ключ в `queryKeys`,
  строки в `SSE_INVALIDATION_MAP` и `nav-items.ts` ([чек-лист](../PATTERNS.md#экран-справочника)). Экран — в
  `pages/<имя>.tsx`, маршрут — в `routes/<имя>.tsx` с `lazyRouteComponent`.
- Свой `onError` у `useMutation` отключает общую нотификацию `mutationCache`: без ошибок полей показывай сам —
  `if (!applyServerFieldErrors(form, error)) notify.error(error)`.
- Узкий экран (≤ 48em, телефон охранника): таблицы журнала — карточками, список сотрудников — две колонки; шапка с
  бургером есть только здесь. В заголовке экрана на любой ширине — одна главная кнопка, редкое — в меню «⋯».
- Действия в строке — `GatedButton` (кнопка дизейблится с подсказкой), а не скрытие.
- Акцент — палитра `brand` (индиго, ADR-0038); хексы, `.m_*`/`.mantine-*` селекторы и `color="blue"` запрещены.
- Тестов UI в проекте нет намеренно: проверка — `bun run ui:check` и скриншоты ([DEV_GUIDE](../DEV_GUIDE.md#визуальная-проверка-ui)).

## Окно разговора (шаг 177)

`IntercomModal` (`Modal size="xl"`, на узком экране — во весь экран) → `IntercomPanel`: шапка (имя, размещение
«Зона ↔ Снаружи», бейдж связи, «На весь экран» — `useFullscreenElement` на всю панель), видео 16:9, под ним
«Говорить» (единственная `filled`; в эфире — `red`, точка, полоска уровня), «Открыть дверь» (`GatedButton`
`devices.control`, `POST /devices/:id/door` `open` — нотификация и журнал как с «Пульта»), «Звук», «Закрыть».
Открывается из карточки устройства (`SectionCard` «Видео и разговор» под `intercom.use`; только на связи) и с
«Пульта» (`ActionIcon` у двери); шаг 179 откроет его же при вызове. Панель живёт, только пока окно открыто:
закрыли — поток рвётся, `track.stop()`, `DELETE` разговора.

| Файл | Что делает |
|---|---|
| `lib/intercom/use-intercom-media.ts` | Поток `GET /intercom/:id/media` → `MediaFrameReader` → видео и звук. Обрыв сети (поток кончился без `end`, тишина 15 с — три heartbeat) — переподключение через 1, 2, 5 с; отказ сервера (`ApiError`) и кадр `end` — плашка с причиной (`UI_MESSAGES.intercom.mediaEndReasons`) и «Подключиться снова» |
| `lib/intercom/video-renderer.ts` | WebCodecs: `isConfigSupported` — сначала `prefer-hardware`, затем `no-preference` (без аппаратного декодера `prefer-hardware` даёт «не поддерживается»); `optimizeForLatency`; кадры, пришедшие за время настройки, копятся (ключевой идёт сразу за `init`); рисуется только последний кадр (`requestAnimationFrame`, `frame.close()` всегда); `decodeQueueSize > 3` — дельты до ключевого пропускаются; ошибка декодера закрывает его — новый на следующем ключевом. Нет WebCodecs — `Alert`, звук и разговор работают |
| `lib/intercom/intercom-audio.ts` | Один `AudioContext` на окно (создаётся при открытии; `suspended` — кнопка «Включить звук»); ворклеты подключаются `?worker&url` — отдельные файлы сборки (CSP `script-src 'self'`, не blob:) |
| `lib/intercom/worklets/pcmu-player.worklet.ts` | Звук терминала: `PlaybackBuffer` — µ-law → float таблицей, линейная передискретизация 8 кГц → частота контекста, буфер: цель 120 мс, больше 400 мс — старое до цели, пусто — тишина и снова копить |
| `lib/intercom/worklets/pcmu-encoder.worklet.ts` | Микрофон: `MicEncoder` — усреднение до 8 кГц, µ-law, кадры 20 мс с RMS → основной поток |
| `lib/intercom/audio-dsp.ts`, `mulaw.ts` | Чистая логика ворклетов (unit-тесты рядом) |
| `lib/intercom/talk-uploader.ts` | Кадры 20 мс → пачки 100 мс → `POST …/audio` с `X-Seq`; в полёте ≤ 2; ждут больше 500 мс — старое выбрасывается; ответ сервера с ошибкой (разговор закончился) или 20 сетевых неудач подряд — конец |
| `lib/intercom/use-intercom-talk.ts` | «Говорить» — переключатель **или** пробел (при фокусе в окне); микрофон (`echoCancellation`, `noiseSuppression`, `autoGainControl`, моно) спрашивается **до** `POST …/talk` — отказ не пишет пустой разговор в журнал; начало и конец идут по очереди. Ошибки: нет защищённого контекста — «только по HTTPS», `NotAllowedError` — как разрешить, `NotFoundError` — «не найден». `pagehide` — `DELETE` с `keepalive` |

- «Сейчас говорит Петров» — `status.talking`, когда свой разговор не идёт; кнопка неактивна. Перечитывается по
  транзитному `intercom.talkChanged` (ключ `intercom.status(deviceId)` по данным кадра) и сразу после отказа
  `talkBusy`.
- Скрытая вкладка дольше 60 с без разговора — поток закрывается (место зрителя на сервере не держится), вернулись —
  подключается снова.
- Звук и картинка не сводятся по меткам (RTCP терминал не шлёт, часы разные): оба идут с минимальной задержкой.
- Проверка без железа — `bun run dev:devices` (тестовая таблица по кругу, [DEV_GUIDE](../DEV_GUIDE.md#терминалы-без-железа)).

## Раздел «Рассылки» (шаги 161, 165, 171)

`pages/notifications.tsx`, компоненты — `components/notifications/`. Вкладка — в URL (`?tab=`); без неё при открытии
выбирается «Бот», если не настроены ни бот, ни почта (шаг 171), иначе «Правила» (решается один раз — сохранение не перебрасывает).

- **Правила** (`RulesTab`, шаг 165): «Новое правило» (`GatedButton` `notifications.manage`) и слева от него меню «Из
  шаблона» (шаг 168, `rule-templates.ts`: шторка с названием и событиями шаблона, получатели — пустые; пункт с событием,
  на которое нет права, неактивен; без `notifications.manage` — неактивная кнопка с подсказкой) — и в пустом состоянии; таблица — название
  (выключенное — серым), «Что» (чипы триггеров, до 3 + «+N» с подсказкой), «Кому» (до 2 имён + «+N»; неактивный
  получатель — серым, статус в подсказке), «Когда» («всегда» / имя расписания), «Включено» — `Switch` в строке:
  `PUT …/enabled` **не оптимистично** (переключатель неактивен, пока идёт запрос, состояние — из перечитанного списка;
  отказ `triggerForbidden` — общая нотификация), действия «Изменить» / «Удалить» (`ConfirmModal`). Без
  `notifications.manage` «Изменить» открывает шторку для просмотра: поля неактивны (`Fieldset disabled`). Пусто —
  `EmptyBlock` с примерами. Над таблицей — оранжевый `Alert`: не готов ни бот, ни почта (`isBotReady`, `isMailReady`) — ссылка на «Бот»; иначе нет
  ни одного `active` получателя — ссылка на «Получатели».
- **Редактор** (`NotificationRuleDrawer` + `rule-form.ts`): `Drawer` справа `lg`, монтируется только открытым;
  разделы `rx-form-section`, футер `rx-drawer-footer` (на узком экране «Отправить тест» уходит строкой выше). Разделы:
  название; «Что случилось» — `SegmentedControl` вида (= группа `NOTIFICATION_MESSAGES.triggerGroups`) + карточки
  `OptionCheckCards`; карточка без права — неактивна с подсказкой «Нужно право «…»», с другой областью, чем у выбранных
  (в «Безопасности» и «Системе» области смешаны), — «Не сочетается с выбранными». Смена вида снимает события
  прежнего вида и, если новый вид не о сотрудниках, фильтры сотрудников и подразделений (нотификация «Фильтры
  сотрудников сброшены»). «О ком и где» — пикеры шага 144 по области выбранных событий (`person` — все четыре,
  `place` — двери и зоны), под ними итог фразой `scopeSummary`. «Когда» — «Всегда» / «Только по расписанию» +
  `Select` расписаний (`schedules.view`; без права — только расписание самого правила). «Терминал не на связи» —
  порог минут, только с `deviceOffline`. «Кадр с камеры» — только если у всех событий есть кадр; включение — оранжевое
  предупреждение. «Кому» — `MultiSelect` с бейджем статуса в опции, у группы — подсказка. «Как будет выглядеть» —
  пузырь `rx-telegram-bubble`: `formatNotificationPreview` из shared (тот же текст, что у сервера), первая выбранная
  дверь или «Главный вход», время открытия шторки в поясе браузера.
- Форма держит значения шире тела запроса: скрытые фильтры не стираются, а не уходят (`toRuleDto` отбрасывает то, что
  не относится к области событий, кадр без права на кадр, расписание при «Всегда»). Проверка — `saveNotificationRuleSchema`
  + «по расписанию» без расписания. Ошибки полей сервера — на поля; прочие (`notificationRule.triggerForbidden`) —
  красный `Alert` в шторке.
- **«Отправить тест»** (`subtle`, слева в футере) — только у сохранённого правила и без несохранённых правок
  (подсказка «Сначала сохраните изменения»): `POST /notification-rules/:id/test`, нотификация «поставлено в очередь».
  Сохранение закрывает шторку.
- Ключ `queryKeys.notifications.rules`; SSE `notificationRule.*`, `schedule.updated`, `notificationRecipient.updated/deleted`
  → он (шаг 163).

- **Бот** (`TelegramBotTab`): статус бейджем (`ok` — зелёный «на связи · @бот», `error` — красный с причиной словами
  `UI_MESSAGES.notifications.bot.errorReason`, `keyMismatch` — оранжевый, `off` — серый); токен и адрес прокси с
  сервера не приходят — пустое поле при заданном значении значит «не менять» (`toDto`). Без `notifications.manage`
  поля неактивны.
- **Получатели** (`RecipientsTab`): таблица со статусами; строка `pendingConfirm` — `rx-row-attention` и кнопки
  «Подтвердить» / «Отклонить»; меню «⋯» — изменить, новая ссылка, удалить. «Новая ссылка» неактивна, пока бот не готов
  (`isBotReady`: токен, имя бота, включён); «Добавить получателя» — пока не готов ни один канал (шаг 171).
- **Окно подключения** (`RecipientLinkModal`): шаг 1 — имя, вид чата (`OptionCards`), оператор (выбор — только с
  `users.view`, `useOperatorOptions`); у новой ссылки получателю с чатом — предупреждение об отвязке. Шаг 2 — QR,
  ссылка с «Скопировать», отсчёт. Окно следит за получателем по ключу `notifications.recipients` (SSE
  `notificationRecipient.linked`) и само переходит к «Подключился: …» с решением администратора; истёкшая ссылка —
  «Создать новую».
- Ключи `queryKeys.notifications.{bot,recipients}`; SSE `telegram.botSaved` и `notificationRecipient.*` → они.
- **«Отправить проверочное сообщение»** (шаг 167) — пункт меню «⋯» получателя: `POST /notification-recipients/:id/test`,
  нотификация «Отправлено в очередь — проверьте журнал отправки». Неактивному получателю сообщение не уйдёт — в
  журнале будет «не отправлено · получатель не подключён».

### Отчёты по расписанию и журнал отправки (шаг 167)

Порядок вкладок: «Правила», «Отчёты по расписанию», «Получатели», «Журнал отправки», «Бот». Выбор получателей (`MultiSelect`
с бейджем статуса) — общий `RecipientsSelect`, раздел формы — общий `FormSection` (редактор правила и шторка рассылки).

- **Отчёты по расписанию** (`DeliveriesTab`): «Новая рассылка» (`GatedButton`); таблица — название (выключенная —
  серым, в подсказке — владелец, с чьими правами строится отчёт), «Отчёт» (имя набора + тип мелко), «Когда»
  (`deliveryWhen`: «по будням в 09:30», «каждый день…», «по выходным…», «пн, ср, пт в …», «1-го числа в 08:00»),
  «Кому» (как в правилах), «Следующая» (`nextRunLabel`: «сегодня/завтра в 09:30», «пт, 24 октября в 09:30»; выключенная —
  «выключена»), «Прошлая» (плановый момент + бейдж: `green` «отправлено», `red` «ошибка» — причина `errorMessage` в
  подсказке, `gray` «пропущено: сервер был выключен»; не было — «ещё не было»), «Включено» — `Switch` не оптимистично,
  справа «Отправить сейчас» (`subtle`, `POST …/run`, нотификация «Отчёт формируется… итог появится в журнале
  отправки») и меню «⋯» — «Изменить», «Удалить» (`ConfirmModal`): с итогом запуска в строке три кнопки не помещались
  на 1440 px. Время — в поясе браузера; «Следующая» пересчитывается раз в минуту (`useNow`). Пусто — `EmptyBlock` с
  примерами «Каждое утро в 9:30 — кто не пришёл».
- **Шторка** (`ReportDeliveryDrawer` + `delivery-form.ts`), по образцу редактора правила: название; «Отчёт» — `Select`
  своих сохранённых отчётов группами по типу (`reportPresets.list`), под ним тип и параметры набора текстом
  (`presetParamsSummary` из `components/reports/preset-summary.ts`, общая с «Мои отчёты»), подсказка «Отчёт строится с
  вашими правами на момент отправки»; наборов нет — серый `Alert` со ссылкой на `/reports`. **Чужая рассылка**
  (владелец ≠ текущий оператор) открывается без выбранного отчёта и с оранжевым `Alert`: сервер принимает только свой
  набор (шаг 166), выбор своего переводит рассылку на вас. «Когда» — `SegmentedControl` «По дням недели» / «Раз в
  месяц»; дни — ряд `Chip` (переносится на узком экране) и быстрые «Будни» / «Каждый день»; день месяца — `NumberInput`
  1–28 с подсказкой; время — `TimeInput` «по часам сервера»; под полями — итог фразой `deliveryWhen`. «Что прислать» —
  `OptionCards` в одну колонку, рекомендуемый «PDF и сводка» первым. «Кому» — `RecipientsSelect`. Футер — «Отмена /
  Сохранить», у сохранённой слева «Отправить сейчас» (как «Отправить тест»: неактивна при несохранённых правках).
- Тело запроса — **вход** схемы (`time: 'ЧЧ:ММ'`), а не результат `saveReportDeliverySchema` (`timeMinute`): схема на
  клиенте только проверяет. Пустой отчёт — «Выберите отчёт», пустые дни — «Выберите хотя бы один день недели» (проверки
  поверх объекта Zod не запускает, пока есть другие ошибки, — `validateDeliveryForm` дублирует их).
- **Журнал отправки** (`DeliveryLogTab`): плашки «Отправлено / В очереди / Ошибок / Выброшено» — сумма каналов
  `stats` (ошибки > 0 — красным), подпись «Счётчики — с запуска сервера. Журнал хранится в памяти…». Фильтры в `Card`:
  поиск по имени получателя и `Switch` «Только ошибки» (всё, кроме `sent`) — на клиенте по 500 записям. Таблица:
  время (`formatEventTime`), получатель, источник (правило — «Правило «…»», рассылка и тест правила — ссылкой
  `?tab=…&open=<id>`, открывающей шторку; проверка связи и система — текстом), «Что» (`title`, `lineClamp={1}`, целиком в
  подсказке), итог (`sent` зелёный «отправлено», `retrying` оранжевый «повтор», `dropped` серый «не отправлено», `failed`
  красный «ошибка»), причина — `UI_MESSAGES.notifications.log.reasons` по коду (очередь и ответы Telegram), код из
  `ERROR_CATALOG` (`reports.timeout`, `reportDelivery.ownerNoAccess`) — его шаблоном, прочее — «ошибка N» / «сбой на
  стороне Telegram (5xx)». Обновление — `refetchInterval: 5_000`; вкладки монтируются только открытыми
  (`keepMounted={false}`), поэтому опрос идёт, только пока журнал на экране.
- `?open=<id>` (`useOpenFromSearch`): когда список загрузился, открывает шторку правила или рассылки и убирает параметр
  из адреса; удалённого объекта нет — просто список.
- Ключи `queryKeys.notifications.{deliveries,log}`. SSE: `reportDelivery.*` → список рассылок (`created/updated/deleted` —
  и получатели, счётчик «в рассылках»); транзитный `reportDelivery.ran` (плановый запуск записал итог) — тоже;
  `reportPreset.updated/deleted` → рассылки (имя набора; удаление набора удаляет его рассылки). Журнал — без SSE.

### Почта (шаг 171)

Вкладка «Почта» — последняя, после «Бот». Страница грузит и бота, и почту (`queryKeys.notifications.mail`, `GET
/mail/settings`); вкладка по умолчанию — «Бот», только если не настроены **ни** бот, **ни** почта. Готовность каналов —
`bot-readiness.ts`: `isBotReady` и `isMailReady` (настроена, включена, пароль не под чужим ключом). Канал получателя и
записи журнала — `ChannelIcon` (самолётик Telegram / конверт `IconMail`, подпись — в подсказке и `aria-label`).

- **Почта** (`MailSettingsTab`): `SectionCard` «Почтовый сервер», статус справа — `green` dot «работает · адрес
  отправителя», `red` «нет связи» или «отказ входа» (коды 530/534/535) с причиной строкой под шапкой
  (`mail.errorReason`), `orange` «нужно ввести пароль заново», `gray` «выключено». Форма: «Почтовая служба» —
  `SegmentedControl` Яндекс / Mail.ru / Gmail / Свой сервер; выбор заполняет сервер, порт и защиту из
  `UI_MESSAGES.notifications.mail.presets` (465, TLS), поля остаются редактируемыми; служба при открытии — по
  сохранённому серверу, настроек нет — Яндекс с его предустановкой и «Включено». Защита — `SegmentedControl`, у «Без
  шифрования» — подсказка «только для сервера в сети объекта». Логин и пароль (`PasswordInput` пустой; задан —
  «Заменить пароль» и «Пароль задан»; пустое поле — «не менять», поле не уходит). У трёх служб — серый `Alert` «Нужен
  пароль приложения…» с инструкцией текстом (без внешних ссылок). Адрес отправителя повторяет логин, пока его не
  изменили руками. «Не больше писем в час» — `NumberInput`. «Доверять самоподписанному сертификату» — только у «Свой
  сервер» (или если сервер вернул ошибку на это поле), включённый — оранжевый `Alert` о риске. Кнопки: «Сохранить»
  (`filled`), «Проверить вход» (`default`, `POST …/check`, итог нотификацией), «Отправить проверочное письмо…»
  (`subtle`, активна у настроенной и включённой почты) → модалка с адресом (по умолчанию — адрес отправителя), `POST
  …/test`, отказ адреса — под полем. Ошибки сервера — на поля (`password`, `host`, `security`, `allowSelfSigned`). Без
  `notifications.manage` — только чтение.
- **Получатели**: колонка «Канал» — `ChannelIcon`, «Куда» — чат Telegram или адрес почты, «Вид» у почты — прочерк;
  `pendingCode` — `blue` «ждёт код», `blocked` у почты — `red` «адреса нет на сервере». «Добавить получателя» неактивна,
  только если не готов ни один канал («Сначала подключите бота или настройте почту»).
- **Окно добавления** (`RecipientLinkModal`): шаг 1 — канал (`OptionCards` с `disabledReason`: неготовый канал
  неактивен с «Сначала подключите бота» / «Сначала настройте почту»; бот не готов — сразу выбрана почта), имя, вид
  чата или адрес, оператор; у почты кнопка «Отправить код» → `POST /notification-recipients/email`. Шаг 2 —
  `EmailCodeStep` (`EmailRecipientSteps.tsx`): «Код отправлен на i***@company.ru» (`mail.maskEmail`), `PinInput` из 6
  цифр (`type="number"`, `oneTimeCode`), «Подтвердить» (`filled`, активна при 6 цифрах), «Отправить ещё раз» с отсчётом
  60 с (`POST …/email-code`; сервер сам не даст чаще раза в минуту), подсказка про «Спам». Ошибка сервера
  (`fieldErrors.code`: «Неверный код, осталось попыток: N», «Код больше не действует…») — красным под полем, поле
  очищается; после неудачи без ошибки на экране — «Осталось попыток: N» из `codeAttemptsLeft`. Окно следит за
  получателем по списку (SSE `notificationRecipient.confirmed`) и показывает «Адрес подтверждён».
- Меню «⋯» строки почты: «Сменить адрес» (`EmailRecipientModal`: новый адрес → `PUT …/email` → шаг кода; тот же адрес —
  окно закрывается), «Отправить код» (`POST …/email-code` → окно кода; у `active` неактивно), «Отправить проверочное
  письмо» (`POST …/test`). У Telegram — прежние «Новая ссылка» и «Отправить проверочное сообщение».
- **Правило** (`NotificationRuleDrawer`): если среди выбранных получателей есть почта — раздел «Письма»:
  `SegmentedControl` «Сразу» / «Сводкой» + `Select` «раз в 5 / 15 / 60 минут» (при «Сводкой»), подсказки про сводку и
  «Пожарная тревога и вызовы домофона приходят сразу всегда». Пока режим не выбран руками, он — по событиям
  (`defaultNotificationEmailMode`, как на сервере); `toRuleDto` передаёт `emailMode` и `emailDigestMinutes` **всегда** —
  иначе сохранение правила возвращало бы режим по событиям. «Как будет выглядеть» — переключатель «Telegram / Письмо»
  (только почтовые получатели — сразу «Письмо»): письмо — тема (значок + заголовок, как у сервера) и тело простым
  текстом с подвалом `NOTIFICATION_MESSAGES.mail.footer`, без HTML письма.
- **Получатели в правиле и рассылке** (`RecipientsSelect`): в опции — иконка канала и статус (`recipientStatus(status,
  channel)`); `useRecipientDirectory` + `hasEmailRecipient` — общий справочник для шторок. Шторка рассылки отчёта: есть
  почта и формат не «только сводка» — подпись «Почтой придёт PDF вложением».
- **Журнал отправки**: колонка «Канал» (`ChannelIcon`), фильтр `Select` «Все каналы / Telegram / Почта»; плашки — по
  выбранному каналу, при «все каналы» — сумма и строка «Telegram N · почта M». Причины: общие коды очереди — `reasons`,
  коды канала — `channelReasons.telegram|email` (у почты `network`, `timeout`, 530–553 — свои тексты), прочее —
  `unknownReason(code, channel)`: почта 4xx — «временно не принимает письма», 5xx — «отклонил письмо».
- SSE: `mail.settingsSaved`, `mail.testSent` → `notifications.mail` (шаг 169); получатели почты — `notificationRecipient.*`.

### Состояние доставки (шаг 191)

Очередь доставки живёт в памяти сервера и в базе (ADR-0035) — экран показывает, нет ли у канала связи, сколько ждёт и
когда следующая попытка (`GET /notifications/channels`, шаг 188).

- **Запрос** (`components/notifications/delivery-channels.ts`): `useDeliveryChannels()` — ключ
  `queryKeys.notifications.channels`, без SSE, `refetchInterval` от данных: 10 с, если хоть один канал `paused` или
  `queued > 0`, иначе 60 с. `useDeliveryChannel(channel)` — один канал из того же запроса. `useRetryChannel()` —
  `POST …/channels/:channel/retry`; итог нотификацией (`ok` — «Связь есть — отправляем N сообщений»; `paused` — «Связи
  по-прежнему нет: причина»; 409 `notifications.channelOff` — текст сервера), после — `invalidateQueries` каналов и журнала.
  `channelReason(channel, code)` — причина паузы теми же словами, что у статуса бота (`bot.errorReason`) и почты
  (`mail.errorReason`); код очереди без своего текста — из `log.reasons`.
- **Блок «Доставка»** (`ChannelDeliveryState`, пропс `channel`) — в `SectionCard` вкладок «Бот» и «Почта» под формой,
  через `Divider` с подписью. `ok` и очередь пуста — серым «Очередь пуста»; `ok` и очередь не пуста — «Отправляется: N ·
  самое старое — 14:02»; `paused` — красный `Alert` «Нет связи с 14:02»: причина, «В очереди: N · следующая попытка в
  14:32», «Отправить сейчас» (`default`, `size="xs"`, внутри `PermissionGate notifications.manage`) и подпись «Сообщения
  не пропадут…»; `off` — блока нет. Время — `formatShortTime` (`lib/format.ts`): сегодня «14:32», иначе «17 октября, 14:32».
- **Журнал отправки**: над плашками — строка на каждый канал на паузе (`Paper withBorder`: `ChannelIcon`, красным «Telegram:
  нет связи с 14:02, ждут 37», справа «Отправить сейчас» `subtle` `compact-sm` под тем же правом; на узком экране кнопка
  переносится под текст). Подпись под плашками: «…Неотправленные сообщения хранятся в базе и переживают перезапуск сервера».
- **Вкладки** (`pages/notifications.tsx`): красная точка (`Indicator`, 8 px) на «Журнале отправки», если на паузе хоть
  один канал, на «Боте» / «Почте» — если на паузе этот канал. Запрос каналов страница держит всегда (опрос 60 с в покое).
- Тексты — `UI_MESSAGES.notifications.delivery`; склонение «сообщение / сообщения / сообщений» — `pluralizeMessages`.

## Экран «Территории» (шаг 132)

`pages/territories.tsx` (маршрут и схема `?zone=` — `routes/territories*.ts*`) + `components/territories/`. Данные — один запрос `GET /territories/layout`
(`queryKeys.territories.layout`): зоны и все двери. Отдельный маршрут, потому что у оператора с `territories.view`
может не быть `devices.view`; переключение зоны — без запросов.

- Выбранная зона — в URL: `?zone=<номер>` или `?zone=none` («Без зоны»); без параметра на широком экране показана
  первая зона, на узком (< md) — только список, с параметром — только правая часть и «Все зоны» над ней.
- `ZoneList` — `NavLink` со счётчиком дверей, поиск при > 8 зонах (`normalizeSearchText`: регистр, «ё» = «е»),
  «Без зоны» с оранжевым бейджем неразмещённых, «Скрытые зоны» — список грузится только при раскрытии
  (`queryKeys.territories.hidden`), число в кнопке — после загрузки.
- `MovementBadge` — направление «Снаружи → Офис» (`UI_MESSAGES.territories.movement`), `null` — «не учитывается»;
  пропсы `size`, `color`, `wrap`. Направление записанного события (`TerritoryMovement` журнала и фотоконтроля) —
  через `recordedMovement`: скрытая зона — «Архив (скрыта)».
- `DevicePlacementModal` — окно размещения: `zones`, `doors?` (режим «Добавить дверь» — первым полем устройство),
  `device?` (режим «Изменить»), `initialZoneId?`, `onClose`. Данные не грузит само — работает при любом наборе прав;
  карточка устройства (шаг 133) передаёт их из своего маршрута. Монтируется только открытым. Валидация —
  `saveDevicePlacementSchema`, сохранение — `devicesApi.setPlacement`. «Убрать из зоны» — то же `PUT` со всеми `null`.
- **Последствия до сохранения** (шаг 138): под зонами — блок «Доступ» (`PlacementImpactNote`, минимальная высота —
  форма не прыгает). Запрос `placementPreviewQuery(deviceId, territoryId)` → `POST /devices/:id/placement/preview`,
  ключ `queryKeys.devices.placementPreview(id, territoryId)` (под `'devices'`: `accessGroup.*` и
  `device.placementChanged` его перечитывают), только когда зона отличается от текущей, `keepPreviousData`. В теле —
  одна зона: ответ от второй стороны и направлений не зависит. Нет изменений — «Доступ через эту дверь не
  изменится»; `gains` — зелёная галочка «Начнёт пускать: …»; `losses` — оранжевый `Alert` «Перестанет пускать: …».
  Сохранение со сменой зоны берёт тот же запрос (`fetchQuery`, из кэша, если свежий); есть `losses` —
  `ConfirmModal` «N сотрудников перестанут проходить через «…»», красная «Сохранить». Не блокирует. «Убрать из
  зоны» — тот же расчёт с `territoryId: null` в подтверждении («Дверь перестанет пускать: …»). Расчёт — только на
  сервере.
- Права: «Новая зона», «Изменить», «Скрыть», «Восстановить» — `territories.manage`; «Добавить дверь», «Изменить
  размещение», «Убрать из зоны», «Разместить» — `devices.manage`; имя устройства — ссылка, только при `devices.view`.
- SSE: `territory.*` → `territories.all`, `devices.all`, `journal.all`; `device.placementChanged` → `devices.all`,
  `territories.all`.

## Направление в журнале и фотоконтроле (шаг 135)

- `EventCell` (`components/journal/JournalCells.tsx`; ею же рисуют `RecentEvents` в карточках): у строки терминала с
  `movement` под названием — `MovementBadge size="sm"`, у отказа — `gray` (направление попытки). Итог прохода по датчику
  и направление — одной строкой (`Group gap={6} wrap="wrap"`); строки без них не выше прежнего. Отдельной колонки нет.
- Фильтр «Зоны» — `TerritoryFilter` (`JournalFilterFields.tsx`) поверх `TerritoryPicker` / `useTerritoryOptions` (`components/pickers/`): нескрытые зоны из
  `territoriesApi.list()` под `queryKeys.territories.all`, поле есть только при `territories.view`. URL — `?territories=1,3`
  (номера; одно число роутер отдаёт числом — приводится к строке), запрос — `territories` в `GET /events`. Чип над
  лентой «Зоны: Офис»; зона без имени (нет права или скрыта) — «#<номер>». При фильтре сервер не отдаёт записи аудита.
- Фотоконтроль: под ФИО — строка направления `rx-pc-movement` (20 px), пустая и в ожидании; высота `rx-pc-info` и
  `INFO_PX` в `desk-geometry.ts` — 98 px, окно не меняет высоту при показе прохода.

## Отчёты (шаг 144)

`pages/reports.tsx` (каталог), `pages/report.tsx` (экран), `pages/verify.tsx` (проверка); маршруты — `routes/reports.tsx`,
`routes/verify.tsx`. Экран отчёта общий: новый отчёт — строка `REPORT_CATALOG`, тексты в `REPORT_MESSAGES`, поля формы
— его `fields`.

- **Параметры в URL** (`report-search.ts`): те же имена и значения, что у `reportQuerySchema`, — строка уходит в запрос
  как есть. `validateSearch` не бросает: испорченное поле — к умолчанию, свой период без дат или с перепутанными —
  к периоду отчёта по умолчанию. Умолчания в URL не пишутся: период, равный `REPORT_CATALOG[тип].defaultPeriod`
  («сегодня», у табеля — «этот месяц», шаг 154; `draftFromSearch`/`searchFromDraft` получают его параметром), и
  `includeNested=1`. Без `period` в URL сервер берёт то же умолчание.
- **Форма** (`ReportParamsForm`): черновик → «Сформировать» пишет в URL (те же параметры — `refetch`). Форма монтируется
  заново по `key` от параметров («Назад», ссылка). Свой период проверяется на клиенте: обе даты и не длиннее
  `maxPeriodDays`. Узкий экран — кнопка «Параметры (N)» → `Drawer` снизу, период — `Select`. Поле `threshold` (шаг 155) —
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
- **Компактный раздел** (шаг 154, > `REPORT_COMPACT_COLUMNS` = 15 колонок — сетка табеля): шрифт `xs`, `weight × 36 px`,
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
- **«Мои отчёты»** (шаг 147, сервер — [reports.md, «Сохранённые отчёты»](reports.md#сохранённые-отчёты)): над каталогом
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

## Кто на объекте (шаг 146)

`pages/presence.tsx`, маршрут `routes/presence.tsx` (`presence.search.ts`), компоненты — `components/presence/`,
плашка главной — `components/home/PresenceCard.tsx`. Сервер — [reports.md, «Присутствие»](reports.md).

- **Данные**: `GET /presence?departments=` → `queryKeys.presence.snapshot(params)`, `staleTime` 5 с, `refetchInterval`
  60 с (страховка без SSE и пересчёт «дольше суток»), `keepPreviousData`. Плашка главной — `GET /presence/summary`,
  `queryKeys.presence.summary`. Оба под `queryKeys.presence.all = ['presence']`.
- **SSE**: `journal.appended` и `journal.passageDecided` → `queryKeys.presence.all` (кадры троттлятся сервером раз в
  секунду). Оба сигнала требуют `journal.view` (каталог событий): у оператора только с `reports.view` табло обновляется
  раз в минуту.
- **URL**: `zone` — номер зоны, фильтрует **на клиенте** (счётчики плашек — по всем зонам); зона, которой нет в ответе, —
  как «Все зоны». `department` — id подразделений через запятую (пикер шага 144, с вложенными), уходит в запрос.
  Поиск по ФИО — на клиенте, в URL не пишется.
- **Список**: сортировка по ФИО и по «Внутри с» (`rx-sort`, по умолчанию — ФИО); «08:57 · 5 ч 12 мин» пересчитывается
  локальным таймером раз в 30 с (`useNow`); «дольше суток» — по ответу или уже по местным часам. Новая строка (ключ —
  человек + время прохода, переход в другую зону — тоже «новая») подсвечивается 3 с (`rx-row-fresh` / `rx-card-fresh`);
  смена фильтров подсветки не даёт. Узкий экран — карточки.
- **PDF**: «Выгрузить PDF» — отчёт `presence` с текущими зоной и подразделениями; «Эвакуационный список» (и «Эвакуация»
  на главной) — отчёт `evacuation` **без параметров**, без подтверждения. Оба — `useReportPdf`.

## Рабочее время (шаги 151–152)

`pages/work-time.tsx` (раздел с вкладками), `pages/workScheduleEditor.tsx` (редактор); маршруты — `routes/work-time.tsx`;
компоненты — `components/work-time/`; API — `api/work-time.ts` (`workSchedulesApi`, `holidaysApi`,
`workScheduleAssignmentsApi`, `absencesApi`). Меню — пункт
«Рабочее время» в «Справочниках» (своя группа из одного пункта убрана, ADR-0038).

- **Графики**: `GET /work-schedules` (`WorkScheduleListItem` со счётчиками `usage`) → `queryKeys.workSchedules.list`.
  «Кратко» и «Применяется» — функции словаря `UI_MESSAGES.workTime.scheduleSummary` / `usageLine`. Удаление
  используемого — подтверждение называет, где он назначен; отказ сервера (`workSchedule.inUse`) — общая нотификация.
- **Редактор**: форма держит время строками «ЧЧ:ММ», `schedule-form.ts` переводит их в начало + длительность (конец
  ≤ начала — следующий день, бейдж «+1 день»). Проверка перед отправкой — `saveWorkScheduleSchema`; ошибки
  `days.N.startMinute|durationMinutes` (схемы и сервера) — на поля «начало» / «конец» (у свободного — «норма»),
  `formFieldPath`. Шаблон заменяет вид и дни (правленые дни — с подтверждением); пустое название берёт имя шаблона.
  Уход с несохранённым — `useBlocker`.
- **Предпросмотр**: текущий и следующий месяц, день — `planDay` из shared (та же функция, что у сервера), праздники —
  `GET /holidays?year=` нужных лет (`queryKeys.holidays.year`). Нераспознанный день считается выходным — календарь
  не пропадает, пока оператор печатает; цикл без первого дня — подсказка вместо календаря. Под каждым месяцем —
  «В месяце: N рабочих дней, H ч» (часы — без перерыва).
- **Календарь**: год стрелками (в состоянии экрана, не в URL), 12 месяцев — клик по дню открывает окно этого дня
  (только с `workTime.manage`); таблица дней года; «Добавить фиксированные праздники РФ» — `POST /holidays/fixed`,
  нотификация «Добавлено N дат». Дата существующего дня в окне не меняется (ключ записи).
- **Назначение графика** (шаг 152) — `WorkScheduleAssignment` с `owner` подразделения или сотрудника: «Сейчас» (имя и
  источник — «по подразделению «Склад»»), история (новые сверху; будущая строка — бейдж «с 01.11» и «Отменить»,
  действующие не удаляются — подсказка), «Изменить график» → окно: график (у сотрудника первым — «Как у
  подразделения»), «с даты» (`minDate` — `firstOpenAssignmentDate`), предпросмотр «С 15.10 вместо … — …» (что было —
  своя строка истории на эту дату, иначе унаследованное на сегодня). Ключи — `queryKeys.workScheduleAssignments.*`
  (шаг 150); после сохранения перечитывается весь префикс: назначение подразделения меняет «сейчас» у всех внутри.
  У подразделения — пункт «График работы…» в меню `⋯` дерева (без `workTime.view` неактивен с подсказкой; меню видно
  и без `departments.manage`, если есть `workTime.view`) → `Drawer`.
- **Отсутствия** (шаг 152): вкладка — фильтры в `Card` (период, по умолчанию текущий месяц; подразделения с вложенными;
  сотрудники) в URL; таблица с сортировкой по сотруднику и дате на клиенте; «Добавить отсутствие» — `filled` в
  заголовке. Окно `AbsenceModal`: сотрудник (поиск на сервере; из карточки и при изменении — зафиксирован), вид с
  буквой табеля, период `DatePickerInput type="range"` с «N календарных дней», комментарий со счётчиком. Ответ
  `absence.overlaps` — красная плашка внутри окна; «Открыть пересекающееся» находит запись по `params.absenceId` в
  `GET /absences` этого сотрудника за период формы и открывает её в том же окне. Ключи — `queryKeys.absences.list|persona`
  (шаг 149), SSE `absence.*` → `absences.all`.
