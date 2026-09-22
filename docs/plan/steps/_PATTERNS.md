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
  // ФИО — только в именительном падеже: склонения в проекте нет,
  // и «присвоена сотруднику {fio}» дало бы «сотруднику Иванов Иван».
  template: 'Карта {cardNo} уже выдана — владелец: {fio}',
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

## Транзакции и аудит

Аудит пишется `AuditWriter` внутри той же транзакции, что и бизнес-операция
(шаг 35). Отсюда следует правило о том, кто транзакцию открывает.

**Транзакцию открывает сервис, а не репозиторий.** Границу транзакции задаёт
бизнес-операция («создать оператора с правами и записать событие»), а её знает
только сервис. Репозиторий, открывающий `$transaction` внутри себя, делает свою
транзакцию недоступной снаружи: `AuditWriter` получить тот же `tx` уже не может,
и событие уезжает в отдельную транзакцию — то самое состояние «операция прошла,
события нет», ради исключения которого шаг 35 и сделан.

Методы репозитория принимают `PrismaLike` первым параметром и никогда не берут
клиент из `this.prisma`:

```ts
// repository — без $transaction внутри
async createWithPermissions(
  db: PrismaLike,
  data: { login: string; passwordHash: string; displayName: string; isActive: boolean },
  permissions: readonly Permission[],
  createdById: string | null,
): Promise<User> {
  const user = await db.user.create({ data: { ...data, createdById } });
  if (permissions.length > 0) {
    await db.userPermission.createMany({
      data: permissions.map((permission) => ({ userId: user.id, permission })),
    });
  }
  return user;
}

// service — владеет транзакцией и границей аудита
const user = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
  const created = await this.repository.createWithPermissions(tx, data, dto.permissions, actor.id);
  await this.audit.write(tx, {
    type: 'user.created',
    actor: toAuditActor(actor),
    target: { user: { id: created.id, login: created.login } },
    params: { login: created.login },
  });
  return { result: created };
});
```

**Транзакция с `audit.write` внутри открывается через `withDomainEvents`,
а не через `prisma.$transaction` напрямую** — даже когда доменных событий нет
(как в примере выше: возвращается только `result`). `withDomainEvents` — это
единственная в проекте точка «после коммита»: там эмитятся доменные события
и будится диспетчер SSE (`poke()`, шаг 39). Прямой `$transaction` с
`audit.write` внутри событие запишет, но клиенты узнают о нём только со
следующим тиком polling'а — до полусекунды спустя. См. [ADR-0006](../../adr/0006-poke-in-with-domain-events.md).

`PrismaLike` (`PrismaService | TransactionClient`) — из
[`database/transaction.types.ts`](../../../packages/server/src/database/transaction.types.ts).
Параметр обязателен и для однозапросных методов (`findById`, `deleteById`): звать
их и внутри транзакции, и снаружи приходится одинаково часто, а необязательный
`db?` даёт молчаливый промах — забыли передать `tx`, чтение ушло мимо
транзакции и не увидело её изменений. Чтение вне транзакции вызывается явно:
`this.repository.findById(this.prisma, id)`.

Так уже устроен [`LicenseService.activate(key, tx)`](../../../packages/server/src/modules/license/license.service.ts),
вызываемый из транзакции [`ActivationService`](../../../packages/server/src/modules/license/activation.service.ts).

Три следствия, о которые легко споткнуться:

1. **Внутри транзакции — только БД.** Хэширование пароля (`Bun.password` — сотни
   миллисекунд), вычисление HWID, HTTP-вызовы считаются до `$transaction`:
   соединений в пуле немного, а на Pi они дороги.
2. **Инвалидация кэшей и доменные события — после коммита**, за пределами
   колбэка `$transaction`. Сброшенный кэш при откате транзакции — рассинхрон;
   доменное событие при откате — сообщение о том, чего не случилось.
3. **Перехват `P2002` — вокруг всей транзакции**, а не вокруг вызова
   репозитория: нарушение уникального индекса может всплыть на коммите.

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
| ФИО в шаблоне ошибки или события | только именительный падеж: `{fio}: выдана карта`, `владелец: {fio}` — ФИО не склоняется |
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

### Тест с базой — своя схема, а не `public`

`bun run test` запускает файлы в 4 потока. Файл, который чистит за собой
(`user.deleteMany()` в `afterEach`) в общей схеме, снёс бы данные соседнего —
а лицензия (`license.id = 1`) и суперадмин в проекте вообще существуют
в единственном экземпляре и делиться не могут.

Поэтому каждый файл с БД берёт себе отдельную схему Postgres
([`testing/e2e-database.ts`](../../../packages/server/src/testing/e2e-database.ts)).
Интеграционный тест, поднимающий `PrismaClient` сам:

```ts
let database: IsolatedPrisma;
let prisma: PrismaClient;

beforeAll(async () => {
  database = await createIsolatedPrisma('users-service');
  prisma = database.prisma;
});

afterAll(async () => {
  await database.close();   // отключает клиент и удаляет схему
});
```

e2e-тест, поднимающий Nest, вместо этого подменяет `databaseUrl`
в `AppConfigService` на `database.databaseUrl` — образец:
[`auth.controller.e2e.spec.ts`](../../../packages/server/src/modules/auth/auth.controller.e2e.spec.ts).

Схема живёт ровно один файл, поэтому активация внутри него всегда проходит
с чистого листа: ветвлений «а вдруг лицензию уже занял сосед» быть не должно.

## Что запрещено

| Запрет | Почему |
|---|---|
| Поля `Json` в схеме Prisma | Структуру JSON невозможно безопасно мигрировать |
| `throw new Error('текст')` в бизнес-логике | Нет кода, статуса и текста для пользователя |
| Русские строки в компонентах и сервисах | Тексты живут в `shared/src/messages/ui.ts` — см. «Тексты интерфейса» выше |
| Новые зависимости без согласования | Сначала искать во встроенном в Bun |
| `prisma.persona.findMany` вне репозитория | Обойдёт фильтр мягко удалённых записей |
| `$transaction` внутри метода репозитория | Аудит не сможет попасть в ту же транзакцию — см. «Транзакции и аудит» |
| `prisma.$transaction` с `audit.write` внутри | Мимо `withDomainEvents` — SSE не получит `poke()`, событие доедет на полсекунды позже (ADR-0006) |
| Эндпоинт без `@RequirePermissions` | Уронит матричный тест прав (шаг 79) |
| Проверка лимитов через `COUNT` в коде | Гонки; лимит обеспечивается `slot` + CHECK + unique |
| Запись логов в файл | Износ SD-карты; вывод собирает journald |
