# 269. Граница драйвера: всё, что говорит с терминалом, — через интерфейс, а не через ISAPI

> Этап 7, фаза 1 · [stage7-launch.md](../stage7-launch.md) · ADR новый (следующий свободный номер) · ADR-0049, ADR-0046
> Метки: —

## Зачем

Заказчик ждёт, что любой терминал — другая модель iFlow/Hikvision, другой бренд, свой контроллер — подключается
новой реализацией драйвера, без правки остальной системы. Шаг 249 вынес в драйвер коды событий, но интерфейс
драйвера (`AccessDeviceDriver`) покрывает только синхронизацию сотрудников и канал разговора. Сверка 2026-11-12:
**38 файлов вне драйвера** импортируют `devices/isapi/` — настройки терминала и двери, часы, управление дверью,
смена IP, снятие лица и карты, приём событий и снимков, поиск в сети, телефонная книга, SIP, RTSP и звук
домофонии. Пока так, второй производитель — это переписывание половины модуля устройств и домофонии, а ошибка
одного производителя протекает в общий код. Этот шаг — опись и решение; перенос — шаги, которые он пишет.

## Прочитать

- `packages/server/src/modules/devices/CLAUDE.md`
- `docs/adr/0049-own-event-kinds.md` — «Решение»; `docs/adr/0046-device-catalog.md` — «Решение» (справочник моделей,
  `driverOf`)
- `docs/modules/devices/structure.md` — целиком; `docs/modules/intercom.md` — оглавление
- код: `devices/driver/access-device-driver.ts`, `devices/catalog/device-driver.ts`, `devices/driver/isapi-driver.ts`
  (шапка и список методов), `devices/driver/in-memory-driver.ts`; по каждому из 38 файлов — импорты из `isapi/` и
  места их использования (не файл целиком)

Список 38 файлов (сверка 2026-11-12, `grep -rln "isapi/" modules` без спеков, `cli/`, `isapi/`, `driver/`):
`devices/adoption/device-adoption.service.ts`, `capture/device-capture.service.ts`, `capture/terminal-capture.ts`,
`connection/device-capabilities.ts`, `connection/device-clients.ts`, `connection/device-connection.service.ts`,
`connection/device-connections.ts`, `connection/device-errors.ts`, `connection/device-profile.ts`,
`devices.module.ts`, `devices.service.ts`, `diagnostics/device-exchange-log.ts`,
`discovery/device-discovery.service.ts`, `discovery/discovery-source.ts`, `discovery/isapi/sadp-messages.ts`,
`events/acs-event-search.ts`, `events/device-event-streams.ts`, `events/device-events.ts`,
`events/device-passage-photos.ts`, `events/event-stream.ts`, `events/normalize-acs-event.ts`,
`intercom/intercom-phonebook-sync.ts`, `runtime/device-clocks.ts`, `runtime/device-lane.ts`, `runtime/device-time.ts`,
`settings/device-control.service.ts`, `settings/device-network.service.ts`, `settings/device-network.ts`,
`settings/device-settings.service.ts`, `settings/device-terminal-settings.ts`, `settings/door-control.ts`,
`settings/recognition-settings.ts`, `settings/terminal-settings.ts`, `sync/sync-failures.ts`;
`intercom/media/rtsp-session.ts`, `intercom/sip/sip-terminal-settings.ts`, `intercom/talk/intercom-talks.ts`,
`intercom/talk/talk-audio-sink.ts`.

## Решения

Уже принято — не пересматривать:

1. **Интерфейс драйвера — по возможностям, а не по протоколу.** Драйвер модели объявляет, что умеет
   (`capabilities`: время, NTP, громкость, дверь, сеть, снятие лица, поток событий, поиск истории, разговор, видео,
   SIP…), и реализует методы своих возможностей на **своих** типах (`shared` или `devices/driver/`), без XML/JSON
   ISAPI в сигнатурах. Экран показывает настройку или кнопку, только если драйвер устройства её умеет.
2. **Что остаётся общим, а что уходит в драйвер.** Общее: очередь к устройству (`DeviceLane`), состояние связи,
   пароли и сертификаты, журнал обмена (без тел), троттлинг. В драйвер: пути, тела, коды ошибок производителя и их
   перевод в общие причины, разбор потока событий и снимков, разведка устройства, формат сети. Транспорт HTTP с
   digest (`isapi-client`) — деталь драйвера ISAPI; у другого производителя транспорт свой.
3. **Ошибки производителя → общие причины** (`DeviceFailure`: `unreachable`, `authFailed`, `busy`, `notSupported`,
   `rejected` с текстом для лога…) — как виды событий в ADR-0049: общий код не знает `subStatusCode`.
4. **Поиск в сети** (SADP) — отдельная возможность «обнаружение» на семейство, а не метод экземпляра драйвера:
   ищем до того, как знаем модель.
5. **Перенос — шагами по областям, каждый оставляет систему рабочей**; поведение для оператора не меняется, тесты
   e2e модуля — те же. Тест-сторож (как у `major`/`minor` в шаге 251): импорт `devices/isapi/` вне `driver/`,
   `isapi/`, `cli/`, `discovery/isapi/` и тестов — ошибка; включается последним шагом переноса, до того —
   список разрешённых файлов, который каждый шаг сокращает.
6. **Шаги 121, 258, 263, 264 не ждут переноса**, но новый код в них идёт уже через интерфейс драйвера (шаг 121 —
   время, NTP, громкость).

## Сделать

- Опись: таблица «файл → что из ISAPI использует → метод/возможность драйвера, куда уходит → область переноса».
- ADR (следующий свободный номер): «Граница драйвера» — п. 1–5 «Решений», состав интерфейса по возможностям
  (сигнатуры на своих типах), общие причины ошибок, как экран узнаёт возможность, тест-сторож. Строка в
  `docs/adr/README.md`.
- Задания шагов переноса по шаблону, по областям; ориентир (уточнить по описи): (а) ошибки и причины, связь,
  возможности; (б) настройки терминала и двери, управление дверью, смена IP; (в) приём событий, поиск истории,
  снимки; (г) снятие лица и карты; (д) домофония: SIP, телефонная книга, RTSP, звук; (е) поиск в сети и принятие;
  последний — тест-сторож без списка разрешённых. Номера — следующие свободные; строки в PROGRESS (фаза 1, после
  269) и в таблице фазы 1 плана этапа.
- `packages/server/src/modules/devices/CLAUDE.md` — правило: новый код говорит с терминалом только через интерфейс
  драйвера.

## Не делать

- Переносить код в этом шаге — только опись, ADR и задания.
- Менять поведение или API для клиента.
- Писать драйвер второго производителя.

## Тесты

Новых нет. Тест-сторож — в последнем шаге переноса.

## Обновить документы

- ADR и `docs/adr/README.md`; `docs/modules/devices/structure.md` — граница драйвера (одним абзацем, ссылка на ADR)
- `modules/devices/CLAUDE.md` — правило из «Сделать»
- `docs/plan/stage7-launch.md` — строки шагов переноса в фазе 1; `docs/plan/PROGRESS.md` — строки со ссылками

## Готово, когда

- [ ] Опись покрывает все 38 файлов (и новые, если появились к началу шага — `grep` заново).
- [ ] ADR принят, задания шагов переноса написаны и стоят в PROGRESS.
- [ ] `bun run docs:check` — битых ссылок нет.
