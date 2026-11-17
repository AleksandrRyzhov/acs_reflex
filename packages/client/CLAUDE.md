# Клиент — правила

Дополняет корневой [CLAUDE.md](../../CLAUDE.md). Устройство клиента — [docs/modules/client.md](../../docs/modules/client.md),
дизайн — [docs/ui/DESIGN.md](../../docs/ui/DESIGN.md) (**прочитать перед шагом [UI]**).

## Данные

- Серверные данные — только через TanStack Query. Никаких `useEffect` + `fetch`.
- SSE обновляет данные **только через `invalidateQueries`** (`SSE_INVALIDATION_MAP`), не `setQueryData`. Исключение —
  поток мониторинга сервера: в нём сами данные, без GET-запроса ([ADR-0028](../../docs/adr/0028-system-metrics-stream.md)).
- Права — `<PermissionGate>` / `usePermission`. Клиентская проверка — UX, а не безопасность.
- Элементы скрываемой функции (домофония, ADR-0052) — через `useFeature` / `<FeatureGate>`, не через `features` напрямую.

## Тексты

Любая русская строка, которую увидит пользователь, — в словаре [`shared/src/messages/ui/`](../shared/src/messages/ui/index.ts),
в секции своего экрана, в файле этого экрана `shared/src/messages/ui/<экран>.ts`; в компоненте только ссылка:
`<Button>{UI_MESSAGES.common.save}</Button>`. Открывать только файл своего экрана:

| Файл | Секции |
|---|---|
| `common.ts` | общее, шапка, меню, связь, уведомления, дни недели, часы сервера |
| `home.ts` · `system.ts` · `devices.ts` · `work-time.ts` · `notifications.ts` · `intercom.ts` | одноимённый экран |
| `auth.ts` | вход, сессии, активация, настройка, лицензия, операторы |
| `journal.ts` | журнал, тревога двери, фотоконтроль, присутствие |
| `reports.ts` | отчёты, проверка подлинности |
| `directories.ts` | должности, зоны, подразделения, расписания, группы доступа |
| `personas.ts` | сотрудники: список, форма, идентификаторы, фото, карточка, история, фильтры, массовые операции, корзина |

Новая секция — константа `<секция>Messages` в файле экрана и ключ в `UI_MESSAGES` (`ui/index.ts`).

1. Текст с подстановкой — функция в словаре (`welcomeMessage(name)`), туда же склонение (`pluralizeDays`).
   Общие экспортируемые функции — `ui/format.ts`; закрытый помощник нескольких файлов — `ui/internal.ts`.
2. Ошибки в словарь не дублируются: приходят с сервера готовыми в `message`. Фолбэк без ответа —
   `formatErrorMessage('common.internal')`.

## Дизайн «Рефлекс 2026» — тема «Сумерки» ([ADR-0040](../../docs/adr/0040-dusk-theme.md))

- **Mantine-first**: вид задаёт тема ([`lib/theme.ts`](src/lib/theme.ts)) — палитра `brand`/`gray`/`dark`,
  `defaultProps`, `classNames`; доводка — классами `rx-*` в [`styles/theme.css`](src/styles/theme.css). Никаких
  селекторов на `.m_*`/`.mantine-*`, хексов в компонентах и `color="blue"` (акцент — `brand`). Свои стили — только
  когда Mantine не покрывает.
- **Кирпичи**: экран начинается с `PageHeader`; пусто — `EmptyBlock`; «назад» — `BackButton`; до входа —
  `AuthLayout`; иконки — только из `components/icons.tsx`; новый раздел — строка в `components/layout/nav-items.ts`.
- **Таблица — карточка**: широкая — в `Table.ScrollContainer type="native"`; действия в строке — `compact-sm` +
  `subtle`, справа; сортировка — `rx-sort`.
- **Кнопки**: одна `filled` на экран, остальные `default`/`subtle`; опасные — `red`.

## Визуальная проверка UI

Для шагов **[UI]**: `bun run dev` в отдельном терминале, затем `bun run ui:check [-- --route /x]`. Скриншоты в
`.ui-check/` — **открыть через `Read`**: светлая и тёмная тема, ширина ~390 px. Вывод
`No console errors or failed API calls.` — часть проверки. Это не e2e-тесты: `*.spec.ts` на Playwright не писать;
сложный сценарий — разовый скрипт во временном каталоге по образцу `scripts/ui-check.ts`, не коммитить. На
залогиненной странице никакого `waitUntil: 'networkidle'` — SSE держит сеть открытой. Подробности и лимит входов —
[DEV_GUIDE](../../docs/DEV_GUIDE.md#визуальная-проверка-ui).
