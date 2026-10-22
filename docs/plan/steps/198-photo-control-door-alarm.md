# Шаг 198. [UI] Тревога двери на «Фотоконтроле» — красная рамка окна

**Этап:** вне плана · **Зависит от:** [197] · **Тип:** сервер + UI · [ADR-0036](../../adr/0036-live-notices-and-sse-performance.md), п. 6

## Цель

На «Фотоконтроле» окно двери, на которой взлом или «дверь не закрыта», — в красной рамке с подписью «Взлом двери ·
23:20:53» и крестиком «снять». Рамка держится, пока тревога свежая (10 минут по времени приёма) или пока оператор её
не снял. Оператору поста хватает `photoControl.view` — `journal.view` не нужен.

## 1. Сервер

- `GET /photo-control/door-alarms`, `@RequirePermissions('photoControl.view')` → `PhotoControlDoorAlarm[]`:
  `{ key, deviceId, title, occurredAt }` — без людей и id событий журнала. Источник — `JournalService.getDoorAlarms()`
  (`key = journalEntryKey`-эквивалент: `${deviceId}:${serialNo}`). Тип и схема ответа — в `shared`
  (`photo-control` рядом с `PhotoControlDevice`).
- Транзитный `photoControl.doorAlarm` в каталоге (`group: 'devices'`, `requiredPermission: 'photoControl.view'`,
  `transient: true`), сигнал `{ type: 'photoControl.doorAlarm'; deviceId }` в `TransientSignal`; публикуется там же,
  где `journal.doorAlarm`.
- Матричный тест доступа — новый маршрут под правом (закрытый список не трогается: не `@Public`).

## 2. Клиент

- `queryKeys.photoControl.doorAlarms`; карта инвалидации: `'photoControl.doorAlarm': [queryKeys.photoControl.doorAlarms]`;
  ключ — в `URGENT_INVALIDATION_KEYS` (рамка должна появиться и на посту без фокуса).
- `pages/photo-control.tsx`: один `useQuery` на страницу, `Map<deviceId, alarm>` (самая свежая на дверь) — в окна
  пропсом `alarm`. Снятые — `Set<key>` в `sessionStorage` (`rx-pc-dismissed-alarms`, try/catch).
- `PhotoControlWindow`: `data-alarm` на `section`; полоса под заголовком: `IconAlertTriangle` + `title · время` +
  `ActionIcon` «снять» (`UI_MESSAGES.photoControl.dismissAlarm`). Стиль — класс `rx-pc-window[data-alarm]` в
  `styles/theme.css`: рамка `var(--mantine-color-red-6)`, без хексов; мигание — `prefers-reduced-motion` отключает.
- Звук: при появлении новой тревоги (не в прошлом ответе, как `DoorAlarmNotifier`) — `playAlarmSound()` (сам
  проверяет выключатель).

## Тесты

- `photo-control.e2e.spec.ts` (или файл модуля): `door-alarms` без права — 403; с правом — тревога из журнала с полями
  `key/deviceId/title/occurredAt` и без `personaId`.
- `catalog.spec.ts` / `transient-events.publisher.spec.ts` — новый тип транзитный.

## Проверка

Фейковая тревога через разовый скрипт (запись события терминала с кодом взлома в журнал + сигнал) или живой терминал
192.168.0.125 (разрешён). Светлая/тёмная, 390 px.
