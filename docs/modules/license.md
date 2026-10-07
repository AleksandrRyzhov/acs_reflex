# Модуль license — лицензия и активация

`packages/server/src/modules/license/` · ADR: — · Эксплуатация: [licensing.md](../licensing.md),
[production.md](../production.md)

## Что делает

- Читает HWID (`/proc/device-tree/serial-number`, `/sys/class/net/eth0/address`, `/sys/block/mmcblk0/device/cid`;
  в разработке — JSON из `DEV_HWID_FILE`).
- Проверяет ключ: base64 `{v: 1, id, hwid, issued}` + подпись Ed25519 (`LICENSE_PUBLIC_KEY`, `node:crypto`). Организации в ключе нет: её задают отдельно (`PUT /organization`), хотя комментарий к `License.organization` в схеме говорит «из ключа».
- Сравнивает HWID нечётко: 3/3 — работа; 2/3 — работа, баннер, grace 14 дней (`licenses.degraded_since`);
  ≤ 1/3 — блокировка.
- `ActivationGuard` (**единственный глобальный guard**, `APP_GUARD`): пока система не готова, закрыто всё, кроме
  маршрутов с `@AllowWithoutLicense()`.
- Активация одной транзакцией: строка `licenses` (всегда одна, `id = 1`) + суперадмин + сид справочников
  (расписание 24/7, группа доступа, должности, подразделения — `activation.seed.ts`).

## Файлы

| Файл | Роль |
|---|---|
| `hwid.reader.ts`, `hwid.service.ts` | Чтение и сравнение компонентов HWID |
| `license.format.ts` | Разбор и проверка подписи ключа |
| `license.service.ts` | Состояние лицензии, `activate(key, tx)` — вызывается внутри чужой транзакции |
| `activation.service.ts`, `activation.seed.ts` | Активация / фабричная настройка + сидирование |
| `activation.guard.ts`, `allow-without-license.decorator.ts` | Глобальное закрытие API |
| `cli/` | `keygen`, `issue`, `install-license`, `vendor-server`, `dev-activate` ([DEV_GUIDE](../DEV_GUIDE.md#cli-инструменты)) |

## API

| Метод и путь | Доступ | Вход | Ответ |
|---|---|---|---|
| `GET /api/activation/status` | без лицензии | — | `ActivationStatus` (активировано ли, отпечаток, деградация, организация) |
| `POST /api/activation` | без лицензии | `activateSchema`: ключ + логин/пароль админа | 204 |
| `POST /api/activation/setup` | без лицензии | `setupSchema`: админ (ключ уже записан на производстве) | 204 |
| `PUT /api/activation/organization` | ⚠ **только лицензия, без сессии и CSRF** | `updateOrganizationSchema` | 204 |

⚠ `PUT /organization` — известная дыра: права так и не добавили, клиент маршрут не вызывает.

## Где используется

- Клиент: `useActivationStatus` → маршруты `/activation`, `/setup`; баннер деградации HWID в `root.tsx`.
- `DeviceSupervisor` стартует только при активированной лицензии.
- `HealthController` — `@AllowWithoutLicense`.

## Ограничения

- Защита рассчитана на «перенёс SD-карту в другую Pi», а не на правку кода.
- Сервер не может работать в Docker: контейнер не видит `/proc`/`/sys` хоста.
- Пути HWID на реальном Orange Pi не проверены (шаг 12).
