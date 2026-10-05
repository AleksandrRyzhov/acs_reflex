# Разведка: iFlow F-KD-3323PMC, прошивка V4.48.40 (шаг 85)

Терминал: `F-KD-3323PMC`, firmware `V4.48.40 build 260629`, `deviceType=ACS`,
`subDeviceType=accessControlTerminal`, одна дверь, один замок, один RS-485. Разведка — 27–28.09.2026,
скриптом [`isapi-recon.ts`](../../../../packages/server/src/modules/devices/cli/isapi-recon.ts).
Решения, которые из этого следуют, — [ADR-0011](../../../adr/0011-device-profile-iflow-f-kd-3323pmc.md).

**Что лежит рядом.** `*.log.md` — протоколы команд (что отправлено, что ответил терминал).
Каталоги `system/`, `acs/`, `users/`, `cards/`, `faces/`, `plans/`, `events/`, `door/` — ответы команды `read`;
`behavior/`, `stream/`, `write/`, `capture/` — ответы остальных команд. Все ФИО, номера сотрудников и карт,
серийный номер и MAC заменены значениями **той же формы** (длина, цифры/буквы, алфавит); пароли и пины —
`REDACTED`; фотографии не сохранялись.

## Ответы на вопросы плана

| # | Вопрос | Ответ | Где видно |
|---|---|---|---|
| В1 | JSON или XML | `System/*` (`deviceInfo`, `time`, `Network/*`, `capabilities`), `DeployInfo`, `subscribeEventCap`, `Door/param`, `RemoteControl`, `CaptureFaceData` — **только XML**, `?format=json` игнорируется. `AccessControl/*` (UserInfo, CardInfo, планы, AcsEvent, AcsCfg, AcsWorkStatus, StorageCfg, Capture­CardInfo) и `FDLib` — **только JSON**, даже без `?format=json` (`FDLib` без него — 404 `notSupport`). **`Content-Type` врёт**: XML приходит с `application/json`, JSON — с `application/xml`. Формат определять по первому символу тела | [read.log.md](read.log.md) |
| В2 | Nonce | **Живёт ~3 с от выдачи** (2,9 с — принят, 3,2 с — нет), использование не продлевает. Просроченный получает **401 без `WWW-Authenticate`** (ни `stale=true`, ни нового вызова). `nc` не проверяется (повтор и сброс принимаются). Параллельные запросы на одном nonce и на разных — работают. Только `MD5`, `qop="auth"`, `opaque=""`. 401 закрывает соединение, 200 — `keep-alive`. Серия отказов по просроченному nonce **не блокирует IP**: следующее рукопожатие проходит сразу | [nonce-uses.log.md](nonce-uses.log.md), [behavior.log.md](behavior.log.md) |
| В3 | Пишет ли терминал «удалённый вход» на наш запрос | **Нет.** 20 GET (и сотни запросов разведки) не добавили событий. 0x3/0x70 пишется только при входе в веб-интерфейс. Шумят подключения потока: **0x3/0x79 и 0x3/0x7a** («удалённая постановка/снятие с охраны») на каждое открытие/закрытие | [behavior.log.md](behavior.log.md), `behavior/acsEvent-major3-*` |
| В4 | AcsEvent | `major` **обязателен** (без него 400 `MessageParametersLack`); `major:0, minor:0` — все события. `beginSerialNo` работает **только в паре с `endSerialNo`** (одиночный — 400 `badJsonContent`); `endSerialNo` до 3 000 000 000. Страница — **не больше 30** (`maxResults` больше 30 молча режется), `responseStatusStrg` `MORE` / `OK` / `NO MATCH`. **Выдача отсортирована по времени, а не по `serialNo`**: события одной секунды идут не по порядку, и номер может оказаться на следующей странице (`[…8,10,11]` → `[9,12…]`). Время событий — `YYYY-MM-DDTHH:mm:ss+03:00`; в условии поиска принимаются все три формы (смещение, `Z`, без смещения). `timeReverseOrder` работает | [behavior.log.md](behavior.log.md) |
| В5 | Поток | `alertStream` — `multipart/mixed; boundary=MIME_boundary`, **без heartbeat**, терминал закрывает его после ~11 с тишины. `subscribeEvent` — работает с телом `heartbeat` + `channelMode=all` + `eventMode=all` (вариант `eventMode=list` без `channelMode` — 400); первая часть — `<SubscribeEventResponse><id>…`, затем JSON `EventNotificationAlert`, **heartbeat каждые `heartbeat` секунд** (просили 10 — пришло 10–18 с). `serialNo` в событиях потока **есть**, плюс `frontSerialNo` (предыдущий номер) и `currentEvent` (`false` — досланное). **При подключении терминал досылает все события, не доставленные с прошлого подключения** (до ~170 штук, по ~4 в секунду). Слотов подписки — 5 (`DeployInfo/capabilities`), подключение видно в `DeployInfo` (`deployType=2`, наш IP). **Но с одного IP — только одна**: вторая получает `400 deployExceedMax` при 1 занятом слоте ([stream/subscribe-second-same-ip.xml](stream/subscribe-second-same-ip.xml), 2026-10-02). `pictureURLType` в подписке — только `binary` | [stream-alert.log.md](stream-alert.log.md), [stream-subscribe.log.md](stream-subscribe.log.md) |
| В6 | Долгий поток в `fetch` Bun | **Держится**: `subscribeEvent` открыт 35 мин (2100 с) в `fetch` Bun 1.4.2 без обрыва, 221 часть, наибольший разрыв 10 с (= heartbeat), закрыт нашим таймером. `node:http` не нужен | [long-stream.log.md](long-stream.log.md) |
| В7 | Шаблоны | Недельных планов **1–128**, шаблонов **1–1024** (но шаблон ссылается на план — реально ≤ 128 разных). **№1 («Доступ всегда») и №2 («Доступ никогда») уже заняты** заводскими, но свободно перезаписываются. 8 интервалов в день; конец суток — **`24:00:00`** (и `23:59:59`); соприкасающиеся интервалы (`08–12`, `12–18`) приняты; **пересекающиеся — отказ** (400 `badJsonContent`). PUT недельного плана **заменяет его целиком**: переданы только пятничные слоты — остальные дни стёрты. Имя шаблона — до **32 байт** (32 кириллических символа — `beyondARGSRangeLimit`). Номер вне диапазона — 400 `invalidID` | [write.log.md](write.log.md) |
| В8 | UserInfo | `employeeNo` — **только `[A-Za-z0-9]`, 1–32**: дефис, подчёркивание, кириллица — 400 `badJsonContent` (текст ошибки «нет тела» вводит в заблуждение). Имя — до **128 байт** (64 кириллических символа — да, 65 — нет; кириллица — 2 байта); символы `? : / \ " ' * \| ~ ^ $ % & # !`, «ё», дефис **принимаются и читаются обратно без изменений**. `Valid` — только время **без смещения** (`+03:00` — отказ), диапазон `2000-01-01T00:00:00` … `2037-12-31T23:59:59`. `RightPlan` — один (`maxSize 1`), номер шаблона **не проверяется** на существование. `SetUp` идемпотентен. **Пин — поле `password` открытым текстом**, `security=` не нужен; читается обратно **тоже открытым текстом**. Поле не передано — пин сохраняется; `""` — снимает. **Одинаковые пины у двух людей разрешены.** Длина по capabilities 4–8, но 3 цифры приняты, 9 — отказ. Ёмкость — 1500 человек; есть `UserInfo` batchPut до 16 человек | [write.log.md](write.log.md), [users/capabilities.json](users/capabilities.json) |
| В9 | Карты | Номер — строка до **20 символов**, ведущие нули сохраняются, буквы (`AB12CD34`) тоже приняты; 21 символ — отказ. Номер из `CaptureCardInfo`, из события прохода и из `CardInfo` — **одна и та же строка** (у тестовой карты 10 цифр, у других на терминале — 17). Чужая карта — отказ (`badJsonContent`). `CardInfo/Delete` по `employeeNo` работает. До 50 карт на человека, 3000 всего. `CaptureCardInfo` — синхронный `GET`, ответ в момент прикладывания (4,6 с в опыте) | [write.log.md](write.log.md), [capture-card.log.md](capture-card.log.md) |
| В10 | Лица | Библиотека `FDID=1`, `faceLibType=blackFD` (есть и `2/infraredFD`), до 1500 лиц. Загрузка — `PUT /ISAPI/Intelligent/FDLib/FDSetUp?format=json`, **multipart** (`FaceDataRecord` JSON с `FPID=employeeNo` + `img` JPEG). JPEG 381 КБ (1919×2560) — **терминал обрывает соединение** (ECONNRESET, без ответа); 29 КБ (480×640) — принят к анализу. Не лицо — 400 `SubpicAnalysisModelingError`. **То же лицо у другого человека — 400 `alreadyExistThisFace`** (`faceDuplicateCheckEnabled=true` в `AcsCfg`). `FaceRecognizeMode=normalMode` | [write.log.md](write.log.md) |
| В11 | Удаление | `PUT UserInfoDetail/Delete` (`mode: byEmployeeNo` до 1500 номеров или `all`) + опрос `UserInfoDetail/DeleteProcess` (`processing` → `success`): ~0,5 с на двух людях; карты удаляются вместе с человеком. Один недопустимый номер в списке — отказ всего запроса. `ClearPlansCfg` поддерживается (флаги `userRightWeekPlan`, `userRightTemplate` и др.) | [write.log.md](write.log.md) |
| В12 | Время | `timeMode` `manual`/`NTP`; пояс — `CST-3:00:00` = UTC+3, **знак инвертирован** (проверено: `CST-2` → `+02:00`, `CST+5` → `-05:00`); кроме POSIX-строки капабилити предлагают IANA и Windows-зоны. `localTime` принимается со смещением, с `Z` и без смещения (= местное) — везде верно. Журнал хранит абсолютное время: при смене пояса старые события перерисовываются в новом смещении. Часы терминала убежали на ~107 с (исправлено). `Date` в заголовках — местное время с подписью `GMT` | [settings.log.md](settings.log.md) |
| В13 | HTTPS | TLS 1.3, самоподписанный `CN=tmp_comm.cert`, RSA-2048, sha256WithRSA, 2025-09-12 … 2035-09-11, без SAN. BoringSSL в Bun его принимает; **закрепление через `tls.ca: [PEM]` + `checkServerIdentity: () => undefined` работает**, чужой сертификат отвергается, digest поверх HTTPS проходит | [behavior.log.md](behavior.log.md) |
| В14 | `Door/param` | Полный PUT того же объекта — ок; **частичный PUT меняет только переданное поле**, остальное не сбрасывает. `superPassword` приходит в GET и должен уходить обратно без изменений | [settings.log.md](settings.log.md) |
| В15 | Смена IP | не проверено (см. «Что не сделано») | |
| В16 | `CaptureFaceData` | **Синхронный** `POST` (XML `dataType=binary`): держит соединение, пока лицо не снято (11 с в опыте), окно ~15 с, затем 400 `captureTimeout`. Ответ — `multipart/form-data; boundary=MIME_boundary`: XML `captureProgress=100` + `FaceData.jpg` (**352×432, ~11 КБ**) | [capture-face.log.md](capture-face.log.md) |
| В17 | Кадры проходов | **Шаг 102:** `pictureURL` в журнале нет (ни с `saveCapPic`, ни с `picEnable`). Кадр отдаётся **только в потоке** при `uploadVerificationPic=true` («Выгрузить снятое изображение при аутентификации»): часть `name="Picture"`, `image/jpeg`, ~30–35 КБ — сразу после своего события; при переподключении досылается вместе с событием. Кадр — при распознавании лица, у проходов картой его нет. Отказ в потоке не проверен (в журнале у 5/0x68 `picturesNumber=1`). Журнал кольцевой (`EventStorageCfg.mode=cycle`) | [stream-pictures.log.md](stream-pictures.log.md), [stream-alert.log.md](stream-alert.log.md) |

## Коды ответов, которые встретились

| HTTP | `subStatusCode` | Когда | Класс (план, «Транспорт») |
|---|---|---|---|
| 400 | `badJsonContent` (1610612759, «The message has only URL and no message body») | **любая недопустимая величина**: дефис в `employeeNo`, длинное имя, пересечение интервалов, чужая карта, лишний пин, `Valid` со смещением, одиночный `beginSerialNo` | a (данные) — но текст не говорит, что именно |
| 400 | `MessageParametersLack` | не хватает обязательного (`major`, `channelMode`) | a |
| 400 | `beyondARGSRangeLimit`, `errorMsg=<поле>` | имя шаблона длиннее 32 байт | a |
| 400 | `invalidID` | номер плана/шаблона вне диапазона | c (ёмкость) |
| 400 | `alreadyExistThisFace` | лицо уже у другого человека | b (конфликт) |
| 400 | `SubpicAnalysisModelingError` | на фото нет лица | a |
| 400 | `captureTimeout` | снятие фото не дождалось лица | — |
| 404 | `notSupport` | ресурс не поддерживается | c |
| 401 | — (без `WWW-Authenticate`) | nonce просрочен | не ошибка: повторить рукопожатие |

## Что не сделано и почему

- **Полная очистка (`mode: all`, `ClearPlansCfg`), загрузка лица на пустой терминал** — система разрешений
  агента отнесла к необратимому удалению (на терминале трое живых людей). Команда готова:
  `isapi-recon.ts wipe --face <jpeg>`.
- **Смена IP (В15)** — заблокирована той же системой. Команда: `isapi-recon.ts network --new-ip <свободный адрес>`.
- **В17** — закрыт на шаге 102 ([stream-pictures.log.md](stream-pictures.log.md)); не проверено только, что
  кадр отказа приходит в потоке (шаг 129).
- **Блокировка IP после неверного пароля** — сознательно не проверялась (неверный пароль не отправлялся).
