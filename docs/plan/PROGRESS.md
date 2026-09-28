# Прогресс реализации

Отмечать `[x]` только после: зелёных тестов + код-ревью + (для шагов **[UI]**) визуальной проверки в браузере.

**Легенда:** **[UI]** — требует визуальной проверки · **[GATE]** — блокирует продвижение при неуспехе

## Фаза A. Инфраструктура

- [x] 1. [Инициализация монорепозитория](steps/001-monorepo-init.md)
- [x] 2. Пакет shared — контракт ошибок и настройка Zod
- [x] 3. **[GATE]** Каркас NestJS на Bun — пройден, см. [ADR-0002](../adr/0002-bun-nestjs-decorators.md), [ADR-0003](../adr/0003-typescript-5-instead-of-7.md)
- [x] 4. **[GATE]** Prisma + Postgres в Docker — пройден, см. [ADR-0004](../adr/0004-postgres-18-volume-layout.md), [ADR-0005](../adr/0005-prisma-bun-monorepo-setup.md)
- [x] 5. ConfigModule и валидация env через Zod
- [x] 6. Логирование (stdout → journald) и graceful shutdown
- [x] 7. Формат ошибок и глобальный ExceptionFilter
- [x] 8. ZodValidationPipe с fieldErrors
- [x] 9. Каркас клиента: Vite + React + Mantine + TanStack Router
- [x] 10. API-клиент, нотификации, TanStack Query

**Фаза A завершена.** Сквозная связка проверена: браузер → прокси Vite → NestJS.
Эталоны для последующих модулей: [health.controller.ts](../../packages/server/src/modules/health/health.controller.ts) (структура модуля), [codes.ts](../../packages/shared/src/errors/codes.ts) (коды ошибок), [client.ts](../../packages/client/src/api/client.ts) (запросы к API).

## Фаза B. Лицензия и активация

- [x] 11. Модель License (+ базовые сущности для сидирования)
- [x] 12. **[GATE]** Вычисление HWID — на Windows через dev-подмену; **пути требуют проверки на реальном Orange Pi**
- [x] 13. CLI: `keygen.ts` (пара ключей вендора), `issue.ts` (выпуск лицензии)
- [x] 14. Верификация ключа (3/3 → работа, 2/3 → grace 14 дней, ≤1/3 → блокировка)
- [x] 15. ActivationGuard — глобальный, закрывает всё кроме `@AllowWithoutLicense`
- [x] 16. Эндпоинт активации и сидирование одной транзакцией
- [x] 17. **[UI]** Страница активации с кодом оборудования
- [x] 18. **[UI]** Баннер деградации HWID

**Фаза B завершена.** Проверено вживую: отпечаток → выпуск ключа → активация → сидирование;
перенос SD-карты в чужую плату блокируется; замена карты даёт grace-период.

## Фаза C. Аутентификация

- [x] 19. Модели User и Session
- [x] 20. Хэширование паролей через Bun.password
- [x] 21. AuthService: login/logout
- [x] 22. SessionGuard и кэш сессий
- [x] 23. CSRF: токен + проверка Origin
- [x] 24. [Rate limiting на логин](steps/024-rate-limiting.md)
- [x] 25. **[UI]** Страница входа
- [x] 26. **[UI]** [Шапка приложения и список сессий](steps/026-header-and-sessions.md)

## Фаза D. Права

- [x] 27. [Реестр permissions в shared](steps/027-permissions-registry.md)
- [x] 28. [PermissionsGuard и декоратор](steps/028-permissions-guard.md)
- [x] 29. **[UI]** [Отдача прав клиенту, PermissionGate](steps/029-permissions-to-client.md)
- [x] 30. [CRUD пользователей, проверка подмножества прав](steps/030-users-crud.md)
- [x] 31. [Защита главного администратора (6 инвариантов)](steps/031-superadmin-protection.md)
- [x] 32. **[UI]** [Управление пользователями](steps/032-users-ui.md)

## Фаза E. События и SSE

- [x] 33. [Модели Event и EventOutbox](steps/033-event-models.md)
- [x] 34. [Каталог типов событий](steps/034-event-catalog.md)
- [x] 35. [AuditWriter: запись в транзакции](steps/035-audit-writer.md)
- [x] 36. [Аудит аутентификации](steps/036-auth-audit.md)
- [x] 37. [Доменный EventEmitter](steps/037-domain-event-emitter.md)
- [x] 38. [SSE-эндпоинт и хаб](steps/038-sse-endpoint-and-hub.md)
- [x] 39. [OutboxDispatcher и фильтрация по правам](steps/039-outbox-dispatcher.md)
- [x] 40. [Last-Event-ID и reconnect](steps/040-last-event-id.md)
- [x] 41. **[UI]** [Клиентский SseProvider](steps/041-client-sse-provider.md)
- [x] 42. [Партиционирование events и ротация](steps/042-events-partitioning.md)
- [x] 43. **[UI]** [Журнал событий](steps/043-events-journal-ui.md)

## Фаза F. Справочники

- [x] 44. [Devices: CRUD + общая тестовая инфраструктура](steps/044-devices-crud.md)
- [x] 45. **[UI]** [Экран устройств — эталон UX](steps/045-devices-ui.md)
- [x] 46. **[UI]** [Positions: модель, CRUD, экран](steps/046-positions.md)
- [x] 47. [Departments: модель и базовый CRUD](steps/047-departments-crud.md)
- [x] 48. [Departments: дерево (CTE) и число вложенных](steps/048-departments-tree.md) — число сотрудников появится на шагах 58 и 60
- [x] 49. [Departments: перемещение с проверкой циклов](steps/049-departments-move.md)
- [x] 50. **[UI]** [Дерево с drag&drop](steps/050-departments-tree-ui.md)
- [x] 51. [Schedules: модель и CRUD](steps/051-schedules-crud.md)
- [x] 52. [Schedules: валидация интервалов](steps/052-schedules-validation.md)
- [x] 53. **[UI]** [Редактор расписаний](steps/053-schedules-editor-ui.md)
- [x] 54. [AccessGroups: модель и CRUD](steps/054-access-groups-crud.md)
- [x] 55. [AccessGroups: лимит 128](steps/055-access-groups-limit.md)
- [x] 56. **[UI]** [Экран групп доступа](steps/056-access-groups-ui.md)

## Фаза G. Персоны

- [x] 57. [Persona: модель, срок доступа, миграция](steps/057-persona-model.md)
- [x] 58. [Persona: CRUD и soft-delete](steps/058-persona-crud.md)
- [x] 59. [Persona: поиск, пагинация, сортировка](steps/059-persona-list-query.md)
- [x] 60. **[UI]** [Список персон + число сотрудников в дереве](steps/060-personas-list-ui.md)
- [x] 61. **[UI]** [Выбор видимых колонок](steps/061-personas-columns-ui.md)
- [x] 62. **[UI]** [Форма персоны](steps/062-persona-form-ui.md)
- [x] 63. [Фильтры с отрицанием и по сроку доступа](steps/063-persona-filters.md)
- [x] 64. **[UI]** [Панель фильтров](steps/064-persona-filters-ui.md)
- [x] 65. [Карты доступа: слоты и уникальность](steps/065-persona-cards.md)
- [x] 66. [Автономера: нормализация](steps/066-persona-plates.md)
- [x] 67. [Пин-код: шифрование и HMAC-lookup](steps/067-persona-pin.md)
- [x] 68. [Фото: валидация и хранение](steps/068-persona-photo.md)
- [x] 69. **[UI]** [Идентификаторы в карточке](steps/069-persona-identifiers-ui.md)
- [x] 70. **[UI]** [Карточка персоны](steps/070-persona-card-ui.md)

**Фаза G завершена.** Сценарии приёмки №2, №4, №6, №9 пройдены руками.

## Фаза H. Массовые операции и история

- [x] 71. [История: модель PersonaChange и чтение](steps/071-persona-history-model.md)
- [x] 72. [История: сборка diff при изменении](steps/072-persona-history-diff.md)
- [x] 73. [История для идентификаторов](steps/073-persona-history-identifiers.md)
- [x] 74. **[UI]** [Лента истории изменений](steps/074-persona-history-ui.md)
- [x] 75. [Массовые операции: отбор и предпросмотр](steps/075-bulk-selection-preview.md)
- [x] 76. [Массовые операции: применение и удаление пачкой](steps/076-bulk-apply.md)
- [x] 77. **[UI]** [Страница массового изменения](steps/077-bulk-ui.md)
- [x] 78. **[UI]** [Просмотр и восстановление удалённых](steps/078-deleted-personas.md)

**Фаза H завершена.** Сценарии приёмки №5 (целиком) и №3 (на массовой операции) пройдены руками.

## Фаза I. Завершение этапа

Что обязаны сделать шаги 81–84 по итогам фаз F–G — [README, «Обязательства фазы I»](README.md#обязательства-фазы-i-production).

- [ ] 79. Матричный тест прав
- [ ] 80. Полный прогон тестов целостности
- [ ] 81. Health-check (диск, ключ пин-кодов, часы) и graceful shutdown
- [ ] 82. nginx, production-сборка, секреты и часовой пояс устройства
- [ ] 83. Бэкап и восстановление: БД + фото + секреты
- [ ] 84. Документация развёртывания, обновление ПО, синхронизация времени

---

# Этап 2 — устройства (ISAPI)

План и решения — [stage2-devices.md](stage2-devices.md). Файлы шагов ещё не расписаны: ссылки появятся,
когда агент распишет шаги по разделу [«Шаги»](stage2-devices.md#шаги). Фаза I (79–84) идёт своим чередом.

## Фаза J. Разведка и фундамент

- [x] 85. **[GATE]** Разведка живого терминала — пройден, см. [ADR-0011](../adr/0011-device-profile-iflow-f-kd-3323pmc.md) и [ответы на В1–В17](../iflow/recon/F-KD-3323PMC-V4.48.40/README.md). Не проверены (заблокированы или требуют прохода): полная очистка, смена IP, кадры проходов — открытые вопросы шагов 102, 116, 123, 129
- [x] 86. Digest и HTTP-клиент ISAPI — см. [ADR-0012](../adr/0012-isapi-transport.md)
- [x] 87. XML и время ISAPI
- [x] 88. Потоковый разбор multipart
- [x] 89. Фейковое ISAPI-устройство
- [x] 90. Модель устройства: подключение и секреты. Попутно: фоновые воркеры дожидаются начатой работы при остановке (`BackgroundWork`) — устранён плавающий `deadlock detected` в e2e
- [x] 91. Номер сотрудника в терминале. Метод репозитория назван `findIdsByTerminalNosIncludingDeleted` (исключение из фильтра удалённых — в имени, как `existsIncludingDeleted`); план поправлен
- [x] 92. **[UI]** Подключение устройства и проверка связи. Пароль уходит только на подтверждённый отпечаток сертификата (уточнение ADR-0012, п. 11); проверка сохраняет идентичность, но не `device_capabilities` (её целиком заполняет шаг 94); проверка пока ходит своим `IsapiClient` — на шаге 93 перевести её в `DeviceLane`

## Фаза K. Среда выполнения

- [ ] 93. Супервизор устройств
- [ ] 94. Связь и идентичность
- [ ] 95. Транзитные SSE-события
- [ ] 96. **[UI]** Устройства: статус и карточка
- [ ] 97. **[UI]** Доверие к часам и время устройств

## Фаза L. События

- [ ] 98. Таблица `access_events` и партиции
- [ ] 99. Каталог событий доступа и нормализация
- [ ] 100. Приём событий по курсору
- [ ] 101. Поток тревог как сигнал
- [ ] 102. Кадры проходов
- [ ] 103. API журнала проходов
- [ ] 104. **[UI]** Журнал проходов
- [ ] 105. **[UI]** Проходы в карточках и тревоги двери

## Фаза M. Синхронизация

- [ ] 106. Состояние синхронизации и шаблоны
- [ ] 107. Полезная нагрузка терминала
- [ ] 108. Желаемое состояние: SQL-сверка
- [ ] 109. Сигнал `audit.committed`
- [ ] 110. Драйвер: шаблоны и персоны
- [ ] 111. Планировщик раундов
- [ ] 112. Исполнитель синхронизации
- [ ] 113. Карты на терминале
- [ ] 114. Лица: производный JPEG и библиотека лиц
- [ ] 115. Пин-коды на терминал
- [ ] 116. **[UI]** Принятие устройства и замена
- [ ] 117. Глубокая сверка
- [ ] 118. **[UI]** Статус синхронизации
- [ ] 119. **[GATE]** Нагрузочный прогон синхронизации

## Фаза N. Управление и настройки

- [ ] 120. **[UI]** Управление дверью
- [ ] 121. Параметры двери и терминала
- [ ] 122. **[UI]** Параметры
- [ ] 123. **[UI]** Смена IP-адреса
- [ ] 124. **[UI]** Снятие лица и карты терминалом

## Фаза O. Эксплуатация

- [ ] 125. Health и диагностика устройств
- [ ] 126. Устойчивость к остановке и падению
- [ ] 127. Развёртывание и бэкап этапа 2
- [ ] 128. Документация установщика
- [ ] 129. **[GATE]** Приёмка на живом терминале
