# Клиент — packages/client

Веб-интерфейс оператора: React 19 + Mantine 9 + TanStack Query/Router, сборка Vite. Дизайн-система —
[docs/ui/DESIGN.md](../ui/DESIGN.md) (обязательно перед любым UI). Правила кода клиента, тексты и проверка UI —
[packages/client/CLAUDE.md](../../packages/client/CLAUDE.md). Сервер экранов — документы модулей:
[reports](reports.md), [notifications](notifications.md), [intercom](intercom.md), [territories](territories.md),
[work-time](work-time.md).

## Код

`packages/client/src/`, файлы по папкам — [structure](client/structure.md#структура-src).

| Каталог | Что |
|---|---|
| `main.tsx`, `router.ts` | корень приложения, дерево маршрутов |
| `routes/` | маршруты: путь, параметры, ленивая загрузка экрана |
| `pages/` | экраны маршрутов |
| `api/` | запросы по ресурсам, `apiRequest`, CSRF |
| `lib/` | ключи запросов, клиент запросов, SSE, формы, форматирование; `lib/intercom/` — видео, звук, звонок |
| `hooks/` | общие хуки |
| `components/` | кирпичи (`common/`), каркас (`layout/`), пикеры области (`pickers/`), компоненты экранов |
| `styles/` | `theme.css` — доводка классами `rx-*` |

## Части

| Часть | О чём | Читать, когда… |
|---|---|---|
| [structure](client/structure.md) | Структура `src/`, все маршруты и права, правила клиента | любой экран, новый маршрут |
| [notifications-screen](client/notifications-screen.md) | «Рассылки»: правила и редактор, бот, получатели, отчёты по расписанию, журнал отправки | экран рассылок |
| [notifications-mail](client/notifications-mail.md) | «Рассылки»: почта, получатели почты, письма в правиле, состояние доставки | почта, очередь доставки на экране |
| [reports-screens](client/reports-screens.md) | Отчёты (каталог, экран, PDF, проверка, «Мои отчёты»), архив в отчётах и журнале, «Кто на объекте» | экраны отчётов, `/verify`, табло |
| [work-time-screen](client/work-time-screen.md) | Рабочее время: графики, редактор, календарь, назначение графика, отсутствия | экраны рабочего времени |
| [territories-screen](client/territories-screen.md) | «Территории», окно размещения двери, направление в журнале и фотоконтроле | зоны, размещение, `MovementBadge` |
| [intercom-screens](client/intercom-screens.md) | Окно разговора, звонок у адресата, справочник номеров | домофония в браузере |

## ADR

[0007](../adr/0007-sse-heartbeat-event-and-watchdog.md) heartbeat SSE и watchdog ·
[0036](../adr/0036-live-notices-and-sse-performance.md) уведомления по вкладке и SSE ·
[0038](../adr/0038-quiet-ui-indigo-golos.md) тихий интерфейс · [0040](../adr/0040-dusk-theme.md) тема «Сумерки» ·
[0045](../adr/0045-csrf-lan-address-and-recovery.md) CSRF в клиенте API ·
[0033](../adr/0033-intercom-operator-media.md) медиа домофонии в браузере
