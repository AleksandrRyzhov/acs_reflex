# Разведка поиска, активации и записи поверх (шаг 220, [GATE])

Инструмент — [`recon-discovery.ts`](../../../../packages/server/src/modules/devices/cli/recon-discovery.ts)
(команды в [`isapi-recon.ts`](../../../../packages/server/src/modules/devices/cli/isapi-recon.ts)). Сокеты — `node:dgram`,
крипто — `node:crypto`, без зависимостей. Серийный номер и MAC в образцах маскированы по форме, `Password` → `REDACTED`,
`Code`/`EncryptString`/`Salt` — только длиной, лицо из `CaptureFaceData` держится в памяти и не сохраняется.
Ответы — в [discovery/](discovery/).

**Пересмотр 2026-11-01** (заказчик): автопоиск — только в своей подсети; пароль и адрес терминалу задаёт монтажник на
его экране. Опыты В26, В28, В29 сняты, В27 — частично ([ADR-0044](../../../adr/0044-device-discovery-activation-adoption.md),
«Пересмотр 2026-11-01» и «Итоги разведки 220»).

## В23 — ответ на поиск SADP

- `inquiry`: терминал отвечает за **5–100 мс**, один ответ на запрос, **на исходный адрес и порт отправителя**
  (`192.168.0.125:37020 → 192.168.0.5:<временный порт>`). Сокет на временном порту получает ответ сам: слушать 37020 и
  вступать в группу не нужно. С вступлением в группу слушатель `0.0.0.0:37020` ловит вторую копию того же ответа.
- `inquiry_v32`: **0 ответов** — терминал этот вид не понимает.
- «own probes echoed» в логе — наши же пакеты, вернувшиеся петлёй multicast, а не ответ терминала.

→ [discovery/sadp-search.log.md](discovery/sadp-search.log.md), [discovery/sadp-search-join.log.md](discovery/sadp-search-join.log.md)

## В24 — поля ProbeMatch, сверка с deviceInfo

Полный ответ — [discovery/sadp-search-inquiry.xml](discovery/sadp-search-inquiry.xml) (46 полей, 1901 байт). Сверка с
`deviceInfo` того же терминала (`--compare`):

| Поле SADP | Поле deviceInfo | Совпадение |
|---|---|---|
| `DeviceDescription` = `F-KD-3323PMC` | `model` = `F-KD-3323PMC` | **буква в букву** — по нему сверка со справочником (ADR-0046, п. 7) |
| `DeviceSN` (38 символов) | `serialNumber` (38 символов) | **целиком** — по нему опознаём устройство системы |
| `MAC` = `88-de-39-…` | `macAddress` = `88:DE:39:…` | те же байты; **формат другой**: дефисы и строчные |
| `SoftwareVersion` = `V4.48.40build 260629` | `firmwareVersion` = `V4.48.40 build 260629` | без пробела перед `build` |
| `DeviceType` = `852098` (число) | `deviceType` = `ACS` | **не совпадает** — для сверки не годится |

Прочее: `Activated=true`, `DHCP=false`, `HttpPort=80`, `CommandPort=8000`, `SupportMailBox=false` (почты нет — В30),
`PasswordResetAbility=true`, `DeviceLock=true`, `OEMInfo=N/A`, `SpecificDeviceType=HIK`, `SADPVersion=3.0,3.1.1`,
`UserName=admin`, `supportIPv6=false`. Поля HTTPS-порта нет (только `HttpPort`).

## В25 — unicast-запрос по адресу

`--unicast 192.168.0.125` → **0 ответов**. Поиск работает только рассылкой. →
[discovery/sadp-search-unicast.log.md](discovery/sadp-search-unicast.log.md)

## В27 — после сброса к заводским (частично)

Заказчик сбросил терминал с экрана, сеть оставил заводской: **статика `192.0.0.64/255.255.255.0`, шлюз `192.0.0.1`,
DHCP выключен**.

- Из подсети `192.168.0.0/24` терминал **не находится**: HTTP — таймаут, SADP (с `--join`) — 0 ответов. Терминал
  отвечает unicast на адрес отправителя, без маршрута ответ не доходит; в группу не шлёт. →
  [discovery/identify-factory-address.log.md](discovery/identify-factory-address.log.md)
- `factoryReset?mode=full` по ISAPI — 400 `invalidOperation`: сброс — с экрана. →
  [discovery/factory-reset.log.md](discovery/factory-reset.log.md)
- После сброса часовой пояс — **`CST-8:00:00` (`Asia/Shanghai`) при местных цифрах на часах**. Система выставляет свой
  при подключении (`DeviceClocks` до «в сети»); скрипты разведки идут мимо неё — события ищут по номеру, не по времени.
- Дальше — пересмотр: опыты с неактивированным не делались, заказчик задал пароль и адрес на экране.

## В26, В28, В29 — сняты (пересмотр)

Что успели к пересмотру: `exchangecode` отвечает **только** на открытый ключ в виде Base64(PKCS#1 DER) (форма ISAPI §3.2
— Base64 от hex модуля — без ответа) и отдаёт `<Code>` — после RSA-расшифровки 32 сырых байта; `getencryptstring` /
`getencryptstring_v31` — постоянная строка (`reset2_v31`) сброса пароля через поддержку, не обмен ключом. Как шифровать
пароль этими байтами — не выяснялось. → [discovery/sadp-exchange.log.md](discovery/sadp-exchange.log.md)

## В30 — резервная почта

Нет: `SupportMailBox=false`.

## В31 — анонимное опознание по адресу

| Запрос | Терминал iFlow | Роутер (Boa/0.93.15) |
|---|---|---|
| `GET /SDK/activateStatus` | **200, XML `<ActivateStatus><Activated>`** | соединение сброшено |
| `GET /ISAPI/System/deviceInfo` | 401 `Digest realm="DS-…"` | сброшено |
| `GET /ISAPI/Security/extern/capabilities` | 200 XML | сброшено |
| `GET /` | 301 → `https://…:443` | 302 → `/admin/login.asp`, `Server: Boa` |

Событие в журнал терминала **не пишется** (`AcsEvent total` до и после — то же); ~0,5 с на адрес. В продукт не пошло —
поиск по диапазону снят. → [discovery/identify-terminal.log.md](discovery/identify-terminal.log.md),
[discovery/identify-router.log.md](discovery/identify-router.log.md)

## В32 — запись поверх (человек у терминала, проход лицом)

Тестовый человек `reconlive`, карта 10 цифр, план и шаблон №100 (как пара системы: план N ↔ шаблон N). →
[discovery/overwrite-probe.log.md](discovery/overwrite-probe.log.md) (а–д),
[discovery/overwrite-probe-cleared.log.md](discovery/overwrite-probe-cleared.log.md) (г — отдельно, с журналом терминала).

| | Что | Итог |
|---|---|---|
| (а) | `UserInfo/SetUp` существующего (другое имя) | `statusCode 1`; имя новое, **карта и лицо на месте**, `RightPlan` тот же |
| (б) | `CardInfo/SetUp` той же карты тому же человеку | `statusCode 1`; карта одна, дубля нет |
| (в) | `FDSetUp` тому, у кого лицо есть: то же фото | `statusCode 1`, 42–99 мс |
| (в) | другое фото | `statusCode 1`, 151–310 мс; лицо одно (заменено), **проход по новому — пускает** (`0x4b`) |
| (г) | `ClearPlansCfg` (`userRightWeekPlan`, `userRightTemplate`) при живых людях | люди, карты, лица **на месте**; шаблон `enable false`, `weekPlanNo 0`; `RightPlan` человека остаётся `100` |
| (г) | проход после `ClearPlansCfg` | **ОТКАЗ `5/0x7` «вне расписания»** (лицо узнано, 3 попытки) |
| (д) | план и шаблон записаны заново (`UserInfo` не трогали) | **пускает** (`0x4b`); затем `UserInfo` — пускает |

**Вывод для «Оставить своих» (ADR-0044, п. 12):** человек без действующего шаблона **не проходит**. Стереть планы и
шаблоны, не трогая людей, безопасно; доступ возвращается, как только записан шаблон его группы.

## Ловушки, найденные попутно

- **Номер шаблона ≥ 256 терминал молча выбрасывает из `RightPlan`** (`statusCode 1`, в ответе поиска — `RightPlan:
  [{doorNo: 1}]` без `planTemplateNo`), хотя capabilities дают 1–1024. До 255 — сохраняется. Человек остаётся без
  шаблона — отказ `0x7`. Систему не задевает: её шаблоны — в пересечении с недельными планами (1–128,
  `device-capabilities.ts`).
- `ClearPlansCfg` стирает и заводские шаблоны 1 и 2 («всегда»/«никогда»): после него они `enable false`.
- После прохода терминал пишет в журнал `0x15`/`0x16` (замок) и `0x1c` (дверь не закрыта вовремя) — при поиске
  «попытки человека» их надо отбрасывать.
- Клиент разведки: кэшированный nonce терминал может отклонить **с новым** `WWW-Authenticate` (а не только без него) —
  одна повторная попытка на свежем вызове (`recon-http.ts`, как уже делает серверный `IsapiClient`).
