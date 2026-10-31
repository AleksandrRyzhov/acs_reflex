# Шаг 222. Поиск терминалов в своём сегменте (SADP)

**Этап:** 2 · **Зависит от:** [220], [221], [230] · **Тип:** серверный · **Вне плана** — по запросу заказчика 2026-10-31

## Цель

`POST /api/devices/discovery/search` за ~3 с отвечает списком терминалов Hikvision/iFlow в сегменте сервера: модель,
серийный номер, MAC, адрес, прошивка, «активирован», и сверкой с системой («уже в системе», «был в системе», «вне
разрешённых сетей», «другая подсеть») и со справочником («не поддерживается»). Без записи на диск
([ADR-0044](../../adr/0044-device-discovery-activation-adoption.md), п. 1–3, 5; [ADR-0046](../../adr/0046-device-catalog.md),
п. 8).

Прочитай: ADR-0044 и его «Итоги разведки 220» (В23–В25 — **тела и способ приёма бери оттуда, а не из этого
файла**); `devices/isapi/xml.ts`; `connection/device-address-policy.ts`; `common/net/cidr.ts`; `cli/recon-discovery.ts`
(команда `sadp-search` — рабочий образец); `shared/src/devices/catalog.ts` (шаг 230).

## 1. Модуль `devices/discovery/`

Общая часть — в `discovery/`, механизмы Hikvision — в `discovery/isapi/` (ADR-0046, п. 8). Источник поиска:

```ts
interface DeviceDiscoverySource {
  driver: DeviceDriver;
  search(signal: AbortSignal): Promise<FoundDevice[]>;   // FoundDevice — DiscoveredDevice без сверки (п. 2)
}
```

Список источников — третья точка выбора драйвера (ADR-0046, п. 10): `switch` по `DEVICE_DRIVERS` с `assertNever`,
одна ветка `isapi` → `SadpDiscoverySource`.

| Файл | Что |
|---|---|
| `isapi/sadp-messages.ts` | `buildInquiry(uuid, type)`, `parseProbeMatch(xml) → SadpDevice \| null`. Разбор — `isapi/xml.ts`. Больше 16 КиБ, поле длиннее 128 символов, MAC/IP не по форме → `null`. MAC — `AA:BB:CC:DD:EE:FF`. Серийный номер — **приведён к виду `deviceInfo.serialNumber`** (правило из В24) |
| `isapi/sadp-transport.ts` | Интерфейс `SadpTransport { search(windowMs, signal) → AsyncIterable<{ from, body }> }`. `DgramSadpTransport` (`node:dgram`): сокет на каждый IPv4-адрес `os.networkInterfaces()` кроме loopback, порт 0, отправка на multicast, `255.255.255.255` и broadcast подсети, `--join` — если показала В23; закрыть всё по концу окна и по `signal`. Токен `SADP_TRANSPORT` |
| `isapi/sadp-discovery-source.ts` | `SadpDiscoverySource` — транспорт + разбор → `FoundDevice[]` |
| `device-discovery.service.ts` | `DeviceDiscoveryService.search()`: опрос всех источников, один поиск на сервер (второй вызов ждёт тот же промис), результат держится 10 с; не больше 512 устройств, дубли — по MAC (последний ответ); сверка с системой и справочником (п. 2); итог `DeviceDiscoveryResult` |
| `server-networks.ts` | Сети интерфейсов сервера (адрес + префикс из `netmask`) — для «другая подсеть» и для заготовки маски и шлюза (шаг 224) |

Окно поиска, размер, предел устройств и время жизни результата — константы `DEVICE_DISCOVERY_SETTINGS` рядом с
сервисом (как `DEVICE_CAPTURE_SETTINGS`).

## 2. Сверка с системой

Тип в `shared` (`schemas/device-discovery.ts`):

```ts
interface DiscoveredDevice {
  source: 'sadp' | 'scan';
  driver: DeviceDriver;      // чей источник нашёл (шаг 230)
  macAddress: string | null;
  serialNumber: string | null;
  model: string | null;      // что сообщило устройство
  /**
   * Ключ справочника по model (matchReportedModel). null при model ≠ null — модели нет в справочнике, строку выбрать
   * нельзя; null при model = null — модель не определена (обход диапазона, шаг 223): модель выбирает оператор.
   */
  catalogModel: string | null;
  firmwareVersion: string | null;
  host: string;              // IPv4 из ответа
  mask: string | null;
  gateway: string | null;
  httpsPort: number | null;  // что даёт В24; null — стандартный
  activated: boolean | null; // null — неизвестно (поиск по диапазону без ответа на activateStatus)
  /** Чем его активировать (шаг 224): по итогам 220 — SADP, ISAPI (только sameSubnet) или экран терминала; у активированного — null. */
  activation: 'sadp' | 'isapi' | 'onTerminal' | null;
  mailboxSupported: boolean | null;
  addressAllowed: boolean;   // DeviceAddressPolicy.check === 'allowed'
  sameSubnet: boolean;       // адрес в сети одного из интерфейсов сервера
  inSystem: { deviceId: string; name: string } | null;   // по серийному, иначе по MAC
  retired: { name: string; deletedAt: string } | null;   // device_retirements (шаг 221), если не inSystem
}
interface DeviceDiscoveryResult { searchedAt: string; devices: DiscoveredDevice[] }
```

- Сверка одним запросом к `devices` по списку серийных номеров и MAC (`DevicesRepository.findByIdentities`), одним — к
  `device_retirements`.
- Порядок списка: неактивированные → не в системе → в системе → не поддерживается; внутри — по адресу.
- Модель — `matchReportedModel(driver, model)` из справочника (шаг 230). Модели нет в справочнике (или запись
  `addable: false`) — `catalogModel: null` (ADR-0046, ответ 1). Списка «проверенных моделей» отдельно от
  справочника нет.

## 3. API

- `POST /devices/discovery/search` (`devices.manage`) → `DeviceDiscoveryResult`. `POST`, а не `GET`: запрос отправляет
  пакеты в сеть. Маршрут объявить раньше `/:id`.
- Ошибка сокета (нет интерфейсов, порт запрещён) → `device.discoveryUnavailable` (503, текст: «Поиск в сети
  недоступен: …» без деталей ОС). В лог — код ошибки ОС.
- Лог: «discovery: N answers, M devices, K ms». Тела SADP в лог не пишутся.

## 4. Фейк для тестов

`testing/fake-sadp-device.ts`: `startFakeSadpDevice({ devices })` слушает `127.0.0.1:0` и отвечает на `inquiry`
образцом из recon (с подставленными полями, в том числе моделью). `LoopbackSadpTransport` в тестах шлёт unicast на порт фейка вместо
multicast. Фоновая работа выключена, как у остальных фейков (CLAUDE.md, «Устройства», п. 9).

**Для разработки** — `bun run dev:devices -- --sadp` (`scripts/dev-fake-devices.ts`): фейковые терминалы отвечают и на
SADP. Ответчик слушает `0.0.0.0:37020` и вступает в группу, поэтому настоящий `DgramSadpTransport` dev-сервера находит
их без подмен. Ещё один — неактивированный, с адресом из `192.0.0.0/24`: им шаги 225–226 проверяют вёрстку активации. Фейк
`DS-K1T671M` из шага 230 тоже отвечает на SADP — строка «не поддерживается».
Адреса фейков в ответе — `127.0.0.1` и их порты.

## 5. Документы

[devices.md](../../modules/devices.md): папки `discovery/` и `discovery/isapi/` в «Структуре», маршрут в API, раздел
«Поиск в сети» (источники драйверов, сверка со справочником).

## Тесты

- `sadp-messages.spec.ts` — образец из recon (В24): все поля; неактивированный; битый XML, DOCTYPE, огромное тело,
  кривой MAC — `null`; серийный номер приведён к виду `deviceInfo`.
- `device-discovery.e2e.spec.ts` (фейк, 3 устройства): одно в системе (по серийному) → `inSystem`; одно удалено
  (строка `device_retirements`) → `retired`; адрес вне `DEVICE_ALLOWED_NETWORKS` → `addressAllowed: false`;
  неактивированный — первым; модель не из справочника (`DS-K1T671M`) → `catalogModel: null`, последней; два
  одновременных запроса — один поиск (фейк получил одну рассылку); через 10 с —
  новый поиск.
- Матрица доступа: маршрут под `devices.manage`.
