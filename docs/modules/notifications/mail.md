# Модуль notifications — почта: SMTP, письма и сводки

Часть документа модуля, оглавление — [notifications.md](../notifications.md).

## Почта: настройки SMTP

[ADR-0034](../../adr/0034-email-notifications.md), п. 3, 4, 8, 9 — устроено как бот: настройки, проверка входа,
отправитель и проверочное письмо. Письма получателям — [«Почта: письма и сводки»](#почта-письма-и-сводки).

### Безопасность пароля

- Пароль ящика — в `mail_settings.password_*`, `MasterKeyCipher(PIN_MASTER_KEY, 'mail')`, AAD `mail-settings`.
  Наружу — только `passwordSet`; аудит `mail.settingsSaved` — «почта включена, сервер smtp.yandex.ru:465,
  отправитель …, пароль заменён», без пароля. Чужой `password_key_id` — статус `keyMismatch`, health
  `mail.keyMismatch`, пароль вводится заново.
- Журнал nodemailer выключен (`logger: false`, `debug: false`): ни писем, ни пароля в логе. Текст ответа SMTP-сервера
  не логируется и не попадает в ошибки API (там бывают адреса) — в лог только `SMTP send failed: rejected 550`.
- `security: 'none'` — только сервер в частной сети, на этом компьютере или link-local (`private-host.ts`: 10/8,
  172.16/12, 192.168/16, 127/8, 169.254/16, ::1, fc00::/7, fe80::/10). Имя узла разрешается через DNS — частными
  должны быть все адреса. Иначе 400 `mail.insecureNotAllowed` (`fieldErrors.security`) — до подключения: пароль не
  уходит по сети открытым текстом.
- Проверка сертификата отключается только галочкой `allowSelfSigned`; TLS не ниже 1.2.

### Отправитель — `MailSender`

`new MailSender(config, { onOutcome? })`: `verify()` — вход без отправки, `send(message)` → `{ messageId }`,
`close()`. Транспорт nodemailer — пул из 2 соединений, `secure` при `tls`, `requireTLS` при `starttls`, таймауты
10/10/30 с. Каждое письмо: `From: "<from_name>" <from_address>` (имя — RFC 2047), `Auto-Submitted: auto-generated`,
`X-Auto-Response-Suppress: All`, `Message-ID` — `<uuid@домен from_address>`, `Date` — nodemailer. Вложения —
`{ filename, contentType, content, cid? }`.

`MailSettingsService` держит одного отправителя текущих настроек (`activeSender()` — для транспорта почты; `null`, если почта
выключена или пароль под чужим ключом) и пересоздаёт его после каждого сохранения (прежний пул — `close()`). Новые
параметры проверяет отдельный отправитель без `onOutcome` — чужие параметры не портят статус работающей почты.

### Классы ошибок — `classifySmtpError`

Чистая функция: ошибка nodemailer → `DeliveryError` очереди; используется транспортом почты. ADR-0035, п. 6: беда
сервера — `channelUnavailable` (пауза всего канала), беда одного адреса — `temporary`.

| Ответ SMTP | Класс | Код журнала |
|---|---|---|
| сеть, DNS, обрыв; таймаут | `channelUnavailable` | `network`; `timeout` |
| 421 | `channelUnavailable` | `421` |
| 450, 451, 452, прочие 4xx | `temporary` | код ответа |
| 530, 534, 535; `EAUTH` без ответа | `channelUnavailable` + статус `error`, health `mail.authFailed` | код ответа; `auth` |
| сертификат не принят | `channelUnavailable` + статус `error` | `certificate` |
| 550, 551, 553 и «user unknown» в 5xx — на `RCPT TO` | `recipientGone('blocked')` | код ответа |
| 550, 551, 553 на `MAIL FROM` или после `DATA` | `rejected` — не принят отправитель или письмо, а не адрес | код ответа |
| 552, прочие 5xx | `rejected` | код ответа |

### Состояние — `MailState`

Как `TelegramBotState`, в памяти: `off` (нет настроек или выключена), `keyMismatch`, `error` (`lastErrorCode` — код
ответа, `network`, `timeout`, `certificate`), `ok`. Health: `mail.unreachable` — почта включена, а удачной проверки или
отправки нет 30 минут с первой неудачи подряд (отказ входа сюда не входит — он отдельно); `mail.authFailed` — последнее
обращение получило отказ входа; `mail.keyMismatch`. Проблемы почты в рассылке «проблемы сервера» уходят только в
Telegram (`PROBLEM_CHANNEL`).

### API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /api/mail/settings` | `notifications.view` | — | `MailSettingsView` |
| `PUT /api/mail/settings` | `notifications.manage` | `saveMailSettingsSchema` | `MailSettingsView` |
| `POST /api/mail/settings/check` | `notifications.manage` | — | `MailSettingsView` — вход на SMTP сейчас |
| `POST /api/mail/settings/test` | `notifications.manage` | `{ to }` | 202 — проверочное письмо отправлено |

- `MailSettingsView`: `configured`, `enabled`, `host`, `port`, `security`, `allowSelfSigned`, `username`,
  `passwordSet`, `fromAddress`, `fromName`, `maxPerHour`, `status`, `lastErrorCode`, `lastOkAt`. Пока настроек нет —
  `configured: false` и значения формы по умолчанию (587, `starttls`, «СКУД «Рефлекс»», 100 в час). **Без пароля.**
- `saveMailSettingsSchema`: `host` (имя или IP), `port`, `security`, `allowSelfSigned`, `username?` (пусто — вход без
  пароля, сохранённый пароль удаляется), `password?` — только если меняется, `fromAddress`, `fromName` (1–100, одной
  строкой), `maxPerHour` (1–3600), `enabled`.
- **Включённые** параметры проверяются `verify()` до транзакции: отказ входа — 400 `mail.authFailed`
  (`fieldErrors.password`), нет связи — 502 `mail.unreachable` (`fieldErrors.host`), сертификат — 502
  `mail.certificateRejected` (`fieldErrors.allowSelfSigned`, с подсказкой про галочку). Пароля нет (или он под чужим
  ключом) — 400 `mail.passwordRequired`. **Выключенная** почта сохраняется без входа: выключить её можно и при
  недоступном сервере.
- `check`: неудача — не ошибка запроса, а `status: 'error'` в ответе.
- `test`: письмо «Проверка почты СКУД «Рефлекс»» на любой адрес — мимо получателей, тем же отправителем. Синхронно:
  ответ 202 — сервер принял письмо; отказ — ошибка с причиной (`mail.authFailed`, `mail.unreachable`,
  `mail.recipientRejected` с `fieldErrors.to`, `mail.sendFailed` с кодом). Почта выключена — 409 `mail.notConfigured`.
  Не больше 5 попыток в час, дошедших до SMTP (память процесса) — 429 `mail.testTooOften`. Аудит `mail.testSent` с
  адресом — после удачной отправки.
- SSE: `mail.settingsSaved`, `mail.testSent` → ключ `notifications.mail`.
- Ограниченный режим лицензии: `PUT`, `check`, `test` — 403 `license.restricted`; чтение открыто.

### Фейковый SMTP

`startFakeSmtp()` (`testing/fake-smtp.ts`) — `Bun.listen` на порту 0, без TLS (STARTTLS не объявляет). В тестах
настройки — `host: '127.0.0.1'`, `port: fake.port`, `security: 'none'`; провайдеры подменять не нужно.

- `EHLO`/`HELO`, `AUTH PLAIN` и `LOGIN`, `MAIL FROM`, `RCPT TO`, `DATA`, `RSET`, `NOOP`, `QUIT`.
- `fake.setCredentials(логин, пароль)` — чужая пара получает 535; без вызова принимается любая.
- `fake.messages` — конверт (`from`, `to`, `user`) и сырое тело; `fake.commands` — команды по порядку.
- `fake.failNext('RCPT', 550)`, `failNext('AUTH', 535)`, `failNext('DATA', 451)`, `failNext('EHLO', 'drop')` —
  обрыв соединения без ответа.
- `parseRawMail(raw)` — заголовки, тема (RFC 2047), части `text/plain` и `text/html`, вложения (имя, тип, размер,
  `cid`).

## Почта: письма и сводки

ADR-0034, п. 2, 6–9. Получатели-адреса — [в «Получателях»](recipients.md#жизненный-цикл-получателя-почты), транспорт —
[в «Очереди доставки»](delivery.md#транспорт-почты).

### Письмо — `renderEmail`

`renderEmail(content, extras) → { subject, html, text }` (`mail/mail-render.ts`):

- **тема**: событие — `${icon} ${title}` («🔹 Сидорова Анна прошла»); сводка — «Рефлекс: 23 события, 14:00–14:05»;
  отчёт по расписанию (`source.kind = 'delivery'`) — «Отчёт «Не пришли сегодня» — 13.10.2026»; код — «Код
  подтверждения: 123 456»;
- **HTML** — таблица до 600 px со встроенными стилями, системные шрифты; в `<head>` — только `@media
  (prefers-color-scheme: dark)` (классы `rx-*` для клиентов, которые его понимают); без внешних картинок, скриптов,
  счётчиков и ссылок на сервер объекта. Кадр — `<img src="cid:frame">` с вложением `frame.jpg`; отчёт — PDF
  вложением (имя — как при скачивании), «Документ во вложении», «Проверить подлинность: XXXX-…» и «Адрес проверки: …»
  (только при `PUBLIC_BASE_URL`: Origin запроса у плановой рассылки нет). Подвал — «Автоматическое письмо СКУД
  «Рефлекс». Изменить рассылку может администратор системы»;
- **text** — то же простым текстом (клиенты без HTML, фильтры спама);
- `emailHtml` — шаблонная функция по образцу `tgHtml`: экранирует каждую подстановку (`& < > " '`), `EmailHtml`
  брендирован `#private`-полем. Тексты — `NOTIFICATION_MESSAGES.mail`.

### Сводки по почте — `MailDigest`

- Маршрутизатор (строки терминала) и системные триггеры отдают сообщение получателю-почте в `MailDigest.route`: у
  правила `email_mode = 'digest'` и триггер не из «всегда сразу» (`EMAIL_ALWAYS_IMMEDIATE_TRIGGERS` — `emergency` и
  вызов домофона) — в сводку; иначе — сразу в очередь, каждое событие отдельным письмом.
- Сводка копится по паре (правило, получатель) и уходит одним письмом, когда с **первой** записи прошло
  `email_digest_minutes` (таймер — `tickMs` маршрутизатора; тест зовёт `tick(now)`). Письмо — таблица «время — событие —
  дверь — направление», до 200 строк и «и ещё N»; кадры не вкладываются, только отметка «есть кадр в журнале» (файл
  ищется при отправке сводки). Сводка — `normal`, источник — правило.
- **Переживает перезапуск** (ADR-0035, п. 9): каждое событие сводки — строка `notification_fold_items`
  (`kind = 'digest'`: название события, значок, дверь, направление, ключ кадра; `due_at` — срок корзины, у строк одной
  корзины один), пишется `FoldStore` пачкой раз в секунду. Пишутся **все** события, а не только первые 200: по ним
  после перезапуска считаются число и период. Остановка сводки **не отправляет** — они остаются в БД. Запуск
  (`onApplicationBootstrap`): `loadPending('digest')` — строки обратно в корзины с прежним сроком (прошедший уходит на
  первом тике); правило — по индексу, выключенное — имя из `notification_rules` (сводка уходит: события были, пока оно
  было включено); удалённое правило или получатель унесли строки каскадом.
- **Письмо-сводка — сообщение очереди** с `mail.kind = 'digest'` и `digestItemIds`: `isPersistable` его пропускает,
  копия пишется как обычное сообщение, а строки сводки **привязываются** к ней (`FoldStore.consume(ids, id)`,
  `outbox_id`), а не копируются. После перезапуска `OutboxStore.loadPending` собирает `mail` из привязанных строк
  (`mailDigestLayout` — та же функция, что у `MailDigest`): правило — `source.label`, число и период — по всем строкам,
  таблица — первые 200 по времени события, «есть кадр» — проверяется заново. Письмо ушло — копия удалена, строки —
  каскадом. Очередь письмо не приняла (остановка) — строки не трогаются и вернутся в корзину после запуска.
- Сводка «за время без связи» (старше 6 ч) и всплеск Telegram (`BurstFolder`) — свои механизмы маршрутизатора;
  почту всплеск не касается.
