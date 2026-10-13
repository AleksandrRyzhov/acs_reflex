# Шаг 169. Почта: настройки SMTP и отправка письма

**Этап:** 5, фаза S · **Зависит от:** [162] · **Тип:** серверный

## Цель

Администратор вводит параметры почтового сервера (Яндекс, Mail.ru, корпоративный), сервер проверяет вход, хранит
пароль зашифрованным и умеет отправить проверочное письмо. Плюс фейковый SMTP-сервер для тестов — на нём стоят шаги
170–171.

Прочитай: [ADR-0034](../../adr/0034-email-notifications.md), п. 3, 4, 8, 9; шаг 159 (`MasterKeyCipher`, состояние канала,
health) — почта устроена так же.

## 1. Зависимость

`nodemailer@10.0.12` — точная версия, без `^` (разрешено заказчиком 2026-10-13; у пакета нет зависимостей, типы свои).
Проверь, что `bun install` не притянул ничего ещё, и что пакет работает под Bun (`createTransport` + отправка в фейк —
тест ниже). Если не работает — остановиться и записать в «Открытые хвосты», не искать замену самостоятельно.

## 2. Таблица `mail_settings`

По модели [этапа 5](../stage5-notifications.md#модель-данных). Пароль — `password_nonce/cipher/tag/key_id`,
`MasterKeyCipher(…, 'mail')`, AAD `'mail-settings'`. CHECK: `id = 1`, `port BETWEEN 1 AND 65535`, `security IN ('tls',
'starttls', 'none')`, `max_per_hour BETWEEN 1 AND 3600`, шифр — все поля вместе или ни одного.

## 3. Отправитель — `modules/notifications/mail/mail-sender.ts`

```ts
export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly attachments?: readonly { filename: string; contentType: string; content: Uint8Array; cid?: string }[];
}
export class MailSender {
  verify(): Promise<void>;             // вход на SMTP без отправки
  send(message: MailMessage): Promise<{ messageId: string }>;
}
```

- `nodemailer.createTransport({ host, port, secure: security === 'tls', requireTLS: security === 'starttls', auth,
  pool: true, maxConnections: 2, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000, tls: {
  rejectUnauthorized: !allowSelfSigned, minVersion: 'TLSv1.2' }, logger: false, debug: false })`. Транспорт
  пересоздаётся при сохранении настроек (старый — `close()`).
- `security: 'none'` разрешён **только** для адреса в частной сети или `localhost` (корпоративный релей) — иначе
  `mail.insecureNotAllowed` (`fieldErrors.security`): пароль не уходит по сети открытым текстом.
- Заголовки каждого письма: `From: "<from_name>" <from_address>`, `Auto-Submitted: auto-generated`,
  `X-Auto-Response-Suppress: All`, `Message-ID` на домене `from_address`. `Date` ставит nodemailer.
- Ошибки SMTP → коды для журнала отправки и классы очереди (п. 5); текст ответа сервера **не логируется** (там бывает
  адрес), в лог — код ответа и класс.

## 4. Настройки — API

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /mail/settings` | `notifications.view` | — | `MailSettingsView` (без пароля) |
| `PUT /mail/settings` | `notifications.manage` | `saveMailSettingsSchema` | `MailSettingsView` |
| `POST /mail/settings/check` | `notifications.manage` | — | `MailSettingsView` (вход на SMTP сейчас) |
| `POST /mail/settings/test` | `notifications.manage` | `{ to }` | 202 — проверочное письмо на указанный адрес |

- `saveMailSettingsSchema`: `host`, `port`, `security`, `allowSelfSigned`, `username?`, `password?` (только если
  меняется), `fromAddress` (email), `fromName` (1–100, по умолчанию «СКУД «Рефлекс»»), `maxPerHour` (по умолчанию 100),
  `enabled`.
- Новые параметры проверяются `verify()` **до** транзакции: отказ входа — `mail.authFailed` (`fieldErrors.password`),
  нет связи / неверный адрес — `mail.unreachable` (`fieldErrors.host`), сертификат — `mail.certificateRejected` с
  подсказкой про «доверять самоподписанному».
- `MailSettingsView`: всё, кроме пароля; `passwordSet`; `status: 'off' | 'ok' | 'error' | 'keyMismatch'`;
  `lastErrorCode?`, `lastOkAt?`.
- Проверочное письмо (`test`) — на любой адрес (это действие администратора, аудит `mail.testSent` с адресом), **мимо
  получателей**, но через ту же отправку; тема «Проверка почты СКУД «Рефлекс»». Лимит — 5 в час.
- Аудит `mail.settingsSaved` (сервер, порт, отправитель, сменён ли пароль — **без пароля**). SSE `mail.*` → ключ.
- Ограниченный режим лицензии — изменение запрещено.

## 5. Классы ошибок для очереди (используются в шаге 170)

| Ответ SMTP | Класс (`DeliveryError`, шаг 162) |
|---|---|
| сеть, таймаут, 421, 450, 451, 452 | `temporary` |
| 535, 534, 530 (вход) | `channelDown` + статус `error`, health `mailAuthFailed` |
| 550, 551, 553 и «user unknown» в 5xx на `RCPT TO` | `recipientGone('blocked')` |
| 552 (слишком большое письмо) | `rejected` |
| прочие 5xx | `rejected` |

Функция `classifySmtpError(error)` — чистая, с тестом на каждую строку.

## 6. Health

`HEALTH_PROBLEMS`: `mailUnreachable` (почта включена, успешной отправки или проверки нет дольше 30 минут при
попытках), `mailAuthFailed`, `mailKeyMismatch`.

## 7. Фейковый SMTP — `testing/fake-smtp.ts`

`startFakeSmtp()` — `Bun.listen` на порту 0, без TLS: `EHLO`, `AUTH PLAIN`/`LOGIN`, `MAIL FROM`, `RCPT TO`, `DATA`,
`RSET`, `QUIT`. Запоминает письма (`fake.messages` — конверт и сырое тело), сценарии: `failNext('RCPT', 550)`,
`failNext('AUTH', 535)`, `failNext('DATA', 451)`, обрыв соединения. В тестах настройки — `security: 'none'`,
`host: '127.0.0.1'`. Хелпер разбора: тема (RFC 2047), части `text/plain`, `text/html`, вложения (имя, тип, размер).

## Тесты

- `classify-smtp-error.spec.ts` — таблица п. 5.
- `mail-settings.e2e.spec.ts` (фейк): «права»; «сохранение проверяет вход; неверный пароль — 400 fieldErrors.password»;
  «пароль в БД только зашифрован (поиск подстроки)»; «GET без пароля»; «security none на внешний адрес — 400»;
  «проверочное письмо: тема по-русски читается, заголовки Auto-Submitted и From»; «шестое проверочное за час —
  429»; «аудит без пароля»; «ограниченный режим — 403».

## Ограничения

- Получателей почты и писем по событиям ещё нет — шаг 170.
- Никаких писем «по старинке» в обход очереди, кроме проверочного.

## После

- `docs/modules/notifications.md` — почта: настройки, безопасность, классы ошибок, фейк; `docs/DATA_MODEL.md`;
  `docs/DEV_GUIDE.md` — как проверить с настоящим ящиком (пароль приложения Яндекса/Mail.ru).
- `[x]` в PROGRESS, заметка, коммит.
