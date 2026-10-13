# Шаг 159. Бот: настройки, клиент Telegram, шифрование токена

**Этап:** 5, фаза S · **Зависит от:** [139] · **Тип:** серверный

## Цель

Сервер умеет говорить с Telegram Bot API: администратор вводит токен (и при необходимости прокси), сервер проверяет
его (`getMe`), хранит зашифрованным и показывает состояние бота. Плюс фейковый Telegram для тестов — на нём стоят все
следующие шаги этапа.

Прочитай: [ADR-0032](../../adr/0032-telegram-notifications.md), п. 1, 2, 9, 10; [ADR-0021](../../adr/0021-device-secrets-and-identity.md)
и `devices/credentials/device-secret-cipher.ts` — образец шифрования секрета ключом из `PIN_MASTER_KEY`.

## 1. Шифр секретов — `common/crypto/master-key-cipher.ts`

Общий класс по образцу `DeviceSecretCipher`, но с назначением в параметре:

```ts
export class MasterKeyCipher {
  constructor(masterKeyBase64: string, purpose: string);   // HKDF info: `reflex/${purpose}/v1`, key id — отдельным info
  readonly keyId: string;
  encrypt(aad: string, secret: string): { nonce: Buffer; ciphertext: Buffer; tag: Buffer; keyId: string };
  decrypt(aad: string, encrypted: …): string;               // чужой keyId — понятная ошибка, не «bad decrypt»
}
```

`DeviceSecretCipher` **не трогать** (у него свои строки HKDF — смена сломала бы пароли устройств). Объединение —
отдельной задачей, если понадобится: запиши в «Открытые хвосты».

## 2. Таблица `telegram_bot`

По модели данных [этапа 5](../stage5-notifications.md#модель-данных); колонки шифра — как у пароля устройства
(`token_nonce`, `token_cipher`, `token_tag`, `token_key_id`; `proxy_*` — так же). CHECK `id = 1`, CHECK «все
четыре колонки шифра заданы вместе или все `NULL`» (для токена и для прокси отдельно). AAD шифра — `'telegram-bot'`.

## 3. Клиент — `modules/notifications/telegram/telegram-client.ts`

```ts
export interface TelegramClientOptions { token: string; proxyUrl: string | null }
export class TelegramClient {
  getMe(): Promise<{ id: number; username: string; firstName: string }>;
  getUpdates(offset: number, timeoutSeconds: number, signal: AbortSignal): Promise<TelegramUpdate[]>;
  sendMessage(chatId: bigint, html: string, options?: { disablePreview?: boolean }): Promise<void>;
  sendPhoto(chatId: bigint, jpeg: Uint8Array, captionHtml: string): Promise<void>;
  sendDocument(chatId: bigint, file: { name: string; bytes: Uint8Array; mime: string }, captionHtml: string): Promise<void>;
}
```

- Запрос — `fetch(\`${base}/bot${token}/${method}\`, { method: 'POST', … , signal: AbortSignal.timeout(…), proxy })`;
  `base` — провайдер-токен `TELEGRAM_API_BASE` (по умолчанию `https://api.telegram.org`), тесты подставляют фейк.
  Файлы — `FormData` с `Blob`.
- Таймауты: обычные методы — 15 с; `getUpdates` — `timeoutSeconds + 10`.
- Ответ `{ ok: false, error_code, description, parameters }` → `TelegramApiError` с полями `kind: 'api' | 'network' |
  'timeout'`, `code`, `retryAfterSeconds?`, `migrateToChatId?`, `description` (текст Telegram).
- **Токен никогда не попадает в лог и в ошибки.** Сетевые ошибки `fetch` могут содержать URL — сообщение исходной
  ошибки не пробрасывать и не логировать; в лог — метод Bot API (`sendMessage`), `kind`, `code`. Unit-тест: ошибка
  сети с токеном в тексте → в `TelegramApiError` и в выводе логгера токена нет.
- Тексты сообщений и ответы тоже не логируются (там ФИО).

## 4. Фейковый Telegram — `testing/fake-telegram.ts`

`startFakeTelegram()` — `Bun.serve` на порту 0, по образцу `startFakeIsapiDevice`: принимает токен из пути, реализует
`getMe`, `getUpdates` (выдаёт очередь, которую тест наполняет: `fake.pushUpdate(update)`), `sendMessage`,
`sendPhoto`, `sendDocument` (запоминает вызовы: `fake.sent`), сценарии ошибок (`fake.failNext({ code: 429,
retryAfter: 2 })`, `403`, `400 chat not found`, `migrate_to_chat_id`, обрыв соединения). `stop()` — в `afterAll`.

## 5. Настройки — `modules/notifications/`

| Метод и путь | Право | Вход | Ответ |
|---|---|---|---|
| `GET /telegram/bot` | `notifications.view` | — | `TelegramBotView` |
| `PUT /telegram/bot` | `notifications.manage` | `saveTelegramBotSchema`: `token?` (только если меняется), `proxyUrl: string \| null`, `enabled` | `TelegramBotView` |
| `POST /telegram/bot/check` | `notifications.manage` | — | `TelegramBotView` (проверка `getMe` сейчас) |

- `TelegramBotView`: `configured`, `enabled`, `botUsername`, `proxyConfigured`, `status: 'off' | 'ok' | 'error' |
  'keyMismatch'`, `lastErrorCode?`, `lastOkAt?`. **Ни токена, ни прокси в ответе.**
- `saveTelegramBotSchema`: токен — `^\d{6,12}:[A-Za-z0-9_-]{30,64}$`; прокси — `http://` или `https://` URL
  (логин и пароль в URL допустимы), иначе `fieldErrors.proxyUrl`.
- Новый токен проверяется `getMe` **до** транзакции (HTTP вне транзакции): отказ Telegram →
  `telegram.tokenRejected` (`fieldErrors.token`); нет связи → `telegram.unreachable`.
- Здесь только сохрани `bot_id`. Реакцию на смену бота (получатели → «нужна новая привязка») добавит шаг 160 —
  получателей ещё нет.
- Аудит: `telegram.botSaved` (включён/выключен, сменён ли токен, задан ли прокси — **без значений**). SSE →
  `telegram.*` → ключ настроек.
- Ограниченный режим лицензии — изменение запрещено (по умолчанию так и есть, `@AllowInRestrictedMode` не ставить).
- `TelegramBotState` (память): последний успех и последняя ошибка API (обновляет клиент через колбэк) → `status`.
  Чужой `token_key_id` — `keyMismatch` (токен нужно ввести заново).

## 6. Health и права

- Права: группа `notifications: 'Рассылки'`, `notifications.view` «Просмотр рассылок», `notifications.manage`
  «Управление рассылками» (`implies: ['notifications.view']`).
- `HEALTH_PROBLEMS`: `telegramUnreachable` — бот включён, а успешного вызова API нет дольше 15 минут при попытках;
  `telegramKeyMismatch`. Без имён и токенов.

## Тесты

- `master-key-cipher.spec.ts`: туда-обратно; чужой AAD — ошибка; другой мастер-ключ — ошибка с понятным кодом; разные
  `purpose` дают разные ключи.
- `telegram-client.spec.ts` (на фейке): успех `getMe`; 401 — `api`, код 401; 429 с `retry_after`; обрыв —
  `network`; **токен не в ошибке и не в логе**.
- `telegram-bot.e2e.spec.ts`: «права»; «токен проверяется getMe и сохраняется зашифрованным (в БД нет токена
  открытым текстом — поиск подстроки по строке таблицы)»; «отклонённый токен — 400 fieldErrors.token»; «GET не отдаёт
  токен и прокси»; «аудит без значений»; «ограниченный режим — 403 license.restricted».

## Ограничения

- Отправки сообщений получателям ещё нет — шаги 160–162.
- Без библиотек Telegram.

## После

- `docs/modules/notifications.md` — новый файл модуля: назначение, безопасность токена, фейк для тестов, API;
  `docs/ARCHITECTURE.md` — строка модуля; `docs/DATA_MODEL.md` — таблица и строка «Секреты в БД»;
  `docs/modules/auth-permissions.md` — права; `docs/DEV_GUIDE.md` — как проверить с настоящим ботом (BotFather).
- `[x]` в PROGRESS, заметка, коммит.
