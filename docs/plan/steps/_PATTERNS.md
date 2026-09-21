# Паттерны проекта

Устоявшиеся образцы. Новый код пишется по ним, а не изобретается заново.
Файлы, на которые ссылается этот документ, — рабочие: их можно открыть и скопировать структуру.

## Модуль сервера

Эталон: [`modules/health/`](../../../packages/server/src/modules/health/)

```
modules/<имя>/
  <имя>.controller.ts    HTTP-слой: маршруты, права, валидация
  <имя>.service.ts       бизнес-логика
  <имя>.repository.ts    работа с Prisma (при soft-delete — обязателен)
  <имя>.module.ts        сборка модуля
  <имя>.spec.ts          тесты
```

Модуль подключается в [`app.module.ts`](../../../packages/server/src/app.module.ts).

## Ошибки

**Никогда** не бросать `throw new Error('текст')` из бизнес-логики.

1. Добавить код в [`shared/src/errors/codes.ts`](../../../packages/shared/src/errors/codes.ts):

```ts
'persona.cardTaken': {
  status: ErrorStatus.conflict,
  template: 'Карта {cardNo} уже присвоена сотруднику {fio}',
},
```

2. Бросить с параметрами:

```ts
throw new AppException('persona.cardTaken', {
  cardNo: card.number,
  fio: owner.shortName,
  personaId: owner.id,   // ← идентификатор обязателен: по нему UI строит ссылку
});
```

Клиент получит готовый `message` для нотификации и `params` для перехода к конфликтующей записи. Преобразованием в HTTP-ответ занимается [`AllExceptionsFilter`](../../../packages/server/src/common/filters/all-exceptions.filter.ts) — руками ответ не собирать.

## Валидация

Схема Zod живёт в `shared` и используется обеими сторонами:

```ts
// shared/src/schemas/position.ts
export const createPositionSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(100),
});
export type CreatePositionDto = z.infer<typeof createPositionSchema>;

// server: контроллер
@Post()
create(@Body(new ZodValidationPipe(createPositionSchema)) dto: CreatePositionDto) {}
```

Ошибки автоматически попадают в `fieldErrors` с точечными путями (`cards.1.number`), клиент подсвечивает конкретные поля.

## Запросы с клиента

Только через TanStack Query, никаких `useEffect` + `fetch`:

```ts
const positions = useQuery({
  queryKey: ['positions'],
  queryFn: () => api.get<Position[]>('/positions'),
});

const create = useMutation({
  mutationFn: (dto: CreatePositionDto) => api.post<Position>('/positions', dto),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: ['positions'] });
    notify.success(UI_MESSAGES.positions.created);
  },
});
```

Ошибки мутаций показываются автоматически через `mutationCache` в [`query-client.ts`](../../../packages/client/src/lib/query-client.ts). Свой `onError` нужен только при особой обработке — например, для диалога подтверждения.

## Тексты интерфейса

Русских строк в компонентах быть не должно — все в [`shared/src/messages/ui.ts`](../../../packages/shared/src/messages/ui.ts), секцией на экран:

```ts
// shared/src/messages/ui.ts
export const UI_MESSAGES = {
  positions: {
    title: 'Должности',
    created: 'Должность создана',
  },
} as const;
```

```tsx
// в компоненте — только ссылка
<Title order={2}>{UI_MESSAGES.positions.title}</Title>
```

| Случай | Куда |
|---|---|
| Подпись, заголовок, кнопка, нотификация | `UI_MESSAGES.<экран>.<ключ>` |
| Текст с подстановкой | функция в `ui.ts` (`welcomeMessage(name)`), не шаблон в JSX |
| Склонение числительных | туда же (`pluralizeDays`) — это часть текста |
| Текст ошибки | нигде: приходит с сервера в `message`. Фолбэк — `formatErrorMessage(code)` |
| Сообщение для разработчика | английское, прямо в коде |

## Тесты

Файл `*.spec.ts` рядом с проверяемым кодом.

**Unit** — чистая логика без БД: нормализация номеров, проверка подмножества прав, пересечение интервалов.

**Integration** — инварианты БД на реальной базе. Prisma не мокать: проверяются как раз ограничения СУБД.

```ts
// PrismaPromise — не настоящий Promise, .rejects с ним не работает
await expect(async () => {
  await prisma.position.create({ data: { name: duplicate } });
}).toThrow();
```

**e2e** — контракт через HTTP, образец: [`all-exceptions.filter.spec.ts`](../../../packages/server/src/common/filters/all-exceptions.filter.spec.ts).

Каждое правило целостности из плана — отдельный именованный тест.

## Что запрещено

| Запрет | Почему |
|---|---|
| Поля `Json` в схеме Prisma | Структуру JSON невозможно безопасно мигрировать |
| `throw new Error('текст')` в бизнес-логике | Нет кода, статуса и текста для пользователя |
| Русские строки в компонентах и сервисах | Тексты живут в `shared/src/messages/ui.ts` — см. «Тексты интерфейса» выше |
| Новые зависимости без согласования | Сначала искать во встроенном в Bun |
| `prisma.persona.findMany` вне репозитория | Обойдёт фильтр мягко удалённых записей |
| Эндпоинт без `@RequirePermissions` | Уронит матричный тест прав (шаг 79) |
| Проверка лимитов через `COUNT` в коде | Гонки; лимит обеспечивается `slot` + CHECK + unique |
| Запись логов в файл | Износ SD-карты; вывод собирает journald |
