# Модуль devices — разведка живого терминала

Часть документа модуля, оглавление — [devices.md](../devices.md).

## Разведка живого терминала

Только в шагах [GATE], адрес и пароль — в локальном `.env` (`DEVICE_RECON_*`):

```bash
bun packages/server/src/modules/devices/cli/isapi-recon.ts read       # capabilities и настройки, только чтение
bun packages/server/src/modules/devices/cli/isapi-recon.ts behavior   # digest, nonce, выборка событий, HTTPS
```

Остальные команды (запись, очистка, смена IP) меняют терминал — см. шапку скрипта.

Домофония (`cli/recon-intercom.ts`, опции — в шапке файла; медиа не сохраняются — только счётчики):

```bash
bun packages/server/src/modules/devices/cli/isapi-recon.ts intercom-read   # VideoIntercom, SIP, TwoWayAudio, Streaming — только чтение
bun packages/server/src/modules/devices/cli/isapi-recon.ts rtsp-probe      # RTSP: SDP, счётчики RTP, --sessions N; не меняет терминал
bun packages/server/src/modules/devices/cli/isapi-recon.ts intercom-call   # таймлайн вызова; --answer-after/--reject-after/--hangup-after меняют состояние вызова
bun packages/server/src/modules/devices/cli/isapi-recon.ts intercom-talk   # сеанс звука с синтетическим тоном
bun packages/server/src/modules/devices/cli/isapi-recon.ts sip-probe       # компьютер разведки — SIP-станция терминала (Д13)
bun packages/server/src/modules/devices/cli/isapi-recon.ts phonebook-probe # справочник номеров PhoneNumberRecords (С9)
```

`sip-probe` (`cli/recon-sip.ts`) временно направляет `SIP/1` терминала на компьютер разведки, `--room 5 --phones
5005,5006` добавляет запись справочника `PhoneNumberRecords`, `--voip-first` меняет `callPriority`. План
звонков: `--variants a,b,c,d,e,f,n,r` (`r` — гудки, потом `480`) и `--reject 480,486,404,603,408,487,503` — N-й звонок получает N-й ответ (человек просто
набирает номер снова; какой ответ следующий, команда пишет в консоль). Ещё: `--with-events` (поток событий рядом — без
него терминал не разговаривает по SIP, см. README разведки, С1), `--call-status`, `--dtmf 1# --dtmf-mode rtp|info|tone` (`tone` — тон в самом звуке),
`--expires`, `--outage-at N --outage-seconds M` (станция «падает»), `--register-reply 403 --register-reply-at N`,
`--hangup-after N`, `--samples <имя>` (своя папка образцов на опыт). Всё возвращается в `finally` (свои записи
справочника → `callPriority` → `SIP/1`) и проверяется чтением. **Не снимать процесс принудительно** — настройки
останутся; остановить — `--stop-file <путь>` (опыт заканчивается, как только файл появился) или Ctrl+C.

`phonebook-probe` (`cli/recon-phonebook.ts`) — справочник номеров терминала: правка, повтор номера, ведущий ноль,
4–5 телефонов, `--bulk 2000` — время записи и поиска при полном справочнике. Трогает только свои записи: всё, чего не
было до запуска, удаляет в `finally`.

`intercom-call` слушает `subscribeEvent` — с сервером разработки, который держит свою подписку, не запускать (одна
подписка с одного IP). Помощники потока событий — `cli/recon-stream.ts`.

## Не сделано / открыто

- Политика «терминалы по NTP объекта» (ADR-0014) — нет (T010).
- Запись `CardReaderCfg` и языка, перезагрузка при смене языка на живом терминале не проверены — только фейком (T115).
