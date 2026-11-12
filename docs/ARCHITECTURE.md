# Архитектура

СКУД «Рефлекс»: веб-приложение для управления сотрудниками, правами доступа и терминалами распознавания лиц
(Hikvision/iFlow по ISAPI). Сервер (Orange/Raspberry Pi, 4 ГБ, SD-карта) продаётся с ПО, активируемым
оффлайн-лицензией с привязкой к железу.

**Масштаб:** 1–7 операторов, 1–40 терминалов, сотни–тысячи сотрудников.

Соседние документы: [DATA_MODEL](DATA_MODEL.md) · [DATA_FLOW](DATA_FLOW.md) · [modules/](modules/) ·
[PATTERNS](PATTERNS.md) · [DEV_GUIDE](DEV_GUIDE.md) · [ADR](adr/README.md)

## Стек

| Слой | Технология | Версия |
|---|---|---|
| Рантайм | Bun | 1.4.2 |
| Backend | NestJS (монолит, feature-модули) | 12.0.3 |
| ORM | Prisma + `@prisma/adapter-pg` | 7.10.0 (не 8.x — [ADR-0001](adr/0001-prisma-7-instead-of-8.md)) |
| БД | PostgreSQL в Docker | 18 |
| TypeScript | | 5.9.3 (не 7 — [ADR-0003](adr/0003-typescript-5-instead-of-7.md)) |
| Клиент | React + Mantine + Vite | 19.3.0 / 9.6.1 / 8.3.0 |
| Данные клиента | TanStack Query / Router | 5.103.1 / 1.170.38 |
| Валидация | Zod (в `shared`, общий для обеих сторон) | 4.6.5 |
| Прокси (production) | nginx: статика, `/api`, `X-Accel-Redirect` для фото | |

Версии зафиксированы без `^`/`~`. Зависимости — минимум: всё, что есть в Bun (`Bun.password`, `node:crypto`,
`fetch`), берётся оттуда.

## Пакеты

| Пакет | Путь | Что внутри |
|---|---|---|
| `@reflex/shared` | `packages/shared/src` | Коды ошибок, реестр прав, каталоги событий, Zod-схемы DTO, тексты UI, чистая логика (нормализация номеров, дерево, интервалы) |
| `@reflex/server` | `packages/server/src` | NestJS: `main.ts` → `AppModule`, модули в `modules/`, общее в `common/` |
| `@reflex/client` | `packages/client/src` | SPA: `main.tsx` → `router.ts`, экраны в `routes/`, запросы в `api/` |
| — | `deploy/` | systemd, nginx, postgres-конфиг Pi, сборка эталонного образа ([production.md](production.md)) |
| — | `firmware/reflex/` | Прошивка контроллера ESP32 (MQTT). **С сервером не связана** — отдельный продукт |
| — | `scripts/` | `ui-check.ts` (Playwright-скриншоты), `precompress-client.ts` (gzip/br для nginx) |

## Рантайм

```mermaid
flowchart LR
  subgraph Browser
    SPA[React SPA]
  end
  subgraph Pi[Сервер Pi]
    NGINX[nginx :443]
    subgraph Bun[Bun: NestJS :3000 на 127.0.0.1]
      API[Контроллеры /api]
      SSE[SSE /api/sse]
      DEV[DeviceSupervisor<br/>тик 1 с]
    end
    PG[(PostgreSQL 18<br/>Docker, 127.0.0.1:5432)]
    FS[[data/photos<br/>data/passage-photos]]
  end
  T1[Терминал ISAPI]
  T2[Терминал ISAPI]

  SPA -- HTTPS --> NGINX
  NGINX -- /api --> API
  NGINX -- /api/sse --> SSE
  NGINX -- /_photos/ internal --> FS
  API --> PG
  API --> FS
  DEV -- HTTPS/HTTP digest --> T1
  DEV --> T2
  DEV --> PG
```

- Сервер **сам** подключается к терминалам; входящих портов для устройств нет.
- Сервер работает **вне Docker**: ему нужен `/proc` и `/sys` для HWID лицензии. В Docker только Postgres.
- В разработке nginx нет: Vite (`:5173`) проксирует `/api` на `:3000`, фото отдаёт сам сервер.

## Серверные модули

Стрелка — `imports` Nest-модуля (A → B: A импортирует B). Почти все модули импортируют `auth`, `permissions`
и `audit` — эти рёбра не показаны. Глобальные: `AppConfigModule`, `DatabaseModule`, `DomainEventsModule`.

```mermaid
flowchart LR
  license --> auth
  auth --> permissions & audit
  sse --> auth
  access-groups --> devices & schedules
  personas --> departments & positions & access-groups
  devices --> events
  journal --> devices & departments
  photo-control --> devices & departments & personas
  reports --> departments & devices & territories
  health --> devices
  personas -. "audit.committed<br/>(доменное событие)" .-> devices
```

`devices` не импортирует `PersonasModule` (был бы цикл через `access-groups`): `PersonasRepository`,
`PersonaPinsRepository`, `PersonaCardsRepository` подключены в `DevicesModule` провайдерами напрямую. Изменения
сотрудников, групп и расписаний доходят до устройств только сигналом `audit.committed`. `journal` и `reports` берут
`PersonasRepository` так же — провайдером, без `PersonasModule`.

| Модуль | Ответственность | Описание |
|---|---|---|
| `license` | HWID, проверка ключа, активация, сидирование, `ActivationGuard` | [license](modules/license.md) |
| `auth`, `permissions`, `users` | Сессии, CSRF, rate limit, права, операторы | [auth-permissions](modules/auth-permissions.md) |
| `audit`, `events`, `journal`, `sse` | Запись аудита, партиции `events`, чтение журнала, SSE | [journal-sse](modules/journal-sse.md) |
| `positions`, `departments`, `schedules`, `access-groups` | Справочники | [directories](modules/directories.md) |
| `territories` | Зоны объекта (этап 3): справочник, скрытие вместо удаления | [territories](modules/territories.md) |
| `personas` | Сотрудники, идентификаторы, фото, история, массовые операции, корзина | [personas](modules/personas.md) |
| `devices` | Всё о терминалах: связь, приём событий, синхронизация, настройки, дверь | [devices](modules/devices.md) |
| `reports` | Отчёты (этап 4): каркас `ReportResult`, период в поясе сервера, ограничитель, `GET /api/reports/<отчёт>` (`reports.view`); «состоявшийся проход» — `effectivePassagesSql` | [reports](modules/reports.md) |
| `work-time` | Рабочее время (этап 4, ADR-0031): справочник графиков работы `GET/POST/PUT/DELETE /api/work-schedules` (`workTime.view` / `workTime.manage`); «смена на дату» — `planDay` в `shared` | [work-time](modules/work-time.md) |
| `photo-control` | Экран охраны: последний проход и фото из базы | [photo-control](modules/photo-control.md) |
| `health` | `GET /api/health` без сессии: база, диск, ключи, превью фото, часы, лицензия, устройства, Telegram-бот, задержка цикла событий (только число); `down` — 503 | [devices](modules/devices/health.md#health) |
| `notifications` | Рассылки (этап 5, [ADR-0032](adr/0032-telegram-notifications.md)): Telegram-бот — настройки, клиент Bot API, состояние; получатели (общая таблица каналов) и опрос бота (long polling); одна очередь доставки в памяти для всех каналов, транспорт Telegram, журнал отправки; правила событий и маршрутизатор; отчёты по расписанию (планировщик, PDF-документ и сводка) | [notifications](modules/notifications.md) |
| `system` | `GET /api/system` (`system.view`): версия, лицензия, часы и пояс сервера; поток мониторинга `GET /api/system/metrics/stream` ([ADR-0028](adr/0028-system-metrics-stream.md)) | [client](modules/client.md) |
| `intercom` | Домофония (этап 6, [ADR-0033](adr/0033-intercom-operator-media.md)): клиент RTSP терминала, разбор RTP в кадры H.264 и звук G.711µ, хаб видео (одна сессия RTSP на устройство, ≤ 4 зрителя) и поток `GET /api/intercom/:deviceId/media` под `intercom.use`; разговор — голос оператора на терминал (`TwoWayAudio`, один на устройство, шаг 176); справочник номеров и кнопка «Центр» (`intercom.manage`, шаг 211, [ADR-0042](adr/0042-intercom-numbers-sip-station.md)) | [intercom](modules/intercom.md) |

Клиент — [modules/client.md](modules/client.md), shared — [modules/shared.md](modules/shared.md).

## Сквозные механизмы

| Механизм | Где | Суть |
|---|---|---|
| Ошибки | `shared/errors/codes.ts`, `AppException`, `AllExceptionsFilter` | Один формат `{code, message, params, fieldErrors}` для UI и внешнего API |
| Валидация | `ZodValidationPipe` + схемы из `shared` | Ошибки полей → `fieldErrors` с точечными путями |
| Доступ | Глобальный `AccessGuard` (`modules/access/`): лицензия → сессия → CSRF → права | Закрыто по умолчанию: маршрут объявляет `@RequirePermissions`, `@SessionOnly` или `@Public`; проверяет матричный тест |
| Аудит | `AuditWriter.write(tx, …)` внутри транзакции бизнес-операции | Пишет `events` + `event_outbox` |
| После коммита | `withDomainEvents` — единственная точка | Доменные события, `outbox.poke()`, `audit.committed` ([ADR-0006](adr/0006-poke-in-with-domain-events.md), [ADR-0020](adr/0020-audit-committed-signal.md)) |
| Живое обновление UI | SSE `/api/sse` + `invalidateQueries` | Один поток на вкладку, фильтр по правам, `Last-Event-ID` |
| Фон устройств | `DeviceSupervisor` + `DeviceLane` на устройство | Один таймер, одна очередь с приоритетами на терминал |
| Тяжёлая работа | `WorkerPool` (`common/workers/`), задачи — `src/workers/tasks.ts` | PDF (с шага 254 — табель, фото) — в фоновых потоках: очередь с приоритетом, отмена, сторож памяти ([ADR-0050](adr/0050-background-workers.md)) |
| Остановка | `installGracefulShutdown` (`common/lifecycle/graceful-shutdown.ts`) | `SIGTERM`/`SIGINT` → `app.close()` ≤ 20 с → код 0; повторный сигнал или зависание — принудительный выход |

## Инварианты (нарушение — ошибка ревью)

1. Никаких `Json`-полей и массивов скаляров в БД — всё реляционно.
2. Журнал `events` и `persona_changes`, `passage_outcomes`, `report_documents` — только `INSERT`.
3. Лимиты (5 карт, 5 номеров, 1 пин, 8 интервалов в день, 128 групп) — `slot` + CHECK + unique, не `COUNT`.
4. Мягко удалённые сотрудники фильтруются только в `PersonasRepository`.
5. Транзакцию открывает сервис; с `audit.write` внутри — только через `withDomainEvents`.
6. Пин-код шифруется (AES-256-GCM + HMAC lookup, [ADR-0009](adr/0009-pin-encryption-and-hmac-lookup.md)), никогда не логируется и не отдаётся наружу.
7. К терминалу — только через драйвер и `DeviceLane`, вне транзакции БД; тела ISAPI не логируются.
8. Триггеры и функции БД не используются (тестовая схема их не копирует).

## Ограничения железа (причины решений)

- **SD изнашивается от записи:** логи только в stdout → journald; состояние связи, троттлинг SSE, журнал обмена с
  устройствами — в памяти; массовые операции — батчами; лишние индексы не заводятся.
- **Нет RTC-батарейки:** «сегодня» считает приложение (не `CURRENT_DATE`), время терминалам ставится, только если
  часы сервера заслуживают доверия ([ADR-0014](adr/0014-device-time.md)).
- **4 ГБ RAM:** семафоры на работу устройств (БД ≤ 4, сверка ≤ 2, декодирование фото ≤ 1, загрузка фото ≤ 4), превью и лица —
  встроенным `Bun.Image` (JPEG уменьшается при декодировании), не `sharp` и не внешней утилитой.
- **Платы с 1–2 ГБ:** профиль памяти по `MemTotal` при каждом запуске — настройки Postgres, `MemoryHigh`/`MemoryMax`
  юнита, пул соединений и семафоры устройств; на 1 ГБ — `bun --smol`, пул 5, БД ≤ 2, сверка ≤ 1, загрузки ≤ 2. Подкачка —
  zram, не SD ([ADR-0039](adr/0039-memory-profile-by-board.md)).

## Лицензирование (кратко)

Ключ — base64 `{v: 1, id, hwid: {cpuSerial, mac, sdCid}, issued}` + подпись Ed25519, бессрочный. Совпадение HWID
3/3 — работа, 2/3 — работа + баннер + 14 дней grace, ≤ 1/3 — только страница активации. Подробно —
[modules/license.md](modules/license.md), выпуск ключей — [licensing.md](licensing.md).
