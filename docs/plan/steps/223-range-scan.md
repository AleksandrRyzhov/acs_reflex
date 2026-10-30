# Шаг 223. Поиск по диапазону адресов

**Этап:** 2 · **Зависит от:** [222] · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-31

## Цель

Терминал за маршрутизатором или в другом VLAN SADP не видит. Оператор задаёт диапазон `от–до`, сервер в фоне обходит
адреса и находит терминалы, **не отправляя ни одного пароля** ([ADR-0044](../../adr/0044-device-discovery-activation-adoption.md),
п. 4–5, 16).

Прочитай: ADR-0044 и «Итоги разведки 220» (В31 — **признак терминала и запросы бери оттуда**); шаг 222
(`DiscoveredDevice`, сверка); `settings/device-network.service.ts` и `device-network-changes.ts` (образец фоновой
работы с ходом в памяти); `common/memory-profile/memory-profile.ts`; `isapi/isapi-client.ts`.

## 1. Вход и проверки

`scanDeviceRangeSchema` (shared): `{ from: string, to: string }` — IPv4. Ошибки — `fieldErrors` на поле:

- не IPv4, `from > to` — `device.scanRangeInvalid`;
- больше `DEVICE_SCAN_MAX_ADDRESSES` (1024, в `shared`: форма подсказывает заранее) — `device.scanRangeTooLarge {max}`;
- хоть один адрес вне `DEVICE_ALLOWED_NETWORKS` — `device.scanRangeNotAllowed {host}` (первый такой). Проверять
  начало, конец и каждую границу разрешённых сетей между ними, а не 1024 вызова подряд.
- Обход уже идёт — `device.scanInProgress` (409): один обход на сервер.

## 2. Обход — `discovery/device-range-scan.ts`

- `DeviceRangeScans` (в памяти, одна запись): `{ id, from, to, total, checked, found: DiscoveredDevice[], startedAt,
  finishedAt, cancelled, error }`. Завершённый хранится 10 мин.
- Параллельность — `memoryProfile.deviceScanConcurrency` (новое поле профиля: 8 / 16 / 32; числа — только там).
- Адрес: TCP 443, нет — TCP 80, таймаут `connectMs` 1000; открыт → анонимное опознание по В31 (свой `IsapiClient`
  **без учётных данных**: заголовка `Authorization` нет вовсе; TLS без проверки сертификата). Признак терминала не
  подтвердился — адрес не попадает в `found`.
- Найденное — `DiscoveredDevice` с `source: 'scan'`. Что опознание не дало (модель, MAC) — `null`. Если в
  последнем SADP-поиске есть то же устройство по адресу — поля дополняются оттуда. Сверка с системой — как в шаге 222
  (по адресу `devices.host`, если серийного нет).
- Отмена — `AbortController`: незапущенные адреса снимаются, идущие прерываются.
- Ничего не пишется на диск, кроме записи журнала при старте.

## 3. API (`devices.manage`)

| Маршрут | Ответ |
|---|---|
| `POST /devices/discovery/scan` `{from, to}` | 202 + `DeviceRangeScanState` |
| `GET /devices/discovery/scan` | `DeviceRangeScanState \| null` (последний за 10 мин) |
| `DELETE /devices/discovery/scan` | 204 — отменить идущий |

- Журнал: `device.rangeScanned {from, to, count}` — «Поиск устройств в диапазоне {from}–{to}: {count} адресов»
  (каталог событий, `SYNC_RULES` — `none`), автор — оператор. Отмена и итог — не пишутся.
- Лог — диапазон, число адресов, найдено, время; без ответов устройств.

## 4. Фейк и тесты

- Фейковое устройство (`startFakeIsapiDevice`) отвечает на анонимный запрос как терминал (образец В31); второй
  HTTP-сервер на порту 0 — «роутер» (не ISAPI).
- В тестах обход идёт по `127.0.0.x` с подменой портов (`ports` — параметр обхода, по умолчанию `[443, 80]`); loopback
  разрешён вне production (`DeviceAddressPolicy`).

## 5. Документы

[devices.md](../../modules/devices.md): API, «Поиск в сети» — диапазон; [DEV_GUIDE](../../DEV_GUIDE.md) — ничего
нового в env (проверить).

## Тесты

- Схема: не IPv4, обратный диапазон, 1025 адресов, адрес вне сетей — свои коды и поля.
- `device-range-scan.e2e.spec.ts`: фейк-терминал найден, «роутер» — нет; **ни один запрос обхода не несёт
  `Authorization`** (фейк записывает заголовки — именованный тест); параллельность не выше профиля (фейк считает
  одновременные); отмена останавливает обход и оставляет найденное; второй старт во время обхода — 409; журнал
  `device.rangeScanned` с автором.
- Матрица доступа: три маршрута под `devices.manage`.
