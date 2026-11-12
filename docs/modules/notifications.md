# Рассылки: notifications

Сервер сам сообщает о важном в Telegram и почтой: события по правилам, системные события (пожар, связь терминалов,
блокировка входа, проблемы сервера), вызовы домофона и отчёты по расписанию. Входящих портов нет: Bot API вызывается
встроенным `fetch`, обновления — long polling (ADR-0032, п. 1). Все сообщения идут через одну очередь доставки;
неотправленное переживает перезапуск. План — [stage5-notifications.md](../plan/stage5-notifications.md). Экран
«Рассылки» — [client/notifications-screen.md](client/notifications-screen.md) и
[client/notifications-mail.md](client/notifications-mail.md).

## Код

`packages/server/src/modules/notifications/`, файлы по папкам — [structure](notifications/structure.md).

| Каталог | Что |
|---|---|
| `telegram/` | клиент Bot API, состояние бота, настройки, опрос, HTML Telegram, транспорт |
| `mail/` | SMTP-отправитель, классы ошибок, состояние почты, настройки, письма, сводки, транспорт |
| `delivery/` | очередь доставки, справочник получателей очереди, журнал отправки, хранилище неотправленного |
| `missed/` | кнопка «Показать пропущенные» |
| `recipients/` | получатели всех каналов, подключение Telegram, обработчик обновлений бота |
| `rules/` | справочник правил событий |
| `router/` | маршрутизатор событий, системные триггеры, вызовы домофона, всплеск |
| `deliveries/` | отчёты по расписанию, планировщик |
| `shared/src/notifications/`, `shared/src/messages/notifications.ts` | триггеры, содержимое и текст сообщения, расписание рассылок, сводка отчёта; тексты |
| `testing/fake-telegram.ts`, `fake-smtp.ts`, `virtual-clock.ts` | фейки для тестов |

## Части

| Часть | О чём | Читать, когда… |
|---|---|---|
| [structure](notifications/structure.md) | Файлы модуля и общие файлы `shared`, `testing` | ищешь, где лежит класс |
| [telegram](notifications/telegram.md) | Токен (шифр), клиент Bot API, состояние бота и health, API бота, опрос и обработчик обновлений, фейковый Telegram | бот, подключение чатов |
| [mail](notifications/mail.md) | Пароль, `MailSender`, классы ошибок SMTP, `MailState`, API почты, фейковый SMTP; письмо `renderEmail`, сводки `MailDigest` | почта |
| [recipients](notifications/recipients.md) | Общая таблица получателей, жизненный цикл почты и Telegram, API | получатели, коды подтверждения |
| [rules](notifications/rules.md) | Каталог триггеров, схема правила, подмножество прав, API; системные триггеры; вызовы домофона | правила, новый триггер |
| [router](notifications/router.md) | Маршрутизатор: индекс правил, строка → триггеры, сопоставление, датчик двери, свежесть, «Показать пропущенные», текст сообщения, всплеск, настройки | срабатывание правил по событиям терминала |
| [scheduled-reports](notifications/scheduled-reports.md) | Рассылки отчётов: API, когда запускать, планировщик | отчёты по расписанию |
| [delivery](notifications/delivery.md) | Очередь доставки: приоритеты, классы ошибок, пауза и проверка канала, переполнение, остановка и запуск, хранилище; транспорты Telegram и почты; API журнала и каналов | очередь, надёжная доставка, транспорт |

Маршруты описаны в частях: бот — [telegram](notifications/telegram.md#api), почта — [mail](notifications/mail.md#api),
получатели — [recipients](notifications/recipients.md#api), правила — [rules](notifications/rules.md#api), рассылки
отчётов — [scheduled-reports](notifications/scheduled-reports.md#api), журнал отправки и каналы —
[delivery](notifications/delivery.md#api).

## ADR

[0032](../adr/0032-telegram-notifications.md) Telegram · [0034](../adr/0034-email-notifications.md) почта ·
[0035](../adr/0035-durable-notification-delivery.md) надёжная доставка · [0030](../adr/0030-pdf-documents-authenticity.md)
PDF-документы в рассылке · [0014](../adr/0014-device-time.md) доверие к часам сервера
