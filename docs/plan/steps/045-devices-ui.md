# Шаг 45. Экран устройств — эталон UX

**Фаза:** F · **Зависит от:** [44] · **Тип:** UI

## Цель

Сделать первый экран справочника так, чтобы по нему можно было собрать остальные четыре (должности, подразделения, расписания, группы доступа) без новых решений. Заодно появляется меню разделов, обещанное на шаге 32: в шапке ссылок становится слишком много.

## Контекст

API — шаг 44: `GET/POST /devices`, `GET/PUT/DELETE /devices/:id`, тип `DeviceItem`, схема `saveDeviceSchema`, ошибки `device.nameTaken` (приходит с `fieldErrors.name`) и `device.inUse`.

Что уже есть на клиенте:

- [`users.tsx`](../../../packages/client/src/routes/users.tsx) — список, модалка формы, подтверждение удаления;
- [`UserForm.tsx`](../../../packages/client/src/components/users/UserForm.tsx) — `useForm` из `@mantine/form`, валидация Zod-схемой из `shared`, подстановка `ApiError.fieldErrors` в поля;
- [`query-keys.ts`](../../../packages/client/src/lib/query-keys.ts) и [`invalidation-map.ts`](../../../packages/client/src/lib/sse/invalidation-map.ts) — ключи запросов и карта SSE-инвалидации;
- [`root.tsx`](../../../packages/client/src/routes/root.tsx) — `AppShell` с шапкой; ссылки «Пользователи» и «Журнал» стоят прямо в `Header`;
- [`PermissionGate`](../../../packages/client/src/components/PermissionGate.tsx), [`usePermission`](../../../packages/client/src/hooks/usePermission.ts), [`notify`](../../../packages/client/src/lib/notify.tsx);
- `mutationCache` в [`query-client.ts`](../../../packages/client/src/lib/query-client.ts) сам показывает ошибки мутаций.

Установлены `@mantine/core`, `@mantine/form`, `@mantine/hooks`, `@mantine/notifications`. **Нет** `@mantine/dates`, `@mantine/dropzone` и библиотек иконок — не добавляй их (запрет №2).

Таблицы в проекте — Mantine `Table`. TanStack Table не используется: сортировка и постраничный вывод везде серверные, а клиентская модель строк этой библиотеки здесь не нужна ([README](../README.md#принятые-решения)). Шаг 44 удалил пакет из зависимостей — не возвращай его.

Сквозной сценарий приёмки №4 требует: «недоступные разделы скрыты, кнопки дизейблены, API отвечает 403». Экран пользователей (шаг 32) кнопки скрывает. Эталон с этого шага делает так, как требует приёмка; `users.tsx` не переделывай.

## Что сделать

### 1. Меню разделов

`components/layout/nav-items.ts` — **единственный** список разделов:

```ts
export interface NavItem { to: LinkProps['to']; label: string; permission: Permission }
export interface NavSection { title?: string; items: NavItem[] }

export const NAV_SECTIONS: NavSection[] = [
  {
    title: UI_MESSAGES.nav.directories,
    items: [{ to: '/devices', label: UI_MESSAGES.nav.devices, permission: 'devices.view' }],
  },
  {
    title: UI_MESSAGES.nav.administration,
    items: [
      { to: '/journal', label: UI_MESSAGES.nav.journal, permission: 'journal.view' },
      { to: '/users', label: UI_MESSAGES.nav.users, permission: 'users.view' },
    ],
  },
];
```

Следующие шаги только **добавляют строки** в этот массив и не создают своих меню.

`components/layout/AppNavbar.tsx`: `AppShell.Navbar` с Mantine `NavLink` (`component={Link}`). Активный пункт определяй через `useMatchRoute()` с `fuzzy: true`, чтобы `/schedules/123` подсвечивал «Расписания». Пункт, на который у оператора нет права, не рендерится. Раздел без видимых пунктов не рендерит и заголовок.

В `root.tsx`:

- `AppShell` получает `navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !opened } }}`;
- в шапке — `Burger`, видимый только на узком экране (`hiddenFrom="sm"`); его состояние — `useDisclosure` из `@mantine/hooks`;
- ссылки «Пользователи» и «Журнал» **убери из шапки** — теперь они в меню. Индикатор SSE и меню пользователя остаются в шапке.

### 2. Общие компоненты экранов справочников

В `components/common/`:

- `PageHeader.tsx` — `{ title, actions? }`: `Title order={2}` слева, кнопки справа;
- `NoAccess.tsx` — `Alert` «Недостаточно прав для просмотра раздела». Используется как `fallback` гейта всей страницы: пустой экран без объяснений хуже;
- `GatedButton.tsx` — кнопка, которая при нехватке права **остаётся на месте, но становится неактивной и показывает `Tooltip` «Недостаточно прав»**. `Tooltip` на неактивной кнопке не срабатывает: оберни кнопку в `<span>` или используй `data-disabled` (см. документацию Mantine, раздел «Tooltip → disabled button»);
- `ConfirmModal.tsx` — `{ opened, title, message, confirmLabel, loading, onConfirm, onClose }`, кнопка подтверждения красная.

`lib/forms.ts`:

- `zodFormValidator(schema)` — функция для `validate` в `useForm`: прогоняет значения через схему и возвращает `{ 'путь.через.точку': сообщение }`. Логику возьми из `UserForm`, не пиши заново;
- `applyServerFieldErrors(form, error): boolean` — если `error` — `ApiError` с `fieldErrors`, кладёт их в форму и возвращает `true`.

`lib/format.ts` — `formatDateTime(iso)` и `formatDate(iso)` (`ru-RU`). В журнале такая функция объявлена локально — журнал не трогай.

### 3. API и ключи

- `api/devices.ts` — `list`, `get`, `create`, `update` (`PUT`), `remove`, по образцу [`api/users.ts`](../../../packages/client/src/api/users.ts);
- в `queryKeys` — `devices: { all: ['devices'] as const }`.

### 4. Экран `/devices`

`routes/devices.tsx`, маршрут регистрируется в [`router.ts`](../../../packages/client/src/router.ts). Вся страница — внутри `<PermissionGate permission="devices.view" fallback={<NoAccess />}>`.

- `PageHeader` с кнопкой «Добавить устройство» (`GatedButton`, право `devices.manage`).
- **Все четыре состояния обязательны:**
  - загрузка — `Loader` по центру;
  - ошибка — `Alert` с `error.message` и кнопкой «Повторить» (`refetch`);
  - пусто — «Устройств пока нет» и та же кнопка добавления;
  - данные.
- Таблица (`Table striped highlightOnHover`), колонки:
  - «Название»;
  - «В группах доступа» (`accessGroupCount`);
  - «Изменено» (`formatDateTime`);
  - действия «Изменить» и «Удалить» (`GatedButton`, право `devices.manage`).
- Форма — `components/devices/DeviceForm.tsx` в `Modal`, одна для создания и изменения:
  - `data-autofocus` на поле;
  - валидация — `zodFormValidator(saveDeviceSchema)`;
  - в `onError` мутации — `applyServerFieldErrors`, остальные ошибки уйдут в нотификацию сами;
  - кнопка «Сохранить» с `loading`.
- Удаление — `ConfirmModal` с текстом «Устройство «…» будет удалено». Отказ `device.inUse` придёт нотификацией с готовым текстом сервера.
- После успешной мутации: `invalidateQueries({ queryKey: queryKeys.devices.all })`, `notify.success(...)`, закрытие модалки.

### 5. SSE

В `SSE_INVALIDATION_MAP`: `device.created`, `device.updated`, `device.deleted` → `[queryKeys.devices.all]`.

### 6. Тексты

- `UI_MESSAGES.nav` — заголовки разделов меню и подписи пунктов;
- `UI_MESSAGES.devices` — заголовок, колонки, кнопки, пустое состояние, `confirmDeleteMessage(name)` (функцией);
- `UI_MESSAGES.common` — то, что повторяется на экранах: `save`, `cancel`, `edit`, `delete`, `retry`, `noPermission`, `noAccess`.

Ключи `users.save` и `users.cancel` не трогай.

### 7. `_PATTERNS.md`

Раздел «Экран справочника»: ссылка на `routes/devices.tsx` как эталон и короткий чек-лист:

- гейт страницы с `NoAccess`;
- `PageHeader`;
- четыре состояния;
- `GatedButton`;
- форма с `zodFormValidator` и `applyServerFieldErrors`;
- `ConfirmModal`;
- ключ в `queryKeys`;
- строки в `SSE_INVALIDATION_MAP` и `NAV_SECTIONS`;
- тексты в `UI_MESSAGES`.

## Ограничения

- `users.tsx`, `UserForm.tsx`, `journal.tsx` не переделывать — только перенести ссылки из шапки в меню.
- Не добавлять пункты меню для разделов, которых ещё нет.
- Серверных изменений нет. Если API шага 44 чего-то не даёт — это дефект шага 44, о нём нужно сообщить.
- Клиентских UI-тестов не пишем (`_PATTERNS.md`), проверка визуальная.
- Никаких новых зависимостей, в том числе иконок. Где нужен значок — текст или символ.

## Паттерны

- Серверные данные — только через TanStack Query; после мутации — `invalidateQueries`.
- Тексты — в `shared/src/messages/ui.ts`, подстановки — функциями.
- Права на клиенте — UX, решает сервер.

## После

- `bun run test`, `bun run typecheck` (зелёные)
- Кириллица вне словаря: `grep -rn "[А-Яа-яЁё]" packages/client/src --include=*.tsx --include=*.ts | grep -vE "^[^:]+:[0-9]+:\s*(//|\*|/\*)"` — пусто
- Визуально (`bun run dev`, затем `bun run ui:check -- --route /devices`; скриншоты смотреть через `Read`):
  - суперадмин: создать устройство, переименовать его в уже существующее имя (ошибка под полем), удалить;
  - оператор только с `devices.view`: раздел виден, кнопки на месте, но неактивны и показывают подсказку;
  - оператор без `devices.view`: пункта в меню нет, прямой переход на `/devices` показывает `NoAccess`;
  - узкое окно (`--headed`, сузить до ~600 px): меню прячется под бургер;
  - два окна: устройство, созданное в одном, появляется в другом без перезагрузки.
- Вывод `ui:check` — `No console errors or failed API calls.`
- Отметить `[x]` на шаге 45 в [PROGRESS.md](../PROGRESS.md)
- Коммит на русском с атрибуцией

## Примечание

Всё, что здесь решено один раз (где стоят кнопки, как выглядит пустой список, куда падают ошибки), дальше копируется. Спорное решение, принятое на этом экране, размножится на пять экранов. Поэтому неочевидные места стоит пояснить комментарием в коде, а не держать в голове.
