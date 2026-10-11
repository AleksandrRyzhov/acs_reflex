# Модуль license — лицензия и активация

`packages/server/src/modules/license/` · ADR: [0027](../adr/0027-license-restricted-mode-and-setup-code.md) · Эксплуатация: [licensing.md](../licensing.md),
[production.md](../production.md)

## Что делает

- Читает HWID (`/proc/device-tree/serial-number`, `/sys/class/net/eth0/address`, `/sys/block/mmcblk0/device/cid`;
  в разработке — JSON из `DEV_HWID_FILE`).
- Проверяет ключ: base64 `{v: 1, id, hwid, issued}` + подпись Ed25519 (`LICENSE_PUBLIC_KEY`, `node:crypto`).
- Сравнивает HWID нечётко: 3/3 — работа; 2/3 — работа, баннер, grace 14 дней (`licenses.degraded_since`);
  ≤ 1/3 или истёкший grace — **ограниченный режим** (ADR-0027), а не блокировка. Состояние считается на каждый
  запрос из снимка в памяти: grace заканчивается в свой день, без перезапуска.
- `ActivationGuard` — первая проверка глобального `AccessGuard`: пока лицензии нет или администратор не создан,
  закрыто всё, кроме маршрутов с `@AllowWithoutLicense()`. В ограниченном режиме открыто чтение и изменения с
  `@AllowInRestrictedMode()` — вход, свой пароль, двери, отзыв доступа (закрытый список — в матричном тесте);
  остальное — `license.restricted`. Запросов к БД guard не делает.
- Активация одной транзакцией: строка `licenses` (всегда одна, `id = 1`) + суперадмин + сид справочников
  (расписание 24/7, группа доступа, должности, подразделения — `activation.seed.ts`) + запись `system.activated`.
- Замена ключа (`POST /activation/replace`): ключ вендора на это оборудование, данные остаются, `system.licenseReplaced`.
- Фабричная настройка требует код с наклейки (`licenses.setup_code_hash`, `setup-code.ts`); после настройки код
  гасится.

## Файлы

| Файл | Роль |
|---|---|
| `hwid.reader.ts`, `hwid.service.ts` | Чтение и сравнение компонентов HWID |
| `license.format.ts` | Разбор и проверка подписи ключа |
| `license.service.ts` | Состояние лицензии, `activate(key, tx)` — вызывается внутри чужой транзакции |
| `activation.service.ts`, `activation.seed.ts` | Активация / фабричная настройка + сидирование |
| `activation.guard.ts`, `allow-without-license.decorator.ts`, `allow-in-restricted-mode.decorator.ts` | Глобальное закрытие API, ограниченный режим |
| `setup-code.ts` | Код первичной настройки: выпуск, хэш, сверка за постоянное время |
| `cli/` | `keygen`, `issue`, `install-license` (и код настройки), `setup-code`, `vendor-server` (выпуск по токену участка, `Authorization: Bearer`), `license-id` (номер лицензии из `crypto`), `dev-activate` ([DEV_GUIDE](../DEV_GUIDE.md#cli-инструменты)) |

## API

| Метод и путь | Доступ | Вход | Ответ |
|---|---|---|---|
| `GET /api/activation/status` | `@Public`, без лицензии | — | `ActivationStatus` (этап `activation`/`relicense`/`setup`/`ready`, `restricted`, деградация, отпечаток — когда нужен ключ) |
| `POST /api/activation` | `@Public`, без лицензии | `activateSchema`: ключ + логин/пароль админа | 204 |
| `POST /api/activation/setup` | `@Public`, без лицензии | `setupSchema`: код настройки + админ (ключ уже записан на производстве) | 204 |
| `POST /api/activation/replace` | `@Public`, без лицензии | `replaceLicenseSchema`: новый ключ | 204 |

## Где используется

- Клиент: `useActivationStatus` → маршруты `/activation`, `/setup`; баннер деградации HWID в `root.tsx`.
- `DeviceSupervisor` стартует только при активированной лицензии.
- `HealthController` — `@AllowWithoutLicense`.

## Ограничения

- Защита рассчитана на «перенёс SD-карту в другую Pi», а не на правку кода.
- Сервер не может работать в Docker: контейнер не видит `/proc`/`/sys` хоста.
- Пути HWID на реальном Orange Pi не проверены (шаг 12).
