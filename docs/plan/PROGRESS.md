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
- [ ] 34. [Каталог типов событий](steps/034-event-catalog.md)
- [ ] 35. [AuditWriter: запись в транзакции](steps/035-audit-writer.md)
- [ ] 36. [Аудит аутентификации](steps/036-auth-audit.md)
- [ ] 37. [Доменный EventEmitter](steps/037-domain-event-emitter.md)
- [ ] 38. [SSE-эндпоинт и хаб](steps/038-sse-endpoint-and-hub.md)
- [ ] 39. [OutboxDispatcher и фильтрация по правам](steps/039-outbox-dispatcher.md)
- [ ] 40. [Last-Event-ID и reconnect](steps/040-last-event-id.md)
- [ ] 41. **[UI]** [Клиентский SseProvider](steps/041-client-sse-provider.md)
- [ ] 42. [Партиционирование events и ротация](steps/042-events-partitioning.md)
- [ ] 43. **[UI]** [Журнал событий](steps/043-events-journal-ui.md)

## Фаза F. Справочники

- [ ] 44. Devices: модель-заглушка и CRUD
- [ ] 45. **[UI]** Экран устройств — эталон UX
- [ ] 46. **[UI]** Positions: модель, CRUD, экран
- [ ] 47. Departments: модель и базовый CRUD
- [ ] 48. Departments: дерево и счётчики
- [ ] 49. Departments: перемещение с проверкой циклов
- [ ] 50. **[UI]** Дерево с drag&drop
- [ ] 51. Schedules: модель и CRUD
- [ ] 52. Schedules: валидация интервалов
- [ ] 53. **[UI]** Редактор расписаний
- [ ] 54. AccessGroups: модель и CRUD
- [ ] 55. AccessGroups: лимит 128
- [ ] 56. **[UI]** Экран групп доступа

## Фаза G. Персоны

- [ ] 57. Persona: модель и миграция
- [ ] 58. Persona: CRUD и soft-delete
- [ ] 59. Persona: поиск, пагинация, сортировка
- [ ] 60. **[UI]** Список персон
- [ ] 61. **[UI]** Выбор видимых колонок
- [ ] 62. **[UI]** Форма персоны
- [ ] 63. Фильтры с отрицанием
- [ ] 64. **[UI]** Панель фильтров
- [ ] 65. Карты доступа: слоты и уникальность
- [ ] 66. Автономера: нормализация
- [ ] 67. Пин-код: хэш и HMAC-lookup
- [ ] 68. Фото: валидация и хранение
- [ ] 69. **[UI]** Идентификаторы в карточке
- [ ] 70. **[UI]** Карточка персоны

## Фаза H. Массовые операции и история

- [ ] 71. Модель PersonaChange
- [ ] 72. Сборка diff при изменении
- [ ] 73. История для идентификаторов
- [ ] 74. **[UI]** Лента истории изменений
- [ ] 75. Массовые операции: сервис
- [ ] 76. Массовые операции: предпросмотр
- [ ] 77. **[UI]** Панель массовых операций
- [ ] 78. **[UI]** Просмотр и восстановление удалённых

## Фаза I. Завершение этапа

- [ ] 79. Матричный тест прав
- [ ] 80. Полный прогон тестов целостности
- [ ] 81. Health-check и graceful shutdown
- [ ] 82. nginx и production-сборка
- [ ] 83. Бэкап и восстановление
- [ ] 84. Документация развёртывания и ADR
