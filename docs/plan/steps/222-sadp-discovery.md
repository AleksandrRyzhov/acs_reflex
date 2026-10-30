# Шаг 222. Поиск терминалов в своём сегменте (SADP)

**Этап:** 2 · **Зависит от:** [220], [221] · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-31

## Цель

`POST /api/devices/discovery/search` за ~3 с отвечает списком терминалов Hikvision/iFlow в сегменте сервера: модель,
серийный номер, MAC, адрес, прошивка, «активирован», и сверкой с системой («уже в системе», «был в системе», «вне
разрешённых сетей», «другая подсеть»). Без записи на диск ([ADR-0044](../../adr/0044-device-discovery-activation-adoption.md),
п. 1–3, 5).

Прочитай: ADR-0044 и его «Итоги разведки 220» (В23–В25 — **тела и способ приёма бери оттуда, а не из этого
файла**); `devices/isapi/xml.ts`; `connection/device-address-policy.ts`; `common/net/cidr.ts`; `cli/recon-discovery.ts`
(команда `sadp-search` — рабочий образец).

## 1. Модуль `devices/discovery/`

| Файл | Что |
|---|---|
| `sadp-messages.ts` | `buildInquiry(uuid, type)`, `parseProbeMatch(xml) → SadpDevice \| null`. Разбор — `isapi/xml.ts`. Больше 16 КиБ, поле длиннее 128 символов, MAC/IP не по форме → `null`. MAC — `AA:BB:CC:DD:EE:FF`. Серийный номер — **приведён к виду `deviceInfo.serialNumber`** (правило из В24) |
| `sadp-transport.ts` | Интерфейс `SadpTransport { search(windowMs, signal) → AsyncIterable<{ from, body }> }`. `DgramSadpTransport` (`node:dgram`): сокет на каждый IPv4-адрес `os.networkInterfaces()` кроме loopback, порт 0, отправка на multicast, `255.255.255.255` и broadcast подсети, `--join` — если показала В23; закрыть всё по концу окна и по `signal`. Токен `SADP_TRANSPORT` |
| `device-discovery.service.ts` | `DeviceDiscoveryService.search()`: один поиск на сервер (второй вызов ждёт тот же промис), результат держится 10 с; не больше 512 устройств, дубли — по MAC (последний ответ); сверка (п. 2); итог `DeviceDiscoveryResult` |
| `server-networks.ts` | Сети интерфейсов сервера (адрес + префикс из `netmask`) — для «другая подсеть» и для заготовки маски и шлюза (шаг 224) |

Окно поиска, размер, предел устройств и время жизни результата — константы `DEVICE_DISCOVERY_SETTINGS` рядом с
сервисом (как `DEVICE_CAPTURE_SETTINGS`).

## 2. Сверка с системой

Тип в `shared` (`schemas/device-discovery.ts`):

```ts
interface DiscoveredDevice {
  source: 'sadp' | 'scan';
  macAddress: string | null;
  serialNumber: string | null;
  model: string | null;
  firmwareVersion: string | null;
  host: string;              // IPv4 из ответа
  mask: string | null;
  gateway: string | null;
  httpsPort: number | null;  // что даёт В24; null — стандартный
  activated: boolean | null; // null — неизвестно (поиск по диапазону без ответа на activateStatus)
  /** Чем его активировать (шаг 224): по итогам 220 — SADP, ISAPI (только sameSubnet) или экран терминала; у активированного — null. */
  activation: 'sadp' | 'isapi' | 'onTerminal' | null;
  mailboxSupported: boolean | null;
  verifiedModel: boolean;    // модель из VERIFIED_DEVICE_MODELS (F-KD-3323PMC)
  addressAllowed: boolean;   // DeviceAddressPolicy.check === 'allowed'
  sameSubnet: boolean;       // адрес в сети одного из интерфейсов сервера
  inSystem: { deviceId: string; name: string } | null;   // по серийному, иначе по MAC
  retired: { name: string; deletedAt: string } | null;   // device_retirements (шаг 221), если не inSystem
}
interface DeviceDiscoveryResult { searchedAt: string; devices: DiscoveredDevice[] }
```

- Сверка одним запросом к `devices` по списку серийных номеров и MAC (`DevicesRepository.findByIdentities`), одним — к
  `device_retirements`.
- Порядок списка: неактивированные → не в системе → в системе; внутри — по адресу.
- `VERIFIED_DEVICE_MODELS` — в `shared`, с комментарием «проверено разведкой, ADR-0011». Это подпись для
  оператора, не лимит: лимиты — из `device_capabilities`.

## 3. API

- `POST /devices/discovery/search` (`devices.manage`) → `DeviceDiscoveryResult`. `POST`, а не `GET`: запрос отправляет
  пакеты в сеть. Маршрут объявить раньше `/:id`.
- Ошибка сокета (нет интерфейсов, порт запрещён) → `device.discoveryUnavailable` (503, текст: «Поиск в сети
  недоступен: …» без деталей ОС). В лог — код ошибки ОС.
- Лог: «discovery: N answers, M devices, K ms». Тела SADP в лог не пишутся.

## 4. Фейк для тестов

`testing/fake-sadp-device.ts`: `startFakeSadpDevice({ devices })` слушает `127.0.0.1:0` и отвечает на `inquiry`
образцом из recon (с подставленными полями). `LoopbackSadpTransport` в тестах шлёт unicast на порт фейка вместо
multicast. Фоновая работа выключена, как у остальных фейков (CLAUDE.md, «Устройства», п. 9).

**Для разработки** — `bun run dev:devices -- --sadp` (`scripts/dev-fake-devices.ts`): фейковые терминалы отвечают и на
SADP. Ответчик слушает `0.0.0.0:37020` и вступает в группу, поэтому настоящий `DgramSadpTransport` dev-сервера находит
их без подмен. Ещё один — неактивированный, с адресом из `192.0.0.0/24`: им шаги 225–226 проверяют вёрстку активации.
Адреса фейков в ответе — `127.0.0.1` и их порты.

## 5. Документы

[devices.md](../../modules/devices.md): папка `discovery/` в «Структуре», маршрут в API, раздел «Поиск в сети».

## Тесты

- `sadp-messages.spec.ts` — образец из recon (В24): все поля; неактивированный; битый XML, DOCTYPE, огромное тело,
  кривой MAC — `null`; серийный номер приведён к виду `deviceInfo`.
- `device-discovery.e2e.spec.ts` (фейк, 3 устройства): одно в системе (по серийному) → `inSystem`; одно удалено
  (строка `device_retirements`) → `retired`; адрес вне `DEVICE_ALLOWED_NETWORKS` → `addressAllowed: false`;
  неактивированный — первым; два одновременных запроса — один поиск (фейк получил одну рассылку); через 10 с —
  новый поиск.
- Матрица доступа: маршрут под `devices.manage`.
