# Шаг 163. Правила событий: каталог триггеров и справочник правил

**Этап:** 5, фаза S · **Зависит от:** [160] · **Тип:** серверный + shared

## Цель

Правило рассылки — «что случилось» (триггеры) + «о ком и где» + «когда активно» + «кому». Шаг заводит закрытый
каталог триггеров, таблицы правил и API. Срабатывание — шаг 164.

Прочитай: [ADR-0032](../../adr/0032-telegram-notifications.md), п. 4, 5; модель — [этап 5](../stage5-notifications.md#модель-данных).

## 1. Каталог — `shared/src/notifications/triggers.ts`

```ts
export const NOTIFICATION_TRIGGERS = {
  arrival:       { scope: 'person', requiredPermission: 'journal.view', photo: true },  // вошёл на объект снаружи
  departure:     { scope: 'person', requiredPermission: 'journal.view', photo: true },  // вышел наружу
  passage:       { scope: 'person', requiredPermission: 'journal.view', photo: true },  // любой состоявшийся проход
  denied:        { scope: 'person', requiredPermission: 'journal.view', photo: true },  // отказ сотруднику
  unknownPerson: { scope: 'place',  requiredPermission: 'journal.view', photo: true },  // отказ без сотрудника: чужая карта, неизвестное лицо
  doorAlarm:     { scope: 'place',  requiredPermission: 'journal.view', photo: false }, // взлом, дверь долго открыта
  deviceTamper:  { scope: 'place',  requiredPermission: 'journal.view', photo: false }, // вскрытие терминала и прочие тревоги, кроме двери
  deviceOffline: { scope: 'place',  requiredPermission: 'devices.view', photo: false }, // не на связи дольше N минут и снова на связи
  emergency:     { scope: 'none',   requiredPermission: 'journal.view', photo: false }, // «все двери» — пожар, блокировка, отбой
  loginFailures: { scope: 'none',   requiredPermission: 'users.view',   photo: false }, // вход в систему заблокирован после неудач
  serverHealth:  { scope: 'none',   requiredPermission: 'system.view',  photo: false }, // проблемы сервера: диск, часы, лицензия, Telegram
} as const;
```

- `scope`: `person` — о сотруднике и месте (фильтры по сотрудникам, подразделениям, дверям, зонам); `place` — только
  о месте (двери, зоны); `none` — без фильтров.
- Названия, описания («Сообщение, когда сотрудник входит на объект снаружи — первым проходом через внешнюю дверь») и
  группы для экрана («Люди», «Безопасность», «Система») — в словаре `shared/src/messages/notifications.ts`.
- Срабатывание: люди и безопасность — шаг 164; `deviceOffline`, `emergency`, `loginFailures`, `serverHealth` — шаг 168.

## 2. Таблицы

По модели этапа. В `migration.sql`: CHECK `trigger IN (…все ключи каталога…)` (новый триггер — новая миграция:
каталог закрыт), `offline_minutes BETWEEN 1 AND 1440`. `active_schedule_id` → `schedules` (`Restrict`).

## 3. Схема — `shared/src/schemas/notification-rule.ts`

`saveNotificationRuleSchema`: `name` (1–100), `enabled`, `triggers` (1+ из каталога), `personaIds`, `departmentIds`
(всегда с вложенными), `deviceIds`, `territoryIds` (каждый ≤ 100), `activeScheduleId: string | null`,
`attachPhoto`, `offlineMinutes` (по умолчанию 5), `recipientIds` (1+). `superRefine`:

- у всех выбранных триггеров **один** `scope` (иначе непонятно, к чему фильтр сотрудников): `fieldErrors.triggers`;
- `scope: 'place'` — сотрудники и подразделения пусты; `none` — все фильтры пусты;
- `attachPhoto` — только если у всех триггеров `photo: true`;
- `offlineMinutes` имеет смысл только с `deviceOffline` (иначе сбрасывается в 5 — без ошибки).

## 4. API — `modules/notifications/rules/`

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /notification-rules` | `notifications.view` | — | `NotificationRuleItem[]` (с именами области, получателей, расписания) |
| `GET /notification-rules/:id` | `notifications.view` | — | `NotificationRuleItem` |
| `POST /notification-rules` | `notifications.manage` | `saveNotificationRuleSchema` | `NotificationRuleItem` |
| `PUT /notification-rules/:id` | `notifications.manage` | `saveNotificationRuleSchema` | `NotificationRuleItem` (связи заменяются целиком в транзакции) |
| `PUT /notification-rules/:id/enabled` | `notifications.manage` | `{ enabled }` | `NotificationRuleItem` |
| `DELETE /notification-rules/:id` | `notifications.manage` | — | 204 |

- **Подмножество прав:** у редактора должно быть `requiredPermission` каждого триггера правила — и при создании, и
  при изменении **существующего** правила (нельзя переписать чужое правило с недоступными тебе событиями) →
  `notificationRule.triggerForbidden` (403, в `params` — триггер). Эффективные права — тем же способом, что проверка
  подмножества при выдаче прав операторам (найди в `users`).
- Получатели — существующие, любого статуса (неактивный просто не получит).
- Имя занято — `notificationRule.nameTaken`.
- Расписание, используемое правилом, нельзя удалить: дополни отказ удаления расписания (`schedules.service.ts`) —
  список правил рядом со списком групп доступа (предварительная проверка + `P2003`).
- Аудит `notificationRule.created/updated/deleted/toggled`. SSE → ключ списка; счётчики «используется» у получателей
  (шаг 160) теперь считают правила.
- После коммита — доменное событие не нужно: шаг 164 перечитает правила по `audit.committed` (тип
  `notificationRule.*`).

## Тесты

- `notification-rule.schema.spec.ts`: каждое правило `superRefine`.
- `notification-rules.e2e.spec.ts`: «права»; «создание и чтение со связями»; «PUT заменяет связи целиком»;
  «триггер вне прав редактора — 403 и при создании, и при изменении чужого правила»; «смешанные scope — 400»;
  «кадр с doorAlarm — 400»; «удаление получателя убирает его из правил»; «удаление расписания из правила — отказ со
  списком правил»; «аудит».

## Ограничения

- Ничего не отправляется — шаг 164.

## После

- `docs/modules/notifications.md` — каталог триггеров (таблица: смысл, scope, право, кадр), правила, подмножество
  прав; `docs/DATA_MODEL.md`; `docs/modules/directories.md` — отказ удаления расписания.
- `[x]` в PROGRESS, заметка, коммит.
