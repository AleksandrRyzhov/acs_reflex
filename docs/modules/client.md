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
| `api/*.ts` | Функции запросов по ресурсам; `client.ts` — `apiRequest`/`api`, `ApiError` (`message`, `params`, `fieldErrors`); `csrf.ts` — токен в `sessionStorage` |
| `lib/query-keys.ts` | **Все** ключи TanStack Query |
| `lib/query-client.ts` | `QueryClient`: ошибки мутаций показываются нотификацией автоматически (`mutationCache`) |
| `lib/sse/SseProvider.tsx` | `EventSource('/api/sse')` после входа, watchdog тишины, переподключение с backoff |
| `lib/sse/invalidation-map.ts` | `SSE_INVALIDATION_MAP`: тип события → ключи для `invalidateQueries` |
| `lib/forms.ts` | `zodFormValidator`, `applyServerFieldErrors` для `@mantine/form` |
| `lib/format.ts`, `lib/notify.tsx` | Форматирование дат/чисел, нотификации |
| `hooks/` | `useCurrentUser`, `usePermission`, `useActivationStatus`, `useInfiniteScroll`, `usePrependScrollAnchor`, `useColumnVisibility`, `useFitPageSize`, `useNearViewport` |
| `components/common/` | Кирпичи: `PageHeader`, `EmptyBlock`, `BackButton`, `SectionCard`, `ConfirmModal`, `GatedButton`, `NoAccess`, `OptionCards` (выбор вариантами-карточками `rx-option-card` с описанием; форма устройства, окно размещения) |
| `components/layout/` | `AppNavbar`, `AuthLayout`, `ColorSchemeMenu`, `AlarmSoundToggle` (звук тревог, `lib/alarm-sound.ts`), `ClockSkewBanner` (часы сервера и браузера, `GET /auth/clock`), `nav-items.ts` — **единственный** список пунктов меню |
| `components/home/` | Дашборд главной: `SystemStatusCard` (`/health`), `DevicesOverviewCard`, `LatestPassagesCard`, `QuickActions` |
| `components/icons.tsx` | Все иконки (только отсюда) |
| `components/PermissionGate.tsx` | Скрыть/заменить по праву (UX; сервер проверяет всегда) |
| `components/<экран>/` | Компоненты конкретных экранов |
| `styles/theme.css` | Доводка классами `rx-*` |

## Маршруты

| Путь | Экран | Право |
|---|---|---|
| `/activation`, `/setup` | Активация / фабричная настройка | без входа |
| `/login` | Вход | без входа |
| `/` | Главная: состояние системы, устройства не на связи, последние проходы, быстрые действия (блоки — под своими правами) | вход |
| `/sessions` | Мои сессии | вход |
| `/personas`, `/personas/new`, `/personas/$personaId` | Сотрудники: список, карточка | `personas.view` |
| `/personas/bulk` | Массовые операции | `personas.bulk` |
| `/personas/deleted` | Корзина | `personas.view` |
| `/journal`, `/journal/filter` | Единый журнал и фильтр (мобильный) | `journal.view` |
| `/access-events` | Старый адрес журнала проходов → редирект в `/journal` | — |
| `/photo-control` | Фотоконтроль | `photoControl.view` |
| `/remote` | Двери и перезагрузка терминалов; «все двери» — пожар, блокировка, отбой (от 2 устройств) | `devices.control` |
| `/devices`, `/devices/$deviceId` | Устройства, карточка (связь, принятие, синхронизация, параметры, сеть) | `devices.view` |
| `/territories?zone=` | Территории: зоны и двери с направлениями, окно размещения (см. ниже) | `territories.view` |
| `/positions`, `/departments`, `/schedules`, `/schedules/new`, `/schedules/$scheduleId`, `/access-groups` | Справочники | `*.view` |
| `/users` | Операторы | `users.view` |
| `/system` | Система: состояние сервера, лицензия (замена ключа в grace/ограниченном режиме), время и пояс; вкладка «Мониторинг» (`?tab=monitoring`) — процессор, память, диск, сеть в реальном времени (ADR-0028) | `system.view` |

## Правила

- Серверные данные — только `useQuery`/`useMutation`; никаких `useEffect` + `fetch`.
- SSE → только `invalidateQueries`, никогда `setQueryData`. Исключение по смыслу — ленты журнала: хвост грузится
  отдельным запросом (`after`), слияние по первичному ключу (`lib/journal-feed.ts`).
- Русских строк в компонентах нет: всё в `UI_MESSAGES` (`shared/src/messages/ui.ts`); ошибки — готовый `message` с
  сервера, фолбэк `formatErrorMessage('common.internal')`.
- Новый экран: `PageHeader`, `PermissionGate` + `NoAccess`, состояния загрузки/ошибки/пусто, ключ в `queryKeys`,
  строки в `SSE_INVALIDATION_MAP` и `nav-items.ts` ([чек-лист](../PATTERNS.md#экран-справочника)). Экран — в
  `pages/<имя>.tsx`, маршрут — в `routes/<имя>.tsx` с `lazyRouteComponent`.
- Свой `onError` у `useMutation` отключает общую нотификацию `mutationCache`: без ошибок полей показывай сам —
  `if (!applyServerFieldErrors(form, error)) notify.error(error)`.
- Узкий экран (≤ 48em, телефон охранника): таблицы журнала — карточками, список сотрудников — две колонки, второстепенные
  кнопки шапки — в меню «⋯».
- Действия в строке — `GatedButton` (кнопка дизейблится с подсказкой), а не скрытие.
- Акцент — палитра `brand`; хексы, `.m_*`/`.mantine-*` селекторы и `color="blue"` запрещены.
- Тестов UI в проекте нет намеренно: проверка — `bun run ui:check` и скриншоты ([DEV_GUIDE](../DEV_GUIDE.md#визуальная-проверка-ui)).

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
- Фильтр «Зоны» — `TerritoryFilter` / `useTerritoryOptions` (`JournalFilterFields.tsx`): нескрытые зоны из
  `territoriesApi.list()` под `queryKeys.territories.all`, поле есть только при `territories.view`. URL — `?territories=1,3`
  (номера; одно число роутер отдаёт числом — приводится к строке), запрос — `territories` в `GET /events`. Чип над
  лентой «Зоны: Офис»; зона без имени (нет права или скрыта) — «#<номер>». При фильтре сервер не отдаёт записи аудита.
- Фотоконтроль: под ФИО — строка направления `rx-pc-movement` (20 px), пустая и в ожидании; высота `rx-pc-info` и
  `INFO_PX` в `desk-geometry.ts` — 98 px, окно не меняет высоту при показе прохода.
