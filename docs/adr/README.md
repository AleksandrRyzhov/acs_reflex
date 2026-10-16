# Архитектурные решения (ADR)

ADR не переписываются: устаревшее решение помечается в строке «Статус» ссылкой на заменившее. Новый ADR — следующий
номер, формат как у существующих (Дата, Статус, Шаг, Контекст, Решение, Последствия).

| № | Решение | Статус | Читать, когда трогаешь |
|---|---|---|---|
| [0001](0001-prisma-7-instead-of-8.md) | Prisma 7.10.0, не 8.x (RC) | принято | версии, `bunx prisma` |
| [0002](0002-bun-nestjs-decorators.md) | Опции декораторов в корневом `tsconfig.json` обязательны | принято | tsconfig, запуск из корня |
| [0003](0003-typescript-5-instead-of-7.md) | TypeScript 5.9.3, не 7 (tsgo) | принято | версии |
| [0004](0004-postgres-18-volume-layout.md) | Том PG 18 — `/var/lib/postgresql` | принято | `docker-compose.yml` |
| [0005](0005-prisma-bun-monorepo-setup.md) | Prisma 7 на Bun: CLI с `--bun`, URL в `prisma.config.ts`, корневой `.env` явно, `127.0.0.1` | принято | Prisma, генерация клиента |
| [0006](0006-poke-in-with-domain-events.md) | `poke()` SSE внутри `withDomainEvents` — единственная точка «после коммита» | принято | транзакции, аудит, SSE |
| [0007](0007-sse-heartbeat-event-and-watchdog.md) | Heartbeat SSE — именованное событие; watchdog на клиенте | принято | `SseProvider`, `SseController` |
| [0008](0008-events-partitioning.md) | Партиции `events` по месяцу, без FK у `event_outbox` | частично заменено 0023 (ротации нет) | миграции `events` |
| [0009](0009-pin-encryption-and-hmac-lookup.md) | Пин: AES-256-GCM + HMAC lookup, не хэш; ключ в env, отпечаток в строке | принято | пины, бэкап, `PIN_MASTER_KEY` |
| [0010](0010-persona-photo-storage.md) | Фото: файлы по sha256, проверка по сигнатуре, превью и лицо — `Bun.Image`, `X-Accel-Redirect` | принято | фото, nginx |
| [0011](0011-device-profile-iflow-f-kd-3323pmc.md) | Профиль терминала F-KD-3323PMC V4.48.40: что умеет, ловушки | принято | любой код устройства |
| [0012](0012-isapi-transport.md) | Транспорт ISAPI: digest, правила 401, классы ошибок a–e | принято | `devices/isapi`, повторы |
| [0013](0013-transient-sse.md) | Транзитные SSE-кадры без БД, троттлинг | принято | статусы устройств, ленты |
| [0014](0014-device-time.md) | Время устройств: доверие к часам сервера, выставление | принято | часы, `DEVICE_CLOCK_TRUST` |
| [0015](0015-access-events-storage.md) | Хранение проходов (`access_events`) | частично заменено 0023, направление — 0025 | история решения |
| [0016](0016-event-ingestion-protocol.md) | Приём событий: курсор по непрерывному префиксу, поток — только сигнал | принято | `devices/events` |
| [0017](0017-passage-photos.md) | Кадры проходов: только из потока, на диск, срок хранения | принято | кадры, фотоконтроль |
| [0018](0018-terminal-mapping.md) | Сопоставление с терминалом: `terminal_no`, шаблоны на устройстве, payload | принято | `devices/payload` |
| [0019](0019-desired-state-reconciliation.md) | Сверка желаемого состояния: SQL-сверка, раунды, исполнитель, лица, пины | принято | `devices/sync` |
| [0020](0020-audit-committed-signal.md) | Сигнал `audit.committed` и триггер синхронизации | принято | `AuditWriter`, `SyncTrigger` |
| [0021](0021-device-secrets-and-identity.md) | Пароль устройства (HKDF от мастер-ключа), идентичность, замена | принято | подключение, принятие |
| [0022](0022-device-settings-and-network.md) | Настройки устройства (read-modify-write) и смена IP | принято | `devices/settings` |
| [0023](0023-unified-events-journal.md) | Единый журнал `events`: аудит + терминал, без FK, бессрочно | принято | журнал, `events` |
| [0024](0024-passage-confirmation-door-sensor.md) | Фиксация прохода по датчику двери → `passage_outcomes` | принято, проверено на терминале | `devices/passages` |
| [0025](0025-territories-and-door-placement.md) | Зоны (`int`, скрытие), размещение двери; «откуда — куда» пишется в событие при приёме | принято (план) | зоны, приём событий, журнал |
| [0026](0026-access-by-zones.md) | Доступ по зонам; `effectiveGrantsSql` — единственный источник «кто куда допущен»; перенос групп | принято (план) | группы доступа, сверка, `devices/sync` |
| [0027](0027-license-restricted-mode-and-setup-code.md) | Ограниченный режим вместо блокировки при недействительной лицензии, замена ключа, код первичной настройки | принято | лицензия, `ActivationGuard`, фабричная настройка |
| [0028](0028-system-metrics-stream.md) | Мониторинг сервера: отдельный SSE-поток с данными под `system.view`, снимки только пока есть зритель | принято | `system/metrics`, вкладка «Мониторинг» |
| [0029](0029-reports-result-and-effective-passages.md) | Отчёт — один результат на экран, PDF и Telegram; `effectivePassagesSql` и `presenceSql` — единые источники; лимиты нагрузки | принято (план) | отчёты, табло присутствия |
| [0030](0030-pdf-documents-authenticity.md) | Выгрузка только PDF; документ с номером, QR, SHA-256 и подписью Ed25519 от `PIN_MASTER_KEY`; публичная проверка | принято (план) | PDF, `report_documents`, `/verify` |
| [0031](0031-work-time-accounting.md) | Графики работы, праздники, отсутствия, назначение с даты; расчёт дня `computeAttendance` | принято (план) | рабочее время, табель, опоздания |
| [0032](0032-telegram-notifications.md) | Telegram: long polling, токен зашифрован, получатели по коду с подтверждением, события из памяти после коммита, очередь в памяти | принято (план) | рассылки |
| [0033](0033-intercom-operator-media.md) | Домофония без станции: RTSP → WebCodecs, голос через `TwoWayAudio`, медиа мимо `DeviceLane` | принято (план) | домофония, медиа |
| [0034](0034-email-notifications.md) | Почта — второй канал рассылок: общая таблица получателей, `NotificationContent`, `nodemailer`, код подтверждения адреса, сразу/сводкой | принято (план) | рассылки, почта |
| [0035](0035-durable-notification-delivery.md) | Надёжная доставка рассылок: неотправленное дольше 3 с — в БД пачками, повторы без срока, пауза канала и проверка связи, «Отправить сейчас»; повтор — в очереди, не в клиенте (`@gramio/auto-retry` даёт дубли) | принято (план) | рассылки, очередь доставки |
