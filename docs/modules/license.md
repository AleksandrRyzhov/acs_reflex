# Модуль license — лицензия и активация

`packages/server/src/modules/license/` · ADR: — · Эксплуатация: [licensing.md](../licensing.md),
[production.md](../production.md)

## Что делает

- Читает HWID (`/proc/device-tree/serial-number`, `/sys/class/net/eth0/address`, `/sys/block/mmcblk0/device/cid`;
  в разработке — JSON из `DEV_HWID_FILE`).
- Проверяет ключ: base64 `{v: 1, id, hwid, issued}` + подпись Ed25519 (`LICENSE_PUBLIC_KEY`, `node:crypto`).
- Сравнивает HWID нечётко: 3/3 — работа; 2/3 — работа, баннер, grace 14 дней (`licenses.degraded_since`);
  ≤ 1/3 — блокировка.
- `ActivationGuard` — первая проверка глобального `AccessGuard`: пока система не готова, закрыто всё, кроме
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
| `GET /api/activation/status` | `@Public`, без лицензии | — | `ActivationStatus` (активировано ли, отпечаток, деградация) |
| `POST /api/activation` | `@Public`, без лицензии | `activateSchema`: ключ + логин/пароль админа | 204 |
| `POST /api/activation/setup` | `@Public`, без лицензии | `setupSchema`: админ (ключ уже записан на производстве) | 204 |

## Где используется

- Клиент: `useActivationStatus` → маршруты `/activation`, `/setup`; баннер деградации HWID в `root.tsx`.
- `DeviceSupervisor` стартует только при активированной лицензии.
- `HealthController` — `@AllowWithoutLicense`.

## Ограничения

- Защита рассчитана на «перенёс SD-карту в другую Pi», а не на правку кода.
- Сервер не может работать в Docker: контейнер не видит `/proc`/`/sys` хоста.
- Пути HWID на реальном Orange Pi не проверены (шаг 12).
